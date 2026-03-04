import { Router, Request, Response } from "express";
import { getLightboxFull, getThumbnail, getPreview } from "../services/thumbnailer";
import { exiftool } from "exiftool-vendored";

export const imagesRouter = Router();

const ERROR_PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

function sendErrorImage(res: Response, err: any) {
  console.error("Image processing error:", err?.message || err);
  res.setHeader("Content-Type", "image/png");
  res.status(200).send(ERROR_PIXEL);
}

imagesRouter.get("/thumbnail", async (req: Request, res: Response) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    sendErrorImage(res, "path query parameter is required");
    return;
  }

  try {
    const cached = await getThumbnail(filePath);
    res.sendFile(cached);
  } catch (err: any) {
    sendErrorImage(res, err);
  }
});

imagesRouter.get("/full", async (req: Request, res: Response) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    sendErrorImage(res, "path query parameter is required");
    return;
  }

  try {
    const cached = await getPreview(filePath);
    res.sendFile(cached);
  } catch (err: any) {
    sendErrorImage(res, err);
  }
});

imagesRouter.get("/lightbox-full", async (req: Request, res: Response) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    sendErrorImage(res, "path query parameter is required");
    return;
  }

  try {
    const fullPath = await getLightboxFull(filePath);
    res.sendFile(fullPath);
  } catch (err: any) {
    sendErrorImage(res, err);
  }
});

imagesRouter.get("/metadata", async (req: Request, res: Response) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    res.status(400).json({ error: "path query parameter is required" });
    return;
  }

  try {
    const tags: any = await exiftool.read(filePath);
    const camera = [tags.Make, tags.Model].filter(Boolean).join(" ").trim() || null;
    const lens = tags.LensModel || tags.LensID || null;
    const aperture = tags.FNumber ? `f/${tags.FNumber}` : null;
    const shutter = tags.ExposureTime ? String(tags.ExposureTime) : null;
    const iso = tags.ISO ? String(tags.ISO) : null;
    const focalLength = tags.FocalLength ? String(tags.FocalLength) : null;
    const capturedAt =
      tags.DateTimeOriginal?.toString?.() ||
      tags.CreateDate?.toString?.() ||
      tags.MediaCreateDate?.toString?.() ||
      null;

    res.json({
      camera,
      lens,
      aperture,
      shutter,
      iso,
      focalLength,
      capturedAt,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to read metadata" });
  }
});
