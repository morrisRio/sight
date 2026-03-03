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

export default function App() {
  const [currentPath, setCurrentPath] = useState(DEFAULT_PATH);
  const [folderData, setFolderData] = useState<FolderContents | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [filterRating, setFilterRating] = useState(0);
  const [selectedForCopy, setSelectedForCopy] = useState<Set<string>>(
    new Set()
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadFolder = useCallback(async (p: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchFolder(p);
      setFolderData(data);
      setCurrentPath(data.currentPath);
      setSelectedIndex(0);
      setSelectedForCopy(new Set());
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
    items.push(...folderData.folders, ...folderData.images);
    return items;
  }, [folderData]);

  const filteredItems: BrowserItem[] = useMemo(() => {
    if (filterRating === 0) return allItems;
    return allItems.filter(
      (item) =>
        item.type === "back" ||
        item.type === "folder" ||
        (item as ImageItem).rating >= filterRating
    );
  }, [allItems, filterRating]);

  const selectedItem = filteredItems[selectedIndex] || null;

  const handleNavigate = useCallback(
    (p: string) => {
      loadFolder(p);
    },
    [loadFolder]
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
    [filteredItems, loadFolder]
  );

  const handleRate = useCallback(
    async (rating: number) => {
      if (!selectedItem || selectedItem.type !== "image") return;
      const img = selectedItem as ImageItem;

      if (folderData) {
        setFolderData({
          ...folderData,
          images: folderData.images.map((i) =>
            i.absolutePath === img.absolutePath ? { ...i, rating } : i
          ),
        });
      }

      try {
        await apiSetRating(img.absolutePath, rating);
      } catch (err: any) {
        console.error("Failed to set rating:", err);
      }
    },
    [selectedItem, folderData]
  );

  const handleToggleSelect = useCallback(
    (absolutePath: string) => {
      setSelectedForCopy((prev) => {
        const next = new Set(prev);
        if (next.has(absolutePath)) {
          next.delete(absolutePath);
        } else {
          next.add(absolutePath);
        }
        return next;
      });
    },
    []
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
      setSelectedIndex((prev) =>
        Math.min(filteredItems.length - 1, prev + 1)
      );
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
          />
        )}
      </div>

      <SelectionBar
        selectedCount={selectedForCopy.size}
        selectedPaths={selectedForCopy}
        onSelectAll={handleSelectAllFiltered}
        onClearSelection={handleClearSelection}
      />

      <RatingFilterBar
        filterRating={filterRating}
        onFilterChange={setFilterRating}
      />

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
