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
| Automatic detection of colored stones (OpenCV.js) | ✅ |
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
| Computer vision | **OpenCV.js 4.8** (wasm): HSV masks + `HoughCircles` |
| Storage | LocalStorage (measurement history, up to 100 entries) |
| PWA | `manifest.json` + Service Worker + icons |
| Hosting | GitHub Pages (HTTPS) |
| CI/CD | GitHub Actions (`deploy.yml`) — push to `main` auto-deploys |
| Tests | 8 pages in `tests/detect/` — 79 assertions |

---

## How it works

### User flow

```
📷 Capture → 🤖 Auto → 🖼 Contours → 💾 Save
                  ↓
        manual fix (tap a missed stone)
```

### Detection (OpenCV.js)

1. **HSV mask** per color: red `H 0-10 / 170-180`, blue `90-115`, green `40-85`, purple `120-155`, with a brightness floor `V ≥ 100` to reject dark surfaces (wood/table)
2. **HoughCircles** on the binary mask finds the stones
3. Circle radii scale with the photo size (`min(W,H)/320 … /80`)
4. **Dedupe** removes overlapping detections (distance uses `fx`×W and `fy`×H)

On the sample photo (1280×960): **~610 stones** (red + blue clusters).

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

- **Clear stones** — counted manually only (hard to separate from the background by color)
- Dense piles may merge — detection is an estimate (±)
- OpenCV.js (~10 MB) loads from a CDN on first "Auto"; cached afterwards (60 s timeout with a retry)

---

## License

MIT
