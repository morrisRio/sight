import sharp from "sharp";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { execFile, type ExecFileOptionsWithBufferEncoding, type ExecFileOptionsWithStringEncoding } from "child_process";
import os from "os";
import { ensureFileMaterialized } from "./cloudSources";
import { trackChildProcess } from "./processTracker";
import { mediaExiftool } from "./exiftoolPool";
import { createAbortError, isAbortError } from "./requestAbort";

// Disable libvips operation/file cache so source files on external volumes are never kept mmap'd open,
// and cap per-pipeline threads so SD card I/O and folder navigation never get starved.
sharp.cache(false);
sharp.concurrency(2);

const CACHE_DIR = path.join(os.tmpdir(), "bridge-mvp-cache");
const CACHE_VERSION = "v8";

const THUMB_SIZE = 256;
const PREVIEW_SIZE = 1920;
const CHILD_TIMEOUT_MS = 25_000;
const HEIC_EXTENSIONS = new Set([".heic", ".heif"]);
const LIGHTBOX_SHARP_CONVERT_EXTENSIONS = new Set([".tif", ".tiff"]);
const RAW_EXTENSIONS = new Set([
  ".rw2",
  ".cr2",
  ".cr3",
  ".nef",
  ".arw",
  ".orf",
  ".raf",
  ".dng",
  ".srw",
  ".pef",
]);

interface QueuedEntry<T> {
  priority: number;
  signal?: AbortSignal;
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
  onAbort?: () => void;
}

class WorkQueue {
  private active = 0;
  private pending: QueuedEntry<any>[] = [];

  constructor(private readonly concurrency: number) {}

  run<T>(
    fn: () => Promise<T>,
    opts: { priority?: number; signal?: AbortSignal } = {}
  ): Promise<T> {
    const { priority = 0, signal } = opts;
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    return new Promise<T>((resolve, reject) => {
      const entry: QueuedEntry<T> = {
        priority,
        signal,
        run: fn,
        resolve,
        reject,
      };

      if (this.active < this.concurrency) {
        this.start(entry);
        return;
      }

      if (signal) {
        const onAbort = () => {
          const idx = this.pending.indexOf(entry);
          if (idx !== -1) {
            this.pending.splice(idx, 1);
            reject(createAbortError());
          }
        };
        entry.onAbort = onAbort;
        signal.addEventListener("abort", onAbort, { once: true });
      }

      // Insert in descending priority order (FIFO within same priority).
      let insertAt = this.pending.length;
      for (let i = 0; i < this.pending.length; i++) {
        if (priority > this.pending[i].priority) {
          insertAt = i;
          break;
        }
      }
      this.pending.splice(insertAt, 0, entry);
    });
  }

  cancelPending(): void {
    const queued = this.pending.splice(0, this.pending.length);
    for (const entry of queued) {
      if (entry.signal && entry.onAbort) {
        entry.signal.removeEventListener("abort", entry.onAbort);
      }
      entry.reject(createAbortError("Cancelled pending image task"));
    }
  }

  private start<T>(entry: QueuedEntry<T>): void {
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener("abort", entry.onAbort);
      entry.onAbort = undefined;
    }

    if (entry.signal?.aborted) {
      entry.reject(createAbortError());
      this.drain();
      return;
    }

    this.active++;
    Promise.resolve()
      .then(() => entry.run())
      .then(
        (val) => entry.resolve(val),
        (err) => entry.reject(err)
      )
      .finally(() => {
        this.active--;
        this.drain();
      });
  }

  private drain(): void {
    while (this.active < this.concurrency && this.pending.length > 0) {
      const next = this.pending.shift()!;
      this.start(next);
    }
  }
}

const thumbQueue = new WorkQueue(2);
const previewQueue = new WorkQueue(2);

interface Waiter<T> {
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
  cleanup: () => void;
}

interface InFlightTask<T> {
  controller: AbortController;
  waiters: Set<Waiter<T>>;
}

