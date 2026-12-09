import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { ensureFileMaterialized } from "./cloudSources";
import { getPreview } from "./thumbnailer";

const execFileAsync = promisify(execFile);

export type ClipboardOperation = "copy" | "cut";

interface MemoryClipboard {
  files: string[];
  operation: ClipboardOperation;
}

let memoryClipboard: MemoryClipboard | null = null;

async function canonicalPath(filePath: string): Promise<string> {
  try {
    return await fs.realpath(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

function samePathList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const norm = (p: string) => path.resolve(p);
  const left = a.map(norm).sort();
  const right = b.map(norm).sort();
  return left.every((p, i) => p === right[i]);
}

const WRITE_CLIPBOARD_SCRIPT = `
function run(argv) {
  ObjC.import("AppKit");
  const pb = $.NSPasteboard.generalPasteboard;
  pb.clearContents;
  const items = $.NSMutableArray.alloc.init;
  for (let i = 0; i < argv.length; i += 2) {
    const filePath = argv[i];
    const imagePath = argv[i + 1];
    const item = $.NSPasteboardItem.alloc.init;
    const fileURL = $.NSURL.fileURLWithPath(filePath);
    item.setStringForType(fileURL.absoluteString, "public.file-url");
    if (imagePath) {
      const image = $.NSImage.alloc.initWithContentsOfURL($.NSURL.fileURLWithPath(imagePath));
      if (image && !image.isNil()) {
        const tiff = image.TIFFRepresentation;
        if (tiff && !tiff.isNil()) {
          item.setDataForType(tiff, "public.tiff");
          const rep = $.NSBitmapImageRep.alloc.initWithData(tiff);
          if (rep && !rep.isNil()) {
            const png = rep.representationUsingTypeProperties(4, $.NSDictionary.dictionary);
            if (png && !png.isNil()) item.setDataForType(png, "public.png");
          }
        }
      }
    }
    items.addObject(item);
  }
  if (!pb.writeObjects(items)) {
    throw new Error("Failed to write the pasteboard");
  }
}
`;

const READ_CLIPBOARD_SCRIPT = `
function run() {
  ObjC.import("AppKit");
  const pb = $.NSPasteboard.generalPasteboard;
  const paths = [];
  const items = pb.pasteboardItems;
  if (items && !items.isNil()) {
    for (let i = 0; i < items.count; i++) {
      const value = items.objectAtIndex(i).stringForType("public.file-url");
      if (!value || value.isNil()) continue;
      const url = $.NSURL.URLWithString(value);
      if (url && !url.isNil() && url.path && !url.path.isNil()) {
        paths.push(ObjC.unwrap(url.path));
      }
    }
  }
  if (paths.length === 0) {
    const names = pb.propertyListForType("NSFilenamesPboardType");
    if (names && !names.isNil()) {
      for (let i = 0; i < names.count; i++) {
        paths.push(ObjC.unwrap(names.objectAtIndex(i)));
      }
    }
  }
  return paths.join("\\n");
}
`;

async function runJxa(script: string, args: string[] = []): Promise<string> {
  const scriptPath = path.join(
    os.tmpdir(),
    `bridge-clipboard-${script === WRITE_CLIPBOARD_SCRIPT ? "write" : "read"}.js`
  );
  await fs.writeFile(scriptPath, script, "utf8");
  const { stdout } = await execFileAsync(
    "osascript",
    ["-l", "JavaScript", scriptPath, ...args],
    { timeout: 20_000 }
  );
  return stdout.trim();
}

async function imagePathForClipboard(filePath: string): Promise<string> {
  try {
    return await getPreview(filePath);
  } catch {
    return filePath;
  }
}

async function writeMacClipboard(files: string[]): Promise<void> {
  const args: string[] = [];
  for (const filePath of files) {
    args.push(filePath, await imagePathForClipboard(filePath));
  }
  await runJxa(WRITE_CLIPBOARD_SCRIPT, args);
}

async function readMacClipboard(): Promise<string[]> {
  const stdout = await runJxa(READ_CLIPBOARD_SCRIPT);
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export async function setFileClipboard(
  files: string[],
  operation: ClipboardOperation
): Promise<void> {
  const unique: string[] = [];
  for (const filePath of files) {
    await ensureFileMaterialized(filePath);
    const canonical = await canonicalPath(filePath);
    if (!unique.includes(canonical)) unique.push(canonical);
  }
  memoryClipboard = { files: unique, operation };
  if (process.platform === "darwin" && unique.length > 0) {
    await writeMacClipboard(unique);
  }
}

export async function getFileClipboard(): Promise<MemoryClipboard> {
  if (process.platform === "darwin") {
    try {
      const files = await Promise.all(
        (await readMacClipboard()).map((filePath) => canonicalPath(filePath))
      );
      if (files.length > 0) {
        if (memoryClipboard && samePathList(files, memoryClipboard.files)) {
          return { files, operation: memoryClipboard.operation };
        }
        return { files, operation: "copy" };
      }
    } catch {
      // Fall back to the in-app clipboard if the system clipboard cannot be read.
    }
  }
  return memoryClipboard ?? { files: [], operation: "copy" };
}

export async function clearCutClipboard(): Promise<void> {
  if (memoryClipboard?.operation !== "cut") return;
  memoryClipboard = null;
  if (process.platform === "darwin") {
    await execFileAsync("osascript", ["-e", 'set the clipboard to ""'], {
      timeout: 5_000,
    }).catch(() => {});
  }
}
