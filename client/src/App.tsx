import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { PathViewer } from "./components/PathViewer";
import { BrowserStrip } from "./components/BrowserStrip";
import { ImageViewer } from "./components/ImageViewer";
import { Lightbox } from "./components/Lightbox";
import { SelectionBar } from "./components/SelectionBar";
import { SettingsDialog } from "./components/SettingsDialog";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { onFolderOpenedFromOS } from "./desktop";
import {
    cancelServerImageQueue,
    fetchFolder,
    fetchFolderRatings,
    openInEditor,
    pasteFileClipboard,
    pickEditorApp,
    pickDestinationFolder,
    copyFiles,
    setFileClipboard,
    setRating as apiSetRating,
    waitForApi,
    type EditorApp,
    type FolderContents,
    type BrowserItem,
    type ImageItem,
} from "./api/client";
import { cancelAllImageLoads, isAbortError } from "./api/imageLoader";

const DEFAULT_PATH = "/";
const LAST_PATH_STORAGE_KEY = "bridge-mvp:last-path";
const STRIP_HEIGHT_STORAGE_KEY = "bridge-mvp:strip-height";
const FLATTEN_STORAGE_KEY = "bridge-mvp:flatten";
const EDITOR_APP_STORAGE_KEY = "bridge-mvp:editor-app";

function loadStoredEditorApp(): EditorApp | null {
    try {
        const stored = JSON.parse(localStorage.getItem(EDITOR_APP_STORAGE_KEY) || "null");
        if (stored && typeof stored.path === "string" && typeof stored.name === "string") {
            return { path: stored.path, name: stored.name };
        }
    } catch {
        // Missing or unreadable setting: use the default app.
    }
    return null;
}
const STRIP_HEIGHT_DEFAULT = 110;
const STRIP_HEIGHT_MIN = 110;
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

