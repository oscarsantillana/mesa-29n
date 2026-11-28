// Pruebas de regresión de la revisión de UX: diálogos con texto grande, reinicio explícito,
// destino visible bajo la cabecera real, «Ahora» compacto, búsqueda, PDF completo,
// visor, avisos y modo sin conexión. Flujos reales en viewport de iPhone SE y 15 Pro.
// Uso: node tests/e2e-regresion.js   (BROWSER=webkit | chromium; NODE_PATH o PW_MODULE)
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { servir } from './server.js';

const require = createRequire(import.meta.url);
function cargarPlaywright() {
  for (const m of [process.env.PW_MODULE, 'playwright', 'playwright-core'].filter(Boolean)) {
    try { return require(m); } catch { /* siguiente */ }
  }
  throw new Error('No se encuentra playwright (usa NODE_PATH o PW_MODULE)');
}
const pw = cargarPlaywright();
const BROWSER = process.env.BROWSER || 'chromium';
const exe = process.env.CHROMIUM_PATH;
const server = await servir(0);
const BASE = `http://localhost:${server.address().port}/`;
const K = 'mesa29n.v1';
const browser = await pw[BROWSER].launch(exe && BROWSER === 'chromium' ? { executablePath: exe } : {});
console.log(`Navegador: ${BROWSER}`);
const { defaultBrowserType, ...iphone } = pw.devices['iPhone 15 Pro'];
const ok = (m) => console.log(`  ✔ ${m}`);
const TAMANOS = [[320, 568], [393, 659]];
const errores = [];

async function abrir({ w = 393, h = 659, estado = null, init = null, sw = 'block', grande = false, oscuro = false } = {}) {
  const ctx = await browser.newContext({
    ...iphone, viewport: { width: w, height: h }, screen: { width: w, height: h },
    locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: sw, colorScheme: oscuro ? 'dark' : 'light',
    storageState: estado ? { cookies: [], origins: [{ origin: BASE.slice(0, -1), localStorage: [{ name: K, value: JSON.stringify(estado) }] }] } : undefined,
  });
  if (init) await ctx.addInitScript(init);
  if (grande) await ctx.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style'); s.textContent = 'html{font-size:200% !important}'; document.head.append(s);
    });
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errores.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|503/.test(m.text())) errores.push(m.text()); });
  await p.goto(BASE);
  await activar(p);
  return { ctx, p };
}
// En Chromium sin interfaz, la primera interacción con una página recién cargada emite
// «visibilitychange» (la app lo trata como volver a ella). Se provoca antes del flujo.
async function activar(p) {
  await p.locator('#fase-title').waitFor();
  await p.bringToFront();
  await p.locator('.top__brand').click();
}
const todoHecho = (excepto = []) => import('../js/data.js').then(({ FASES }) => {
  const hechos = {};
  for (const f of FASES) for (const s of f.pasos) if (!excepto.includes(s.id)) hechos[s.id] = '2026-11-29T10:00:00.000Z';
  return hechos;
});
const volverALaApp = (p) => p.evaluate(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new Event('visibilitychange'));
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  document.dispatchEvent(new Event('visibilitychange'));
});
// Cada botón visible del contenedor: dentro de la pantalla por los cuatro lados y es lo
// que recibe el toque en su centro (no lo tapa otro elemento).
async function alcanzables(p, sel, { soloHorizontal = false } = {}) {
  return p.evaluate(({ sel, soloHorizontal }) => {
    const fallos = [];
    for (const b of document.querySelectorAll(`${sel} button`)) {
      if (!b.offsetParent && getComputedStyle(b).position !== 'fixed') continue;
      const r = b.getBoundingClientRect();
      if (!r.width) continue;
      const fuera = r.left < -0.5 || r.right > innerWidth + 0.5 || (!soloHorizontal && (r.top < -0.5 || r.bottom > innerHeight + 0.5));
      const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
      const enc = soloHorizontal ? b : document.elementFromPoint(cx, cy);
      if (fuera || !(enc === b || b.contains(enc))) fallos.push(`${b.textContent.trim().slice(0, 24)} [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}]`);
    }
    const d = document.querySelector(sel);
    if (d && d.scrollWidth > d.clientWidth + 1) fallos.push(`desborda ${d.scrollWidth}>${d.clientWidth}`);
    return fallos;
  }, { sel, soloHorizontal });
}
const bajoCabecera = (p, sel) => p.evaluate((sel) => {
  const el = document.querySelector(sel);
  const card = el.closest('.card, .phase-head, .banner') || el;
  const r = card.getBoundingClientRect();
  return { top: r.top, cab: document.querySelector('.top').getBoundingClientRect().bottom, alto: innerHeight, tabs: document.querySelector('.tabs').getBoundingClientRect().top };
}, sel);
function assertBajoCabecera(g, msg) {
  assert.ok(g.top >= g.cab - 1 && g.top < g.tabs - 40, `${msg}: ${JSON.stringify(g)}`);
}
// «Reintentar»: en Chromium sin interfaz, el primer clic puede disparar antes
// «volver a la app» (visibilitychange), que ya recupera; entonces el botón desaparece.
async function reintentar(p) {
  await p.locator('#save-retry').click({ timeout: 3000 }).catch(async (e) => {
    if (await p.locator('#save-warn').isVisible()) throw e;
  });
}
const fallarEscritura = (p) => p.evaluate(() => {
  window.__set = Storage.prototype.setItem;
  Storage.prototype.setItem = function () { throw new DOMException('lleno', 'QuotaExceededError'); };
});
const restaurarEscritura = (p) => p.evaluate(() => { Storage.prototype.setItem = window.__set; });

