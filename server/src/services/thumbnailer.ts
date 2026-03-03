import sharp from "sharp";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { exiftool } from "exiftool-vendored";

import os from "os";

const CACHE_DIR = path.join(os.tmpdir(), "bridge-mvp-cache");
const CACHE_VERSION = "v2";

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
  try {
    const buf = await exiftool.extractBinaryTagToBuffer(
      "PreviewImage",
      rawPath
    );
    if (buf && buf.length > 0) return buf;
  } catch {
    // PreviewImage tag not available
  }

  try {
    const buf = await exiftool.extractBinaryTagToBuffer(
      "JpgFromRaw",
      rawPath
    );
    if (buf && buf.length > 0) return buf;
  } catch {
    // JpgFromRaw tag not available
  }

  try {
    const buf = await exiftool.extractBinaryTagToBuffer(
      "ThumbnailImage",
      rawPath
    );
    if (buf && buf.length > 0) return buf;
  } catch {
    // ThumbnailImage tag not available
  }

  throw new Error(`Cannot extract preview from ${rawPath}`);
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
    const previewBuf = await extractRawPreview(filePath);
    const rotation = await getMetadataRotationDegrees(filePath);
    let pipeline = sharp(previewBuf);
    if (rotation !== 0) {
      pipeline = pipeline.rotate(rotation);
    } else {
      pipeline = pipeline.rotate();
    }
    await pipeline.resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: "inside" }).jpeg({ quality: 90 }).toFile(cached);
  } else {
    await sharp(filePath)
      .rotate()
      .resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: "inside" })
      .jpeg({ quality: 90 })
      .toFile(cached);
  }

  return cached;
}
