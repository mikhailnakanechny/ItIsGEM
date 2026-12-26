/* ============================================
   toast.js — Общий модуль уведомлений
   ============================================ */

const Toast = {
  show(msg) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2000);
  },
};