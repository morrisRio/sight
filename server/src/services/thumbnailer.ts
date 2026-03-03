import sharp from "sharp";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { exiftool } from "exiftool-vendored";

import os from "os";

const CACHE_DIR = path.join(os.tmpdir(), "bridge-mvp-cache");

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
    .update(filePath)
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

export async function getThumbnail(filePath: string): Promise<string> {
  await ensureCacheDir();
  const cached = cacheKey(filePath, THUMB_SIZE);

  if (await isCacheFresh(cached, filePath)) {
    return cached;
  }

  if (isRaw(filePath)) {
    const previewBuf = await extractRawPreview(filePath);
    await sharp(previewBuf)
      .resize(THUMB_SIZE, THUMB_SIZE, { fit: "inside" })
      .jpeg({ quality: 80 })
      .toFile(cached);
  } else {
    await sharp(filePath)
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
    await sharp(previewBuf)
      .resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: "inside" })
      .jpeg({ quality: 90 })
      .toFile(cached);
  } else {
    await sharp(filePath)
      .resize(PREVIEW_SIZE, PREVIEW_SIZE, { fit: "inside" })
      .jpeg({ quality: 90 })
      .toFile(cached);
  }

  return cached;
}
