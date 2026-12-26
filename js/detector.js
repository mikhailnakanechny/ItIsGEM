/* ============================================
   detector.js — Авто-распознавание камней (OpenCV.js)
   
   Алгоритм:
   1. HSV-маска цветных камней (красные, синие, зелёные, жёлтые, фиолетовые)
   2. HoughCircles на бинарной маске (круги ищутся по краям масок)
   3. Радиусы масштабируются от размера изображения
   ============================================ */

const Detector = {
  ready: false,
  _loading: false,
  _loadPromise: null,

  /**
   * Загрузить OpenCV.js (один раз).
   * Защищено таймаутом: если CDN недоступен / wasm не стартовал,
   * промис отклоняется, а не висит вечно (кнопка «Авто» не зависает).
   */
  async init() {
    if (this.ready) return;
    if (typeof cv !== 'undefined' && cv.Mat) {
      this.ready = true;
      return;
    }
    if (this._loading) return this._loadPromise;

    this._loading = true;
    this._loadPromise = new Promise((resolve, reject) => {
      const LOAD_TIMEOUT = 60000;
      let settled = false;
      let pollTimer = null;

      const finish = (ok, err) => {
        if (settled) return;
        settled = true;
        if (pollTimer) clearTimeout(pollTimer);
        this._loading = false;
        if (ok) { this.ready = true; resolve(); }
        else { this._loadPromise = null; reject(err || new Error('OpenCV load failed')); }
      };

      const timer = setTimeout(() => finish(false, new Error('OpenCV load timeout')), LOAD_TIMEOUT);

      const poll = () => {
        if (settled) return;
        if (typeof cv !== 'undefined' && cv.Mat) { clearTimeout(timer); finish(true); return; }
        // В некоторых билдах onRuntimeInitialized — функция-колбэк.
        // Ставим один раз; если runtime уже готов, Mat появится на следующем тике.
        if (typeof cv !== 'undefined' && typeof cv.onRuntimeInitialized === 'function' && !cv._dshHooked) {
          cv._dshHooked = true;
          const prev = cv.onRuntimeInitialized;
          cv.onRuntimeInitialized = () => { if (prev) prev(); clearTimeout(timer); finish(true); };
        }
        pollTimer = setTimeout(poll, 100);
      };

      if (typeof cv !== 'undefined') {
        // скрипт уже мог быть загружен ранее (например, после этой ошибки/оффлайн-кеша)
        poll();
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://docs.opencv.org/4.8.0/opencv.js';
      script.onload = () => poll();
      script.onerror = () => { clearTimeout(timer); finish(false, new Error('OpenCV load failed')); };
      document.head.appendChild(script);
    });

    return this._loadPromise;
  },

  /**
   * Найти камни на фото.
   * @param {HTMLImageElement|HTMLCanvasElement} src — источник изображения
   * @param {number} imgW — ширина фото
   * @param {number} imgH — высота фото
   * @returns {{fx:number, fy:number, type:'clear'|'color'}[]}
   */
  detect(src, imgW, imgH) {
    const canvas = document.createElement('canvas');
    canvas.width = imgW;
    canvas.height = imgH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(src, 0, 0, imgW, imgH);
    const imageData = ctx.getImageData(0, 0, imgW, imgH);

    const srcMat = cv.matFromImageData(imageData);
    const rgb = new cv.Mat();
    cv.cvtColor(srcMat, rgb, cv.COLOR_RGBA2RGB);
    const hsv = new cv.Mat();
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);

    // Радиусы камней масштабируются от размера фото.
    // На фото 1280x960 камни ~4-8 px радиус (диаметр 8-16 px).
    const S = Math.min(imgW, imgH);
    const minR = Math.max(2, Math.round(S / 320));   // 3 px на 960
    const maxR = Math.max(6, Math.round(S / 80));    // 12 px на 960
    const minDist = Math.round(S / 160);              // 6 px на 960

    // Цветовые диапазоны HSV (OpenCV: H 0-179, S/V 0-255)
    // vMin отсекает тёмные поверхности (дерево, стол) — камни яркие.
    // Для красного порог выше: дерево имеет тот же оттенок, но темнее.
    const COLOR_RANGES = [
      { name: 'red',      ranges: [[0, 10], [170, 180]], sMin: 120, vMin: 100 },
      { name: 'blue',     ranges: [[90, 115]],           sMin: 120, vMin: 100 },
      { name: 'green',    ranges: [[40, 85]],            sMin: 110, vMin: 60 },
      { name: 'purple',   ranges: [[120, 155]],          sMin: 110, vMin: 60 },
    ];

    const marks = [];

    for (const clr of COLOR_RANGES) {
      const mask = this._colorMask(hsv, imgW, imgH, clr.ranges, clr.sMin, clr.vMin);

      const circles = new cv.Mat();
      cv.HoughCircles(mask, circles, cv.HOUGH_GRADIENT, 1, minDist, 80, 7, minR, maxR);

      for (let i = 0; i < circles.cols; i++) {
        const x = circles.data32F[i * 3];
        const y = circles.data32F[i * 3 + 1];
        const rad = circles.data32F[i * 3 + 2];
        marks.push({ fx: x / imgW, fy: y / imgH, type: 'color', r: rad });
      }
      circles.delete();
      mask.delete();
    }

    // Бесцветные (прозрачные) камни детектируются плохо по цвету.
    // Пока оставляем ручной режим для них. Можно добавить позже по бликам.

    srcMat.delete();
    rgb.delete();
    hsv.delete();

    // Убрать дубликаты: если две метки ближе minDist -> оставить одну
    return this._dedupe(marks, minDist, imgW, imgH);
  },

  /**
   * Построить бинарную маску по HSV-диапазонам.
   * Несколько диапазонов (например, красный = 0-10 и 170-180) объединяются.
   * Граничные Scalar-Mat'ы (размер с изображение!) удаляются сразу после inRange —
   * иначе на каждом вызове утекает несколько мегабайт wasm-памяти.
   */
  _colorMask(hsv, W, H, ranges, sMin, vMin) {
    const oneRange = (lo, hi) => {
      const m = new cv.Mat();
      const low = new cv.Mat(H, W, cv.CV_8UC3, new cv.Scalar(lo, sMin, vMin));
      const high = new cv.Mat(H, W, cv.CV_8UC3, new cv.Scalar(hi, 255, 255));
      cv.inRange(hsv, low, high, m);
      low.delete();
      high.delete();
      return m;
    };

    let mask = oneRange(ranges[0][0], ranges[0][1]);
    for (let i = 1; i < ranges.length; i++) {
      const m = oneRange(ranges[i][0], ranges[i][1]);
      const merged = new cv.Mat();
      cv.add(mask, m, merged);
      m.delete();
      mask.delete();
      mask = merged;
    }
    return mask;
  },

  /**
   * Убрать дубликаты меток, находящиеся ближе minDistPx.
   * (один камень может попасть сразу в несколько цветовых диапазонов)
   * Координаты меток — доли 0..1, поэтому расстояние считается в пикселях.
   * dy масштабируется по высоте — иначе на неквадратном фото
   * дистанция по вертикали была бы искажена.
   */
  _dedupe(marks, minDistPx, imgW, imgH) {
    const out = [];
    const minSq = minDistPx * minDistPx;
    const H = imgH || imgW; // обратная совместимость: если высота не передана
    for (const m of marks) {
      let dup = false;
      for (const o of out) {
        const dx = (m.fx - o.fx) * imgW;
        const dy = (m.fy - o.fy) * H;
        if (dx * dx + dy * dy < minSq) { dup = true; break; }
      }
      if (!dup) out.push(m);
    }
    return out;
  },

  /** Сколько камней в каждом классе (для подписи на экспорте) */
  summarize(marks) {
    let color = 0, clear = 0;
    for (const m of marks) { if (m.type === 'clear') clear++; else color++; }
    return { color, clear, total: color + clear };
  },
};
