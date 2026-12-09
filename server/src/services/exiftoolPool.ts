import { ExifTool } from "exiftool-vendored";

// Separate ExifTool pools so heavy RAW thumbnail/preview extraction never starves
// folder ratings, rating writes, or metadata reads.
export const mediaExiftool = new ExifTool({
  maxProcs: 2,
  taskTimeoutMillis: 15_000,
});

export const metaExiftool = new ExifTool({
  maxProcs: 2,
  taskTimeoutMillis: 15_000,
});

async function endInstance(instance: ExifTool): Promise<void> {
  try {
    await Promise.race([
      instance.end(true),
      new Promise<void>((resolve) => setTimeout(resolve, 400)),
    ]);
    await instance.end(false).catch(() => {});
  } catch {
    // Ignore exiftool shutdown errors
  }
}

export async function endAllExiftools(): Promise<void> {
  await Promise.all([endInstance(mediaExiftool), endInstance(metaExiftool)]);
}
