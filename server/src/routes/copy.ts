import { Router, Request, Response } from "express";
import fs from "fs/promises";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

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

  try {
    await fs.mkdir(destinationFolder, { recursive: true });
  } catch (err: any) {
    res
      .status(500)
      .json({ error: `Cannot create destination: ${err.message}` });
    return;
  }

  const results: { file: string; success: boolean; error?: string }[] = [];

  for (const filePath of files) {
    const destPath = path.join(destinationFolder, path.basename(filePath));
    try {
      if (operation === "move") {
        await fs.rename(filePath, destPath).catch(async () => {
          await fs.copyFile(filePath, destPath);
          await fs.unlink(filePath);
        });
      } else {
        await fs.copyFile(filePath, destPath);
      }
      results.push({ file: filePath, success: true });
    } catch (err: any) {
      results.push({ file: filePath, success: false, error: err.message });
    }
  }

  res.json({ results });
});
