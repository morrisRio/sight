import { useEffect, useRef } from "react";
import { type BrowserItem, type ImageItem, fullImageUrl } from "../api/client";

interface ImageViewerProps {
  selectedItem: BrowserItem | null;
  filteredItems: BrowserItem[];
  selectedIndex: number;
}

export function ImageViewer({
  selectedItem,
  filteredItems,
  selectedIndex,
}: ImageViewerProps) {
  const preloadCache = useRef<Map<string, HTMLImageElement>>(new Map());

  useEffect(() => {
    const imageItems = filteredItems.filter(
      (i): i is ImageItem => i.type === "image"
    );
    const currentImageIdx = imageItems.findIndex(
      (i) =>
        selectedItem?.type === "image" &&
        i.absolutePath === (selectedItem as ImageItem).absolutePath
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
          <svg
            viewBox="0 0 24 24"
            width="120"
            height="120"
            fill="currentColor"
          >
            <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
          </svg>
        </div>
        <p className="folder-preview-name">{selectedItem.name}</p>
        <p className="folder-preview-hint">Press Enter to open</p>
      </div>
    );
  }

  const img = selectedItem as ImageItem;
  return (
    <div className="image-viewer">
      <img
        className="full-preview"
        src={fullImageUrl(img.absolutePath)}
        alt={img.fileName}
      />
      <div className="image-info">
        <span className="image-name">{img.fileName}</span>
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
