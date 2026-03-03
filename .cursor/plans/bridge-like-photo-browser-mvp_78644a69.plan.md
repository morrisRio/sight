---
name: bridge-like-photo-browser-mvp
overview: MVP local photo browser inspired by Adobe Bridge with folder browsing, mixed folder/image strip, large preview, in-file ratings (JPEG/PNG) and XMP sidecars for RW2, filtering, and copy-to-folder workflows using a React web UI and a Node backend.
todos:
    - id: setup-backend
      content: Initialize Node/Express backend project with basic structure under server/.
      status: completed
    - id: implement-fs-scanner
      content: Implement filesystem scanner to list subfolders and image files in a given folder.
      status: completed
    - id: implement-ratings-store
      content: Implement ratingsStore that uses per-folder JSON sidecar files for ratings 1–5.
      status: completed
    - id: implement-thumbnailer
      content: Implement thumbnailer using sharp for JPEG/PNG and external tools for RW2 previews, with caching.
      status: completed
    - id: implement-api-routes
      content: Create Express routes for folders, images, ratings, and copy operations, wired to services.
      status: completed
    - id: setup-frontend
      content: Initialize React frontend under client/ with basic layout and API client.
      status: completed
    - id: build-ui-components
      content: Create FolderSelector, ThumbnailStrip, ImageViewer, RatingFilterBar, and SelectionBar components.
      status: completed
    - id: wire-keyboard-shortcuts
      content: Implement keyboard shortcuts for left/right navigation and Cmd+1–5 ratings.
      status: completed
    - id: add-preloading-logic
      content: Add image preloading for thumbnails and neighbor previews for smooth navigation.
      status: completed
    - id: connect-copy-workflow
      content: Implement selection + copy-to-folder workflow wired to the backend copy API.
      status: completed
    - id: basic-styling
      content: Apply clean, dark-theme styling resembling Adobe Bridge hierarchy (top controls, main preview, bottom strip).
      status: completed
isProject: false
---

# Bridge-like Photo Browser MVP Plan

## Goal

Build a **local-only MVP** that mimics the **core browsing and rating workflow of Adobe Bridge**:

- Browse to a folder on disk.
- See all image files (JPEG, PNG, RW2) as thumbnails in a horizontal bottom strip.
- Click/keyboard-navigate to show a large preview.
- Rate images 1–5 via keyboard (Cmd + 1–5).
- Filter by rating and copy selected files to another folder.

## High-level Architecture

- **Frontend**: React (with Vite or similar) single-page app running in the browser.
- **Backend**: Node + Express (or Fastify) HTTP API with direct filesystem access and optional shell calls.
- **Data flow**:
    - Frontend sends a chosen folder path to backend.
    - Backend scans for images (`.jpg`, `.jpeg`, `.png`, `.rw2`), builds metadata list, and returns it with any stored ratings.
    - Thumbnails and previews are served by backend as image URLs (generated on the fly or cached).
    - Ratings and copy actions are sent to backend via JSON API; backend persists ratings and copies files.
- **Persistence**:
    - Ratings written directly into **image metadata** via ExifTool:
        - JPEG/PNG: **in-file** XMP/EXIF rating tags (e.g., `XMP:Rating` / `MWG:Rating`).
        - RW2: **XMP sidecar files** (`file.RW2.xmp`) holding the rating, following common RAW workflows.
    - This keeps ratings portable to other tools (Bridge/Lightroom, etc.) while avoiding direct modification of RAW file bodies.

```mermaid
flowchart LR
  ui[ReactUI] -->|HTTP JSON| api[NodeAPI]
  api -->|fs + shell| fsNode[LocalFilesystem]
  api -->|serve thumbs/full| imgStream[ImageResponses]
  ui -->|GET thumbs/full| imgStream
```

## Backend Design (Node + Express)

- **Project structure (backend)**
    - `server/`
        - `index.ts` or `index.js` – Express app bootstrap.
        - `routes/files.ts` – folder browsing & image listing APIs.
        - `routes/images.ts` – thumbnail & full image streaming APIs.
        - `routes/ratings.ts` – rating CRUD APIs.
        - `routes/copy.ts` – copy/move APIs.
        - `services/fsScanner.ts` – scan folders, filter by extensions, read basic metadata.
        - `services/ratingsStore.ts` – resolve and merge rating information from EXIF/XMP (JPEG/PNG) and RW2 XMP sidecars.
        - `services/thumbnailer.ts` – create thumbnails from JPEG/PNG/RW2.
        - `services/metadataWriter.ts` – call ExifTool to write ratings into JPEG/PNG metadata or RW2 XMP sidecars.
