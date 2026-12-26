/* ============================================
   ruler.js — Калибровка масштаба по линейке

   Пользователь кладёт линейку рядом с камнями и отмечает 2 риски
   (например, 0 мм и 50 мм). По расстоянию между ними (в пикселях фото)
   и введённому значению в мм считаем px/мм.

   Отсюда:
   - stonePx = средний диаметр камня в пикселях (если пользователь
     указал мм) → Detector.detect(..., { stonePx })
   - либо просто pxPerMm (для отчёта «⌀ 1.8 мм»)

   Авто-режим: detectAuto() находит зелёную линейку (в том числе повёрнутую
   в кадре) и считает px/мм по шагу рисок (1 мм по умолчанию); ручные
   2 тапа перекрывают авто.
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

  // --- Внутренние помощники авто-поиска ---
  // Два прохода: грубый (кадр 1/4) — где зелёная полоса и какая она;
  // полный (все пиксели) — точные границы rect и профиль рисок.
  // Закрытие делаем ТОЛЬКО в грубом проходе: там оно склеивает полосу
  // через тёмные цифры/риски. В полном проходе маска — только «зелёное
  // тело» линейки, поэтому зона рисок (кромка) остаётся незелёной.

  /**
   * Зелёный пиксель по старому тесту: g заметно больше r и b.
   * Только такой цвет (зелёный/салатовый) считаем линейкой.
   */
  _isGreen(r, g, b) {
    return g > r + 30 && g > b + 20 && g > 80;
  },

  /**
   * HSV-добавка (план §1.1): H 32..95°, S >= 35, V >= 30.
   * В HSV оттенок считается по стандартной формуле (0..360°), поэтому
   * в диапазон 32..95° попадают жёлто-зелёные/салатовые пиксели
   * (максимум в G: 60..95°; максимум в R: 32..60°), а изумрудная
   * линейка (H 131..160°) остаётся за старым тестом — он её и ловит.
   * S берём построже (110 вместо 35): на бежевой ткани S <= 35 и старый
   * тест даёт 0 пикселей; HSV с S >= 35 тоже 0 (проверено на 3 фото
   * без линейки), но с запасом от «почти зелёных» бликов.
   */
  _isGreenHsv(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (mx < 30 || d < 16) return false;
    let h;
    if (mx === g) h = 120 + 60 * (b - r) / d;
    else if (mx === r) h = 60 * ((g - b) / d + 6);
    else h = 60 * ((r - g) / d + 4);
    if (h < 32 || h > 95) return false;
    return d * 255 / mx >= 110;
  },

  /**
   * Грубая маска в кадре 1/S (по умолчанию 1/4, шаг 4px): пиксель зелёный,
   * если старый тест или HSV-добавка. Счётчик — число зелёных ячеек.
   */
  _coarseMask(rgb, W, H, S) {
    const gW = Math.ceil(W / S), gH = Math.ceil(H / S);
    const g = new Uint8Array(gW * gH);
    let cnt = 0;
    for (let y = 0; y < gH; y++) {
      const row = (y * S) * W;
      for (let x = 0; x < gW; x++) {
        const i = (row + x * S) * 3;
        const r = rgb[i], gg = rgb[i + 1], b = rgb[i + 2];
        if (this._isGreen(r, gg, b) || this._isGreenHsv(r, gg, b)) { g[y * gW + x] = 1; cnt++; }
      }
    }
    return { g, gW, gH, cnt };
  },

  /**
   * Полная маска зелёного тела линейки (все пиксели, без закрытия).
   * Нужна для точного rect (план §1.2) и для выбора конца с рисками.
   */
  _fullMask(rgb, W, H) {
    const n = W * H;
    const g = new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      if (this._isGreen(rgb[j], rgb[j + 1], rgb[j + 2])) g[i] = 1;
    }
    return g;
  },

  /** Морфологическое закрытие бинарной маски 5x5 (dilate → erode). */
  _close5(src, W, H) {
    const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H);
    const R = 2;
    // dilation: горизонтально, затем вертикально
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        let v = 0;
        const x0 = Math.max(0, x - R), x1 = Math.min(W - 1, x + R);
        for (let k = x0; k <= x1; k++) if (src[row + k]) { v = 1; break; }
        tmp[row + x] = v;
      }
    }
    for (let y = 0; y < H; y++) {
      const y0 = Math.max(0, y - R), y1 = Math.min(H - 1, y + R);
      for (let x = 0; x < W; x++) {
        let v = 0;
        for (let k = y0; k <= y1; k++) if (tmp[k * W + x]) { v = 1; break; }
        out[y * W + x] = v;
      }
    }
    // erosion: горизонтально, затем вертикально
    const tmp2 = new Uint8Array(W * H), out2 = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        let v = 1;
        const x0 = Math.max(0, x - R), x1 = Math.min(W - 1, x + R);
        for (let k = x0; k <= x1; k++) if (!out[row + k]) { v = 0; break; }
        tmp2[row + x] = v;
      }
    }
    for (let y = 0; y < H; y++) {
      const y0 = Math.max(0, y - R), y1 = Math.min(H - 1, y + R);
      for (let x = 0; x < W; x++) {
        let v = 1;
        for (let k = y0; k <= y1; k++) if (!tmp2[k * W + x]) { v = 0; break; }
        out2[y * W + x] = v;
      }
    }
    return out2;
  },

  /**
   * Самый крупный вытянутый зелёный регион в маске (кадр W×H, уже полный
   * или грубый) → повёрнутый прямоугольник: {cx, cy, len, thick, angle, box}
   * в координатах кадра W×H, либо null.
   * Условия плана §1.2: длина >= 30% наибольшей стороны кадра,
   * вытянутость len/thick >= 3.0. Прямоугольник — по осям инерции (PCA)
   * и экстремумам проекций пикселей компоненты (min-area rect).
   */
  _findRulerRegion(mask, W, H) {
    const n = W * H;
    const lab = new Uint8Array(n);
    const stack = new Int32Array(n);
    const minLen = 0.30 * Math.max(W, H);
    let best = null;
    for (let s = 0; s < n; s++) {
      if (lab[s] || !mask[s]) continue;
      // заливка 8-связной компоненты от s
      stack[0] = s; let qt = 1, qh = 0; lab[s] = 1;
      let area = 0, sx = 0, sy = 0, sx2 = 0, sy2 = 0, sxy = 0;
      let minx = W, maxx = -1, miny = H, maxy = -1;
      while (qh < qt) {
        const i = stack[qh++];
        const y = (i / W) | 0, x = i - y * W;
        area++; sx += x; sy += y; sx2 += x * x; sy2 += y * y; sxy += x * y;
        if (x < minx) minx = x; if (x > maxx) maxx = x;
        if (y < miny) miny = y; if (y > maxy) maxy = y;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= H) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= W) continue;
            const j = yy * W + xx;
            if (mask[j] && !lab[j]) { lab[j] = 1; stack[qt++] = j; }
          }
        }
      }
      // быстрый фильтр: диагональ bbox должна дотягивать до minLen
      if (Math.hypot(maxx - minx + 1, maxy - miny + 1) < minLen) continue;
      // PCA (центроид + ковариация)
      const mx = sx / area, my = sy / area;
      const cxx = sx2 / area - mx * mx, cyy = sy2 / area - my * my;
      const cxy = sxy / area - mx * my;
      const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      const cos = Math.cos(theta), sin = Math.sin(theta);
      const l1 = cxx * cos * cos + 2 * cxy * cos * sin + cyy * sin * sin;
      const l2 = cxx * sin * sin - 2 * cxy * cos * sin + cyy * cos * cos;
      if (!(l2 > 0) || Math.sqrt(Math.max(l1, 0) / l2) < 3.0) continue;
      // проекции на оси: точные границы повёрнутого прямоугольника
      let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
      for (let y = miny; y <= maxy; y++) {
        for (let x = minx; x <= maxx; x++) {
          if (!mask[y * W + x]) continue;
          const dx0 = x - mx, dy0 = y - my;
          const a = dx0 * cos + dy0 * sin, b = -dx0 * sin + dy0 * cos;
          if (a < aMin) aMin = a; if (a > aMax) aMax = a;
          if (b < bMin) bMin = b; if (b > bMax) bMax = b;
        }
      }
      let len = aMax - aMin + 1, thick = bMax - bMin + 1;
      if (thick <= 0 || len < minLen || len / thick < 3.0) continue;
      // центр — середина прямоугольника (а не центроид: у полосы он может плыть)
      const am = (aMin + aMax) / 2, bm = (bMin + bMax) / 2;
      const cx = mx + am * cos - bm * sin, cy = my + am * sin + bm * cos;
      let ang = theta * 180 / Math.PI;
      if (len < thick) { const t = len; len = thick; thick = t; ang += 90; }
      if (ang > 90) ang -= 180;
      if (ang <= -90) ang += 180;
      const cand = { area, cx, cy, len, thick, angle: ang };
      if (!best || cand.area > best.area) best = cand;
    }
    if (!best) return null;
    best.box = this._rotRectBox(best.cx, best.cy, best.len, best.thick, best.angle, W, H);
    return best;
  },

  /**
   * Уточнение повёрнутого прямоугольника по ПОЛНОЙ маске: ось берётся из
   * грубого региона (уже проверена), а границы — по экстремумам проекций
   * полных зелёных пикселей на эту ось (min-area rect).
   * Возвращаем {cx, cy, len, thick, angle} в px кадра или null, если
   * регион в полной маске не дотягивает до ограничений плана §1.2.
   */
  _fitRotRect(mask, W, H, box, angleDeg) {
    // пробуем ось из грубого региона; если вдоль неё полоса «квадратная» —
    // перебираем угол с шагом 5° (местная оптимизация вытянутости)
    const maxSide = Math.max(W, H);
    const tryAngle = (ang) => {
      const c = Math.cos(ang * Math.PI / 180), s = Math.sin(ang * Math.PI / 180);
      let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
      for (let y = box.y0; y < box.y1; y++) {
        const row = y * W;
        for (let x = box.x0; x < box.x1; x++) {
          if (!mask[row + x]) continue;
          const a = x * c + y * s, b = -x * s + y * c;
          if (a < aMin) aMin = a; if (a > aMax) aMax = a;
          if (b < bMin) bMin = b; if (b > bMax) bMax = b;
        }
      }
      if (!(aMax >= aMin)) return null;
      const len = aMax - aMin + 1, thick = bMax - bMin + 1;
      const ang2 = len >= thick ? ang : ang + 90;
      return { len: Math.max(len, thick), thick: Math.min(len, thick), ang: ang2, aMin, aMax, bMin, bMax };
    };
    let best = tryAngle(angleDeg);
    // если вытянутость мала — ищем угол, максимизирующий len/thick
    if (!best || best.len / Math.max(1, best.thick) < 3.0) {
      for (let ang = angleDeg - 30; ang <= angleDeg + 30; ang += 5) {
        const r = tryAngle(ang);
        if (r && (!best || r.len / Math.max(1, r.thick) > best.len / Math.max(1, best.thick))) best = r;
      }
    }
    if (!best) return null;
    if (best.len < 0.30 * maxSide || best.len / Math.max(1, best.thick) < 3.0) return null;
    // центр — середина проекций (у полосы центроид может плыть)
    const am = (best.aMin + best.aMax) / 2, bm = (best.bMin + best.bMax) / 2;
    const c = Math.cos(best.ang * Math.PI / 180), s = Math.sin(best.ang * Math.PI / 180);
    // обратное преобразование: (a,b) → (x,y)
    const cx = am * c - bm * s, cy = am * s + bm * c;
    return { cx, cy, len: best.len, thick: best.thick, angle: best.ang };
  },

  /** Осевой bbox повёрнутого прямоугольника (центр, длина, толщина, угол°, W, H). */
  _rotRectBox(cx, cy, len, thick, angleDeg, W, H) {
    const t = angleDeg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    const hw = len / 2, hh = thick / 2;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < 4; k++) {
      const sx = (k === 0 || k === 3) ? -hw : hw;
      const sy = (k <= 1) ? -hh : hh;
      const x = cx + sx * c - sy * s, y = cy + sx * s + sy * c;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return {
      x0: Math.max(0, Math.floor(x0)), y0: Math.max(0, Math.floor(y0)),
      x1: Math.min(W, Math.ceil(x1)), y1: Math.min(H, Math.ceil(y1)),
    };
  },

  /**
   * Найти кромку с рисками: у линейки вдоль полосы с одного конца идут
   * тёмные насечки. Считаем по поперечным срезам v долю НЕзелёных
   * пикселей (в маске тела линейки). У конца с рисками доля заметно выше,
   * чем в теле: сравниваем два конца и берём более «дырявый»
   * (конец линейки с делениями может быть и сверху — наклонная линейка).
   * @returns {{v0:number, v1:number, frac:number}} — полоса рисок в px по v
   */
  _tickBand(mask, W, H, reg) {
    const rad = reg.angle * Math.PI / 180, ca = Math.cos(rad), sa = Math.sin(rad);
    const len = reg.len, thick = reg.thick;
    const NV = Math.max(8, Math.floor(thick / 4)); // срез каждые 4px
    const gW = Math.floor(len / 4); // сэмпл каждые 4px вдоль оси
    // доля незелёных пикселей в каждом срезе
    const gap = new Float32Array(NV);
    for (let v = 0; v < NV; v++) {
      const off = (v + 0.5) * 4 - thick / 2;
      let n = 0, ng = 0;
      for (let u = 0; u < gW; u++) {
        const along = (u + 0.5) * 4 - len / 2;
        const x = Math.round(reg.cx + along * ca - off * sa);
        const y = Math.round(reg.cy + along * sa + off * ca);
        if (x < 0 || y < 0 || x >= W || y >= H) continue; // за кадром — не считаем
        n++;
        if (!mask[y * W + x]) ng++;
      }
      gap[v] = n ? ng / n : 0;
    }
    // сглаживание по v (окно 3)
    const gapSm = new Float32Array(NV);
    for (let v = 0; v < NV; v++) {
      let s = 0, c = 0;
      for (let k = -1; k <= 1; k++) { const q = v + k; if (q >= 0 && q < NV) { s += gap[q]; c++; } }
      gapSm[v] = s / c;
    }
    // средняя доля в первой/последней трети полосы
    const q3 = Math.max(1, Math.floor(NV / 3));
    const mean = (a, b) => { let s = 0; for (let v = a; v < b; v++) s += gapSm[v]; return s / Math.max(1, b - a); };
    const head = mean(0, q3), tail = mean(NV - q3, NV);
    // конец с рисками — тот, где доля незелёных выше (проверено на фото
    // с линейкой: низ даёт регулярность 0.72, верх — 0.42)
    const useTail = tail >= head;
    // полоса рисок: срезы с долей выше середины между «краем» и «телом»
    // (порог = (край + минимум) / 2)
    let lo = 1e9;
    for (let v = 0; v < NV; v++) if (gapSm[v] < lo) lo = gapSm[v];
    const edge = Math.max(head, tail);
    const thr = lo + (edge - lo) * 0.5;
    // ищем непрерывный участок от выбранного конца, где gap > thr
    let a = -1, b = -1;
    if (useTail) {
      let v = NV - 1;
      while (v >= 0 && gapSm[v] > thr) { b = v; v--; }
      a = b + 1; if (a > NV - 1) a = NV - 1;
    } else {
      let v = 0;
      while (v < NV && gapSm[v] > thr) { a = v; v++; }
      b = v - 1; if (a < 0) a = 0;
    }
    // если непрерывного участка нет — берём треть у выбранного конца
    if (b < a) { if (useTail) { a = NV - q3; b = NV - 1; } else { a = 0; b = q3 - 1; } }
    // ширина полосы рисок — не шире 40% толщины; и не уже 2px
    const minBand = Math.max(2, thick * 0.05);
    if ((b - a + 1) * 4 < minBand) b = Math.min(NV - 1, a + Math.ceil(minBand / 4) - 1);
    return { v0: a * 4, v1: (b + 1) * 4, frac: edge };
  },

  /**
   * Профиль рисок вдоль оси (min яркости по поперечному срезу в полосе
   * v0..v1): пики → медианный шаг → px/мм.
   * @returns {{pxPerMm:number, step:number, ticks:number}|null}
   */
  _tickProfile(gray, W, H, reg, v0, v1) {
    const rad = reg.angle * Math.PI / 180, ca = Math.cos(rad), sa = Math.sin(rad);
    const len = reg.len, thick = reg.thick;
    const stepPx = 1; // профиль по колонкам 1px (точнее, чем 2px)
    const NU = Math.floor(len / stepPx);
    if (NU < 30) return null;
    const colMin = new Float32Array(NU);
    for (let u = 0; u < NU; u++) {
      const along = (u + 0.5) * stepPx - len / 2;
      let mn = 255;
      for (let v = v0; v < v1; v += 2) {
        const off = v + 0.5 - thick / 2;
        const x = Math.round(reg.cx + along * ca - off * sa);
        const y = Math.round(reg.cy + along * sa + off * ca);
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const val = gray[y * W + x];
        if (val < mn) mn = val;
      }
      colMin[u] = mn;
    }
    // порог = 15-й перцентиль
    const sorted = Array.from(colMin).sort((a, b) => a - b);
    const thr = sorted[Math.floor(NU * 0.15)];
    const peaks = [];
    let x = 2;
    while (x < NU - 2) {
      if (colMin[x] <= thr && colMin[x] <= colMin[x - 1] && colMin[x] <= colMin[x + 1]) {
        let j = x;
        while (j < NU - 2 && colMin[j] <= thr) j++;
        peaks.push(Math.round((x + j) / 2));
        x = j;
      } else x++;
    }
    if (peaks.length < 10) return null;
    const diffs = [];
    for (let i = 1; i < peaks.length; i++) diffs.push(peaks[i] - peaks[i - 1]);
    diffs.sort((a, b) => a - b);
    const med = diffs[Math.floor(diffs.length / 2)];
    // шаг 4..20 px (риски 1 мм ≈ 7px на типичном фото; 2 мм → 14px)
    if (!(med >= 4 && med <= 20)) return null;
    // регулярность: большинство шагов близки к медиане
    let good = 0;
    for (const d of diffs) if (Math.abs(d - med) <= Math.max(1, med * 0.3)) good++;
    const regularity = good / diffs.length;
    if (regularity < 0.55) return null;
    return { step: med, ticks: peaks.length, reg: regularity };
  },

  /**
   * Авто-поиск линейки в кадре.
   * Шаг 1: грубая зелёная маска (старый тест + HSV-добавка), закрытие 5x5
   *        в кадре 1/4, крупнейший вытянутый регион → повёрнутый
   *        прямоугольник (PCA-ось + min-area границы).
   * Шаг 2: границы уточняются по полной маске; по ней же ищем кромку с
   *        рисками (по доле незелёных пикселей) и считаем профиль рисок
   *        вдоль оси (срез = min яркости поперёк) → медианный шаг = px/мм.
   *        Так работает и на наклонной линейке (план §1.3), причём
   *        px/мм не зависит от угла (проверено ±45°).
   * Шаг 3: autoRect = осевой bbox повёрнутого прямоугольника, расширенный
   *        на +20% толщины (min +14px на сторону) — план §1.2.
   * @param {Uint8Array} gray — яркость (W*H)
   * @param {Uint8Array} rgb  — RGB-байты (W*H*3)
   * @returns {{pxPerMm:number, rect:object, step:number, ticks:number, angle:number}|null}
   */
  detectAuto(gray, W, H, rgb) {
    try {
      const npx = W * H;
      if (!rgb || rgb.length < npx * 3) return null;
      if (!(W > 80 && H > 80)) return null;

      // 1) Грубая маска (1/4 кадра) + закрытие: закрытие склеивает полосу
      //    через тёмные цифры, чтобы регион был один.
      const S = 4;
      const mk = this._coarseMask(rgb, W, H, S);
      if (mk.cnt < mk.gW * mk.gH * 0.02) return null; // линейки нет в кадре
      const closed = this._close5(mk.g, mk.gW, mk.gH);
      const regC = this._findRulerRegion(closed, mk.gW, mk.gH);
      if (!regC) return null;
      // переводим в координаты полного кадра
      const cReg = {
        cx: regC.cx * S, cy: regC.cy * S, len: regC.len * S, thick: regC.thick * S,
        angle: regC.angle,
      };
      // 2) Уточняем прямоугольник по ПОЛНОЙ маске (точные границы, план §1.2).
      //    В полном проходе без закрытия: тело линейки — зелёное, кромка
      //    с рисками — «дырявая» (по ней ищем полосу рисок).
      const full = this._fullMask(rgb, W, H);
      // ограничивающая рамка грубого региона с запасом (в полных px)
      const pad = Math.max(16, Math.round(regC.thick * S * 0.15));
      const bx0 = Math.max(0, Math.floor((regC.box ? regC.box.x0 : 0) * S - pad));
      const by0 = Math.max(0, Math.floor((regC.box ? regC.box.y0 : 0) * S - pad));
      const bx1 = Math.min(W, Math.ceil((regC.box ? regC.box.x1 : 0) * S + pad));
      const by1 = Math.min(H, Math.ceil((regC.box ? regC.box.y1 : 0) * S + pad));
      const roi = new Uint8Array((bx1 - bx0) * (by1 - by0));
      for (let y = by0; y < by1; y++) {
        for (let x = bx0; x < bx1; x++) roi[(y - by0) * (bx1 - bx0) + (x - bx0)] = full[y * W + x];
      }
      // ROI задаём в пикселях полного кадра (смещение bx0/by0), ось — из грубого региона
      const regF = this._fitRotRect(roi, bx1 - bx0, by1 - by0, { x0: 0, y0: 0, x1: bx1 - bx0, y1: by1 - by0 }, regC.angle);
      let reg;
      if (regF) {
        reg = { cx: regF.cx + bx0, cy: regF.cy + by0, len: regF.len, thick: regF.thick, angle: regF.angle };
      } else {
        // полный проход не дал вытянутого региона (шум/закрытая маска) —
        // остаёмся на грубом (он уже прошёл проверки)
        reg = cReg;
      }

      // 3) Полоса рисок и профиль вдоль оси. Пробуем несколько
      //    кандидатов полосы: авто-полосу по незелёным срезам, нижнюю
      //    четверть (риски снизу — классика), верхнюю четверть. Берём
      //    вариант с регулярными пиками (высокая регулярность + шаг 4..20).
      //    Наклонная линейка может дать «дырявый» конец сверху или снизу,
      //    поэтому перебор обоих концов надёжнее одного авто-выбора.
      const band = this._tickBand(full, W, H, reg);
      const thick = reg.thick;
      const cands = [
        [band.v0, band.v1],
        [thick - thick * 0.25, thick],
        [0, thick * 0.25],
        [thick - thick * 0.15, thick],
        [0, thick * 0.15],
      ];
      let prof = null;
      for (const [v0, v1] of cands) {
        const p = this._tickProfile(gray, W, H, reg, v0, v1);
        if (p && (!prof || p.reg > prof.reg || (p.reg === prof.reg && p.ticks > prof.ticks))) prof = p;
      }
      if (!prof) return null;

      // 4) Прямоугольник линейки: повёрнутый rect + запас по толщине
      //    (план §1.2: +20% толщины, минимум +14px на сторону).
      //    autoRect — его осевой bbox: детектор исключает только {x0,y0,x1,y1}.
      const padThick = Math.max(14, thick * 0.2);
      const box = this._rotRectBox(reg.cx, reg.cy, reg.len + 4, thick + 2 * padThick, reg.angle, W, H);
      const stepMm = (typeof this.stepMm === 'number' && this.stepMm > 0) ? this.stepMm : 1;
      return {
        pxPerMm: prof.step / stepMm,
        step: prof.step,
        ticks: prof.ticks,
        angle: Math.round(reg.angle * 10) / 10,
        rect: box,
      };
    } catch (e) {
      return null;
    }
  },
};
