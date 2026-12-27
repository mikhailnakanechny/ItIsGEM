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

  // --- Самокалибровка радиуса (plan §3) ---
  // Медианный радиус пиков dist-карты = половина диаметра камня. Используется
  // при ВКЛЮЧЁННОМ NMS (opts.minSpacing) как более честная оценка размера
  // камня, чем медиана радиуса всех кандидатов (включая «пол» minRadius).
  EST_RADIUS_MIN: 2.2,
  EST_RADIUS_MAX_FRAC: 0.06,
  // NMS: пик гасим, если он ближе k × estRadius к уже принятому (k = opts.minSpacing)
  NMS_SPACING: 1.35,

  // Доля площади камня, до которой дырка внутри маски считается «бубликом»
  // и заливается (opts.fillHoles, plan §2)
  HOLE_FRAC: 0.65,

  // Вес локальной светлоты в opts.localBg (plan §2): 0.6 — тень мягче.
  // Хрома сравнивается с глобальным фоном без доп. веса (см. блок localBg).
  LOCAL_W_L: 0.6,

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
   * @param {number} [opts.minSpacing] — ВКЛЮЧАЕТ greedy NMS (план §3): пик гасится,
   *        если он ближе minSpacing × estRadius к уже принятому. По умолчанию ВЫКЛ:
   *        на фото-примере 610 → 103 при 1.35 и 240 при 0.3 (см. комментарий у NMS)
   * @param {boolean} [opts.localBg] — (план §2) вычитание локального фона:
   *        большой GaussianBlur LAB-копии, ΔE с весом хромы 1.4 / яркости 0.6.
   *        По умолчанию ВЫКЛ — на фото-примере даёт ~357 вместо 610.
   * @param {boolean} [opts.fillHoles] — (план §2) заливка маленьких внутренних дырок
   *        маски (RETR_CCOMP, holeArea < 0.65 × площади камня). По умолчанию ВЫКЛ.
   * @param {boolean} [opts.areaFilter] — (план §2) заменить MORPH_OPEN 3×3 на
   *        фильтр компонент по площади (< 5 px). По умолчанию ВЫКЛ.
   * @returns {{fx:number, fy:number, fr:number, type:'clear'|'color'}[]}
   */
  /**
   * Распознать камни на фото.
   * Двухпроходное поведение: если обычный проход не нашёл НИ ОДНОГО камня,
   * пробуем ещё раз с opts.localBg (теневой инвариант: локальная L + глобальная
   * хрома). Это чинит случай «камни лежат на тёмной подложке/столе в светлом
   * кадре»: тёмный блок становится фоновым, а камни на нём — отдельными
   * блобами (замер: 8 камней на тёмном блоке 120px: 0 → 12). На пустой бумаге
   * и на тёмном блоке без камней localBg даёт 0 — ложных меток не появляется.
   * Если камни найдены обычным проходом, второй проход не запускается
   * (счётчики не меняются).
   * @param {HTMLImageElement|HTMLCanvasElement|ImageData} src
   * @param {number} imgW @param {number} imgH
   * @param {object} [opts]
   * @returns {{fx:number, fy:number, fr:number, type:'clear'|'color'}[]}
   */
  detect(src, imgW, imgH, opts) {
    opts = opts || {};
    const marks = this._detectOnce(src, imgW, imgH, opts);
    if (marks.length === 0 && !opts.localBg) {
      const retry = this._detectOnce(src, imgW, imgH, Object.assign({}, opts, { localBg: true }));
      if (retry.length > 0) return retry;
    }
    return marks;
  },

  /**
   * Один проход детекции (см. detect). Возвращает метки обычным путём либо
   * с опт-инами из opts (localBg / fillHoles / areaFilter / minSpacing).
   */
  _detectOnce(src, imgW, imgH, opts) {
    opts = opts || {};
    const sizeDiv = opts.sizeDiv || 100;
    // Калибровка линейкой: диаметр камня в пикселях исходного фото
    const stonePxRaw = (typeof opts.stonePx === 'number' && opts.stonePx > 0) ? opts.stonePx : 0;
    // Опт-ины (по умолчанию — прежний пайплайн, счётчики не меняются)
    const optLocalBg = !!opts.localBg;
    const optFillHoles = !!opts.fillHoles;
    const optAreaFilter = !!opts.areaFilter;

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
    // Опт-ины: локальный фон (план §2)
    let bgBlur = null, bgPlanes = null, bgL = null, bga = null, bgb = null;
    let wL = null, cL = null;
    let mL = null, mLoc = null;
    // Опт-ины: дырки / компоненты (план §2)
    let contours = null, hierarchy = null;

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

      // minDist — диаметр камня в пикселях рабочего изображения (нужен уже
      // раньше для заливки дырок / фильтра площади). Приоритет: stonePx
      // (калибровка линейкой, px исходного фото) → пересчёт в рабочий
      // масштаб; иначе фолбэк sizeDiv (220 XS / 150 S / 100 M / 65 L).
      // Пол 2 px — чтобы фолбэк «XS» не проваливался в 1 px.
      let minDist;
      if (stonePxRaw > 0) {
        minDist = Math.max(2, Math.round(stonePxRaw * scale));
      } else {
        minDist = Math.max(2, Math.round(Math.min(procW, procH) / sizeDiv));
      }

      // 3. ΔE от фона: sqrt(dL² + da² + db²)
      if (optLocalBg) {
        // ---- План §2: локальный фон (тени / неравномерный свет) ----
        // Вместо одной глобальной медианы вычитаем размытую копию LAB:
        // ядро max(41, odd(round(min(W,H)/12))) — «локальная» опора порядка
        // 1/12 кадра; камни на таком масштабе почти не влияют на фон.
        // Веса: хрома 1.4, яркость 0.6 — тень меняет L, а не цвет камня.
        const k = Math.max(41, Math.round(Math.min(procW, procH) / 12));
        const kBg = k % 2 === 0 ? k + 1 : k;
        bgBlur = new cv.Mat();
        cv.GaussianBlur(lab, bgBlur, new cv.Size(kBg, kBg), 0);
        bgPlanes = new cv.MatVector();
        cv.split(bgBlur, bgPlanes);
        bgL = bgPlanes.get(0); bga = bgPlanes.get(1); bgb = bgPlanes.get(2);

        // ТЕНЕВОЙ ИНВАРИАНТ: светлота сравнивается с ЛОКАЛЬНЫМ фоном
        // (||L - blur(L)|| — тень/неравномерный свет не создают перепада),
        // а хрома — с ГЛОБАЛЬНЫМ фоном-медианой (a,b камня не зависят от
        // тени, зато «постоянно» отличают красный/синий от бумаги).
        // Прежний вариант (локальный ΔE целиком, min с глобальным) на
        // синтетике с 12 камнями давал 429 меток вместо 30: локальные
        // отклонения L по всей бумаге пускались в порог. Эта схема
        // сдерживает фон: хрома глобальная (dA/dB — как раньше).
        cL = new cv.Mat();
        cv.absdiff(chanL, bgL, cL);
        wL = new cv.Mat();
        cL.convertTo(wL, cv.CV_32F, this.LOCAL_W_L);
        da = this._absDiff(chana, bg.a);
        db = this._absDiff(chanb, bg.b);
        mL = new cv.Mat(); mLoc = new cv.Mat();
        cv.magnitude(wL, da, mL);
        cv.magnitude(mL, db, mLoc);
        // делить/усиливать хрому не нужно: da, db уже «в своих единицах»
        // (LAB: 1 ед ≈ 1 дE); wL — с весом 0.6, чтобы тень мягче
        de8 = new cv.Mat();
        mLoc.convertTo(de8, cv.CV_8U);
      } else {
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
      }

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
      if (optAreaFilter) {
        // ---- План §2: фильтр по площади вместо MORPH_OPEN ----
        // Морфологическое open(3×3) срезает и маленькие камни в тени (1–2 px
        // по радиусу). Вместо него: close(3×3) + удаление компонент площади
        // < 5 px (пыль) — мелкие камни, прошедшие порог, остаются.
        opened = new cv.Mat();
        bin.copyTo(opened);
        mask = new cv.Mat();
        cv.morphologyEx(opened, mask, cv.MORPH_CLOSE, kOpen);
        const lab8 = new cv.Mat();
        const stats = new cv.Mat();
        const cents = new cv.Mat();
        try {
          const nlab = cv.connectedComponentsWithStats(mask, lab8, stats, cents, 8, cv.CV_32S);
          for (let l = 1; l < nlab; l++) {
            if (stats.data32S[l * stats.cols + cv.CC_STAT_AREA] < 5) {
              const x0 = stats.data32S[l * stats.cols + cv.CC_STAT_LEFT];
              const y0 = stats.data32S[l * stats.cols + cv.CC_STAT_TOP];
              const w0 = stats.data32S[l * stats.cols + cv.CC_STAT_WIDTH];
              const h0 = stats.data32S[l * stats.cols + cv.CC_STAT_HEIGHT];
              for (let y = y0; y < y0 + h0; y++) {
                for (let x = x0; x < x0 + w0; x++) {
                  if (lab8.data32S[y * procW + x] === l) mask.data[y * procW + x] = 0;
                }
              }
            }
          }
        } finally {
          lab8.delete(); stats.delete(); cents.delete();
        }
      } else {
        opened = new cv.Mat();
        cv.morphologyEx(bin, opened, cv.MORPH_OPEN, kOpen);
        mask = new cv.Mat();
        cv.morphologyEx(opened, mask, cv.MORPH_CLOSE, kOpen);
      }

      // ---- План §2: умная заливка дырок (RETR_CCOMP) ----
      // Блик в центре камня делает «бублик»: distance transform видит 2 пика
      // (двойной счёт). Заливаем только МАЛЕНЬКИЕ внутренние дырки
      // (holeArea < 0.65 × area одного камня), большие пустоты внутри колец
      // из слипшихся камней остаются — иначе соседние камни склеятся.
      if (optFillHoles) {
        contours = new cv.MatVector();
        hierarchy = new cv.Mat();
        try {
          cv.findContours(mask, contours, hierarchy, cv.RETR_CCOMP, cv.CHAIN_APPROX_SIMPLE);
          const h = hierarchy.data32S;
          const singleArea = Math.PI * Math.pow(minDist / 2, 2);
          const holeLimit = this.HOLE_FRAC * singleArea;
          for (let i = 0; i < contours.size(); i++) {
            // В CCOMP иерархия: [next, prev, child, parent]; дырка = компонент
            // с родителем (parent != -1) и без собственных детей.
            if (h[i * 4 + 3] === -1) continue;   // внешний контур камня — не дырка
            const c = contours.get(i);
            const area = cv.contourArea(c, false);
            if (area < holeLimit) {
              cv.drawContours(mask, contours, i, new cv.Scalar(255), -1); // -1 = залить
              this._lastHolesFilled = (this._lastHolesFilled || 0) + 1;
            } else {
              this._lastHolesSkipped = (this._lastHolesSkipped || 0) + 1;
            }
            c.delete();
          }
        } finally {
          // contours/hierarchy удаляются в finally функции; тут только не падаем
        }
      }

      // Тёмные объекты у края кадра (деревянный стол/подложка/тень) — не камни.
      // НА sample: 337 пиков у левого края + 85 у правого из 610 — это текстура
      // стола (дерево под бумагой). Признак «мебельного» блоба: компонента
      // маски КАСАЕТСЯ РАМКИ и её средняя L заметно ниже фона (дерево L~48
      // против фона-бумаги L=162).
      // НЕЛЬЗЯ обнулять такой блоб целиком: в тени на real-test-2 лежат
      // настоящие камни (18 шт.) и обнуление тени убивало их (94 → 76).
      // Поэтому блоб помечается (edgeDark), а отбрасывается он ТОЛЬКО если
      // «плотный»: пиков в нём больше, чем площадь/1000. Замер: дерево —
      // 414 пиков / 56890 px ≈ 0.0073 пика/px; тень — 18 / 116876 ≈ 0.00015.
      // Разница ~50×, порог надёжно разделяет: дерево гасится целиком,
      // тень остаётся (камни в тени сохранены: real2 94, third 103).
      let edgeDark = null;
      const bgLum = (bg && bg.L > 0) ? bg.L : 255;
      {
        try {
          const labCC = new cv.Mat(), stCC = new cv.Mat(), ctCC = new cv.Mat();
          const nCC = cv.connectedComponentsWithStats(mask, labCC, stCC, ctCC, 8, cv.CV_32S);
          const frameA = procW * procH;
          const darkLabels = [];
          for (let l = 1; l < nCC; l++) {
            const x0 = stCC.data32S[l * stCC.cols + cv.CC_STAT_LEFT];
            const y0 = stCC.data32S[l * stCC.cols + cv.CC_STAT_TOP];
            const w0 = stCC.data32S[l * stCC.cols + cv.CC_STAT_WIDTH];
            const h0 = stCC.data32S[l * stCC.cols + cv.CC_STAT_HEIGHT];
            const area = stCC.data32S[l * stCC.cols + cv.CC_STAT_AREA];
            const touches = x0 <= 0 || y0 <= 0 || x0 + w0 >= procW || y0 + h0 >= procH;
            if (!touches || area < frameA * 0.002) continue;
            let sL = 0, cnt = 0;
            for (let y = y0; y < y0 + h0; y++) {
              for (let x = x0; x < x0 + w0; x++) {
                if (labCC.data32S[y * procW + x] === l) { sL += chanL.data[y * procW + x]; cnt++; }
              }
            }
            const meanL = cnt > 0 ? sL / cnt : 255;
            if (meanL < bgLum * 0.75) darkLabels.push(l);
          }
          if (darkLabels.length) {
            // edgeDark: 0 = обычный пиксель; иначе индекс блоба+1 (для подсчёта
            // «пиков на блоб» — см. фильтр ниже)
            edgeDark = new Int32Array(procW * procH);
            const idxOf = new Map();
            darkLabels.forEach((l, k) => idxOf.set(l, k + 1));
            for (let i = 0; i < procW * procH; i++) {
              const l = labCC.data32S[i];
              if (l > 0 && idxOf.has(l)) edgeDark[i] = idxOf.get(l);
            }
            // площади тёмных блобов — нужны плотностному фильтру ниже
            // (хранятся на this, т.к. считаются раньше фильтра пиков)
            this._edgeDarkAreas = darkLabels.map(l => stCC.data32S[l * stCC.cols + cv.CC_STAT_AREA]);
          }
          labCC.delete(); stCC.delete(); ctCC.delete();
        } catch (e) { /* не критично */ }
      }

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

      // minDist посчитан выше (до морфологии — нужен для дырок/площади)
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
      let candArr = candidates;
      if (edgeDark) {
        // Тёмные краевые блобы — это мебель (стол/подложка/тень), а не камни.
        // Различаем «текстуру стола» и «тень с камнями» по ПЛОТНОСТИ ПИКОВ
        // на площадь блоба (замерено):
        //   • дерево (sample): 414 пика / 56890 px ≈ 0.0073 пика/px;
        //   • тень (real-test-2): 18 пиков / 116876 px ≈ 0.00015 пика/px.
        // Разница ~50×. Если в блобе пиков больше, чем площадь/1000 — это
        // текстура (мебель); такой блоб гасим целиком (все его пики).
        // Иначе (тень) пики остаются — камни в тени не теряются.
        const perBlob = new Map();
        for (const c of candidates) {
          const lbl = edgeDark[c.idx];
          if (lbl) perBlob.set(lbl, (perBlob.get(lbl) || 0) + 1);
        }
        const dropBlobs = new Set();
        const areas = this._edgeDarkAreas || [];
        for (const [lbl, cnt] of perBlob) {
          const area = areas[lbl - 1] || 0;
          if (cnt > Math.max(8, area / 1000)) dropBlobs.add(lbl);
        }
        candArr = candidates.filter(c => {
          const lbl = edgeDark[c.idx];
          if (!lbl) return true;           // вне тёмных блобов — как было
          return !dropBlobs.has(lbl);       // текстура стола — вон; тень — оставить
        });
        this._lastEdgeDropped = dropBlobs.size;
      }

      // Greedy NMS (по желанию, opts.minSpacing): сильные пики первыми,
      // дубликаты ближе N × estRadius — вон. По умолчанию ВЫКЛ:
      // на тестовом фото 610 камней он резко режет (610 → 103 при N=1.35,
      // 240 при N=0.3) — текущая детекция уже даёт верный диапазон.
      // Включайте, когда нужно делить плотные слипшиеся кучи.
      // Самокалибровка радиуса (план §3): estRadius = медианная «высота хребта»
      // dist в пиках (локальные максимумы distance transform) — это честная
      // половина диаметра камня, а не медиана радиуса случайных кандидатов
      // (туда попадает «пол» minRadius и шум). Клэмп [2.2, 0.06·min(W,H)].
      candArr.sort((a, b) => b.r - a.r);
      const kept = [];
      if (typeof opts.minSpacing === 'number' && opts.minSpacing > 0) {
        const spacingK = opts.minSpacing;
        const estRadius = this._estRadius(candArr, Math.min(procW, procH));
        const spacingPx = spacingK * estRadius;
        this._lastEstRadius = estRadius;
        this._lastSpacingPx = spacingPx;
        for (const c of candArr) {
          let dup = false;
          for (let j = 0; j < kept.length; j++) {
            const o = kept[j];
            const dx = c.x - o.x, dy = c.y - o.y;
            if (dx * dx + dy * dy < spacingPx * spacingPx) { dup = true; break; }
          }
          if (!dup) kept.push(c);
        }
      } else {
        for (const c of candArr) kept.push(c);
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
      // опт-ины: локальный фон
      del(mL); del(mLoc);
      del(wL); del(cL);
      del(bgL); del(bga); del(bgb);
      try { if (bgPlanes) bgPlanes.delete(); } catch (e) {}
      del(bgBlur);
      // опт-ины: контуры дырок
      try { if (contours) contours.delete(); } catch (e) {}
      del(hierarchy);
      try { if (hsvPlanes) hsvPlanes.delete(); } catch (e) {}
      del(hsv); del(chanb); del(chana); del(chanL); del(planes);
      del(lab); del(rgb); del(buf); del(srcMat);
    }
  },

  /**
   * Самокалибровка радиуса камня (план §3): медианная высота хребта distance
   * transform в локальных максимумах. Клэмп [2.2, 0.06·min(W,H)] — снизу
   * чтобы 1–2-пиксельные пики не схлопывали NMS, сверху чтобы «стена»/стол
   * не растягивала шаг на пол-кадра.
   * @param {{r:number}[]} candidates — пики (уже отфильтрованные по min/max радиусу)
   * @param {number} normDim — min(procW, procH)
   * @returns {number} радиус в пикселях рабочего изображения
   */
  _estRadius(candidates, normDim) {
    const radii = candidates.map(c => c.r).sort((a, b) => a - b);
    const med = radii.length ? radii[Math.floor(radii.length / 2)] : 0;
    const lo = this.EST_RADIUS_MIN;
    const hi = Math.max(lo, normDim * this.EST_RADIUS_MAX_FRAC);
    return Math.min(hi, Math.max(lo, med || lo));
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
