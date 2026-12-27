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

  // Рамка ROI для авто-распознавания (доли фото) и режим её рисования
  roi: null,
  roiMode: false,
  _roiFirst: null,

  // Показывать ли номера меток
  showLabels: true,

  // Подсвечивать ли подозрительные метки (выбросы) жёлтым пунктирным кольцом
  showOutliers: true,

  // Порог выброса по радиусу: fr > OUTLIER_FACTOR × медиана fr
  OUTLIER_FACTOR: 2.5,
  // Меньше меток — медиана ненадёжна, выбросы не подсвечиваем
  OUTLIER_MIN_MARKS: 5,

  // Порог «крупной» метки для номера (CSS px): меньше — цифра мешает
  LABEL_MIN_R: 9,

  // Метка с явной низкой уверенностью (mark.confidence < порога) — тоже выброс.
  // Детектор сейчас confidence не пишет; поддержка на будущее.
  CONFIDENCE_LOW: 0.35,

  // Масштаб/панорама просмотра (pinch-to-zoom): 1 = вписано в канвас
  zoom: 1,
  panX: 0,
  panY: 0,
  MIN_ZOOM: 1,
  MAX_ZOOM: 4,
  // Двойной тап: если зум 1 → приблизить до этого значения, иначе сбросить
  DOUBLE_TAP_ZOOM: 2,
  // Окно двойного тапа: пауза (мс) и смещение (CSS px) между тапами
  DOUBLE_TAP_MS: 350,
  DOUBLE_TAP_PX: 25,

  init() {
    this.canvas = document.getElementById('overlay-canvas');
    this.ctx = this.canvas.getContext('2d');
    this._pointers = new Map();
    this._lastPinch = null;
    this._lastTapTime = 0;
    this._lastTapPos = null;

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
    // Двойной клик мышью — то же, что двойной тап (приблизить/сбросить)
    this.canvas.addEventListener('dblclick', (e) => {
      if (!this.photoImg) return;
      const r = this.canvas.getBoundingClientRect();
      this._toggleZoomAt(e.clientX - r.left, e.clientY - r.top);
    });

    // Перерисовывать канвас при любом изменении меток (undo/reset/etc)
    document.addEventListener('counter:changed', () => this.redraw());
  },

  /* ---------- Pinch / pan ---------- */
  _pdown(e) {
    if (!this.photoImg) return;
    try { if (e.pointerId !== undefined) this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* тестовые события */ }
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
      const r = this.canvas.getBoundingClientRect();
      if (this._lastPinch && this._lastPinch.d > 0) {
        // 1) масштаб вокруг центра пальцев
        this._zoomAt(cx - r.left, cy - r.top, d / this._lastPinch.d);
        // 2) панорама: если центр сместился — сдвигаем просмотр на столько же.
        //    (проверка актуальности после _zoomAt: он мог изменить panX/panY)
        const dx = cx - this._lastPinch.cx, dy = cy - this._lastPinch.cy;
        if (dx !== 0 || dy !== 0) {
          this.panX += dx;
          this.panY += dy;
          this._clampPan();
          this.redraw();
        }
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
      if (moved < 10 && dt < 600) this._onTap(e);
    }
  },

  /**
   * Обработка тапа с распознаванием двойного тапа.
   * Двойной тап по ПУСТОМУ месту (два тапа < 350 мс, < 25 px, «по тому же месту»):
   *   - зум 1 → приблизить до DOUBLE_TAP_ZOOM вокруг точки тапа;
   *   - зум > 1 → сбросить (вернуть вписанный вид).
   * Конфликт с «тап по метке = удалить» решён в пользу удаления: если тап
   * попал в метку, это обычный тап (первый тап уже поставил/снял метку);
   * зум/сброс происходит только если ОБА тапа по пустому месту.
   * В режиме линейки тап (и двойной тап) — всегда риски линейки, а не зум.
   */
  _onTap(e) {
    if (this.rulerMode) { this._handleTap(e); return; }
    const rect = this.canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
    const now = Date.now();
    // тап по метке — не часть двойного тапа: сбрасываем «ожидание второго»
    const pp = this._toPhoto(cx, cy);
    const fx = pp.x / this.photoW, fy = pp.y / this.photoH;
    if (this._findMarkAt(fx, fy) >= 0) {
      this._lastTapTime = 0;
      this._lastTapPos = null;
      this._handleTap(e);
      return;
    }
    const isDouble = this._lastTapTime > 0 && now - this._lastTapTime <= this.DOUBLE_TAP_MS &&
      this._lastTapPos &&
      Math.hypot(cx - this._lastTapPos.x, cy - this._lastTapPos.y) <= this.DOUBLE_TAP_PX;
    if (isDouble) {
      this._lastTapTime = 0;
      this._lastTapPos = null;
      this._toggleZoomAt(cx, cy);
      return;
    }
    this._lastTapTime = now;
    this._lastTapPos = { x: cx, y: cy };
    this._handleTap(e);
  },

  /** Двойной тап/клик: приблизить в точку или сбросить зум */
  _toggleZoomAt(sx, sy) {
    if (this.zoom > 1) {
      this.resetZoom();
      this.redraw();
    } else {
      this._zoomAt(sx, sy, this.DOUBLE_TAP_ZOOM);
    }
  },

  /**
   * Зум вокруг точки (координаты канваса).
   * Точка фото под (sx, sy) остаётся на месте: pan корректируется на
   * разницу «было/стало» в фото-пикселях × новый масштаб.
   * Возвращает true, если масштаб реально изменился.
   */
  _zoomAt(sx, sy, factor) {
    if (!this.photoImg || !(this.scaleX > 0)) return false;
    const before = this._toPhoto(sx, sy);
    const z = Math.max(this.MIN_ZOOM, Math.min(this.MAX_ZOOM, this.zoom * factor));
    if (z === this.zoom) return false;
    this.zoom = z;
    const after = this._toPhoto(sx, sy);
    const zx = this.scaleX * this.zoom, zy = this.scaleY * this.zoom;
    // сдвигаем pan, чтобы точка под пальцем осталась на месте
    this.panX += (after.x - before.x) * zx;
    this.panY += (after.y - before.y) * zy;
    this._clampPan();
    this._updateZoomHint();
    this.redraw();
    return true;
  },

  _clampPan() {
    // не даём увести фото за пределы канваса: фото не может быть
    // сдвинуто так, чтобы с одной стороны появилась пустота
    const W = this.canvas.width, H = this.canvas.height;
    const zx = this.scaleX * this.zoom, zy = this.scaleY * this.zoom;
    const pw = this.photoW * zx, ph = this.photoH * zy;
    // offsetX/offsetY * zoom — позиция фото без pan; край фото = offset + pan
    const maxX = Math.max(0, (pw - W) / 2);
    const maxY = Math.max(0, (ph - H) / 2);
    this.panX = Math.max(-maxX, Math.min(maxX, this.panX));
    this.panY = Math.max(-maxY, Math.min(maxY, this.panY));
  },

  /** Сброс зума (при смене фото/вписывании) */
  resetZoom() {
    this.zoom = 1; this.panX = 0; this.panY = 0;
    this._updateZoomHint();
  },

  /**
   * Приблизить фото так, чтобы рамка ROI (доли 0..1) заняла весь канвас.
   * Если рамка почти во весь кадр — сбрасываем зум (иначе не имеет смысла).
   * @param {{fx0:number, fy0:number, fx1:number, fy1:number}} roi
   * @returns {boolean} true, если зум применён
   */
  zoomToRect(roi) {
    if (!this.photoImg || !roi || !(this.scaleX > 0)) return false;
    const W = this.canvas.width, H = this.canvas.height;
    const bw = Math.max(1e-6, (roi.fx1 - roi.fx0) * this.photoW);
    const bh = Math.max(1e-6, (roi.fy1 - roi.fy0) * this.photoH);
    // какой зум нужен, чтобы рамка вписалась в канвас (с запасом 1.05)
    const fit = Math.min((W * 0.95) / (bw * this.scaleX), (H * 0.95) / (bh * this.scaleY));
    const z = Math.max(this.MIN_ZOOM, Math.min(this.MAX_ZOOM, fit));
    if (!(z > 1.01)) { this.resetZoom(); this.redraw(); return false; }
    this.zoom = z;
    // центрируем рамку: pan = центр канваса − центр рамки (в масштабе z)
    const cx = ((roi.fx0 + roi.fx1) / 2) * this.photoW;
    const cy = ((roi.fy0 + roi.fy1) / 2) * this.photoH;
    const zx = this.scaleX * z, zy = this.scaleY * z;
    this.panX = W / 2 - (cx * zx + this.offsetX * z);
    this.panY = H / 2 - (cy * zy + this.offsetY * z);
    this._clampPan();
    this._updateZoomHint();
    this.redraw();
    return true;
  },

  /** Подпись/индикатор зума: «🔍 2.0×» (клик — сбросить). null, если зум = 1 */
  _updateZoomHint() {
    const el = document.getElementById('zoom-hint');
    if (!el) return;
    if (this.zoom > 1.001) {
      const txt = '🔍 ' + this.zoom.toFixed(1) + '×';
      if (el.textContent !== txt) el.textContent = txt; // не дёргаем DOM зря
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  },

  /* ---------- Вызывается из Camera после захвата фото ---------- */
  onPhotoReady(img, w, h) {
    this.photoImg = img;
    this.photoW = w;
    this.photoH = h;
    this.resetZoom();
    // Новое фото = новый кадр: рамка ROI и режим её рисования сбрасываются
    // (app.js слушает photo:changed), иначе координаты ROI от прошлого фото
    // молча применятся к новому.
    document.dispatchEvent(new CustomEvent('photo:changed'));
    this._resize(); // _resize() вызывает redraw() внутри
  },

  /* ---------- Перерисовка ---------- */
  redraw() {
    if (!this.ctx) return;
    const W = this.canvas.width;
    const H = this.canvas.height;
    this.ctx.clearRect(0, 0, W, H);
    // элемент #zoom-hint синхронизируем при каждой перерисовке (дешево)
    this._updateZoomHint();

    // Рисуем фото на канвасе (с учётом zoom/pan)
    if (this.photoImg) {
      const zx = this.scaleX * this.zoom;
      const zy = this.scaleY * this.zoom;
      this.ctx.drawImage(this.photoImg,
        this.offsetX * this.zoom + this.panX, this.offsetY * this.zoom + this.panY,
        this.photoW * zx, this.photoH * zy);
    }

    // Рисуем метки. Флаги выбросов считаем один раз на кадр (O(n log n))
    // и передаём в _drawMark, чтобы не пересчитывать медиану на каждую метку.
    const marks = Counter.marks;
    const outlierFlags = (this.showOutliers !== false && marks.length >= this.OUTLIER_MIN_MARKS)
      ? this._outlierFlags(marks) : null;
    marks.forEach((m, i) => this._drawMark(m, i, outlierFlags ? outlierFlags[i] : false));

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

    // Рамка ROI (область авто-распознавания): показываем её и в режиме
    // рисования (первый угол + перекрестие курсора), и когда она задана.
    if (this.photoW > 0 && (this.roi || this.roiMode)) {
      const r = this.roi;
      const a = this._roiFirst;
      const pt = (fx, fy) => this._toScreen(fx * this.photoW, fy * this.photoH);
      if (r) {
        const p0 = pt(r.fx0, r.fy0), p1 = pt(r.fx1, r.fy1);
        this.ctx.save();
        this.ctx.strokeStyle = '#ffd54f';
        this.ctx.lineWidth = 2;
        this.ctx.setLineDash([8, 5]);
        this.ctx.strokeRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
        this.ctx.setLineDash([]);
        this.ctx.fillStyle = 'rgba(255,213,79,0.08)';
        this.ctx.fillRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
        this.ctx.fillStyle = '#ffd54f';
        this.ctx.font = 'bold 11px -apple-system, sans-serif';
        this.ctx.textAlign = 'left';
        this.ctx.textBaseline = 'bottom';
        this.ctx.fillText('область авто', p0.x + 4, p0.y - 3);
        this.ctx.restore();
      }
      if (this.roiMode && a) {
        // Первый угол выбран — показываем точку, ждём второй тап
        const s = pt(a.fx, a.fy);
        this.ctx.save();
        this.ctx.fillStyle = '#ffd54f';
        this.ctx.beginPath();
        this.ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
        this.ctx.fill();
        this.ctx.restore();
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
    this.resetZoom();
    document.dispatchEvent(new CustomEvent('photo:changed'));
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
    // после поворота/ресайза pan мог выйти за новые границы
    this._clampPan();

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

    // Режим рамки ROI: 2 тапа задают диагональ области авто-распознавания
    // (не добавляют камни). Координаты — доли фото, как и у меток.
    if (this.roiMode) {
      if (!this._roiFirst) {
        this._roiFirst = { fx, fy };
        if (typeof Toast !== 'undefined') Toast.show('✂️ Отметьте вторым тапом противоположный угол');
        this.redraw();
      } else {
        const a = this._roiFirst;
        const r = {
          fx0: Math.min(a.fx, fx), fy0: Math.min(a.fy, fy),
          fx1: Math.max(a.fx, fx), fy1: Math.max(a.fy, fy),
        };
        // Слишком маленькая рамка — не принимаем (случайный двойной тап)
        if ((r.fx1 - r.fx0) * this.photoW < 16 || (r.fy1 - r.fy0) * this.photoH < 16) {
          this._roiFirst = null;
          if (typeof Toast !== 'undefined') Toast.show('✂️ Рамка слишком мала — отметьте ещё раз');
          this.redraw();
          return;
        }
        this._roiFirst = null;
        this.roiMode = false;
        this.roi = r;
        // app.js подхватывает roi и обновляет кнопки
        document.dispatchEvent(new CustomEvent('roi:changed', { detail: { roi: r } }));
      }
      if (navigator.vibrate) navigator.vibrate(15);
      return;
    }

    // Режим калибровки: 2 тапа по рискам линейки (не добавляют камни).
    // ВАЖНО: Ruler/Toast объявлены через `const` в глобальной лексической
    // области — `window.Ruler` там undefined (в отличие от `var`-глобов).
    // Поэтому проверяем через typeof, иначе калибровка молча не срабатывала.
    if (this.rulerMode) {
      const p = { x: imgX, y: imgY };
      if (!this._rulerFirst) {
        this._rulerFirst = p;
        if (typeof Ruler !== 'undefined') Ruler.p1 = p;
        if (typeof Toast !== 'undefined') Toast.show('📏 Отметьте вторую риску линейки');
      } else {
        if (typeof Ruler !== 'undefined') {
          Ruler.setPoints(this._rulerFirst, p);
          // Спросить, какое расстояние между рисками (мм) — по умолчанию 50
          const mmInput = prompt('Расстояние между рисками, мм:', String(Ruler.mm || 50));
          if (mmInput !== null) Ruler.setMm(mmInput);
          const px = Ruler.pxPerMm;
          if (typeof Toast !== 'undefined') Toast.show('📏 ' + px.toFixed(2) + ' px/мм (между рисками ' + Ruler.mm + ' мм)');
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

  /**
   * Флаги выбросов: метка подозрительна, если её радиус (fr) заметно
   * больше медианы (fr > OUTLIER_FACTOR × медиана) — такие метки часто
   * ложные срабатывания (склейка соседних камней / пятно фона) и их
   * стоит проверить тапом. Либо явный сигнал mark.confidence < CONFIDENCE_LOW.
   * @returns {boolean[]} true — метка-выброс
   */
  _outlierFlags(marks) {
    const flags = new Array(marks.length).fill(false);
    if (!marks || marks.length < 5) return flags;
    const frs = [];
    for (let i = 0; i < marks.length; i++) {
      const fr = marks[i].fr;
      if (fr > 0) frs.push(fr);
      if (typeof marks[i].confidence === 'number' && marks[i].confidence < this.CONFIDENCE_LOW) {
        flags[i] = true;
      }
    }
    if (frs.length < 5) return flags;
    frs.sort((a, b) => a - b);
    const med = frs[frs.length >> 1];
    const limit = med * this.OUTLIER_FACTOR;
    for (let i = 0; i < marks.length; i++) {
      const fr = marks[i].fr;
      if (fr > 0 && fr > limit) flags[i] = true;
    }
    return flags;
  },

  /** Пунктирное жёлтое кольцо вокруг подозрительной метки */
  _drawOutlierRing(x, y, r) {
    const ringR = r + Math.max(3, r * 0.35);
    this.ctx.save();
    this.ctx.strokeStyle = '#ffd600';
    this.ctx.lineWidth = 2;
    this.ctx.setLineDash([5, 4]);
    this.ctx.beginPath();
    this.ctx.arc(x, y, ringR, 0, Math.PI * 2);
    this.ctx.stroke();
    this.ctx.restore(); // restore снимает setLineDash — контекст чист
  },

  /** Нарисовать одну метку */
  _drawMark(mark, idx, outlier) {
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

    // Подозрительная метка (выброс по размеру) — жёлтое пунктирное кольцо
    // снаружи контура: видно, какие метки стоит проверить.
    if (outlier) this._drawOutlierRing(x, y, r);

    // Номер: рисуем только если круг достаточно большой (иначе цифра
    // перекрывает соседние камни и саму метку). Шрифт × радиус.
    if (this.showLabels !== false && r >= this.LABEL_MIN_R) {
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

    // Бейдж «?» в правом верхнем углу выброса: маленькому кольцу нужно
    // объяснение, что это «проверить», а не просто ещё один контур.
    if (outlier) {
      const br = Math.max(6, Math.min(8, r * 0.45));
      const bx = x + r * 0.72, by = y - r * 0.72;
      this.ctx.fillStyle = '#ffd600';
      this.ctx.beginPath();
      this.ctx.arc(bx, by, br, 0, Math.PI * 2);
      this.ctx.fill();
      this.ctx.fillStyle = '#1a1a2e';
      this.ctx.font = `bold ${Math.round(br * 1.5)}px -apple-system, sans-serif`;
      this.ctx.textAlign = 'center';
      this.ctx.textBaseline = 'middle';
      this.ctx.fillText('?', bx, by + 0.5);
    }
  },

  /* ================================================================
     ЭКСПОРТ: полноразмерное изображение с контурами отмеченных камней
     ================================================================ */

  /**
   * Собрать изображение в натуральном разрешении фото:
   * исходный снимок + контур (круг) вокруг каждого отмеченного камня
   * + подпись с итогами в углу.
   * Настройка showLabels на экспорт не влияет (нумерация в картинке всегда).
   * @param {{showOutliers?: boolean}} [opts] — draw=true (по умолчанию):
   *   выбросы помечаются жёлтым пунктирным кольцом (как на канвасе,
   *   но крупнее). draw=false — старый режим без колец.
   * @returns {HTMLCanvasElement|null}
   */
  exportImage(opts) {
    const drawOutliers = !opts || opts.showOutliers !== false;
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
    // Флаги выбросов считаем от исходных меток (тот же расчёт, что на канвасе)
    const outlierFlags = (drawOutliers && marks.length >= this.OUTLIER_MIN_MARKS)
      ? this._outlierFlags(marks) : null;
    for (let mi = 0; mi < marks.length; mi++) {
      const m = marks[mi];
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

      // Выброс — жёлтое пунктирное кольцо снаружи (как на канвасе)
      if (outlierFlags && outlierFlags[mi]) {
        ctx.save();
        ctx.strokeStyle = '#ffd600';
        ctx.lineWidth = Math.max(1.5, lineW);
        ctx.setLineDash([Math.max(6, r * 0.6), Math.max(4, r * 0.4)]);
        ctx.beginPath();
        ctx.arc(x, y, r + Math.max(3, r * 0.35), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore(); // снимает setLineDash
      }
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