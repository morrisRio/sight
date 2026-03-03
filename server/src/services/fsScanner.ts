import fs from "fs/promises";
import path from "path";

const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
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

export interface FolderItem {
  name: string;
  absolutePath: string;
  type: "folder";
}

export interface ImageItem {
  id: string;
  fileName: string;
  absolutePath: string;
  extension: string;
  size: number;
  modifiedAt: string;
  type: "image";
}

export interface ScanResult {
  folders: FolderItem[];
  images: ImageItem[];
  currentPath: string;
  parentPath: string | null;
}

export async function scanFolder(folderPath: string): Promise<ScanResult> {
  const resolved = path.resolve(folderPath);
  const entries = await fs.readdir(resolved, { withFileTypes: true });

  const folders: FolderItem[] = [];
  const images: ImageItem[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;

    const absolutePath = path.join(resolved, entry.name);

    if (entry.isDirectory()) {
      folders.push({ name: entry.name, absolutePath, type: "folder" });
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (IMAGE_EXTENSIONS.has(ext)) {
        const stat = await fs.stat(absolutePath);
        images.push({
          id: Buffer.from(absolutePath).toString("base64url"),
          fileName: entry.name,
          absolutePath,
          extension: ext,
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          type: "image",
        });
      }
    }
  }

  folders.sort((a, b) => a.name.localeCompare(b.name));
  images.sort((a, b) => a.fileName.localeCompare(b.fileName));

  const parentPath =
    resolved === path.parse(resolved).root
      ? null
      : path.dirname(resolved);

  return { folders, images, currentPath: resolved, parentPath };
}
