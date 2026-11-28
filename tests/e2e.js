// Prueba de extremo a extremo en Chromium con viewport de iPhone: flujo, persistencia y modo sin conexión.
// Uso: node tests/e2e.js   (requiere el paquete «playwright» accesible vía NODE_PATH o instalado)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { servir } from './server.js';

const require = createRequire(import.meta.url);
// PW_MODULE: ruta a «playwright» o «playwright-core» si no están en NODE_PATH.
function cargarPlaywright() {
  for (const m of [process.env.PW_MODULE, 'playwright', 'playwright-core'].filter(Boolean)) {
    try { return require(m); } catch { /* siguiente */ }
  }
  throw new Error('No se encuentra playwright (usa NODE_PATH o PW_MODULE)');
}
const pw = cargarPlaywright();
const { devices } = pw;
const BROWSER = process.env.BROWSER || 'chromium'; // chromium | webkit
const PORT = 8031;
const BASE = `http://localhost:${PORT}/`;
const SHOTS = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'mesa29n-'));
fs.mkdirSync(SHOTS, { recursive: true });
const exe = process.env.CHROMIUM_PATH;

let server = await servir(PORT);
// WebKit de Playwright no navega con setOffline y service worker: allí se apaga el origen.
const APAGAR_ORIGEN = BROWSER === 'webkit';
async function sinRed(on) {
  if (!APAGAR_ORIGEN) return ctx.setOffline(on);
  if (on) { server.closeAllConnections(); await new Promise((r) => server.close(r)); } else server = await servir(PORT);
}
const browser = await pw[BROWSER].launch(exe && BROWSER === 'chromium' ? { executablePath: exe } : {});
console.log(`Navegador: ${BROWSER}`);
const { defaultBrowserType, ...iphone } = devices['iPhone 15 Pro'];
const ctx = await browser.newContext({ ...iphone, locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: 'allow' });
const page = await ctx.newPage();
const errores = [];
page.on('pageerror', (e) => errores.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()); });
const ok = (msg) => console.log(`  ✔ ${msg}`);
const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage: false });
const heroTitle = () => page.locator('#ahora [data-hero]').first().textContent();

