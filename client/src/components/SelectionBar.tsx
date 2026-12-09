import { useState } from "react";

interface SelectionBarProps {
  filterRating: number;
  onFilterChange: (rating: number) => void;
  selectedCount: number;
  status: string | null;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onCopyToFolder: () => void;
  onMoveToFolder: () => void;
}

export function SelectionBar({
  filterRating,
  onFilterChange,
  selectedCount,
  status,
  onSelectAll,
  onClearSelection,
  onCopy,
  onCut,
  onPaste,
  onCopyToFolder,
  onMoveToFolder,
}: SelectionBarProps) {
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isFolderMenuOpen, setIsFolderMenuOpen] = useState(false);
  const nothingSelected = selectedCount === 0;

  return (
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
      </div>

      <div className="selection-controls">
        <button className="sel-btn" onClick={onSelectAll} type="button">
          Select all
        </button>
        <button
          className="sel-btn"
          onClick={onClearSelection}
          disabled={nothingSelected}
          type="button"
        >
          Clear
        </button>
        <span className={`sel-count ${selectedCount > 0 ? "sel-count-active" : ""}`}>
          {selectedCount} selected
        </span>
        <button className="sel-btn" onClick={onCopy} disabled={nothingSelected} type="button">
          Copy
        </button>
        <button className="sel-btn" onClick={onCut} disabled={nothingSelected} type="button">
          Cut
        </button>
        <button className="sel-btn" onClick={onPaste} type="button">
          Paste
        </button>
        <div
          className={`copy-action-dropdown ${isFolderMenuOpen ? "open" : ""}`}
          onMouseEnter={() => setIsFolderMenuOpen(true)}
          onMouseLeave={() => setIsFolderMenuOpen(false)}
        >
          <button className="sel-btn" type="button" disabled={nothingSelected}>
            To folder
          </button>
          <div className="copy-action-menu">
            <button
              className="copy-action-item"
              type="button"
              disabled={nothingSelected}
              onClick={() => {
                setIsFolderMenuOpen(false);
                onMoveToFolder();
              }}
            >
              Move to folder
            </button>
            <button
              className="copy-action-item"
              type="button"
              disabled={nothingSelected}
              onClick={() => {
                setIsFolderMenuOpen(false);
                onCopyToFolder();
              }}
            >
              Copy to folder
            </button>
          </div>
        </div>
        {status && <span className="copy-status">{status}</span>}
      </div>
    </div>
  );
}
