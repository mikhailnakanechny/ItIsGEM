/* ============================================
   sw.js — Service Worker (оффлайн-кеш)
   ============================================ */

const CACHE = 'itisgem-v2';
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
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  e.respondWith(
    caches.match(e.request).then((cached) => cached || fetch(e.request))
  );
});