/* ============================================
   detector.js — Адаптивное авто-распознавание камней (OpenCV.js)

   Пайплайн (Background-Delta + Distance Transform + Local Maxima):
   1. Уменьшение изображения (max сторона ≤ 1024 px)
   2. Калибровка фона: медиана LAB по сетке точек (лоток/бумага)
   3. ΔE от фона в LAB → порог Otsu (min 18) → морфология open/close
   4. Distance Transform → локальные максимумы (пики) = центры камней
   5. Классификация по хроме: color / clear
   6. Все cv.Mat удаляются в try/finally (нет утечек wasm-памяти)
   ============================================ */

const Detector = {
  ready: false,
  _loading: false,
  _loadPromise: null,

  // Работаем с изображением не больше этой стороны
  MAX_SIDE: 1024,

  // Пороги классификации (хрома в LAB: a-128, b-128)
  CHROMA_COLOR: 22,

  // Минимальный порог ΔE (иначе пустой лоток даёт шум)
  MIN_DELTA: 18,

  // Пик считается центром камня, если его радиус ≥ minDist × это
  MIN_RADIUS_RATIO: 0.38,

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
        if (typeof cv !== 'undefined' && typeof cv.onRuntimeInitialized === 'function' && !cv._dshHooked) {
          cv._dshHooked = true;
          const prev = cv.onRuntimeInitialized;
          cv.onRuntimeInitialized = () => { if (prev) prev(); clearTimeout(timer); finish(true); };
        }
        pollTimer = setTimeout(poll, 100);
      };

      if (typeof cv !== 'undefined') {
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
   * @param {object} [opts]
   * @param {number} [opts.sizeDiv] — фолбэк-размер камня: делитель min(W,H) (220 XS / 150 S / 100 M / 65 L)
   * @param {number} [opts.stonePx] — диаметр камня в ПИКСЕЛЯХ ФОТО (из калибровки линейкой); приоритетнее sizeDiv
   * @param {{x0:number,y0:number,x1:number,y1:number}} [opts.rulerRect] — прямоугольник (в пикселях фото),
   *        где лежит линейка: он исключается из детекции (цифры/риски — не камни)
   * @param {number} [opts.ratio] — порог радиуса пика в долях minDist (по умолчанию 0.38)
   * @returns {{fx:number, fy:number, fr:number, type:'clear'|'color'}[]}
   */
  detect(src, imgW, imgH, opts) {
    opts = opts || {};
    const sizeDiv = opts.sizeDiv || 100;
    // Калибровка линейкой: диаметр камня в пикселях исходного фото
    const stonePxRaw = (typeof opts.stonePx === 'number' && opts.stonePx > 0) ? opts.stonePx : 0;

    // 1. Уменьшение изображения до MAX_SIDE (по большей стороне)
    const scale = Math.min(1, this.MAX_SIDE / Math.max(imgW, imgH));
    const procW = Math.max(1, Math.round(imgW * scale));
    const procH = Math.max(1, Math.round(imgH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = imgW;
    canvas.height = imgH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(src, 0, 0, imgW, imgH);
    const imageData = ctx.getImageData(0, 0, imgW, imgH);

    // Все Mat объявляем снаружи, чтобы удалить в finally
    let srcMat = null, rgb = null, lab = null, planes = null;
    let chanL = null, chana = null, chanb = null;
    let buf = null, dL = null, da = null, db = null, m1 = null, mag = null;
    let de8 = null, blur = null, bin = null, opened = null, mask = null;
    let dist = null, dil = null, peaks = null, kOpen = null, kDist = null;
    let hsv = null, hsvPlanes = null;

    try {
      // Исходный Mat → уменьшаем до рабочего размера
      srcMat = cv.matFromImageData(imageData);
      buf = new cv.Mat();
      cv.resize(srcMat, buf, new cv.Size(procW, procH), 0, 0, cv.INTER_AREA);

      rgb = new cv.Mat();
      cv.cvtColor(buf, rgb, cv.COLOR_RGBA2RGB);
      lab = new cv.Mat();
      cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);

      planes = new cv.MatVector();
      cv.split(lab, planes);
      chanL = planes.get(0);
      chana = planes.get(1);
      chanb = planes.get(2);

      // 2. Фон: медиана LAB по сетке точек (устойчиво к углам-столу/тени)
      const bg = this._background(lab, procW, procH);

      // 3. ΔE от фона: sqrt(dL² + da² + db²)
      dL = this._absDiff(chanL, bg.L);
      da = this._absDiff(chana, bg.a);
      db = this._absDiff(chanb, bg.b);

      m1 = new cv.Mat();
      cv.magnitude(dL, da, m1);
      mag = new cv.Mat();
      cv.magnitude(m1, db, mag);

      // ΔE (float, 0..~440) → 8U (clamp 255)
      de8 = new cv.Mat();
      mag.convertTo(de8, cv.CV_8U);

      // Лёгкое размытие для подавления шума сенсора
      blur = new cv.Mat();
      cv.GaussianBlur(de8, blur, new cv.Size(3, 3), 0);

      // Порог Otsu, но не ниже MIN_DELTA.
      // (cv.threshold в этой сборке возвращает int; при ошибке — ноль.)
      bin = new cv.Mat();
      const otsu = cv.threshold(blur, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
      const thr = Math.max(this.MIN_DELTA, (typeof otsu === 'number' && isFinite(otsu) && otsu > 0) ? otsu : this.MIN_DELTA);
      if (!(typeof otsu === 'number' && isFinite(otsu) && otsu >= thr)) {
        cv.threshold(blur, bin, thr, 255, cv.THRESH_BINARY);
      }
      this._lastThreshold = thr;

      // Морфология: open(3x3) убирает пыль, close(3x3) заливает блики
      kOpen = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3));
      opened = new cv.Mat();
      cv.morphologyEx(bin, opened, cv.MORPH_OPEN, kOpen);
      mask = new cv.Mat();
      cv.morphologyEx(opened, mask, cv.MORPH_CLOSE, kOpen);

      // Край кадра (лоток/стол/тень) — не камни. Обнуляем полосу у рамки,
      // иначе край даёт «огромные» круги через Distance Transform.
      const bw = Math.max(4, Math.round(Math.min(procW, procH) * 0.03));
      for (let y = 0; y < procH; y++) {
        const row = y * procW;
        if (y < bw || y >= procH - bw) {
          for (let x = 0; x < procW; x++) mask.data[row + x] = 0;
        } else {
          for (let x = 0; x < bw; x++) mask.data[row + x] = 0;
          for (let x = procW - bw; x < procW; x++) mask.data[row + x] = 0;
        }
      }

      // Линейка в кадре: её цифры/риски дают ложные «камни» (проверено на фото
      // с зелёной линейкой: 5–10 ложных пиков). Прямоугольник линейки
      // (в пикселях исходного фото) обнуляем в маске — управляет пользователь
      // (отметив 2 риски, мы знаем, какая полоса — линейка).
      if (opts.rulerRect) {
        const rr = opts.rulerRect;
        const rx0 = Math.max(0, Math.round(rr.x0 * scale));
        const ry0 = Math.max(0, Math.round(rr.y0 * scale));
        const rx1 = Math.min(procW, Math.round(rr.x1 * scale));
        const ry1 = Math.min(procH, Math.round(rr.y1 * scale));
        for (let y = ry0; y < ry1; y++) {
          const row = y * procW;
          for (let x = rx0; x < rx1; x++) mask.data[row + x] = 0;
        }
      }

      // 4. Distance Transform → локальные максимумы
      dist = new cv.Mat();
      cv.distanceTransform(mask, dist, cv.DIST_L2, 5);

      // minDist — диаметр камня в пикселях рабочего изображения.
      // Приоритет: stonePx (калибровка линейкой, px исходного фото) → пересчёт в
      // рабочий масштаб; иначе фолбэк sizeDiv (220 XS / 150 S / 100 M / 65 L).
      // Пол 2 px — чтобы фолбэк «XS» не проваливался в 1 px.
      let minDist;
      if (stonePxRaw > 0) {
        minDist = Math.max(2, Math.round(stonePxRaw * scale));
      } else {
        minDist = Math.max(2, Math.round(Math.min(procW, procH) / sizeDiv));
      }
      const ratio = (typeof opts.ratio === 'number' && opts.ratio > 0) ? opts.ratio : this.MIN_RADIUS_RATIO;
      const minRadius = minDist * ratio;
      // Потолок радиуса: при калибровке — до ~2.5 диаметров камня (чтобы не резать
      // крупные камни / макро-снимки), иначе прежний потолок от размера кадра.
      // (без калибровки берём /25 — он отсекает края лотка/тени)
      const maxRadius = stonePxRaw > 0
        ? minDist * 2.5
        : Math.min(procW, procH) / 25;

      kDist = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(minDist, minDist));
      dil = new cv.Mat();
      cv.dilate(dist, dil, kDist);

      // Пики: dist == dil и dist >= minRadius
      peaks = new cv.Mat();
      cv.compare(dist, dil, peaks, cv.CMP_EQ);

      const d = dist.data32F;
      const p = peaks.data;
      const W = procW;

      // 5. HSV для классификации (насыщенность)
      hsv = new cv.Mat();
      cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
      hsvPlanes = new cv.MatVector();
      cv.split(hsv, hsvPlanes);
      const satCh = hsvPlanes.get(1); // S, 0..255

      const lCh = chanL, aCh = chana, bCh = chanb;

      const normDim = Math.min(W, procH);
      // Собираем кандидатов-пики (радиус в пикселях рабочего изображения)
      const candidates = [];
      for (let y = 0; y < procH; y++) {
        for (let x = 0; x < W; x++) {
          const idx = y * W + x;
          if (p[idx] === 0) continue;
          const r = d[idx];
          if (r < minRadius) continue;
          if (r > maxRadius) continue;
          candidates.push({ x, y, r, idx });
        }
      }
      // Greedy NMS (по желанию, opts.minSpacing): сильные пики первыми,
      // дубликаты ближе N × медианного радиуса — вон. По умолчанию ВЫКЛ:
      // на тестовом фото 610 камней он резко режет (610 → 103 при N=1.35,
      // стабильно 240 уже при N=0.3) — текущая детекция уже даёт верный
      // диапазон. Включайте, когда нужно делить плотные слипшиеся кучи.
      candidates.sort((a, b) => b.r - a.r);
      const kept = [];
      if (typeof opts.minSpacing === 'number' && opts.minSpacing > 0) {
        const radii = candidates.map(c => c.r).sort((a, b) => a - b);
        const estRadius = radii.length ? radii[Math.floor(radii.length / 2)] : minDist;
        const spacingPx = opts.minSpacing * estRadius;
        for (const c of candidates) {
          let dup = false;
          for (const k of kept) {
            const dx = c.x - k.x, dy = c.y - k.y;
            if (dx * dx + dy * dy < spacingPx * spacingPx) { dup = true; break; }
          }
          if (!dup) kept.push(c);
        }
      } else {
        for (const c of candidates) kept.push(c);
      }

      const marks = [];
      for (const c of kept) {
        // 5. Классификация: хрома (a-128, b-128) и S
        const idx = c.idx;
        const chroma = Math.sqrt((aCh.data[idx] - 128) ** 2 + (bCh.data[idx] - 128) ** 2);
        const sat = satCh.data[idx];
        const type = (chroma > this.CHROMA_COLOR || sat > 45) ? 'color' : 'clear';

        marks.push({
          fx: c.x / W,
          fy: c.y / procH,
          fr: c.r / normDim,
          type: type,
        });
      }

      // satCh живёт в hsvPlanes — удалится через hsvPlanes.delete()
      return marks;
    } finally {
      // 6. Освобождение памяти (всё, что создали)
      const del = (m) => { try { if (m) m.delete(); } catch (e) {} };
      del(peaks); del(kDist); del(dil); del(dist); del(mask); del(kOpen); del(opened);
      del(bin); del(blur); del(de8); del(mag); del(m1); del(dL); del(da); del(db);
      try { if (hsvPlanes) hsvPlanes.delete(); } catch (e) {}
      del(hsv); del(chanb); del(chana); del(chanL); del(planes);
      del(lab); del(rgb); del(buf); del(srcMat);
    }
  },

  /**
   * Оценка цвета фона: медиана LAB по сетке точек изображения.
   * Углы кадра могут быть НЕ фоном (стол, тень, руки) — поэтому берём
   * равномерную сетку и медиану (устойчив к камням, занимающим <50% площади).
   * Дополнительно для тонких случаев: если медиана почти совпадает со
   * средним по краям — фон ровный, подходит.
   * @returns {{L:number, a:number, b:number}}
   */
  _background(lab, W, H) {
    const Ls = [], As = [], Bs = [];
    const gx = 12, gy = 10;
    for (let i = 0; i < gx; i++) {
      for (let j = 0; j < gy; j++) {
        const x = Math.min(W - 2, Math.max(1, Math.round((i + 0.5) * W / gx)));
        const y = Math.min(H - 2, Math.max(1, Math.round((j + 0.5) * H / gy)));
        const idx = (y * W + x) * 3;
        Ls.push(lab.data[idx]);
        As.push(lab.data[idx + 1]);
        Bs.push(lab.data[idx + 2]);
      }
    }
    const med = (arr) => {
      arr.sort((a, b) => a - b);
      return arr[Math.floor(arr.length / 2)];
    };
    return { L: med(Ls), a: med(As), b: med(Bs) };
  },

  /** |chan - v| в float (для ΔE); Mat 8U → возвращает CV_32F */
  _absDiff(chan, v) {
    const bg = new cv.Mat(chan.rows, chan.cols, cv.CV_8UC1, new cv.Scalar(v));
    const d = new cv.Mat();
    try {
      cv.absdiff(chan, bg, d);
      const f = new cv.Mat();
      d.convertTo(f, cv.CV_32F);
      return f;
    } finally {
      bg.delete();
      d.delete();
    }
  },

  /** Сколько камней в каждом классе (для подписи на экспорте) */
  summarize(marks) {
    let color = 0, clear = 0;
    for (const m of marks) { if (m.type === 'clear') clear++; else color++; }
    return { color, clear, total: color + clear };
  },
};
