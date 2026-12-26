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

    document.getElementById('btn-history').addEventListener('click', () => {
      this._openHistory();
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
      if (e.key === 'Escape' && !document.getElementById('history-modal').classList.contains('hidden')) {
        this._closeHistory();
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

  /* ---------- Авто-распознавание ---------- */
  async _runAutoDetect() {
    if (!Camera.hasPhoto) {
      Toast.show('⚠️ Сначала сделайте снимок');
      return;
    }

    const btn = document.getElementById('btn-auto');
    btn.disabled = true;
    btn.classList.add('loading');
    btn.textContent = '⏳ Идёт поиск...';

    try {
      await Detector.init();
      const img = document.getElementById('photo-img');
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const marks = Detector.detect(img, w, h);

      // Заменить ручные метки авто-найденными
      Counter.reset();
      marks.forEach(m => {
        Counter.currentMode = m.type;
        Counter.addMark(m.fx, m.fy);
      });

      const c = Counter.getCounts();
      Toast.show(`🤖 Найдено: ◇${c.clear} бесцветных + ◆${c.color} цветных = Σ${c.total}`);
    } catch (err) {
      console.error('Auto detect error:', err);
      Toast.show('⚠️ Не удалось загрузить OpenCV. Попробуйте позже.');
    } finally {
      btn.disabled = false;
      btn.classList.remove('loading');
      btn.textContent = '🤖 Авто';
    }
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