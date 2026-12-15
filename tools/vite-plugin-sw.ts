// Emits dist/sw.js at build time: precaches every built file (plus the public/ shell files) under a
// cache named by a hash of the build, so each deploy installs a fresh worker and drops the old cache.
// The game then plays fully offline from the Home Screen.
import type { Plugin } from 'vite';
import crypto from 'node:crypto';

const PUBLIC_FILES = ['manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png'];

const TEMPLATE = `/* Pearls service worker (generated). */
const CACHE = 'pearls-__BUILD__';
const FILES = __FILES__;
/** How long the page waits for the network before it starts from the installed copy. */
const PATIENCE = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('pearls-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// The page: always asked of the network, revalidated past the HTTP cache, so a reload or a launch
// gets the latest deploy; offline (or with no answer in PATIENCE ms) the installed copy plays.
async function page(req) {
  const cache = await caches.open(CACHE);
  const net = fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then((r) => {
    if (r.ok) cache.put('./', r.clone());
    return r;
  });
  const kept = (await cache.match('./')) || (await caches.match('./')) || (await caches.match('index.html'));
  if (!kept) return net;
  const late = new Promise((res) => setTimeout(() => res(null), PATIENCE));
  try {
    const r = await Promise.race([net, late]);
    if (r && r.ok) return r;
  } catch (_) { /* offline */ }
  return kept;
}

// Everything else: built files are named by their content, so a cached copy is always right. Whatever
// comes from the network is kept too, so the version on screen also plays offline.
async function file(req) {
  // this version's own copy first (an older cache may linger for a moment during a handover)
  const cache = await caches.open(CACHE);
  const hit = (await cache.match(req)) || (await caches.match(req));
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok && r.type === 'basic') cache.put(req, r.clone());
  return r;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(req.mode === 'navigate' ? page(req) : file(req));
});
`;

export function serviceWorker(): Plugin {
  return {
    name: 'pearls-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const files = ['./', ...built.map((f) => (f === 'index.html' ? 'index.html' : f)), ...PUBLIC_FILES];
      const h = crypto.createHash('sha1');
      for (const f of built.sort()) {
        const item: any = bundle[f];
        h.update(f);
        h.update(item.type === 'chunk' ? item.code : typeof item.source === 'string' ? item.source : Buffer.from(item.source));
      }
      const src = TEMPLATE.replace('__BUILD__', h.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}