/** JPEG and RAW stack only within one folder, so the key keeps the folder path. */
function stackKeyFor(img: ImageItem): string {
    const folder = img.absolutePath.slice(0, img.absolutePath.length - img.fileName.length);
    return folder + baseNameWithoutExt(img.fileName);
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
    const [actionStatus, setActionStatus] = useState<string | null>(null);
    const [lightboxOpen, setLightboxOpen] = useState(false);
    const [metadataOpen, setMetadataOpen] = useState(false);
    const [flatten, setFlatten] = useState(() => {
        try {
            return localStorage.getItem(FLATTEN_STORAGE_KEY) === "1";
        } catch {
            return false;
        }
    });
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

    const loadIdRef = useRef(0);
    const folderAbortRef = useRef<AbortController | null>(null);
    const ratingsAbortRef = useRef<AbortController | null>(null);
    const manuallyRatedPathsRef = useRef<Set<string>>(new Set());
    const transferPathsRef = useRef<string[]>([]);
    const statusTimerRef = useRef<number | null>(null);
    const flattenRef = useRef(flatten);
    const apiReadyRef = useRef(false);
    const droppedFolderRef = useRef<string | null>(null);
    const [editorApp, setEditorApp] = useState<EditorApp | null>(loadStoredEditorApp);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [choosingEditor, setChoosingEditor] = useState(false);
    const editorName = editorApp?.name ?? "default app";

    const loadFolder = useCallback(async (p: string) => {
        const loadId = ++loadIdRef.current;

        // Abort any in-flight folder/rating/image requests immediately so browser HTTP/1.1
        // sockets and server workers are freed for navigation.
        folderAbortRef.current?.abort();
        ratingsAbortRef.current?.abort();
        cancelAllImageLoads();
        cancelServerImageQueue();
        manuallyRatedPathsRef.current.clear();

        const ac = new AbortController();
        folderAbortRef.current = ac;

        setLightboxOpen(false);
        setLoading(true);
        setError(null);

        try {
            const data = await fetchFolder(p, ac.signal, flattenRef.current);
            if (loadId !== loadIdRef.current) return;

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

            if (data.ratingsPending) {
                const ratingsAc = new AbortController();
                ratingsAbortRef.current = ratingsAc;
                fetchFolderRatings(data.currentPath, ratingsAc.signal, Boolean(data.recursive))
                    .then((res) => {
                        if (loadId !== loadIdRef.current) return;
                        setFolderData((prev) => {
                            if (!prev || prev.currentPath !== res.currentPath) return prev;
                            let changed = false;
                            const nextImages = prev.images.map((img) => {
                                if (manuallyRatedPathsRef.current.has(img.absolutePath)) {
                                    return img;
                                }
                                const nextRating = res.ratings[img.absolutePath];
                                if (nextRating !== undefined && nextRating !== img.rating) {
                                    changed = true;
                                    return { ...img, rating: nextRating };
                                }
                                return img;
                            });
                            return changed ? { ...prev, images: nextImages } : prev;
                        });
                    })
                    .catch((err) => {
                        if (isAbortError(err)) return;
                    });
            }
        } catch (err: any) {
            if (loadId !== loadIdRef.current || isAbortError(err)) return;
            setError(err.message);
        } finally {
            if (loadId === loadIdRef.current) {
                setLoading(false);
            }
        }
    }, []);

    useEffect(() => {
        const startup = new AbortController();
        setLoading(true);
        // Wait for the API the desktop shell is still starting, then load the folder.
        waitForApi(startup.signal).then(() => {
            if (startup.signal.aborted) return;
            apiReadyRef.current = true;
            // A folder dropped on the app icon to launch Sight wins over the last folder.
            const dropped = droppedFolderRef.current;
            droppedFolderRef.current = null;
            loadFolder(dropped ?? currentPath);
        });
        return () => {
            startup.abort();
            folderAbortRef.current?.abort();
            ratingsAbortRef.current?.abort();
            cancelAllImageLoads();
        };
    }, []);

    useEffect(
        () =>
            onFolderOpenedFromOS((folderPath) => {
                setSettingsOpen(false);
                if (apiReadyRef.current) {
                    loadFolder(folderPath);
                } else {
                    droppedFolderRef.current = folderPath;
                }
            }),
        [loadFolder],
    );

    const allItems: BrowserItem[] = useMemo(() => {
        if (!folderData) return [];
        const items: BrowserItem[] = [];
        if (folderData.parentPath) {
            items.push({ absolutePath: folderData.parentPath, type: "back" });
        }
        // Flatten mode already shows the subfolders' images, so the folders themselves are hidden.
        if (!folderData.recursive) {
            items.push(...folderData.folders);
        }

        const images = folderData.images;
        const groupedByBase = new Map<string, { jpgs: ImageItem[]; raws: ImageItem[] }>();

        for (const img of images) {
            const key = stackKeyFor(img);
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
            const key = stackKeyFor(img);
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

    transferPathsRef.current = Array.from(selectedTransferPaths);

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
                if (item.type === "folder" && item.available === false) {
                    setSelectedIndex(index);
                } else if (item.type === "back" || item.type === "folder") {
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

            for (const p of pathsToRate) {
                manuallyRatedPathsRef.current.add(p);
            }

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

    const handleToggleFlatten = useCallback(() => {
        const next = !flattenRef.current;
        flattenRef.current = next;
        setFlatten(next);
        try {
            localStorage.setItem(FLATTEN_STORAGE_KEY, next ? "1" : "0");
        } catch {
            // Ignore storage failures; the mode still applies for this session.
        }
        loadFolder(currentPath);
    }, [currentPath, loadFolder]);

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

    const flashStatus = useCallback((message: string) => {
        setActionStatus(message);
        if (statusTimerRef.current !== null) {
            window.clearTimeout(statusTimerRef.current);
        }
        statusTimerRef.current = window.setTimeout(() => {
            setActionStatus(null);
        }, 3000);
    }, []);

    const originalSelection = useCallback((): string[] => {
        return transferPathsRef.current;
    }, []);

    const handleCopyClipboard = useCallback(async () => {
        const files = originalSelection();
        if (files.length === 0) {
            flashStatus("Nothing selected");
            return;
        }
        try {
            await setFileClipboard(files, "copy");
            flashStatus(
                files.length === 1
                    ? "Copied 1 original file"
                    : `Copied ${files.length} original files`,
            );
        } catch (err: any) {
            flashStatus(err?.message || "Copy failed");
        }
    }, [flashStatus, originalSelection]);

    const handleCutClipboard = useCallback(async () => {
        const files = originalSelection();
        if (files.length === 0) {
            flashStatus("Nothing selected");
            return;
        }
        try {
            await setFileClipboard(files, "cut");
            flashStatus(
                files.length === 1
                    ? "Cut 1 original file"
                    : `Cut ${files.length} original files`,
            );
        } catch (err: any) {
            flashStatus(err?.message || "Cut failed");
        }
    }, [flashStatus, originalSelection]);

    const handlePasteClipboard = useCallback(async () => {
        try {
            const result = await pasteFileClipboard(currentPath);
            const ok = result.results.filter((entry) => entry.success).length;
            const fail = result.results.filter((entry) => !entry.success).length;
            if (result.results.length === 0) {
                flashStatus("Clipboard has no files");
                return;
            }
            flashStatus(
                fail > 0
                    ? `Pasted ${ok}, ${fail} failed`
                    : result.operation === "move"
                      ? `Moved ${ok} original file${ok === 1 ? "" : "s"}`
                      : `Pasted ${ok} original file${ok === 1 ? "" : "s"}`,
            );
            if (ok > 0) {
                await loadFolder(currentPath);
            }
        } catch (err: any) {
            flashStatus(err?.message || "Paste failed");
        }
    }, [currentPath, flashStatus, loadFolder]);

    const handleTransferToFolder = useCallback(
        async (operation: "copy" | "move") => {
            const files = originalSelection();
            if (files.length === 0) {
                flashStatus("Nothing selected");
                return;
            }
            try {
                flashStatus("Choose destination folder...");
                const destination = await pickDestinationFolder(operation, currentPath);
                if (!destination) {
                    setActionStatus(null);
                    return;
                }
                flashStatus("Working...");
                const result = await copyFiles(files, destination, operation);
                const ok = result.results.filter((entry) => entry.success).length;
                const fail = result.results.filter((entry) => !entry.success).length;
                flashStatus(`${ok} succeeded, ${fail} failed`);
                if (operation === "move" && ok > 0) {
                    const moved = new Set(
                        result.results.filter((entry) => entry.success).map((entry) => entry.file),
                    );
                    setFolderData((prev) => {
                        if (!prev) return prev;
                        return {
                            ...prev,
                            images: prev.images.filter((img) => !moved.has(img.absolutePath)),
                        };
                    });
                    setSelectedForCopy((prev) => {
                        const next = new Set(prev);
                        for (const filePath of moved) next.delete(filePath);
                        return next;
                    });
                }
            } catch (err: any) {
                flashStatus(err?.message || "Transfer failed");
            }
        },
        [currentPath, flashStatus, originalSelection],
    );

    const handlePrepareTransferSelection = useCallback(
        (index: number) => {
            const item = filteredItems[index];
            if (!item || item.type !== "image") return;
            const filePath = (item as ImageItem).absolutePath;
            setSelectedIndex(index);
            setSelectionAnchorIndex(index);
            setSelectedForCopy((prev) => (prev.has(filePath) ? prev : new Set([filePath])));
        },
        [filteredItems],
    );

    const handleOpenInEditor = useCallback(async () => {
        let files: string[];
        if (selectedForCopy.size > 1) {
            files = Array.from(selectedForCopy);
        } else if (selectedItem?.type === "image") {
            // Open the image on screen; for a RAW+JPEG stack, the variant being shown.
            const img = selectedItem as ImageItem;
            files = [
                img.stack
                    ? img.stack.activeVariant === "raw"
                        ? img.stack.rawPath
                        : img.stack.jpgPath
                    : img.absolutePath,
            ];
        } else {
            flashStatus("Select an image to edit");
            return;
        }
        try {
            await openInEditor(files, editorApp?.path ?? null);
            flashStatus(
                files.length === 1
                    ? `Opened in ${editorName}`
                    : `Opened ${files.length} images in ${editorName}`,
            );
        } catch (err: any) {
            flashStatus(err?.message || "Could not open the images");
        }
    }, [selectedForCopy, selectedItem, editorApp, editorName, flashStatus]);

    const handleChooseEditor = useCallback(async () => {
        setChoosingEditor(true);
        try {
            const app = await pickEditorApp();
            if (app) {
                setEditorApp(app);
                try {
                    localStorage.setItem(EDITOR_APP_STORAGE_KEY, JSON.stringify(app));
                } catch {
                    // Ignore storage failures; the choice still applies for this session.
                }
            }
        } catch (err: any) {
            flashStatus(err?.message || "Could not choose an app");
        } finally {
            setChoosingEditor(false);
        }
    }, [flashStatus]);

    const handleResetEditor = useCallback(() => {
        setEditorApp(null);
        try {
            localStorage.removeItem(EDITOR_APP_STORAGE_KEY);
        } catch {
            // Ignore storage failures.
        }
    }, []);

    const handleOpenSettings = useCallback(() => {
        setLightboxOpen(false);
        setSettingsOpen(true);
    }, []);

    const handleCloseSettings = useCallback(() => setSettingsOpen(false), []);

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
        onJumpLeft: () => {
            if (isPathInputFocused()) return;
            setSelectedIndex(0);
        },
        onJumpRight: () => {
            if (isPathInputFocused()) return;
            if (filteredItems.length === 0) return;
            setSelectedIndex(filteredItems.length - 1);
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
        onFilter: (minRating) => {
            if (isPathInputFocused() || lightboxOpen) return;
            setFilterRating(minRating);
        },
        onEnter: () => {
            if (isPathInputFocused()) return;
            if (selectedItem?.type === "folder" && selectedItem.available === false) {
                return;
            }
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
        onSelectAll: () => {
            if (isPathInputFocused()) return;
            handleSelectAllFiltered();
        },
        onCopy: () => {
            if (isPathInputFocused()) return;
            void handleCopyClipboard();
        },
        onCut: () => {
            if (isPathInputFocused()) return;
            void handleCutClipboard();
        },
        onPaste: () => {
            if (isPathInputFocused()) return;
            void handlePasteClipboard();
        },
        onEdit: () => {
            if (isPathInputFocused()) return;
            void handleOpenInEditor();
        },
        onToggleSettings: () => {
            if (settingsOpen) {
                setSettingsOpen(false);
            } else {
                handleOpenSettings();
            }
        },
        suspended: settingsOpen,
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
                selectedCount={selectedForCopy.size}
                status={actionStatus}
                filterRating={filterRating}
                onFilterChange={setFilterRating}
                flatten={flatten}
                onToggleFlatten={handleToggleFlatten}
                flattenNote={
                    folderData?.recursive && folderData.truncated
                        ? `Limit reached: first ${folderData.images.length.toLocaleString()} images`
                        : null
                }
                onSelectAll={handleSelectAllFiltered}
                onClearSelection={handleClearSelection}
                onCopy={() => void handleCopyClipboard()}
                onCut={() => void handleCutClipboard()}
                onPaste={() => void handlePasteClipboard()}
                onCopyToFolder={() => void handleTransferToFolder("copy")}
                onMoveToFolder={() => void handleTransferToFolder("move")}
                onEdit={() => void handleOpenInEditor()}
                editorName={editorName}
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
                    onPrepareSelection={handlePrepareTransferSelection}
                    onCopy={() => void handleCopyClipboard()}
                    onCut={() => void handleCutClipboard()}
                    onPaste={() => void handlePasteClipboard()}
                    onSelectAll={handleSelectAllFiltered}
                    onCopyToFolder={() => void handleTransferToFolder("copy")}
                    onMoveToFolder={() => void handleTransferToFolder("move")}
                    onOpenInEditor={() => void handleOpenInEditor()}
                    editorName={editorName}
                />
            </div>

            <PathViewer
                currentPath={currentPath}
                onNavigate={handleNavigate}
                onReload={() => loadFolder(currentPath)}
                onOpenSettings={handleOpenSettings}
            />

            {settingsOpen && (
                <SettingsDialog
                    editorApp={editorApp}
                    choosingEditor={choosingEditor}
                    onChooseEditor={() => void handleChooseEditor()}
                    onResetEditor={handleResetEditor}
                    onClose={handleCloseSettings}
                />
            )}
        </div>
    );
}