const inFlightTasks = new Map<string, InFlightTask<string>>();

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function runDeduplicated(
  key: string,
  queue: WorkQueue,
  priority: number,
  work: (signal: AbortSignal) => Promise<string>,
  callerSignal?: AbortSignal
): Promise<string> {
  if (callerSignal?.aborted) {
    return Promise.reject(createAbortError());
  }

  let task = inFlightTasks.get(key);
  if (!task) {
    const controller = new AbortController();
    const waiters = new Set<Waiter<string>>();
    task = { controller, waiters };
    inFlightTasks.set(key, task);

    const currentTask = task;
    queue
      .run(() => work(controller.signal), {
        priority,
        signal: controller.signal,
      })
      .then(
        (result) => {
          inFlightTasks.delete(key);
          for (const w of currentTask.waiters) {
            w.cleanup();
            w.resolve(result);
          }
          currentTask.waiters.clear();
        },
        (err) => {
          inFlightTasks.delete(key);
          for (const w of currentTask.waiters) {
            w.cleanup();
            w.reject(err);
          }
          currentTask.waiters.clear();
        }
      );
  }

  const activeTask = task;
  return new Promise<string>((resolve, reject) => {
    const waiter: Waiter<string> = {
      resolve,
      reject,
      cleanup: () => {},
    };

    if (callerSignal) {
      const onAbort = () => {
        if (!activeTask.waiters.delete(waiter)) return;
        waiter.cleanup();
        reject(createAbortError());
        if (activeTask.waiters.size === 0 && !activeTask.controller.signal.aborted) {
          activeTask.controller.abort();
        }
      };
      callerSignal.addEventListener("abort", onAbort, { once: true });
      waiter.cleanup = () => callerSignal.removeEventListener("abort", onAbort);
    }

    activeTask.waiters.add(waiter);
  });
}

export function cancelPendingImageTasks(): void {
  thumbQueue.cancelPending();
  previewQueue.cancelPending();
}

function isRaw(filePath: string): boolean {
  return RAW_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function isHeic(filePath: string): boolean {
  return HEIC_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function needsLightboxSharpConvert(filePath: string): boolean {
  return LIGHTBOX_SHARP_CONVERT_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function makeTempPath(targetPath: string): string {
  const suffix = crypto.randomBytes(6).toString("hex");
  return `${targetPath}.${process.pid}.${suffix}.tmp.jpg`;
}

async function execFileBuffer(
  cmd: string,
  args: string[],
  options: ExecFileOptionsWithBufferEncoding,
  signal?: AbortSignal
): Promise<Buffer> {
  throwIfAborted(signal);

  return new Promise<Buffer>((resolve, reject) => {
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | null = null;

    const child = execFile(cmd, args, options, (err, stdout) => {
      if (killTimer) clearTimeout(killTimer);
      signal?.removeEventListener("abort", onAbort);
      if (settled) return;
      settled = true;

      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }
      if (err) {
        reject(err);
        return;
      }
      resolve(stdout);
    });

    trackChildProcess(child);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore already-exited child
      }
      killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore
        }
      }, 1000);
      killTimer.unref?.();
      reject(createAbortError());
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    }
  });
}

async function execFileText(
  cmd: string,
  args: string[],
  options: ExecFileOptionsWithStringEncoding,
  signal?: AbortSignal
): Promise<string> {
  throwIfAborted(signal);

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | null = null;

    const child = execFile(cmd, args, options, (err, stdout) => {
      if (killTimer) clearTimeout(killTimer);
      signal?.removeEventListener("abort", onAbort);
      if (settled) return;
      settled = true;

      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }
      if (err) {
        reject(err);
        return;
      }
      resolve(stdout);
    });

    trackChildProcess(child);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore already-exited child
      }
      killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore
        }
      }, 1000);
      killTimer.unref?.();
      reject(createAbortError());
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    }
  });
}

async function isValidImageFile(filePath: string): Promise<boolean> {
  try {
    const meta = await sharp(filePath).metadata();
    return (meta.width || 0) > 0 && (meta.height || 0) > 0;
  } catch {
    return false;
  }
}

async function getSipsMaxDimension(
  srcPath: string,
  signal?: AbortSignal
): Promise<number | null> {
  try {
    const stdout = await execFileText(
      "sips",
      ["-g", "pixelWidth", "-g", "pixelHeight", srcPath],
      { encoding: "utf8", timeout: CHILD_TIMEOUT_MS },
      signal
    );
    const wMatch = stdout.match(/pixelWidth:\s*(\d+)/);
    const hMatch = stdout.match(/pixelHeight:\s*(\d+)/);
    const w = wMatch ? parseInt(wMatch[1], 10) : 0;
    const h = hMatch ? parseInt(hMatch[1], 10) : 0;
    const max = Math.max(w, h);
    return max > 1 ? max : null;
  } catch (err) {
    if (isAbortError(err)) throw err;
    return null;
  }
}

