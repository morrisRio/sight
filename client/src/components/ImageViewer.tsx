import { useEffect, useRef } from "react";
import { useState } from "react";
import {
    type BrowserItem,
    type ImageItem,
    type ImageMetadata,
    fetchImageMetadata,
    fullImageUrl,
} from "../api/client";

interface ImageViewerProps {
    selectedItem: BrowserItem | null;
    filteredItems: BrowserItem[];
    selectedIndex: number;
    onSetStackVariant: (stackKey: string, variant: "jpeg" | "raw") => void;
    onOpenLightbox?: () => void;
    metadataOpen: boolean;
    onToggleMetadata: () => void;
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
    const preloadCache = useRef<Map<string, HTMLImageElement>>(new Map());
    const metadataCache = useRef<Map<string, ImageMetadata>>(new Map());
    const [metadata, setMetadata] = useState<ImageMetadata | null>(null);
    const [metadataLoading, setMetadataLoading] = useState(false);
    const [metadataError, setMetadataError] = useState<string | null>(null);

    useEffect(() => {
        const imageItems = filteredItems.filter((i): i is ImageItem => i.type === "image");
        const currentImageIdx = imageItems.findIndex(
            (i) =>
                selectedItem?.type === "image" &&
                i.absolutePath === (selectedItem as ImageItem).absolutePath,
        );

        if (currentImageIdx === -1) return;

        const toPreload: string[] = [];
        for (let offset = -2; offset <= 2; offset++) {
            const idx = currentImageIdx + offset;
            if (idx >= 0 && idx < imageItems.length) {
                toPreload.push(imageItems[idx].absolutePath);
            }
        }

        for (const p of toPreload) {
            if (!preloadCache.current.has(p)) {
                const img = new Image();
                img.src = fullImageUrl(p);
                preloadCache.current.set(p, img);
            }
        }

        if (preloadCache.current.size > 20) {
            const keys = Array.from(preloadCache.current.keys());
            const toKeep = new Set(toPreload);
            for (const key of keys) {
                if (!toKeep.has(key)) {
                    preloadCache.current.delete(key);
                }
            }
        }
    }, [selectedItem, filteredItems, selectedIndex]);

    useEffect(() => {
        if (selectedItem?.type !== "image" || !metadataOpen) {
            setMetadata(null);
            setMetadataLoading(false);
            setMetadataError(null);
            return;
        }

        const img = selectedItem as ImageItem;
        const displayPath = img.stack
            ? img.stack.activeVariant === "raw"
                ? img.stack.rawPath
                : img.stack.jpgPath
            : img.absolutePath;

        if (metadataCache.current.has(displayPath)) {
            setMetadata(metadataCache.current.get(displayPath) || null);
            setMetadataLoading(false);
            setMetadataError(null);
            return;
        }

        let cancelled = false;
        setMetadataLoading(true);
        setMetadataError(null);
        fetchImageMetadata(displayPath)
            .then((data) => {
                if (cancelled) return;
                metadataCache.current.set(displayPath, data);
                setMetadata(data);
            })
            .catch((err: any) => {
                if (cancelled) return;
                setMetadataError(err?.message || "Failed to load metadata");
                setMetadata(null);
            })
            .finally(() => {
                if (cancelled) return;
                setMetadataLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [selectedItem, metadataOpen]);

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
        return (
            <div className="image-viewer folder-preview">
                <div className="folder-preview-icon">
                    <svg viewBox="0 0 24 24" width="120" height="120" fill="currentColor">
                        <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
                    </svg>
                </div>
                <p className="folder-preview-name">{selectedItem.name}</p>
                <p className="folder-preview-hint">Press Enter to open</p>
            </div>
        );
    }

    const img = selectedItem as ImageItem;
    const displayPath = img.stack
        ? img.stack.activeVariant === "raw"
            ? img.stack.rawPath
            : img.stack.jpgPath
        : img.absolutePath;
    const displayName = img.stack ? displayPath.split("/").pop() || img.fileName : img.fileName;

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
            <img
                key={displayPath}
                className="full-preview"
                src={fullImageUrl(displayPath)}
                alt={displayName}
                onClick={() => onOpenLightbox?.()}
                onDoubleClick={() => onOpenLightbox?.()}
                style={{ cursor: onOpenLightbox ? "pointer" : undefined }}
            />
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
                <span className="image-name">{displayName}</span>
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
