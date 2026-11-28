import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { FASES, INCIDENCIAS, CICLO_VOTANTE, ACTORES, CATEGORIAS, INDICE_MANUAL, CONTEXTO, PDF_PAGES } from '../js/data.js';
import * as L from '../js/logic.js';
import http from 'node:http';
import { servir, resolverRuta } from './server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const incIds = new Set(INCIDENCIAS.map((i) => i.id));
const pasos = FASES.flatMap((f) => f.pasos);
const T = (h, m = 0, sg = 0, ms = 0) => new Date(2026, 10, 29, h, m, sg, ms);

test('datos: ids únicos y referencias válidas', () => {
  const ids = pasos.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'ids de pasos repetidos');
  assert.equal(incIds.size, INCIDENCIAS.length, 'ids de incidencias repetidos');
  const cats = new Set(CATEGORIAS.map((c) => c.id));
  for (const p of pasos) {
    assert.ok(p.titulo && p.hacer.length && p.hecho, `paso incompleto ${p.id}`);
    assert.ok(p.quien.length && p.quien.every((k) => ACTORES[k]), `quién inválido en ${p.id}`);
    for (const i of p.inc || []) assert.ok(incIds.has(i), `${p.id} → incidencia inexistente ${i}`);
  }
  for (const i of INCIDENCIAS) {
    assert.ok(cats.has(i.cat), `categoría inválida ${i.id}`);
    assert.ok(i.quien.every((k) => ACTORES[k]), `quién inválido ${i.id}`);
    for (const r of i.rel || []) assert.ok(incIds.has(r), `${i.id} → relacionada inexistente ${r}`);
  }
  for (const c of CICLO_VOTANTE) for (const i of c.inc || []) assert.ok(incIds.has(i));
});

test('datos: todas las páginas citadas existen (1–37) y hay imagen para cada una', () => {
  const todas = [
    ...FASES.flatMap((f) => [...f.pdf, ...f.pasos.flatMap((p) => p.pdf)]),
    ...INCIDENCIAS.flatMap((i) => i.pdf), ...CICLO_VOTANTE.flatMap((c) => c.pdf), ...INDICE_MANUAL.map((m) => m.pagina),
  ];
  for (const p of todas) assert.ok(Number.isInteger(p) && p >= 1 && p <= PDF_PAGES, `página fuera de rango: ${p}`);
  for (let p = 1; p <= PDF_PAGES; p++) {
    assert.ok(fs.existsSync(path.join(root, `pdf/paginas/p-${String(p).padStart(2, '0')}.jpg`)), `falta imagen de la página ${p}`);
  }
  for (const i of INCIDENCIAS) assert.ok(i.pdf.length, `incidencia sin página ${i.id}`);
});

