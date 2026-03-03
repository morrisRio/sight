import { Router, Request, Response } from "express";
import { scanFolder } from "../services/fsScanner";
import { readRatingsForFolder } from "../services/ratingsStore";

export const foldersRouter = Router();

foldersRouter.get("/", async (req: Request, res: Response) => {
    const folderPath = req.query.path as string;
    if (!folderPath) {
        res.status(400).json({ error: "path query parameter is required" });
        return;
    }

    try {
        const result = await scanFolder(folderPath);

        const imagePaths = result.images.map((img) => img.absolutePath);

        let ratings: Record<string, number> = {};
        try {
            ratings = await readRatingsForFolder(imagePaths);
        } catch (err: any) {
            console.error("Failed to read ratings, continuing without:", err.message);
        }

        const imagesWithRatings = result.images.map((img) => ({
            ...img,
            rating: ratings[img.absolutePath] || 0,
        }));

        res.json({
            currentPath: result.currentPath,
            parentPath: result.parentPath,
            folders: result.folders,
            images: imagesWithRatings,
        });
    } catch (err: any) {
        console.error("Folder scan error:", err.message);
        res.status(500).json({ error: err.message });
    }
});
