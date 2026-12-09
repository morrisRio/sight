import { Router, Request, Response } from "express";
import {
  cancelPendingImageTasks,
  getLightboxFull,
  getPreview,
  getThumbnail,
} from "../services/thumbnailer";
import { ensureFileMaterialized } from "../services/cloudSources";
import { metaExiftool } from "../services/exiftoolPool";
import {
  createRequestAbortSignal,
  isAbortError,
} from "../services/requestAbort";

export const imagesRouter = Router();

const ERROR_PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

function sendErrorImage(res: Response, err: any) {
  if (res.writableEnded || res.headersSent) return;
  console.error("Image processing error:", err?.message || err);
  res.setHeader("Content-Type", "image/png");
  res.status(200).send(ERROR_PIXEL);
}

function sendCachedImage(res: Response, filePath: string, signal: AbortSignal) {
  if (signal.aborted || res.writableEnded || res.headersSent) return;
  res.setHeader("Cache-Control", "private, max-age=60");
  res.sendFile(filePath, (err: any) => {
    if (!err) return;
    if (
      signal.aborted ||
      err.code === "ECONNABORTED" ||
      err.code === "ECONNRESET" ||
      err.code === "EPIPE" ||
      res.headersSent
    ) {
      return;
    }
    sendErrorImage(res, err);
  });
}

imagesRouter.post("/cancel", (_req: Request, res: Response) => {
  cancelPendingImageTasks();
  res.json({ ok: true });
});

imagesRouter.get("/thumbnail", async (req: Request, res: Response) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    sendErrorImage(res, "path query parameter is required");
    return;
  }

  const { signal, cleanup } = createRequestAbortSignal(req, res);
  try {
    const cached = await getThumbnail(filePath, signal);
    sendCachedImage(res, cached, signal);
  } catch (err: any) {
    if (signal.aborted || isAbortError(err)) return;
    sendErrorImage(res, err);
  } finally {
    cleanup();
  }
});

imagesRouter.get("/full", async (req: Request, res: Response) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    sendErrorImage(res, "path query parameter is required");
    return;
  }

  const { signal, cleanup } = createRequestAbortSignal(req, res);
  try {
    const cached = await getPreview(filePath, signal);
    sendCachedImage(res, cached, signal);
  } catch (err: any) {
    if (signal.aborted || isAbortError(err)) return;
    sendErrorImage(res, err);
  } finally {
    cleanup();
  }
});

imagesRouter.get("/lightbox-full", async (req: Request, res: Response) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    sendErrorImage(res, "path query parameter is required");
    return;
  }

  const { signal, cleanup } = createRequestAbortSignal(req, res);
  try {
    const fullPath = await getLightboxFull(filePath, signal);
    sendCachedImage(res, fullPath, signal);
  } catch (err: any) {
    if (signal.aborted || isAbortError(err)) return;
    sendErrorImage(res, err);
  } finally {
    cleanup();
  }
});

imagesRouter.get("/metadata", async (req: Request, res: Response) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    res.status(400).json({ error: "path query parameter is required" });
    return;
  }

  const { signal, cleanup } = createRequestAbortSignal(req, res);
  try {
    await ensureFileMaterialized(filePath);
    if (signal.aborted) return;

    const tags: any = await metaExiftool.read(filePath);
    if (signal.aborted || res.writableEnded) return;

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
    if (signal.aborted || isAbortError(err) || res.writableEnded) return;
    res.status(500).json({ error: err.message || "Failed to read metadata" });
  } finally {
    cleanup();
  }
});