test('datos: no hay teléfonos ni URLs inventadas', () => {
  const txt = fs.readFileSync(path.join(root, 'js/data.js'), 'utf8');
  assert.doesNotMatch(txt, /\b\d{3}[ .-]?\d{3}[ .-]?\d{3}\b/, 'parece un número de teléfono');
  assert.doesNotMatch(txt, /https?:\/\//, 'no debe haber URLs externas en los datos');
});

test('datos: excepciones obligatorias cubiertas', () => {
  for (const id of ['falta-presidencia', 'menos-de-tres', 'no-constituida-10', 'documentos-identidad', 'midni',
    'letra-c', 'no-figura-censo', 'tarjeta-censal', 'correccion-errores', 'discrepancia-censal', 'braille',
    'accesibilidad-general', 'correo-sin-certificado', 'correo-reintegro', 'interrupcion', 'suspension',
    'voto-nulo', 'voto-blanco', 'senado-limite', 'interventor-voto']) {
    assert.ok(incIds.has(id), `falta incidencia ${id}`);
  }
  const disc = INCIDENCIAS.find((i) => i.id === 'discrepancia-censal');
  assert.deepEqual([...disc.pdf].sort((a, b) => a - b), [26, 29, 33]);
  const corr = INCIDENCIAS.find((i) => i.id === 'correccion-errores');
  assert.deepEqual([...corr.pdf].sort((a, b) => a - b), [26, 29, 33]);
  const susp = INCIDENCIAS.find((i) => i.id === 'suspension').actuacion.join(' ');
  assert.match(susp, /PROVINCIAL/);
  assert.equal(CONTEXTO.senadoMax, 3);
  assert.equal(CONTEXTO.provincia, 'Barcelona');
});

test('datos: orden de fases — Congreso antes que Senado, entregas al final', () => {
  const ids = FASES.map((f) => f.id);
  assert.deepEqual(ids, ['apertura', 'votacion', 'cierre', 'congreso', 'senado', 'documentacion']);
  assert.equal(FASES.find((f) => f.id === 'senado').requiere, 'congreso');
  const doc = FASES.find((f) => f.id === 'documentacion').pasos;
  assert.deepEqual(doc.filter((p) => p.entrega).map((p) => p.id), ['d-entrega12', 'd-entrega3']);
});

test('lógica: tarea actual = primer paso sin marcar, independiente del reloj', () => {
  let s = L.estadoInicial();
  assert.equal(L.tareaActual(s).id, 'a-presencia');
  s = L.alternar(s, 'a-presencia', T(8, 2));
  assert.equal(L.tareaActual(s).id, 'a-interventores');
  assert.equal(s.fase, 'apertura', 'la fase no avanza sola');
  s = L.alternar(s, 'a-presencia');
  assert.equal(L.tareaActual(s).id, 'a-presencia', 'desmarcar vuelve a poner la tarea');
});

test('lógica: Senado bloqueado hasta completar Congreso', () => {
  let s = L.estadoInicial();
  assert.equal(L.puedeEntrar(s, 'senado'), false);
  assert.equal(L.irAFase(s, 'senado').fase, 'apertura');
  assert.equal(L.alternar(s, 's-abrir'), s, 'no se pueden marcar pasos del Senado');
  for (const p of L.fase('congreso').pasos) s = L.alternar(s, p.id);
  assert.equal(L.puedeEntrar(s, 'senado'), true);
  assert.equal(L.irAFase(s, 'senado').fase, 'senado');
});

test('lógica: conclusión solo con 1+2 y 3 confirmados, en cualquier orden', () => {
  let s = L.estadoInicial();
  s = L.alternar(s, 'd-entrega3');
  assert.equal(L.concluida(s), false);
  s = L.alternar(s, 'd-entrega12');
  assert.equal(L.concluida(s), true);
  s = L.alternar(s, 'd-entrega3');
  assert.equal(L.concluida(s), false, 'deshacer una entrega revierte la conclusión');
});

test('lógica: interrupciones, prórroga y hora de cierre', () => {
  let s = L.estadoInicial();
  s = L.iniciarInterrupcion(s, T(11, 0));
  assert.equal(L.iniciarInterrupcion(s, T(11, 5)), s, 'no se abren dos a la vez');
  assert.equal(L.prorrogaMs(s, T(11, 25)), 25 * 60000);
  s = L.terminarInterrupcion(s, T(11, 40));
  assert.equal(L.prorrogaMs(s, T(15)), 40 * 60000);
  s = L.iniciarInterrupcion(s, T(13, 0));
  s = L.terminarInterrupcion(s, T(13, 10, 30));
  assert.equal(L.cierreTexto(s, T(15)), '20:50:30', '40 min + 10 min 30 s, sin redondear');
  s = L.reabrirUltima(s);
  assert.ok(L.interrupcionAbierta(s), 'reabrir deshace un «Reanudar» erróneo');
  s = L.borrarInterrupcion(s, 1);
  assert.equal(L.prorrogaMs(s, T(15)), 40 * 60000);
  assert.equal(L.duracionTexto(65 * 60000), '1:05:00');
});

test('lógica: carga robusta y conservación de fechas al reabrir', () => {
  const mem = new Map();
  const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  let s = L.estadoInicial();
  s = L.alternar(s, 'a-presencia', T(8, 1));
  s = L.iniciarInterrupcion(s, T(10, 0));
  s = L.irAFase(s, 'votacion');
  L.guardar(st, s);
  const r = L.cargar(st);
  assert.deepEqual(r, s);
  assert.equal(L.prorrogaMs(r, T(10, 30)), 30 * 60000, 'la interrupción abierta sigue contando tras reabrir');
  mem.set(L.STORAGE_KEY, '{roto');
  assert.deepEqual(L.cargar(st), L.estadoInicial());
  mem.set(L.STORAGE_KEY, JSON.stringify({ fase: 'xx', hechos: { nope: 'x', 'a-presencia': 'no-fecha' }, interrupciones: [{ inicio: 'mal' }] }));
  assert.deepEqual(L.cargar(st), L.estadoInicial());
});

test('service worker: todos los archivos precacheados existen', () => {
  const code = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const ctx = { self: { addEventListener() {}, location: { origin: 'x' } }, module: { exports: {} } };
  vm.runInNewContext(code, ctx);
  const { PRECACHE } = ctx.module.exports;
  assert.ok(PRECACHE.length > 40);
  for (const u of PRECACHE) {
    if (u === './') continue;
    assert.ok(fs.existsSync(path.join(root, u)), `falta ${u}`);
  }
  // Todo lo que carga index.html está precacheado.
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const [, ref] of html.matchAll(/(?:href|src)="([^"#:]+)"/g)) assert.ok(PRECACHE.includes(ref), `index.html usa ${ref} sin precache`);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  for (const i of manifest.icons) assert.ok(PRECACHE.includes(i.src), `icono ${i.src} sin precache`);
  assert.equal(manifest.display, 'standalone');
});

test('prórroga: duración exacta, sin redondear al minuto (PDF 11, 24)', () => {
  let s = L.estadoInicial();
  s = L.iniciarInterrupcion(s, T(11, 0, 0));
  s = L.terminarInterrupcion(s, T(11, 4, 1));
  assert.equal(L.prorrogaMs(s), 4 * 60000 + 1000);
  assert.equal(L.cierreTexto(s), '20:04:01', '4 min 1 s → 20:04:01, no 20:05');
  assert.equal(L.duracionLarga(L.prorrogaMs(s)), '4 min 1 s');
  // Sin segundos sueltos se muestra HH:MM.
  let r = L.iniciarInterrupcion(L.estadoInicial(), T(10, 0));
  r = L.terminarInterrupcion(r, T(10, 4));
  assert.equal(L.cierreTexto(r), '20:04');
  assert.equal(L.duracionLarga(L.prorrogaMs(r)), '4 min');
});

test('prórroga: se suman los intervalos y se trunca una sola vez', () => {
  let s = L.estadoInicial();
  // 30,6 s + 30,6 s = 61,2 s → 1 min 1 s (truncar por separado daría 1 min 0 s; redondear arriba, 1 min 2 s).
  s = L.iniciarInterrupcion(s, T(10, 0, 0, 0));
  s = L.terminarInterrupcion(s, T(10, 0, 30, 600));
  s = L.iniciarInterrupcion(s, T(11, 0, 0, 0));
  s = L.terminarInterrupcion(s, T(11, 0, 30, 600));
  assert.equal(L.prorrogaMs(s), 61200);
  assert.equal(L.cierreTexto(s), '20:01:01');
  assert.equal(L.duracionLarga(61200), '1 min 1 s');
  assert.equal(L.duracionLarga(3600000), '1 h');
  assert.equal(L.duracionLarga(3605000), '1 h 0 min 5 s');
  assert.equal(L.horaTexto(20 * 3600), '20:00');
});

test('interrupción: llegar a una hora no es superarla (PDF 24–25)', () => {
  const H = L.LIMITE_INTERRUPCION_MS;
  assert.equal(L.nivelInterrupcion(10 * 60000), null);
  assert.equal(L.nivelInterrupcion(50 * 60000), 'cerca');
  assert.equal(L.nivelInterrupcion(H - 1000), 'cerca');
  assert.equal(L.nivelInterrupcion(H), 'limite', 'exactamente una hora es el máximo, no lo supera');
  assert.equal(L.nivelInterrupcion(H + 999), 'limite', 'precisión de segundos');
  assert.equal(L.nivelInterrupcion(H + 1000), 'supera');
});

test('suspensión: solo se registra de forma expresa, se conserva y se puede anular', () => {
  let s = L.estadoInicial();
  assert.equal(s.suspension, null);
  s = L.iniciarInterrupcion(s, T(11));
  // Pasar de una hora no suspende nada por sí solo.
  assert.equal(L.nivelInterrupcion(L.prorrogaMs(s, T(12, 30))), 'supera');
  assert.equal(s.suspension, null);
  s = L.registrarSuspension(s, T(12, 31));
  assert.equal(s.suspension.en, T(12, 31).toISOString());
  assert.equal(L.registrarSuspension(s, T(13)), s, 'no se registra dos veces');
  const mem = new Map();
  const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  assert.equal(L.guardar(st, s), true);
  assert.deepEqual(L.cargar(st).suspension, s.suspension, 'la suspensión sobrevive a recargar');
  s = L.anularSuspension(s);
  assert.equal(s.suspension, null, 'una marca accidental se puede anular');
  assert.equal(L.normalizar({ suspension: { en: 'mal' } }).suspension, null);
});

test('conclusión: entregas confirmadas ≠ jornada verificada', () => {
  let s = L.estadoInicial();
  s = L.alternar(s, 'd-entrega12');
  s = L.alternar(s, 'd-entrega3');
  assert.equal(L.concluida(s), true, 'las dos entregas se confirman por separado y bastan para el fin de funciones');
  assert.equal(L.jornadaVerificada(s), false, 'pero no hay control completo con todo lo demás sin marcar');
  const grupos = L.pendientesJornada(s);
  assert.equal(grupos[0].fase.id, 'apertura');
  assert.ok(grupos.every((g) => g.pasos.every((p) => !p.entrega)));
  for (const f of FASES) for (const p of f.pasos) if (!p.entrega) s = L.alternar(s, p.id);
  assert.equal(L.pendientesJornada(s).length, 0);
  assert.equal(L.jornadaVerificada(s), true);
  assert.equal(L.jornadaVerificada(L.iniciarInterrupcion(s)), false, 'una interrupción abierta impide el control completo');
  assert.equal(L.jornadaVerificada(L.registrarSuspension(s)), false);
});

test('cambio de fase: los avisos cubren saltos hacia delante, no hacia atrás', () => {
  let s = L.estadoInicial();
  const a = L.avisosCambioFase(s, 'documentacion');
  assert.deepEqual(a.grupos.map((g) => g.fase.id), ['apertura', 'votacion', 'cierre', 'congreso', 'senado']);
  assert.equal(a.total, ['apertura', 'votacion', 'cierre', 'congreso', 'senado'].reduce((n, id) => n + L.fase(id).pasos.length, 0));
  assert.equal(L.avisosCambioFase(s, 'votacion').grupos.length, 1, 'avanzar una fase solo lista la actual');
  s = L.iniciarInterrupcion(L.irAFase(s, 'votacion'), T(11));
  assert.equal(L.avisosCambioFase(s, 'cierre').interrupcion, true);
  const atras = L.avisosCambioFase(s, 'apertura');
  assert.deepEqual([atras.total, atras.interrupcion], [0, false]);
});

test('almacenamiento: fallos detectados sin perder el estado en memoria', () => {
  const s = L.alternar(L.estadoInicial(), 'a-presencia', T(8));
  // Escritura que lanza (cuota, bloqueo).
  assert.equal(L.guardar({ setItem() { throw new Error('QuotaExceededError'); }, getItem: () => null }, s), false);
  // Escritura que «no hace nada» (como el falso almacén anterior): también es fallo.
  assert.equal(L.guardar({ setItem() {}, getItem: () => null }, s), false);
  // Lectura bloqueada: ok=false para no sustituir el estado por uno vacío.
  const r = L.leer({ getItem() { throw new Error('SecurityError'); } });
  assert.equal(r.ok, false);
  const vacio = L.leer({ getItem: () => null });
  assert.deepEqual([vacio.ok, vacio.existe], [true, false]);
  const roto = L.leer({ getItem: () => '{roto' });
  assert.deepEqual([roto.ok, roto.estado], [true, L.estadoInicial()]);
});

test('fusionar: lo guardado nunca se pierde al unir los cambios de la sesión', () => {
  // Jornada previa guardada: votación, una marca, una interrupción cerrada y otra abierta.
  let disco = L.alternar(L.estadoInicial(), 'a-presencia', T(8));
  disco = L.irAFase(disco, 'votacion');
  disco = L.terminarInterrupcion(L.iniciarInterrupcion(disco, T(10)), T(10, 4, 1));
  disco = L.iniciarInterrupcion(disco, T(11));
  // Sesión que no pudo leer (parte en blanco) y marcó otro paso.
  const blanco = L.estadoInicial();
  const mem = L.alternar(blanco, 'a-urnas', T(12));
  const { estado: u, avisos } = L.fusionar(blanco, mem, disco);
  assert.ok(u.hechos['a-presencia'] && u.hechos['a-urnas']);
  assert.equal(u.fase, 'votacion');
  assert.deepEqual(u.interrupciones, disco.interrupciones);
  assert.deepEqual(avisos, []);
  // Sin cambios en la sesión, el resultado es exactamente lo guardado.
  assert.deepEqual(L.fusionar(blanco, blanco, disco).estado, disco);
  // Con base conocida: desmarcar y cerrar la interrupción en la sesión se respeta.
  let m2 = L.alternar(disco, 'a-presencia');
  m2 = L.terminarInterrupcion(m2, T(11, 30));
  const u2 = L.fusionar(disco, m2, disco).estado;
  assert.equal(u2.hechos['a-presencia'], undefined);
  assert.equal(L.interrupcionAbierta(u2), null);
  assert.equal(u2.interrupciones.length, 2);
  // Disco desaparecido o igual a la base: la memoria gana.
  assert.deepEqual(L.fusionar(disco, m2, disco).estado, L.normalizar(m2));
});

test('fusionar: los casos ambiguos se resuelven con regla fija y se avisan', () => {
  let disco = L.irAFase(L.estadoInicial(), 'votacion');
  disco = L.iniciarInterrupcion(disco, T(10));
  disco = L.registrarSuspension(disco, T(11));
  const blanco = L.estadoInicial();
  let mem = L.irAFase(blanco, 'cierre');
  mem = L.iniciarInterrupcion(mem, T(12));
  mem = L.registrarSuspension(mem, T(12, 30));
  const { estado: u, avisos } = L.fusionar(blanco, mem, disco);
  assert.equal(u.fase, 'cierre', 'la fase más avanzada');
  assert.deepEqual(u.interrupciones, [{ inicio: T(10).toISOString(), fin: null }], 'una sola abierta: la primera');
  assert.equal(u.suspension.en, T(11).toISOString(), 'la suspensión más antigua');
  assert.deepEqual(avisos.sort(), ['fase', 'interrupcion', 'suspension']);
  // Una fase que no se puede abrir (Senado sin Congreso completo) no se impone.
  const m3 = { ...blanco, fase: 'senado' };
  assert.equal(L.fusionar(blanco, m3, disco).estado.fase, 'votacion');
});

test('fusionar: interrupciones solapadas se conservan y se avisan, sin inventar datos', () => {
  const blanco = L.estadoInicial();
  // Guardada abierta desde las 10:00; en la sesión se anotó 10:30–10:40.
  const disco = L.iniciarInterrupcion(L.irAFase(blanco, 'votacion'), T(10));
  const mem = L.terminarInterrupcion(L.iniciarInterrupcion(blanco, T(10, 30)), T(10, 40));
  const r1 = L.fusionar(blanco, mem, disco);
  assert.equal(r1.estado.interrupciones.length, 2);
  assert.ok(r1.avisos.includes('solape'));
  assert.equal(r1.solapes.length, 1);
  assert.equal(L.cierreTexto(r1.estado, T(10, 45)), '20:45');
  // Guardada 10:00–10:04; en la sesión, 10:02–10:06.
  const d2 = L.terminarInterrupcion(L.iniciarInterrupcion(blanco, T(10)), T(10, 4));
  const m2 = L.terminarInterrupcion(L.iniciarInterrupcion(blanco, T(10, 2)), T(10, 6));
  const r2 = L.fusionar(blanco, m2, d2);
  assert.equal(r2.estado.interrupciones.length, 2);
  assert.deepEqual(r2.avisos, ['solape']);
  assert.equal(L.cierreTexto(r2.estado), '20:06');
  // Consecutivas sin solape: sin aviso.
  const m3 = L.terminarInterrupcion(L.iniciarInterrupcion(blanco, T(10, 4)), T(10, 6));
  assert.deepEqual(L.fusionar(blanco, m3, d2).avisos, []);
});

test('datos: el inicio de la votación no exige que haya votado nadie (PDF 9)', () => {
  const p = FASES.find((f) => f.id === 'votacion').pasos.find((x) => x.id === 'v-inicio');
  assert.match(p.hecho, /09:00/);
  assert.match(p.hecho, /constituida/);
  assert.doesNotMatch(p.hecho, /ha empezado a votar/);
});

test('servidor local: rutas fuera de la raíz y mal formadas', () => {
  const base = path.join(root, 'sub');
  assert.equal(resolverRuta('/%E0%A4%A', root).status, 400);
  assert.equal(resolverRuta('/a%00b', root).status, 400);
  assert.equal(resolverRuta('/..%2f..%2fetc%2fpasswd', root).status, 403);
  assert.equal(resolverRuta('/..%2f29N-old%2fx', root).status, 403, 'carpeta hermana con el mismo prefijo');
  assert.equal(resolverRuta('/../sub-hermano/x', base).status, undefined, 'la URL normaliza «..» literal');
  assert.equal(resolverRuta('/..%2fsub-hermano%2fx', base).status, 403, 'una carpeta hermana con el mismo prefijo queda fuera');
  assert.equal(resolverRuta('/', root).file, path.join(root, 'index.html'));
  assert.equal(resolverRuta('/js/app.js?x=1', root).file, path.join(root, 'js', 'app.js'));
});

test('servidor local: responde 4xx sin caerse', async () => {
  const server = await servir(0);
  const { port } = server.address();
  const pedir = (p) => new Promise((ok, ko) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET' }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); });
    req.on('error', ko);
    req.end();
  });
  try {
    assert.equal(await pedir('/%E0%A4%A'), 400);
    assert.equal(await pedir('/..%2f..%2f..%2fetc%2fpasswd'), 403);
    assert.equal(await pedir('/a%00b'), 400);
    assert.equal(await pedir('/no-existe.txt'), 404);
    assert.equal(await pedir('/js'), 404, 'un directorio no se sirve');
    assert.equal(await pedir('/'), 200, 'sigue respondiendo tras las peticiones malas');
    assert.equal(await pedir('/sw.js'), 200);
  } finally {
    server.close();
  }
});

test('búsqueda de incidencias: palabras cotidianas y variantes llevan a su ficha', async () => {
  const { BUSQUEDA_ALIAS, BUSQUEDA_SINONIMOS } = await import('../js/data.js');
  const ids = (q) => L.buscarIncidencias(q).map((i) => i.id);
  const casos = {
    policia: 'orden-publico', 'policía': 'orden-publico', mossos: 'orden-publico', 'guardia urbana': 'orden-publico',
    carnet: 'documentos-identidad', presidente: 'falta-presidencia', presidenta: 'falta-presidencia',
    ciego: 'acc-visual', ciega: 'acc-visual', sordo: 'acc-sorda-oral', jez: 'menos-de-tres', periodista: 'medios',
    braile: 'braille', papeletas: 'faltan-papeletas', interventora: 'interventor-tarde', midni: 'midni',
  };
  for (const [q, id] of Object.entries(casos)) assert.ok(ids(q).includes(id), `«${q}» → ${id}`);
  assert.ok(ids('sordo').includes('acc-lengua-signos'));
  assert.equal(ids('policia')[0], 'orden-publico', 'la ficha con el término cotidiano va primero');
  assert.deepEqual(ids('mossos midni'), [], 'todas las palabras deben aparecer');
  assert.equal(L.buscarIncidencias('').length, INCIDENCIAS.length);
  // Los alias solo apuntan a fichas existentes y no alteran el texto visible.
  for (const id of Object.keys(BUSQUEDA_ALIAS)) assert.ok(INCIDENCIAS.some((i) => i.id === id), id);
  for (const [k, v] of Object.entries(BUSQUEDA_SINONIMOS)) assert.equal(k, L.normTexto(k), `sinónimo normalizado: ${k}`), assert.ok(v.length);
  assert.ok(INCIDENCIAS.every((i) => !/mossos|guardia urbana/i.test([i.titulo, ...i.actuacion, i.nota || ''].join(' '))));
});

test('ciclo de votante: diferencia altas/bajas, recuerda apéndice de correo sin C y copias de interventores en otra Mesa (PDF 6–7, 9–10, 26)', () => {
  const pasoCenso = CICLO_VOTANTE[2];
  const txtCenso = [pasoCenso.texto, ...(pasoCenso.detalle || []), pasoCenso.alerta || ''].join(' ');
  assert.match(txtCenso, /censo de la Mesa/i);
  assert.match(txtCenso, /apéndice de altas/i);
  assert.match(pasoCenso.alerta, /no puede votar aquí si figura en el apéndice de bajas/i, 'bajas excluye a cualquiera, no solo a las altas');
  assert.match(txtCenso, /certificación censal específica de alta.*sentencia judicial que reconozca su derecho a votar en esta Mesa/i);
  assert.match(txtCenso, /interventor acreditado en esta Mesa vota al final.*censado en la provincia de Barcelona para todos los procesos/i);
  assert.match(pasoCenso.alerta, /apéndice de solicitantes de voto por correo.*aunque falte la «C»/i);
  assert.match(pasoCenso.alerta, /copias de nombramientos.*interventores en otra Mesa/i);
  assert.match(pasoCenso.alerta, /no puede votar presencialmente/i);
  assert.deepEqual([...pasoCenso.pdf].sort((a, b) => a - b), [6, 7, 9, 10, 12, 26]);
  for (const id of ['letra-c', 'interventor-otra-mesa', 'interventor-voto', 'no-figura-censo', 'tarjeta-censal']) {
    assert.ok(pasoCenso.inc.includes(id), `falta enlace a ficha ${id}`);
  }
  const otraMesa = INCIDENCIAS.find((i) => i.id === 'interventor-otra-mesa');
  assert.deepEqual([...otraMesa.pdf].sort((a, b) => a - b), [7, 26]);
  assert.match(otraMesa.actuacion.join(' '), /doble voto/i);
  const letraC = INCIDENCIAS.find((i) => i.id === 'letra-c');
  assert.deepEqual([...letraC.pdf].sort((a, b) => a - b), [6, 10, 26]);
  assert.match(letraC.actuacion.join(' '), /aunque falte la «C»/i);
});

test('ciclo de votante: seis acciones en orden, una por actor, y la Presidencia (tú) con el sobre a la vista (PDF 9–10)', () => {
  assert.deepEqual(CICLO_VOTANTE.map((c) => c.quien.join('')), ['E', 'V', 'V', 'P', 'E', 'V']);
  assert.deepEqual(CICLO_VOTANTE.filter((c) => c.tu).map((c) => c.quien), [['P']], 'solo el paso de la Presidencia se destaca');
  for (const c of CICLO_VOTANTE) {
    assert.ok(c.texto.length <= 70, `acción breve: ${c.texto}`);
    assert.ok(c.pdf.length >= 1);
  }
  const tu = CICLO_VOTANTE.find((c) => c.tu);
  const txt = [tu.texto, ...tu.detalle].join(' ');
  assert.match(txt, /sobre de votación cerrado/i);
  assert.match(txt, /a la vista del público.*no lo ocultes/i);
  assert.match(txt, /en voz alta su nombre y añade «vota»/i);
  assert.match(txt, /devuélvele el sobre para que lo introduzca en la urna/i);
  assert.deepEqual(tu.pdf, [10]);
  assert.match(CICLO_VOTANTE[4].texto, /urna/);
  const ident = [CICLO_VOTANTE[1].texto, ...CICLO_VOTANTE[1].detalle].join(' ');
  assert.match(ident, /original/i);
  assert.match(ident, /DNI \(también con MiDNI\), pasaporte o carné de conducir con fotografía/);
  assert.match(ident, /caducados.*Nunca fotocopias/);
  assert.match([...CICLO_VOTANTE[5].detalle].join(' '), /«x» en la columna/);
});

test('discrepancia censal y guía Markdown: recogen PDF 26, 29 y 33 sin dictar resolución', () => {
  for (const id of ['correccion-errores', 'discrepancia-censal']) {
    const f = INCIDENCIAS.find((i) => i.id === id);
    const txt = [f.titulo, ...f.actuacion, f.nota || ''].join(' ');
    assert.deepEqual([...f.pdf].sort((a, b) => a - b), [26, 29, 33], `${id} cita 26, 29 y 33`);
    assert.match(txt, /PDF 26/);
    assert.match(txt, /acta de sesión/i);
    assert.match(txt, /PDF 29/);
    assert.match(txt, /escrutinio del Senado/i);
    assert.match(txt, /PDF 33/);
    assert.match(txt, /nota al pie/i);
    assert.match(txt, /resumen numérico/i);
    assert.match(txt, /no suma|no altera/i);
    assert.match(txt, /Junta Electoral de Zona/i);
  }
  const disc = INCIDENCIAS.find((i) => i.id === 'discrepancia-censal');
  assert.match(disc.nota, /sin dictar una resolución/i);
  const md = fs.readFileSync(path.join(root, 'manual-mesa-electoral-29n-2026.md'), 'utf8');
  assert.match(md, /PDF 26.*acta de sesión/i);
  assert.match(md, /PDF 29.*De corrección de errores materiales/i);
  assert.match(md, /PDF 33.*resumen numérico/i);
  assert.match(md, /sin dictar una resolución/i);
  assert.match(md, /Junta Electoral de Zona/i);
  assert.match(md, /apéndice de solicitantes de voto por correo aunque falte la «C»/i);
  assert.match(md, /acreditada como interventora en otra Mesa/i);
});

test('búsqueda de incidencias: frases naturales nuevas sin falsos positivos obvios', () => {
  const ids = (q) => L.buscarIncidencias(q).map((i) => i.id);
  // Nuevas consultas objetivo
  assert.equal(ids('se han acabado las papeletas')[0], 'faltan-papeletas');
  assert.equal(ids('se acabaron las papeletas')[0], 'faltan-papeletas');
  assert.equal(ids('reposición de papeletas')[0], 'faltan-papeletas');
  assert.equal(ids('reponer papeletas')[0], 'faltan-papeletas');
  assert.deepEqual(ids('interventor de otra provincia'), ['interventor-voto']);
  assert.equal(ids('interventora de otra provincia')[0], 'interventor-voto');
  assert.equal(ids('doble voto')[0], 'interventor-otra-mesa');
  assert.equal(ids('voto doble')[0], 'interventor-otra-mesa');
  // Evita falsos positivos obvios y preserva consultas vecinas
  assert.deepEqual(ids('se han perdido las urnas'), []);
  assert.deepEqual(ids('se han acabado las urnas'), []);
  assert.deepEqual(ids('interventor de marte'), []);
  assert.deepEqual(ids('doble papeleta'), []);
  assert.ok(!ids('sobre sin papeleta').includes('faltan-papeletas'), '«sobre sin papeleta» no debe devolver faltan-papeletas');
  assert.ok(ids('sobre sin papeleta').includes('voto-blanco'));
  assert.equal(ids('interventor en otra mesa')[0], 'interventor-otra-mesa', '«interventor en otra mesa» mantiene primero interventor-otra-mesa');
  assert.ok(!ids('interventor de otra provincia').includes('interventor-otra-mesa'));
});

test('actualización de caché: nueva VERSION conserva el esquema de almacenamiento de una jornada iniciada', () => {
  const code = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const ctx = { self: { addEventListener() {}, location: { origin: 'x' } }, module: { exports: {} } };
  vm.runInNewContext(code, ctx);
  assert.equal(ctx.module.exports.VERSION, '2026-11-28.7');
  assert.equal(L.STORAGE_KEY, 'mesa29n.v1');
  const previa = {
    v: 1,
    fase: 'votacion',
    hechos: { 'a-presencia': '2026-11-29T07:30:00.000Z', 'a-censo': '2026-11-29T07:45:00.000Z', 'v-inicio': '2026-11-29T08:00:00.000Z' },
    interrupciones: [{ inicio: '2026-11-29T09:15:00.000Z', fin: '2026-11-29T09:20:00.000Z' }],
    suspension: null,
  };
  assert.deepEqual(L.normalizar(previa), previa);
});
