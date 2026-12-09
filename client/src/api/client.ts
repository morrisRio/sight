// The API listens on IPv4 only; "localhost" can resolve to ::1 first.
const BASE = import.meta.env.DEV ? "/api" : "http://127.0.0.1:4000/api";

/**
 * The desktop shell starts the API together with the window, so the first request
 * can arrive before the server listens. Poll the health check until it answers.
 */
export async function waitForApi(signal: AbortSignal, timeoutMs = 20_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!signal.aborted && Date.now() < deadline) {
        try {
            const res = await fetch(`${BASE}/health`, { signal });
            if (res.ok) return;
        } catch {
            // Not listening yet; retry until the deadline.
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
}

export type CloudProvider = "icloud" | "google-drive";

export interface FolderItem {
    name: string;
    absolutePath: string;
    type: "folder";
    cloudProvider?: CloudProvider;
    available?: boolean;
    unavailableReason?: string;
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
    isCloudPlaceholder?: boolean;
    /** Subfolder relative to the browsed folder ("" = top level); set in flatten mode. */
    relativeDir?: string;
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
    ratingsPending?: boolean;
    /** True when images from all subfolders are included (flatten mode). */
    recursive?: boolean;
    /** True when the subfolder scan stopped at its image, folder or time limit. */
    truncated?: boolean;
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

function createTimedSignal(
    externalSignal?: AbortSignal,
    timeoutMs = 15_000,
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => {
        if (!controller.signal.aborted) {
            controller.abort();
        }
    };

    if (externalSignal) {
        if (externalSignal.aborted) {
            controller.abort();
        } else {
            externalSignal.addEventListener("abort", onExternalAbort, { once: true });
        }
    }

    const timer = window.setTimeout(() => {
        timedOut = true;
        if (!controller.signal.aborted) {
            controller.abort();
        }
    }, timeoutMs);

    const cleanup = () => {
        window.clearTimeout(timer);
        externalSignal?.removeEventListener("abort", onExternalAbort);
    };

    return {
        signal: controller.signal,
        cleanup,
        didTimeout: () => timedOut,
    };
}

function folderQuery(folderPath: string, recursive: boolean): string {
    return `path=${encodeURIComponent(folderPath)}${recursive ? "&recursive=1" : ""}`;
}

export async function fetchFolder(
    folderPath: string,
    signal?: AbortSignal,
    recursive = false,
): Promise<FolderContents> {
    // Walking subfolders can take up to the server's 30 s budget on slow drives.
    const timed = createTimedSignal(signal, recursive ? 60_000 : 15_000);
    try {
        const res = await fetch(`${BASE}/folders?${folderQuery(folderPath, recursive)}`, {
            signal: timed.signal,
        });
        if (!res.ok) throw new Error(await res.text());
        return res.json();
    } catch (err: any) {
        if (timed.didTimeout()) {
            throw new Error("Folder load timed out (drive may be busy or disconnected)");
        }
        throw err;
    } finally {
        timed.cleanup();
    }
}

export async function fetchFolderRatings(
    folderPath: string,
    signal?: AbortSignal,
    recursive = false,
): Promise<{ currentPath: string; ratings: Record<string, number> }> {
    const res = await fetch(`${BASE}/folders/ratings?${folderQuery(folderPath, recursive)}`, {
        signal,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
}

export function cancelServerImageQueue(): void {
    fetch(`${BASE}/image/cancel`, { method: "POST" }).catch(() => {
        // Best-effort cancellation; ignore network errors
    });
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

export async function fetchImageMetadata(
    absolutePath: string,
    signal?: AbortSignal,
): Promise<ImageMetadata> {
    const timed = createTimedSignal(signal, 15_000);
    try {
        const res = await fetch(`${BASE}/image/metadata?path=${encodeURIComponent(absolutePath)}`, {
            signal: timed.signal,
        });
        if (!res.ok) throw new Error(await res.text());
        return res.json();
    } catch (err: any) {
        if (timed.didTimeout()) {
            throw new Error("Metadata request timed out");
        }
        throw err;
    } finally {
        timed.cleanup();
    }
}

export interface EditorApp {
    path: string;
    name: string;
}

async function errorMessage(res: Response): Promise<string> {
    const text = await res.text();
    try {
        return JSON.parse(text).error || text;
    } catch {
        return text || res.statusText;
    }
}

/** Shows the macOS app picker. Resolves to null when the user cancels. */
export async function pickEditorApp(): Promise<EditorApp | null> {
    const res = await fetch(`${BASE}/editor/pick-app`, { method: "POST" });
    if (!res.ok) throw new Error(await errorMessage(res));
    const data = await res.json();
    return data.app ?? null;
}

/** Opens images in the given app, or in each file type's default app when appPath is null. */
export async function openInEditor(files: string[], appPath: string | null): Promise<void> {
    const res = await fetch(`${BASE}/editor/open`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files, app: appPath }),
    });
    if (!res.ok) throw new Error(await errorMessage(res));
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

export async function setFileClipboard(
    files: string[],
    operation: "copy" | "cut",
): Promise<void> {
    const res = await fetch(`${BASE}/copy/clipboard`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files, operation }),
    });
    if (!res.ok) throw new Error(await res.text());
}

export async function pasteFileClipboard(
    destinationFolder: string,
): Promise<{
    operation: "copy" | "move";
    results: { file: string; success: boolean; error?: string }[];
}> {
    const res = await fetch(`${BASE}/copy/paste`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destinationFolder }),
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
