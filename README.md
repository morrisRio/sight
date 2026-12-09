# Sight

A local photo browser inspired by Adobe Bridge. The desktop app is a Tauri shell around a React + Vite UI and an Express API.

## Features

- Browse local folders, with subfolders and images in a resizable bottom strip
- Large preview with preloading, plus a lightbox for zoom, pan, and pinch
- JPEG and RAW files with the same name are stacked; switch the active variant in the viewer or lightbox
- Supported images: JPEG, PNG, WebP, HEIC, HEIF, TIFF, GIF, AVIF
- Supported RAW: RW2, CR2, CR3, NEF, ARW, ORF, RAF, DNG, SRW, PEF
- Rate images 1–5. Ratings are written into EXIF/XMP, or into an `.xmp` sidecar for RAW files
- Filter the strip by a minimum rating
- Flatten a folder to show the images of all its subfolders in one strip, up to 10,000 images. Hidden folders and libraries such as `.photoslibrary` or `.lrdata` are skipped. Flatten does nothing at `/`
- Select images and copy, cut, or paste through the macOS clipboard, or copy/move them to another folder
- Drop a folder on Sight's Dock or Finder icon to open it, whether Sight is running or not. Finder stays the app that opens folders on double-click
- Open images in your editing app. Choose the app in Settings (⌘,); without one, each file opens in its default app
- Shows iCloud Drive and Google Drive on macOS, and downloads iCloud placeholders when a file is opened

## Prerequisites

- macOS. Cloud folders, the system clipboard, and the desktop shell are macOS-specific.
- Node.js 18+
- [Bun](https://bun.sh)
- For the desktop app: Rust and the [Tauri prerequisites](https://tauri.app/start/prerequisites/)
- Optional: `dcraw` (`brew install dcraw`) for developed RAW previews. Without it, RAW files use the embedded camera preview. ExifTool ships with the server via `exiftool-vendored`.

## Getting Started

Install dependencies once:

```bash
cd server && npm install
cd ../client && npm install
```

From the repo root, start the API and the UI together:

```bash
bun run dev
```

The API runs on http://localhost:4000. The UI runs on http://localhost:3000 and proxies `/api` to the API.

To run them separately: `bun run dev:be` and `bun run dev:fe`.

### Desktop app

From `client`:

```bash
bunx tauri dev
```

The shell starts the API with a Bun sidecar. Place that binary at `client/src-tauri/binaries/bun-<target>` (on this Mac, `bun-aarch64-apple-darwin`) before launching. The sidecar is shut down when the app exits.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| Left / Right | Select the previous or next item |
| Cmd + Left / Cmd + Right | Jump to the first or last item |
| Enter | Open the selected folder |
| Up or Space | Open the lightbox for the selected image |
| Down, Space, or Escape | Close the lightbox. Up toggles JPEG/RAW while it is open |
| Cmd + 1–5 | Set the rating. Cmd + 0 clears it |
| Option + Cmd + 1–5 | Show only images rated at least that many stars. Option + Cmd + 0 shows all |
| Shift + Cmd + 1, 2, 0 | The same filter. macOS keeps Shift + Cmd + 3–5 for screenshots |
| Cmd + E | Open the selected images, or the current one, in the editing app |
| Cmd + , | Open or close Settings |
| Cmd + A | Select every filtered image |
| Cmd + C / X / V | Copy, cut, or paste the selection |
| Cmd + Click | Toggle an image in the selection |
| Shift + Click | Select a range of images |
| + / − | Zoom in or out in the lightbox |

## Architecture

- **client/** — React UI: folder strip, preview, lightbox, and selection
- **server/** — Express API for folder scans, thumbnails, ratings, and file transfers
- **client/src-tauri/** — Sight desktop shell. It spawns the API and stops it on quit
