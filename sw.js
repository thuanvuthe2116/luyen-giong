/* Giữ sẵn toàn bộ app trong máy để mở được khi mất mạng. */
const V = 'luyen-giong-599e28f8a8', FONT = 'luyen-giong-phong', FILES = ["./","app.js","dsp.js","icon-180.png","icon-192.png","icon-512.png","index.html","khoa.js","manifest.webmanifest","noi-dung.json","style.css"];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('luyen-giong-') && n !== V && n !== FONT).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET') return;
  if (u.origin === location.origin) {
    if (!u.pathname.startsWith(new URL('./', location).pathname)) return;
    e.respondWith(caches.open(V).then(async c => await c.match(r.mode === 'navigate' ? './' : r, { ignoreSearch: true }) || fetch(r)));
  } else if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    e.respondWith(caches.open(FONT).then(async c => { const h = await c.match(r); if (h) return h; const n = await fetch(r); if (n.ok || n.type === 'opaque') c.put(r, n.clone()); return n; }));
  }
});