async function convertHeicWithSips(
  srcPath: string,
  outPath: string,
  maxDimension?: number,
  quality = 90,
  signal?: AbortSignal
): Promise<void> {
  const tmpPath = makeTempPath(outPath);

  const runSips = async (dim?: number) => {
    throwIfAborted(signal);
    const args = ["-s", "format", "jpeg", "-s", "formatOptions", String(quality)];
    if (dim) {
      args.push("-Z", String(dim));
    }
    args.push(srcPath, "--out", tmpPath);
    await execFileText(
      "sips",
      args,
      { encoding: "utf8", timeout: CHILD_TIMEOUT_MS },
      signal
    );
  };

  try {
    await runSips(maxDimension);
    throwIfAborted(signal);
    if (await isValidImageFile(tmpPath)) {
      await fs.rename(tmpPath, outPath);
      return;
    }

    // Work around macOS sips ImageIO bug on HDR/48MP HEICs where non-resized output can be corrupt.
    const sourceMax = await getSipsMaxDimension(srcPath, signal);
    const fallbackDim = maxDimension
      ? Math.max(1, maxDimension - 1)
      : sourceMax
        ? Math.max(1, sourceMax - 1)
        : 4096;
    await runSips(fallbackDim);
    throwIfAborted(signal);
    if (!(await isValidImageFile(tmpPath))) {
      throw new Error(`Failed to convert HEIC image: ${srcPath}`);
    }
    await fs.rename(tmpPath, outPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

async function writeSharpAtomic(
  pipeline: sharp.Sharp,
  outPath: string,
  signal?: AbortSignal
): Promise<void> {
  throwIfAborted(signal);
  const tmpPath = makeTempPath(outPath);
  try {
    await pipeline.toFile(tmpPath);
    throwIfAborted(signal);
    await fs.rename(tmpPath, outPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

function cacheKey(filePath: string, size: number): string {
  const hash = crypto
    .createHash("md5")
    .update(`${CACHE_VERSION}:${filePath}`)
    .digest("hex");
  return path.join(CACHE_DIR, `${hash}_${size}.jpg`);
}

function cacheKeyVariant(filePath: string, variant: string): string {
  const hash = crypto
    .createHash("md5")
    .update(`${CACHE_VERSION}:${variant}:${filePath}`)
    .digest("hex");
  return path.join(CACHE_DIR, `${hash}_${variant}.jpg`);
}

async function ensureCacheDir(): Promise<void> {
  await fs.mkdir(CACHE_DIR, { recursive: true });
}

async function isCacheFresh(
  cachePath: string,
  sourcePath: string
): Promise<boolean> {
  try {
    const [cacheStat, sourceStat] = await Promise.all([
      fs.stat(cachePath),
      fs.stat(sourcePath),
    ]);
    return cacheStat.size > 0 && cacheStat.mtime >= sourceStat.mtime;
  } catch {
    return false;
  }
}

async function extractRawPreview(
  rawPath: string,
  minDimension: number,
  signal?: AbortSignal
): Promise<Buffer> {
  // For thumbnails, prefer PreviewImage first (fast & plenty large);
  // for larger previews, prefer JpgFromRaw first.
  const tagsToTry: Array<"JpgFromRaw" | "PreviewImage" | "ThumbnailImage"> =
    minDimension <= THUMB_SIZE
      ? ["PreviewImage", "JpgFromRaw", "ThumbnailImage"]
      : ["JpgFromRaw", "PreviewImage", "ThumbnailImage"];

  let best: Buffer | null = null;
  let bestPixels = 0;

  for (const tag of tagsToTry) {
    throwIfAborted(signal);
    let buf: Buffer | null = null;
    try {
      buf = await mediaExiftool.extractBinaryTagToBuffer(tag, rawPath);
    } catch {
      // Tag not available
      continue;
    }

    if (!buf || buf.length === 0) continue;
    throwIfAborted(signal);

    try {
      const meta = await sharp(buf).metadata();
      const w = meta.width || 0;
      const h = meta.height || 0;
      const pixels = w * h;
      if (pixels > bestPixels) {
        bestPixels = pixels;
        best = buf;
      }
      // Stop early once we have a preview large enough for the requested target size.
      if (Math.max(w, h) >= minDimension) {
        return buf;
      }
    } catch {
      if (!best || buf.length > best.length) {
        best = buf;
      }
    }
  }

  if (!best) {
    throw new Error(`Cannot extract preview from ${rawPath}`);
  }

  return best;
}

/**
 * Develop RAW using dcraw for true RAW rendering (different from embedded preview).
 * Returns null if dcraw is not available, fails, times out, or produces invalid output.
 */
async function developRawWithDcraw(
  rawPath: string,
  options: { halfSize: boolean; signal?: AbortSignal }
): Promise<Buffer | null> {
  const { halfSize, signal } = options;
  throwIfAborted(signal);

  const args = halfSize
    ? ["-h", "-c", "-w", "-T", rawPath]
    : ["-c", "-w", "-T", rawPath];

  try {
    const stdout = await execFileBuffer(
      "dcraw",
      args,
      {
        encoding: "buffer",
        maxBuffer: halfSize ? 100 * 1024 * 1024 : 200 * 1024 * 1024,
        timeout: CHILD_TIMEOUT_MS,
      },
      signal
    );

    if (!stdout || stdout.length === 0) {
      return null;
    }

    throwIfAborted(signal);
    const meta = await sharp(stdout).metadata();
    const w = meta.width || 0;
    const h = meta.height || 0;
    if (w < 100 || h < 100) {
      return null;
    }
    return stdout;
  } catch (err) {
    if (isAbortError(err)) throw err;
    return null;
  }
}

function orientationToDegrees(orientation: unknown): number {
  if (typeof orientation === "number") {
    if (orientation === 3) return 180;
    if (orientation === 6) return 90;
    if (orientation === 8) return 270;
    return 0;
  }

  if (typeof orientation === "string") {
    const o = orientation.toLowerCase();
    if (o.includes("rotate 180")) return 180;
    if (o.includes("rotate 90 cw")) return 90;
    if (o.includes("rotate 270 cw")) return 270;
  }

  return 0;
}

async function getMetadataRotationDegrees(
  filePath: string,
  signal?: AbortSignal
): Promise<number> {
  throwIfAborted(signal);
  try {
    const tags = await mediaExiftool.read(filePath, ["-fast2", "-Orientation"]);
    return orientationToDegrees(tags.Orientation);
  } catch {
    return 0;
  }
}

export async function getThumbnail(
  filePath: string,
  signal?: AbortSignal
): Promise<string> {
  throwIfAborted(signal);
  const cached = cacheKey(filePath, THUMB_SIZE);

  if (await isCacheFresh(cached, filePath)) {
    return cached;
  }

  return runDeduplicated(
    cached,
    thumbQueue,
    0,
    async (taskSignal) => {
      throwIfAborted(taskSignal);
      await ensureFileMaterialized(filePath);
      throwIfAborted(taskSignal);
      await ensureCacheDir();

      if (await isCacheFresh(cached, filePath)) {
        return cached;
      }

      if (isHeic(filePath)) {
        await convertHeicWithSips(filePath, cached, THUMB_SIZE, 80, taskSignal);
      } else if (isRaw(filePath)) {
        const previewBuf = await extractRawPreview(filePath, THUMB_SIZE, taskSignal);
        const rotation = await getMetadataRotationDegrees(filePath, taskSignal);
        let pipeline = sharp(previewBuf);
        if (rotation !== 0) {
          pipeline = pipeline.rotate(rotation);
        } else {
          // Fall back to embedded orientation if present
          pipeline = pipeline.rotate();
        }
        await writeSharpAtomic(
          pipeline.resize(THUMB_SIZE, THUMB_SIZE, { fit: "inside" }).jpeg({ quality: 80 }),
          cached,
          taskSignal
        );
      } else {
        await writeSharpAtomic(
          sharp(filePath)
            .rotate()
            .resize(THUMB_SIZE, THUMB_SIZE, { fit: "inside" })
            .jpeg({ quality: 80 }),
          cached,
          taskSignal
        );
      }

      return cached;
    },
    signal
  );
}

export async function getPreview(
  filePath: string,
  signal?: AbortSignal
): Promise<string> {
  throwIfAborted(signal);
  const cached = cacheKey(filePath, PREVIEW_SIZE);

  if (await isCacheFresh(cached, filePath)) {
    return cached;
  }

  return runDeduplicated(
    cached,
    previewQueue,
    10,
    async (taskSignal) => {
      throwIfAborted(taskSignal);
      await ensureFileMaterialized(filePath);
      throwIfAborted(taskSignal);
      await ensureCacheDir();

      if (await isCacheFresh(cached, filePath)) {
        return cached;
      }

      if (isHeic(filePath)) {
        await convertHeicWithSips(filePath, cached, PREVIEW_SIZE, 90, taskSignal);
      } else if (isRaw(filePath)) {
        let rawBuf: Buffer;
        const developed = await developRawWithDcraw(filePath, {
          halfSize: true,
          signal: taskSignal,
        });
        if (developed) {
          rawBuf = developed;
        } else {
          rawBuf = await extractRawPreview(filePath, PREVIEW_SIZE, taskSignal);
        }

        // dcraw applies camera orientation by default; embedded previews need manual rotation
        const rotation = developed
          ? 0
          : await getMetadataRotationDegrees(filePath, taskSignal);
        let pipeline = sharp(rawBuf);
        if (rotation !== 0) {
          pipeline = pipeline.rotate(rotation);
        } else {
          pipeline = pipeline.rotate();
        }

        try {
          await writeSharpAtomic(
            pipeline
              .resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: "inside" })
              .jpeg({ quality: 90 }),
            cached,
            taskSignal
          );
        } catch (err) {
          if (isAbortError(err)) throw err;
          if (developed) {
            rawBuf = await extractRawPreview(filePath, PREVIEW_SIZE, taskSignal);
            const fallbackRotation = await getMetadataRotationDegrees(filePath, taskSignal);
            pipeline = sharp(rawBuf);
            if (fallbackRotation !== 0) {
              pipeline = pipeline.rotate(fallbackRotation);
            } else {
              pipeline = pipeline.rotate();
            }
            await writeSharpAtomic(
              pipeline
                .resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: "inside" })
                .jpeg({ quality: 90 }),
              cached,
              taskSignal
            );
          } else {
            throw new Error(`Cannot process RAW: ${filePath}`);
          }
        }
      } else {
        await writeSharpAtomic(
          sharp(filePath)
            .rotate()
            .resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: "inside" })
            .jpeg({ quality: 90 }),
          cached,
          taskSignal
        );
      }

      return cached;
    },
    signal
  );
}

