# 💎 ItIsGEM

**Счётчик фианитов по фото с телефона.**  
Наведи камеру, сделай снимок, нажимай на камни — считает цветные (◆) и бесцветные (◇).

[![PWA](https://img.shields.io/badge/PWA-ready-7c5cff?logo=googlechrome)](https://mikhailnakanechny.github.io/ItIsGEM/)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-live-222)](https://mikhailnakanechny.github.io/ItIsGEM/)

## Как пользоваться

1. Открой **https://mikhailnakanechny.github.io/ItIsGEM/** на телефоне
2. Разреши доступ к камере
3. Нажми **📷 Снять**
4. Выбери режим: ◇ **Бесцветный** или ◆ **Цветной**
5. Нажимай на каждый камень на фото
6. Счётчики вверху показывают итог
7. **💾 Сохранить** — замер попадёт в историю

> В Chrome: меню `⋮` → «Добавить на главный экран» → работает как отдельное приложение.

## Технологии

| Слой | Что |
|---|---|
| Фронтенд | Vanilla JS (без фреймворков) |
| Камера | `getUserMedia`, `HTMLImageElement.decode()` |
| Разметка | Canvas 2D |
| Хранение | LocalStorage (история замеров) |
| PWA | Service Worker, manifest.json, оффлайн |
| Хостинг | GitHub Pages (HTTPS) |

## Разработка

```bash
pnpm install
pnpm run dev     # → http://localhost:3000
```

## План

- [x] Камера и захват фото
- [x] Ручная разметка (тапы)
- [x] Два типа камней
- [x] Undo / Reset / Сохранить
- [x] История замеров
- [x] PWA (оффлайн, иконка на экране)
- [ ] Авто-распознавание (OpenCV.js)
- [ ] Экспорт в Excel