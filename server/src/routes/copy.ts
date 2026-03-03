import { Router, Request, Response } from "express";
import fs from "fs/promises";
import path from "path";

export const copyRouter = Router();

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