export async function getLightboxFull(
  filePath: string,
  signal?: AbortSignal
): Promise<string> {
  throwIfAborted(signal);

  if (!isHeic(filePath) && !needsLightboxSharpConvert(filePath) && !isRaw(filePath)) {
    await ensureFileMaterialized(filePath);
    throwIfAborted(signal);
    return filePath;
  }

  const cached = cacheKeyVariant(filePath, "lightbox-full");
  if (await isCacheFresh(cached, filePath)) {
    return cached;
  }

  return runDeduplicated(
    cached,
    previewQueue,
    20,
    async (taskSignal) => {
      throwIfAborted(taskSignal);
      await ensureFileMaterialized(filePath);
      throwIfAborted(taskSignal);
      await ensureCacheDir();

      if (await isCacheFresh(cached, filePath)) {
        return cached;
      }

      if (isHeic(filePath)) {
        await convertHeicWithSips(filePath, cached, undefined, 98, taskSignal);
        return cached;
      }

      if (needsLightboxSharpConvert(filePath)) {
        await writeSharpAtomic(
          sharp(filePath)
            .rotate()
            .jpeg({ quality: 100, chromaSubsampling: "4:4:4" }),
          cached,
          taskSignal
        );
        return cached;
      }

      let rawBuf: Buffer;
      const developed = await developRawWithDcraw(filePath, {
        halfSize: false,
        signal: taskSignal,
      });
      if (developed) {
        rawBuf = developed;
      } else {
        rawBuf = await extractRawPreview(filePath, PREVIEW_SIZE, taskSignal);
      }

      // dcraw applies camera orientation by default; embedded previews need manual rotation
      const rotation = developed
        ? 0
        : await getMetadataRotationDegrees(filePath, taskSignal);
      let pipeline = sharp(rawBuf);
      if (rotation !== 0) {
        pipeline = pipeline.rotate(rotation);
      } else {
        pipeline = pipeline.rotate();
      }

      try {
        await writeSharpAtomic(
          pipeline.jpeg({ quality: 100, chromaSubsampling: "4:4:4" }),
          cached,
          taskSignal
        );
      } catch (err) {
        if (isAbortError(err)) throw err;
        if (developed) {
          rawBuf = await extractRawPreview(filePath, PREVIEW_SIZE, taskSignal);
          const fallbackRotation = await getMetadataRotationDegrees(filePath, taskSignal);
          pipeline = sharp(rawBuf);
          if (fallbackRotation !== 0) {
            pipeline = pipeline.rotate(fallbackRotation);
          } else {
            pipeline = pipeline.rotate();
          }
          await writeSharpAtomic(
            pipeline.jpeg({ quality: 100, chromaSubsampling: "4:4:4" }),
            cached,
            taskSignal
          );
        } else {
          throw new Error(`Cannot process RAW for lightbox: ${filePath}`);
        }
      }

      return cached;
    },
    signal
  );
}
