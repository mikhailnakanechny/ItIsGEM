/* ============================================
   storage.js — LocalStorage для истории замеров
   ============================================ */

const Storage = {
  KEY: 'itisgem_history',

  /**
   * Получить всю историю
   * @returns {Array<{id:string, date:string, clear:number, color:number, total:number}>}
   */
  getAll() {
    try {
      const raw = localStorage.getItem(this.KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  },

  /**
   * Сохранить замер
   * @param {{clear:number, color:number}} counts
   */
  save(counts) {
    const history = this.getAll();
    const entry = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      date: new Date().toLocaleString('ru-RU'),
      clear: counts.clear,
      color: counts.color,
      total: counts.clear + counts.color,
    };
    history.unshift(entry);
    // Храним последние 100 записей
    if (history.length > 100) history.length = 100;
    localStorage.setItem(this.KEY, JSON.stringify(history));
    return entry;
  },

  /**
   * Удалить всё
   */
  clear() {
    localStorage.removeItem(this.KEY);
  },
};