import { useEffect, useRef, useState } from "react";
import {
    type BrowserItem,
    type ImageItem,
    type ImageMetadata,
    fetchImageMetadata,
} from "../api/client";
import {
    acquireFullPreview,
    isAbortError,
    preloadFullPreview,
    releaseFullPreview,
} from "../api/imageLoader";
import { FolderIcon } from "./FolderIcon";

interface ImageViewerProps {
    selectedItem: BrowserItem | null;
    filteredItems: BrowserItem[];
    selectedIndex: number;
    onSetStackVariant: (stackKey: string, variant: "jpeg" | "raw") => void;
    onOpenLightbox?: () => void;
    metadataOpen: boolean;
    onToggleMetadata: () => void;
}

function getDisplayPathForImage(img: ImageItem): string {
    return img.stack
        ? img.stack.activeVariant === "raw"
            ? img.stack.rawPath
            : img.stack.jpgPath
        : img.absolutePath;
}

export function ImageViewer({
    selectedItem,
    filteredItems,
    selectedIndex,
    onSetStackVariant,
    onOpenLightbox,
    metadataOpen,
    onToggleMetadata,
}: ImageViewerProps) {
    const metadataCache = useRef<Map<string, ImageMetadata>>(new Map());
    const [metadata, setMetadata] = useState<ImageMetadata | null>(null);
    const [metadataLoading, setMetadataLoading] = useState(false);
    const [metadataError, setMetadataError] = useState<string | null>(null);

    const [previewSrc, setPreviewSrc] = useState<string | null>(null);
    const [previewLoadedPath, setPreviewLoadedPath] = useState<string | null>(null);

    const displayPath =
        selectedItem?.type === "image"
            ? getDisplayPathForImage(selectedItem as ImageItem)
            : null;

    // Fetch the currently displayed preview with immediate cancellation on navigation.
    useEffect(() => {
        if (!displayPath) {
            setPreviewSrc(null);
            setPreviewLoadedPath(null);
            return;
        }

        const ac = new AbortController();
        let cancelled = false;
        let acquired = false;

        setPreviewLoadedPath(null);

        acquireFullPreview(displayPath, ac.signal)
            .then((url) => {
                if (cancelled) {
                    releaseFullPreview(displayPath);
                    return;
                }
                acquired = true;
                setPreviewSrc(url);
                setPreviewLoadedPath(displayPath);
            })
            .catch((err) => {
                if (cancelled || isAbortError(err)) return;
                setPreviewLoadedPath(displayPath);
            });

        return () => {
            cancelled = true;
            ac.abort();
            if (acquired) {
                releaseFullPreview(displayPath);
            }
        };
    }, [displayPath]);

    // Preload adjacent previews sequentially only after the current image finishes loading
    // and navigation settles for 150ms, aborting immediately on any navigation.
    useEffect(() => {
        if (!displayPath || previewLoadedPath !== displayPath) return;

        const imageItems = filteredItems.filter((i): i is ImageItem => i.type === "image");
        const currentImageIdx = imageItems.findIndex(
            (i) => getDisplayPathForImage(i) === displayPath,
        );
        if (currentImageIdx === -1) return;

        const offsets = [1, -1, 2, -2];
        const toPreload: string[] = [];
        for (const offset of offsets) {
            const idx = currentImageIdx + offset;
            if (idx >= 0 && idx < imageItems.length) {
                const p = getDisplayPathForImage(imageItems[idx]);
                if (p !== displayPath) {
                    toPreload.push(p);
                }
            }
        }

        if (toPreload.length === 0) return;

        const ac = new AbortController();
        const timer = window.setTimeout(() => {
            void (async () => {
                for (const p of toPreload) {
                    if (ac.signal.aborted) break;
                    try {
                        await preloadFullPreview(p, ac.signal);
                    } catch {
                        if (ac.signal.aborted) break;
                    }
                }
            })();
        }, 150);

        return () => {
            window.clearTimeout(timer);
            ac.abort();
        };
    }, [displayPath, previewLoadedPath, filteredItems, selectedIndex]);

    useEffect(() => {
        if (!displayPath || !metadataOpen) {
            setMetadata(null);
            setMetadataLoading(false);
            setMetadataError(null);
            return;
        }

        if (metadataCache.current.has(displayPath)) {
            setMetadata(metadataCache.current.get(displayPath) || null);
            setMetadataLoading(false);
            setMetadataError(null);
            return;
        }

        const ac = new AbortController();
        let cancelled = false;
        setMetadataLoading(true);
        setMetadataError(null);
        fetchImageMetadata(displayPath, ac.signal)
            .then((data) => {
                if (cancelled) return;
                metadataCache.current.set(displayPath, data);
                setMetadata(data);
            })
            .catch((err: any) => {
                if (cancelled || isAbortError(err)) return;
                setMetadataError(err?.message || "Failed to load metadata");
                setMetadata(null);
            })
            .finally(() => {
                if (cancelled) return;
                setMetadataLoading(false);
            });

        return () => {
            cancelled = true;
            ac.abort();
        };
    }, [displayPath, metadataOpen]);

    if (!selectedItem) {
        return (
            <div className="image-viewer empty">
                <p>No item selected</p>
            </div>
        );
    }

    if (selectedItem.type === "back") {
        return (
            <div className="image-viewer folder-preview">
                <div className="folder-preview-icon">
                    <svg viewBox="0 0 24 24" width="120" height="120" fill="currentColor">
                        <path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" />
                    </svg>
                </div>
                <p className="folder-preview-name">..</p>
                <p className="folder-preview-hint">Press Enter to go up</p>
            </div>
        );
    }

    if (selectedItem.type === "folder") {
        const unavailable = selectedItem.available === false;
        return (
            <div className={`image-viewer folder-preview ${unavailable ? "folder-preview-unavailable" : ""}`}>
                <div className="folder-preview-icon">
                    <FolderIcon cloud={Boolean(selectedItem.cloudProvider)} size={120} />
                </div>
                <p className="folder-preview-name">{selectedItem.name}</p>
                <p className="folder-preview-hint">
                    {unavailable
                        ? selectedItem.unavailableReason || "Not available"
                        : "Press Enter to open"}
                </p>
            </div>
        );
    }

    const img = selectedItem as ImageItem;
    const displayName = img.stack
        ? (displayPath?.split("/").pop() || img.fileName)
        : img.fileName;

    return (
        <div className="image-viewer">
            <button
                type="button"
                className={`meta-toggle ${metadataOpen ? "active" : ""}`}
                onClick={onToggleMetadata}
                title="Toggle metadata"
            >
                i
            </button>
            {img.stack && (
                <div className="variant-toggle">
                    <button
                        className={`variant-btn ${
                            img.stack.activeVariant === "raw" ? "active" : ""
                        }`}
                        onClick={() => onSetStackVariant(img.stack!.key, "raw")}
                    >
                        RAW
                    </button>
                    <button
                        className={`variant-btn ${
                            img.stack.activeVariant === "jpeg" ? "active" : ""
                        }`}
                        onClick={() => onSetStackVariant(img.stack!.key, "jpeg")}
                    >
                        JPEG
                    </button>
                </div>
            )}
            {previewSrc && previewLoadedPath === displayPath ? (
                <img
                    key={displayPath}
                    className="full-preview"
                    src={previewSrc}
                    alt={displayName}
                    onClick={() => onOpenLightbox?.()}
                    onDoubleClick={() => onOpenLightbox?.()}
                    style={{ cursor: onOpenLightbox ? "pointer" : undefined }}
                />
            ) : (
                <div className="loading">Loading...</div>
            )}
            {metadataOpen && (
                <div className="meta-panel">
                    <div className="meta-title">Metadata</div>
                    {metadataLoading && <div className="meta-line">Loading...</div>}
                    {metadataError && <div className="meta-line">{metadataError}</div>}
                    {!metadataLoading && !metadataError && metadata && (
                        <>
                            <div className="meta-line">
                                Camera: {metadata.camera || "-"}
                            </div>
                            <div className="meta-line">
                                Lens: {metadata.lens || "-"}
                            </div>
                            <div className="meta-line">
                                Aperture: {metadata.aperture || "-"}
                            </div>
                            <div className="meta-line">
                                Shutter: {metadata.shutter || "-"}
                            </div>
                            <div className="meta-line">ISO: {metadata.iso || "-"}</div>
                            <div className="meta-line">
                                Focal: {metadata.focalLength || "-"}
                            </div>
                            <div className="meta-line">
                                Captured: {metadata.capturedAt || "-"}
                            </div>
                        </>
                    )}
                </div>
            )}
            <div className="image-info">
                <span className="image-name">
                    {img.relativeDir && <span className="image-dir">{img.relativeDir}/</span>}
                    {displayName}
                </span>
                {img.rating > 0 && (
                    <span className="image-rating">
                        {"★".repeat(img.rating)}
                        {"☆".repeat(5 - img.rating)}
                    </span>
                )}
            </div>
        </div>
    );
}
