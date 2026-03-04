import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { PathViewer } from "./components/PathViewer";
import { BrowserStrip } from "./components/BrowserStrip";
import { ImageViewer } from "./components/ImageViewer";
import { Lightbox } from "./components/Lightbox";
import { SelectionBar } from "./components/SelectionBar";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import {
    fetchFolder,
    setRating as apiSetRating,
    type FolderContents,
    type BrowserItem,
    type ImageItem,
} from "./api/client";

const DEFAULT_PATH = "/";
const LAST_PATH_STORAGE_KEY = "bridge-mvp:last-path";
const STRIP_HEIGHT_STORAGE_KEY = "bridge-mvp:strip-height";
const STRIP_HEIGHT_DEFAULT = 110;
const STRIP_HEIGHT_MIN = 80;
const STRIP_HEIGHT_MAX = 400;
const JPEG_EXTENSIONS = new Set([".jpg", ".jpeg"]);
const RAW_EXTENSIONS = new Set([
    ".rw2",
    ".cr2",
    ".cr3",
    ".nef",
    ".arw",
    ".orf",
    ".raf",
    ".dng",
    ".srw",
    ".pef",
]);

function baseNameWithoutExt(fileName: string): string {
    return fileName.replace(/\.[^.]+$/, "");
}

function lightboxFormatLabelForImage(img: ImageItem): string {
    if (img.stack) {
        return img.stack.activeVariant === "raw" ? "RAW" : "JPEG";
    }
    const ext = img.extension.toLowerCase();
    if (ext === ".jpg" || ext === ".jpeg") return "JPEG";
    return ext.replace(/^\./, "").toUpperCase();
}

