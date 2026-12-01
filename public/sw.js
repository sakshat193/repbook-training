/* Only the generic app shell and immutable public assets enter this cache. */
const SHELL = 'repbook-shell-v1';
const ASSETS = 'repbook-assets-v1';
const shellKey = new URL('/__offline_shell', self.location.origin).href;

function publicAsset(value) {
  const url = new URL(value, self.location.origin);
  return url.origin === self.location.origin && (url.pathname.startsWith('/_next/static/') || url.pathname === '/icon.svg');
}

async function prepare(urls = []) {
  const response = await fetch('/', { credentials: 'omit', cache: 'no-store' });
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) throw new Error('Shell unavailable');
  const html = await response.clone().text();
  const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1].replaceAll('&amp;', '&'));
  const assets = [...new Set([...urls, ...references].filter(publicAsset))];
  const cache = await caches.open(ASSETS);
  await Promise.all(assets.map(async value => {
    const url = new URL(value, self.location.origin).href;
    const fetched = await fetch(url, { credentials: 'omit' });
    if (!fetched.ok) throw new Error('Asset unavailable');
    await cache.put(url, fetched);
  }));
  await (await caches.open(SHELL)).put(shellKey, response);
}

self.addEventListener('install', event => {
  event.waitUntil(prepare().then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'prepare') return;
  event.waitUntil(prepare(event.data.urls).then(() => event.ports[0]?.postMessage({ ok: true })).catch(() => event.ports[0]?.postMessage({ ok: false })));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (publicAsset(url.href)) {
    event.respondWith((async () => {
      const cache = await caches.open(ASSETS);
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    })());
  } else if (event.request.mode === 'navigate' && url.pathname === '/') {
    const network = fetch(event.request);
    event.waitUntil(network.then(async response => {
      if (response.ok && response.headers.get('content-type')?.includes('text/html')) await (await caches.open(SHELL)).put(shellKey, response.clone());
    }).catch(() => {}));
    event.respondWith((async () => {
      const cached = await (await caches.open(SHELL)).match(shellKey);
      if (!cached) return network;
      return Promise.race([network.catch(() => cached), new Promise(resolve => setTimeout(() => resolve(cached), 2000))]);
    })());
  }
});
