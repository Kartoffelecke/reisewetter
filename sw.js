// Reisewetter service worker: keeps the app working offline once it has been opened.
// - App files (page, script, styles, icons): network first, the stored copy when offline,
//   so new releases still arrive at once.
// - Leaflet and Plotly from their CDNs (fixed versions): stored copy first.
// - Map and terrain tiles: stored copy first, so areas you looked at still show offline.
//   Street and terrain map tiles are fetched again after 7 days; at most MAX_TILES are kept.
// - Climate data is not handled here: the app stores it in IndexedDB itself. Forecasts and
//   altitude lookups go straight to Open-Meteo.
// Bump VERSION together with the app version in index.html.
const VERSION = '2.10.0';
const SHELL = 'reisewetter-shell-' + VERSION;
const LIBS = 'reisewetter-libs-v1';
const TILES = 'reisewetter-tiles-v1';
const MAX_TILES = 3000;
const TILE_MAX_AGE = 7 * 24 * 3600 * 1000;
const NETWORK_TIMEOUT = 4000;

const SHELL_FILES = ['./', 'app.js?v=' + VERSION, 'style.css?v=' + VERSION, 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png'];
const LIB_FILES = ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://unpkg.com/leaflet@1.9.4/dist/images/layers.png', 'https://unpkg.com/leaflet@1.9.4/dist/images/layers-2x.png',
  'https://cdn.plot.ly/plotly-2.35.2.min.js'];
const BASE_TILE_HOSTS = ['tile.openstreetmap.org', 'tile.opentopomap.org'];
const TERRAIN_PREFIX = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    await shell.addAll(SHELL_FILES);
    const libs = await caches.open(LIBS);
    for (const url of LIB_FILES) {
      try {
        if (!(await libs.match(url))) await libs.put(url, await fetchForCache(url));
      } catch (err) { /* stored later, on first use */ }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('reisewetter-shell-') && name !== SHELL) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.includes('/data/')) return; // climate data and manifest: the app handles these
    event.respondWith(networkFirst(req));
  } else if (LIB_FILES.includes(req.url)) {
    event.respondWith(libFirst(req));
  } else if (BASE_TILE_HOSTS.includes(url.hostname)) {
    event.respondWith(tile(req, TILE_MAX_AGE));
  } else if (req.url.startsWith(TERRAIN_PREFIX)) {
    event.respondWith(tile(req, Infinity)); // terrain heights don't change
  }
});

// A CORS copy where the server allows it (it takes far less browser storage than an opaque one).
async function fetchForCache(url) {
  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (res.ok) return res;
  } catch (err) { /* no CORS: fall through */ }
  return fetch(url, { mode: 'no-cors' });
}

async function networkFirst(req) {
  const cache = await caches.open(SHELL);
  const network = fetch(req).then((res) => {
    if (res.ok) cache.put(req, res.clone());
    return res;
  });
  const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT));
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
  } catch (err) { /* offline */ }
  const stored = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
  return stored || network;
}

async function libFirst(req) {
  const cache = await caches.open(LIBS);
  const stored = await cache.match(req.url);
  if (stored) return stored;
  const res = await fetchForCache(req.url);
  cache.put(req.url, res.clone()).catch(() => {});
  return res;
}

let putsSinceTrim = 0;
async function tile(req, maxAge) {
  const cache = await caches.open(TILES);
  const stored = await cache.match(req.url);
  const age = stored ? Date.now() - Number(stored.headers.get('sw-fetched') || 0) : Infinity;
  if (stored && age < maxAge) return stored;
  try {
    let res;
    try {
      res = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    } catch (err) {
      return await fetch(req); // server without CORS: pass through, don't store
    }
    if (!res.ok) return stored || res;
    const body = await res.clone().arrayBuffer();
    const headers = new Headers(res.headers);
    headers.set('sw-fetched', String(Date.now()));
    cache.put(req.url, new Response(body, { status: 200, headers })).then(() => {
      if (++putsSinceTrim >= 100) { putsSinceTrim = 0; trimTiles(cache); }
    }).catch(() => {});
    return res;
  } catch (err) {
    if (stored) return stored;
    throw err;
  }
}

async function trimTiles(cache) {
  const keys = await cache.keys(); // oldest first
  for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]);
}
