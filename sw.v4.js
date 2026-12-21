// sw.v4.js — A1VIP Dashboard
// Update style: show "New update available" banner in the page; activate on user click.
// If you need to force all installs to fetch this worker, bump CACHE_NAME.

const CACHE_NAME = 'a1vip-static-v92'; // bump this once


// Resolve relative to worker scope (safe for GitHub Pages subpaths)
const REL = (p) => new URL(p, self.registration.scope).pathname;

// Keep the precache small and stable
const PRECACHE_URLS = [
  REL('./'),
  REL('./index.html'),
  REL('./manifest.json'),
];

// INSTALL: warm cache (no skipWaiting — page will prompt the user)
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((c) => c.addAll(PRECACHE_URLS)).catch(() => {})
  );
});

// ACTIVATE: clean old caches and take control immediately
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => (k === CACHE_NAME ? null : caches.delete(k))));
    await self.clients.claim();
  })());
});

// FETCH:
// 1) buttons.json → network (cache-busted) with safe cached fallback, and write-through to cache
// 2) Documents (HTML/navigate) → network-first, fallback to cache
// 3) Other assets → cache-first, then network and store
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Supabase auth/data and non-GET requests must never enter the asset cache.
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // Never cache the standalone vault screen or its code.
  if (/\/(vault(?:-entry|-import|-details)?\.(?:html|js|css)|supabase-2\.99\.1\.js)$/.test(url.pathname)) {
    event.respondWith(fetch(req, {cache:'no-store'}));
    return;
  }
  // Configuration and data client must refresh with the page deployment.
  if (url.pathname.endsWith('/a1-public-links.js') || url.pathname.endsWith('/public-links.json') || url.pathname.endsWith('/a1-maintenance.js') || url.pathname.endsWith('/supabase-config.js') || url.pathname.endsWith('/venue-links.js') || url.pathname.endsWith('/ticket-ui.js') || url.pathname.endsWith('/ticket-ui.css') || url.pathname.endsWith('/a1-cloud-invoice-drafts.js') || url.pathname.endsWith('/a1-drafts.js') || url.pathname.endsWith('/a1-data.js') || url.pathname.endsWith('/a1-activity.js') || url.pathname.endsWith('/a1-accounts.js') || url.pathname.endsWith('/account-preview.js') || url.pathname.endsWith('/skybox-import.js') || url.pathname.endsWith('/skybox-ui.js') || url.pathname.endsWith('/seat-sniper.js') || url.pathname.endsWith('/a1-history.js') || url.pathname.endsWith('/a1-invoice-fields.js') || url.pathname.endsWith('/a1-contacts.js') || url.pathname.endsWith('/contacts.css') || url.pathname.endsWith('/dashboard.css') || url.pathname.endsWith('/button-moves.js') || url.pathname.endsWith('/private-links.js') || url.pathname.endsWith('/vision-layout.js') || url.pathname.endsWith('/season-tickets.js') || url.pathname.endsWith('/season-tickets.css') || url.pathname.endsWith('/assistant-skybox.js') || url.pathname.endsWith('/assistant-records.js') || url.pathname.endsWith('/assistant-core.js') || url.pathname.endsWith('/a1-assistant.js') || url.pathname.endsWith('/assistant-position.js') || url.pathname.endsWith('/assistant-actions.js')) {
    event.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }

  // Always-fresh buttons.json
  if (url.pathname.endsWith('buttons.json')) {
    event.respondWith((async () => {
      try {
        const bust = `${url.toString()}${url.search ? '&' : '?'}v=${Date.now()}`;
        const res = await fetch(bust, { cache: 'reload' });
        // write-through to cache for resilience
        const cache = await caches.open(CACHE_NAME);
        cache.put(req, res.clone());
        return res;
      } catch {
        const cached = await caches.match(req);
        return cached || new Response(JSON.stringify({ added: {}, removed: {} }), {
          headers: { 'Content-Type': 'application/json' },
          status: 200,
        });
      }
    })());
    return;
  }

  // HTML/documents: network-first
  if (req.destination === 'document' || req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const pageUrl=new URL(req.url);pageUrl.searchParams.set('_a1_build',CACHE_NAME);
        const fresh = await fetch(pageUrl, { cache: 'no-store' });
        const cache = await caches.open(CACHE_NAME);
        cache.put(req, fresh.clone());
        return fresh;
      } catch {
        const cached = await caches.match(req);
        return cached || new Response('Offline', { status: 503 });
      }
    })());
    return;
  }

  // Other assets: cache-first
  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    try {
      const net = await fetch(req);
      const cache = await caches.open(CACHE_NAME);
      cache.put(req, net.clone());
      return net;
    } catch (error) {
      // Let the request fail quietly for opaque/CDN assets
      throw error;
    }
  })());
});

// Page ↔ SW messaging
self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.type === 'SKIP_WAITING') {
    // User accepted the in-page "Update" prompt
    event.waitUntil(self.skipWaiting());
  } else if (msg.type === 'BUST_CACHE') {
    event.waitUntil(caches.keys().then(keys=>Promise.all(keys.map(k=>caches.delete(k)))));
  }
});
