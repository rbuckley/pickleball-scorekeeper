// Offline support: network first, cache as the fallback. Bump the version when
// files are added or removed.
const PREFIX = 'pickleball-scorekeeper-';
const CACHE = `${PREFIX}v6`;
const ASSETS = [
  './', './index.html', './css/styles.css', './js/app.js', './js/model.js', './js/store.js',
  './js/cloud.js', './js/firebase-config.js', './js/roster.js', './js/locations.js', './js/vendor/firebase.js',
  './manifest.webmanifest', './icon.svg', './ball.svg',
  './fonts/barlow-condensed-latin-600-normal.woff2', './fonts/barlow-condensed-latin-700-normal.woff2', './icon-180.png', './icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  // Only this app's old caches: other GitHub Pages sites share the origin.
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function respond(request) {
  const cache = await caches.open(CACHE);
  // Courts often have one bar of signal: don't hang on it when there is a copy.
  const cached = await cache.match(request, { ignoreSearch: true });
  const network = fetch(request.url, { cache: 'no-cache' }).then(async resp => {
    if (resp.ok) await cache.put(request, resp.clone());
    return resp;
  });
  if (!cached) return network;
  const timeout = new Promise(resolve => { setTimeout(resolve, 3000, cached); });
  return Promise.race([network.catch(() => cached), timeout]);
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(respond(event.request));
});