- **Key APIs**
    - **Folder & images**
        - `GET /api/folders?path=/absolute/path` → returns:
            - List of immediate subfolders.
            - List of image files with: `id`, `fileName`, `absolutePath`, `extension`, maybe size/date.
            - Ratings loaded from sidecar JSON if present.
    - **Thumbnails & previews**
        - `GET /api/image/thumbnail?path=...` – returns small JPEG/PNG, generates on first request (possibly saves into a cache folder under `.bridge-mvp-cache`).
        - `GET /api/image/full?path=...` – streams the full-size or a large resized JPEG for display.
    - **Ratings**
        - `POST /api/rating` with `{ path, rating }` (rating 1–5, 0 for “unrated”) → invokes `metadataWriter`:
            - JPEG/PNG: writes rating directly into file metadata via ExifTool.
            - RW2: writes/updates an `.xmp` sidecar with the rating.
        - Optional: `GET /api/ratings?folder=...` to fetch all inferred ratings for a folder, combining EXIF/XMP and sidecars via `ratingsStore`.
    - **Copy/move**
        - `POST /api/copy` with `{ files: [absolutePaths], destinationFolder, operation: 'copy' | 'move' }` → performs filesystem operations, returns success/failure list.
- **Image decoding & RW2 support**
    - **JPEG/PNG**:
        - Use `sharp` (or similar) for:
            - Generating thumbnails (e.g., 256px long edge, JPEG/WebP output).
            - Generating resized previews to avoid sending huge originals.
    - **RW2 (Panasonic RAW)**:
        - MVP strategy:
            - Prefer `dcraw`, `exiftool`, or `darktable-cli` if installed, called via Node `child_process` to extract an **embedded JPEG preview** or generate a resized JPEG.
            - Cache extracted previews in a temp/cache folder and serve them as regular thumbnails/previews.
            - If tools are unavailable, fall back to a simple placeholder thumbnail indicating RW2 is unsupported (clearly messaged in UI).
    - **Caching**:
        - Thumbnails stored in `.bridge-mvp-cache` mirrored by folder structure.
        - On subsequent requests, serve existing thumbnails if they exist and source mtime hasn’t changed.
- **Ratings sidecar format**
    - One JSON file per folder, e.g. `.bridge-mvp-ratings.json`:

```json
{
    "images": {
        "file1.jpg": 3,
        "file2.RW2": 5
    }
}
```

```
- Lookups by file **base name** (and possibly by relative path if we later support subfolders in a single view).
```

## Frontend Design (React)

- **Project structure (frontend)**
    - `client/`
        - `src/App.tsx` – root layout, routing if needed.
        - `src/components/PathViewer.tsx` – editable path viewer/editor for the current folder.
        - `src/components/BrowserStrip.tsx` – horizontal scrollable strip with mixed folder and image items plus rating badges for images.
        - `src/components/ImageViewer.tsx` – large preview area.
        - `src/components/RatingFilterBar.tsx` – controls for filtering by rating.
        - `src/components/SelectionBar.tsx` – shows selected count and copy/move actions.
        - `src/hooks/useKeyboardShortcuts.ts` – encapsulate left/right navigation + rating shortcuts.
        - `src/api/client.ts` – small wrapper around fetch/axios for backend calls.
- **Core UI layout**
    - Top: `PathViewer` (editable text input showing the current absolute path, with optional Up and Reload controls).
    - Middle: `ImageViewer` taking most of the viewport, showing a large preview of the selected item (image preview for images, simple folder info/placeholder for folders).
    - Bottom: `BrowserStrip` with both folders and images horizontally, showing:
        - Folder items rendered with a folder icon (and optional folder thumbnail later); clicking navigates into that folder and updates the path and contents.
        - Image items rendered with thumbnails.
        - Small overlay for current rating (1–5) on image items only.
        - Selection highlight for the currently focused item.
    - Optional side/top bar: `RatingFilterBar` and copy/move controls.
- **State model (frontend)**
    - `currentFolderPath: string`.
    - `images: ImageItem[]` where `ImageItem` has `{ id, path, fileName, extension, rating, thumbnailUrl }`.
    - `selectedIndex: number` (for current focused image).
    - `filterRating: number | null` (show images with rating ≥ this or exactly equal, depending on UX decision).
    - `selectedForCopy: Set<string>` for multi-select operations.
