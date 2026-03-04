import { useState } from "react";
import { copyFiles, pickDestinationFolder } from "../api/client";

interface SelectionBarProps {
  currentPath: string;
  filterRating: number;
  onFilterChange: (rating: number) => void;
  selectedCount: number;
  selectedPaths: Set<string>;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onMoveCompleted: (movedPaths: string[]) => void | Promise<void>;
}

export function SelectionBar({
  currentPath,
  filterRating,
  onFilterChange,
  selectedCount,
  selectedPaths,
  onSelectAll,
  onClearSelection,
  onMoveCompleted,
}: SelectionBarProps) {
  const [status, setStatus] = useState<string | null>(null);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isCopyMenuOpen, setIsCopyMenuOpen] = useState(false);

  const handleCopyOrMove = async (operation: "copy" | "move") => {
    if (selectedPaths.size === 0) return;
    setIsCopyMenuOpen(false);
    try {
      setStatus("Choose destination folder...");
      const destination = await pickDestinationFolder(operation, currentPath);
      if (!destination) {
        setStatus(null);
        return;
      }
      setStatus("Working...");
      const result = await copyFiles(
        Array.from(selectedPaths),
        destination,
        operation
      );
      const ok = result.results.filter((r) => r.success).length;
      const fail = result.results.filter((r) => !r.success).length;
      setStatus(`${ok} succeeded, ${fail} failed`);
      if (operation === "move" && ok > 0) {
        const movedPaths = result.results
          .filter((r) => r.success)
          .map((r) => r.file);
        await onMoveCompleted(movedPaths);
      }
      setTimeout(() => setStatus(null), 3000);
    } catch (err: any) {
      setStatus(`Error: ${err.message}`);
      setTimeout(() => setStatus(null), 5000);
    }
  };

  return (
    <>
      <div className="selection-bar">
        <div className="selection-left-controls">
          <div
            className={`filter-dropdown ${isFilterOpen ? "open" : ""}`}
            onMouseEnter={() => setIsFilterOpen(true)}
            onMouseLeave={() => setIsFilterOpen(false)}
          >
            <button
              className={`sel-btn filter-toggle ${filterRating > 0 ? "active" : ""}`}
              type="button"
            >
              Filter: {filterRating === 0 ? "All" : `${filterRating}+`}
            </button>
            <div className="filter-dropdown-menu">
              <button
                className={`filter-dropdown-item ${filterRating === 0 ? "active" : ""}`}
                onClick={() => onFilterChange(0)}
              >
                All
              </button>
              {[1, 2, 3, 4, 5].map((r) => (
                <button
                  key={r}
                  className={`filter-dropdown-item ${filterRating === r ? "active" : ""}`}
                  onClick={() => onFilterChange(r)}
                >
                  {r}+
                </button>
              ))}
            </div>
          </div>
          <div
            className={`copy-action-dropdown ${isCopyMenuOpen ? "open" : ""}`}
            onMouseEnter={() => setIsCopyMenuOpen(true)}
            onMouseLeave={() => setIsCopyMenuOpen(false)}
          >
            <button className="sel-btn" type="button" disabled={selectedCount === 0}>
              Copy/Move
            </button>
            <div className="copy-action-menu">
              <button
                className="copy-action-item"
                type="button"
                disabled={selectedCount === 0}
                onClick={() => handleCopyOrMove("move")}
              >
                Move
              </button>
              <button
                className="copy-action-item"
                type="button"
                disabled={selectedCount === 0}
                onClick={() => handleCopyOrMove("copy")}
              >
                Copy
              </button>
            </div>
          </div>
        </div>

        <div className="selection-controls">
          <button className="sel-btn" onClick={onSelectAll}>
            Select all filtered
          </button>
          <button
            className="sel-btn"
            onClick={onClearSelection}
            disabled={selectedCount === 0}
          >
            Clear
          </button>
          <span className="sel-count">{selectedCount} selected</span>
          {status && <span className="copy-status">{status}</span>}
        </div>
      </div>
    </>
  );
}
