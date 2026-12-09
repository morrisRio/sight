import { useEffect } from "react";
import type { EditorApp } from "../api/client";

interface SettingsDialogProps {
  editorApp: EditorApp | null;
  choosingEditor: boolean;
  onChooseEditor: () => void;
  onResetEditor: () => void;
  onClose: () => void;
}

export function SettingsDialog({
  editorApp,
  choosingEditor,
  onChooseEditor,
  onResetEditor,
  onClose,
}: SettingsDialogProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="settings-backdrop" onMouseDown={onClose}>
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="settings-header">
          <h2 id="settings-title">Settings</h2>
          <button className="sel-btn" type="button" onClick={onClose}>
            Done
          </button>
        </div>

        <div className="settings-row">
          <div className="settings-label">
            Editing app
            <div className="settings-hint">⌘E opens the selected images in it</div>
          </div>
          <div className="settings-value" title={editorApp?.path}>
            {editorApp ? editorApp.name : "Default app for each file type"}
          </div>
          <div className="settings-actions">
            <button
              className="sel-btn"
              type="button"
              onClick={onChooseEditor}
              disabled={choosingEditor}
            >
              {choosingEditor ? "Choosing…" : "Choose app…"}
            </button>
            <button
              className="sel-btn"
              type="button"
              onClick={onResetEditor}
              disabled={!editorApp || choosingEditor}
            >
              Use default
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
