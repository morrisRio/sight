import { exiftool } from "exiftool-vendored";
import fs from "fs/promises";
import path from "path";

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

function xmpSidecarPath(filePath: string): string {
  return filePath + ".xmp";
}

export async function readRating(filePath: string): Promise<number> {
  try {
    if (isRaw(filePath)) {
      const sidecar = xmpSidecarPath(filePath);
      try {
        await fs.access(sidecar);
        const tags = await exiftool.read(sidecar);
        return typeof tags.Rating === "number" ? tags.Rating : 0;
      } catch {
        return 0;
      }
    }

    const tags = await exiftool.read(filePath);
    return typeof tags.Rating === "number" ? tags.Rating : 0;
  } catch (err: any) {
    console.error(`Failed to read rating for ${filePath}:`, err.message);
    return 0;
  }
}

export async function readRatingsForFolder(
  imagePaths: string[]
): Promise<Record<string, number>> {
  const ratings: Record<string, number> = {};

  const BATCH_SIZE = 5;
  for (let i = 0; i < imagePaths.length; i += BATCH_SIZE) {
    const batch = imagePaths.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (p) => {
        ratings[p] = await readRating(p);
      })
    );
  }

  return ratings;
}
