/* ============================================
   camera.js — Доступ к камере телефона
   ============================================ */

const Camera = {
  video: null,
  $container: null,
  $photoPreview: null,
  $photoImg: null,
  $btnCapture: null,
  $loading: null,
  stream: null,
  hasPhoto: false,
  _capturing: false,

  // Принял ли трек непрерывный автофокус (для отладки/чтения состояния)
  _capFocus: null,
  // Последние ограничения, отправленные в track.applyConstraints (отладка)
  _lastConstraints: null,
  // Таймаут ожидания applyConstraints, мс: зависший промис не должен
  // задерживать снимок (Safari умеет «молчать» на некоторых ограничениях)
  _CONSTRAINTS_TIMEOUT: 1500,

  /**
   * Безопасно применить ограничения к видеотреку (фокус/экспозиция).
   * Мобильные Safari/Chrome по-разному поддерживают advanced-синтаксис и
   * могут отклонять промис (OverconstrainedError/NotSupportedError) —
   * поэтому всегда try/catch и НИКОГДА не бросаем наружу: отсутствие
   * поддержки не должно ломать съёмку.
   * @param {Array|object} advanced — массив словарей для { advanced: [...] }
   * @returns {Promise<boolean>} true — трек принял ограничения
   */
  async _applyConstraints(advanced) {
    try {
      if (!this.stream || !this.stream.getVideoTracks) return false;
      const tracks = this.stream.getVideoTracks();
      if (!tracks || tracks.length === 0) return false;
      const track = tracks[0];
      if (!track || typeof track.applyConstraints !== 'function') return false;
      const c = Array.isArray(advanced) ? { advanced } : advanced;
      const p = track.applyConstraints(c);
      // Промис может отсутствовать (старые браузеры) — тогда считаем «принято».
      // Гонка с таймаутом: если трек завис, не ждём его дольше _CONSTRAINTS_TIMEOUT.
      if (p && typeof p.then === 'function') {
        await Promise.race([
          p,
          new Promise((res) => setTimeout(res, this._CONSTRAINTS_TIMEOUT || 1500)),
        ]);
      }
      this._lastConstraints = c;
      return true;
    } catch (err) {
      return false;
    }
  },

  /**
   * Настроить камеру под съёмку камней: непрерывный автофокус (камни на
   * столе, близкое расстояние). Вызывается после старта камеры и перед
   * снимком (часть Android/Safari теряет ограничения после паузы трека).
   * Экспозицию НЕ блокируем: авто-экспозиция важнее при разном свете,
   * а exposureMode поддерживается не везде.
   */
  async _tuneForCapture() {
    this._capFocus = await this._applyConstraints([{ focusMode: 'continuous' }]);
    if (!this._capFocus) {
      // Фолбэк: continuous + точка фокуса в центре кадра (iOS Safari)
      await this._applyConstraints([
        { focusMode: 'continuous' },
        { pointsOfInterest: [{ x: 0.5, y: 0.5 }] },
      ]);
    }
  },

  /**
   * Точечный фокус по тапу на превью (доля кадра 0..1). Использует
   * pointsOfInterest + single-shot или continuous — что примет трек.
   * Не критично: при отказе просто ничего не меняем.
   */
  async _tapFocus(fx, fy) {
    const x = Math.max(0, Math.min(1, Number(fx) || 0.5));
    const y = Math.max(0, Math.min(1, Number(fy) || 0.5));
    const ok = await this._applyConstraints([
      { pointsOfInterest: [{ x, y }] },
      { focusMode: 'single-shot' },
    ]);
    if (!ok) {
      await this._applyConstraints([
        { focusMode: 'continuous' },
        { pointsOfInterest: [{ x, y }] },
      ]);
    }
    return ok;
  },

  init() {
    this.video = document.getElementById('camera-feed');
    this.$container = document.getElementById('camera-container');
    this.$photoPreview = document.getElementById('photo-preview');
    this.$photoImg = document.getElementById('photo-img');
    this.$btnCapture = document.getElementById('btn-capture');
    this.$loading = document.getElementById('camera-loading');

    this.$btnCapture.addEventListener('click', () => {
      if (this.hasPhoto) {
        this.resetToCamera();
      } else if (!this._cameraReady) {
        // Камера не запустилась (отказ в доступе, устройство занято) —
        // пробуем ещё раз по нажатию «Снять», а не падаем молча.
        this.start();
      } else {
        this.capture();
      }
    });
  },

  /** Запустить камеру (с повтором при ошибке — кнопка «Снять» вызывает start) */
  async start() {
    this.$loading.classList.remove('hidden');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment', // основная камера
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      this.video.srcObject = this.stream;
      this.video.style.display = 'block';
      this.$photoPreview.classList.add('hidden');
      this._cameraReady = true;
      // Фокус/экспозиция: после старта (и перед снимком — см. capture)
      await this._tuneForCapture();
    } catch (err) {
      console.error('Камера недоступна:', err);
      this._cameraReady = false;
      Toast.show('⚠️ Нет доступа к камере');
    } finally {
      this.$loading.classList.add('hidden');
    }
  },

  /** Остановить камеру */
  stop() {
    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
      this.stream = null;
    }
  },

  /** Сделать снимок */
  async capture() {
    if (this._capturing) return; // защита от двойного клика
    if (!this.video.videoWidth || !this.video.videoHeight) {
      Toast.show('⚠️ Камера ещё не готова');
      return;
    }
    this._capturing = true;

    try {
      // Перед снимком повторяем настройку фокуса: на части Android/Safari
      // ограничения трека теряются после паузы/переключения вкладки.
      // Ошибки внутри _tuneForCapture не всплывают (try/catch внутри).
      await this._tuneForCapture();

      const canvas = document.createElement('canvas');
      canvas.width = this.video.videoWidth;
      canvas.height = this.video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(this.video, 0, 0);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      this.$photoImg.src = dataUrl;

      // Дождаться декодирования изображения перед передачей в Canvas
      try { await this.$photoImg.decode(); } catch(e) { /* fallthrough */ }

      // Переключить вид: видео → фото
      this.video.style.display = 'none';
      this.$photoPreview.classList.remove('hidden');
      this.hasPhoto = true;
      this.$btnCapture.textContent = '📷 Новый снимок';

      // Уведомить canvas о новом фото
      if (typeof Canvas !== 'undefined' && Canvas.onPhotoReady) {
        Canvas.onPhotoReady(this.$photoImg, canvas.width, canvas.height);
      }
    } finally {
      this._capturing = false;
    }
  },

  /** Вернуться к режиму камеры */
  resetToCamera() {
    Counter.reset();
    Canvas.clear();
    // Калибровка привязана к конкретному кадру: новый снимок = новый масштаб
    if (typeof Ruler !== 'undefined') Ruler.reset();
    Canvas.rulerMode = false;
    Canvas._rulerFirst = null;
    // сбросить индикатор «📏 X px/мм» в шапке
    document.dispatchEvent(new CustomEvent('ruler:calibrated'));
    this.$photoPreview.classList.add('hidden');
    this.video.style.display = 'block';
    this.hasPhoto = false;
    this.$btnCapture.textContent = '📷 Снять';
    Counter.showEmptyState();
  },

  /** Получить размеры контейнера */
  getContainerSize() {
    return {
      w: this.$container.clientWidth,
      h: this.$container.clientHeight,
    };
  },
};