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