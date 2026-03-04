import sharp from "sharp";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";
import { exiftool } from "exiftool-vendored";

import os from "os";

const CACHE_DIR = path.join(os.tmpdir(), "bridge-mvp-cache");
const CACHE_VERSION = "v8";

const THUMB_SIZE = 256;
const PREVIEW_SIZE = 1920;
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

function isRaw(filePath: string): boolean {
  return RAW_EXTENSIONS.has(path.extname(filePath).toLowerCase());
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
    return cacheStat.mtime >= sourceStat.mtime;
  } catch {
    return false;
  }
}

async function extractRawPreview(rawPath: string): Promise<Buffer> {
  const candidates: Buffer[] = [];
  const tagsToTry: Array<"JpgFromRaw" | "PreviewImage" | "ThumbnailImage"> = [
    "JpgFromRaw",    // Often full-size or large; best quality
    "PreviewImage",  // Medium preview
    "ThumbnailImage", // Small fallback
  ];

  for (const tag of tagsToTry) {
    try {
      const buf = await exiftool.extractBinaryTagToBuffer(tag, rawPath);
      if (buf && buf.length > 0) candidates.push(buf);
    } catch {
      // Tag not available
    }
  }

  if (candidates.length === 0) {
    throw new Error(`Cannot extract preview from ${rawPath}`);
  }

  // Use the preview with largest pixel dimensions (best quality)
  let best = candidates[0];
  let bestPixels = 0;

  for (const buf of candidates) {
    try {
      const meta = await sharp(buf).metadata();
      const w = meta.width || 0;
      const h = meta.height || 0;
      const pixels = w * h;
      if (pixels > bestPixels) {
        bestPixels = pixels;
        best = buf;
      }
    } catch {
      // If we can't read metadata, prefer larger buffer
      if (buf.length > best.length) best = buf;
    }
  }

  return best;
}

/**
 * Develop RAW using dcraw for true RAW rendering (different from embedded preview).
 * Returns null if dcraw is not available, fails, or produces invalid output.
 */
async function developRawWithDcraw(rawPath: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    execFile(
      "dcraw",
      ["-c", "-w", "-T", rawPath],
      { encoding: "buffer", maxBuffer: 100 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout || stdout.length === 0) {
          resolve(null);
          return;
        }
        sharp(stdout)
          .metadata()
          .then((meta) => {
            const w = meta.width || 0;
            const h = meta.height || 0;
            if (w < 100 || h < 100) {
              resolve(null);
            } else {
              resolve(stdout);
            }
          })
          .catch(() => resolve(null));
      }
    );
  });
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

async function getMetadataRotationDegrees(filePath: string): Promise<number> {
  try {
    const tags = await exiftool.read(filePath);
    return orientationToDegrees(tags.Orientation);
  } catch {
    return 0;
  }
}

export async function getThumbnail(filePath: string): Promise<string> {
  await ensureCacheDir();
  const cached = cacheKey(filePath, THUMB_SIZE);

  if (await isCacheFresh(cached, filePath)) {
    return cached;
  }

  if (isRaw(filePath)) {
    const previewBuf = await extractRawPreview(filePath);
    const rotation = await getMetadataRotationDegrees(filePath);
    let pipeline = sharp(previewBuf);
    if (rotation !== 0) {
      pipeline = pipeline.rotate(rotation);
    } else {
      // Fall back to embedded orientation if present
      pipeline = pipeline.rotate();
    }
    await pipeline.resize(THUMB_SIZE, THUMB_SIZE, { fit: "inside" }).jpeg({ quality: 80 }).toFile(cached);
  } else {
    await sharp(filePath)
      .rotate()
      .resize(THUMB_SIZE, THUMB_SIZE, { fit: "inside" })
      .jpeg({ quality: 80 })
      .toFile(cached);
  }

  return cached;
}

export async function getPreview(filePath: string): Promise<string> {
  await ensureCacheDir();
  const cached = cacheKey(filePath, PREVIEW_SIZE);

  if (await isCacheFresh(cached, filePath)) {
    return cached;
  }

  if (isRaw(filePath)) {
    let rawBuf: Buffer;
    const developed = await developRawWithDcraw(filePath);
    if (developed) {
      rawBuf = developed;
    } else {
      rawBuf = await extractRawPreview(filePath);
    }

    // dcraw applies camera orientation by default; embedded previews need manual rotation
    const rotation = developed ? 0 : await getMetadataRotationDegrees(filePath);
    let pipeline = sharp(rawBuf);
    if (rotation !== 0) {
      pipeline = pipeline.rotate(rotation);
    } else {
      pipeline = pipeline.rotate();
    }

    try {
      await pipeline.resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: "inside" }).jpeg({ quality: 90 }).toFile(cached);
    } catch {
      if (developed) {
        rawBuf = await extractRawPreview(filePath);
        const fallbackRotation = await getMetadataRotationDegrees(filePath);
        pipeline = sharp(rawBuf);
        if (fallbackRotation !== 0) {
          pipeline = pipeline.rotate(fallbackRotation);
        } else {
          pipeline = pipeline.rotate();
        }
        await pipeline.resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: "inside" }).jpeg({ quality: 90 }).toFile(cached);
      } else {
        throw new Error(`Cannot process RAW: ${filePath}`);
      }
    }
  } else {
    await sharp(filePath)
      .rotate()
      .resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: "inside" })
      .jpeg({ quality: 90 })
      .toFile(cached);
  }

  return cached;
}

export async function getLightboxFull(filePath: string): Promise<string> {
  if (!isRaw(filePath)) {
    return filePath;
  }

  await ensureCacheDir();
  const cached = cacheKeyVariant(filePath, "lightbox-full");

  if (await isCacheFresh(cached, filePath)) {
    return cached;
  }

  let rawBuf: Buffer;
  const developed = await developRawWithDcraw(filePath);
  if (developed) {
    rawBuf = developed;
  } else {
    rawBuf = await extractRawPreview(filePath);
  }

  // dcraw applies camera orientation by default; embedded previews need manual rotation
  const rotation = developed ? 0 : await getMetadataRotationDegrees(filePath);
  let pipeline = sharp(rawBuf);
  if (rotation !== 0) {
    pipeline = pipeline.rotate(rotation);
  } else {
    pipeline = pipeline.rotate();
  }

  try {
    await pipeline
      .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
      .toFile(cached);
  } catch {
    if (developed) {
      rawBuf = await extractRawPreview(filePath);
      const fallbackRotation = await getMetadataRotationDegrees(filePath);
      pipeline = sharp(rawBuf);
      if (fallbackRotation !== 0) {
        pipeline = pipeline.rotate(fallbackRotation);
      } else {
        pipeline = pipeline.rotate();
      }
      await pipeline
        .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
        .toFile(cached);
    } else {
      throw new Error(`Cannot process RAW for lightbox: ${filePath}`);
    }
  }

  return cached;
}