try {
  await page.goto(BASE);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  ok('service worker registrado y controlando la página');

  assert.equal((await heroTitle()).trim(), 'Comprobar que la Mesa puede constituirse');
  const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.ok(noScroll, 'sin scroll horizontal');
  await shot('01-ahora');
  ok('«Ahora toca» muestra el primer paso de apertura, sin scroll horizontal');

  // Marcar, deshacer, volver a marcar
  await page.locator('#ahora .hero [data-action="toggle"]').first().click();
  assert.equal((await heroTitle()).trim(), 'Recibir a interventores e interventoras');
  await page.locator('#toast-undo').click();
  assert.equal((await heroTitle()).trim(), 'Comprobar que la Mesa puede constituirse');
  ok('marcar avanza la tarea y «Deshacer» la revierte');
  await page.locator('#ahora .hero [data-action="toggle"]').first().click();
  // Desmarcar desde la lista
  await page.locator('#ahora .check[data-id="a-presencia"]').click();
  assert.equal(await page.locator('#ahora .check[data-id="a-presencia"]').getAttribute('aria-pressed'), 'false');
  await page.locator('#ahora .check[data-id="a-presencia"]').click();
  await page.reload();
  assert.equal(await page.locator('#ahora .check[data-id="a-presencia"]').getAttribute('aria-pressed'), 'true');
  ok('las marcas se pueden quitar desde la lista y persisten al recargar');

  // Fallo de escritura posterior: aviso fijo, marcas en memoria, sin recargar al volver
  assert.ok(await page.locator('#save-warn').isHidden());
  await page.evaluate(() => {
    window.__setItemOriginal = Storage.prototype.setItem;
    Storage.prototype.setItem = function () { throw new DOMException('lleno', 'QuotaExceededError'); };
  });
  await page.locator('#ahora .check[data-id="a-interventores"]').click();
  await page.locator('#save-warn').waitFor();
  assert.match(await page.locator('#save-warn').textContent(), /no se han guardado/i);
  assert.match(await page.locator('#toast-text').textContent(), /sin guardar/);
  await page.evaluate(() => { // simula bloquear y desbloquear el iPhone
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.locator('#ahora .check[data-id="a-interventores"]').getAttribute('aria-pressed'), 'true', 'volver a la app no borra la marca en memoria');
  assert.ok(await page.locator('#save-warn').isVisible(), 'el aviso sigue tras volver a la app');
  await page.locator('#ahora .check[data-id="a-urnas"]').click(); // un aviso de «Hecho» no oculta el fallo
  assert.ok(await page.locator('#save-warn').isVisible());
  await shot('02b-sin-guardar');
  await page.evaluate(() => { Storage.prototype.setItem = window.__setItemOriginal; });
  await page.locator('#save-retry').click();
  await page.locator('#save-warn').waitFor({ state: 'hidden' });
  await page.reload();
  assert.equal(await page.locator('#ahora .check[data-id="a-interventores"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#ahora .check[data-id="a-urnas"]').getAttribute('aria-pressed'), 'true');
  // Si la copia guardada desaparece (borrado de datos), volver a la app no vacía las marcas
  await page.evaluate(() => {
    localStorage.removeItem('mesa29n.v1');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.locator('#ahora .check[data-id="a-urnas"]').getAttribute('aria-pressed'), 'true');
  assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('mesa29n.v1')).hechos['a-urnas']), 'se reescribe desde memoria');
  await page.locator('#ahora .check[data-id="a-interventores"]').click();
  await page.locator('#ahora .check[data-id="a-urnas"]').click();
  ok('si falla guardar: aviso fijo, marcas en memoria al volver a la app y recuperación al reintentar');

  // «Hacer esta la fase actual» también avisa de lo pendiente
  await page.locator('.tab[data-tab="fases"]').click();
  await page.locator('.tl[data-id="documentacion"]').click();
  await page.locator('[data-action="hacer-actual"]').click();
  await page.locator('#confirm[open]').waitFor();
  assert.match(await page.locator('#confirm-title').textContent(), /Quedan \d+ pasos sin marcar/);
  assert.match(await page.locator('#confirm-body').textContent(), /Constitución|Votación/);
  await page.locator('#confirm button[value="no"]').click();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mesa29n.v1')).fase), 'apertura');
  await page.locator('[data-action="volver-actual"]').click();
  ok('«Hacer esta la fase actual» avisa de los pasos pendientes y se puede cancelar');

  // Avanzar con pasos pendientes pide confirmación
  await page.locator('[data-action="avanzar"]').click();
  await page.locator('#confirm[open]').waitFor();
  await shot('02-confirmar-avance');
  await page.locator('#confirm button[value="si"]').click();
  await page.locator('#fase-title', { hasText: 'Votación' }).waitFor();
  ok('pasar de fase es manual y avisa de pasos pendientes');

  // Interrupción y prórroga
  await page.locator('[data-action="intr-inicio"]').click();
  await page.locator('#confirm button[value="si"]').click();
  await page.locator('#timer').waitFor();
  await page.evaluate(() => {
    const k = 'mesa29n.v1';
    const s = JSON.parse(localStorage.getItem(k));
    s.interrupciones[0].inicio = new Date(Date.now() - 70 * 60000).toISOString();
    localStorage.setItem(k, JSON.stringify(s));
  });
  await page.reload();
  const t = await page.locator('#timer').textContent();
  assert.match(t, /^1:1\d:\d\d$/, `cronómetro tras recargar: ${t}`);
  await page.locator('#intr-card [role="alert"]').waitFor();
  await page.locator('#intr-card').scrollIntoViewIfNeeded();
  await shot('03-interrupcion');
  assert.match(await page.locator('#intr-warn').textContent(), /Supera una hora/);
  assert.match(await page.locator('#intr-warn').textContent(), /No es automático/);
  // La interrupción abierta se ve en otras pestañas y fases
  await page.locator('.tab[data-tab="consultas"]').click();
  assert.match(await page.locator('#intr-strip').textContent(), /interrumpida/);
  await page.locator('.tab[data-tab="fases"]').click();
  await page.locator('.tl[data-id="cierre"]').click();
  await page.locator('#intr-banner').waitFor();
  assert.match(await page.locator('#intr-banner').textContent(), /sigue interrumpida/);
  assert.match(await page.locator('#intr-banner').textContent(), /Supera una hora/, 'fuera de la tarjeta también se distingue superar la hora');
  await page.locator('[data-action="hacer-actual"]').click();
  await page.locator('#confirm[open]').waitFor();
  assert.match(await page.locator('#confirm-body').textContent(), /sigue interrumpida/);
  await page.locator('#confirm button[value="no"]').click();
  await page.locator('.tab[data-tab="consultas"]').click();
  await page.locator('#intr-strip').click();
  await page.locator('#intr-card').waitFor();
  assert.equal((await page.locator('#fase-title').textContent()).trim(), 'Votación');
  ok('la interrupción abierta se ve en cabecera, en otras fases y al cambiar de fase');

  // Suspensión: solo por decisión expresa, sin flujo ordinario y anulable
  assert.equal(await page.locator('#susp-card').count(), 0, 'superar una hora no suspende sola');
  await page.locator('#intr-warn [data-action="susp-registrar"]').click();
  await page.locator('#confirm[open]').waitFor();
  assert.match(await page.locator('#confirm-body').textContent(), /decisión expresa/);
  await page.locator('#confirm button[value="si"]').click();
  await page.locator('#susp-card').waitFor();
  assert.equal(await page.locator('#ahora .hero').count(), 0, 'sin «Ahora toca» del flujo ordinario');
  assert.equal(await page.locator('[data-action="avanzar"]').count(), 0, 'no invita a pasar a cierre ni escrutinio');
  assert.match(await page.locator('#intr-strip').textContent(), /suspendida/);
  await shot('03b-suspension');
  await page.locator('#susp-card [data-action="susp-anular"]').click();
  await page.locator('#confirm button[value="si"]').click();
  await page.locator('#susp-card').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-action="avanzar"]').count(), 1);
  ok('suspensión registrada solo con confirmación, muestra PDF 25 en vez del cierre y se puede anular');

  await page.locator('[data-action="intr-fin"]').click();
  assert.ok(await page.locator('#intr-strip').isHidden(), 'sin interrupción abierta no hay indicador');
  const cierre = await page.locator('#cierre-hora').textContent();
  assert.match(cierre, /20:00 \+ prórroga → 21:1\d/);
  ok(`interrupción conserva el inicio al reabrir, avisa a la hora y prorroga el cierre (${cierre})`);

  // Prórroga exacta: 4 min 1 s → 20:04:01
  await page.evaluate(() => {
    const k = 'mesa29n.v1';
    const s = JSON.parse(localStorage.getItem(k));
    s.copia = s.interrupciones;
    const ini = new Date(2026, 10, 29, 11, 0, 0);
    s.interrupciones = [{ inicio: ini.toISOString(), fin: new Date(ini.getTime() + 241000).toISOString() }];
    localStorage.setItem(k, JSON.stringify(s));
  });
  await page.reload();
  assert.equal((await page.locator('#cierre-hora').textContent()).trim(), '20:00 + prórroga → 20:04:01');
  assert.equal((await page.locator('#prorroga').textContent()).trim(), '4 min 1 s');
  ok('la prórroga se muestra exacta: 4 min 1 s → cierre 20:04:01');

  // Senado bloqueado hasta completar el Congreso
  await page.locator('.tab[data-tab="fases"]').click();
  await page.locator('.tl[data-id="senado"]').click();
  await page.getByText('Primero el Congreso.').waitFor();
  assert.ok(await page.locator('#ahora .check[data-id="s-abrir"]').isDisabled());
  await shot('04-senado-bloqueado');
  ok('Senado bloqueado (con explicación) hasta completar el Congreso');
  await page.locator('[data-action="volver-actual"]').click();

  // Incidencias
  await page.locator('.tab[data-tab="consultas"]').click();
  await page.locator('#q').fill('midni');
  await page.locator('#consultas [data-id="midni"]').click();
  assert.match(await page.locator('#sheet-title').textContent(), /MiDNI/);
  await shot('05-incidencia');
  await page.locator('#sheet [data-p="8"]').click();
  await page.waitForFunction(() => { const i = document.querySelector('#visor-img'); return i.complete && i.naturalWidth > 0; });
  await shot('06-visor');
  await page.locator('#visor [data-close]').click();
  await page.locator('#sheet [data-close]').click();
  ok('incidencia abierta en hoja, con página del PDF en visor, sin perder la vista');

  // Esperar a que todo esté en caché
  await page.locator('.tab[data-tab="fases"]').click();
  await page.waitForFunction(() => /Lista para usarse sin conexión/.test(document.querySelector('#offline-status')?.textContent || ''), null, { timeout: 30000 })
    .catch(async () => { await page.reload(); await page.locator('.tab[data-tab="fases"]').click(); await page.waitForFunction(() => /Lista para usarse/.test(document.querySelector('#offline-status')?.textContent || ''), null, { timeout: 30000 }); });
  ok('todos los archivos guardados para uso sin conexión');

  // Sin conexión
  await sinRed(true);
  await page.goto(BASE);
  await page.locator('#fase-title').waitFor();
  assert.equal((await page.locator('#fase-title').textContent()).trim(), 'Votación');
  if (!APAGAR_ORIGEN) assert.ok(await page.locator('#net').isVisible(), 'indicador sin conexión');
  await page.locator('.tab[data-tab="consultas"]').click();
  await page.locator('#consultas [data-id="suspension"]').first().click();
  assert.match(await page.locator('#sheet-body').textContent(), /Junta Electoral PROVINCIAL/);
  await page.locator('#sheet [data-p="25"]').click();
  await page.waitForFunction(() => { const i = document.querySelector('#visor-img'); return i.complete && i.naturalWidth > 0; });
  await page.locator('#visor [data-close]').click();
  await page.locator('#sheet [data-close]').click();
  const rango = await page.evaluate(async () => {
    const r = await fetch('pdf/manual-mesa-29n-2026.pdf', { headers: { Range: 'bytes=0-99' } });
    const full = await fetch('pdf/manual-mesa-29n-2026.pdf');
    return { status: r.status, len: (await r.arrayBuffer()).byteLength, full: full.status, cr: r.headers.get('content-range') };
  });
  assert.deepEqual([rango.status, rango.len, rango.full], [206, 100, 200]);
  await page.locator('.tab[data-tab="manual"]').click();
  await page.locator('#manual [data-p="36"]').click();
  await page.waitForFunction(() => { const i = document.querySelector('#visor-img'); return i.complete && i.naturalWidth > 0; });
  await page.locator('#visor [data-close]').click();
  await shot('07-offline-manual');
  ok(`sin conexión: app, incidencias, páginas y PDF (rango ${rango.cr}) disponibles`);

  // Entregas marcadas desde el principio: no hay «Jornada concluida» con todo sin comprobar
  await page.evaluate(() => localStorage.setItem('mesa29n.v1', JSON.stringify({ v: 1, fase: 'apertura', hechos: {}, interrupciones: [] })));
  await page.reload();
  await page.locator('.tab[data-tab="fases"]').click();
  await page.locator('.tl[data-id="documentacion"]').click();
  await page.locator('#ahora .check[data-id="d-entrega12"]').click();
  await page.locator('#ahora .check[data-id="d-entrega3"]').click();
  await page.locator('#ahora .entregas-ok').waitFor();
  assert.equal(await page.getByText('Jornada concluida').count(), 0);
  assert.match(await page.locator('#ahora .entregas-ok').textContent(), /terminan las funciones/);
  assert.match(await page.locator('#ahora .entregas-ok').textContent(), /Quedan \d+ pasos sin marcar/);
  assert.ok(await page.locator('#ahora .entregas-ok [data-action="ver-fase"][data-id="apertura"]').count());
  await shot('08b-entregas-con-pendientes');
  await page.locator('.tab[data-tab="fases"]').click();
  assert.equal(await page.getByText('Jornada concluida').count(), 0);
  assert.match(await page.locator('#fases').textContent(), /Entregas confirmadas/);
  await page.locator('.tab[data-tab="ahora"]').click();
  await page.locator('#ahora .entregas-ok [data-action="ver-fase"][data-id="apertura"]').click();
  assert.equal((await page.locator('#fase-title').textContent()).trim(), 'Apertura y constitución');
  ok('con las entregas pero sin el resto: «Entregas confirmadas», pendientes listados y cómo volver');

  // Conclusión: entregas independientes
  await page.evaluate(async () => {
    const { FASES } = await import('./js/data.js');
    const hechos = {};
    const t = new Date().toISOString();
    for (const f of FASES) for (const p of f.pasos) if (!p.entrega) hechos[p.id] = t;
    localStorage.setItem('mesa29n.v1', JSON.stringify({ v: 1, fase: 'documentacion', hechos, interrupciones: [] }));
  });
  await page.reload();
  await page.locator('.tab[data-tab="ahora"]').click();
  assert.equal(await page.locator('#ahora .hero--entrega').count(), 2);
  await shot('08-entregas');
  await page.locator('#ahora .hero [data-id="d-entrega3"]').click();
  assert.equal(await page.getByText('Jornada concluida').count(), 0);
  assert.equal(await page.locator('#ahora .hero--entrega').count(), 1);
  await page.locator('#ahora .hero [data-id="d-entrega12"]').click();
  await page.getByText('Jornada concluida').first().waitFor();
  await shot('09-concluida');
  ok('entregas 1+2 y 3 se confirman por separado; conclusión solo con ambas');
  await sinRed(false);

  // Accesibilidad básica: todo botón tiene nombre accesible; idioma; objetivos táctiles
  const a11y = await page.evaluate(() => {
    const sinNombre = [...document.querySelectorAll('button, a')].filter((b) => b.offsetParent && !(b.getAttribute('aria-label') || b.textContent.trim()));
    const pequenos = [...document.querySelectorAll('#ahora button, .tabs button')].filter((b) => b.offsetParent).filter((b) => { const r = b.getBoundingClientRect(); return r.height < 44 || r.width < 44; });
    return { sinNombre: sinNombre.length, pequenos: pequenos.map((b) => b.textContent.trim()).slice(0, 5), lang: document.documentElement.lang };
  });
  assert.equal(a11y.sinNombre, 0);
  assert.deepEqual(a11y.pequenos, []);
  assert.equal(a11y.lang, 'es');
  ok('botones con nombre accesible y objetivos táctiles ≥ 44 px');

  // Texto grande (equivalente a Dynamic Type ampliado)
  await page.addStyleTag({ content: 'html{font-size:200% !important}' });
  await page.locator('.tab[data-tab="consultas"]').click();
  await page.evaluate(() => window.scrollTo(0, 600));
  await page.waitForTimeout(200);
  const solape = await page.evaluate(() => {
    const top = document.querySelector('.top').getBoundingClientRect().bottom;
    const s = document.querySelector('.search').getBoundingClientRect().top;
    const fuera = [...document.querySelectorAll('body *')].filter((el) => el.offsetParent && el.getBoundingClientRect().right > innerWidth + 1 && !el.closest('.filters'));
    return { top, s, ancho: fuera.length === 0, fuera: fuera.slice(0, 3).map((e) => e.className + ':' + e.textContent.trim().slice(0, 30)) };
  });
  assert.ok(solape.s >= solape.top - 1, `buscador bajo la cabecera: ${JSON.stringify(solape)}`);
  assert.ok(solape.ancho, `desborda en horizontal con texto grande: ${solape.fuera}`);
  await shot('11-texto-grande-incidencias');
  await page.locator('.tab[data-tab="ahora"]').click();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(200);
  const pie = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#ahora .footer-nav .btn')];
    const ult = btns[btns.length - 1].getBoundingClientRect().bottom;
    return { ult, tabs: document.querySelector('.tabs').getBoundingClientRect().top };
  });
  assert.ok(pie.ult <= pie.tabs + 1, `último botón tapado por las pestañas: ${JSON.stringify(pie)}`);
  const fueraAhora = await page.evaluate(() => [...document.querySelectorAll('#ahora *, .tabs *')].filter((el) => el.offsetParent && el.getBoundingClientRect().right > innerWidth + 1).length);
  assert.equal(fueraAhora, 0, 'Ahora desborda con texto grande');
  await shot('12-texto-grande-ahora');
  ok('con texto al 200 %: cabecera y pestañas no tapan contenido, sin scroll horizontal');

  // Almacenamiento denegado desde el inicio
  const ctx2 = await browser.newContext({ ...iphone, locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: 'block' });
  await ctx2.addInitScript(() => {
    const d = Object.getOwnPropertyDescriptor(Window.prototype, 'localStorage') || Object.getOwnPropertyDescriptor(window, 'localStorage');
    window.__bloquear = true;
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() { if (window.__bloquear) throw new DOMException('denegado', 'SecurityError'); return d.get.call(window); },
    });
  });
  const p2 = await ctx2.newPage();
  const errores2 = [];
  p2.on('pageerror', (e) => errores2.push(String(e)));
  await p2.goto(BASE);
  await p2.locator('#save-warn').waitFor();
  assert.match(await p2.locator('#save-warn').textContent(), /no deja guardar/);
  await p2.locator('#ahora .hero [data-action="toggle"]').first().click();
  assert.equal(await p2.locator('#ahora .check[data-id="a-presencia"]').getAttribute('aria-pressed'), 'true', 'la marca se conserva en memoria');
  assert.ok(await p2.locator('#save-warn').isVisible(), 'el aviso de «Hecho» no oculta el fallo');
  await p2.locator('#save-retry').click();
  assert.ok(await p2.locator('#save-warn').isVisible(), 'reintentar sin almacenamiento mantiene el aviso');
  await p2.evaluate(() => { window.__bloquear = false; });
  await p2.locator('#save-retry').click();
  await p2.locator('#save-warn').waitFor({ state: 'hidden' });
  const guardado = await p2.evaluate(() => JSON.parse(localStorage.getItem('mesa29n.v1')).hechos);
  assert.ok(guardado['a-presencia'], 'al recuperarse se guarda lo que había en memoria');
  assert.deepEqual(errores2, []);
  await ctx2.close();
  ok('almacenamiento denegado al abrir: aviso fijo, marcas en memoria y recuperación');

  // Jornada PREEXISTENTE y almacenamiento con fallos al arrancar: lo guardado se muestra si
  // se puede leer y nunca se sobrescribe; los cambios nuevos se unen al recuperar el acceso,
  // por cualquiera de las tres vías (botón, primera marca, volver a la app).
  const previa = {
    v: 1, fase: 'votacion',
    hechos: { 'a-presencia': '2026-11-29T07:30:00.000Z', 'v-inicio': '2026-11-29T08:00:00.000Z' },
    interrupciones: [{ inicio: '2026-11-29T09:00:00.000Z', fin: '2026-11-29T09:04:01.000Z' }],
    suspension: null,
  };
  const K = 'mesa29n.v1';
  async function conJornadaPrevia(modo, via) {
    const c = await browser.newContext({
      ...iphone, locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: 'block',
      storageState: { cookies: [], origins: [{ origin: BASE.slice(0, -1), localStorage: [{ name: K, value: JSON.stringify(previa) }] }] },
    });
    await c.addInitScript((m) => {
      if (!location.hash.includes('fallo')) return; // la carga final de comprobación va limpia
      window.__fallo = true;
      const err = (n) => new DOMException('fallo simulado', n);
      const set = Storage.prototype.setItem;
      const get = Storage.prototype.getItem;
      window.__get = (k) => get.call(localStorage, k);
      if (m === 'cuota') Storage.prototype.setItem = function (...a) { if (window.__fallo) throw err('QuotaExceededError'); return set.apply(this, a); };
      if (m === 'lectura') Storage.prototype.getItem = function (...a) { if (window.__fallo) throw err('SecurityError'); return get.apply(this, a); };
      if (m === 'denegado') {
        const d = Object.getOwnPropertyDescriptor(Window.prototype, 'localStorage') || Object.getOwnPropertyDescriptor(window, 'localStorage');
        Object.defineProperty(window, 'localStorage', { configurable: true, get() { if (window.__fallo) throw err('SecurityError'); return d.get.call(window); } });
        window.__get = (k) => get.call(d.get.call(window), k);
      }
    }, modo);
    const pg = await c.newPage();
    const errs = [];
    pg.on('pageerror', (e) => errs.push(String(e)));
    await pg.goto(`${BASE}#fallo`);
    await pg.locator('#save-warn').waitFor();
    assert.match(await pg.locator('#save-warn').textContent(), /no deja guardar/);
    const pulsado = (id) => pg.locator(`#ahora .check[data-id="${id}"]`).getAttribute('aria-pressed');
    const nuevas = [];
    if (modo === 'cuota') {
      // Se ve la jornada guardada aunque no admita escrituras: fase, marca e interrupción.
      assert.equal((await pg.locator('#fase-title').textContent()).trim(), 'Votación');
      assert.equal(await pulsado('v-inicio'), 'true');
      assert.match(await pg.locator('#prorroga').textContent(), /4 min 1 s/);
      await pg.locator('#ahora .check[data-id="v-papeletas"]').click();
      assert.match(await pg.locator('#toast-text').textContent(), /sin guardar/);
      nuevas.push('v-papeletas');
    } else {
      // No se pudo leer: la sesión parte en blanco y marca un paso de apertura.
      await pg.locator('#ahora .check[data-id="a-urnas"]').click();
      nuevas.push('a-urnas');
      await pg.locator('#save-retry').click(); // reintentar sin acceso
      assert.ok(await pg.locator('#save-warn').isVisible());
      if (modo === 'lectura') {
        await pg.evaluate(() => { // volver a la app tampoco escribe a ciegas
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          document.dispatchEvent(new Event('visibilitychange'));
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        assert.equal(await pg.evaluate((k) => window.__get(k), K), JSON.stringify(previa), 'sin lectura no se sobrescribe lo guardado');
      }
    }
    await pg.evaluate(() => { window.__fallo = false; });
    if (via === 'boton') await pg.locator('#save-retry').click();
    else if (via === 'marca') {
      // Primera acción tras recuperar el acceso, sin pulsar «Reintentar guardar».
      if (modo === 'cuota') { // los pasos de votación ya están marcados: se inicia una interrupción
        await pg.locator('[data-action="intr-inicio"]').click();
        await pg.locator('#confirm-ok').click();
      }
      else { nuevas.push('a-cabina'); await pg.locator('#ahora .check[data-id="a-cabina"]').click(); }
    } else {
      await pg.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }
    if (modo !== 'cuota') { // se unió con la jornada guardada: se explica de forma explícita
      await pg.locator('#confirm').waitFor();
      assert.match(await pg.locator('#confirm-title').textContent(), /Jornada guardada recuperada/);
      await pg.locator('#confirm-ok').click();
    }
    await pg.locator('#save-warn').waitFor({ state: 'hidden', timeout: 5000 }).catch(async (e) => {
      throw new Error(`${modo}/${via}: ${await pg.locator('#save-warn').textContent()} · ${errs.join(' ')} · ${e.message}`);
    });
    await pg.close();
    // Recarga limpia: siguen la marca anterior, las nuevas, la fase y la interrupción previas.
    const pv = await c.newPage();
    await pv.goto(BASE);
    const g = await pv.evaluate((k) => JSON.parse(localStorage.getItem(k)), K);
    for (const id of [...Object.keys(previa.hechos), ...nuevas]) assert.ok(g.hechos[id], `${modo}/${via}: falta ${id}`);
    assert.equal(g.hechos['a-presencia'], previa.hechos['a-presencia'], 'conserva la hora original');
    assert.equal(g.fase, 'votacion');
    assert.deepEqual(g.interrupciones.find((i) => i.inicio === previa.interrupciones[0].inicio), previa.interrupciones[0]);
    if (modo === 'cuota' && via === 'marca') assert.equal(g.interrupciones.length, 2);
    assert.equal((await pv.locator('#fase-title').textContent()).trim(), 'Votación');
    assert.equal(await pv.locator('#ahora .check[data-id="v-inicio"]').getAttribute('aria-pressed'), 'true');
    assert.ok(await pv.locator('#save-warn').isHidden());
    assert.deepEqual(errs, []);
    await c.close();
  }
  for (const via of ['boton', 'marca', 'volver']) {
    await conJornadaPrevia('cuota', via);
    await conJornadaPrevia('denegado', via);
  }
  await conJornadaPrevia('lectura', 'boton');
  ok('jornada previa con cuota llena o acceso denegado al abrir: se conserva y se une con los cambios nuevos');

  // Modo oscuro
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('10-oscuro');
  assert.deepEqual(errores, [], `errores en consola: ${errores.join('\n')}`);
  ok('sin errores en consola');
  console.log(`\nCapturas en ${SHOTS}`);
} finally {
  await browser.close();
  server.close();
}
