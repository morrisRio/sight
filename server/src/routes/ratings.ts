import { Router, Request, Response } from "express";
import { writeRating } from "../services/metadataWriter";
import { readRating } from "../services/ratingsStore";
import { ensureFileMaterialized } from "../services/cloudSources";

export const ratingsRouter = Router();

ratingsRouter.post("/", async (req: Request, res: Response) => {
  const { path: filePath, rating } = req.body;
  if (!filePath || rating === undefined) {
    res.status(400).json({ error: "path and rating are required" });
    return;
  }

  if (typeof rating !== "number" || rating < 0 || rating > 5) {
    res.status(400).json({ error: "rating must be a number 0-5" });
    return;
  }

  try {
    await ensureFileMaterialized(filePath);
    await writeRating(filePath, rating);
    res.json({ success: true, path: filePath, rating });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

ratingsRouter.get("/", async (req: Request, res: Response) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    res.status(400).json({ error: "path query parameter is required" });
    return;
  }

  try {
    await ensureFileMaterialized(filePath);
    const rating = await readRating(filePath);
    res.json({ path: filePath, rating });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
