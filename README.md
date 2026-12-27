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
| PWA | `manifest.json` + Service Worker (`itisgem-v<version>` cache, auto-update) + icons |
| Hosting | GitHub Pages (HTTPS) |
| CI/CD | GitHub Actions (`deploy.yml`) — push to `main` auto-deploys; stamps `v0.0NN` in `index.html` and the SW cache name `itisgem-v0.0NN` |
| Tests | 20 pages in `tests/detect/` — 443 assertions |
| Version | shown in the header as `v0.0NN` (commit count) |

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
2. **Background calibration**: the median LAB color is sampled from a grid of
   points across the image (so the tray/table color is learned automatically, not
   hardcoded)
3. **Foreground mask**: ΔE color distance from the background
   (`sqrt(dL² + da² + db²)` in LAB) → Otsu threshold (min 18) →
   morphological open/close to remove dust and fill glare
4. **Split touching stones** with the Euclidean distance transform: a pixel is a
   stone center when it equals its neighborhood maximum of the distance map
   (dilate + compare) and its radius ≥ `minDist × 0.38`
5. **Classify** each stone by chroma: `color` (◆) when chroma > 22 or
   saturation > 45, otherwise `clear` (◇)
6. All OpenCV matrices are deleted in `finally` (no wasm memory leaks)

### Scale calibration with a ruler (recommended)

Put a physical ruler in the frame next to the stones.

**Automatic:** if the ruler is a green one (the common school ruler), Auto
finds it by itself — its band is excluded and the tick spacing gives
**px per mm** (no taps needed). A small **✕** next to the `📏` badge clears
the calibration (e.g. if the automatic detection was wrong).
**Manual:** press **📏 Ruler**, tap two ruler ticks (e.g. 0 and 50), enter
the distance in mm — works for any ruler colour.

Either way the app:

- excludes the ruler band from detection (its digits/ticks are not stones)
- auto-sizes the detector from the found stones (median radius) and shows
  the average stone diameter in mm in the toast
- the **Stone size** slider (XS/S/M/L → divisor 220/150/100/65) remains as a
  **fallback** when no ruler calibration is done

The frame border (tray edge / table) is masked out. **Dark blobs touching the
frame** (wood table, dark backing, the ruler's black digits) are recognised as
furniture and dropped when they are *dense with peaks* (peaks per px > 1/1000) —
so the sample photo's wood strips (≈430 false peaks) are gone while real stones
lying in a shadow (real-test-2) stay. A glossy wood strip can still leave a few
marks (4 on the sample).

On the sample photo (1280×960): **~178 stones** (was 610 with the wood-table
false peaks), real-test-2: 94, third: 103, ruler photo: 145.

**Optional detector modes** (`Detector.detect(..., opts)`; all off by default,
the default path is unchanged):
- `opts.localBg` — shadow-invariant background: lightness vs a local blurred
  background, chroma vs the global median. Gives 163/96/93/85 on the 4 photos
  and matches the default exactly on a synthetic image (12 stones: 30 marks).
- `opts.fillHoles` — fills only small interior holes (glint "donuts"), keeps
  big gaps inside rings of touching stones (169 on the sample).
- `opts.areaFilter` — area filter (< 5 px components) instead of a 3×3 open,
  keeps tiny stones in shadows (185 on the sample).
- `opts.minSpacing` — greedy NMS (e.g. 0.3/0.6/1.35 → 148/126/115 on the sample).

`tests/detect/clear-synth.html` validates `color` vs `clear` on synthetic clear
and red stones (there are no real clear stones in the fixture photos), also
under each opt-in mode.

**Stones on a dark backing:** a dark block inside a bright frame merges the
stones into itself in the normal pass (0 found). There is no automatic retry —
it was measured to produce ~3500 false marks on an empty textured scene — so the
local background is a **manual** option: the **🌓 Тени** button turns on
`opts.localBg` (measured: 8 stones on a dark block → 12 marks; the 4-photo
baseline 178/94/103/145 becomes 163/96/93/85). Black velvet covering the frame
works in the normal pass (20 stones).

### Tap-to-remove false positives

Tapping an existing circle removes that stone (not just "undo the last one");
**↩ Undo** restores the removed stone, and in the order actions happened.
Tapping empty space adds a new manual stone.

### View helpers (canvas)

- **Pinch-to-zoom** (2 fingers) and **wheel zoom** — with pan; 1×–4×; the
  tap coordinates follow the zoom, so removing/adding stones stays exact
- **🏷 Номера** button — hides/shows the number labels; while zoomed in
  numbers appear only on circles big enough (≥ 9 px) and never cover
  neighbouring stones
- **❓ Проверка** button — flags outlier marks (fr > 2.5× median or low
  confidence) with a dashed yellow ring so you can verify them
- Circles are drawn at the true stone size (`fr × min(canvasW, canvasH)`)
  with a thin 1.5–2 px stroke; the number sits on a small dark pill
- Double-tap empty space zooms in (2×); double-tap when zoomed resets

### Auto-detection options

- **✂️ Область** — pick a rectangular region to count: detection runs on the
  whole photo (background stays correct) and keeps only marks inside the box
- **🔍 Тайлы** — 2×2 overlapping tiles at native resolution for dense piles
  (500+ stones); merged with a global NMS. Opt-in; the default path is
  unchanged (178 on the sample, 503 via tiles)
- Ruler is found automatically when it's a green ruler (see above)

### Camera

- Continuous autofocus (plus a points-of-interest fallback) is requested on
  start and before capture, wrapped in try/catch — unsupported browsers
  simply skip it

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
│   ├── ruler.js          # Ruler scale calibration (px/mm)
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

- **Clear stones** are detected by background contrast (ΔE) and classified by chroma; on very bright/white felt their contrast can be weak — verify and add missed ones with a tap
- Dense piles may merge — detection is an estimate (±)
- OpenCV.js (~10 MB) loads from a CDN on first "Auto"; cached by the service worker afterwards (offline OK, 60 s timeout with a retry)

---

## License

MIT
