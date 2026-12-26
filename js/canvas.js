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

  init() {
    this.canvas = document.getElementById('overlay-canvas');
    this.ctx = this.canvas.getContext('2d');

    this._resize();

    // ResizeObserver точнее, чем window.resize (ловит поворот, появление клавиатуры)
    const container = document.getElementById('camera-container');
    if (window.ResizeObserver) {
      new ResizeObserver(() => this._resize()).observe(container);
    } else {
      window.addEventListener('resize', () => this._resize());
    }

    // Обработчик: pointerdown срабатывает ОДИН раз и для мыши, и для тача
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this._handleTap(e);
    });

    // Перерисовывать канвас при любом изменении меток (undo/reset/etc)
    document.addEventListener('counter:changed', () => this.redraw());
  },

  /* ---------- Вызывается из Camera после захвата фото ---------- */
  onPhotoReady(img, w, h) {
    this.photoImg = img;
    this.photoW = w;
    this.photoH = h;
    this._resize(); // _resize() вызывает redraw() внутри
  },

  /* ---------- Перерисовка ---------- */
  redraw() {
    if (!this.ctx) return;
    const W = this.canvas.width;
    const H = this.canvas.height;
    this.ctx.clearRect(0, 0, W, H);

    // Рисуем фото на канвасе
    if (this.photoImg) {
      this.ctx.drawImage(this.photoImg, this.offsetX, this.offsetY,
        this.photoW * this.scaleX, this.photoH * this.scaleY);
    }

    // Рисуем метки
    Counter.marks.forEach((m, i) => this._drawMark(m, i));
  },

  /* ---------- Очистка ---------- */
  clear() {
    this.photoImg = null;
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
    // чтобы метки не съезжали при ресайзе / повороте
    const imgX = (cx - this.offsetX) / this.scaleX;
    const imgY = (cy - this.offsetY) / this.scaleY;
    const fx = imgX / this.photoW;
    const fy = imgY / this.photoH;

    Counter.addMark(fx, fy); // → counter:changed → redraw()

    // Haptic feedback (если доступен)
    if (navigator.vibrate) {
      navigator.vibrate(15);
    }
  },

  /** Нарисовать одну метку */
  _drawMark(mark, idx) {
    // Конвертировать доли фото → координаты канваса
    const x = mark.fx * this.photoW * this.scaleX + this.offsetX;
    const y = mark.fy * this.photoH * this.scaleY + this.offsetY;

    const r = 20;
    const glow = 30;
    const color = mark.type === 'clear' ? '#4fc3f7' : '#ff6e9f';

    // Свечение
    const glowGrad = this.ctx.createRadialGradient(x, y, r * 0.5, x, y, glow);
    glowGrad.addColorStop(0, color + '66');
    glowGrad.addColorStop(1, 'transparent');
    this.ctx.fillStyle = glowGrad;
    this.ctx.beginPath();
    this.ctx.arc(x, y, glow, 0, Math.PI * 2);
    this.ctx.fill();

    // Кружок
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = 3;
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, Math.PI * 2);
    this.ctx.stroke();

    // Номер
    const num = idx + 1;
    this.ctx.fillStyle = '#fff';
    this.ctx.font = 'bold 11px -apple-system, sans-serif';
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';
    this.ctx.fillText(num, x, y);
  },
};