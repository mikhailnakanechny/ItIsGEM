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
| `detector.js` | Loads OpenCV.js (timeout), LAB ΔE background mask, distance-transform peaks, color/clear classification |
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

Adaptive **background-delta + distance transform + local maxima** pipeline
(no hardcoded color presets, works with colored trays and warm/cool light):

1. **Downscale**: resize to `max(W,H) ≤ 1024` (`cv.resize`, INTER_AREA);
   output coordinates are normalized fractions `fx/fy = x/W`, `y/H`
2. **Background**: median LAB color sampled on an **outer ring** (5%–20%
   inset from the frame edges — tray/cloth always visible there, so a dense
   pile in the centre cannot skew the background)
3. **Mask**: `ΔE = sqrt(dL² + da² + db²)` from the background in LAB
   (`absdiff` + `magnitude`), Gaussian blur 3×3, Otsu threshold
   (`min 18`), `morphologyEx` open(3×3) + close(3×3);
   `MORPH_TOPHAT` (15×15) on the L channel adds specular glints and is
   OR-ed into the mask (clear stones on light/neutral felt)
4. **Peaks**: `cv.distanceTransform(mask, dist, DIST_L2, 5)`; dilate the
   distance map with an ellipse of `minDist` (stone diameter in px) and keep
   pixels where `dist === dilated` and `dist ≥ minDist × MIN_RADIUS_RATIO`
   (0.38; override via `detect(img, w, h, { ratio })`)
   (`sizeDiv` 220/150/100/65 from the Stone-size slider). Frame border band
   is masked out and `r > min(W,H)/25` is rejected (tray/table edge)
5. **Classify**: chroma `sqrt((a−128)² + (b−128)²) > 22` or HSV `S > 45`
   → `color`, otherwise `clear`. Each mark is `{fx, fy, fr, type}` where
   `fr = r / min(W,H)`
6. **Memory**: every `cv.Mat` / `cv.MatVector` is created inside
   `try { … } finally { … }` and deleted there — verified 5 consecutive runs
   do not grow `cv.HEAPU8`

The `Stone size` slider (XS/S/M/L → divisor 220/150/100/65; smaller divisor
→ larger `minDist`) tunes the splitting for tiny melee vs larger stones.
`_dedupe` is gone — distance-transform peaks are already distinct.

## Tap-to-remove

`canvas._handleTap` first checks `_findMarkAt(fx, fy)` — hit radius
`max(fr × 1.4, 18 CSS px)` (so a finger tap reliably hits dense clusters). If a mark is hit, the tap
removes it (`Counter.removeMark(index)`); otherwise it adds a manual stone.
`Counter.undoStack` stores `{action:'add'|'remove'}` entries so **Undo**
reverses either action in order.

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
- [x] Adaptive background (LAB ΔE) — no HSV presets
- [x] Touching-cluster splitting (distance transform + local maxima)
- [x] Color vs clear classification (chroma/saturation)
- [x] Manual correction after auto-count (tap-to-remove + undo)
- [x] Clear-stone detection (chroma below threshold → `clear`)
- [ ] Stone-size auto-detection (currently a manual XS/S/M/L slider)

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
- **OpenCV.js** — automatic detection (LAB ΔE mask + distance transform + local maxima)
