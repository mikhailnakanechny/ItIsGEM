/* ============================================
   sw.js — Service Worker (оффлайн-кеш)
   ============================================ */

const CACHE = 'itisgem-v1';
const ASSETS = [
  '.',
  'index.html',
  'css/style.css',
  'js/storage.js',
  'js/counter.js',
  'js/camera.js',
  'js/canvas.js',
  'js/app.js',
  'manifest.json',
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