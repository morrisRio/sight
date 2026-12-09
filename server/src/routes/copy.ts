import { Router, Request, Response } from "express";
import fs from "fs/promises";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { ensureFileMaterialized } from "../services/cloudSources";
import {
  clearCutClipboard,
  getFileClipboard,
  setFileClipboard,
} from "../services/fileClipboard";

export const copyRouter = Router();
const execFileAsync = promisify(execFile);

function escapeAppleScriptString(input: string): string {
  return input.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

async function pickFolderMac(prompt: string, initialPath?: string): Promise<string | null> {
  try {
    let defaultLocationClause = "";
    if (initialPath) {
      try {
        const stat = await fs.stat(initialPath);
        if (stat.isDirectory()) {
          defaultLocationClause = ` default location POSIX file "${escapeAppleScriptString(initialPath)}"`;
        }
      } catch {
        // Ignore invalid initial path and fall back to system default picker location.
      }
    }

    const { stdout } = await execFileAsync("osascript", [
      "-e",
      `POSIX path of (choose folder with prompt "${escapeAppleScriptString(prompt)}"${defaultLocationClause})`,
    ]);
    const folder = stdout.trim();
    return folder || null;
  } catch (err: any) {
    const msg = `${err?.message || ""}\n${err?.stderr || ""}`;
    if (msg.includes("-128")) {
      // User cancelled the native folder picker.
      return null;
    }
    throw err;
  }
}

copyRouter.post("/pick-folder", async (req: Request, res: Response) => {
  if (process.platform !== "darwin") {
    res.status(501).json({ error: "Native folder picker is only supported on macOS." });
    return;
  }

  const operation = (req.body?.operation as "copy" | "move" | undefined) ?? "copy";
  const initialPath = (req.body?.initialPath as string | undefined) ?? undefined;
  const prompt =
    operation === "move"
      ? "Select destination folder for Move"
      : "Select destination folder for Copy";

  try {
    const folder = await pickFolderMac(prompt, initialPath);
    res.json({ folder });
  } catch (err: any) {
    res.status(500).json({ error: `Failed to open folder picker: ${err.message}` });
  }
});

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function uniqueDestination(destinationFolder: string, fileName: string): Promise<string> {
  const parsed = path.parse(fileName);
  let candidate = path.join(destinationFolder, fileName);
  let n = 2;
  while (await fileExists(candidate)) {
    candidate = path.join(destinationFolder, `${parsed.name} ${n}${parsed.ext}`);
    n += 1;
  }
  return candidate;
}

async function transferFiles(
  files: string[],
  destinationFolder: string,
  operation: "copy" | "move",
  renameOnConflict: boolean
): Promise<{ file: string; success: boolean; error?: string }[]> {
  await fs.mkdir(destinationFolder, { recursive: true });
  const destRoot = path.resolve(destinationFolder);
  const results: { file: string; success: boolean; error?: string }[] = [];

  for (const filePath of files) {
    const source = path.resolve(filePath);
    try {
      await ensureFileMaterialized(source);
      let destPath = path.join(destRoot, path.basename(source));
      if (path.resolve(destPath) === source) {
        if (operation === "move") {
          results.push({ file: source, success: true });
          continue;
        }
        destPath = await uniqueDestination(destRoot, path.basename(source));
      } else if (renameOnConflict && (await fileExists(destPath))) {
        destPath = await uniqueDestination(destRoot, path.basename(source));
      }

      if (operation === "move") {
        await fs.rename(source, destPath).catch(async () => {
          await fs.copyFile(source, destPath);
          await fs.unlink(source);
        });
      } else {
        await fs.copyFile(source, destPath);
      }
      results.push({ file: source, success: true });
    } catch (err: any) {
      results.push({ file: source, success: false, error: err.message });
    }
  }

  return results;
}

copyRouter.post("/clipboard", async (req: Request, res: Response) => {
  const { files, operation } = req.body as {
    files?: string[];
    operation?: "copy" | "cut";
  };
  if (!files?.length || (operation !== "copy" && operation !== "cut")) {
    res.status(400).json({ error: "files array and operation copy|cut are required" });
    return;
  }

  try {
    await setFileClipboard(files, operation);
    res.json({ success: true, count: files.length, operation });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to copy files to the clipboard" });
  }
});

copyRouter.post("/paste", async (req: Request, res: Response) => {
  const destinationFolder = req.body?.destinationFolder as string | undefined;
  if (!destinationFolder) {
    res.status(400).json({ error: "destinationFolder is required" });
    return;
  }

  try {
    const clip = await getFileClipboard();
    if (clip.files.length === 0) {
      res.json({ operation: clip.operation, results: [] });
      return;
    }
    const operation = clip.operation === "cut" ? "move" : "copy";
    const results = await transferFiles(clip.files, destinationFolder, operation, true);
    if (
      operation === "move" &&
      results.length > 0 &&
      results.every((result) => result.success)
    ) {
      await clearCutClipboard();
    }
    res.json({ operation, results });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to paste files" });
  }
});

copyRouter.post("/", async (req: Request, res: Response) => {
  const { files, destinationFolder, operation } = req.body as {
    files: string[];
    destinationFolder: string;
    operation: "copy" | "move";
  };

  if (!files?.length || !destinationFolder) {
    res
      .status(400)
      .json({ error: "files array and destinationFolder are required" });
    return;
  }

  if (operation !== "copy" && operation !== "move") {
    res.status(400).json({ error: "operation must be copy or move" });
    return;
  }

  try {
    const results = await transferFiles(files, destinationFolder, operation, false);
    res.json({ results });
  } catch (err: any) {
    res
      .status(500)
      .json({ error: `Cannot create destination: ${err.message}` });
  }
});
