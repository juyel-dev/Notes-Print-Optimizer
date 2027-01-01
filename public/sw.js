const VERSION = 'v42';
const CACHE = `npo-${VERSION}`;
const STATIC_CACHE = `npo-static-${VERSION}`;
const DYNAMIC_CACHE = `npo-dynamic-${VERSION}`;

// Derive basePath from the SW's own URL (e.g. /Notes-Print-Optimizer/sw.js -> /Notes-Print-Optimizer)
const BASE = self.location.pathname.replace(/\/sw\.js$/, '') || '';
const OFFLINE_URL = `${BASE}/offline/`;

// Web Share Target (manifest share_target): a PDF shared from WhatsApp / a file manager arrives as a
// multipart POST to SHARE_ACTION. A static host cannot answer that POST, so the SW answers it: it parks
// the file in a dedicated cache and 303-redirects to Dark Print, which takes the file out again
// (lib/services/SharedFileService.ts). The cache name is unversioned on purpose so a SW update never
// deletes a share that has not been picked up yet. Keep both files' constants in sync.
const SHARE_CACHE = 'npo-share';
const SHARE_ACTION = `${BASE}/share-target/`;
const SHARE_DEST = `${BASE}/tools/dark-print/`;
const SHARE_MAX_BYTES = 150 * 1024 * 1024;
const SHARE_MAX_FILES = 10;

// Deliberate decision (architecture review, Aug 2026): every public tool
// route is precached. Each page is a few KB of static HTML (<60 KB total),
// and offline deep-linking is a core product promise ("100% Offline").
// Adding a tool = adding its route here AND to lib/tools/registry.ts.
const TOOL_ROUTES = [
  '/tools/dark-print/',
  '/tools/enhance-light-pdf/',
  '/tools/protect-pdf/',
  '/tools/pdf-to-images/',
  '/tools/merge-pdf/',
  '/tools/split-pdf/',
  '/tools/image-to-pdf/',
  '/tools/password-generator/',
  '/tools/qr-generator/',
  '/tools/word-counter/',
  '/tools/case-converter/',
  '/tools/n-up/',
  '/tools/compress-pdf/',
  '/tools/organize-pages/',
];

const PRECACHE_URLS = [
  `${BASE}/`,
  `${BASE}/offline/`,
  ...TOOL_ROUTES.map((route) => `${BASE}${route}`),
  `${BASE}/icon.svg`,
  `${BASE}/icon-192-v3.png`,
  `${BASE}/icon-512-v3.png`,
  `${BASE}/icon-maskable-v3.png`,
  `${BASE}/icon-maskable-v3.svg`,
  `${BASE}/vendor/pdf.worker.min.mjs`,
  `${BASE}/vendor/pdf.min.mjs`,
  `${BASE}/wasm/npo_wasm.js`,
  `${BASE}/wasm/npo_wasm_bg.wasm`,
];

// ---- Install ----
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // One at a time: parallel precaching competes with the first page load on slow phones.
      for (const url of PRECACHE_URLS) {
        await cache.add(url).catch(() => console.warn('[SW] Failed to precache:', url));
      }
    })(),
  );
});

// ---- Activate ----
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const keep = new Set([CACHE, STATIC_CACHE, DYNAMIC_CACHE, SHARE_CACHE]);
      await Promise.all(
        keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

// ---- Share target ----
function isPdfFile(file) {
  return typeof file !== 'string' && (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || ''));
}

async function receiveSharedFiles(request) {
  const redirect = (flag) => Response.redirect(`${self.location.origin}${SHARE_DEST}?shared=${flag}`, 303);
  try {
    const form = await request.formData();
    const files = form
      .getAll('files')
      .filter((file) => isPdfFile(file) && file.size > 0 && file.size <= SHARE_MAX_BYTES)
      .slice(0, SHARE_MAX_FILES);
    if (files.length === 0) return redirect('none');
    const cache = await caches.open(SHARE_CACHE);
    // A newer share replaces an un-taken older one, so user files never pile up in storage.
    for (const key of await cache.keys()) await cache.delete(key);
    const stamp = Date.now();
    await Promise.all(
      files.map((file, index) =>
        cache.put(
          new Request(`${self.location.origin}${BASE}/__shared__/${stamp}-${index}`),
          new Response(file, {
            headers: {
              'Content-Type': 'application/pdf',
              'x-file-name': encodeURIComponent(file.name || 'shared.pdf'),
              'x-shared-at': String(stamp),
            },
          }),
        ),
      ),
    );
    return redirect(String(files.length));
  } catch {
    return redirect('err');
  }
}

