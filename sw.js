/**
 * Service Worker - Mohammadali Javadinasab Portfolio
 *
 * Strategy
 * - Navigations: stale-while-revalidate. A repeat visit paints the cached page
 *   instantly and refreshes it in the background, so a slow TLS handshake on the
 *   edge never blocks the first paint again. If nothing is cached yet, the
 *   network is used, with a cached fallback when offline.
 * - Same-origin static assets: cache-first with background revalidation.
 *   Assets are referenced with ?v= query strings, so a new release fetches new URLs.
 * - Everything is self-hosted: no third-party origins are handled.
 */

const VERSION = 'v6';
const CACHE_NAME = 'majn-portfolio-' + VERSION;

const PRECACHE_ASSETS = [
  '/',
  '/css/glass.css?v=5',
  '/css/styles.css?v=5',
  '/css/icons.css?v=5',
  '/css/motion.css?v=5',
  '/js/app.js?v=5',
  '/js/brain.js?v=5',
  '/js/motion.js?v=5',
  '/js/dvsi-arch.js?v=5',
  '/js/thanos.js?v=5',
  '/graymatter_coords.json',
  '/fonts/inter.woff2',
  '/fonts/source-serif.woff2',
  '/fonts/fa-solid-sub.woff2',
  '/fonts/fa-brands-sub.woff2',
  '/pic.webp',
  '/site.webmanifest',
  '/favicon.svg',
  '/favicon-32x32.png',
  '/apple-touch-icon.png',
  '/android-chrome-192x192.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(PRECACHE_ASSETS.map((u) => cache.add(u).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

function putInCache(request, response) {
  if (response && response.ok && response.type === 'basic') {
    const clone = response.clone();
    caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Videos stream with byte-range requests: let the browser handle them directly.
  if (/\.(mp4|webm|mov)$/i.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    // Cache key ignores query (?theme=, ?style=) so every entry URL shares one shell.
    const shellKey = new Request(url.origin + url.pathname);
    event.respondWith(
      caches.match(shellKey).then((cached) => {
        const network = fetch(request)
          .then((res) => putInCache(shellKey, res))
          .catch(() => cached || caches.match('/'));
        if (cached) {
          event.waitUntil(network.catch(() => null));
          return cached;
        }
        return network;
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((res) => putInCache(request, res))
        .catch(() => cached);
      if (cached) {
        event.waitUntil(network.catch(() => null));
        return cached;
      }
      return network;
    })
  );
});
