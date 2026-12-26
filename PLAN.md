# 💎 ItIsGEM — Project Plan

> This file mirrors the original planning notes. The full, current
> architecture and roadmap live in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
> User-facing docs: [README.md](README.md).
>
> 📖 **Russian version:** [docs/ARCHITECTURE.ru.md](docs/ARCHITECTURE.ru.md) · [docs/README.ru.md](docs/README.ru.md)

## Concept

A **PWA** to count gemstones from a phone photo.
Two stone types: **clear** (◇) and **color** (◆).

---

## Modes

| Mode | Status | Description |
|---|---|---|
| 📱 **Manual** | ✅ | Tap a stone on the photo — a numbered mark appears |
| 🤖 **Auto** | ✅ | OpenCV.js finds colored stones automatically |

---

## Implemented

- [x] Camera via `getUserMedia` (facingMode: environment)
- [x] Photo capture (frame → JPEG, `.decode()` before handing to canvas)
- [x] Canvas marking over the photo (tap → numbered circle)
- [x] Two stone types: clear / color (toggle)
- [x] Glow + number on every mark, haptic feedback
- [x] Undo, Reset, "New photo"
- [x] Save measurement to history (LocalStorage) + history modal
- [x] Clear history
- [x] Toast notifications
- [x] PWA: manifest + service worker + icons
- [x] Auto detection with OpenCV.js (HoughCircles + HSV masks)
- [x] Export: full-size image with stone contours (download / share)

---

## Next steps

See the **Roadmap** section of [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
(manual-mode improvements, clear-stone detection, cloud sync, export to
Excel/CSV).

---

## Run

```bash
pnpm install
pnpm run dev     # → http://localhost:3000
```

On a phone in the same network: `http://<computer-ip>:3000`

For PWA: open in Chrome on the phone → "Add to Home screen"

---

## Technologies

- **Vanilla JS** — no framework
- **PWA** — manifest.json + Service Worker
- **MediaDevices API** — camera access
- **Canvas 2D** — stone marking
- **LocalStorage** — measurement history
- **OpenCV.js** — automatic detection
