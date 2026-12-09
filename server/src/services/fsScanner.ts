import fs from "fs/promises";
import os from "os";
import path from "path";
import {
  getCloudFolders,
  isCloudRootPath,
  type CloudProvider,
} from "./cloudSources";

const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".heic",
  ".heif",
  ".tif",
  ".tiff",
  ".gif",
  ".avif",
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
  cloudProvider?: CloudProvider;
  available?: boolean;
  unavailableReason?: string;
}

export interface ImageItem {
  id: string;
  fileName: string;
  absolutePath: string;
  extension: string;
  size: number;
  modifiedAt: string;
  type: "image";
  isCloudPlaceholder?: boolean;
}

export interface ScanResult {
  folders: FolderItem[];
  images: ImageItem[];
  currentPath: string;
  parentPath: string | null;
}

function expandHomeDir(inputPath: string): string {
  if (inputPath === "~") return os.homedir();
  if (inputPath.startsWith("~/")) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export async function scanFolder(folderPath: string): Promise<ScanResult> {
  const resolved = path.resolve(expandHomeDir(folderPath));
  const entries = await fs.readdir(resolved, { withFileTypes: true });

  const folders: FolderItem[] = [];
  const images: ImageItem[] = [];
  const seenImagePaths = new Set<string>();
  const icloudStubs: { realName: string; realPath: string; stubPath: string }[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      if (entry.name.endsWith(".icloud") && entry.name.length > ".icloud".length + 1) {
        const realName = entry.name.slice(1, -".icloud".length);
        const ext = path.extname(realName).toLowerCase();
        if (IMAGE_EXTENSIONS.has(ext)) {
          icloudStubs.push({
            realName,
            realPath: path.join(resolved, realName),
            stubPath: path.join(resolved, entry.name),
          });
        }
      }
      continue;
    }

    const absolutePath = path.join(resolved, entry.name);

    let isDir = entry.isDirectory();
    let isFile = entry.isFile();
    let stat: Awaited<ReturnType<typeof fs.stat>> | null = null;

    if (!isDir && !isFile) {
      // Symlinks and cloud FileProvider entries often report isSymbolicLink() or unknown type
      try {
        stat = await fs.stat(absolutePath);
        isDir = stat.isDirectory();
        isFile = stat.isFile();
      } catch {
        continue;
      }
    }

    if (isDir) {
      folders.push({ name: entry.name, absolutePath, type: "folder" });
    } else if (isFile) {
      const ext = path.extname(entry.name).toLowerCase();
      if (IMAGE_EXTENSIONS.has(ext)) {
        try {
          const fileStat = stat ?? (await fs.stat(absolutePath));
          const isDataless =
            typeof fileStat.blocks === "number" &&
            fileStat.size > 0 &&
            fileStat.blocks === 0;
          seenImagePaths.add(absolutePath);
          images.push({
            id: Buffer.from(absolutePath).toString("base64url"),
            fileName: entry.name,
            absolutePath,
            extension: ext,
            size: fileStat.size,
            modifiedAt: fileStat.mtime.toISOString(),
            type: "image",
            ...(isDataless ? { isCloudPlaceholder: true } : {}),
          });
        } catch {
          // Skip unreadable files instead of failing the entire folder scan
        }
      }
    }
  }

  for (const stub of icloudStubs) {
    if (seenImagePaths.has(stub.realPath)) continue;
    try {
      const stubStat = await fs.stat(stub.stubPath);
      const ext = path.extname(stub.realName).toLowerCase();
      images.push({
        id: Buffer.from(stub.realPath).toString("base64url"),
        fileName: stub.realName,
        absolutePath: stub.realPath,
        extension: ext,
        size: stubStat.size,
        modifiedAt: stubStat.mtime.toISOString(),
        type: "image",
        isCloudPlaceholder: true,
      });
    } catch {
      // Ignore vanished stub
    }
  }

  folders.sort((a, b) => a.name.localeCompare(b.name));
  images.sort((a, b) => a.fileName.localeCompare(b.fileName));

  const fsRoot = path.parse(resolved).root;
  let allFolders = folders;
  if (resolved === fsRoot) {
    const cloudFolders = await getCloudFolders();
    allFolders = [...cloudFolders, ...folders];
  }

  let parentPath: string | null;
  if (resolved === fsRoot) {
    parentPath = null;
  } else if (await isCloudRootPath(resolved)) {
    parentPath = fsRoot;
  } else {
    parentPath = path.dirname(resolved);
  }

  return { folders: allFolders, images, currentPath: resolved, parentPath };
}
