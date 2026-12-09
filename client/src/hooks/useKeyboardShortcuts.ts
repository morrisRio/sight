import { useEffect } from "react";

interface ShortcutHandlers {
  onLeft: () => void;
  onRight: () => void;
  onJumpLeft?: () => void;
  onJumpRight?: () => void;
  onUp?: () => void;
  onDown?: () => void;
  onRate: (rating: number) => void;
  onFilter?: (minRating: number) => void;
  onEnter: () => void;
  onSpace?: () => void;
  onSelectAll?: () => void;
  onCopy?: () => void;
  onCut?: () => void;
  onPaste?: () => void;
  onEdit?: () => void;
  onToggleSettings?: () => void;
  /** While true (e.g. a dialog is open), only Cmd+, is handled. */
  suspended?: boolean;
}

export function useKeyboardShortcuts({
  onLeft,
  onRight,
  onJumpLeft,
  onJumpRight,
  onUp,
  onDown,
  onRate,
  onFilter,
  onEnter,
  onSpace,
  onSelectAll,
  onCopy,
  onCut,
  onPaste,
  onEdit,
  onToggleSettings,
  suspended,
}: ShortcutHandlers) {
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      const jump = e.metaKey || e.ctrlKey;
      const target = e.target as HTMLElement | null;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        !!target?.isContentEditable;

      if (jump && !e.altKey && !e.shiftKey && e.key === "," && onToggleSettings) {
        e.preventDefault();
        onToggleSettings();
        return;
      }
      if (suspended) return;

      if (jump && !e.altKey && !e.shiftKey && !typing) {
        const key = e.key.toLowerCase();
        if (key === "a" && onSelectAll) {
          e.preventDefault();
          onSelectAll();
          return;
        }
        if (key === "c" && onCopy) {
          e.preventDefault();
          onCopy();
          return;
        }
        if (key === "x" && onCut) {
          e.preventDefault();
          onCut();
          return;
        }
        if (key === "v" && onPaste) {
          e.preventDefault();
          onPaste();
          return;
        }
        if (key === "e" && onEdit) {
          e.preventDefault();
          onEdit();
          return;
        }
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (jump && onJumpLeft) onJumpLeft();
        else onLeft();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        if (jump && onJumpRight) onJumpRight();
        else onRight();
        return;
      }
      if (e.key === "ArrowUp" && onUp) {
        e.preventDefault();
        onUp();
        return;
      }
      if (e.key === "ArrowDown" && onDown) {
        e.preventDefault();
        onDown();
        return;
      }
      if (e.key === "Enter") {
        onEnter();
        return;
      }
      if (e.key === " " && onSpace) {
        e.preventDefault();
        onSpace();
        return;
      }

      // Option+Cmd+0–5 or Shift+Cmd+0–5 filters to that many stars and up (0 shows all).
      // macOS keeps Shift+Cmd+3–5 for screenshots, so Option+Cmd covers every number.
      // With Shift or Option held, e.key is a symbol ("@", "¡", ...), so read the physical key.
      if ((e.metaKey || e.ctrlKey) && e.shiftKey !== e.altKey && onFilter) {
        const digit = /^(?:Digit|Numpad)([0-5])$/.exec(e.code);
        if (digit) {
          e.preventDefault();
          onFilter(Number(digit[1]));
          return;
        }
      }

      if (e.metaKey || e.ctrlKey) {
        const num = parseInt(e.key, 10);
        if (num >= 0 && num <= 5) {
          e.preventDefault();
          onRate(num);
        }
      }
    }

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onLeft, onRight, onJumpLeft, onJumpRight, onUp, onDown, onRate, onFilter, onEnter, onSpace, onSelectAll, onCopy, onCut, onPaste, onEdit, onToggleSettings, suspended]);
}