// ---- Fetch ----
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // The ONLY non-GET request this SW handles is the share-target POST (exact path). Everything else
  // falls through to the GET-only guard below. A GET to the same path (someone opening the URL by
  // hand) is bounced to the tool instead of a 404.
  const requestPath = new URL(request.url).pathname;
  if (requestPath === SHARE_ACTION && new URL(request.url).origin === self.location.origin) {
    if (request.method === 'POST') {
      event.respondWith(receiveSharedFiles(request));
      return;
    }
    if (request.method === 'GET') {
      event.respondWith(Response.redirect(`${self.location.origin}${SHARE_DEST}`, 303));
      return;
    }
  }

  // GET-only guard: this also means the feedback submission's POST to the
  // Google Apps Script endpoint (connect-src) is never touched by any cache
  // strategy below, including the stale-while-revalidate catch-all further
  // down — it's not routed through this SW at all. If a GET-based call to
  // that endpoint is ever added, revisit this before assuming it's covered.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  if (!isSameOrigin) return;

  // Navigation requests: network-first with offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const network = fetch(request);
          const saved = await caches.match(request);
          const networkResponse = saved
            ? await Promise.race([network, new Promise((done) => setTimeout(() => done(saved.clone()), 6000))])
            : await network;
          if (networkResponse.ok) {
            const cache = await caches.open(DYNAMIC_CACHE);
            cache.put(request, networkResponse.clone());
          }
          return networkResponse;
        } catch {
          const cached = await caches.match(request);
          if (cached) return cached;
          const offlinePage = await caches.match(OFFLINE_URL);
          if (offlinePage) return offlinePage;
          const rootPage = await caches.match(`${BASE}/`);
          if (rootPage) return rootPage;
          return new Response(
            '<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Offline · Print Optimizer</title></head><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f7f5ef;color:#0f172a;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px"><div style="text-align:center;max-width:420px"><div style="width:64px;height:64px;margin:0 auto;display:flex;align-items:center;justify-content:center;border-radius:16px;background:#eef1ff;border:1px solid #c9d3ff;color:#3654d9">Offline</div><h1 style="margin:24px 0 8px;font-size:24px;letter-spacing:-0.02em">You Are Offline</h1><p style="margin:0;color:#64748b;font-size:14px;line-height:1.6">Core tools stay available offline after your first visit — everything runs on your device. Reconnect to load fresh pages.</p><p style="margin:24px 0 0;font-size:11px;color:#94a3b8">Offline · Print Optimizer · Juyel Hossain</p></div></body></html>',
            { status: 503, statusText: 'Service Unavailable', headers: { 'Content-Type': 'text/html' } },
          );
        }
      })(),
    );
    return;
  }

  // WASM assets: network-first (fixed filenames, must never go stale)
  if (url.pathname.match(/\.wasm$/)) {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(request);
          if (res.ok) {
            const cache = await caches.open(STATIC_CACHE);
            cache.put(request, res.clone());
          }
          return res;
        } catch {
          const cached = await caches.match(request);
          if (cached) return cached;
          return new Response('', { status: 504, statusText: 'Gateway Timeout' });
        }
      })(),
    );
    return;
  }

  // Static assets: cache-first with long TTL
  if (url.pathname.match(/\.(js|css|svg|png|ico|webmanifest|woff2?|mjs)$/)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        try {
          const res = await fetch(request).catch(() => fetch(request));
          if (res.ok) {
            const cache = await caches.open(STATIC_CACHE);
            cache.put(request, res.clone());
          }
          return res;
        } catch {
          return new Response('', { status: 504, statusText: 'Gateway Timeout' });
        }
      })(),
    );
    return;
  }

  // Everything else: stale-while-revalidate
  event.respondWith(
    (async () => {
      const cache = await caches.open(DYNAMIC_CACHE);
      const cached = await cache.match(request);
      const fetchPromise = fetch(request)
        .then((res) => {
          if (res.ok) cache.put(request, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })(),
  );
});

// ---- Message handler ----
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
