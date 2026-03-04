import { useEffect } from "react";

interface ShortcutHandlers {
  onLeft: () => void;
  onRight: () => void;
  onUp?: () => void;
  onDown?: () => void;
  onRate: (rating: number) => void;
  onEnter: () => void;
  onSpace?: () => void;
}

export function useKeyboardShortcuts({
  onLeft,
  onRight,
  onUp,
  onDown,
  onRate,
  onEnter,
  onSpace,
}: ShortcutHandlers) {
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onLeft();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        onRight();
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
  }, [onLeft, onRight, onUp, onDown, onRate, onEnter, onSpace]);
}
