import {
  useRef,
  useEffect,
  useState,
  useCallback,
  forwardRef,
  memo,
} from "react";
import { type BrowserItem, type ImageItem } from "../api/client";
import {
  acquireThumbnail,
  hasCachedThumbnail,
  isAbortError,
  releaseThumbnail,
} from "../api/imageLoader";
import { FolderIcon } from "./FolderIcon";

type ObserveFn = (
  el: Element,
  onVisibilityChange: (visible: boolean) => void
) => () => void;

interface BrowserStripProps {
  items: BrowserItem[];
  selectedIndex: number;
  selectedForCopy: Set<string>;
  isMultiSelecting: boolean;
  onSelect: (index: number) => void;
  onToggleSelect: (absolutePath: string, index: number) => void;
  onRangeSelect: (index: number) => void;
  onPrepareSelection: (index: number) => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onCopyToFolder: () => void;
  onMoveToFolder: () => void;
  onOpenInEditor: () => void;
  editorName: string;
}

export function BrowserStrip({
  items,
  selectedIndex,
  selectedForCopy,
  isMultiSelecting,
  onSelect,
  onToggleSelect,
  onRangeSelect,
  onPrepareSelection,
  onCopy,
  onCut,
  onPaste,
  onSelectAll,
  onCopyToFolder,
  onMoveToFolder,
  onOpenInEditor,
  editorName,
}: BrowserStripProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLDivElement>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const callbacksRef = useRef<Map<Element, (visible: boolean) => void>>(
    new Map()
  );

  useEffect(() => {
    const root = stripRef.current;
    if (!root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const cb = callbacksRef.current.get(entry.target);
          if (cb) cb(entry.isIntersecting);
        }
      },
      {
        root,
        rootMargin: "0px 450px",
        threshold: 0,
      }
    );

    observerRef.current = observer;
    for (const el of callbacksRef.current.keys()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, []);

  const observeElement = useCallback<ObserveFn>((el, onVisibilityChange) => {
    callbacksRef.current.set(el, onVisibilityChange);
    observerRef.current?.observe(el);
    return () => {
      callbacksRef.current.delete(el);
      observerRef.current?.unobserve(el);
    };
  }, []);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "center",
    });
  }, [selectedIndex]);

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".strip-context-menu")) return;
      setMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const openMenu = useCallback(
    (index: number, event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      onPrepareSelection(index);
      const menuWidth = 230;
      const menuHeight = 248;
      const x = Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8));
      let y = event.clientY - menuHeight - 8;
      if (y < 8) {
        y = Math.min(event.clientY + 12, window.innerHeight - menuHeight - 8);
      }
      setMenu({ x, y });
    },
    [onPrepareSelection],
  );

  const runMenuAction = (action: () => void) => {
    setMenu(null);
    action();
  };

  return (
    <>
    <div
      className="browser-strip"
      ref={stripRef}
      onMouseDown={(event) => {
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
          event.preventDefault();
        }
        window.getSelection()?.removeAllRanges();
      }}
    >
      {items.map((item, idx) => (
        <StripItem
          key={
            item.type === "back"
              ? "back"
              : item.type === "folder"
                ? `f-${item.absolutePath}-${item.name}`
                : (item as ImageItem).id
          }
          ref={idx === selectedIndex ? selectedRef : null}
          item={item}
          isSelected={idx === selectedIndex}
          isCopySelected={
            item.type === "image" &&
            selectedForCopy.has((item as ImageItem).absolutePath)
          }
          isMultiSelecting={isMultiSelecting}
          observeElement={observeElement}
          onClick={() => onSelect(idx)}
          onCtrlClick={() => {
            if (item.type === "image") {
              onToggleSelect((item as ImageItem).absolutePath, idx);
            }
          }}
          onShiftClick={() => {
            if (item.type === "image") {
              onRangeSelect(idx);
            }
          }}
          onOpenMenu={(event) => openMenu(idx, event)}
        />
      ))}
    </div>
    {menu && (
      <div
        className="strip-context-menu"
        style={{ left: menu.x, top: menu.y }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button type="button" onClick={() => runMenuAction(onOpenInEditor)}>
          Open in {editorName}
          <span>⌘E</span>
        </button>
        <button type="button" onClick={() => runMenuAction(onCopy)}>
          Copy
          <span>⌘C</span>
        </button>
        <button type="button" onClick={() => runMenuAction(onCut)}>
          Cut
          <span>⌘X</span>
        </button>
        <button type="button" onClick={() => runMenuAction(onPaste)}>
          Paste
          <span>⌘V</span>
        </button>
        <button type="button" onClick={() => runMenuAction(onSelectAll)}>
          Select all
          <span>⌘A</span>
        </button>
        <button type="button" onClick={() => runMenuAction(onCopyToFolder)}>
          Copy to folder…
        </button>
        <button type="button" onClick={() => runMenuAction(onMoveToFolder)}>
          Move to folder…
        </button>
      </div>
    )}
    </>
  );
}