try {
  // ---------- 1. Diálogos con texto al 200 % (excluidos antes de las pruebas) ----------
  for (const [w, h] of TAMANOS) {
    const { ctx, p } = await abrir({ w, h, grande: true });
    const vp = await p.evaluate(() => document.querySelector('meta[name=viewport]').content);
    assert.ok(!/maximum-scale|user-scalable/.test(vp), `no se bloquea el zoom: ${vp}`);
    const fs = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#confirm-ok')).fontSize));
    // Confirmación con cuerpo largo (34 pasos pendientes)
    await p.locator('.tab[data-tab="fases"]').click();
    await p.locator('.tl[data-id="documentacion"]').click();
    await p.locator('[data-action="hacer-actual"]').click();
    await p.locator('#confirm[open]').waitFor();
    assert.ok(await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#confirm-ok')).fontSize)) >= fs - 0.5, 'el texto de los botones no se reduce');
    assert.deepEqual(await alcanzables(p, '#confirm'), [], `confirmación ${w}`);
    // Toques en esquinas y bordes interiores: no cancelan
    const box = await p.locator('#confirm').boundingBox();
    for (const [x, y] of [[3, 3], [box.width - 3, 3], [3, box.height - 3], [box.width - 3, box.height - 3], [box.width / 2, 2], [2, box.height / 2], [box.width - 2, box.height / 2], [box.width / 2, box.height - 2]]) {
      await p.mouse.click(box.x + x, box.y + y);
      assert.equal(await p.locator('#confirm[open]').count(), 1, `toque interior (${x},${y}) en ${w} cierra el diálogo`);
    }
    // Toque en el fondo: cierra como «Cancelar»
    await p.mouse.click(w / 2, Math.max(2, box.y / 2));
    await p.locator('#confirm').waitFor({ state: 'hidden' });
    assert.equal((await p.locator('#fase-title').textContent()).trim(), 'Sobres y entrega');
    assert.equal(await p.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{"fase":"apertura"}').fase, K), 'apertura');
    // «Cancelar» se puede pulsar sin forzar
    await p.locator('[data-action="hacer-actual"]').click();
    await p.locator('#confirm-no').click();
    await p.locator('#confirm').waitFor({ state: 'hidden' });
    // Hoja de incidencia
    await p.locator('.tab[data-tab="consultas"]').click();
    await p.locator('#consultas [data-id="midni"]').first().click();
    await p.locator('#sheet[open]').waitFor();
    assert.deepEqual(await alcanzables(p, '#sheet', { soloHorizontal: true }), [], `hoja ${w}`);
    assert.deepEqual(await alcanzables(p, '#sheet .sheet__bar'), [], `cerrar hoja ${w}`);
    const sb = await p.locator('#sheet').boundingBox();
    await p.mouse.click(sb.x + 3, sb.y + sb.height - 3);
    assert.equal(await p.locator('#sheet[open]').count(), 1, 'toque interior de la hoja');
    // Visor desde la hoja
    await p.locator('#sheet [data-p="8"]').click();
    await p.locator('#visor[open]').waitFor();
    assert.deepEqual(await alcanzables(p, '#visor'), [], `visor ${w}`);
    await p.locator('#visor-next').click();
    assert.equal(await p.locator('#visor-title').textContent(), 'PDF 9 de 37');
    await p.locator('#visor-zoom').click();
    assert.deepEqual(await alcanzables(p, '#visor .visor__bar, #visor .visor__nav'), [], `visor ampliado ${w}`);
    await p.locator('#visor [data-close]').click();
    await p.locator('#sheet [data-close]').click();
    await ctx.close();
  }
  ok('al 200 % en 320 y 393 px: confirmación, hoja y visor operables, sin bloquear el zoom ni reducir letra');
  ok('tocar dentro de una confirmación nunca la cancela; tocar el fondo sí');

  // ---------- 2. Recuperación informativa: un solo botón y remite a «Jornada» ----------
  {
    const previa = { v: 1, fase: 'votacion', hechos: { 'a-presencia': '2026-11-29T07:30:00.000Z' }, interrupciones: [], suspension: null };
    const { ctx, p } = await abrir({
      w: 320, h: 568, estado: previa, grande: true,
      init: () => {
        const d = Object.getOwnPropertyDescriptor(Window.prototype, 'localStorage') || Object.getOwnPropertyDescriptor(window, 'localStorage');
        window.__fallo = true;
        Object.defineProperty(window, 'localStorage', { configurable: true, get() { if (window.__fallo) throw new DOMException('x', 'SecurityError'); return d.get.call(window); } });
      },
    });
    await p.locator('.tab[data-tab="fases"]').click();
    await p.locator('.tl[data-id="cierre"]').click();
    await p.locator('[data-action="hacer-actual"]').click();
    if (await p.locator('#confirm[open]').count()) await p.locator('#confirm-ok').click();
    await p.evaluate(() => { window.__fallo = false; });
    await reintentar(p);
    await p.locator('#confirm[open]').waitFor();
    assert.match(await p.locator('#confirm-title').textContent(), /recuperada/);
    assert.match(await p.locator('#confirm-body').textContent(), /cámbiala en «Jornada»/);
    assert.ok(await p.locator('#confirm-no').isHidden(), 'sin «Cancelar» en un aviso informativo');
    assert.deepEqual(await alcanzables(p, '#confirm'), []);
    await p.locator('#confirm-ok').click();
    // La siguiente confirmación vuelve a ofrecer «Cancelar»
    await p.locator('.tab[data-tab="fases"]').click();
    await p.locator('[data-action="reset"]').click();
    assert.ok(await p.locator('#confirm-no').isVisible());
    await p.locator('#confirm-no').click();
    await ctx.close();
  }
  ok('recuperación de la jornada: aviso con una sola acción, que remite a «Jornada»; el resto conserva «Cancelar»');

  // ---------- 3. Reinicio explícito: nunca une ni restaura lo anterior ----------
  const bloqueable = () => {
    const get = Storage.prototype.getItem; const set = Storage.prototype.setItem; const del = Storage.prototype.removeItem;
    const bloqueado = (s) => s === localStorage && get.call(sessionStorage, 'falla') === '1';
    for (const [n, o] of [['getItem', get], ['setItem', set], ['removeItem', del]]) {
      Storage.prototype[n] = function (...a) { if (bloqueado(this)) throw new DOMException('bloqueado', 'SecurityError'); return o.apply(this, a); };
    }
  };
  const previaR = { v: 1, fase: 'votacion', hechos: { 'a-presencia': '2026-11-29T07:30:00.000Z', 'v-inicio': '2026-11-29T08:00:00.000Z' }, interrupciones: [{ inicio: '2026-11-29T09:00:00.000Z', fin: null }], suspension: null };
  for (const modo of ['recupera-antes', 'recupera-despues-boton', 'recupera-despues-marca', 'recupera-despues-volver']) {
    const { ctx, p } = await abrir({ estado: previaR, init: bloqueable });
    await p.evaluate(() => sessionStorage.setItem('falla', '1'));
    await p.reload();
    await activar(p);
    await p.locator('#save-warn').waitFor();
    if (modo === 'recupera-antes') await p.evaluate(() => sessionStorage.removeItem('falla'));
    await p.locator('.tab[data-tab="fases"]').click();
    await p.locator('[data-action="reset"]').click();
    await p.locator('#confirm-ok').click();
    await p.locator('#confirm-ok').click();
    await p.locator('#toast-text', { hasText: 'Jornada reiniciada' }).waitFor();
    assert.equal((await p.locator('#fase-title').textContent()).trim(), 'Apertura y constitución');
    assert.equal(await p.locator('#ahora .check[aria-pressed="true"]').count(), 0, `${modo}: sin marcas tras reiniciar`);
    assert.ok(await p.locator('#intr-strip').isHidden(), `${modo}: sin interrupción tras reiniciar`);
    if (modo === 'recupera-antes') {
      assert.equal(await p.locator('#toast-text').textContent(), 'Jornada reiniciada');
      assert.ok(await p.locator('#save-warn').isHidden());
    } else {
      assert.match(await p.locator('#toast-text').textContent(), /sin guardar/);
      assert.match(await p.locator('#save-warn').textContent(), /Reinicio sin guardar.*solo en pantalla.*volverá a aparecer la jornada anterior/s);
      assert.ok(await p.locator('#save-warn-t', { hasText: 'volvería la jornada anterior' }).isVisible());
      // Se marca un paso antes de recuperar: también se conserva
      await p.locator('#ahora .check[data-id="a-urnas"]').click();
      assert.match(await p.locator('#toast-text').textContent(), /sin guardar/);
      await p.locator('#save-retry').click(); // sigue bloqueado
      assert.match(await p.locator('#save-warn').textContent(), /Sigue sin poder guardarse/);
      await volverALaApp(p);
      assert.equal(await p.locator('#ahora .check[aria-pressed="true"]').count(), 1, 'volver a la app no restaura la jornada anterior');
      await p.evaluate(() => sessionStorage.removeItem('falla'));
      if (modo.endsWith('boton')) await reintentar(p);
      else if (modo.endsWith('marca')) await p.locator('#ahora .check[data-id="a-cabina"]').click();
      else await volverALaApp(p);
      await p.locator('#save-warn').waitFor({ state: 'hidden' });
      assert.equal(await p.locator('#confirm[open]').count(), 0, 'sin aviso de unión: no se une nada');
    }
    await p.reload();
    await p.locator('#fase-title').waitFor();
    const g = await p.evaluate((k) => JSON.parse(localStorage.getItem(k)), K);
    const esperadas = modo === 'recupera-antes' ? [] : modo.endsWith('marca') ? ['a-cabina', 'a-urnas'] : ['a-urnas'];
    assert.equal(g.fase, 'apertura', modo);
    assert.deepEqual(Object.keys(g.hechos).sort(), esperadas, `${modo}: marcas guardadas`);
    assert.deepEqual(g.interrupciones, [], `${modo}: interrupciones`);
    assert.equal((await p.locator('#fase-title').textContent()).trim(), 'Apertura y constitución');
    await ctx.close();
  }
  ok('reinicio con doble confirmación: sustituye lo guardado; sin permiso de escritura queda pendiente, avisa con honestidad y prevalece al recuperar (botón, marca o volver)');

  // ---------- 3b. Aviso de guardado: «No cierres la app» siempre visible; cabecera sin desbordar ----------
  {
    const denegar = () => {
      Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('x', 'SecurityError'); } });
    };
    for (const [w, h] of TAMANOS) {
      for (const grande of [false, true]) {
        const { ctx, p } = await abrir({ w, h, grande, init: denegar });
        await p.locator('#save-warn').waitFor();
        assert.ok(await p.locator('#save-warn-t', { hasText: 'No cierres la app' }).isVisible(), `${w} ${grande}: instrucción visible`);
        assert.ok(await p.locator('#save-retry').isVisible());
        if (!grande && w === 393) assert.ok(await p.locator('#save-warn-d').isVisible(), `${w}: a tamaño normal la explicación no se pliega`);
        else {
          const g = await p.evaluate(() => { const t = document.querySelector('.top'); return { pleg: document.querySelector('#save-warn-d').hidden, cabe: t.scrollHeight <= t.clientHeight + 1 }; });
          assert.ok(g.pleg || g.cabe, `${w} ${grande ? 200 : 100} %: o cabe o se pliega ${JSON.stringify(g)}`);
          if (g.pleg) {
            await p.locator('#save-more').click();
            assert.ok(await p.locator('#save-warn-d').isVisible(), '«Detalles» muestra la explicación');
          }
        }
        // Sin conexión: el indicador y la hora no se salen de la pantalla
        await p.evaluate(() => { document.querySelector('#net').hidden = false; });
        const fuera = await p.evaluate(() => ['#net', '#clock', '.top__brand'].filter((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 0.5; }));
        assert.deepEqual(fuera, [], `${w} ${grande ? 200 : 100} %: cabecera sin conexión`);
        assert.ok(await p.evaluate(() => { const t = document.querySelector('.top'); return t.scrollWidth <= t.clientWidth + 1; }), 'sin desplazamiento horizontal en la cabecera');
        await ctx.close();
      }
    }
  }
  ok('aviso de guardado: «No cierres la app» y «Reintentar» siempre a la vista; la explicación solo se pliega si no cabe; cabecera sin conexión dentro de la pantalla');

  // ---------- 4. Destino visible bajo la cabecera real ----------
  for (const [w, h] of TAMANOS) {
    for (const grande of [false, true]) {
      const et = `${w}px ${grande ? '200' : '100'} %`;
      // a) Marcar desde «Ahora toca» con el aviso de guardado activo
      {
        const { ctx, p } = await abrir({ w, h, grande });
        await fallarEscritura(p);
        await p.locator('#ahora .hero [data-action="toggle"]').first().click();
        await p.locator('#save-warn').waitFor();
        assertBajoCabecera(await bajoCabecera(p, '#ahora [data-hero]'), `hero con aviso de guardado ${et}`);
        assert.equal(await p.evaluate(() => document.activeElement?.id), 'h-a-interventores');
        await restaurarEscritura(p);
        await ctx.close();
      }
      // b) Interrupción en curso y aviso de guardado: ir al cronómetro desde otra pestaña
      {
        const est = { v: 1, fase: 'votacion', hechos: await todoHecho(['v-papeletas', 'c-anuncio']), interrupciones: [{ inicio: new Date(Date.now() - 120000).toISOString(), fin: null }], suspension: null };
        for (const k of Object.keys(est.hechos)) if (!k.startsWith('a-') && k !== 'v-inicio') delete est.hechos[k];
        const { ctx, p } = await abrir({ w, h, grande, estado: est });
        await fallarEscritura(p);
        await p.locator('#ahora .check[data-id="v-papeletas"]').click();
        await p.locator('#save-warn').waitFor();
        await p.locator('.tab[data-tab="consultas"]').click();
        await p.locator('#intr-strip').click();
        assertBajoCabecera(await bajoCabecera(p, '#intr-t'), `cronómetro desde la cabecera ${et}`);
        // Registrar suspensión y volver a ella desde la cabecera
        await p.locator('#ahora [data-action="susp-registrar"]').first().click();
        await p.locator('#confirm-ok').click();
        await p.locator('#susp-card').waitFor();
        assertBajoCabecera(await bajoCabecera(p, '#susp-t'), `suspensión registrada ${et}`);
        await p.locator('.tab[data-tab="manual"]').click();
        await p.locator('#intr-strip').click();
        assertBajoCabecera(await bajoCabecera(p, '#susp-t'), `ver suspensión desde la cabecera ${et}`);
        await restaurarEscritura(p);
        await ctx.close();
      }
      // c) Segunda entrega desde la lista, con pasos pendientes en otras fases
      {
        const { ctx, p } = await abrir({ w, h, grande });
        await p.locator('.tab[data-tab="fases"]').click();
        await p.locator('.tl[data-id="documentacion"]').click();
        await p.locator('#ahora .check[data-id="d-entrega12"]').click();
        await p.locator('#ahora .check[data-id="d-entrega3"]').scrollIntoViewIfNeeded();
        await p.locator('#ahora .check[data-id="d-entrega3"]').click();
        await p.locator('#ahora .entregas-ok').waitFor();
        assertBajoCabecera(await bajoCabecera(p, '#fin-t'), `segunda entrega desde la lista ${et}`);
        assert.equal(await p.evaluate(() => document.activeElement?.id), 'fin-t');
        await ctx.close();
      }
      // d) Segunda entrega desde «Ahora toca» con todo lo demás hecho, y aviso de guardado
      {
        const { ctx, p } = await abrir({ w, h, grande, estado: { v: 1, fase: 'documentacion', hechos: await todoHecho(['d-entrega12', 'd-entrega3']), interrupciones: [], suspension: null } });
        await fallarEscritura(p);
        await p.locator('#ahora .hero [data-id="d-entrega3"]').click();
        await p.locator('#ahora .hero [data-id="d-entrega12"]').click();
        await p.locator('#ahora .done-hero').waitFor();
        assertBajoCabecera(await bajoCabecera(p, '#fin-t'), `jornada concluida desde la tarjeta ${et}`);
        assert.equal(await p.locator('#ahora .fase-ok').count(), 0, 'sin tarjeta «Fase completa» redundante');
        await restaurarEscritura(p);
        await ctx.close();
      }
      // e) Último paso de una fase: el botón para pasar de fase se ve sin recorrer la lista
      {
        const { ctx, p } = await abrir({ w, h, grande, estado: { v: 1, fase: 'apertura', hechos: Object.fromEntries(Object.entries(await todoHecho()).filter(([k]) => k.startsWith('a-') && k !== 'a-suplentes')), interrupciones: [], suspension: null } });
        await p.locator('#ahora .hero [data-action="toggle"]').click();
        const g = await bajoCabecera(p, '#ahora .fase-ok h3');
        assertBajoCabecera(g, `fase completa ${et}`);
        const btn = await p.locator('#ahora .fase-ok [data-action="avanzar"]').boundingBox();
        const toast = await p.locator('#toast').boundingBox();
        assert.ok(btn.y >= g.cab - 1 && btn.y + btn.height <= g.tabs + 1, `botón de fase visible ${et}: ${JSON.stringify(btn)}`);
        if (!grande) assert.ok(!toast || btn.y + btn.height <= toast.y + 1 || btn.y >= toast.y + toast.height, `el aviso no tapa el botón ${et}`);
        await p.locator('#ahora .fase-ok [data-action="avanzar"]').click();
        await p.locator('#fase-title', { hasText: 'Votación' }).waitFor();
        assert.equal(await p.evaluate(() => scrollY), 0);
        await ctx.close();
      }
    }
  }
  ok('al marcar, entregar (lista o tarjeta), ir al cronómetro o a la suspensión y completar fase: el destino queda bajo la cabecera real (100 % y 200 %, con avisos)');

  // Marcar desde la lista mantiene el paso en su sitio
  {
    const { ctx, p } = await abrir();
    await p.locator('#ahora .check[data-id="a-local"]').scrollIntoViewIfNeeded();
    const antes = (await p.locator('#ahora .check[data-id="a-local"]').boundingBox()).y;
    await p.locator('#ahora .check[data-id="a-local"]').click();
    const despues = (await p.locator('#ahora .check[data-id="a-local"]').boundingBox()).y;
    assert.ok(Math.abs(antes - despues) <= 2, `el paso pulsado no salta: ${antes} → ${despues}`);
    // El aviso de la marca no tapa otras pestañas
    assert.ok(await p.locator('#toast').isVisible());
    await p.locator('.tab[data-tab="consultas"]').click();
    assert.ok(await p.locator('#toast').isHidden(), 'el aviso se oculta al cambiar de pestaña');
    await p.locator('.tab[data-tab="ahora"]').click();
    // Deshacer: devuelve el foco al paso y cancela el temporizador
    await p.locator('#ahora .check[data-id="a-cabina"]').click();
    await p.locator('#toast-undo').click();
    assert.equal(await p.evaluate(() => document.activeElement?.dataset.id), 'a-cabina');
    assert.equal(await p.locator('#ahora .check[data-id="a-cabina"]').getAttribute('aria-pressed'), 'false');
    await ctx.close();
  }
  ok('marcar desde la lista no desplaza el paso; el aviso no tapa otras pestañas; «Deshacer» devuelve el foco');

  // ---------- 5. «Ahora» compacto ----------
  {
    for (const [w, h] of TAMANOS) {
      const { ctx, p } = await abrir({ w, h });
      const g = await p.evaluate(() => {
        const y = (s) => document.querySelector(s).getBoundingClientRect();
        return { h3: y('#ahora .hero h3').bottom, punto: y('#ahora .hero .hero__list li').bottom, boton: y('#ahora .hero [data-action="toggle"]').bottom, tabs: y('.tabs').top, alto: innerHeight };
      });
      assert.ok(g.punto <= g.tabs, `${w}: primer punto de acción sobre el pliegue ${JSON.stringify(g)}`);
      if (w === 393) assert.ok(g.boton <= g.tabs + g.alto / 2, `${w}: «Hecho» a menos de medio gesto ${JSON.stringify(g)}`);
      // El resumen de la fase sigue en la vista, junto a la lista de pasos
      assert.match(await p.locator('#ahora .phase-intro').textContent(), /No tienen que hacerse necesariamente en este orden/);
      await ctx.close();
      // Dos entregas pendientes: ambas se perciben arriba
      const e = await abrir({ w, h, estado: { v: 1, fase: 'documentacion', hechos: await todoHecho(['d-entrega12', 'd-entrega3']), interrupciones: [], suspension: null } });
      const idx = await e.p.locator('#ahora .entregas-idx button').evaluateAll((bs) => bs.map((b) => [b.textContent.replace(/\s+/g, ' ').trim(), b.getBoundingClientRect().bottom]));
      const tabs = await e.p.evaluate(() => document.querySelector('.tabs').getBoundingClientRect().top);
      assert.equal(idx.length, 2);
      assert.ok(idx.every(([, b]) => b <= tabs), `${w}: las dos entregas visibles ${JSON.stringify(idx)}`);
      await e.p.locator('#ahora .entregas-idx [data-id="d-entrega3"]').click();
      assertBajoCabecera(await bajoCabecera(e.p, '#h-d-entrega3'), `${w}: ir a la entrega del sobre 3`);
      await e.ctx.close();
    }
    // Votación: acceso directo al cronómetro
    const { ctx, p } = await abrir({ estado: { v: 1, fase: 'votacion', hechos: {}, interrupciones: [], suspension: null } });
    await p.locator('#ahora .jump [data-action="ir-intr-card"]').click();
    assertBajoCabecera(await bajoCabecera(p, '#intr-t'), 'acceso directo al cronómetro');
    await ctx.close();
  }
  ok('«Ahora» compacto: puntos de acción a la vista, dos entregas perceptibles y acceso directo al cronómetro');

  // ---------- 6. Contraste en modo oscuro y objetivos táctiles ----------
  {
    const { ctx, p } = await abrir({ oscuro: true, estado: { v: 1, fase: 'votacion', hechos: Object.fromEntries(Object.entries(await todoHecho()).filter(([k]) => k.startsWith('a-') || k === 'v-inicio')), interrupciones: [{ inicio: '2026-11-29T09:00:00.000Z', fin: '2026-11-29T09:04:01.000Z' }], suspension: null } });
    await p.locator('.tab[data-tab="fases"]').click();
    const contrastes = await p.evaluate(() => {
      const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
      const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const ratio = (el) => { const cs = getComputedStyle(el); const a = lum(rgb(cs.color)); const b = lum(rgb(cs.backgroundColor)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
      const tl = document.querySelector('.tl.is-done .tl__n');
      document.querySelector('.tab[data-tab="ahora"]').click();
      return { tl: ratio(tl), check: ratio(document.querySelector('#ahora .check[aria-pressed="true"]')) };
    });
    assert.ok(contrastes.tl >= 7, `✓ de fase completa en oscuro: ${contrastes.tl.toFixed(2)}:1`);
    assert.ok(contrastes.check >= 7, `casilla marcada en oscuro: ${contrastes.check.toFixed(2)}:1`);
    // Objetivos táctiles en las cuatro vistas y en los diálogos
    const pequenos = async (sel) => p.evaluate((sel) => [...document.querySelectorAll(`${sel} button, ${sel} .filter`)]
      .filter((b) => b.offsetParent || getComputedStyle(b).position === 'fixed')
      .filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.height < 44 || r.width < 44); })
      .map((b) => `${b.textContent.trim().slice(0, 20)} ${Math.round(b.getBoundingClientRect().width)}×${Math.round(b.getBoundingClientRect().height)}`), sel);
    const todos = [];
    for (const tab of ['ahora', 'fases', 'consultas', 'manual']) {
      await p.locator(`.tab[data-tab="${tab}"]`).click();
      todos.push(...await pequenos(`#view-${tab}`), ...await pequenos('.top'), ...await pequenos('.tabs'));
    }
    await p.locator('.tab[data-tab="consultas"]').click();
    await p.locator('#consultas [data-id="faltan-papeletas"]').first().click();
    todos.push(...await pequenos('#sheet'));
    await p.locator('#sheet [data-p="24"]').click();
    todos.push(...await pequenos('#visor'));
    await p.locator('#visor [data-close]').click();
    await p.locator('#sheet [data-close]').click();
    await p.locator('.tab[data-tab="fases"]').click();
    await p.locator('[data-action="reset"]').click();
    todos.push(...await pequenos('#confirm'));
    await p.locator('#confirm-no').click();
    assert.deepEqual(todos, [], 'objetivos táctiles < 44 px');
    await ctx.close();
  }
  ok('modo oscuro: ✓ de fase y casillas con contraste ≥ 7:1; todos los objetivos táctiles ≥ 44 × 44 px');

  // ---------- 7. Búsqueda de incidencias con palabras cotidianas ----------
  {
    const { ctx, p } = await abrir();
    await p.locator('.tab[data-tab="consultas"]').click();
    const casos = {
      policia: 'orden-publico', mossos: 'orden-publico', 'guardia urbana': 'orden-publico', carnet: 'documentos-identidad',
      presidente: 'falta-presidencia', presidenta: 'falta-presidencia', ciego: 'acc-visual', sordo: 'acc-sorda-oral', jez: 'menos-de-tres',
      periodista: 'medios', braile: 'braille', lavabo: 'quorum-dos', 'silla de ruedas': 'acc-movilidad',
    };
    for (const [q, id] of Object.entries(casos)) {
      await p.locator('#q').fill(q);
      assert.ok(await p.locator(`#consultas .inc-btn[data-id="${id}"]`).count(), `«${q}» encuentra ${id}`);
    }
    await p.locator('#q').fill('sordo');
    assert.ok(await p.locator('#consultas .inc-btn[data-id="acc-lengua-signos"]').count());
    await p.locator('#q').fill('policia');
    assert.equal(await p.locator('#consultas .inc-btn').first().getAttribute('data-id'), 'orden-publico', 'primero la ficha de orden público');
    await p.locator('#consultas .inc-btn[data-id="orden-publico"]').click();
    assert.doesNotMatch(await p.locator('#sheet-body').textContent(), /mossos|guardia urbana/i, 'los alias no cambian el texto del manual');
    await p.locator('#sheet [data-close]').click();
    // Regresión de consultas naturales y falsos positivos
    const nuevas = {
      'se han acabado las papeletas': 'faltan-papeletas',
      'interventor de otra provincia': 'interventor-voto',
      'doble voto': 'interventor-otra-mesa',
    };
    for (const [q, id] of Object.entries(nuevas)) {
      await p.locator('#q').fill(q);
      assert.equal(await p.locator('#consultas .inc-btn').first().getAttribute('data-id'), id, `«${q}» → primero ${id}`);
    }
    await p.locator('#q').fill('se han perdido las urnas');
    assert.equal(await p.locator('#consultas .inc-btn').count(), 0, 'sin falsos positivos para consulta inexistente');
    // Fichas de discrepancia censal y corrección citan PDF 26, 29 y 33
    await p.locator('#q').fill('discrepancia');
    await p.locator('#consultas .inc-btn[data-id="discrepancia-censal"]').click();
    for (const pg of ['26', '29', '33']) assert.equal(await p.locator(`#sheet [data-p="${pg}"]`).count(), 1, `discrepancia-censal incluye PDF ${pg}`);
    assert.match(await p.locator('#sheet-body').textContent(), /resumen numérico/i);
    await p.locator('#sheet [data-close]').click();
    await ctx.close();
  }
  ok('incidencias: búsquedas cotidianas, nuevas frases naturales sin falsos positivos y discrepancia censal (PDF 26, 29, 33)');

  // ---------- 7b. Tarjeta «Se repite con cada votante»: apéndices y copias de interventores ----------
  {
    const { ctx, p } = await abrir({ estado: { v: 1, fase: 'votacion', hechos: { 'v-inicio': '2026-11-29T08:00:00.000Z' }, interrupciones: [], suspension: null } });
    const ciclo = p.locator('article.card', { hasText: 'Se repite con cada votante' });
    const txt = await ciclo.textContent();
    assert.match(txt, /apéndice de altas/i);
    assert.match(txt, /No vota aquí\.\s*No puede votar aquí si figura en el apéndice de bajas/);
    assert.match(txt, /apéndice de solicitantes de voto por correo.*aunque falte la «C»/i);
    assert.match(txt, /copias de nombramientos.*interventores en otra Mesa/i);
    for (const pg of ['6', '7', '9', '10', '26']) assert.ok(await ciclo.locator(`[data-p="${pg}"]`).count() >= 1, `ciclo incluye PDF ${pg}`);
    // Las fichas del paso 3 están plegadas tras un botón con aria-expanded; la condición «No vota aquí» no.
    assert.ok(await ciclo.locator('.cycle__alert').isVisible(), '«No vota aquí» siempre visible');
    const mas = ciclo.locator('[data-action="expand"][data-id="ciclo-3"]');
    assert.equal(await mas.getAttribute('aria-expanded'), 'false');
    assert.ok(await ciclo.locator('[data-id="interventor-otra-mesa"]').isHidden());
    await mas.click();
    assert.equal(await mas.getAttribute('aria-expanded'), 'true');
    await ciclo.locator('[data-action="inc"][data-id="interventor-otra-mesa"]').click();
    await p.locator('#sheet[open]').waitFor();
    assert.match(await p.locator('#sheet-title').textContent(), /interventor en otra Mesa/i);
    await p.locator('#sheet [data-close]').click();
    await ctx.close();
  }
  ok('«Se repite con cada votante» recuerda apéndices (altas/bajas, correo sin C) y copias de interventores en otra Mesa con enlaces a fichas y PDF 6, 7, 9, 10, 26');

  // ---------- 7c. Procedimiento por votante: numeración única, orden, papel de la Presidencia y lugar en «Ahora» ----------
  // Defecto (captura real, 393 px): «.cycle li» numeraba también el <li> de la insignia de quién actúa
  // (1 junto a la fila y 2 dentro de «Persona votante», 3 y 4 en «Vocales»…): 12 números para 6 pasos.
  {
    const abierta = { v: 1, fase: 'votacion', hechos: { 'v-inicio': '2026-11-29T08:00:00.000Z' }, interrupciones: [], suspension: null };
    const ACT = ['Persona votante', 'Vocales', 'Vocales', 'Tú · Presidencia', 'Persona votante', 'Vocales'];
    for (const [w, h] of TAMANOS) {
      for (const grande of [false, true]) {
        const et = `${w}px ${grande ? 200 : 100} %`;
        const { ctx, p } = await abrir({ w, h, grande, estado: abierta });
        const r = await p.evaluate(() => {
          const card = document.querySelector('#ciclo-card');
          const visible = (el) => { const c = getComputedStyle(el, '::before').content; return c !== 'none' && c !== 'normal' && c !== '""'; };
          const pasos = [...card.querySelectorAll('.cycle > li')];
          const cr = card.getBoundingClientRect();
          return {
            nums: pasos.map((li) => li.querySelector(':scope > .cycle__n')?.textContent),
            numsTotales: [...card.querySelectorAll('.cycle__n')].map((n) => n.textContent),
            conPseudo: [...card.querySelectorAll('li')].filter(visible).length,
            anidadasNumeradas: [...card.querySelectorAll('.cycle ol, .cycle li li .cycle__n')].length,
            quien: pasos.map((li) => li.querySelector('.cycle__who').textContent.replace(/^Paso \d+\. Quién actúa: /, '').trim()),
            prefijos: pasos.map((li) => li.querySelector('.cycle__who .sr-only').textContent),
            tu: pasos.map((li) => li.classList.contains('cycle__step--tu')),
            resumen: card.querySelector('.cycle-sum').textContent.replace(/\s+/g, ' ').trim(),
            solape: pasos.some((li) => { const n = li.querySelector('.cycle__n').getBoundingClientRect(); const b = li.querySelector('.cycle__who').getBoundingClientRect(); return n.right > b.left + 0.5 && n.bottom > b.top + 0.5; }),
            fuera: [...card.querySelectorAll('.cycle *')].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > cr.right + 0.5 || b.left < cr.left - 0.5); }).map((el) => el.className),
            hscroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            orden: [...document.querySelectorAll('#ahora > *')].map((el) => el.id || el.className.split(' ')[0]),
            heroEnCiclo: document.querySelector('#ahora [data-hero]')?.id,
          };
        });
        assert.deepEqual(r.nums, ['1', '2', '3', '4', '5', '6'], `${et}: un número por acción`);
        assert.deepEqual(r.numsTotales, ['1', '2', '3', '4', '5', '6'], `${et}: ningún número más en la tarjeta`);
        assert.equal(r.conPseudo, 0, `${et}: ningún li con contador CSS`);
        assert.equal(r.anidadasNumeradas, 0, `${et}: aclaraciones sin numerar`);
        assert.deepEqual(r.quien, ACT, `${et}: quién actúa en cada paso`);
        assert.deepEqual(r.prefijos, [1, 2, 3, 4, 5, 6].map((n) => `Paso ${n}. Quién actúa: `), `${et}: número para lector de pantalla, una vez`);
        assert.deepEqual(r.tu, [false, false, false, true, false, false], `${et}: solo se destaca el paso de la Presidencia`);
        assert.equal(r.resumen, 'Orden: 1 Votante→, 2 Vocales→, 3 Vocales→, 4 Tú→, 5 Votante→, 6 Vocales', `${et}: resumen (texto, sin flechas para el lector)`);
        assert.equal(r.solape, false, `${et}: el número no se monta sobre el texto`);
        assert.deepEqual(r.fuera, [], `${et}: nada sale de la tarjeta`);
        assert.equal(r.hscroll, false, `${et}: sin desplazamiento horizontal`);
        // Con la votación abierta, el procedimiento va antes que la tarea de fondo y recibe el foco de «Ahora».
        const iCiclo = r.orden.indexOf('ciclo-card'); const iHero = r.orden.indexOf('card');
        assert.ok(iCiclo > -1 && r.orden.slice(0, iCiclo).every((x) => x !== 'card'), `${et}: procedimiento primero ${r.orden}`);
        assert.ok(iHero > iCiclo, `${et}: tarea de jornada después`);
        assert.equal(r.heroEnCiclo, 'ciclo-t');
        if (!grande) {
          const top = await p.evaluate(() => ({ t: document.querySelector('#ciclo-t').getBoundingClientRect().bottom, tabs: document.querySelector('.tabs').getBoundingClientRect().top }));
          assert.ok(top.t < top.tabs, `${et}: título del procedimiento a la vista al abrir ${JSON.stringify(top)}`);
        }
        await ctx.close();
      }
    }
    // Lectura con lector de pantalla: una lista de 6 elementos; cada uno empieza por quién actúa.
    {
      const { ctx, p } = await abrir({ estado: abierta });
      const snap = await p.locator('#ciclo-card .cycle').ariaSnapshot();
      const items = snap.split('\n').filter((l) => /^  - listitem/.test(l));
      assert.equal(items.length, 6, snap);
      assert.ok(/^- list/.test(snap.trim()), snap);
      assert.doesNotMatch(snap, /- list "Quién actúa"/, 'quién actúa ya no es una lista anidada');
      const textosItems = await p.locator('#ciclo-card .cycle > li').evaluateAll((ls) => ls.map((li) => li.querySelector('.cycle__body').textContent.replace(/\s+/g, ' ').trim())); // .cycle__n (aria-hidden) queda fuera
      assert.deepEqual(textosItems.map((t) => t.match(/^Paso (\d+)\./)?.[1]), ['1', '2', '3', '4', '5', '6'], 'el lector oye «Paso N» al empezar cada elemento (el número visible es aria-hidden)');
      assert.ok(textosItems.every((t) => (t.match(/Paso \d+\./g) || []).length === 1), 'cada número se anuncia una sola vez');
      assert.match(snap, /listitem:[\s\S]*Paso 1\. Quién actúa: Persona votante/, snap);
      const lineas = await p.locator('#ciclo-card .cycle > li').evaluateAll((ls) => ls.map((li) => li.innerText.split('\n').map((x) => x.replace(/^paso \d+\.\s*quién actúa:\s*/i, '').trim()).filter(Boolean).slice(0, 2))); // el prefijo .sr-only no se ve (cada motor lo pone en una línea distinta)
      assert.deepEqual(lineas.map((l) => l[0]), ['1', '2', '3', '4', '5', '6'], 'orden visual: primero el número');
      assert.deepEqual(lineas.map((l) => l[1]), ACT.map((a) => a.toUpperCase()), 'orden visual: después quién actúa');
      // Acción de la Presidencia (PDF 10, impresa 9)
      const tu = await p.locator('#ciclo-card .cycle__step--tu').textContent();
      for (const re of [/sobre de votación cerrado/, /a la vista del público.*no lo ocultes/, /en voz alta su nombre y añade «vota»/, /Devuélvele el sobre para que lo introduzca en la urna/]) assert.match(tu, re);
      assert.equal(await p.locator('#ciclo-card .cycle__step--tu [data-p="10"]').count(), 1);
      assert.match(await p.locator('#ciclo-card').textContent(), /Tu parte es el paso 4/);
      // La tarea de fondo no se presenta como atajo al cierre
      const fin = p.locator('#ahora .hero--jornada [data-action="toggle"][data-id="v-papeletas"]');
      assert.equal(await fin.evaluate((b) => b.classList.contains('btn--ok') || b.classList.contains('btn--primary')), false, 'marca de cierre no principal');
      assert.match(await p.locator('#ahora .hero--jornada').textContent(), /Durante toda la jornada[\s\S]*solo al llegar la hora de cierre/i);
      // Plegar/desplegar fichas: objetivo táctil y estado conservado tras repintar
      const mas = p.locator('#ciclo-card [data-action="expand"][data-id="ciclo-2"]');
      assert.ok((await mas.boundingBox()).height >= 44);
      await mas.click();
      await p.locator('#ahora .check[data-id="v-papeletas"]').click(); // repinta «Ahora»
      await p.locator('#toast-undo').click();
      assert.equal(await p.locator('#ciclo-card [data-action="expand"][data-id="ciclo-2"]').getAttribute('aria-expanded'), 'true');
      assert.ok(await p.locator('#ciclo-card [data-id="midni"]').isVisible());
      await ctx.close();
    }
    // Al anunciar «Empieza la votación» desde «Ahora toca», el foco va al procedimiento.
    for (const [w, h] of TAMANOS) {
      const { ctx, p } = await abrir({ w, h, estado: { ...abierta, hechos: {} } });
      assert.equal(await p.locator('#ciclo-t[data-hero]').count(), 0, 'antes de empezar, «Ahora toca» es el anuncio');
      assert.equal(await p.locator('#ciclo-card .kicker').textContent(), 'Se repite con cada votante');
      await p.locator('#ahora .hero [data-action="toggle"][data-id="v-inicio"]').click();
      assert.equal(await p.evaluate(() => document.activeElement?.id), 'ciclo-t');
      assertBajoCabecera(await bajoCabecera(p, '#ciclo-t'), `${w}: procedimiento tras «Empieza la votación»`);
      await ctx.close();
    }
    // Con una interrupción en curso se mantiene el orden anterior: la tarea y el cronómetro mandan.
    {
      const { ctx, p } = await abrir({ estado: { ...abierta, interrupciones: [{ inicio: new Date(Date.now() - 60000).toISOString(), fin: null }] } });
      const orden = await p.evaluate(() => [...document.querySelectorAll('#ahora > article')].map((a) => a.id || a.className));
      assert.ok(orden.findIndex((x) => /hero/.test(x)) < orden.indexOf('ciclo-card'), JSON.stringify(orden));
      assert.equal(await p.locator('#ahora .hero .btn--ok[data-id="v-papeletas"]').count(), 1);
      await ctx.close();
    }
  }
  ok('procedimiento por votante: 6 números (uno por acción) a 320/393 px y 100/200 %, actor de cada paso, tu paso 4 destacado, primero en «Ahora» con la votación abierta y sin atajo al cierre');

  // ---------- 8. PDF completo: una sola preparación y gesto de compartir ----------
  const stubPdf = ({ retraso = 0, falla = false, share = 'ok', offline = false } = {}) => (cfg) => {
    window.__lecturas = 0; window.__compartido = 0; window.__abierto = [];
    const blob = new Blob(['%PDF-1.4 prueba'], { type: 'application/pdf' });
    window.caches.match = async (u) => {
      if (!String(u).includes('.pdf')) return undefined;
      window.__lecturas++;
      await new Promise((r) => setTimeout(r, cfg.retraso));
      return cfg.falla ? undefined : new Response(blob);
    };
    if (cfg.falla) { const f = window.fetch; window.fetch = (u, ...a) => (String(u).includes('.pdf') ? Promise.reject(new TypeError('sin red')) : f(u, ...a)); }
    if (cfg.offline) Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false });
    Navigator.prototype.canShare = () => true;
    Navigator.prototype.share = async () => {
      window.__compartido++;
      if (cfg.share === 'denegado') throw new DOMException('sin gesto', 'NotAllowedError');
    };
    window.open = (...a) => { window.__abierto.push(a[0]); return null; };
  };
  {
    // Pulsar enseguida, con la lectura en curso: una sola lectura y se comparte
    const { ctx, p } = await abrir({ init: `(${stubPdf.toString()})()(${JSON.stringify({ retraso: 400 })})` });
    await p.locator('.tab[data-tab="manual"]').click();
    await p.locator('#manual [data-action="pdf-completo"]').click();
    assert.match(await p.locator('#manual [data-action="pdf-completo"]').textContent(), /Preparando/);
    await p.waitForFunction(() => window.__compartido === 1);
    await p.locator('#manual [data-p="8"]').click(); // el visor reutiliza la copia preparada
    await p.locator('#visor [data-action="pdf-completo"]').click();
    await p.waitForFunction(() => window.__compartido === 2);
    assert.equal(await p.evaluate(() => window.__lecturas), 1, 'el PDF se lee una sola vez');
    assert.deepEqual(await p.evaluate(() => window.__abierto), [], 'no se abre la red');
    assert.equal(await p.locator('#visor [data-action="pdf-completo"]').textContent(), 'PDF completo');
    await ctx.close();
  }
  {
    // La hoja de compartir rechaza el gesto: se pide volver a pulsar
    const { ctx, p } = await abrir({ init: `(${stubPdf.toString()})()(${JSON.stringify({ retraso: 50, share: 'denegado' })})` });
    await p.locator('.tab[data-tab="manual"]').click();
    await p.locator('#manual [data-action="pdf-completo"]').click();
    await p.locator('#pdf-estado', { hasText: 'Vuelve a pulsar' }).waitFor();
    await ctx.close();
  }
  {
    // Sin copia guardada y sin red: aviso claro y alternativa (las páginas), nada a la red
    const { ctx, p } = await abrir({ init: `(${stubPdf.toString()})()(${JSON.stringify({ falla: true, offline: true })})` });
    await p.locator('.tab[data-tab="manual"]').click();
    await p.locator('#manual [data-action="pdf-completo"]').click();
    await p.locator('#pdf-estado', { hasText: 'no está guardado' }).waitFor();
    assert.deepEqual(await p.evaluate(() => window.__abierto), []);
    assert.equal(await p.locator('#manual [data-action="pdf-completo"]').textContent(), 'Abrir el PDF completo');
    await ctx.close();
  }
  ok('PDF completo: se prepara una sola vez, comparte la copia guardada, pide repetir el gesto si hace falta y sin red avisa con alternativa');

  // ---------- 9. Visor: foco, zoom e imagen que falla ----------
  {
    const { ctx, p } = await abrir();
    await p.route('**/pdf/paginas/p-05.jpg', (r) => r.abort());
    await p.locator('.tab[data-tab="manual"]').click();
    await p.locator('#manual [data-p="4"]').click();
    for (let n = 0; n < 3; n++) await p.locator('#visor-prev').click();
    assert.equal(await p.locator('#visor-title').textContent(), 'PDF 1 de 37');
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'visor-next', 'el foco no cae al cuerpo en la primera página');
    await p.locator('#visor [data-close]').click();
    await p.locator('#manual [data-p="36"]').click();
    await p.locator('#visor-next').click();
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'visor-prev', 'ni en la última');
    await p.locator('#visor-zoom').click();
    await p.locator('#visor [data-close]').click();
    await p.locator('#manual [data-p="25"]').click();
    assert.equal(await p.locator('#visor-zoom').getAttribute('aria-pressed'), 'false', 'otra página se abre ajustada');
    assert.equal(await p.locator('#visor-zoom').textContent(), 'Ampliar');
    await p.locator('#visor [data-close]').click();
    await p.locator('#manual [data-p="5"]').click();
    await p.locator('#visor-msg', { hasText: 'No se ha podido cargar la página 5' }).waitFor();
    await p.locator('#visor-next').click();
    await p.waitForFunction(() => { const i = document.querySelector('#visor-img'); return i.complete && i.naturalWidth > 0; });
    assert.ok(await p.locator('#visor-msg').isHidden(), 'el aviso desaparece con una página que sí carga');
    await ctx.close();
  }
  ok('visor: foco al botón contrario en los extremos, cada apertura sin zoom y aviso si una página no carga');

  // ---------- 10. Aviso «(sin guardar)» en todas las acciones; volver a la app sin repintar ----------
  {
    const { ctx, p } = await abrir({ estado: { v: 1, fase: 'votacion', hechos: {}, interrupciones: [], suspension: null } });
    await p.evaluate(() => { document.querySelector('#fase-title').__marca = 1; });
    await volverALaApp(p);
    assert.equal(await p.evaluate(() => document.querySelector('#fase-title').__marca), 1, 'sin cambios no se vuelve a pintar');
    await fallarEscritura(p);
    await p.locator('#ahora [data-action="intr-inicio"]').click();
    await p.locator('#confirm-ok').click();
    await p.locator('#toast-text', { hasText: 'Interrupción iniciada (sin guardar)' }).waitFor();
    await p.locator('#ahora [data-action="intr-fin"]').click();
    assert.match(await p.locator('#toast-text').textContent(), /Votación reanudada \(sin guardar\)/);
    await p.locator('#ahora [data-action="intr-reabrir"]').click();
    assert.match(await p.locator('#toast-text').textContent(), /Interrupción reabierta.*\(sin guardar\)/);
    assert.ok(await p.locator('#toast-undo').isVisible(), 'reabrir se puede deshacer');
    await p.locator('#toast-undo').click();
    assert.equal(await p.locator('#ahora [data-action="intr-fin"]').count(), 0, 'deshacer vuelve a cerrar la interrupción');
    await restaurarEscritura(p);
    await reintentar(p);
    await p.locator('#save-warn').waitFor({ state: 'hidden' });
    await p.locator('.tab[data-tab="fases"]').click();
    assert.match(await p.locator('#save-status').textContent(), /✓ Progreso guardado/);
    await ctx.close();
  }
  ok('«(sin guardar)» en interrupciones y deshacer; reabrir con «Deshacer»; volver a la app no repinta si nada cambió; estado de guardado en «Esta app»');

  // ---------- 11. Estado sin conexión honesto mientras se instala ----------
  {
    const ctx = await browser.newContext({ ...iphone, locale: 'es-ES', timezoneId: 'Europe/Madrid', serviceWorkers: 'allow' });
    let soltar;
    const espera = new Promise((r) => { soltar = r; });
    await ctx.route('**/pdf/manual-mesa-29n-2026.pdf', async (r) => { await espera; await r.continue(); });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errores.push(String(e)));
    await p.goto(BASE);
    await p.locator('.tab[data-tab="fases"]').click();
    await p.locator('#offline-status', { hasText: 'Guardando los archivos' }).waitFor({ timeout: 10000 });
    assert.doesNotMatch(await p.locator('#offline-status').textContent(), /recarga/i);
    soltar();
    await p.locator('#offline-status', { hasText: /Lista para usarse sin conexión|Vuelve a abrir la app/ }).waitFor({ timeout: 30000 });
    await ctx.close();
  }
  ok('primera instalación: «Guardando los archivos…» en lugar de pedir recargar, y después «Lista»');

  assert.deepEqual(errores, [], `errores en consola: ${errores.join('\n')}`);
  ok('sin errores en consola');
} finally {
  await browser.close();
  server.close();
}
