import { useRef, useEffect, forwardRef, memo } from "react";
import {
  type BrowserItem,
  type ImageItem,
  thumbnailUrl,
} from "../api/client";

interface BrowserStripProps {
  items: BrowserItem[];
  selectedIndex: number;
  selectedForCopy: Set<string>;
  onSelect: (index: number) => void;
  onToggleSelect: (absolutePath: string) => void;
}

export function BrowserStrip({
  items,
  selectedIndex,
  selectedForCopy,
  onSelect,
  onToggleSelect,
}: BrowserStripProps) {
  const selectedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "center",
    });
  }, [selectedIndex]);

  return (
    <div className="browser-strip">
      {items.map((item, idx) => (
        <StripItem
          key={
            item.type === "back"
              ? "back"
              : item.type === "folder"
                ? `f-${item.name}`
                : (item as ImageItem).id
          }
          ref={idx === selectedIndex ? selectedRef : null}
          item={item}
          isSelected={idx === selectedIndex}
          isCopySelected={
            item.type === "image" &&
            selectedForCopy.has((item as ImageItem).absolutePath)
          }
          onClick={() => onSelect(idx)}
          onCtrlClick={() => {
            if (item.type === "image") {
              onToggleSelect((item as ImageItem).absolutePath);
            }
          }}
        />
      ))}
    </div>
  );
}

interface StripItemProps {
  item: BrowserItem;
  isSelected: boolean;
  isCopySelected: boolean;
  onClick: () => void;
  onCtrlClick: () => void;
}

const StripItem = memo(
  forwardRef<HTMLDivElement, StripItemProps>(function StripItem(
    { item, isSelected, isCopySelected, onClick, onCtrlClick },
    ref
  ) {
    const handleClick = (e: React.MouseEvent) => {
      if ((e.metaKey || e.ctrlKey) && item.type === "image") {
        onCtrlClick();
      } else {
        onClick();
      }
    };

    const classes = [
      "strip-item",
      isSelected ? "selected" : "",
      isCopySelected ? "copy-selected" : "",
    ]
      .filter(Boolean)
      .join(" ");

    if (item.type === "back") {
      return (
        <div className={`${classes} strip-item-back`} ref={ref} onClick={handleClick}>
          <div className="folder-icon back-icon">
            <svg viewBox="0 0 24 24" width="48" height="48" fill="currentColor">
              <path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z" />
            </svg>
          </div>
          <div className="strip-label">..</div>
        </div>
      );
    }

    if (item.type === "folder") {
      return (
        <div className={classes} ref={ref} onClick={handleClick}>
          <div className="folder-icon">
            <svg
              viewBox="0 0 24 24"
              width="48"
              height="48"
              fill="currentColor"
            >
              <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
            </svg>
          </div>
          <div className="strip-label">{item.name}</div>
        </div>
      );
    }

    const img = item as ImageItem;
    const thumbPath = img.stack?.jpgPath || img.absolutePath;
    const displayLabel = img.stack
      ? img.fileName
      : img.fileName;
    return (
      <div className={classes} ref={ref} onClick={handleClick}>
        <div className="strip-thumb-wrap">
          <img
            className="strip-thumb"
            src={thumbnailUrl(thumbPath)}
            alt={img.fileName}
            loading="lazy"
          />
        </div>
        {img.rating > 0 && <div className="rating-badge">{img.rating}</div>}
        {img.stack && <div className="stack-badge">RAW+JPG</div>}
        <div className="strip-label">{displayLabel}</div>
      </div>
    );
  })
);
