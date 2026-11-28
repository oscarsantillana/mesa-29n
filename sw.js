/* Mesa 29N · service worker. Guarda toda la app en el dispositivo tras la
   primera carga (HTTPS o localhost) para que funcione sin conexión. */
const VERSION = '2026-11-28.6';
const CACHE = `mesa29n-${VERSION}`;

const PAGINAS = Array.from({ length: 37 }, (_, i) => `pdf/paginas/p-${String(i + 1).padStart(2, '0')}.jpg`);
const PRECACHE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/styles.css',
  'js/app.js',
  'js/data.js',
  'js/logic.js',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'pdf/manual-mesa-29n-2026.pdf',
  ...PAGINAS,
];
// Exportado para las pruebas (no afecta al navegador).
if (typeof module !== 'undefined') module.exports = { PRECACHE, VERSION };

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mesa29n-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Safari pide los PDF por rangos: responde 206 a partir del archivo guardado.
async function respuestaRango(request, response) {
  const range = request.headers.get('range');
  const m = /^bytes=(\d*)-(\d*)$/.exec(range || '');
  if (!m) return response;
  const buf = await response.arrayBuffer();
  const size = buf.byteLength;
  let start = m[1] === '' ? size - Number(m[2]) : Number(m[1]);
  let end = m[1] !== '' && m[2] !== '' ? Number(m[2]) : size - 1;
  start = Math.max(0, start);
  end = Math.min(end, size - 1);
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': response.headers.get('Content-Type') || 'application/pdf',
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Navegación: siempre la app guardada (funciona sin red).
    if (req.mode === 'navigate') {
      const propio = await cache.match(req, { ignoreSearch: true });
      if (propio) return req.headers.has('range') ? respuestaRango(req, propio) : propio;
      const hit = (await cache.match('index.html')) || (await cache.match('./'));
      if (hit) return hit;
      return fetch(req);
    }
    const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
    if (hit) return req.headers.has('range') ? respuestaRango(req, hit) : hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.status === 200 && !req.headers.has('range')) cache.put(req, res.clone());
      return res;
    } catch {
      return new Response('Sin conexión y este recurso no está guardado.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.tipo !== 'estado' || !event.ports[0]) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    let guardados = 0;
    for (const u of PRECACHE) if (await cache.match(u, { ignoreSearch: true })) guardados++;
    event.ports[0].postMessage({ version: VERSION, guardados, total: PRECACHE.length });
  })());
});
