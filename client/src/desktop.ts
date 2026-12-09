import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/**
 * Calls onFolder with each folder dropped on Sight's Dock or Finder icon.
 * The desktop shell keeps the folder until the UI takes it, so a drop that
 * launched the app is picked up once the UI starts. Does nothing in a browser.
 * Returns a cleanup function.
 */
export function onFolderOpenedFromOS(onFolder: (folderPath: string) => void): () => void {
    if (!isTauri()) return () => {};

    let disposed = false;
    const takeFolder = () =>
        invoke<string | null>("take_opened_folder")
            .then((folderPath) => {
                if (folderPath && !disposed) onFolder(folderPath);
            })
            .catch((err) => console.error("Could not read the opened folder:", err));

    const unlisten = listen("open-folder", () => void takeFolder());
    void unlisten.then(() => takeFolder());

    return () => {
        disposed = true;
        void unlisten.then((stop) => stop());
    };
}
