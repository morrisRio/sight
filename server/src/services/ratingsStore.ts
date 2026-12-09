import fs from "fs/promises";
import path from "path";
import { metaExiftool } from "./exiftoolPool";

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

interface CachedRatingEntry {
  mtimeKey: string;
  size: number;
  rating: number;
}

const MAX_CACHE_ENTRIES = 10_000;
const ratingsCache = new Map<string, CachedRatingEntry>();

function isRaw(filePath: string): boolean {
  return RAW_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function xmpSidecarPath(filePath: string): string {
  return filePath + ".xmp";
}

function storeCachedRating(
  filePath: string,
  mtimeKey: string,
  size: number,
  rating: number
): void {
  if (ratingsCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = ratingsCache.keys().next().value;
    if (oldestKey !== undefined) {
      ratingsCache.delete(oldestKey);
    }
  }
  ratingsCache.set(filePath, { mtimeKey, size, rating });
}

export function getCachedRating(
  filePath: string,
  mtimeKey: string,
  size: number
): number | undefined {
  const entry = ratingsCache.get(filePath);
  if (!entry) return undefined;
  if (entry.mtimeKey === mtimeKey && entry.size === size) {
    return entry.rating;
  }
  return undefined;
}

export async function updateCachedRating(
  filePath: string,
  rating: number
): Promise<void> {
  try {
    const stat = await fs.stat(filePath);
    storeCachedRating(filePath, stat.mtime.toISOString(), stat.size, rating);
  } catch {
    ratingsCache.delete(filePath);
  }
}

export async function readRating(
  filePath: string,
  signal?: AbortSignal
): Promise<number> {
  if (signal?.aborted) return 0;

  try {
    let rating = 0;
    if (isRaw(filePath)) {
      const sidecar = xmpSidecarPath(filePath);
      try {
        await fs.access(sidecar);
        if (signal?.aborted) return 0;
        const tags = await metaExiftool.read(sidecar, ["-fast2", "-Rating"]);
        rating = typeof tags.Rating === "number" ? tags.Rating : 0;
      } catch {
        rating = 0;
      }
    } else {
      const tags = await metaExiftool.read(filePath, ["-fast2", "-Rating"]);
      rating = typeof tags.Rating === "number" ? tags.Rating : 0;
    }

    try {
      const stat = await fs.stat(filePath);
      storeCachedRating(filePath, stat.mtime.toISOString(), stat.size, rating);
    } catch {
      // Ignore stat failures
    }

    return rating;
  } catch (err: any) {
    if (!signal?.aborted) {
      console.error(`Failed to read rating for ${filePath}:`, err?.message || err);
    }
    return 0;
  }
}

export interface FolderRatingTarget {
  absolutePath: string;
  modifiedAt: string;
  size: number;
}

export async function readRatingsForFolder(
  images: FolderRatingTarget[],
  signal?: AbortSignal
): Promise<Record<string, number>> {
  const ratings: Record<string, number> = {};
  const toRead: FolderRatingTarget[] = [];

  for (const img of images) {
    const cached = getCachedRating(img.absolutePath, img.modifiedAt, img.size);
    if (cached !== undefined) {
      ratings[img.absolutePath] = cached;
    } else {
      toRead.push(img);
    }
  }

  const BATCH_SIZE = 4;
  for (let i = 0; i < toRead.length; i += BATCH_SIZE) {
    if (signal?.aborted) break;
    const batch = toRead.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (img) => {
        if (signal?.aborted) return;
        const rating = await readRating(img.absolutePath, signal);
        if (!signal?.aborted) {
          ratings[img.absolutePath] = rating;
        }
      })
    );
  }

  return ratings;
}
