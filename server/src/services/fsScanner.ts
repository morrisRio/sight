import fs from "fs/promises";
import os from "os";
import path from "path";
import {
  getCloudFolders,
  isCloudRootPath,
  type CloudProvider,
} from "./cloudSources";
import { createAbortError } from "./requestAbort";

export const IMAGE_EXTENSIONS = new Set([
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
  /** Folder relative to the scanned folder ("" = top level). Set only by recursive scans. */
  relativeDir?: string;
}

export interface ScanResult {
  folders: FolderItem[];
  images: ImageItem[];
  currentPath: string;
  parentPath: string | null;
  /** True when images from subfolders are included. */
  recursive?: boolean;
  /** True when a recursive scan stopped at one of its limits. */
  truncated?: boolean;
}

export interface ScanOptions {
  recursive?: boolean;
  signal?: AbortSignal;
}

const RECURSIVE_MAX_IMAGES = 10_000;
const RECURSIVE_MAX_FOLDERS = 5_000;
const RECURSIVE_TIME_BUDGET_MS = 30_000;
const RECURSIVE_CONCURRENCY = 8;
// Package folders (photo libraries, Lightroom previews, apps) hold previews and
// derivatives rather than photos to browse, so recursive scans skip them.
const PACKAGE_DIR_PATTERN =
  /\.(app|bundle|framework|plugin|photoslibrary|photolibrary|migratedphotolibrary|aplibrary|lrdata|lrlibrary|imovielibrary|fcpbundle|tvlibrary|musiclibrary|xcassets)$/i;

function expandHomeDir(inputPath: string): string {
  if (inputPath === "~") return os.homedir();
  if (inputPath.startsWith("~/")) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

interface FolderEntries {
  folders: FolderItem[];
  images: ImageItem[];
  /** Subfolders reached through a symlink or an entry of unknown type. */
  linkedFolderPaths: Set<string>;
}

/** Lists the subfolders and images directly inside one folder. */
async function readFolderEntries(resolved: string): Promise<FolderEntries> {
  const entries = await fs.readdir(resolved, { withFileTypes: true });

  const folders: FolderItem[] = [];
  const linkedFolderPaths = new Set<string>();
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
      if (!entry.isDirectory()) linkedFolderPaths.add(absolutePath);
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

  return { folders, images, linkedFolderPaths };
}

/**
 * Adds the images of every folder below `root` to `images`, breadth-first.
 * Returns true when it stopped early at the image, folder or time limit.
 */
async function collectSubfolderImages(
  root: string,
  top: FolderEntries,
  images: ImageItem[],
  signal?: AbortSignal
): Promise<boolean> {
  const deadline = Date.now() + RECURSIVE_TIME_BUDGET_MS;
  const visited = new Set<string>();
  try {
    const rootStat = await fs.stat(root);
    visited.add(`${rootStat.dev}:${rootStat.ino}`);
  } catch {
    // The root was just listed; if stat fails, the cycle check simply starts below it.
  }

  // Real folders go first; folders reached through links wait until the end, so a
  // link to a folder inside the tree never takes the place of the folder itself.
  const queue: string[] = [];
  const linkedQueue: string[] = [];
  const enqueue = (listing: Pick<FolderEntries, "folders" | "linkedFolderPaths">) => {
    for (const f of listing.folders) {
      if (PACKAGE_DIR_PATTERN.test(f.name)) continue;
      (listing.linkedFolderPaths.has(f.absolutePath) ? linkedQueue : queue).push(f.absolutePath);
    }
  };
  enqueue(top);
  let foldersScanned = 0;
  let truncated = false;

  while (queue.length > 0 || linkedQueue.length > 0) {
    if (signal?.aborted) throw createAbortError();
    if (
      images.length >= RECURSIVE_MAX_IMAGES ||
      foldersScanned >= RECURSIVE_MAX_FOLDERS ||
      Date.now() > deadline
    ) {
      truncated = true;
      break;
    }

    const batch = (queue.length > 0 ? queue : linkedQueue).splice(0, RECURSIVE_CONCURRENCY);
    foldersScanned += batch.length;
    const listings = await Promise.all(
      batch.map(async (dir) => {
        try {
          // Symlinked folders can loop back; identify folders by device and inode.
          const dirStat = await fs.stat(dir);
          const id = `${dirStat.dev}:${dirStat.ino}`;
          if (visited.has(id)) return null;
          visited.add(id);
          return { dir, ...(await readFolderEntries(dir)) };
        } catch {
          return null; // Unreadable folder: skip it, keep the rest.
        }
      })
    );

    for (const listing of listings) {
      if (!listing) continue;
      const relativeDir = path.relative(root, listing.dir);
      for (const img of listing.images) {
        images.push({ ...img, relativeDir });
      }
      enqueue(listing);
    }
  }

  if (images.length > RECURSIVE_MAX_IMAGES) {
    images.length = RECURSIVE_MAX_IMAGES;
    truncated = true;
  }
  return truncated;
}

export async function scanFolder(
  folderPath: string,
  options: ScanOptions = {}
): Promise<ScanResult> {
  const resolved = path.resolve(expandHomeDir(folderPath));
  const top = await readFolderEntries(resolved);
  const { folders, images } = top;
  const fsRoot = path.parse(resolved).root;

  folders.sort((a, b) => a.name.localeCompare(b.name));

  // The filesystem root lists drives and cloud folders; flattening it would walk the whole disk.
  const recursive = Boolean(options.recursive) && resolved !== fsRoot;
  let truncated = false;
  if (recursive) {
    for (const img of images) img.relativeDir = "";
    truncated = await collectSubfolderImages(resolved, top, images, options.signal);
    // Group by subfolder (top level first), then by file name.
    images.sort(
      (a, b) =>
        (a.relativeDir ?? "").localeCompare(b.relativeDir ?? "") ||
        a.fileName.localeCompare(b.fileName)
    );
  } else {
    images.sort((a, b) => a.fileName.localeCompare(b.fileName));
  }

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

  return {
    folders: allFolders,
    images,
    currentPath: resolved,
    parentPath,
    ...(recursive ? { recursive: true, truncated } : {}),
  };
}
