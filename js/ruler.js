/* ============================================
   ruler.js — Калибровка масштаба по линейке

   Пользователь кладёт линейку рядом с камнями и отмечает 2 риски
   (например, 0 мм и 50 мм). По расстоянию между ними (в пикселях фото)
   и введённому значению в мм считаем px/мм.

   Отсюда:
   - stonePx = средний диаметр камня в пикселях (если пользователь
     указал мм) → Detector.detect(..., { stonePx })
   - либо просто pxPerMm (для отчёта «⌀ 1.8 мм»)

   Если линейку не отметили — всё работает как раньше, по слайдеру
   Stone-size (фолбэк).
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

  /** Сброс */
  reset() {
    this.pxPerMm = 0;
    this.p1 = null;
    this.p2 = null;
    this.stonePx = 0;
  },

  /**
   * Прямоугольник линейки в пикселях фото (для исключения из детекции).
   * Строим полосу вокруг отрезка p1-p2 (толщина ~ 40% от длины, но не меньше 20px).
   * @returns {{x0:number,y0:number,x1:number,y1:number}|null}
   */
  getRulerRect() {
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
};
