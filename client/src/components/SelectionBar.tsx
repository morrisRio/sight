import { useState } from "react";
import { copyFiles } from "../api/client";

interface SelectionBarProps {
  selectedCount: number;
  selectedPaths: Set<string>;
  onSelectAll: () => void;
  onClearSelection: () => void;
}

export function SelectionBar({
  selectedCount,
  selectedPaths,
  onSelectAll,
  onClearSelection,
}: SelectionBarProps) {
  const [destination, setDestination] = useState("");
  const [status, setStatus] = useState<string | null>(null);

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
    <div className="selection-bar">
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
        {status && <span className="copy-status">{status}</span>}
      </div>
    </div>
  );
}