interface StripItemProps {
  item: BrowserItem;
  isSelected: boolean;
  isCopySelected: boolean;
  isMultiSelecting: boolean;
  observeElement: ObserveFn;
  onClick: () => void;
  onCtrlClick: () => void;
  onShiftClick: () => void;
  onOpenMenu: (event: React.MouseEvent) => void;
}

const StripItem = memo(
  forwardRef<HTMLDivElement, StripItemProps>(function StripItem(
    {
      item,
      isSelected,
      isCopySelected,
      isMultiSelecting,
      observeElement,
      onClick,
      onCtrlClick,
      onShiftClick,
      onOpenMenu,
    },
    ref
  ) {
    const itemElRef = useRef<HTMLDivElement | null>(null);
    const thumbPath =
      item.type === "image"
        ? (item as ImageItem).stack?.jpgPath || (item as ImageItem).absolutePath
        : null;

    const [isNearViewport, setIsNearViewport] = useState(false);
    const [thumbSrc, setThumbSrc] = useState<string | null>(null);
    const acquiredPathRef = useRef<string | null>(null);

    const setRefs = useCallback(
      (node: HTMLDivElement | null) => {
        itemElRef.current = node;
        if (typeof ref === "function") {
          ref(node);
        } else if (ref) {
          (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
        }
      },
      [ref]
    );

    useEffect(() => {
      if (!thumbPath) return;
      const el = itemElRef.current;
      if (!el) return;
      return observeElement(el, setIsNearViewport);
    }, [thumbPath, observeElement]);

    // Release acquired ref if thumbPath changes or component unmounts.
    useEffect(() => {
      return () => {
        if (acquiredPathRef.current) {
          releaseThumbnail(acquiredPathRef.current);
          acquiredPathRef.current = null;
        }
      };
    }, [thumbPath]);

    // Reset rendered src when thumbPath changes.
    useEffect(() => {
      setThumbSrc(null);
    }, [thumbPath]);

    // Load thumbnail only while near the visible strip viewport (or already cached).
    // If the item scrolls out of view before loading finishes, abort immediately.
    useEffect(() => {
      if (!thumbPath) return;
      if (acquiredPathRef.current === thumbPath) return;
      if (!isNearViewport && !isSelected && !hasCachedThumbnail(thumbPath)) {
        return;
      }

      const ac = new AbortController();
      let cancelled = false;

      acquireThumbnail(thumbPath, ac.signal)
        .then((url) => {
          if (cancelled) {
            releaseThumbnail(thumbPath);
            return;
          }
          acquiredPathRef.current = thumbPath;
          setThumbSrc(url);
        })
        .catch((err) => {
          if (cancelled || isAbortError(err)) return;
        });

      return () => {
        cancelled = true;
        ac.abort();
      };
    }, [thumbPath, isNearViewport, isSelected]);

    const handleClick = (e: React.MouseEvent) => {
      if (e.shiftKey && item.type === "image") {
        onShiftClick();
      } else if ((e.metaKey || e.ctrlKey) && item.type === "image") {
        onCtrlClick();
      } else {
        onClick();
      }
    };

    const handleContextMenu = (e: React.MouseEvent) => {
      if (item.type !== "image") return;
      onOpenMenu(e);
    };

    const classes = [
      "strip-item",
      isSelected ? "selected" : "",
      isCopySelected ? "copy-selected" : "",
      isCopySelected && isMultiSelecting ? "copy-selected-multi" : "",
    ]
      .filter(Boolean)
      .join(" ");

    if (item.type === "back") {
      return (
        <div
          className={`${classes} strip-item-back`}
          ref={setRefs}
          onClick={handleClick}
        >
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
      const folderClasses = [
        classes,
        item.cloudProvider ? "strip-item-cloud" : "",
        item.available === false ? "strip-item-unavailable" : "",
      ]
        .filter(Boolean)
        .join(" ");
      return (
        <div
          className={folderClasses}
          ref={setRefs}
          onClick={handleClick}
          title={item.unavailableReason || item.name}
        >
          <div className="folder-icon">
            <FolderIcon cloud={Boolean(item.cloudProvider)} size={48} />
          </div>
          <div className="strip-label">{item.name}</div>
        </div>
      );
    }

    const img = item as ImageItem;
    const displayLabel = img.fileName;
    return (
      <div
        className={classes}
        title={img.relativeDir ? `${img.relativeDir}/${img.fileName}` : img.fileName}
        ref={setRefs}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
      >
        <div className="strip-thumb-wrap">
          {thumbSrc && (
            <img
              className="strip-thumb"
              src={thumbSrc}
              alt={img.fileName}
              draggable={false}
            />
          )}
        </div>
        {isCopySelected && <div className="strip-select-mark">✓</div>}
        {img.rating > 0 && <div className="rating-badge">{img.rating}</div>}
        {img.stack && <div className="stack-badge">RAW+JPG</div>}
        <div className="strip-label">{displayLabel}</div>
      </div>
    );
  })
);