- **Keyboard interactions**
    - Global `keydown` listener via `useKeyboardShortcuts`:
        - Left arrow: move selection to previous image (respecting filter order).
        - Right arrow: move to next image.
        - Cmd + `1`–`5`: set rating for current image and send update to backend.
        - (Optional) `0` or Cmd + `0`: clear rating.
    - Ensure accessibility and avoid interfering with text inputs (ignore when typing in folder path field).
- **Preloading & performance**
    - When images are loaded:
        - Request **thumbnails** for all images immediately (possibly batched or lazy loaded as they scroll into view).
    - For the main preview:
        - On `selectedIndex` change, load full-size preview for current image.
        - **Preload neighbors**: also pre-request previews for next/previous one or two images to keep left/right navigation smooth.
    - Avoid heavy state updates:
        - Use memoized lists (`React.memo`, `useMemo`) and virtualization if folders can contain many images (future optimization).

## Rating, Filtering, and Copy/Move UX

- **Ratings**
    - Display rating as small overlay stars or numeric badge on thumbnails and in a corner of large preview.
    - Keyboard is primary, but allow mouse-based rating (e.g., click stars) as a secondary control.
    - On rating change:
        - Update local state immediately.
        - Fire async POST to backend; optimistic UI, with basic error fallback.
- **Filtering**
    - `RatingFilterBar` with simple controls:
        - Mode A: “Show images rated **at least** X” (buttons 1–5 plus “All”).
        - Or Mode B: “Show **exact rating** X” (toggle buttons).
    - MVP default: **at least X** (e.g., filter 3 shows 3–5).
    - Filtering recalculates the list used by `BrowserStrip` and keyboard navigation.
- **Copy / move operations**
    - Selection model:
        - Click thumbnails to toggle selection.
        - Button to “Select all filtered images”.
    - Controls:
        - Destination folder text input, plus a “Browse” UI implemented as either:
            - A simple plain text path in MVP (user manually pastes a destination path).
            - Or a future folder-picking dialog from backend.
        - Buttons:
            - “Copy selected to destination”.
            - (Optional for MVP) “Move selected to destination”.
    - Backend performs filesystem operations and returns per-file success/failure; show a small result summary/toast.

## MVP Scope vs Future Enhancements

- **Included in MVP**
    - Folder path input and loading of immediate subfolders + images.
    - Image listing for JPEG, PNG, RW2.
    - Mixed folder/image browser strip and large preview.
    - Keyboard navigation (left/right) and rating via Cmd + `1`–`5`.
    - Ratings persisted in JPEG/PNG file metadata and RW2 XMP sidecars, read back on folder scan.
    - Filtering by rating threshold.
    - Basic copy-to-folder for selected images using a destination path input.
- **Deferred / optional extras**
    - More robust RW2 handling and better fallback messaging.
    - True OS-native folder chooser dialogs.
    - Writing ratings into image EXIF/XMP metadata itself.
    - Grid view, multiple folder tabs, or collections.
    - Advanced performance optimizations (virtualization for thousands of files, worker threads for thumbnailing).

## Implementation Todos

- **setup-backend**: Initialize Node/Express backend project (`server`), configure TypeScript if desired, and add basic health-check route.
- **implement-fs-scanner**: Implement `fsScanner` to list subfolders and image files for a given path, filtering by extensions.
- **implement-ratings-store**: Implement `ratingsStore` for reading ratings from JPEG/PNG EXIF/XMP metadata and RW2 XMP sidecars, and exposing them to the API.
- **implement-metadata-writer**: Implement `metadataWriter` that wraps ExifTool to write ratings into JPEG/PNG metadata and RW2 XMP sidecars.
- **implement-thumbnailer**: Integrate `sharp` for JPEG/PNG thumbnails and experiment with RW2 support via shell tools + caching.
- **implement-api-routes**: Add `folders`, `images`, `ratings`, and `copy` routes, wiring them to services.
- **setup-frontend**: Initialize React app (`client`) with Vite (or CRA), set up base layout and API client.
- **build-ui-components**: Implement `PathViewer`, `BrowserStrip`, `ImageViewer`, `RatingFilterBar`, and `SelectionBar` components.
- **wire-keyboard-shortcuts**: Implement `useKeyboardShortcuts` hook for left/right navigation and Cmd+1–5 rating.
- **add-preloading-logic**: Implement preloading of thumbnails for all images and previews for neighbor images.
- **connect-copy-workflow**: Implement selection model in frontend and connect it to `POST /api/copy`.
- **basic-styling**: Apply simple, clean styling for a Bridge-like dark theme and ergonomic layout.
