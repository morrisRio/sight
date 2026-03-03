# Bridge MVP – Local Photo Browser

A lightweight photo browser inspired by Adobe Bridge, built with React + Vite (frontend) and Node + Express (backend).

## Features

- Browse local folders, view subfolders and images in a bottom strip
- Large image preview with preloading for smooth navigation
- Supports JPEG, PNG, and Panasonic RW2 raw files
- Rate images 1–5 with Cmd+1 through Cmd+5 (stored in image EXIF/XMP metadata or RW2 XMP sidecars)
- Filter by rating threshold
- Select images and copy/move to another folder
- Keyboard navigation (left/right arrows, Enter to open folders)

## Prerequisites

- Node.js 18+
- For RAW support: `exiftool` (bundled via exiftool-vendored) and optionally `dcraw` for true RAW development in the viewer (`brew install dcraw` on macOS). Without dcraw, RAW files use the embedded camera preview.

## Getting Started

### 1. Start the backend

```bash
cd server
npm install
npm run dev
```

The API runs on http://localhost:4000.

### 2. Start the frontend

```bash
cd client
npm install
npm run dev
```

The UI runs on http://localhost:3000 and proxies API requests to the backend.

## Keyboard Shortcuts

| Shortcut       | Action                          |
|----------------|---------------------------------|
| Left / Right   | Navigate between items          |
| Enter          | Open folder                     |
| Cmd + 1–5      | Rate current image (1–5 stars)  |
| Cmd + 0        | Clear rating                    |
| Cmd + Click    | Toggle image for copy selection |

## Architecture

- **server/** – Express API with filesystem scanning, sharp thumbnailing, ExifTool-based metadata read/write
- **client/** – React SPA with Vite, dark theme, horizontal browser strip
