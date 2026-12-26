# ItIsGEM — Architecture

📖 **Russian version:** [ARCHITECTURE.ru.md](ARCHITECTURE.ru.md) · [README.ru.md](README.ru.md)

## Concept

A **PWA** to count gemstones from a phone photo.
Two stone types: **clear** (◇) and **color** (◆).

---

## Modes

| Mode | Status | Description |
|---|---|---|
| 📱 **Manual** | ✅ | Tap a stone on the photo — a numbered mark appears |
| 🤖 **Auto** | ✅ | OpenCV.js finds colored stones automatically |

Manual taps stay in place to add stones the detector missed.

---

## Architecture

```
ItIsGEM/
├── index.html          # App shell (camera + canvas + modals)
├── css/style.css       # Mobile-first dark theme
├── js/
│   ├── storage.js      # LocalStorage: measurement history
│   ├── toast.js        # Toast notifications
│   ├── counter.js      # Two counters + undo + mode
│   ├── detector.js     # OpenCV.js auto-detection
│   ├── camera.js       # getUserMedia, photo capture
│   ├── canvas.js       # Canvas marking + export image
│   └── app.js          # Entry point, dialogs, history
├── manifest.json       # PWA manifest
├── sw.js               # Service Worker (offline)
└── assets/icons/       # PWA icons 192/512
```

### Module responsibilities

| Module | Responsibility |
|---|---|
| `counter.js` | Marks array (`{fx, fy, type, r}`), counts, undo/reset, emits `counter:changed` |
| `canvas.js` | Renders photo + marks on the overlay canvas, converts taps ↔ photo fractions, `exportImage()` |
| `camera.js` | `getUserMedia`, capture frame → data URL, camera retry, readiness flag |
| `detector.js` | Loads OpenCV.js (with timeout), HSV masks + `HoughCircles`, dedupe |
| `storage.js` | History in `localStorage` (max 100) |
| `toast.js` | Shared toast notifications |
| `app.js` | Wires buttons/modals, history rendering, export modal, auto-detect orchestration |

---

## Event flow

```
tap on canvas ──▶ Counter.addMark(fx, fy, r)
                     └─▶ _updateUI() ─▶ dispatch 'counter:changed'
                                           ├─▶ Canvas.redraw()
                                           └─▶ buttons: export / save

undo / reset ──▶ Counter ──▶ 'counter:changed' ──▶ Canvas.redraw() etc.
```

Marks keep **photo fractions (0..1)** so they survive resize and rotation
(`_resize` recomputes `scale`/`offset`; `_drawMark` converts fractions back
to canvas pixels).

---

## Detection pipeline (detector.js)

1. Photo → temp canvas → `ImageData` → `cv.matFromImageData`
2. RGB → HSV (`cv.COLOR_RGBA2RGB`, `cv.COLOR_RGB2HSV`)
3. For each color range (red, blue, green, purple) build a binary mask via
   `inRange` with a bright-value floor (`V` thresholds differ per color:
   red 100, blue 100, green 60, purple 60)
4. `cv.HoughCircles` on the mask → circles `[x, y, r]`
5. Radius scaling from image size: `minR = S/320`, `maxR = S/80`,
   `minDist = S/160` where `S = min(W,H)`
6. `_dedupe(marks, minDist, W, H)`

Memory: every `cv.Mat` (including the Scalar bound Mats for `inRange`) is
`.delete()`d — otherwise the wasm heap grows.

---

## Export image (canvas.js → exportImage)

- Output canvas at native photo resolution
- Draw the photo, then a circle contour per mark
  (pink `#ff6e9f` = color, blue `#4fc3f7` = clear; thin 1–3 px line)
- Dark halo only when marks are few (dense clusters would turn into a blob)
- Summary badge `◇ n ◆ n Σ n` in the top-left corner, with the diamonds
  drawn as polygons (font-independent)

`app.js` shows the result in a modal with **⬇ Download** (blob → `<a download>`)
and **📤 Share** (Web Share API with a file, falls back to download).

---

## Roadmap

### v1.1 — Manual-mode improvements

- [ ] Pinch-to-zoom / pan on the photo
- [ ] Delete a specific mark (long-press)
- [ ] Highlight the nearest mark on hover
- [ ] Share / copy the result

### v2 — Auto detection

- [x] OpenCV.js integration
- [x] Circle detection (HoughCircles)
- [x] Size filter (radius range scaling)
- [x] Color vs clear classification (HSV ranges)
- [x] Manual correction after auto-count
- [ ] Clear-stone detection (by highlights/contrast)

### v3 — Sync

- [ ] Export to Excel / CSV
- [ ] Photo + marks in one file
- [ ] Cloud sync (optional)

---

## Run

```bash
pnpm install
pnpm run dev     # → http://localhost:3000
```

On a phone in the same network: `http://<computer-ip>:3000`

For PWA: open in Chrome on the phone → "Add to Home screen"

> Camera needs HTTPS on mobile — GitHub Pages provides it.

---

## Technologies

- **Vanilla JS** — no framework, fast and lightweight
- **PWA** — manifest.json + Service Worker
- **MediaDevices API** — camera access
- **Canvas 2D** — stone marking + export
- **LocalStorage** — measurement history
- **OpenCV.js** — automatic detection (HoughCircles + HSV masks)
