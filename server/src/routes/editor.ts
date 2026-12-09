import { Router, Request, Response } from "express";
import fs from "fs/promises";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { IMAGE_EXTENSIONS } from "../services/fsScanner";

export const editorRouter = Router();
const execFileAsync = promisify(execFile);

const MAX_FILES_PER_OPEN = 200;
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

// The API listens on all interfaces; launching apps is only allowed for this Mac.
function isLocalRequest(req: Request): boolean {
  return LOOPBACK_ADDRESSES.has(req.socket.remoteAddress ?? "");
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function isImageFile(p: string): Promise<boolean> {
  if (!path.isAbsolute(p) || !IMAGE_EXTENSIONS.has(path.extname(p).toLowerCase())) {
    return false;
  }
  try {
    return (await fs.stat(p)).isFile();
  } catch {
    return false;
  }
}

function appName(appPath: string): string {
  return path.basename(appPath.replace(/\/+$/, ""), ".app");
}

/** Shows the macOS "Choose Application" dialog and returns the chosen app. */
editorRouter.post("/pick-app", async (req: Request, res: Response) => {
  if (process.platform !== "darwin") {
    res.status(501).json({ error: "Choosing an app is only supported on macOS." });
    return;
  }
  if (!isLocalRequest(req)) {
    res.status(403).json({ error: "Only allowed from this computer." });
    return;
  }
  try {
    const { stdout } = await execFileAsync("/usr/bin/osascript", [
      "-e",
      'POSIX path of (choose application with prompt "Choose the app to edit images with" as alias)',
    ]);
    const appPath = stdout.trim().replace(/\/+$/, "");
    if (!appPath) {
      res.json({ app: null });
      return;
    }
    res.json({ app: { path: appPath, name: appName(appPath) } });
  } catch (err: any) {
    const msg = `${err?.message || ""}\n${err?.stderr || ""}`;
    if (msg.includes("-128")) {
      res.json({ app: null }); // The user cancelled the dialog.
      return;
    }
    res.status(500).json({ error: `Failed to open app picker: ${err.message}` });
  }
});

/** Opens image files in the given app, or in each file type's default app. */
editorRouter.post("/open", async (req: Request, res: Response) => {
  if (process.platform !== "darwin") {
    res.status(501).json({ error: "Opening in another app is only supported on macOS." });
    return;
  }
  if (!isLocalRequest(req)) {
    res.status(403).json({ error: "Only allowed from this computer." });
    return;
  }

  const files = req.body?.files;
  const app = req.body?.app ?? null;
  if (
    !Array.isArray(files) ||
    files.length === 0 ||
    files.length > MAX_FILES_PER_OPEN ||
    !files.every((f) => typeof f === "string")
  ) {
    res.status(400).json({ error: `files must list 1–${MAX_FILES_PER_OPEN} image paths` });
    return;
  }
  for (const file of files as string[]) {
    if (!(await isImageFile(file))) {
      res.status(400).json({ error: `Not an image file: ${path.basename(file)}` });
      return;
    }
  }
  if (app !== null) {
    if (typeof app !== "string" || !path.isAbsolute(app) || !/\.app\/?$/i.test(app) || !(await isDirectory(app))) {
      res.status(400).json({ error: "The chosen editing app was not found. Choose it again in Settings." });
      return;
    }
  }

  try {
    const args = app ? ["-a", app, ...files] : [...files];
    await execFileAsync("/usr/bin/open", args);
    res.json({ opened: files.length, app: app ? appName(app) : null });
  } catch (err: any) {
    const detail = String(err?.stderr || err?.message || "").trim();
    res.status(500).json({ error: `Could not open the files: ${detail}` });
  }
});
