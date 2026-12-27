/* ============================================
   app.js — Точка входа ItIsGEM
   ============================================ */

const App = {
  init() {
    // Инициализация модулей
    Counter.init();
    Camera.init();
    Canvas.init();

    // Кнопки тулбара
    document.getElementById('btn-reset').addEventListener('click', () => {
      if (!Counter.hasMarks()) return;
      if (!confirm('Сбросить все метки?')) return;
      Counter.reset(); // → counter:changed → Canvas.redraw()
      Toast.show('🧹 Сброшено');
    });

    // Кнопка «Подсчёт» — сохраняет замер и показывает итог
    document.getElementById('btn-calc').addEventListener('click', () => {
      const c = Counter.getCounts();
      if (c.total === 0) {
        Toast.show('⚠️ Нет отмеченных камней');
        return;
      }
      Storage.save(c);
      Toast.show(`📊 Итого: ◇${c.clear} бесцветных + ◆${c.color} цветных = Σ${c.total}`);
    });

    // Кнопка «Авто» — OpenCV.js распознавание
    document.getElementById('btn-auto').addEventListener('click', () => {
      this._runAutoDetect();
    });

    // Слайдер «Stone Size» (XS/S/M/L) — подсказка детектору, какой размер камня
    const sizeSlider = document.getElementById('stone-size');
    if (sizeSlider) {
      sizeSlider.addEventListener('input', () => this._updateSizeLabel());
      this._updateSizeLabel();
    }

    // Кнопка «Линейка» — калибровка масштаба (2 тапа по рискам)
    const rulerBtn = document.getElementById('btn-ruler');
    if (rulerBtn) {
      rulerBtn.addEventListener('click', () => this._startRuler());
    }
    const rulerClear = document.getElementById('btn-ruler-clear');
    if (rulerClear) {
      rulerClear.addEventListener('click', () => {
        if (typeof Ruler !== 'undefined') Ruler.clearCalibration();
        Canvas.rulerMode = false;
        Canvas._rulerFirst = null;
        this._updateRulerInfo();
        Canvas.redraw();
        Toast.show('📏 Калибровка снята');
      });
    }
    document.addEventListener('ruler:calibrated', () => this._updateRulerInfo());

    // Кнопка «Номера» — показать/скрыть номера меток (в плотной куче они мешают)
    const labelsBtn = document.getElementById('btn-labels');
    if (labelsBtn) {
      labelsBtn.addEventListener('click', () => {
        Canvas.showLabels = Canvas.showLabels === false ? true : false;
        labelsBtn.classList.toggle('labels-off', Canvas.showLabels === false);
        labelsBtn.textContent = Canvas.showLabels === false ? '🏷 Номера выкл' : '🏷 Номера';
        Canvas.redraw();
      });
    }

    // Кнопка «Проверка» — подсветка подозрительных меток (выбросов)
    // жёлтым пунктирным кольцом
    const outliersBtn = document.getElementById('btn-outliers');
    if (outliersBtn) {
      outliersBtn.addEventListener('click', () => {
        Canvas.showOutliers = Canvas.showOutliers === false ? true : false;
        outliersBtn.classList.toggle('labels-off', Canvas.showOutliers === false);
        outliersBtn.textContent = Canvas.showOutliers === false ? '❓ Проверка выкл' : '❓ Проверка';
        Canvas.redraw();
      });
    }

    // Индикатор зума (тап по «🔍 2.0×») — сбросить масштаб
    const zoomHint = document.getElementById('zoom-hint');
    if (zoomHint) {
      zoomHint.addEventListener('click', () => {
        Canvas.resetZoom();
        Canvas.redraw();
      });
    }

    // Кнопка «Область» — рамка ROI для авто-распознавания (без неё — всё фото)
    const roiBtn = document.getElementById('btn-roi');
    if (roiBtn) {
      roiBtn.addEventListener('click', () => this.toggleRoiMode());
    }
    const roiClear = document.getElementById('btn-roi-clear');
    if (roiClear) {
      roiClear.addEventListener('click', () => this.clearRoi());
    }
    const roiZoom = document.getElementById('btn-roi-zoom');
    if (roiZoom) {
      roiZoom.addEventListener('click', () => this.zoomToRoi());
    }
    // Отмена рисования рамки (Esc), как у модалок
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.roiMode) {
        this.roiMode = false;
        Canvas.roiMode = false;
        Canvas._roiFirst = null;
        this.updateRoiUI();
        Canvas.redraw();
      }
    });

    // Кнопка «Тайлы» — плотные кучи: 2×2 плитки (опционально)
    const tilesBtn = document.getElementById('btn-tiles');
    if (tilesBtn) {
      tilesBtn.addEventListener('click', () => this.toggleTiles());
    }
    const shadowsBtn = document.getElementById('btn-shadows');
    if (shadowsBtn) {
      shadowsBtn.addEventListener('click', () => this.toggleShadows());
    }

    // Рамка ROI дорисована на канвасе → принять её и обновить кнопки
    document.addEventListener('roi:changed', (e) => {
      this.setRoi(e && e.detail ? e.detail.roi : null);
      Toast.show('✂️ Область задана — «Авто» считает только внутри неё');
    });
    // Новое фото / возврат к камере → ROI от прошлого кадра не годится
    document.addEventListener('photo:changed', () => {
      if (this.roi || this.roiMode) this.clearRoi(true);
    });

    // Кнопка «Контуры» — изображение с отмеченными камнями
    document.getElementById('btn-export').addEventListener('click', () => {
      this._openExport();
    });

    document.getElementById('btn-history').addEventListener('click', () => {
      this._openHistory();
    });

    // Модалка результата
    document.getElementById('btn-close-export').addEventListener('click', () => {
      this._closeExport();
    });
    document.querySelector('#export-modal .modal-backdrop').addEventListener('click', () => {
      this._closeExport();
    });
    document.getElementById('btn-download').addEventListener('click', () => {
      this._downloadExport();
    });
    document.getElementById('btn-share').addEventListener('click', () => {
      this._shareExport();
    });

    // Кнопка «Контуры» активна, когда есть метки
    document.addEventListener('counter:changed', (e) => {
      document.getElementById('btn-export').disabled = !e.detail.hasMarks;
    });

    // Модалка истории
    document.getElementById('btn-close-history').addEventListener('click', () => {
      this._closeHistory();
    });
    document.getElementById('btn-clear-history').addEventListener('click', () => {
      if (!confirm('Удалить всю историю замеров?')) return;
      Storage.clear();
      this._renderHistory();
      Toast.show('🗑 История очищена');
    });
    document.querySelector('#history-modal .modal-backdrop').addEventListener('click', () => {
      this._closeHistory();
    });

    // Escape закрывает модалку (только когда она открыта)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!document.getElementById('history-modal').classList.contains('hidden')) this._closeHistory();
        if (!document.getElementById('export-modal').classList.contains('hidden')) this._closeExport();
      }
    });

    // Сохранение замера: долгий тап по кнопке «Снять» когда есть метки
    // Или кнопка появляется после снимка
    this._setupSaveButton();

    // Запуск камеры
    Camera.start();

    // Регистрация Service Worker
    this._setupServiceWorker();
  },

  /**
   * Service Worker: регистрация + авто-обновление.
   *  • updateViaCache: 'none' — GitHub Pages отдаёт sw.js с Cache-Control
   *    max-age=600; без этого браузер до 10 минут не проверяет новый sw.js.
   *  • controllerchange — новый SW активировался (skipWaiting + clients.claim);
   *    перезагружаем страницу ОДИН раз (guard в sessionStorage), чтобы
   *    пользователь сразу видел новую версию, а не смесь старого HTML и
   *    нового JS.
   *  • Первичная установка (контроллера ещё не было) — НЕ reload: событие
   *    срабатывает и после clients.claim().
   */
  _setupServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        try { setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000); } catch (e) {}
      })
      .catch(() => {});

    // Первый заход: контроллера ещё нет. controllerchange сработает после
    // clients.claim() — это НЕ обновление, страницу перезагружать не нужно.
    // Запоминаем, был ли контроллер до события.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      let done = false;
      try { done = sessionStorage.getItem('itisgem_sw_reloaded') === '1'; } catch (e) {}
      if (!this._swShouldReload(hadController, done)) return;
      try { sessionStorage.setItem('itisgem_sw_reloaded', '1'); } catch (e) {}
      if (typeof Toast !== 'undefined') Toast.show('🔄 Обновлено — перезагрузка…');
      setTimeout(() => location.reload(), 600);
    });
  },

  /**
   * Нужно ли перезагрузить страницу при controllerchange.
   * Вынесено для теста (tests/detect/sw-update.html).
   * @param {boolean} hadController — контроллер был до события (не первый заход)
   * @param {boolean} alreadyReloaded — в этой сессии уже перезагружались
   * @returns {boolean}
   */
  _swShouldReload(hadController, alreadyReloaded) {
    return !!hadController && !alreadyReloaded;
  },

  /* ---------- История ---------- */
  _openHistory() {
    this._renderHistory();
    document.getElementById('history-modal').classList.remove('hidden');
  },
  _closeHistory() {
    document.getElementById('history-modal').classList.add('hidden');
  },
  _renderHistory() {
    const list = document.getElementById('history-list');
    const history = Storage.getAll();
    if (history.length === 0) {
      list.innerHTML = '<p class="empty-history">Пока нет сохранённых замеров</p>';
      return;
    }
    list.innerHTML = history.map(e => `
      <div class="history-item">
        <div>
          <div class="date">${e.date}</div>
        </div>
        <div class="counts">
          <span style="color:#4fc3f7">◇ ${e.clear}</span>
          <span style="color:#ff6e9f">◆ ${e.color}</span>
          <span style="color:#7c5cff">Σ ${e.total}</span>
        </div>
      </div>
    `).join('');
  },

  /* ---------- Экспорт картинки с контурами ---------- */
  _openExport() {
    if (!Counter.hasMarks()) {
      Toast.show('⚠️ Нет отмеченных камней');
      return;
    }
    const canvasEl = Canvas.exportImage({ showOutliers: Canvas.showOutliers !== false });
    if (!canvasEl) {
      Toast.show('⚠️ Сначала сделайте снимок');
      return;
    }
    this._exportCanvas = canvasEl;
    this._exportBlob = null;
    document.getElementById('export-img').src = canvasEl.toDataURL('image/jpeg', 0.92);
    document.getElementById('export-modal').classList.remove('hidden');
  },

  _closeExport() {
    document.getElementById('export-modal').classList.add('hidden');
  },

  /** Собрать Blob из результата (кешируется) */
  _exportBlobReady() {
    if (!this._exportCanvas) return Promise.resolve(null);
    if (this._exportBlob) return Promise.resolve(this._exportBlob);
    return new Promise((resolve) => {
      this._exportCanvas.toBlob((blob) => {
        this._exportBlob = blob;
        resolve(blob);
      }, 'image/jpeg', 0.92);
    });
  },

  _exportFileName() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `itisgem_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.jpg`;
  },

  async _downloadExport() {
    const blob = await this._exportBlobReady();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = this._exportFileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    Toast.show('⬇ Изображение сохранено');
  },

  async _shareExport() {
    const blob = await this._exportBlobReady();
    if (!blob) return;
    const file = new File([blob], this._exportFileName(), { type: 'image/jpeg' });
    const c = Counter.getCounts();
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: 'ItIsGEM — счётчик камней',
          text: `◇ ${c.clear} бесцветных + ◆ ${c.color} цветных = Σ ${c.total}`,
        });
      } else {
        await this._downloadExport();
      }
    } catch (err) {
      // Пользователь отменил share — не ошибка
      if (err && err.name !== 'AbortError') {
        console.error('Share error:', err);
        Toast.show('⚠️ Не удалось поделиться');
      }
    }
  },

  /* ---------- Калибровка по линейке ---------- */
  _startRuler() {
    if (!Camera.hasPhoto) {
      Toast.show('⚠️ Сначала сделайте снимок');
      return;
    }
    // Повторное нажатие во время калибровки — выйти из режима
    if (Canvas.rulerMode) {
      Canvas.rulerMode = false;
      Canvas._rulerFirst = null;
      Toast.show('📏 Калибровка отменена');
      Canvas.redraw();
      return;
    }
    // Не сбрасываем прежнюю калибровку заранее: если пользователь передумает
    // после первого тапа, старая px/мм останется. Сбросим только при успехе
    // (новые точки перезапишут p1/p2 через Ruler.setPoints).
    Canvas.rulerMode = true;
    Canvas._rulerFirst = null;
    // Взаимоисключение с рисованием рамки ROI (тап должен идти в линейку)
    if (this.roiMode || Canvas.roiMode) {
      this.roiMode = false;
      Canvas.roiMode = false;
      Canvas._roiFirst = null;
      this.updateRoiUI();
    }
    Toast.show('📏 Отметьте два деления линейки (0 и 50 мм)');
    Canvas.redraw();
  },

  _updateRulerInfo() {
    const el = document.getElementById('ruler-info');
    const clearBtn = document.getElementById('btn-ruler-clear');
    if (!el) return;
    const on = typeof Ruler !== 'undefined' && Ruler.isCalibrated();
    if (on) {
      el.textContent = '📏 ' + Ruler.pxPerMm.toFixed(2) + ' px/мм';
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
    if (clearBtn) clearBtn.classList.toggle('hidden', !on);
  },

  /* ---------- Размер камня (подсказка детектору) ---------- */
  // Значения слайдера: 0=XS, 1=S, 2=M, 3=L → делитель min(W,H)
  _sizeDivisors: [220, 150, 100, 65],
  _sizeLabels: ['XS', 'S', 'M', 'L'],

  _sizeIndex() {
    const el = document.getElementById('stone-size');
    if (!el) return 2; // по умолчанию M
    const i = parseInt(el.value, 10);
    return (i >= 0 && i < this._sizeDivisors.length) ? i : 2;
  },

  _getSizeDiv() {
    return this._sizeDivisors[this._sizeIndex()];
  },

  _updateSizeLabel() {
    const el = document.getElementById('stone-size-label');
    if (el) el.textContent = this._sizeLabels[this._sizeIndex()];
  },

  /* ---------- Авто-распознавание ---------- */

  // Область интереса (ROI) для авто-распознавания, в долях фото 0..1
  // { fx0, fy0, fx1, fy1 } — пользователь рисует рамку на канвасе и
  // авто-детекция считает камни только внутри неё (края/пальцы/лишние
  // кучки отсекаются). null = всё фото (базовое поведение не меняется).
  roi: null,

  // Режим рисования рамки ROI на канвасе
  roiMode: false,

  // Режим тайлов (опционально): детекция плотных куч 2×2 плитками
  // в натуральном разрешении с глобальным NMS. По умолчанию ВЫКЛ —
  // базовый путь детекции не меняется.
  tiled: false,

  // Локальный фон (камни на тёмной подложке/в тени): opts.localBg.
  // По умолчанию ВЫКЛ: на пустом кадре (стол+текстура+тень) даёт тысячи
  // ложных меток, поэтому только ручное включение.
  shadows: false,

  /** Включить/выключить локальный фон (кнопка «🌓 Тени») */
  toggleShadows() {
    this.shadows = !this.shadows;
    const btn = document.getElementById('btn-shadows');
    if (btn) {
      btn.classList.toggle('shadows-on', this.shadows);
      btn.textContent = this.shadows ? '🌓 Тени вкл' : '🌓 Тени';
    }
    Toast.show(this.shadows
      ? '🌓 Тени вкл: локальный фон (камни на тёмной подложке)'
      : '🌓 Тени выкл: обычный фон');
    return this.shadows;
  },

  /** Включить/выключить тайловую детекцию (кнопка «🔍 Тайлы») */
  toggleTiles() {
    this.tiled = !this.tiled;
    const btn = document.getElementById('btn-tiles');
    if (btn) {
      btn.classList.toggle('tiles-on', this.tiled);
      btn.textContent = this.tiled ? '🔍 Тайлы вкл' : '🔍 Тайлы';
    }
    Toast.show(this.tiled
      ? '🔍 Тайлы вкл: плотные кучи ищутся плитками 2×2'
      : '🔍 Тайлы выкл: обычная детекция');
    return this.tiled;
  },

  /**
   * Включить/выключить режим рамки ROI. Пока режим включён, канвас
   * перехватывает тапы: первый тап — угол рамки, второй — второй угол.
   * Повторное нажатие кнопки выходит из режима, не сбрасывая рамку.
   */
  toggleRoiMode() {
    if (!Camera.hasPhoto) {
      Toast.show('⚠️ Сначала сделайте снимок');
      return;
    }
    if (this.roiMode) {
      this.roiMode = false;
      Canvas.roiMode = false;
      Canvas._roiFirst = null;
      Toast.show('✂️ Режим рамки выключен');
    } else {
      this.roiMode = true;
      Canvas.roiMode = true;
      Canvas._roiFirst = null;
      // Взаимоисключение с калибровкой по линейке
      Canvas.rulerMode = false;
      Canvas._rulerFirst = null;
      Toast.show('✂️ Отметьте первым тапом угол рамки');
    }
    this.updateRoiUI();
    Canvas.redraw();
  },

  /** Снять ROI (кнопка «✕») — вернуться к детекции по всему фото */
  clearRoi(silent) {
    this.roi = null;
    Canvas.roi = null;
    Canvas._roiFirst = null;
    this.roiMode = false;
    Canvas.roiMode = false;
    this.updateRoiUI();
    // Если вид приближали к области (zoomToRect) — вернуть вписанный вид,
    // иначе после снятия рамки пользователь остаётся в зуме без ориентира.
    if (Canvas.zoom > 1) Canvas.resetZoom();
    Canvas.redraw();
    if (!silent) Toast.show('✂️ Область сброшена');
  },

  /** Состояние рамки ROI (по handleRoiTap из canvas.js) */
  setRoi(rect) {
    this.roi = rect || null;
    Canvas.roi = this.roi;
    Canvas._roiFirst = null;
    // Рамка дорисована → режим рисования закончен
    this.roiMode = false;
    Canvas.roiMode = false;
    this.updateRoiUI();
    Canvas.redraw();
    // Сразу приближаем к области — «осмотреть выделенный участок»
    if (this.roi) {
      try { Canvas.zoomToRect(this.roi); } catch (e) { /* зум не критичен */ }
    }
  },

  /** Приблизить канвас к рамке ROI (осмотреть область) */
  zoomToRoi() {
    if (!this.roi) { Toast.show('✂️ Сначала выберите область'); return; }
    const ok = Canvas.zoomToRect(this.roi);
    Toast.show(ok ? '🔍 Приближено к области' : '✂️ Область почти весь кадр — без зума');
  },

  /** Обновить подписи кнопок ROI и флаг «идёт рисование» */
  updateRoiUI() {
    const btn = document.getElementById('btn-roi');
    const clearBtn = document.getElementById('btn-roi-clear');
    if (btn) {
      btn.classList.toggle('roi-on', this.roiMode);
      btn.classList.toggle('roi-set', !!this.roi && !this.roiMode);
      btn.textContent = this.roiMode ? '✂️ Рамка…' : (this.roi ? '✂️ Область ✓' : '✂️ Область');
    }
    if (clearBtn) clearBtn.classList.toggle('hidden', !this.roi);
    const zoomBtn = document.getElementById('btn-roi-zoom');
    if (zoomBtn) zoomBtn.classList.toggle('hidden', !this.roi);
  },

  /**
   * Прямоугольник ROI в пикселях фото (целые, внутри фото) или null.
   * @param {{fx0,fy0,fx1,fy1}} roi — доли фото 0..1
   * @param {number} W @param {number} H — размеры фото
   */
  roiToPx(roi, W, H) {
    if (!roi) return null;
    const x0 = Math.max(0, Math.min(W - 1, Math.round(roi.fx0 * W)));
    const y0 = Math.max(0, Math.min(H - 1, Math.round(roi.fy0 * H)));
    const x1 = Math.max(x0 + 1, Math.min(W, Math.round(roi.fx1 * W)));
    const y1 = Math.max(y0 + 1, Math.min(H, Math.round(roi.fy1 * H)));
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  },

  /**
   * Пересчёт координат из ROI-кропа обратно в доли полного фото.
   * Детектор на кропе возвращает fx/fy в долях кропа и fr в долях
   * min(кропа). В полном фото: X = x0 + fx * w, Y = y0 + fy * h,
   * R = fr * min(w,h). Поэтому:
   *   fx = (x0 + fx * w) / W
   *   fy = (y0 + fy * h) / H
   *   fr = fr * min(w, h) / min(W, H)
   * @param {{fx,fy,fr,type}}[] marks — метки в координатах кропа
   * @param {{x0,y0,w,h}} px — кроп в пикселях фото
   * @param {number} W @param {number} H — размеры полного фото
   */
  remapRoiMarks(marks, px, W, H) {
    if (!px || !marks) return marks || [];
    const minCrop = Math.min(px.w, px.h);
    const minFull = Math.min(W, H);
    return marks.map(m => ({
      fx: (px.x0 + m.fx * px.w) / W,
      fy: (px.y0 + m.fy * px.h) / H,
      fr: m.fr * minCrop / minFull,
      type: m.type,
    }));
  },

  /**
   * Слить метки из перекрывающихся тайлов (глобальный NMS).
   * Метки в координатах полного фото (доли). Один и тот же камень,
   * попавший в 2 тайла, даёт 2 почти совпадающие метки — оставляем ту,
   * что ближе к центру своего тайла (у края тайла подавление краевой
   * полосы 3% и границы искажают результат), остальные ближе D — вон.
   *
   * Порог подобран по замерам на фото-примере: дубли между тайлами
   * лежат в расстоянии до ~1.0×радиуса (медиана 0.5r, p90 ~1r), при
   * 0.5r слияние слишком злое (42 метки из 223 на калиброванном фото),
   * при 1.0r — 603 против базовых 610 (sizeDiv-путь). По умолчанию 1.0.
   *
   * @param {Array} marks — {fx,fy,fr,type,_edgeDist}
   *        _edgeDist — насколько метка далека от края тайла (больше = лучше)
   * @param {number} [k] — радиус дубля в долях радиуса метки (по умолчанию 1.0)
   * @returns {Array} — без служебных полей
   */
  mergeTiledMarks(marks, k) {
    const factor = (k != null && k > 0) ? k : 1.0;
    const arr = (marks || []).map(m => ({
      fx: m.fx, fy: m.fy, fr: m.fr || 0, type: m.type,
      _ed: m._edgeDist != null ? m._edgeDist : 0,
    }));
    // Сначала самые «центральные» (не у края тайла), затем по радиусу
    arr.sort((a, b) => {
      if (a._ed !== b._ed) return a._ed - b._ed;
      return (b.fr || 0) - (a.fr || 0);
    });
    const kept = [];
    for (const c of arr) {
      let dup = false;
      for (const kk of kept) {
        const dx = c.fx - kk.fx, dy = c.fy - kk.fy;
        const r = factor * Math.min(c.fr || 0, kk.fr || 0);
        if (dx * dx + dy * dy <= r * r) { dup = true; break; }
      }
      if (!dup) kept.push({ fx: c.fx, fy: c.fy, fr: c.fr, type: c.type });
    }
    return kept;
  },

  /**
   * Тайловая детекция плотной кучи: 2×2 плитки с перекрытием 15%, каждая
   * детектится в НАТУРАЛЬНОМ разрешении (детектор сам уменьшает до
   * MAX_SIDE=1024), затем координаты пересчитываются на полное фото
   * и сливаются (глобальный NMS, см. mergeTiledMarks).
   *
   * Опции (sizeDiv / stonePx / rulerRect) передаются в каждую плитку
   * как есть: stonePx задан в пикселях ИСХОДНОГО фото, а плитка —
   * вырезка 1:1, поэтому масштаб совпадает с полным фото (детектор
   * домножает на свой внутренний scale, который для плитки 753px = 1).
   * «Тайлы» — строго opt-in и НЕ требуют калибровки: работают и по
   * sizeDiv; но если вызваны с калибровкой, используют её stonePx.
   * ROI (px) — только ФИЛЬТР выходных меток: плитки режутся по полному
   * фото (резать по ROI нельзя — фон плотной вырезки ломает порог).
   *
   * @param {object|null} [px] — ROI в пикселях фото (фильтр результата)
   * @param {number} [k] — радиус дубля в долях радиуса (см. mergeTiledMarks)
   * @returns {{marks:Array, tiles:number}}
   */
  _detectTiled(img, W, H, opts, px, k) {
    // Тайлы режем по ПОЛНОМУ фото — 2×2 с перекрытием 15%. (Резать по ROI
    // нельзя: плотная вырезка ломает оценку фона, как и кроп в detectAll.)
    // ROI применяется фильтром к уже слитым меткам.
    const base = { x0: 0, y0: 0, w: W, h: H };
    const overlap = 0.15;
    const n = 2;
    const tw = Math.round((base.w / n) / (1 - overlap));
    const th = Math.round((base.h / n) / (1 - overlap));
    const minFull = Math.min(W, H);
    const all = [];
    let tiles = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const tx = Math.min(base.w - tw, Math.round(i * tw * (1 - overlap)));
        const ty = Math.min(base.h - th, Math.round(j * th * (1 - overlap)));
        const tilePx = { x0: base.x0 + tx, y0: base.y0 + ty, w: Math.min(tw, base.w - tx), h: Math.min(th, base.h - ty) };
        if (tilePx.w < 8 || tilePx.h < 8) continue;
        const crop = document.createElement('canvas');
        crop.width = tilePx.w;
        crop.height = tilePx.h;
        const cctx = crop.getContext('2d');
        cctx.drawImage(img, tilePx.x0, tilePx.y0, tilePx.w, tilePx.h, 0, 0, tilePx.w, tilePx.h);
        const tileOpts = Object.assign({}, opts);
        // Линейку в тайле исключаем только если она в этом тайле
        if (opts && opts.rulerRect) {
          const rr = opts.rulerRect;
          const ix0 = Math.max(rr.x0, tilePx.x0), iy0 = Math.max(rr.y0, tilePx.y0);
          const ix1 = Math.min(rr.x1, tilePx.x0 + tilePx.w), iy1 = Math.min(rr.y1, tilePx.y0 + tilePx.h);
          if (ix1 > ix0 && iy1 > iy0) {
            tileOpts.rulerRect = { x0: ix0 - tilePx.x0, y0: iy0 - tilePx.y0, x1: ix1 - tilePx.x0, y1: iy1 - tilePx.y0 };
          } else {
            delete tileOpts.rulerRect;
          }
        } else {
          delete tileOpts.rulerRect;
        }
        let tm = [];
        try { tm = Detector.detect(crop, tilePx.w, tilePx.h, tileOpts); } catch (e) { tm = []; }
        tiles++;
        const minTile = Math.min(tilePx.w, tilePx.h);
        // Приоритет при слиянии — метки ближе к центру тайла (_edgeDist)
        for (const m of tm) {
          const gx = tilePx.x0 + m.fx * tilePx.w;
          const gy = tilePx.y0 + m.fy * tilePx.h;
          const distEdge = Math.min(
            m.fx * tilePx.w, (1 - m.fx) * tilePx.w,
            m.fy * tilePx.h, (1 - m.fy) * tilePx.h
          ) / minTile;
          all.push({
            fx: gx / W, fy: gy / H,
            fr: m.fr * minTile / minFull,
            type: m.type,
            _edgeDist: -distEdge, // больше = ближе к центру тайла
          });
        }
      }
    }
    let merged = this.mergeTiledMarks(all, k);
    // ROI + тайлы: плитки режем по полному фото (фон/порог согласованы),
    // а на выходе оставляем только метки внутри рамки — как в detectAll.
    if (px) {
      const eps = 1e-6;
      const rx0 = px.x0 / W, ry0 = px.y0 / H, rx1 = px.x1 / W, ry1 = px.y1 / H;
      merged = merged.filter(m => m.fx >= rx0 - eps && m.fx <= rx1 + eps && m.fy >= ry0 - eps && m.fy <= ry1 + eps);
    }
    return { marks: merged, tiles };
  },

  /**
   * Один запуск детекции по полному фото (или ROI), с тайлами/без.
   * Используется и в _runAutoDetect, и в тестах.
   * @param {HTMLImageElement} img
   * @param {number} W @param {number} H
   * @param {object} opts — sizeDiv/rulerRect/stonePx
   * @param {object|null} roi — {fx0,fy0,fx1,fy1}
   * @param {boolean} tiled
   * @returns {{marks:Array, tiles:number}}
   */
  detectAll(img, W, H, opts, roi, tiled) {
    // «🌓 Тени»: локальный фон (камни на тёмной подложке). Только по кнопке.
    if (this.shadows) opts = Object.assign({}, opts, { localBg: true });
    const px = roi ? this.roiToPx(roi, W, H) : null;
    if (tiled) {
      return this._detectTiled(img, W, H, opts, px);
    }
    if (px) {
      // ROI: детектим ВСЁ фото (фон/порог считаются на полном кадре — это
      // важно!) и оставляем только метки внутри рамки. Кроп-вариант
      // (Detector.detect по вырезке + remapRoiMarks) на замерах врёт:
      // фон в плотной вырезке = цвет камней → порог Otsu 45 вместо 58 и
      // 559 «камней» вместо 174 внутри той же рамки (полный кадр, фильтр).
      // Поэтому кроп не используем; remapRoiMarks остаётся как unit-утилита.
      const all = Detector.detect(img, W, H, opts);
      const eps = 1e-6;
      const inRoi = all.filter(m =>
        m.fx >= roi.fx0 - eps && m.fx <= roi.fx1 + eps &&
        m.fy >= roi.fy0 - eps && m.fy <= roi.fy1 + eps);
      return { marks: inRoi, tiles: 1 };
    }
    return { marks: Detector.detect(img, W, H, opts), tiles: 1 };
  },

  async _runAutoDetect() {
    if (!Camera.hasPhoto) {
      Toast.show('⚠️ Сначала сделайте снимок');
      return;
    }
    if (this._autoBusy) return; // защита от повторного запуска

    // Если пользователь был в режиме линейки/рамки и не закончил — выходим,
    // иначе следующий тап по камню попадёт в калибровку/рамку.
    Canvas.rulerMode = false;
    Canvas._rulerFirst = null;
    this.roiMode = false;
    Canvas.roiMode = false;
    Canvas._roiFirst = null;
    this.updateRoiUI();

    const btn = document.getElementById('btn-auto');
    this._autoBusy = true;
    btn.disabled = true;
    btn.classList.add('loading');
    btn.textContent = '⏳ Идёт поиск...';

    let marks = null;
    let w = 0, h = 0;
    try {
      await Detector.init();
      const img = document.getElementById('photo-img');
      w = img.naturalWidth;
      h = img.naturalHeight;
      // размер камня: из линейки (stonePx, px исходного фото), иначе
      // фолбэк — слайдер «Stone Size» (XS/S/M/L → 220/150/100/65)
      const sizeDiv = this._getSizeDiv();
      let calibrated = typeof Ruler !== 'undefined' && Ruler.isCalibrated();
      // Линейка в кадре «всегда»: если пользователь её не отмечал руками,
      // пробуем найти автоматически (зелёная линейка с рисками).
      if (!calibrated && typeof Ruler !== 'undefined' && Ruler.detectAuto) {
        try {
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const cctx = c.getContext('2d');
          cctx.drawImage(img, 0, 0);
          const d = cctx.getImageData(0, 0, w, h).data;
          const gray = new Uint8Array(w * h), rgb = new Uint8Array(w * h * 3);
          for (let i = 0; i < w * h; i++) {
            gray[i] = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.6 + d[i * 4 + 2] * 0.1) | 0;
            rgb[i * 3] = d[i * 4];
            rgb[i * 3 + 1] = d[i * 4 + 1];
            rgb[i * 3 + 2] = d[i * 4 + 2];
          }
          const auto = Ruler.detectAuto(gray, w, h, rgb);
          if (auto && auto.pxPerMm > 0) {
            Ruler.pxPerMm = auto.pxPerMm;
            Ruler.autoRect = auto.rect;
            calibrated = true;
          }
        } catch (e) { /* авто-поиск линейки не критичен */ }
      }
      const opts = { sizeDiv };
      if (this.shadows) opts.localBg = true; // «🌓 Тени»
      if (calibrated) {
        opts.rulerRect = Ruler.getRulerRect(); // не считать линейку камнями
        // Авто-размер: если пользователь не задал размер камня, берём медиану
        // найденных радиусов как диаметр камня (вторая проходка).
        if (!(Ruler.stonePx > 0)) {
          const probe = Detector.detect(img, w, h, opts);
          if (probe.length > 0) {
            const frs = probe.map(m => m.fr).sort((a, b) => a - b);
            const medFr = frs[Math.floor(frs.length / 2)];
            Ruler.stonePx = medFr * Math.min(w, h) * 2;
          }
        }
        if (Ruler.stonePx > 0) opts.stonePx = Ruler.stonePx;
      }
      // ROI/тайлы: по умолчанию путь без ROI и без тайлов — ровно как раньше
      // (базовые счётчики не меняются). Тайлы — строго opt-in; работают и
      // по sizeDiv (без линейки), и с калибровкой (stonePx).
      const res = this.detectAll(img, w, h, opts, this.roi, this.tiled);
      marks = res.marks;
    } catch (err) {
      console.error('Auto detect error:', err);
      Toast.show('⚠️ Не удалось загрузить OpenCV. Попробуйте позже.');
    } finally {
      btn.disabled = false;
      btn.classList.remove('loading');
      btn.textContent = '🤖 Авто';
      this._autoBusy = false;
    }

    // Метки заменяем ТОЛЬКО при успешной детекции —
    // если OpenCV не загрузился, ручные метки пользователя не пропадут.
    if (marks === null) return;

    Counter.reset();
    marks.forEach(m => {
      Counter.currentMode = m.type;
      Counter.addMark(m.fx, m.fy, 0, m.fr, m.type);
    });

    const c = Counter.getCounts();
    let mmNote = '';
    // Если линейка откалибрована — показываем средний диаметр камней в мм
    if (typeof Ruler !== 'undefined' && Ruler.isCalibrated() && marks.length > 0) {
      const minSide = Math.min(w, h);
      let sum = 0;
      for (const m of marks) sum += m.fr * minSide * 2;
      const avgMm = (sum / marks.length) / Ruler.pxPerMm;
      mmNote = ` | ср. ⌀ ${avgMm.toFixed(1)} мм`;
    }
    Toast.show(`🤖 Найдено: ◇${c.clear} бесцветных + ◆${c.color} цветных = Σ${c.total}${mmNote}`);
  },

  /* ---------- Сохранение ---------- */
  _setupSaveButton() {
    const actions = document.querySelector('#app-footer .actions');
    const saveBtn = document.createElement('button');
    saveBtn.id = 'btn-save';
    saveBtn.className = 'action-btn primary';
    saveBtn.textContent = '💾 Сохранить';
    saveBtn.style.display = 'none';
    saveBtn.style.background = '#00c853';
    saveBtn.style.boxShadow = '0 0 16px rgba(0,200,83,0.4)';
    actions.appendChild(saveBtn);

    saveBtn.addEventListener('click', () => {
      const counts = Counter.getCounts();
      if (counts.total === 0) {
        Toast.show('⚠️ Нет отмеченных камней');
        return;
      }
      Storage.save(counts);
      Toast.show(`✅ Сохранено: ◇${counts.clear} ◆${counts.color}`);
    });

    // Показывать кнопку сохранения через событие (вместо monkey-patch)
    document.addEventListener('counter:changed', (e) => {
      saveBtn.style.display = e.detail.hasMarks ? '' : 'none';
    });
  },
};

// Старт
document.addEventListener('DOMContentLoaded', () => App.init());