/* ============================================
   sw.js — Service Worker (оффлайн-кеш)
   ============================================ */

const CACHE = 'itisgem-v0.036';
const OPENCV_CDN = 'https://docs.opencv.org/4.8.0/opencv.js';
const OPENCV_CACHE = 'itisgem-opencv-v1';

const ASSETS = [
  '.',
  'index.html',
  'manifest.json',
  'favicon.ico',
  'css/style.css',
  'js/storage.js',
  'js/toast.js',
  'js/counter.js',
  'js/detector.js',
  'js/camera.js',
  'js/canvas.js',
  'js/ruler.js',
  'js/app.js',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.allSettled(
        ASSETS.map((url) =>
          cache.add(url).catch((err) => console.warn('SW: skip', url, err))
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE && k !== OPENCV_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = e.request.url;

  // OpenCV.js (CDN, ~10 MB): кэшируем при первой загрузке.
  // Политика: cache-first + фоновое обновление (stale-while-revalidate),
  // чтобы после первого запуска авто-распознавание работало офлайн.
  if (url === OPENCV_CDN) {
    // e.waitUntil нужно вызвать синхронно — собираем фоновую задачу и
    // передаём её отдельно, а ответ отдаём через respondWith.
    let bgUpdate = null;
    const response = caches.open(OPENCV_CACHE).then(async (cache) => {
      const cached = await cache.match(OPENCV_CDN);
      if (cached) {
        bgUpdate = fetch(e.request)
          .then((res) => {
            // cross-origin no-cors → opaque (ok=false, status=0): кэшируем и его
            if (res && (res.ok || res.type === 'opaque' || res.status === 0)) {
              return cache.put(OPENCV_CDN, res.clone());
            }
          })
          .catch(() => {});
        return cached;
      }
      const res = await fetch(e.request);
      // Opaque-ответ (cross-origin no-cors) нельзя прочитать, но можно закэшировать
      if (res && (res.ok || res.type === 'opaque' || res.status === 0)) {
        await cache.put(OPENCV_CDN, res.clone());
      }
      return res;
    });
    e.respondWith(response);
    e.waitUntil(response.then(() => bgUpdate || null).catch(() => {}));
    return;
  }

  // Остальные запросы — cache-first, как раньше
  e.respondWith(
    caches.match(e.request).then((cached) => cached || fetch(e.request))
  );
});
