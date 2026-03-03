import { useState, useEffect } from "react";

interface PathViewerProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  onReload: () => void;
}

export function PathViewer({
  currentPath,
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
