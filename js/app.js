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
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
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
    const canvasEl = Canvas.exportImage();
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
  async _runAutoDetect() {
    if (!Camera.hasPhoto) {
      Toast.show('⚠️ Сначала сделайте снимок');
      return;
    }
    if (this._autoBusy) return; // защита от повторного запуска

    // Если пользователь был в режиме линейки и не закончил — выходим из него,
    // иначе следующий тап по камню попадёт в калибровку.
    Canvas.rulerMode = false;
    Canvas._rulerFirst = null;

    const btn = document.getElementById('btn-auto');
    this._autoBusy = true;
    btn.disabled = true;
    btn.classList.add('loading');
    btn.textContent = '⏳ Идёт поиск...';

    let marks = null;
    try {
      await Detector.init();
      const img = document.getElementById('photo-img');
      const w = img.naturalWidth;
      const h = img.naturalHeight;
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
      marks = Detector.detect(img, w, h, opts);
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