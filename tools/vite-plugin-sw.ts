// Emits dist/sw.js at build time: precaches every built file (plus the public/ shell files) under a
// cache named by a hash of the build, so each deploy installs a fresh worker and drops the old cache.
// The game then plays fully offline from the Home Screen.
import type { Plugin } from 'vite';
import crypto from 'node:crypto';

const PUBLIC_FILES = ['manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png'];

const TEMPLATE = `/* Pearls service worker (generated). */
const CACHE = 'pearls-__BUILD__';
const FILES = __FILES__;
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('pearls-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // Network first for the page, so a new deploy shows up as soon as we are online.
    e.respondWith(fetch(req).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('./', copy)); return r; })
      .catch(() => caches.match('./').then((r) => r || caches.match('index.html'))));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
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
