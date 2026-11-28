// Servidor estático mínimo SOLO para desarrollo y pruebas locales (http://localhost
// cuenta como contexto seguro). Escucha únicamente en 127.0.0.1; no sirve para publicar.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.md': 'text/markdown; charset=utf-8',
};

// Traduce la ruta de la URL a un archivo dentro de `base`.
// Devuelve { status: 400 } si la ruta está mal formada, { status: 403 } si sale de `base`
// y { file } en otro caso (sin comprobar que exista).
export function resolverRuta(urlPath, base = root) {
  let rel;
  try {
    rel = decodeURIComponent(new URL(urlPath, 'http://x').pathname);
  } catch {
    return { status: 400 };
  }
  if (rel.includes('\0')) return { status: 400 };
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(base, `.${path.sep}${rel}`);
  const dentro = path.relative(base, file);
  if (!dentro || dentro.startsWith('..') || path.isAbsolute(dentro)) return { status: 403 };
  return { file, rel };
}

function responder(res, status, texto) {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(texto);
}

export function servir(port = 8029, base = root) {
  const server = http.createServer((req, res) => {
    try {
      const r = resolverRuta(req.url, base);
      if (r.status) { responder(res, r.status, String(r.status)); return; }
      let st;
      try { st = fs.statSync(r.file); } catch { st = null; }
      if (!st || !st.isFile()) { responder(res, 404, '404'); return; }
      const type = TYPES[path.extname(r.file)] || 'application/octet-stream';
      const headers = { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes' };
      if (r.rel.endsWith('/sw.js')) headers['Service-Worker-Allowed'] = '/';
      const stream = fs.createReadStream(r.file);
      stream.on('error', () => responder(res, 500, '500'));
      stream.once('open', () => { res.writeHead(200, headers); stream.pipe(res); });
    } catch {
      responder(res, 400, '400');
    }
  });
  server.on('clientError', (_e, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 8029);
  servir(port).then(() => console.log(`Sirviendo en http://localhost:${port}/ (solo desarrollo local)`));
}
