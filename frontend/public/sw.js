/* The backend replaces this token with a digest of the built shell and public assets. */
const BASE_PATH = self.location.pathname?.replace(/\/sw\.js$/, '') || '';
const CACHE_PREFIX = 'knowledge-shell-' + encodeURIComponent(BASE_PATH) + '-';
const CACHE_NAME = `${CACHE_PREFIX}__KB_SHELL_VERSION__`;
const SHELL = [
  '/offline.html',
  '/ios-home-screen.css',
  '/ios-home-screen.js',
  '/manifest.webmanifest',
  '/favicon.svg?shelf=4',
  '/favicon.ico?shelf=4',
  '/apple-touch-icon.png?shelf=4',
  '/icons/icon-192.png?shelf=4',
  '/icons/icon-512.png?shelf=4',
  '/icons/maskable-192.png?shelf=4',
  '/icons/maskable-512.png?shelf=4',
];
for (let index = 0; index < SHELL.length; index++) SHELL[index] = BASE_PATH + SHELL[index];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)));
  // Let existing tabs finish using their current worker and asset version.
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(BASE_PATH + '/')) return;
  const localPath = url.pathname.slice(BASE_PATH.length);

  // Never intercept live data, even if a user navigates directly to an API URL.
  if (/^\/(?:api|mcp)(?:\/|$)/.test(localPath) || /\.md$/i.test(localPath)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        return (await (await caches.open(CACHE_NAME)).match(BASE_PATH + '/offline.html')) || Response.error();
      }
    })());
    return;
  }

  // Only known public files and Vite's fingerprinted UI assets belong in this cache.
  const builtAsset = /^\/assets\/[^/]+-[\w-]{8,}\.(?:js|css|woff2?|ttf|svg|png|webp|avif)$/.test(localPath);
  if (!SHELL.includes(url.pathname + url.search) && (url.search || !builtAsset)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      event.waitUntil(cache.put(request, response.clone()));
    }
    return response;
  })());
});