export default function App() {
    const [currentPath, setCurrentPath] = useState(() => {
        try {
            return localStorage.getItem(LAST_PATH_STORAGE_KEY) || DEFAULT_PATH;
        } catch {
            return DEFAULT_PATH;
        }
    });
    const [folderData, setFolderData] = useState<FolderContents | null>(null);
    const [selectedIndex, setSelectedIndex] = useState(0);
    const [filterRating, setFilterRating] = useState(0);
    const [selectedForCopy, setSelectedForCopy] = useState<Set<string>>(new Set());
    const [selectionAnchorIndex, setSelectionAnchorIndex] = useState<number | null>(null);
    const [stackVariantByKey, setStackVariantByKey] = useState<Record<string, "jpeg" | "raw">>({});
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [lightboxOpen, setLightboxOpen] = useState(false);
    const [metadataOpen, setMetadataOpen] = useState(false);
    const [stripHeight, setStripHeight] = useState(() => {
        try {
            const stored = localStorage.getItem(STRIP_HEIGHT_STORAGE_KEY);
            if (stored) {
                const n = parseInt(stored, 10);
                if (!isNaN(n) && n >= STRIP_HEIGHT_MIN && n <= STRIP_HEIGHT_MAX) return n;
            }
        } catch {}
        return STRIP_HEIGHT_DEFAULT;
    });

    const loadFolder = useCallback(async (p: string) => {
        setLoading(true);
        setError(null);
        try {
            const data = await fetchFolder(p);
            setFolderData(data);
            setCurrentPath(data.currentPath);
            try {
                localStorage.setItem(LAST_PATH_STORAGE_KEY, data.currentPath);
            } catch {
                // Ignore storage failures (private mode, quota, etc.)
            }
            setSelectedIndex(0);
            setSelectedForCopy(new Set());
            setSelectionAnchorIndex(null);
            setMetadataOpen(false);
            setStackVariantByKey({});
        } catch (err: any) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadFolder(currentPath);
    }, []);

    const allItems: BrowserItem[] = useMemo(() => {
        if (!folderData) return [];
        const items: BrowserItem[] = [];
        if (folderData.parentPath) {
            items.push({ absolutePath: folderData.parentPath, type: "back" });
        }
        items.push(...folderData.folders);

        const images = folderData.images;
        const groupedByBase = new Map<string, { jpgs: ImageItem[]; raws: ImageItem[] }>();

        for (const img of images) {
            const key = baseNameWithoutExt(img.fileName);
            const existing = groupedByBase.get(key) || { jpgs: [], raws: [] };
            const ext = img.extension.toLowerCase();
            if (JPEG_EXTENSIONS.has(ext)) {
                existing.jpgs.push(img);
            } else if (RAW_EXTENSIONS.has(ext)) {
                existing.raws.push(img);
            }
            groupedByBase.set(key, existing);
        }

        const pairByImagePath = new Map<
            string,
            {
                key: string;
                jpg: ImageItem;
                raw: ImageItem;
            }
        >();
        for (const [key, group] of groupedByBase.entries()) {
            const jpg = group.jpgs[0];
            const raw = group.raws[0];
            if (!jpg || !raw) continue;
            const pair = { key, jpg, raw };
            pairByImagePath.set(jpg.absolutePath, pair);
            pairByImagePath.set(raw.absolutePath, pair);
        }

        const consumed = new Set<string>();
        for (const img of images) {
            if (consumed.has(img.absolutePath)) continue;

            const pair = pairByImagePath.get(img.absolutePath);
            if (pair) {
                const { key, jpg, raw } = pair;
                consumed.add(jpg.absolutePath);
                consumed.add(raw.absolutePath);

                const variant = stackVariantByKey[key] || "jpeg";
                const active = variant === "raw" ? raw : jpg;
                items.push({
                    ...active,
                    id: `stack-${key}`,
                    fileName: baseNameWithoutExt(active.fileName),
                    rating: Math.max(jpg.rating || 0, raw.rating || 0),
                    stack: {
                        key,
                        jpgPath: jpg.absolutePath,
                        rawPath: raw.absolutePath,
                        activeVariant: variant,
                    },
                });
                continue;
            }

            consumed.add(img.absolutePath);
            items.push(img);
        }

        return items;
    }, [folderData, stackVariantByKey]);

    const stackedCompanionByPath = useMemo(() => {
        const map = new Map<string, string>();
        if (!folderData) return map;

        const groupedByBase = new Map<string, { jpg?: ImageItem; raw?: ImageItem }>();
        for (const img of folderData.images) {
            const key = baseNameWithoutExt(img.fileName);
            const group = groupedByBase.get(key) || {};
            const ext = img.extension.toLowerCase();
            if (!group.jpg && JPEG_EXTENSIONS.has(ext)) {
                group.jpg = img;
            } else if (!group.raw && RAW_EXTENSIONS.has(ext)) {
                group.raw = img;
            }
            groupedByBase.set(key, group);
        }

        for (const group of groupedByBase.values()) {
            if (!group.jpg || !group.raw) continue;
            map.set(group.jpg.absolutePath, group.raw.absolutePath);
            map.set(group.raw.absolutePath, group.jpg.absolutePath);
        }

        return map;
    }, [folderData]);

    const selectedTransferPaths = useMemo(() => {
        const expanded = new Set<string>();
        for (const path of selectedForCopy) {
            expanded.add(path);
            const companion = stackedCompanionByPath.get(path);
            if (companion) expanded.add(companion);
        }
        return expanded;
    }, [selectedForCopy, stackedCompanionByPath]);

    const filteredItems: BrowserItem[] = useMemo(() => {
        if (filterRating === 0) return allItems;
        return allItems.filter(
            (item) =>
                item.type === "back" ||
                item.type === "folder" ||
                (item as ImageItem).rating >= filterRating,
        );
    }, [allItems, filterRating]);

    useEffect(() => {
        setSelectedIndex((prev) => Math.min(prev, Math.max(0, filteredItems.length - 1)));
    }, [filteredItems.length]);

    const selectedItem = filteredItems[selectedIndex] || null;

    const handleNavigate = useCallback(
        (p: string) => {
            loadFolder(p);
        },
        [loadFolder],
    );

    const handleSelect = useCallback(
        (index: number) => {
            if (index >= 0 && index < filteredItems.length) {
                const item = filteredItems[index];
                if (item.type === "back" || item.type === "folder") {
                    loadFolder(item.absolutePath);
                } else {
                    setSelectedIndex(index);
                    setSelectedForCopy(new Set([(item as ImageItem).absolutePath]));
                    setSelectionAnchorIndex(index);
                }
            }
        },
        [filteredItems, loadFolder],
    );

    const handleRate = useCallback(
        async (rating: number) => {
            if (!selectedItem || selectedItem.type !== "image") return;
            const img = selectedItem as ImageItem;
            const pathsToRate = img.stack
                ? [img.stack.jpgPath, img.stack.rawPath]
                : [img.absolutePath];

            if (folderData) {
                setFolderData({
                    ...folderData,
                    images: folderData.images.map((i) =>
                        pathsToRate.includes(i.absolutePath) ? { ...i, rating } : i,
                    ),
                });
            }

            try {
                await Promise.all(pathsToRate.map((p) => apiSetRating(p, rating)));
            } catch (err: any) {
                console.error("Failed to set rating:", err);
            }
        },
        [selectedItem, folderData],
    );

    const handleSetStackVariant = useCallback((stackKey: string, variant: "jpeg" | "raw") => {
        setStackVariantByKey((prev) => ({ ...prev, [stackKey]: variant }));
    }, []);

    const handleToggleSelect = useCallback((absolutePath: string, index: number) => {
        setSelectedIndex(index);
        setSelectedForCopy((prev) => {
            const next = new Set(prev);
            if (next.has(absolutePath)) {
                next.delete(absolutePath);
            } else {
                next.add(absolutePath);
            }
            return next;
        });
        setSelectionAnchorIndex(index);
    }, []);

    const handleRangeSelect = useCallback(
        (index: number) => {
            const start =
                selectionAnchorIndex !== null ? selectionAnchorIndex : selectedIndex;
            const [from, to] = [Math.min(start, index), Math.max(start, index)];
            const rangePaths = filteredItems
                .slice(from, to + 1)
                .filter((item): item is ImageItem => item.type === "image")
                .map((item) => item.absolutePath);

            setSelectedIndex(index);
            setSelectedForCopy(new Set(rangePaths));
            setSelectionAnchorIndex(index);
        },
        [filteredItems, selectedIndex, selectionAnchorIndex],
    );

    const handleSelectAllFiltered = useCallback(() => {
        const imagePaths = filteredItems
            .filter((i): i is ImageItem => i.type === "image")
            .map((i) => i.absolutePath);
        setSelectedForCopy(new Set(imagePaths));
    }, [filteredItems]);

    const handleClearSelection = useCallback(() => {
        setSelectedForCopy(new Set());
    }, []);

    const stripHeightRef = useRef(stripHeight);
    stripHeightRef.current = stripHeight;

    const handleStripResizeStart = useCallback((e: React.MouseEvent) => {
        e.preventDefault();
        const startY = e.clientY;
        const startHeight = stripHeightRef.current;

        const onMove = (moveEvent: MouseEvent) => {
            const dy = startY - moveEvent.clientY;
            const next = Math.max(STRIP_HEIGHT_MIN, Math.min(STRIP_HEIGHT_MAX, startHeight + dy));
            setStripHeight(next);
        };

        const onUp = () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            document.body.style.cursor = "";
            document.body.style.userSelect = "";
            try {
                localStorage.setItem(STRIP_HEIGHT_STORAGE_KEY, String(stripHeightRef.current));
            } catch {}
        };

        document.body.style.cursor = "ns-resize";
        document.body.style.userSelect = "none";
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
    }, []);

    const isPathInputFocused = useCallback(() => {
        const el = document.activeElement;
        return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    }, []);

    useKeyboardShortcuts({
        onLeft: () => {
            if (isPathInputFocused()) return;
            setSelectedIndex((prev) => Math.max(0, prev - 1));
        },
        onRight: () => {
            if (isPathInputFocused()) return;
            setSelectedIndex((prev) => Math.min(filteredItems.length - 1, prev + 1));
        },
        onUp: () => {
            if (isPathInputFocused()) return;
            if (lightboxOpen) {
                if (selectedItem?.type !== "image" || !selectedItem.stack) return;
                const nextVariant = selectedItem.stack.activeVariant === "raw" ? "jpeg" : "raw";
                handleSetStackVariant(selectedItem.stack.key, nextVariant);
                return;
            }
            if (selectedItem?.type === "image") {
                setLightboxOpen(true);
            }
        },
        onDown: () => {
            if (isPathInputFocused() || !lightboxOpen) return;
            setLightboxOpen(false);
        },
        onRate: (r) => {
            if (isPathInputFocused() || lightboxOpen) return;
            handleRate(r);
        },
        onEnter: () => {
            if (isPathInputFocused()) return;
            if (selectedItem?.type === "folder" || selectedItem?.type === "back") {
                loadFolder(selectedItem.absolutePath);
            }
        },
        onSpace: () => {
            if (isPathInputFocused() || lightboxOpen) return;
            if (selectedItem?.type === "image") {
                setLightboxOpen(true);
            }
        },
    });

    return (
        <div className="app">
            <div className="main-area">
                {loading && <div className="loading">Loading...</div>}
                {error && <div className="error">{error}</div>}
                {!loading && !error && (
                    <ImageViewer
                        selectedItem={selectedItem}
                        filteredItems={filteredItems}
                        selectedIndex={selectedIndex}
                        onSetStackVariant={handleSetStackVariant}
                        onOpenLightbox={() => setLightboxOpen(true)}
                        metadataOpen={metadataOpen}
                        onToggleMetadata={() => setMetadataOpen((prev) => !prev)}
                    />
                )}
                {lightboxOpen && selectedItem?.type === "image" && (
                    <Lightbox
                        imagePath={
                            (selectedItem as ImageItem).stack
                                ? (selectedItem as ImageItem).stack!.activeVariant === "raw"
                                    ? (selectedItem as ImageItem).stack!.rawPath
                                    : (selectedItem as ImageItem).stack!.jpgPath
                                : (selectedItem as ImageItem).absolutePath
                        }
                        imageName={(selectedItem as ImageItem).fileName}
                        variantLabel={
                            (selectedItem as ImageItem).stack
                                ? (selectedItem as ImageItem).stack!.activeVariant === "raw"
                                    ? "RAW"
                                    : "JPEG"
                                : undefined
                        }
                        infoImageKey={(selectedItem as ImageItem).id}
                        infoRating={(selectedItem as ImageItem).rating || 0}
                        infoFormat={lightboxFormatLabelForImage(selectedItem as ImageItem)}
                        onRate={handleRate}
                        onClose={() => setLightboxOpen(false)}
                    />
                )}
            </div>

            <SelectionBar
                currentPath={currentPath}
                selectedCount={selectedForCopy.size}
                selectedPaths={selectedTransferPaths}
                filterRating={filterRating}
                onFilterChange={setFilterRating}
                onSelectAll={handleSelectAllFiltered}
                onClearSelection={handleClearSelection}
                onMoveCompleted={(movedPaths) => {
                    const moved = new Set(movedPaths);
                    setFolderData((prev) => {
                        if (!prev) return prev;
                        return {
                            ...prev,
                            images: prev.images.filter((img) => !moved.has(img.absolutePath)),
                        };
                    });
                    setSelectedForCopy((prev) => {
                        const next = new Set(prev);
                        for (const p of moved) next.delete(p);
                        return next;
                    });
                }}
            />

            <div className="browser-strip-wrapper" style={{ height: stripHeight }}>
                <div
                    className="browser-strip-resize-handle"
                    onMouseDown={handleStripResizeStart}
                    title="Drag to resize"
                />
                <BrowserStrip
                    items={filteredItems}
                    selectedIndex={selectedIndex}
                    selectedForCopy={selectedForCopy}
                    isMultiSelecting={selectedForCopy.size > 1}
                    onSelect={handleSelect}
                    onToggleSelect={handleToggleSelect}
                    onRangeSelect={handleRangeSelect}
                />
            </div>

            <PathViewer
                currentPath={currentPath}
                onNavigate={handleNavigate}
                onReload={() => loadFolder(currentPath)}
            />
        </div>
    );
}
