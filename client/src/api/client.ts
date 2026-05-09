const BASE = import.meta.env.DEV ? "/api" : "http://localhost:4000/api";

export interface FolderItem {
    name: string;
    absolutePath: string;
    type: "folder";
}

export interface ImageItem {
    id: string;
    fileName: string;
    absolutePath: string;
    extension: string;
    size: number;
    modifiedAt: string;
    type: "image";
    rating: number;
    stack?: {
        key: string;
        jpgPath: string;
        rawPath: string;
        activeVariant: "jpeg" | "raw";
    };
}

export interface BackItem {
    absolutePath: string;
    type: "back";
}

export type BrowserItem = BackItem | FolderItem | ImageItem;

export interface FolderContents {
    currentPath: string;
    parentPath: string | null;
    folders: FolderItem[];
    images: ImageItem[];
}

export interface ImageMetadata {
    camera: string | null;
    lens: string | null;
    aperture: string | null;
    shutter: string | null;
    iso: string | null;
    focalLength: string | null;
    capturedAt: string | null;
}

export async function fetchFolder(folderPath: string): Promise<FolderContents> {
    const res = await fetch(`${BASE}/folders?path=${encodeURIComponent(folderPath)}`);
    if (!res.ok) throw new Error(await res.text());
    return res.json();
}

export function thumbnailUrl(absolutePath: string): string {
    return `${BASE}/image/thumbnail?path=${encodeURIComponent(absolutePath)}`;
}

export function fullImageUrl(absolutePath: string): string {
    return `${BASE}/image/full?path=${encodeURIComponent(absolutePath)}`;
}

export function lightboxFullImageUrl(absolutePath: string): string {
    return `${BASE}/image/lightbox-full?path=${encodeURIComponent(absolutePath)}`;
}

export async function fetchImageMetadata(absolutePath: string): Promise<ImageMetadata> {
    const res = await fetch(`${BASE}/image/metadata?path=${encodeURIComponent(absolutePath)}`);
    if (!res.ok) throw new Error(await res.text());
    return res.json();
}

export async function setRating(filePath: string, rating: number): Promise<void> {
    const res = await fetch(`${BASE}/rating`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: filePath, rating }),
    });
    if (!res.ok) throw new Error(await res.text());
}

export async function copyFiles(
    files: string[],
    destinationFolder: string,
    operation: "copy" | "move" = "copy",
): Promise<{ results: { file: string; success: boolean; error?: string }[] }> {
    const res = await fetch(`${BASE}/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files, destinationFolder, operation }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
}

export async function pickDestinationFolder(
    operation: "copy" | "move",
    initialPath?: string,
): Promise<string | null> {
    const res = await fetch(`${BASE}/copy/pick-folder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation, initialPath }),
    });
    if (!res.ok) throw new Error(await res.text());
    const data = (await res.json()) as { folder: string | null };
    return data.folder;
}
