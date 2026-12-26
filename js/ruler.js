/* ============================================
   ruler.js — Калибровка масштаба по линейке

   Пользователь кладёт линейку рядом с камнями и отмечает 2 риски
   (например, 0 мм и 50 мм). По расстоянию между ними (в пикселях фото)
   и введённому значению в мм считаем px/мм.

   Отсюда:
   - stonePx = средний диаметр камня в пикселях (если пользователь
     указал мм) → Detector.detect(..., { stonePx })
   - либо просто pxPerMm (для отчёта «⌀ 1.8 мм»)

   Авто-режим: detectAuto() находит зелёную линейку и считает px/мм по шагу
   рисок (1 мм по умолчанию); ручные 2 тапа перекрывают авто.
   Если линейки нет — работает по слайдеру Stone-size (фолбэк).
   ============================================ */

const Ruler = {
  // px на 1 мм (после калибровки); 0 = не откалибровано
  pxPerMm: 0,

  // Две отмеченные точки на линейке (в пикселях исходного фото)
  p1: null, // { x, y }
  p2: null,

  // Значение между рисками в мм (по умолчанию 50)
  mm: 50,

  // Диаметр камня в пикселях исходного фото (если задан через мм)
  stonePx: 0,

  // Авто-определение рисует шаг 1 мм (обычная школьная линейка).
  // Если у линейки шаг другой — задаём тут (мм между соседними рисками).
  stepMm: 1,

  /**
   * Задать 2 точки на линейке.
   * @returns {boolean} true, если калибровка получилась
   */
  setPoints(p1, p2) {
    if (!p1 || !p2) return false;
    const d = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (!(d > 0)) return false;
    this.p1 = { x: p1.x, y: p1.y };
    this.p2 = { x: p2.x, y: p2.y };
    // Ручные точки важнее авто-найденной полосы (если она была)
    this.autoRect = null;
    // Новые точки — новый масштаб: старый авто-размер камня больше не годится
    this.stonePx = 0;
    this._recompute();
    return this.pxPerMm > 0;
  },

  /** Значение между рисками (мм) */
  setMm(mm) {
    const v = Number(mm);
    if (isFinite(v) && v > 0) {
      this.mm = v;
      // Масштаб изменился → авто-размер камня пересчитается
      this.stonePx = 0;
      this._recompute();
    }
  },

  /** Размер камня в мм → px исходного фото */
  setStoneMm(mm) {
    const v = Number(mm);
    if (isFinite(v) && v > 0 && this.pxPerMm > 0) {
      this.stonePx = v * this.pxPerMm;
    }
  },

  _recompute() {
    if (!this.p1 || !this.p2) { this.pxPerMm = 0; return; }
    const d = Math.hypot(this.p2.x - this.p1.x, this.p2.y - this.p1.y);
    this.pxPerMm = d / this.mm;
  },

  /** Откалибровано ли (есть px/мм и/или размер камня) */
  isCalibrated() {
    return this.pxPerMm > 0;
  },

  /** Снять калибровку (оставить фото как есть, без линейки) */
  clearCalibration() {
    this.pxPerMm = 0;
    this.p1 = null;
    this.p2 = null;
    this.stonePx = 0;
    this.autoRect = null;
  },

  /** Сброс */
  reset() {
    this.pxPerMm = 0;
    this.p1 = null;
    this.p2 = null;
    this.stonePx = 0;
    this.autoRect = null;
  },

  /**
   * Прямоугольник линейки в пикселях фото (для исключения из детекции).
   * Строим полосу вокруг отрезка p1-p2: отступ ±25% длины (но не меньше 12px).
   * @returns {{x0:number,y0:number,x1:number,y1:number}|null}
   */
  getRulerRect() {
    // Авто-найденная линейка важнее: пользователь её не отмечал
    if (this.autoRect) return this.autoRect;
    if (!this.p1 || !this.p2) return null;
    const x0 = Math.min(this.p1.x, this.p2.x);
    const x1 = Math.max(this.p1.x, this.p2.x);
    const y0 = Math.min(this.p1.y, this.p2.y);
    const y1 = Math.max(this.p1.y, this.p2.y);
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    // Полоса вокруг отрезка: ±25% длины. Меньший отступ (10%) разрезает
    // маску линейки на тонкие фрагменты и даёт много ложных пиков
    // (проверено: 675 вместо 104) — поэтому 25%.
    const pad = Math.max(12, len * 0.25);
    return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
  },

  // Прямоугольник линейки, найденной автоматически (px исходного фото)
  autoRect: null,

  /**
   * Авто-поиск линейки в кадре.
   * Линейка = длинная однородная по цвету полоса с периодическими рисками.
   * Ткань/фон не проходит: их полосы неоднородны по цвету и не дают
   * стабильной периодичности рисок.
   * @param {Uint8Array} gray — яркость (W*H)
   * @param {Uint8Array} rgb  — RGB-байты (W*H*3)
   * @returns {{pxPerMm:number, rect:object, step:number}|null}
   */
  detectAuto(gray, W, H, rgb) {
    try {
      const npx = W * H;
      if (!rgb || rgb.length < npx * 3) return null;

      // 1) Зелёная линейка: g заметно больше r и b.
      //    Только такой цвет (зелёный/салатовый) считаем линейкой.
      const isGreen = new Uint8Array(npx);
      let greenCount = 0;
      for (let i = 0; i < npx; i++) {
        const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
        if (g > r + 30 && g > b + 20 && g > 80) { isGreen[i] = 1; greenCount++; }
      }
      if (greenCount < npx * 0.02) return null; // линейки нет в кадре

      // 2) Полоса линейки: строки, где >30% пикселей зелёные
      let yTop = -1, yBot = -1;
      for (let y = 0; y < H; y++) {
        let c = 0;
        const row = y * W;
        for (let x = 0; x < W; x++) if (isGreen[row + x]) c++;
        if (c > W * 0.3) { if (yTop < 0) yTop = y; yBot = y; }
      }
      if (yTop < 0) return null;

      // 3) Риски: нижняя часть полосы линейки (там, где насечки).
      //    Профиль = минимум яркости по столбцу в области рисок.
      const bandTop = yTop;
      const bandBot = yBot;
      const bandH = bandBot - bandTop + 1;
      const tickTop = Math.max(0, bandBot - Math.round(bandH * 0.25));
      const tickBot = bandBot;
      const colMin = new Float32Array(W);
      for (let x = 0; x < W; x++) {
        let mn = 255;
        for (let y = tickTop; y <= tickBot; y++) {
          const v = gray[y * W + x];
          if (v < mn) mn = v;
        }
        colMin[x] = mn;
      }
      // порог = 15-й перцентиль
      const sorted = Array.from(colMin).sort((a, b) => a - b);
      const thr = sorted[Math.floor(W * 0.15)];
      const peaks = [];
      let x = 2;
      while (x < W - 2) {
        if (colMin[x] <= thr && colMin[x] <= colMin[x - 1] && colMin[x] <= colMin[x + 1]) {
          let j = x;
          while (j < W - 2 && colMin[j] <= thr) j++;
          peaks.push(Math.round((x + j) / 2));
          x = j;
        } else x++;
      }
      if (peaks.length < 20) return null;
      const diffs = [];
      for (let i = 1; i < peaks.length; i++) diffs.push(peaks[i] - peaks[i - 1]);
      diffs.sort((a, b) => a - b);
      // медиана шага: риски 1 мм, шаг ~4..20 px
      const step = diffs[Math.floor(diffs.length / 2)];
      if (!(step >= 4 && step <= 20)) return null;
      // регулярность: большинство шагов близки к медиане
      let good = 0;
      for (const d of diffs) if (Math.abs(d - step) <= Math.max(1, step * 0.3)) good++;
      if (good / diffs.length < 0.55) return null;

      // 5) Прямоугольник линейки — вся её полоса (верх до низа + запас)
      const pad = Math.max(4, Math.round(bandH * 0.15));
      // px на 1 мм = шаг рисок / шаг в мм (по умолчанию 1 мм)
      const stepMm = (typeof this.stepMm === 'number' && this.stepMm > 0) ? this.stepMm : 1;
      return {
        pxPerMm: step / stepMm,
        step: step,
        ticks: peaks.length,
        rect: {
          x0: 0,
          y0: Math.max(0, bandTop - pad),
          x1: W,
          y1: Math.min(H, bandBot + pad),
        },
      };
    } catch (e) {
      return null;
    }
  },
};