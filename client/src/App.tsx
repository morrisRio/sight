import { useState, useCallback, useEffect, useMemo } from "react";
import { PathViewer } from "./components/PathViewer";
import { BrowserStrip } from "./components/BrowserStrip";
import { ImageViewer } from "./components/ImageViewer";
import { RatingFilterBar } from "./components/RatingFilterBar";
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
    const [stackVariantByKey, setStackVariantByKey] = useState<Record<string, "jpeg" | "raw">>({});
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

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
        const imageByPath = new Map(images.map((img) => [img.absolutePath, img]));
        const groupedByBase = new Map<string, { jpg?: ImageItem; raw?: ImageItem }>();

        for (const img of images) {
            const key = baseNameWithoutExt(img.fileName).toLowerCase();
            const group = groupedByBase.get(key) || {};
            const ext = img.extension.toLowerCase();
            if (!group.jpg && JPEG_EXTENSIONS.has(ext)) {
                group.jpg = img;
            } else if (!group.raw && RAW_EXTENSIONS.has(ext)) {
                group.raw = img;
            }
            groupedByBase.set(key, group);
        }

        const consumed = new Set<string>();
        for (const img of images) {
            if (consumed.has(img.absolutePath)) continue;

            const key = baseNameWithoutExt(img.fileName).toLowerCase();
            const group = groupedByBase.get(key);
            if (group?.jpg && group.raw) {
                const jpg = imageByPath.get(group.jpg.absolutePath);
                const raw = imageByPath.get(group.raw.absolutePath);
                if (jpg && raw) {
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
            }

            consumed.add(img.absolutePath);
            items.push(img);
        }

        return items;
    }, [folderData, stackVariantByKey]);

    const filteredItems: BrowserItem[] = useMemo(() => {
        if (filterRating === 0) return allItems;
        return allItems.filter(
            (item) =>
                item.type === "back" ||
                item.type === "folder" ||
                (item as ImageItem).rating >= filterRating,
        );
    }, [allItems, filterRating]);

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

    const handleToggleSelect = useCallback((absolutePath: string) => {
        setSelectedForCopy((prev) => {
            const next = new Set(prev);
            if (next.has(absolutePath)) {
                next.delete(absolutePath);
            } else {
                next.add(absolutePath);
            }
            return next;
        });
    }, []);

    const handleSelectAllFiltered = useCallback(() => {
        const imagePaths = filteredItems
            .filter((i): i is ImageItem => i.type === "image")
            .map((i) => i.absolutePath);
        setSelectedForCopy(new Set(imagePaths));
    }, [filteredItems]);

    const handleClearSelection = useCallback(() => {
        setSelectedForCopy(new Set());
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
        onRate: (r) => {
            if (isPathInputFocused()) return;
            handleRate(r);
        },
        onEnter: () => {
            if (isPathInputFocused()) return;
            if (selectedItem?.type === "folder" || selectedItem?.type === "back") {
                loadFolder(selectedItem.absolutePath);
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
                    />
                )}
            </div>

            <SelectionBar
                selectedCount={selectedForCopy.size}
                selectedPaths={selectedForCopy}
                onSelectAll={handleSelectAllFiltered}
                onClearSelection={handleClearSelection}
            />

            <RatingFilterBar filterRating={filterRating} onFilterChange={setFilterRating} />

            <BrowserStrip
                items={filteredItems}
                selectedIndex={selectedIndex}
                selectedForCopy={selectedForCopy}
                onSelect={handleSelect}
                onToggleSelect={handleToggleSelect}
            />

            <PathViewer
                currentPath={currentPath}
                onNavigate={handleNavigate}
                onReload={() => loadFolder(currentPath)}
            />
        </div>
    );
}
