import { Router, Request, Response } from "express";
import { scanFolder } from "../services/fsScanner";
import {
  getCachedRating,
  readRatingsForFolder,
} from "../services/ratingsStore";
import { createRequestAbortSignal, isAbortError } from "../services/requestAbort";

export const foldersRouter = Router();

function wantsRecursive(req: Request): boolean {
  const value = req.query.recursive;
  return value === "1" || value === "true";
}

foldersRouter.get("/", async (req: Request, res: Response) => {
  const folderPath = req.query.path as string;
  if (!folderPath) {
    res.status(400).json({ error: "path query parameter is required" });
    return;
  }

  const { signal, cleanup } = createRequestAbortSignal(req, res);
  try {
    const result = await scanFolder(folderPath, { recursive: wantsRecursive(req), signal });
    if (signal.aborted) return;

    let ratingsPending = false;
    const imagesWithRatings = result.images.map((img) => {
      if (img.isCloudPlaceholder) {
        return { ...img, rating: 0 };
      }
      const cached = getCachedRating(img.absolutePath, img.modifiedAt, img.size);
      if (cached === undefined) {
        ratingsPending = true;
      }
      return {
        ...img,
        rating: cached ?? 0,
      };
    });

    res.json({
      currentPath: result.currentPath,
      parentPath: result.parentPath,
      folders: result.folders,
      images: imagesWithRatings,
      ratingsPending,
      ...(result.recursive ? { recursive: true, truncated: result.truncated } : {}),
    });
  } catch (err: any) {
    if (signal.aborted || isAbortError(err) || res.writableEnded) return;
    console.error("Folder scan error:", err.message);
    res.status(500).json({ error: err.message });
  } finally {
    cleanup();
  }
});

foldersRouter.get("/ratings", async (req: Request, res: Response) => {
  const folderPath = req.query.path as string;
  if (!folderPath) {
    res.status(400).json({ error: "path query parameter is required" });
    return;
  }

  const { signal, cleanup } = createRequestAbortSignal(req, res);
  try {
    const result = await scanFolder(folderPath, { recursive: wantsRecursive(req), signal });
    if (signal.aborted) return;

    const targets = result.images
      .filter((img) => !img.isCloudPlaceholder)
      .map((img) => ({
        absolutePath: img.absolutePath,
        modifiedAt: img.modifiedAt,
        size: img.size,
      }));

    const ratings = await readRatingsForFolder(targets, signal);
    if (signal.aborted || res.writableEnded) return;

    res.json({
      currentPath: result.currentPath,
      ratings,
    });
  } catch (err: any) {
    if (signal.aborted || isAbortError(err) || res.writableEnded) return;
    console.error("Folder ratings error:", err.message);
    res.status(500).json({ error: err.message });
  } finally {
    cleanup();
  }
});
