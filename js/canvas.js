/* ============================================
   canvas.js — Канвас поверх фото для ручной разметки
   ============================================ */

const Canvas = {
  canvas: null,
  ctx: null,
  photoImg: null,
  photoW: 0,
  photoH: 0,

  // Коэффициенты масштабирования фото → канвас
  scaleX: 1,
  scaleY: 1,
  offsetX: 0,
  offsetY: 0,

  // Режим калибровки по линейке (2 тапа по рискам)
  rulerMode: false,
  _rulerFirst: null,

  // Показывать ли номера меток
  showLabels: true,

  // Масштаб/панорама просмотра (pinch-to-zoom): 1 = вписано в канвас
  zoom: 1,
  panX: 0,
  panY: 0,
  MIN_ZOOM: 1,
  MAX_ZOOM: 4,

  init() {
    this.canvas = document.getElementById('overlay-canvas');
    this.ctx = this.canvas.getContext('2d');
    this._pointers = new Map();
    this._lastPinch = null;
    this._lastTapTime = 0;

    this._resize();

    // ResizeObserver точнее, чем window.resize (ловит поворот, появление клавиатуры)
    const container = document.getElementById('camera-container');
    if (window.ResizeObserver) {
      new ResizeObserver(() => this._resize()).observe(container);
    } else {
      window.addEventListener('resize', () => this._resize());
    }

    // Тап: фиксируем в pointerdown, но решаем в pointerup — чтобы pinch
    // (два пальца) и панорама не создавали случайных меток.
    this._tapStart = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this._tapStart = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId };
    });

    // Pinch-to-zoom / two-finger pan + double-tap zoom
    this.canvas.addEventListener('pointerdown', (e) => this._pdown(e));
    this.canvas.addEventListener('pointermove', (e) => this._pmove(e));
    this.canvas.addEventListener('pointerup', (e) => this._pup(e));
    this.canvas.addEventListener('pointercancel', (e) => this._pup(e));
    // Колесо мыши — зум для десктопа
    this.canvas.addEventListener('wheel', (e) => {
      if (!this.photoImg) return;
      e.preventDefault();
      const r = this.canvas.getBoundingClientRect();
      this._zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });

    // Перерисовывать канвас при любом изменении меток (undo/reset/etc)
    document.addEventListener('counter:changed', () => this.redraw());
  },

  /* ---------- Pinch / pan ---------- */
  _pdown(e) {
    if (!this.photoImg) return;
    this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this._pointers.size === 2) {
      this._tapStart = null; // это pinch, не тап
      const pts = [...this._pointers.values()];
      this._lastPinch = {
        d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        cx: (pts[0].x + pts[1].x) / 2,
        cy: (pts[0].y + pts[1].y) / 2,
      };
    }
  },

  _pmove(e) {
    if (!this._pointers.has(e.pointerId)) return;
    this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this._pointers.size === 2) {
      // pinch: масштаб + панорама по центру пальцев
      const pts = [...this._pointers.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const cx = (pts[0].x + pts[1].x) / 2, cy = (pts[0].y + pts[1].y) / 2;
      if (this._lastPinch && this._lastPinch.d > 0) {
        const k = d / this._lastPinch.d;
        this._zoomAt(cx - this.canvas.getBoundingClientRect().left, cy - this.canvas.getBoundingClientRect().top, k);
      }
      this._lastPinch = { d, cx, cy };
      e.preventDefault();
    }
  },

  _pup(e) {
    this._pointers.delete(e.pointerId);
    if (this._pointers.size < 2) this._lastPinch = null;
    if (this._tapStart && this._tapStart.id === e.pointerId && this._pointers.size === 0) {
      const moved = Math.hypot(e.clientX - this._tapStart.x, e.clientY - this._tapStart.y);
      const dt = Date.now() - this._tapStart.t;
      this._tapStart = null;
      if (moved < 10 && dt < 600) this._handleTap(e);
    }
  },

  /** Зум вокруг точки (координаты канваса) */
  _zoomAt(sx, sy, factor) {
    const before = this._toPhoto(sx, sy);
    const z = Math.max(this.MIN_ZOOM, Math.min(this.MAX_ZOOM, this.zoom * factor));
    if (z === this.zoom) return;
    this.zoom = z;
    const after = this._toPhoto(sx, sy);
    const zx = this.scaleX * this.zoom, zy = this.scaleY * this.zoom;
    // сдвигаем pan, чтобы точка под пальцем осталась на месте
    this.panX += (after.x - before.x) * zx;
    this.panY += (after.y - before.y) * zy;
    this._clampPan();
    this.redraw();
  },

  _clampPan() {
    // не даём увести фото за пределы канваса
    const W = this.canvas.width, H = this.canvas.height;
    const zx = this.scaleX * this.zoom, zy = this.scaleY * this.zoom;
    const pw = this.photoW * zx, ph = this.photoH * zy;
    const maxX = Math.max(0, (pw - W) / 2 + this.offsetX * this.zoom * 0);
    const maxY = Math.max(0, (ph - H) / 2);
    this.panX = Math.max(-maxX, Math.min(maxX, this.panX));
    this.panY = Math.max(-maxY, Math.min(maxY, this.panY));
  },

  /** Сброс зума (при смене фото) */
  resetZoom() {
    this.zoom = 1; this.panX = 0; this.panY = 0;
  },

  /* ---------- Вызывается из Camera после захвата фото ---------- */
  onPhotoReady(img, w, h) {
    this.photoImg = img;
    this.photoW = w;
    this.photoH = h;
    this.resetZoom();
    this._resize(); // _resize() вызывает redraw() внутри
  },

  /* ---------- Перерисовка ---------- */
  redraw() {
    if (!this.ctx) return;
    const W = this.canvas.width;
    const H = this.canvas.height;
    this.ctx.clearRect(0, 0, W, H);

    // Рисуем фото на канвасе (с учётом zoom/pan)
    if (this.photoImg) {
      const zx = this.scaleX * this.zoom;
      const zy = this.scaleY * this.zoom;
      this.ctx.drawImage(this.photoImg,
        this.offsetX * this.zoom + this.panX, this.offsetY * this.zoom + this.panY,
        this.photoW * zx, this.photoH * zy);
    }

    // Рисуем метки
    Counter.marks.forEach((m, i) => this._drawMark(m, i));

    // Калибровка по линейке: показываем отмеченные риски/отрезок
    if (this.photoW > 0 && typeof Ruler !== 'undefined') {
      const p1 = Ruler.p1, p2 = Ruler.p2;
      if (p1 || p2 || this._rulerFirst) {
        const toScreen = (p) => this._toScreen(p.x, p.y);
        const a = this._rulerFirst || p1;
        const b = p2;
        if (a && b) {
          const sa = toScreen(a), sb = toScreen(b);
          this.ctx.strokeStyle = '#00c853';
          this.ctx.lineWidth = 2;
          this.ctx.setLineDash([6, 4]);
          this.ctx.beginPath();
          this.ctx.moveTo(sa.x, sa.y);
          this.ctx.lineTo(sb.x, sb.y);
          this.ctx.stroke();
          this.ctx.setLineDash([]);
        }
        for (const p of [a, b]) {
          if (!p) continue;
          const s = toScreen(p);
          this.ctx.fillStyle = '#00c853';
          this.ctx.beginPath();
          this.ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
          this.ctx.fill();
        }
      }
    }
  },

  /** Фото-пиксели → координаты канваса (с учётом zoom/pan) */
  _toScreen(px, py) {
    return {
      x: px * this.scaleX * this.zoom + this.offsetX * this.zoom + this.panX,
      y: py * this.scaleY * this.zoom + this.offsetY * this.zoom + this.panY,
    };
  },

  /** Координаты канваса → фото-пиксели (с учётом zoom/pan) */
  _toPhoto(sx, sy) {
    const zx = this.scaleX * this.zoom;
    const zy = this.scaleY * this.zoom;
    return {
      x: (sx - this.offsetX * this.zoom - this.panX) / zx,
      y: (sy - this.offsetY * this.zoom - this.panY) / zy,
    };
  },

  /* ---------- Очистка ---------- */
  clear() {
    this.photoImg = null;
    this.photoW = 0;
    this.photoH = 0;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  },

  /* ================================================================
     PRIVATE
     ================================================================ */

  /** Подогнать канвас под размер контейнера */
  _resize() {
    const container = document.getElementById('camera-container');
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w <= 0 || h <= 0) {
      // Контейнер ещё не отложен (0×0): не трогаем канвас и масштаб,
      // иначе scaleX=0 и последующие тапы дают деление на ноль.
      return;
    }
    this.canvas.width = w;
    this.canvas.height = h;

    // Пересчитать масштаб
    if (this.photoW > 0) {
      const scaleW = w / this.photoW;
      const scaleH = h / this.photoH;
      this.scaleX = this.scaleY = Math.min(scaleW, scaleH);
      this.offsetX = (w - this.photoW * this.scaleX) / 2;
      this.offsetY = (h - this.photoH * this.scaleY) / 2;
    }

    this.redraw();
  },

  /** Обработка тапа */
  _handleTap(e) {
    if (!this.photoImg) return; // нет фото — некуда ставить метки

    const rect = this.canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;

    // Конвертировать координаты канваса → доли фото (0..1)
    // чтобы метки не съезжали при ресайзе / повороте; с учётом zoom/pan
    const pp = this._toPhoto(cx, cy);
    const imgX = pp.x;
    const imgY = pp.y;
    const fx = imgX / this.photoW;
    const fy = imgY / this.photoH;

    // Режим калибровки: 2 тапа по рискам линейки (не добавляют камни)
    if (this.rulerMode) {
      const p = { x: imgX, y: imgY };
      if (!this._rulerFirst) {
        this._rulerFirst = p;
        if (window.Ruler) Ruler.p1 = p;
        if (window.Toast) Toast.show('📏 Отметьте вторую риску линейки');
      } else {
        if (window.Ruler) {
          Ruler.setPoints(this._rulerFirst, p);
          // Спросить, какое расстояние между рисками (мм) — по умолчанию 50
          const mmInput = prompt('Расстояние между рисками, мм:', String(Ruler.mm || 50));
          if (mmInput !== null) Ruler.setMm(mmInput);
          const px = Ruler.pxPerMm;
          if (window.Toast) Toast.show('📏 ' + px.toFixed(2) + ' px/мм (между рисками ' + Ruler.mm + ' мм)');
        }
        this._rulerFirst = null;
        this.rulerMode = false;
        document.dispatchEvent(new CustomEvent('ruler:calibrated'));
      }
      this.redraw();
      if (navigator.vibrate) navigator.vibrate(15);
      return;
    }

    // Тап по существующей метке удаляет её (ложные срабатывания авто-детекции).
    // Радиус попадания — max(0.025, fr * 1.3) в долях min(photoW, photoH).
    const hitIdx = this._findMarkAt(fx, fy);
    if (hitIdx >= 0) {
      Counter.removeMark(hitIdx); // → counter:changed → redraw()
    } else {
      Counter.addMark(fx, fy); // → counter:changed → redraw()
    }

    // Haptic feedback (если доступен)
    if (navigator.vibrate) {
      navigator.vibrate(15);
    }
  },

  /**
   * Найти метку под тапом.
   * Радиус попадания — max(radius × 1.4, 18 CSS px) в экранных пикселях,
   * чтобы пальцем попадать по кругам в плотной куче (иначе тап «мимо»
   * добавляет новую метку вместо удаления).
   * @returns {number} индекс метки или -1
   */
  _findMarkAt(fx, fy) {
    const marks = Counter.marks;
    if (marks.length === 0) return -1;
    const minSide = Math.min(this.photoW, this.photoH);
    const cssScale = this.scaleX * this.zoom; // фото-пиксели → CSS-пиксели
    if (!(cssScale > 0)) return -1; // канвас ещё не отрисован/не виден
    const MIN_HIT_CSS = 18;
    // проверяем метку в долях min(W,H); дистанция переводится в CSS-px
    for (let i = marks.length - 1; i >= 0; i--) {
      const m = marks[i];
      const dxCss = (fx - m.fx) * this.photoW * cssScale;
      const dyCss = (fy - m.fy) * this.photoH * cssScale;
      const markRadiusCss = (m.fr || 0) * minSide * cssScale;
      const hitCss = Math.max(markRadiusCss * 1.4, MIN_HIT_CSS);
      if (dxCss * dxCss + dyCss * dyCss <= hitCss * hitCss) return i;
    }
    return -1;
  },

  /** Нарисовать одну метку */
  _drawMark(mark, idx) {
    // Конвертировать доли фото → координаты канваса (с учётом zoom/pan)
    const sp = this._toScreen(mark.fx * this.photoW, mark.fy * this.photoH);
    const x = sp.x;
    const y = sp.y;

    // Радиус: 1.0× размер камня (fr — доля min(W,H)), не мельче 5 px,
    // для ручных меток — 20 px.
    const minSide = Math.min(this.photoW, this.photoH);
    const autoR = mark.fr ? mark.fr * minSide * this.scaleX * this.zoom : 0;
    const r = Math.max(5, autoR || 20);
    const glow = r * 1.5;
    const color = mark.type === 'clear' ? '#4fc3f7' : '#ff6e9f';

    // Свечение
    const glowGrad = this.ctx.createRadialGradient(x, y, r * 0.5, x, y, glow);
    glowGrad.addColorStop(0, color + '66');
    glowGrad.addColorStop(1, 'transparent');
    this.ctx.fillStyle = glowGrad;
    this.ctx.beginPath();
    this.ctx.arc(x, y, glow, 0, Math.PI * 2);
    this.ctx.fill();

    // Контур: тонкая линия (1.5–2 px) — не перекрывает соседние камни
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = Math.max(1.5, Math.min(2, r * 0.15));
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, Math.PI * 2);
    this.ctx.stroke();

    // Номер: рисуем только если круг достаточно большой (иначе цифра
    // перекрывает соседние камни и саму метку). Шрифт × радиус.
    if (this.showLabels !== false && r >= 9) {
      const num = idx + 1;
      const fs = Math.max(8, Math.min(10, Math.round(r * 0.85)));
      this.ctx.font = `bold ${fs}px -apple-system, sans-serif`;
      this.ctx.textAlign = 'center';
      this.ctx.textBaseline = 'middle';
      const tw = this.ctx.measureText(num).width;
      const padX = 1.5;
      this.ctx.fillStyle = 'rgba(0,0,0,0.45)';
      this._roundRect(this.ctx, x - tw / 2 - padX, y - fs * 0.6, tw + padX * 2, fs * 1.2, 2.5);
      this.ctx.fill();
      this.ctx.fillStyle = '#fff';
      this.ctx.fillText(num, x, y);
    }
  },

  /* ================================================================
     ЭКСПОРТ: полноразмерное изображение с контурами отмеченных камней
     ================================================================ */

  /**
   * Собрать изображение в натуральном разрешении фото:
   * исходный снимок + контур (круг) вокруг каждого отмеченного камня
   * + подпись с итогами в углу.
   * @returns {HTMLCanvasElement|null}
   */
  exportImage() {
    if (!this.photoImg || this.photoW <= 0) return null;

    const W = this.photoW;
    const H = this.photoH;
    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const ctx = out.getContext('2d');

    // 1. Исходное фото
    ctx.drawImage(this.photoImg, 0, 0, W, H);

    const marks = Counter.marks;
    if (marks.length === 0) return out;

    // 2. Контуры камней. Радиус круга — из метки (детектор записал радиус
    //    найденного круга), для ручных меток — значение по умолчанию.
    const defaultR = Math.max(3, Math.round(Math.min(W, H) / 150));

    // Толщина линии: тонкая, чтобы соседние камни в плотных кучах не
    // сливались в пятно; на больших фото чуть толще.
    const lineW = Math.max(1, Math.min(3, Math.round(Math.min(W, H) / 400)));

    // Сколько меток рядом (для решения, рисовать ли ореол)
    const dense = marks.length > Math.min(W, H) / 2;

    // Основные контуры: синие — бесцветные, розовые — цветные.
    // Тёмный ореол — только if меток немного (иначе плотные кучи
    // превращаются в чёрное пятно).
    const minSide = Math.min(W, H);
    for (const m of marks) {
      const x = m.fx * W;
      const y = m.fy * H;
      // fr — радиус в долях min(W,H) (из детектора); r — в пикселях фото
      const r = m.fr && m.fr > 0 ? m.fr * minSide
              : (m.r && m.r > 0 ? m.r : defaultR);

      if (!dense) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = lineW * 2.5;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.strokeStyle = m.type === 'clear' ? '#4fc3f7' : '#ff6e9f';
      ctx.lineWidth = lineW;
      ctx.stroke();
    }

    // 3. Подпись с итогами (плашка в левом верхнем углу).
    //    Ромбики ◇/◆ рисуем примитивами — не везде есть символ в шрифте.
    const c = Counter.getCounts();
    const fontSize = Math.max(14, Math.round(W / 36));
    const pad = Math.round(fontSize * 0.55);
    const gap = Math.round(fontSize * 0.35);
    const diamond = Math.round(fontSize * 0.42);
    const boxH = Math.round(fontSize * 1.6);

    ctx.font = `bold ${fontSize}px -apple-system, sans-serif`;
    const tClear = String(c.clear);
    const tColor = String(c.color);
    const tTotal = String(c.total);
    const wClear = ctx.measureText(tClear).width;
    const wColor = ctx.measureText(tColor).width;
    const wTotal = ctx.measureText(tTotal).width;
    const sigma = 'Σ';

    // ширина плашки: 3 группы «ромб + число», разделённые пробелами
    const boxW = Math.round(
      pad * 2 +
      diamond * 2 + gap * 3 + wClear + wColor + wTotal +
      ctx.measureText(sigma).width + gap * 2 + gap * 2
    );

    ctx.fillStyle = 'rgba(15,15,26,0.82)';
    this._roundRect(ctx, pad, pad, boxW, boxH, Math.round(fontSize * 0.4));
    ctx.fill();

    let x = pad * 2;
    const cy = pad + boxH / 2;

    // Ромбик-контур (бесцветные) + число
    this._diamond(ctx, x + diamond, cy, diamond, '#4fc3f7', false);
    x += diamond * 2 + gap;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tClear, x, cy);
    x += wClear + gap * 2;

    // Ромбик-заливка (цветные) + число
    this._diamond(ctx, x + diamond, cy, diamond, '#ff6e9f', true);
    x += diamond * 2 + gap;
    ctx.fillText(tColor, x, cy);
    x += wColor + gap * 2;

    // Σ + число
    ctx.fillText(sigma, x, cy);
    x += ctx.measureText(sigma).width + gap;
    ctx.fillText(tTotal, x, cy);

    return out;
  },

  /** Ромб: filled=true — заливка, false — контур */
  _diamond(ctx, cx, cy, size, color, filled) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - size);
    ctx.lineTo(cx + size, cy);
    ctx.lineTo(cx, cy + size);
    ctx.lineTo(cx - size, cy);
    ctx.closePath();
    if (filled) {
      ctx.fillStyle = color;
      ctx.fill();
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, size * 0.22);
      ctx.stroke();
    }
  },

  /** Скруглённый прямоугольник (для плашки) */
  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  },
};