const CACHE = 'yardparts-v3.12.1';
const FILES = ['./', 'index.html', 'app.js', 'data.js', 'icons.js', 'img/sedan.svg', 'img/suv.svg', 'img/genesis.webp', 'img/creta.webp', 'img/tucson.webp', 'img/hyundai-emblem.webp', 'img/yard-logo.webp', 'img/lang.webp', 'icons/apple-touch-icon.png', 'manifest.webmanifest', 'vendor/exceljs.min.js', 'vendor/qrcode.js', 'vendor/jspdf.umd.min.js', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== 'yardparts-img' && k !== 'yardparts-ocr').map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (/wikimedia\.org$/.test(u.hostname)) {
    e.respondWith(caches.open('yardparts-img').then(c => c.match(e.request).then(r => r || fetch(e.request).then(res => { c.put(e.request, res.clone()); return res; }))));
    return;
  }
  if (u.pathname.includes('/vendor/ocr/')) {
    e.respondWith(caches.open('yardparts-ocr').then(c => c.match(e.request, {ignoreSearch: true}).then(r => r || fetch(e.request).then(res => { if (res.ok) c.put(e.request, res.clone()); return res; }))));
    return;
  }
  e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(r => r || fetch(e.request)));
});
