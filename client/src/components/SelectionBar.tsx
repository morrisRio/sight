import { useState } from "react";
import { copyFiles } from "../api/client";

interface SelectionBarProps {
  filterRating: number;
  onFilterChange: (rating: number) => void;
  selectedCount: number;
  selectedPaths: Set<string>;
  onSelectAll: () => void;
  onClearSelection: () => void;
}

export function SelectionBar({
  filterRating,
  onFilterChange,
  selectedCount,
  selectedPaths,
  onSelectAll,
  onClearSelection,
}: SelectionBarProps) {
  const [destination, setDestination] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);

  const handleCopy = async (operation: "copy" | "move") => {
    if (!destination.trim() || selectedPaths.size === 0) return;
    setStatus("Working...");
    try {
      const result = await copyFiles(
        Array.from(selectedPaths),
        destination.trim(),
        operation
      );
      const ok = result.results.filter((r) => r.success).length;
      const fail = result.results.filter((r) => !r.success).length;
      setStatus(`${ok} succeeded, ${fail} failed`);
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
          <button className="sel-btn" type="button" onClick={() => setIsModalOpen(true)}>
            Copy/Move
          </button>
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
        </div>
      </div>
      {isModalOpen && (
        <div className="copy-modal-overlay" onClick={() => setIsModalOpen(false)}>
          <div className="copy-modal" onClick={(e) => e.stopPropagation()}>
            <div className="copy-modal-header">
              <span>Copy / Move Selection</span>
              <button className="sel-btn" type="button" onClick={() => setIsModalOpen(false)}>
                Close
              </button>
            </div>
            <div className="copy-controls">
              <input
                className="dest-input"
                type="text"
                placeholder="Destination folder path..."
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
              />
              <button
                className="copy-btn"
                disabled={selectedCount === 0 || !destination.trim()}
                onClick={() => handleCopy("copy")}
              >
                Copy
              </button>
              <button
                className="copy-btn move"
                disabled={selectedCount === 0 || !destination.trim()}
                onClick={() => handleCopy("move")}
              >
                Move
              </button>
            </div>
            <div className="copy-modal-footer">
              <span className="sel-count">{selectedCount} selected</span>
              {status && <span className="copy-status">{status}</span>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
