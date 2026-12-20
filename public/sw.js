// Cache the app shell, guides, figures and manual pages so the hangar works without signal.
const V = 'n262mr-v5';
const SHELL = ['/', '/index.html', '/app.js', '/style.css', '/manifest.webmanifest', '/guides/oil-change.json', '/guides/condition-inspection.json', '/checklists.json',
  '/figures/oil-filter-adapter.png', '/figures/engine-rear-view.png', '/icons/icon-180.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.startsWith('/api/') && !u.pathname.startsWith('/api/photos/')) return; // app.js handles API caching
  // Network first for app code so updates arrive; cache first for heavy static files.
  const heavy = /^\/(manual-pages|manuals|figures|logbook-scans|poh|api\/photos)\//.test(u.pathname);
  e.respondWith(heavy
    ? caches.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); } return r; }))
    : fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); } return r; })
        .catch(() => caches.match(e.request).then(hit => hit || caches.match('/index.html'))));
});
