/* Giữ sẵn toàn bộ app trong máy để mở được khi mất mạng. */
const V = 'luyen-giong-3f73235a97', FONT = 'luyen-giong-phong', TIENG = 'luyen-giong-tieng', FILES = ["./","app.js","dsp.js","icon-180.png","icon-192.png","icon-512.png","index.html","khoa.js","manifest.webmanifest","noi-dung.json","style.css"];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('luyen-giong-') && n !== V && n !== FONT && n !== TIENG).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET') return;
  if (u.origin === location.origin) {
    if (!u.pathname.startsWith(new URL('./', location).pathname)) return;
    if (/giong-\w+\.bin$/.test(u.pathname)) {   // giọng mẫu: nghe lần nào giữ lần đó, có bản mới thì bỏ bản cũ
      e.respondWith(caches.open(TIENG).then(async c => {
        const h = await c.match(r.url); if (h) return h; const n = await fetch(r); if (!n.ok) return n;
        try { await c.put(r.url, n.clone()); for (const k of await c.keys()) if (k.url !== r.url && new URL(k.url).pathname === u.pathname) c.delete(k); } catch (x) {}
        return n;
      })); return;
    }
    e.respondWith(caches.open(V).then(async c => await c.match(r.mode === 'navigate' ? './' : r, { ignoreSearch: true }) || fetch(r)));
  } else if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    e.respondWith(caches.open(FONT).then(async c => { const h = await c.match(r); if (h) return h; const n = await fetch(r); if (n.ok || n.type === 'opaque') c.put(r, n.clone()); return n; }));
  }
});
