/* HZ MED · Offline-First PWA Service Worker */
const CACHE_NAME = 'hz-med-shell-v20261214-r33';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.bundle.css?v=20261206-r2-sanar9',
  './hz-responsive-ui.css?v=20261214-r33-sync',
  './app.bundle.js?v=20261214-r33-sync',
  './sanar_aulas_flashcards_counts.js',
  './manifest.webmanifest?v=20261207-ios-mem',
  'https://unpkg.com/react@18.3.1/umd/react.production.min.js',
  'https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(CORE_ASSETS.map((url) => cache.add(url)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.includes('script.google.com') || url.hostname.includes('googleusercontent.com')) return;

  const isSameOrigin = url.origin === self.location.origin;
  const isCdnAsset = url.hostname.includes('unpkg.com') || url.hostname.includes('jsdelivr.net') || url.hostname.includes('fonts.googleapis.com') || url.hostname.includes('fonts.gstatic.com');
  if (!isSameOrigin && !isCdnAsset) return;

  // Network-first with automatic cache fallback so updates arrive immediately online and work 100% offline
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && (res.status === 200 || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: false }).then((cached) =>
          cached || caches.match(req, { ignoreSearch: true }).then((loose) =>
            loose || (req.mode === 'navigate' ? caches.match('./index.html').then((r) => r || caches.match('./')) : Response.error())
          )
        )
      )
  );
});
