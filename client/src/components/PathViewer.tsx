import { useState, useEffect } from "react";

interface PathViewerProps {
  currentPath: string;
  parentPath: string | null;
  onNavigate: (path: string) => void;
  onReload: () => void;
}

export function PathViewer({
  currentPath,
  parentPath,
  onNavigate,
  onReload,
}: PathViewerProps) {
  const [editValue, setEditValue] = useState(currentPath);

  useEffect(() => {
    setEditValue(currentPath);
  }, [currentPath]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editValue.trim()) {
      onNavigate(editValue.trim());
    }
  };

  return (
    <div className="path-viewer">
      <button
        className="path-btn"
        disabled={!parentPath}
        onClick={() => parentPath && onNavigate(parentPath)}
        title="Go up one level"
      >
        &#8593;
      </button>
      <form className="path-form" onSubmit={handleSubmit}>
        <input
          className="path-input"
          type="text"
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          spellCheck={false}
        />
      </form>
      <button className="path-btn" onClick={onReload} title="Reload">
        &#8635;
      </button>
    </div>
  );
}
