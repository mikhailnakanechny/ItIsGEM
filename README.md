# 💎 ItIsGEM

**Count gemstones from a phone photo.** Point the camera, take a shot, and tap the stones to count them — color (◆) and clear (◇).

[![PWA](https://img.shields.io/badge/PWA-ready-7c5cff?logo=googlechrome)](https://mikhailnakanechny.github.io/ItIsGEM/)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-live-222)](https://mikhailnakanechny.github.io/ItIsGEM/)

📖 **Russian version:** [docs/README.ru.md](docs/README.ru.md) · [docs/ARCHITECTURE.ru.md](docs/ARCHITECTURE.ru.md)

---

## How to use

1. Open **https://mikhailnakanechny.github.io/ItIsGEM/** on your phone
2. Allow camera access
3. Tap **📷 Capture** to take a photo
4. Tap **🤖 Auto** to detect colored stones automatically
5. Add any missed stones manually — pick ◇ **Clear** or ◆ **Color**, then tap the stone
6. Use **↩ Undo** / **🗑 Reset** as needed
7. Tap **🖼 Contours** to get a full-size image with every counted stone outlined
8. Tap **💾 Save** (or **📊 Count**) to store the measurement in history

> In Chrome: menu `⋮` → "Add to Home screen" → works as a standalone app.

---

## Features

| Feature | Status |
|---|---|
| Camera capture (`getUserMedia`) | ✅ |
| Automatic detection of colored + clear stones (OpenCV.js) | ✅ |
| Manual marking (tap a stone) | ✅ |
| Clear / Color stone modes | ✅ |
| Undo / Reset | ✅ |
| Count summary (◇ clear, ◆ color, Σ total) | ✅ |
| History of measurements (localStorage) | ✅ |
| Export image with contours + download / share | ✅ |
| PWA (offline, installable, icons) | ✅ |
| Auto-deploy to GitHub Pages | ✅ |

---

## Technologies

| Layer | What |
|---|---|
| Frontend | Vanilla JS — no framework, 7 modules |
| Camera | `getUserMedia` (facingMode: environment), `<video>` |
| Marking | Canvas 2D — taps, circles, export |
| Computer vision | **OpenCV.js 4.8** (wasm): LAB ΔE background mask + distance transform + local maxima |
| Storage | LocalStorage (measurement history, up to 100 entries) |
| PWA | `manifest.json` + Service Worker + icons |
| Hosting | GitHub Pages (HTTPS) |
| CI/CD | GitHub Actions (`deploy.yml`) — push to `main` auto-deploys |
| Tests | 7 pages in `tests/detect/` — 100 assertions |

---

## How it works

### User flow

```
📷 Capture → 🤖 Auto → 🖼 Contours → 💾 Save
                  ↓
        manual fix (tap a missed stone)
```

### Detection (OpenCV.js) — adaptive, no color presets

The detector uses a **background-delta + distance-transform + local-maxima**
pipeline that works under warm or cool lighting and on any tray color:

1. **Downscale** the photo so `max(W,H) ≤ 1024` (fast wasm processing)
2. **Background calibration**: the median LAB color is sampled from an outer
   ring (5%–20% inset from the frame edges) where the tray/cloth is always
   visible, so a dense pile in the middle can't skew the background
3. **Foreground mask**: ΔE color distance from the background
   (`sqrt(dL² + da² + db²)` in LAB) → Otsu threshold (min 18) →
   morphological open/close to remove dust and fill glare; a MORPH_TOPHAT
   pass on L adds bright facet glints (helps clear stones on neutral felt)
4. **Split touching stones** with the Euclidean distance transform: a pixel is a
   stone center when it equals its neighborhood maximum of the distance map
   (dilate + compare) and its radius ≥ `minDist × 0.38`
5. **Classify** each stone by chroma: `color` (◆) when chroma > 22 or
   saturation > 45, otherwise `clear` (◇)
6. All OpenCV matrices are deleted in `finally` (no wasm memory leaks)

The **Stone size** slider next to the Auto button tunes the splitting for
tiny melee (XS, divisor 220 → smallest minDist) vs larger stones (L,
divisor 65 → largest minDist).
The frame border (tray edge / table) is masked out, and oversized blobs are
ignored, so edges don't produce false circles.

On the sample photo (1280×960): **~610 stones** (color + clear).

### Tap-to-remove false positives

Tapping an existing circle removes that stone (not just "undo the last one");
**↩ Undo** restores the removed stone, and in the order actions happened.
Tapping empty space adds a new manual stone.

### Export

`Canvas.exportImage()` renders a full-resolution image (native 1280×960):

- Original photo + **circle contour** around every counted stone
- Blue = clear, pink = color
- Summary badge `◇ n ◆ n Σ n` (diamonds drawn with primitives — no font dependency)
- **⬇ Download** / **📤 Share** (Web Share API)

### Data

- Marks are stored as **photo fractions (fx, fy ∈ 0..1)** → survive resize/rotation
- History in `localStorage['itisgem_history']`, capped at 100 entries
- Event bus: `counter:changed` → Canvas.redraw + enables the Contours button

---

## Project structure

```
ItIsGEM/
├── index.html            # App shell (camera + canvas + modals)
├── css/style.css         # Mobile-first dark theme
├── js/
│   ├── storage.js        # Measurement history (localStorage)
│   ├── toast.js          # Toast notifications
│   ├── counter.js        # Counters + undo + mode (event bus)
│   ├── detector.js       # OpenCV.js auto-detection
│   ├── camera.js         # Camera access + photo capture
│   ├── canvas.js         # Canvas marking, redraw, export image
│   └── app.js            # Entry point, buttons, modals, history
├── manifest.json         # PWA manifest
├── sw.js                 # Service Worker (offline cache)
├── assets/icons/         # PWA icons (192/512) + source SVG
├── tests/
│   ├── index.html        # Test page (uses a sample photo, no camera)
│   ├── detect/           # Detector/test-suite pages
│   └── telegram-...jpg   # Sample photo of gems
├── docs/
│   └── ARCHITECTURE.md   # Architecture & roadmap (PLAN.md)
└── README.md
```

---

## Development

```bash
pnpm install
pnpm run dev     # → http://localhost:3000
```

Open from a phone on the same network: `http://<computer-ip>:3000`

> Camera requires HTTPS on mobile — use GitHub Pages or a local HTTPS server.
> The test page `tests/` needs no camera.

---

## Limitations

- **Clear stones** are detected via background contrast (ΔE) and specular glints, then classified by chroma; on very bright/white felt their contrast can be weak — verify and add missed ones with a tap
- Dense piles may merge — detection is an estimate (±)
- OpenCV.js (~10 MB) loads from a CDN on first "Auto"; cached afterwards (60 s timeout with a retry)

---

## License

MIT
