/* Service Worker do Vocal Remover Web
 * Estratégia:
 *  - cache-first para assets imutáveis (/_next/static, /icons, /bg-hero.jpg, manifest)
 *  - network-first para navegações e demais pedidos, com fallback ao cache (offline)
 *  - nunca intercepta HMR/webpack-hmr nem /api
 */
const VERSION = 'vrw-v1.1.0';
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;
const PRECACHE = ['/', '/app', '/sobre', '/privacidade', '/contato', '/bg-hero.jpg', '/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        // Só apaga caches antigos DESTE app (prefixo vrw-). Caches de modelo
        // (uvr-model-cache, transformers-cache do Whisper) ficam intactos —
        // apagá-los forçava re-download de ~164 MB a cada atualização.
        Promise.all(
          keys
            .filter((k) => k.startsWith('vrw-') && !k.startsWith(VERSION))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

const isImmutable = (url) =>
  url.pathname.startsWith('/_next/static/') ||
  url.pathname.startsWith('/icons/') ||
  url.pathname === '/bg-hero.jpg' ||
  url.pathname === '/manifest.json';

const isExcluded = (url) =>
  url.protocol !== 'http:' && url.protocol !== 'https:' ? true
  : url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/_next/webpack-hmr') ||
    url.pathname.startsWith('/__nextjs');

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (isExcluded(url)) return;

  // Assets imutáveis: cache-first
  if (isImmutable(url)) {
    event.respondWith(
      caches.match(event.request).then(
        (hit) =>
          hit ||
          fetch(event.request).then((res) => {
            const copy = res.clone();
            caches.open(STATIC_CACHE).then((c) => c.put(event.request, copy));
            return res;
          })
      )
    );
    return;
  }

  // Navegação / demais: network-first com fallback offline
  if (event.request.mode === 'navigate' || event.request.destination === 'document') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(PAGE_CACHE).then((c) => c.put(event.request, copy));
          return res;
        })
        .catch(() => caches.match(event.request).then((hit) => hit || caches.match('/')))
    );
    return;
  }
});
