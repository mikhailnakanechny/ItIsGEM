/* ============================================
   counter.js — Логика подсчёта: два счётчика + undo
   ============================================ */

const Counter = {
  // Тип камня, который сейчас «активен» для отметки
  currentMode: 'clear', // 'clear' | 'color'

  // Массив всех поставленных меток
  // Каждая метка: { fx, fy, type: 'clear'|'color', r?, fr? }
  // fx, fy — доли фото 0..1; r — радиус в пикселях фото; fr — радиус в долях min(W,H)
  marks: [],

  // Стек отмены: { action: 'add', mark } | { action: 'remove', index, mark }
  // Ограничен — чтобы длинные сессии Auto + правки не раздували память
  undoStack: [],

  // Максимум записей в стеке отмены
  MAX_UNDO: 50,

  /** Записать действие в стек отмены с ограничением длины */
  _pushUndo(entry) {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.MAX_UNDO) {
      this.undoStack.splice(0, this.undoStack.length - this.MAX_UNDO);
    }
  },

  /* ---------- DOM refs ---------- */
  $clearCount: null,
  $colorCount: null,
  $totalCount: null,
  $btnClearMode: null,
  $btnColorMode: null,
  $btnUndo: null,
  $emptyState: null,

  init() {
    this.$clearCount = document.getElementById('clear-count');
    this.$colorCount = document.getElementById('color-count');
    this.$totalCount = document.getElementById('total-count');
    this.$btnClearMode = document.getElementById('btn-clear-mode');
    this.$btnColorMode = document.getElementById('btn-color-mode');
    this.$btnUndo = document.getElementById('btn-undo');
    this.$emptyState = document.getElementById('empty-state');

    this.$btnClearMode.addEventListener('click', () => this.setMode('clear'));
    this.$btnColorMode.addEventListener('click', () => this.setMode('color'));
    this.$btnUndo.addEventListener('click', () => this.undo());

    // Применить начальный режим (подсветка кнопки)
    this.setMode('clear');
  },

  /** Установить текущий режим */
  setMode(mode) {
    this.currentMode = mode;
    this.$btnClearMode.classList.toggle('clear-active', mode === 'clear');
    this.$btnColorMode.classList.toggle('color-active', mode === 'color');
  },

  /**
   * Добавить метку (fx, fy — доли фото 0..1).
   * opts.confidence — необязательная уверенность детектора 0..1:
   * сохраняем, если передана (canvas.js подсвечивает низкую жёлтым кольцом).
   */
  addMark(fx, fy, r, fr, type, opts) {
    const mark = { fx, fy, type: type || this.currentMode, r: r || 0, fr: fr || 0 };
    if (opts && typeof opts.confidence === 'number') mark.confidence = opts.confidence;
    this.marks.push(mark);
    this._pushUndo({ action: 'add', mark });
    this._updateUI();
    this.hideEmptyState();
  },

  /** Удалить конкретную метку по индексу (тап по существующей метке) */
  removeMark(index) {
    if (index < 0 || index >= this.marks.length) return false;
    const [mark] = this.marks.splice(index, 1);
    this._pushUndo({ action: 'remove', index, mark });
    this._updateUI();
    if (this.marks.length === 0) this.showEmptyState();
    return true;
  },

  /** Отменить последнее действие (добавление или удаление метки) */
  undo() {
    if (this.undoStack.length === 0) return;
    const e = this.undoStack.pop();
    if (e.action === 'add') {
      // отменяем добавление — убираем последнюю метку
      const i = this.marks.lastIndexOf(e.mark);
      if (i >= 0) this.marks.splice(i, 1);
    } else if (e.action === 'remove') {
      // отменяем удаление — вставляем метку обратно
      const i = Math.min(e.index, this.marks.length);
      this.marks.splice(i, 0, e.mark);
    }
    this._updateUI();
    if (this.marks.length === 0) this.showEmptyState();
  },

  /** Сбросить всё */
  reset() {
    this.marks = [];
    this.undoStack = [];
    this._updateUI();
    this.showEmptyState();
  },

  /** Текущие подсчёты (один проход) */
  getCounts() {
    const r = { clear: 0, color: 0, total: 0 };
    for (let i = 0; i < this.marks.length; i++) {
      if (this.marks[i].type === 'clear') r.clear++;
      else r.color++;
    }
    r.total = r.clear + r.color;
    return r;
  },

  /** Есть ли хотя бы одна метка */
  hasMarks() {
    return this.marks.length > 0;
  },

  /* ---------- private ---------- */
  _updateUI() {
    const { clear, color, total } = this.getCounts();
    this.$clearCount.textContent = clear;
    this.$colorCount.textContent = color;
    this.$totalCount.textContent = total;
    this.$btnUndo.disabled = this.undoStack.length === 0;

    // Оповестить остальные модули об изменении счётчиков
    document.dispatchEvent(new CustomEvent('counter:changed', {
      detail: { clear, color, total, hasMarks: total > 0 }
    }));
  },

  hideEmptyState() {
    this.$emptyState.classList.add('hidden');
  },

  showEmptyState() {
    this.$emptyState.classList.remove('hidden');
  },
};