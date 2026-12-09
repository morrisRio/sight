import fs from "fs/promises";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export type CloudProvider = "icloud" | "google-drive";

export interface CloudFolderItem {
  name: string;
  absolutePath: string;
  type: "folder";
  cloudProvider: CloudProvider;
  available: boolean;
  unavailableReason?: string;
}

const ICLOUD_DOCS_REL = path.join("Library", "Mobile Documents", "com~apple~CloudDocs");
const CLOUD_STORAGE_REL = path.join("Library", "CloudStorage");

const inFlightMaterializations = new Map<string, Promise<void>>();

async function isReadableDirectory(dirPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(dirPath);
    if (!stat.isDirectory()) return false;
    await fs.access(dirPath);
    return true;
  } catch {
    return false;
  }
}

async function safeRealpath(targetPath: string): Promise<string> {
  try {
    return await fs.realpath(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

function formatGoogleDriveName(dirName: string, multiple: boolean): string {
  if (!multiple) return "Google Drive";
  const match = dirName.match(/^GoogleDrive[-_ ]+(.+)$/i);
  if (match && match[1]) {
    return `Google Drive (${match[1]})`;
  }
  return dirName;
}

async function discoverGoogleDriveMounts(homeDir: string): Promise<{ name: string; absolutePath: string }[]> {
  const candidates: { rawName: string; absolutePath: string }[] = [];
  const seenRealPaths = new Set<string>();

  const addIfValidDir = async (candidatePath: string, rawName: string) => {
    if (!(await isReadableDirectory(candidatePath))) return;
    const real = await safeRealpath(candidatePath);
    if (seenRealPaths.has(real)) return;
    seenRealPaths.add(real);
    candidates.push({ rawName, absolutePath: path.resolve(candidatePath) });
  };

  // 1. Modern macOS FileProvider mounts (~/Library/CloudStorage/GoogleDrive-*)
  const cloudStorageDir = path.join(homeDir, CLOUD_STORAGE_REL);
  try {
    const entries = await fs.readdir(cloudStorageDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!/^GoogleDrive/i.test(entry.name)) continue;
      await addIfValidDir(path.join(cloudStorageDir, entry.name), entry.name);
    }
  } catch {
    // ~/Library/CloudStorage may not exist
  }

  // 2. Legacy / alternative mounts (~/Google Drive, /Volumes/GoogleDrive*)
  await addIfValidDir(path.join(homeDir, "Google Drive"), "Google Drive");
  await addIfValidDir("/Volumes/GoogleDrive", "Google Drive");
  try {
    const volumeEntries = await fs.readdir("/Volumes", { withFileTypes: true });
    for (const entry of volumeEntries) {
      if (!/^GoogleDrive/i.test(entry.name)) continue;
      await addIfValidDir(path.join("/Volumes", entry.name), entry.name);
    }
  } catch {
    // /Volumes may not be accessible on non-macOS
  }

  candidates.sort((a, b) => a.rawName.localeCompare(b.rawName));
  const multiple = candidates.length > 1;
  return candidates.map((c) => ({
    name: formatGoogleDriveName(c.rawName, multiple),
    absolutePath: c.absolutePath,
  }));
}

export async function getCloudFolders(): Promise<CloudFolderItem[]> {
  if (process.platform !== "darwin") {
    return [];
  }

  const homeDir = os.homedir();
  const result: CloudFolderItem[] = [];

  // iCloud Drive
  const icloudPath = path.join(homeDir, ICLOUD_DOCS_REL);
  if (await isReadableDirectory(icloudPath)) {
    result.push({
      name: "iCloud Drive",
      absolutePath: icloudPath,
      type: "folder",
      cloudProvider: "icloud",
      available: true,
    });
  } else {
    result.push({
      name: "iCloud Drive",
      absolutePath: icloudPath,
      type: "folder",
      cloudProvider: "icloud",
      available: false,
      unavailableReason:
        "iCloud Drive ist auf diesem Mac nicht aktiviert oder nicht erreichbar.",
    });
  }

  // Google Drive (via Google Drive for Desktop / CloudStorage)
  const googleDrives = await discoverGoogleDriveMounts(homeDir);
  if (googleDrives.length > 0) {
    for (const gd of googleDrives) {
      result.push({
        name: gd.name,
        absolutePath: gd.absolutePath,
        type: "folder",
        cloudProvider: "google-drive",
        available: true,
      });
    }
  } else {
    result.push({
      name: "Google Drive",
      absolutePath: path.join(homeDir, CLOUD_STORAGE_REL),
      type: "folder",
      cloudProvider: "google-drive",
      available: false,
      unavailableReason:
        "Google Drive für Desktop nicht gefunden. Installiere Google Drive für Desktop und melde dich an, damit es automatisch unter ~/Library/CloudStorage erscheint.",
    });
  }

  return result;
}

export async function isCloudRootPath(resolvedPath: string): Promise<boolean> {
  if (process.platform !== "darwin") return false;

  const targetResolved = path.resolve(resolvedPath);
  const homeDir = os.homedir();
  const icloudPath = path.join(homeDir, ICLOUD_DOCS_REL);
  const cloudStorageDir = path.join(homeDir, CLOUD_STORAGE_REL);
  const legacyGoogleDrive = path.join(homeDir, "Google Drive");

  // Fast path: skip scanning ~/Library/CloudStorage and /Volumes for normal local & SD card paths.
  const mightBeCloudRoot =
    targetResolved === icloudPath ||
    targetResolved === legacyGoogleDrive ||
    targetResolved.startsWith(cloudStorageDir + path.sep) ||
    /^\/Volumes\/GoogleDrive/i.test(targetResolved);
  if (!mightBeCloudRoot) return false;

  const cloudFolders = await getCloudFolders();
  const availableRoots = cloudFolders.filter((f) => f.available);
  if (availableRoots.length === 0) return false;

  const targetReal = await safeRealpath(targetResolved);

  for (const root of availableRoots) {
    const rootResolved = path.resolve(root.absolutePath);
    if (targetResolved === rootResolved) return true;
    const rootReal = await safeRealpath(rootResolved);
    if (targetReal === rootReal) return true;
  }

  return false;
}

export function icloudStubPathFor(filePath: string): string {
  return path.join(path.dirname(filePath), `.${path.basename(filePath)}.icloud`);
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * If a file is an evicted classic iCloud `.filename.icloud` stub, trigger `brctl download`
 * on macOS and wait briefly until the real file is materialized.
 */
export async function ensureFileMaterialized(filePath: string): Promise<void> {
  if (await fileExists(filePath)) return;
  if (process.platform !== "darwin") return;

  const stubPath = icloudStubPathFor(filePath);
  if (!(await fileExists(stubPath))) return;

  const existing = inFlightMaterializations.get(filePath);
  if (existing) {
    await existing;
    return;
  }

  const downloadPromise = (async () => {
    try {
      await execFileAsync("brctl", ["download", stubPath]);
    } catch {
      // Fallback: try passing the un-stubbed target path
      try {
        await execFileAsync("brctl", ["download", filePath]);
      } catch {
        // Ignore; we will still poll briefly in case download started
      }
    }

    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if (await fileExists(filePath)) return;
      await new Promise((r) => setTimeout(r, 250));
    }
  })();

  inFlightMaterializations.set(filePath, downloadPromise);
  try {
    await downloadPromise;
  } finally {
    inFlightMaterializations.delete(filePath);
  }
}
