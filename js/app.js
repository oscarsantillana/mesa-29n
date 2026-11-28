// Mesa 29N · interfaz. Sin dependencias externas.
import {
  FASES, ACTORES, CONTEXTO, CICLO_VOTANTE, CATEGORIAS, INCIDENCIAS, INDICE_MANUAL, PDF_PAGES, PDF_FILE,
} from './data.js';
import {
  leer, guardar, fase, indiceFase, faseDePaso, estaHecho, alternar, pendientes, progreso,
  puedeEntrar, siguienteFase, irAFase, concluida, interrupcionAbierta, iniciarInterrupcion,
  terminarInterrupcion, reabrirUltima, borrarInterrupcion, duracionMs, prorrogaMs, cierreTexto,
  duracionTexto, duracionLarga, nivelInterrupcion, estadoInicial, STORAGE_KEY, pendientesJornada,
  jornadaVerificada, avisosCambioFase, registrarSuspension, anularSuspension, fusionar, mismoEstado,
  buscarIncidencias,
} from './logic.js';

const $ = (sel, root = document) => root.querySelector(sel);

// ---------- almacenamiento ----------
// Siempre se lee lo guardado antes de escribir. Si guardar falla (al abrir o después),
// los cambios siguen en memoria y se muestra un aviso fijo hasta que una escritura se
// compruebe. Al recuperar el acceso, los cambios se unen con la copia guardada
// (fusionar) en lugar de sustituirla; si no se puede leer, no se escribe nada.
function abrirAlmacen() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
function admiteEscritura(ls) {
  try {
    const k = '__t';
    ls.setItem(k, k);
    ls.removeItem(k);
    return true;
  } catch {
    return false;
  }
}
// fallo: null | 'inicio' (no se pudo leer al abrir) | 'lleno' (se lee, pero no deja
// guardar) | 'escritura' (falló después). base: copia guardada de la que parte lo que hay
// en memoria; null si no se ha podido leer (entonces la memoria parte de estadoInicial()).
// reinicio: la Presidencia reinició la jornada sin poder guardar; al recuperar el acceso
// se escribe lo que hay en memoria tal cual (el reinicio explícito prevalece, sin unir).
// ultimo: hora de la última escritura comprobada en esta sesión.
const alm = { ls: null, fallo: null, sinGuardar: false, base: null, reinicio: false, ultimo: null };
let estado = estadoInicial();
{
  const ls = abrirAlmacen();
  const r = ls ? leer(ls) : { ok: false };
  if (r.ok) {
    alm.ls = ls;
    estado = r.estado;
    alm.base = r.estado;
    if (!admiteEscritura(ls)) alm.fallo = 'lleno';
  } else {
    alm.fallo = 'inicio';
  }
}
const ui = { tab: 'ahora', verFase: null, abiertos: new Set(), cat: 'todas', q: '', scroll: {} };
const INC = new Map(INCIDENCIAS.map((i) => [i.id, i]));
const CAT = new Map(CATEGORIAS.map((c) => [c.id, c]));

// ---------- utilidades ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const horaDe = (iso) => new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const rango = (pags) => {
  const p = [...new Set(pags)].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < p.length; i++) {
    let j = i;
    while (j + 1 < p.length && p[j + 1] === p[j] + 1) j++;
    out.push(i === j ? `${p[i]}` : `${p[i]}–${p[j]}`);
    i = j;
  }
  return out.join(', ');
};
const quienChips = (q) => `<ul class="chips" aria-label="Quién actúa">${q.map((k) => `<li class="chip chip--who">${esc(ACTORES[k])}</li>`).join('')}</ul>`;
const quienTexto = (q) => q.map((k) => ACTORES[k]).join(', ');
const pdfBtns = (pags) => [...new Set(pags)].sort((a, b) => a - b)
  .map((p) => `<button type="button" class="btn btn--small pdfref" data-action="pdf" data-p="${p}" aria-label="Ver página ${p} del PDF">PDF ${p}</button>`).join('');
const incBtns = (ids) => ids.filter((id) => INC.has(id))
  .map((id) => `<button type="button" class="btn btn--small" data-action="inc" data-id="${id}">${esc(INC.get(id).titulo)}</button>`).join('');
const checkSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

function persistir() {
  if (!alm.fallo && alm.base && !alm.reinicio) {
    if (guardar(alm.ls, estado)) {
      alm.base = estado;
      alm.ultimo = new Date();
      return true;
    }
    alm.fallo = 'escritura';
    alm.sinGuardar = true;
    avisoAlmacen();
    return false;
  }
  return sincronizar().guardado;
}

// Tras un fallo: lee la copia guardada, une con ella los cambios hechos en memoria y
// guarda el resultado. Si no se puede leer, no escribe: podría ser una jornada previa.
function sincronizar() {
  if (alm.reinicio) return guardarReinicio();
  const desde = alm.base ?? estadoInicial();
  const ls = abrirAlmacen();
  const r = ls ? leer(ls) : { ok: false };
  if (!r.ok) {
    alm.sinGuardar = !mismoEstado(estado, desde);
    avisoAlmacen();
    return { leido: false, guardado: false };
  }
  const mem = estado;
  const cambiosSesion = !mismoEstado(mem, desde);
  // Si la copia guardada ha desaparecido, se reescribe la de memoria tal cual.
  const { estado: unido, avisos, solapes } = r.existe ? fusionar(desde, mem, r.estado) : { estado: mem, avisos: [], solapes: [] };
  estado = unido;
  alm.ls = ls;
  alm.base = r.estado;
  const recuperado = !mismoEstado(unido, mem);
  const guardado = guardar(ls, unido);
  if (guardado) {
    alm.base = unido;
    alm.fallo = null;
    alm.sinGuardar = false;
    alm.ultimo = new Date();
  } else {
    if (alm.fallo !== 'escritura') alm.fallo = 'lleno';
    alm.sinGuardar = !mismoEstado(unido, r.estado);
  }
  avisoAlmacen();
  const unidos = cambiosSesion && recuperado;
  if (unidos || avisos.length) setTimeout(() => avisoUnion(avisos, solapes, guardado), 0);
  return { leido: true, guardado, recuperado, unidos: unidos || avisos.length > 0 };
}

// Reinicio explícito (doble confirmación): se escribe la jornada en memoria tal cual,
// sin unirla con lo guardado, aunque no se haya podido leer. Si no se puede escribir,
// queda pendiente y se reintenta por las mismas vías (botón, siguiente cambio, volver).
function guardarReinicio() {
  const ls = abrirAlmacen();
  const guardado = !!ls && guardar(ls, estado);
  if (guardado) {
    alm.ls = ls;
    alm.base = estado;
    alm.fallo = null;
    alm.sinGuardar = false;
    alm.reinicio = false;
    alm.ultimo = new Date();
  } else {
    if (!alm.fallo) alm.fallo = 'escritura';
    alm.sinGuardar = true;
    alm.reinicio = true;
  }
  avisoAlmacen();
  return { leido: guardado, guardado, recuperado: false, unidos: false, reinicio: true };
}

// Explica qué se ha hecho al unir esta sesión con la jornada guardada.
function avisoUnion(avisos, solapes, guardado) {
  const d = $('#confirm');
  if (d.open) { // se explica en cuanto se cierre el diálogo que ya está abierto
    d.addEventListener('close', () => setTimeout(() => avisoUnion(avisos, solapes, guardado), 0), { once: true });
    return;
  }
  let cuerpo = '<p>Se ha recuperado la jornada guardada en este dispositivo y se le han añadido los cambios hechos mientras no se podía guardar. No se ha borrado nada de lo guardado.</p>';
  if (avisos.includes('fase')) cuerpo += `<p><strong>Fase:</strong> lo guardado y esta sesión estaban en fases distintas. Se ha dejado «${esc(fase(estado.fase).titulo)}», la más avanzada. Si no es la correcta, cámbiala en «Jornada».</p>`;
  if (avisos.includes('interrupcion')) {
    const a = interrupcionAbierta(estado);
    cuerpo += `<p><strong>Interrupción:</strong> ya había una abierta y se inició otra en esta sesión. Se mantiene la que empezó antes${a ? ` (${horaDe(a.inicio)})` : ''}. Revisa el cronómetro.</p>`;
  }
  if (avisos.includes('solape')) {
    const tramo = (i) => `${horaDe(i.inicio)}–${i.fin ? horaDe(i.fin) : 'sin reanudar'}`;
    cuerpo += `<p><strong>Interrupciones con horarios coincidentes</strong></p><ul>${solapes.map(([a, b]) => `<li>${tramo(a)} y ${tramo(b)}</li>`).join('')}</ul><p>Ambos registros siguen en el cronómetro. El tiempo que comparten cuenta una sola vez para la prórroga.${solapes.some(([a, b]) => !a.fin || !b.fin) ? ' Si la votación ya se reanudó, pulsa «Reanudar».' : ''}</p>`;
  }
  if (avisos.includes('suspension')) {
    cuerpo += estado.suspension
      ? `<p><strong>Suspensión:</strong> lo guardado y esta sesión no coinciden. Se mantiene la registrada a las ${horaDe(estado.suspension.en)}; si no procede, anúlala.</p>`
      : '<p><strong>Suspensión:</strong> lo guardado y esta sesión no coinciden. Se mantiene sin suspensión registrada; regístrala de nuevo si procede.</p>';
  }
  if (!guardado) cuerpo += '<p>Sigue sin poder guardarse: no cierres la app.</p>';
  cuerpo += '<p>Revisa la fase, las marcas y las interrupciones.</p>';
  confirmar('Jornada guardada recuperada', cuerpo, 'Entendido', { informativo: true });
}

// Reintenta guardar (botón, al volver a la app): siempre a través de sincronizar.
function recuperarAlmacen({ manual = false } = {}) {
  const antes = estado;
  const res = sincronizar();
  if (res.reinicio) {
    if (res.guardado) aviso('Jornada reiniciada y guardada en el dispositivo');
    else if (manual) $('#save-warn-d').textContent = 'Sigue sin poder guardarse. El reinicio solo está en pantalla: no cierres la app.';
    return res.guardado;
  }
  if (!res.leido) {
    if (manual) $('#save-warn-d').textContent = 'Sigue sin poder leerse lo guardado, así que no se sobrescribe. No cierres la app: las marcas siguen en memoria.';
    return false;
  }
  if (!mismoEstado(antes, estado)) render();
  else if (ui.tab === 'fases') renderFases();
  if (res.guardado) {
    if (!res.unidos) aviso(res.recuperado ? 'Progreso recuperado del dispositivo' : 'Progreso guardado en el dispositivo');
  } else if (manual) {
    $('#save-warn-d').textContent = 'Sigue sin poder guardarse. No cierres la app: los cambios siguen en memoria.';
  }
  return res.guardado;
}

function avisoAlmacen() {
  const est = $('#save-status');
  if (est) est.textContent = estadoGuardadoTexto();
  const el = $('#save-warn');
  if (!alm.fallo) { el.hidden = true; return; }
  if (alm.reinicio) {
    $('#save-warn-t').textContent = 'Reinicio sin guardar. No cierres la app: volvería la jornada anterior.';
    $('#save-warn-d').textContent = 'La jornada se ha reiniciado solo en pantalla: el dispositivo no deja guardar y lo guardado antes sigue ahí. Al recuperar el acceso se sustituirá por esta jornada. No cierres la app: si se cierra antes, volverá a aparecer la jornada anterior.';
    el.hidden = false;
    ajustarAviso();
    return;
  }
  const textos = {
    inicio: ['Este dispositivo no deja guardar el progreso. No cierres la app.',
      'No se ha podido leer lo guardado. Las marcas solo se conservan mientras la app siga abierta; al recuperar el acceso se unirán con lo guardado, sin borrarlo. Revisa que Safari no esté en navegación privada y que quede espacio.'],
    lleno: ['Este dispositivo no deja guardar cambios nuevos. No cierres la app.',
      'Se muestra lo último guardado. Los cambios nuevos solo se conservan mientras la app siga abierta: no la cierres. Revisa que quede espacio y que Safari no esté en navegación privada; se reintenta al volver a la app.'],
    escritura: ['Los últimos cambios no se han guardado. No cierres la app.',
      'Siguen en memoria mientras la app esté abierta: no la cierres. Se reintenta al volver a la app.'],
  };
  [$('#save-warn-t').textContent, $('#save-warn-d').textContent] = textos[alm.fallo];
  el.hidden = false;
  ajustarAviso();
}
// La explicación del aviso solo se pliega (botón «Detalles») si no cabe en la cabecera fija
// (texto grande); el título, con «No cierres la app», y «Reintentar» siguen siempre a la vista.
let avisoAbierto = null; // null: según el espacio; true/false: lo eligió la Presidencia
function ajustarAviso(abrir = avisoAbierto) {
  const d = $('#save-warn-d');
  const b = $('#save-more');
  d.hidden = false;
  b.hidden = true;
  const top = $('.top');
  const plegar = abrir === false || (abrir == null && top.scrollHeight > top.clientHeight + 1);
  if (plegar || abrir === true) b.hidden = false;
  d.hidden = plegar;
  b.setAttribute('aria-expanded', String(!plegar));
  b.textContent = plegar ? 'Detalles' : 'Ocultar detalles';
}
$('#save-more').addEventListener('click', () => {
  avisoAbierto = $('#save-more').getAttribute('aria-expanded') !== 'true';
  ajustarAviso();
});
$('#save-retry').addEventListener('click', () => {
  recuperarAlmacen({ manual: true });
  if (alm.fallo || alm.reinicio) ajustarAviso(true); // el resultado del reintento se ve siempre
});

const horaSeg = (iso) => new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const cierreLinea = (ahora, pr, abierta) => (pr > 0
  ? `20:00 + prórroga → ${cierreTexto(estado, ahora)}${abierta ? ' (provisional: sigue interrumpida)' : ''}`
  : '20:00');
const prorrogaLinea = (pr) => (pr > 0 ? duracionLarga(pr) : 'Sin prórroga');

// ---------- vista «Ahora» ----------
function renderAhora() {
  const actualId = estado.fase;
  const f = fase(ui.verFase ?? actualId);
  const esActual = f.id === actualId;
  const bloqueada = !puedeEntrar(estado, f.id);
  const n = indiceFase(f.id) + 1;
  const pr = progreso(estado, f.id);
  const pend = pendientes(estado, f.id);
  let h = '';

  const conFin = concluida(estado) && f.id === 'documentacion';
  if (conFin) h += jornadaVerificada(estado) ? conclusionHtml() : entregasHtml();
  if (estado.suspension) h += suspensionHtml();
  else if (interrupcionAbierta(estado) && f.id !== 'apertura') h += interrupcionBannerHtml(f);

  // Cabecera compacta: el resumen de la fase se muestra junto a la lista de pasos.
  h += `<div class="phase-head">
    <p class="kicker">Fase ${n} de ${FASES.length} · ${esc(f.franja)}${esActual ? '' : ' · consultando'} · <span class="phase-count">${pr.hechos}/${pr.total} hechos</span></p>
    <h2 id="fase-title" tabindex="-1">${esc(f.titulo)}</h2>
    <div class="bar" role="progressbar" aria-label="Pasos hechos en esta fase" aria-valuemin="0" aria-valuemax="${pr.total}" aria-valuenow="${pr.hechos}" aria-valuetext="${pr.hechos} de ${pr.total} pasos hechos"><span style="width:${(100 * pr.hechos) / pr.total}%"></span></div>
  </div>`;

  if (!esActual) {
    h += `<div class="banner"><div class="banner__body"><strong>Estás consultando otra fase.</strong>
      La fase actual es «${esc(fase(actualId).titulo)}».
      <div class="refs"><button type="button" class="btn btn--primary btn--small" data-action="volver-actual">Volver a la fase actual</button>
      ${bloqueada ? '' : `<button type="button" class="btn btn--small" data-action="hacer-actual" data-id="${f.id}">Hacer esta la fase actual</button>`}</div></div></div>`;
  }
  if (bloqueada) {
    h += `<div class="banner banner--danger" role="note"><div class="banner__body"><strong>Primero el Congreso.</strong>
      El escrutinio del Senado empieza cuando esté completo el del Congreso (PDF 12).
      <div><button type="button" class="btn btn--small" data-action="ver-fase" data-id="${f.requiere}">Ir al escrutinio del Congreso</button></div></div></div>`;
  }
  if (f.eleccion === 'senado') {
    h += `<div class="banner banner--sepia" role="note"><div class="banner__body"><strong>${esc(CONTEXTO.provincia)}: máximo ${CONTEXTO.senadoMax} candidatos marcados.</strong>
      Más de ${CONTEXTO.senadoMax} → nulo. Ninguno → blanco. Sobres y papeletas color sepia (PDF 6, 13).</div></div>`;
  } else if (f.eleccion === 'congreso') {
    h += `<div class="banner" role="note"><div class="banner__body"><strong>Primero el Congreso: sobres y papeletas blancos.</strong>
      Después, el Senado (PDF 12).</div></div>`;
  }

  // Acceso directo al cronómetro de interrupción (Votación), sin bajar por todo el procedimiento.
  if ((f.herramientas || []).includes('interrupcion') && !interrupcionAbierta(estado) && !estado.suspension) {
    h += `<p class="jump"><button type="button" class="btn btn--small" data-action="ir-intr-card">¿Faltan papeletas? Cronómetro de interrupción <span aria-hidden="true">↓</span></button></p>`;
  }

  // Tarea que toca (con suspensión registrada no se propone el cierre ni el escrutinio)
  const sig = siguienteFase(f.id);
  let cicloArriba = false;
  if (!bloqueada && !estado.suspension) {
    if (pend.length === 0) {
      // Con las entregas confirmadas ya se muestra la tarjeta de fin: no se repite aquí.
      if (!conFin) {
        h += `<article class="card fase-ok"><p class="kicker" style="color:var(--ok)">Fase completa</p>
          <h3 id="hero-title" tabindex="-1" data-hero style="margin-top:2px;outline:none">Todos los pasos de esta fase están marcados.</h3>
          ${sig && esActual ? `<div class="hero__actions">${avanzarBtn(sig, 'fase-ok')}</div>
            <p class="small muted" style="margin-top:8px">Pasa cuando corresponda: la fase nunca cambia sola con la hora.</p>` : ''}</article>`;
      }
    } else if (pend[0].entrega) {
      const entregas = pend.filter((p) => p.entrega);
      h += `<p class="section-h">${entregas.length > 1 ? 'Ahora toca · se confirman por separado' : 'Ahora toca'}</p>`;
      if (entregas.length > 1) {
        h += `<ol class="entregas-idx" aria-label="Entregas pendientes">${entregas.map((p, i) => `<li><button type="button" class="btn btn--small" data-action="ir-entrega" data-id="${p.id}">
          <span>${i + 1}. ${esc(p.titulo)}</span><span aria-hidden="true">↓</span></button></li>`).join('')}</ol>`;
      }
      entregas.forEach((p, i) => { h += heroHtml(p, { entrega: true, focus: i === 0 }); });
    } else if (pend[0].recurrente && (f.herramientas || []).includes('ciclo') && !interrupcionAbierta(estado)) {
      cicloArriba = true;
      h += cicloHtml({ principal: esActual });
      h += heroHtml(pend[0], { label: 'Durante toda la jornada', jornada: true });
    } else {
      h += heroHtml(pend[0], { label: esActual ? 'Ahora toca' : 'Siguiente en esta fase', focus: true });
    }
  }

  // Herramientas de la fase
  if ((f.herramientas || []).includes('ciclo') && !cicloArriba) h += cicloHtml();
  if ((f.herramientas || []).includes('interrupcion')) h += interrupcionHtml(false);
  if ((f.herramientas || []).includes('prorroga')) h += interrupcionHtml(true);

  // Todos los pasos
  h += `<p class="section-h" id="pasos-h">Todos los pasos de la fase</p><p class="phase-intro">${esc(f.resumen)}</p><div class="card" style="padding:4px 16px"><ul class="steps" aria-labelledby="pasos-h">`;
  const actual = pend[0]?.id;
  for (const p of f.pasos) {
    const hecho = estaHecho(estado, p.id);
    const abierto = ui.abiertos.has(p.id);
    h += `<li class="step${hecho ? ' is-done' : ''}${p.id === actual && !bloqueada ? ' is-current' : ''}">
      <div class="step__row">
        <button type="button" class="check" data-action="toggle" data-id="${p.id}" aria-pressed="${hecho}" aria-label="Hecho: ${esc(p.titulo)}"${bloqueada ? ' disabled' : ''}>${checkSvg}</button>
        <div class="step__main">
          <button type="button" class="step__toggle" data-action="expand" data-id="${p.id}" aria-expanded="${abierto}" aria-controls="det-${p.id}">
            <span class="step__title">${esc(p.titulo)}</span>
            <span class="step__sub">${esc(quienTexto(p.quien))}${p.franja ? ` · ${esc(p.franja)}` : ''}${hecho ? ` · hecho ${horaDe(estado.hechos[p.id])}` : ''}</span>
          </button>
        </div>
      </div>
      <div class="step__detail" id="det-${p.id}"${abierto ? '' : ' hidden'}>
        <ul>${p.hacer.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <div class="done-box"><p>Cómo saber que está hecho</p><p>${esc(p.hecho)}</p></div>
        <div class="refs">${pdfBtns(p.pdf)}${incBtns(p.inc || [])}</div>
      </div>
    </li>`;
  }
  h += `</ul></div>`;

  // Navegación entre fases (siempre manual: nunca por reloj)
  const ant = FASES[indiceFase(f.id) - 1];
  h += `<div class="footer-nav">`;
  if (sig && esActual && estado.suspension) {
    h += `<p class="small muted">Con la suspensión registrada no se sigue el flujo ordinario (cierre y escrutinio). Si se registró por error, anúlala arriba.</p>`;
  } else if (sig && esActual) {
    h += avanzarBtn(sig, 'pie');
    if (!puedeEntrar(estado, sig.id)) h += `<p class="small muted">Disponible cuando completes «${esc(fase(sig.requiere).titulo)}».</p>`;
  }
  if (ant) h += `<button type="button" class="btn btn--ghost btn--block" data-action="ver-fase" data-id="${ant.id}">← Ver fase anterior: ${esc(ant.corto)}</button>`;
  h += `<button type="button" class="btn btn--ghost btn--block" data-action="tab" data-tab="consultas">Consultar una incidencia</button></div>`;

  $('#ahora').innerHTML = h;
  tick(); // indicador de cabecera al día tras cualquier cambio
}

function avanzarBtn(sig, donde) {
  const ok = puedeEntrar(estado, sig.id);
  return `<button type="button" class="btn btn--primary btn--big btn--block" data-action="avanzar" data-donde="${donde}" ${ok ? '' : 'aria-disabled="true"'}>Pasar a: ${esc(sig.titulo)} →</button>`;
}

function heroHtml(p, { label = 'Ahora toca', entrega = false, focus = false, jornada = false } = {}) {
  // «jornada»: paso recurrente con la votación abierta. Se muestra tras el procedimiento de voto,
  // como tarea de fondo, y su marca (fin de la votación) no se presenta como acción principal.
  const accion = jornada
    ? `<p class="small muted">Márcalo solo al llegar la hora de cierre (20:00 más la prórroga, si la hay).</p>
      <button type="button" class="btn btn--block" data-action="toggle" data-id="${p.id}" data-from="hero">${esc(p.boton || 'Hecho')}</button>`
    : `<button type="button" class="btn btn--ok btn--big" data-action="toggle" data-id="${p.id}" data-from="hero">✓ ${esc(p.boton || 'Hecho')}</button>`;
  return `<article class="card hero${entrega ? ' hero--entrega' : ''}${jornada ? ' hero--jornada' : ''}" aria-labelledby="h-${p.id}">
    <p class="kicker hero__label">${entrega ? 'Confirmación independiente' : esc(label)}${p.franja ? ` · ${esc(p.franja)}` : ''}</p>
    <h3 id="h-${p.id}" ${focus ? 'data-hero' : ''} tabindex="-1">${esc(p.titulo)}</h3>
    ${quienChips(p.quien)}
    <ul class="hero__list">${p.hacer.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    <div class="done-box"><p>Cómo saber que está hecho</p><p>${esc(p.hecho)}</p></div>
    <div class="hero__actions">
      ${accion}
    </div>
    <div class="refs">${pdfBtns(p.pdf)}${incBtns(p.inc || [])}</div>
  </article>`;
}

// Procedimiento por votante. Solo se numeran las seis acciones (hijos directos de .cycle):
// quién actúa va en un párrafo, no en una lista anidada, y las aclaraciones no llevan número.
const CICLO_CORTO = { E: 'Votante', V: 'Vocales', P: 'Tú' };
const quienCiclo = (c) => c.quien.map((k) => (c.tu ? `Tú · ${ACTORES[k]}` : ACTORES[k])).join(', ');
function cicloHtml({ principal = false } = {}) {
  // Cada flecha va pegada al paso anterior para que ninguna línea empiece por «→».
  const resumen = CICLO_VOTANTE.map((c, i, a) => `<span class="cycle-sum__g"><span class="cycle-sum__i${c.tu ? ' cycle-sum__i--tu' : ''}">${i + 1}&nbsp;${esc(c.quien.map((k) => CICLO_CORTO[k] || ACTORES[k]).join(', '))}</span>${
    i < a.length - 1 ? '<span aria-hidden="true" class="cycle-sum__sep">→</span><span class="sr-only">, </span>' : ''}</span>`).join(' ');
  const pasos = CICLO_VOTANTE.map((c, i) => {
    const id = `ciclo-${i + 1}`;
    const refs = [...new Set(c.pdf)].length + (c.inc || []).filter((x) => INC.has(x)).length;
    const abierto = ui.abiertos.has(id);
    const refsHtml = refs > 2
      ? `<button type="button" class="btn btn--small cycle__more" data-action="expand" data-id="${id}" aria-expanded="${abierto}" aria-controls="det-${id}">Fichas y páginas del paso ${i + 1} (${refs})</button>
        <div class="refs cycle__refs" id="det-${id}"${abierto ? '' : ' hidden'}>${pdfBtns(c.pdf)}${incBtns(c.inc || [])}</div>`
      : `<div class="refs cycle__refs">${pdfBtns(c.pdf)}${incBtns(c.inc || [])}</div>`;
    return `<li class="cycle__step${c.tu ? ' cycle__step--tu' : ''}"><span class="cycle__n" aria-hidden="true">${i + 1}</span><div class="cycle__body">
      <p class="cycle__who"><span class="sr-only">Paso ${i + 1}. Quién actúa: </span>${esc(quienCiclo(c))}</p>
      <p class="cycle__do">${esc(c.texto)}</p>
      ${c.detalle ? `<ul class="cycle__det">${c.detalle.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${c.alerta ? `<p class="cycle__alert"><strong>No vota aquí.</strong> ${esc(c.alerta)}</p>` : ''}
      ${refsHtml}</div></li>`;
  }).join('');
  return `<article class="card cycle-card${principal ? ' cycle-card--main' : ''}" aria-labelledby="ciclo-t" id="ciclo-card">
    <p class="kicker">${principal ? 'Votación abierta · se repite con cada votante' : 'Se repite con cada votante'}</p>
    <h3 id="ciclo-t" tabindex="-1"${principal ? ' data-hero' : ''}>Procedimiento de voto</h3>
    <p class="cycle-sum"><span class="sr-only">Orden: </span>${resumen}</p>
    <p style="margin-top:4px"><strong>Tu parte es el paso ${CICLO_VOTANTE.findIndex((c) => c.tu) + 1}.</strong> Mantén el sobre cerrado a la vista, di el nombre de la persona y «vota», y devuélvele el sobre.</p>
    <ol class="cycle" role="list">${pasos}</ol>
    <p class="small muted" style="margin-top:12px">Si hace falta:</p>
    <div class="refs" style="margin-top:6px">${incBtns(['ayuda-voto', 'accesibilidad-general', 'solo-una-eleccion'])}</div>
    <p class="small muted" style="margin-top:12px">La app no registra votantes ni datos personales.</p>
  </article>`;
}

let ultimoNivel = null;
function interrupcionHtml(soloResumen) {
  const ahora = new Date();
  const abierta = interrupcionAbierta(estado);
  const lista = estado.interrupciones;
  const pr = prorrogaMs(estado, ahora);
  let h = `<article class="card" aria-labelledby="intr-t" id="intr-card">
    <p class="kicker">${soloResumen ? 'Hora de cierre' : 'Interrupción de la votación'}</p>
    <h3 id="intr-t" style="margin-top:4px">${soloResumen ? 'Prórroga por interrupciones' : abierta ? 'Votación interrumpida' : 'Cronómetro de interrupción'}</h3>`;
  ultimoNivel = null;
  if (abierta) {
    const d = duracionMs(abierta, ahora);
    ultimoNivel = nivelInterrupcion(d);
    h += `<p class="muted" style="margin-top:4px">Desde las ${horaSeg(abierta.inicio)}. Lleva:</p>
      <p class="timer" id="timer" aria-live="off">${duracionTexto(d)}</p>
      <div id="intr-warn">${avisoNivel(ultimoNivel)}</div>
      <button type="button" class="btn btn--primary btn--big btn--block" data-action="intr-fin">Reanudar la votación</button>`;
  } else if (!soloResumen) {
    h += `<p class="muted" style="margin-top:6px">Si faltan papeletas de una candidatura y no pueden reponerse, la votación se interrumpe (máximo una hora) y el cierre se prorroga lo mismo que dure (PDF 24).</p>
      <div class="hero__actions"><button type="button" class="btn btn--block" data-action="intr-inicio">Iniciar interrupción ahora</button></div>`;
  }
  h += `<dl class="kv"><dt>Prórroga</dt><dd id="prorroga">${prorrogaLinea(pr)}</dd>
    <dt>Cierre</dt><dd id="cierre-hora">${cierreLinea(ahora, pr, abierta)}</dd></dl>`;
  if (lista.length) {
    h += `<ul class="intr-list" aria-label="Interrupciones registradas">${lista.map((i, n) => {
      const d = duracionMs(i, ahora);
      return `<li>
      <span>${n + 1}. ${horaSeg(i.inicio)} → ${i.fin ? horaSeg(i.fin) : 'en curso'}${i.fin ? ` · ${duracionLarga(d)}` : ''}${i.fin && nivelInterrupcion(d) === 'supera' ? ' · más de una hora' : ''}</span>
      <button type="button" class="btn btn--ghost btn--small" data-action="intr-borrar" data-n="${n}" aria-label="Borrar la interrupción ${n + 1}">Borrar</button></li>`;
    }).join('')}</ul>`;
    if (!abierta) h += `<button type="button" class="btn btn--link" data-action="intr-reabrir">Reabrir la última (reanudé por error)</button>`;
  }
  if (!soloResumen && !estado.suspension) {
    h += `<div><button type="button" class="btn btn--link" data-action="susp-registrar">Registrar una suspensión (decisión de la Presidencia)…</button></div>`;
  }
  h += `<div class="refs">${pdfBtns([11, 24, 25])}${incBtns(['interrupcion', 'suspension'])}</div></article>`;
  return h;
}

// Aviso según el tiempo interrumpido: máximo una hora (PDF 24); más de una hora, puede suspenderse (PDF 25).
function avisoNivel(nivel) {
  if (nivel === 'cerca') {
    return `<div class="banner banner--warn" role="note"><div class="banner__body"><strong>Se acerca a una hora.</strong>
      La interrupción no puede durar más de una hora (PDF 24).</div></div>`;
  }
  if (nivel === 'limite') {
    return `<div class="banner banner--danger" role="alert"><div class="banner__body"><strong>Ha llegado a una hora: es el máximo.</strong>
      La interrupción no puede durar más (PDF 24). Si no puede reanudarse, la Presidencia valora la suspensión (PDF 25).
      <div><button type="button" class="btn btn--small" data-action="inc" data-id="suspension">Ver suspensión</button></div></div></div>`;
  }
  if (nivel === 'supera') {
    return `<div class="banner banner--danger" role="alert"><div class="banner__body"><strong>Supera una hora.</strong>
      La votación puede suspenderse (PDF 25). No es automático: lo decide expresamente la Presidencia, tras recabar el parecer de toda la Mesa y, si es posible, consultar a la Junta Electoral de Zona. Si se reanuda, pulsa «Reanudar la votación».
      <div class="refs"><button type="button" class="btn btn--small" data-action="inc" data-id="suspension">Ver suspensión</button>${estado.suspension ? '' : '<button type="button" class="btn btn--small" data-action="susp-registrar">Registrar suspensión…</button>'}</div></div></div>`;
  }
  return '';
}

// Interrupción en curso vista desde cualquier fase: no puede quedar oculta mientras
// el flujo propone cerrar, contar o entregar.
function interrupcionBannerHtml(f) {
  const abierta = interrupcionAbierta(estado);
  const conCard = (f.herramientas || []).some((t) => t === 'interrupcion' || t === 'prorroga');
  return `<div class="banner banner--danger" role="note" id="intr-banner"><div class="banner__body">
    <strong>La votación sigue interrumpida desde las ${horaSeg(abierta.inicio)} (lleva <span data-lleva>${duracionTexto(duracionMs(abierta))}</span>).</strong>
    Mientras siga interrumpida no se cierra ni se cuenta: la hora de cierre aún no se sabe.
    <div data-nivel-banner>${textoNivelBanner(nivelInterrupcion(duracionMs(abierta)))}</div>
    <div class="refs">${conCard ? '<button type="button" class="btn btn--small" data-action="ir-intr-card">Ir al cronómetro</button>' : '<button type="button" class="btn btn--small" data-action="ir-intr">Ir al cronómetro</button>'}
    <button type="button" class="btn btn--small" data-action="inc" data-id="suspension">Ver suspensión</button></div></div></div>`;
}

// Texto del aviso fuera de la tarjeta, según el tiempo interrumpido (PDF 24–25).
let nivelBanner = null;
function textoNivelBanner(nivel) {
  nivelBanner = nivel;
  if (nivel === 'supera') {
    return `<p style="margin-top:6px"><strong>Supera una hora.</strong> La votación puede suspenderse (PDF 25), solo por decisión expresa de la Presidencia; no es automático. Si se puede votar, reanúdala.</p>
      ${estado.suspension ? '' : '<button type="button" class="btn btn--small" data-action="susp-registrar">Registrar suspensión…</button>'}`;
  }
  if (nivel === 'limite') {
    return '<p style="margin-top:6px"><strong>Ha llegado a una hora, el máximo (PDF 24).</strong> Si no puede reanudarse, la Presidencia valora la suspensión (PDF 25).</p>';
  }
  return '<p style="margin-top:6px">La interrupción dura como máximo una hora (PDF 24): reanuda la votación en cuanto se pueda votar.</p>';
}

function suspensionHtml() {
  const i = INC.get('suspension');
  return `<article class="card susp" aria-labelledby="susp-t" id="susp-card">
    <p class="kicker" style="color:var(--danger)">Suspensión registrada · ${horaDe(estado.suspension.en)}</p>
    <h3 id="susp-t" style="margin-top:4px">Votación suspendida por decisión de la Presidencia</h3>
    <p class="muted" style="margin-top:6px">Con la votación suspendida no se sigue el cierre ni el escrutinio ordinarios de esta Mesa. Procedimiento (PDF 25):</p>
    <ol>${i.actuacion.map((a) => `<li>${esc(a)}</li>`).join('')}</ol>
    <p class="small muted">Puedes seguir consultando las fases y las incidencias.</p>
    <div class="refs">${pdfBtns([25])}${incBtns(['suspension'])}</div>
    <button type="button" class="btn btn--link" data-action="susp-anular">Anular este registro (se marcó por error)…</button>
  </article>`;
}

// Entregas confirmadas, pero la lista de la app no está completa: se muestran los pendientes.
function entregasHtml() {
  const grupos = pendientesJornada(estado);
  const n = grupos.reduce((t, g) => t + g.pasos.length, 0);
  const abierta = interrupcionAbierta(estado);
  return `<article class="card entregas-ok" aria-labelledby="fin-t">
    <p class="kicker" style="color:var(--ok)">Entregas confirmadas</p>
    <h2 id="fin-t" tabindex="-1" data-hero>Sobres 1+2 y 3 entregados</h2>
    <p>Sobres 1 y 2 en el juzgado a las ${horaDe(estado.hechos['d-entrega12'])}. Sobre 3 a Correos a las ${horaDe(estado.hechos['d-entrega3'])}.</p>
    <p style="margin-top:8px">Con la entrega de los sobres 1 y 2 terminan las funciones de quienes los llevaron; con la del sobre 3, las de quienes se quedaron en el local (PDF 16–17).</p>
    <p class="section-h">Sin comprobar en la app</p>
    ${n ? `<p>Quedan ${n} paso${n === 1 ? '' : 's'} sin marcar. Revísalos y márcalos si se hicieron:</p>
      <ul class="pend-list">${grupos.map((g) => `<li><strong>${esc(g.fase.titulo)}</strong> · ${g.pasos.length} pendiente${g.pasos.length === 1 ? '' : 's'}
        <ul>${g.pasos.map((p) => `<li>${esc(p.titulo)}</li>`).join('')}</ul>
        <button type="button" class="btn btn--small" data-action="ver-fase" data-id="${g.fase.id}">Ir a ${esc(g.fase.corto)}</button></li>`).join('')}</ul>` : ''}
    ${abierta ? '<p style="margin-top:8px"><strong>Hay una interrupción sin cerrar.</strong> <button type="button" class="btn btn--small" data-action="ir-intr">Ir al cronómetro</button></p>' : ''}
    ${estado.suspension ? '<p style="margin-top:8px"><strong>Hay una suspensión registrada.</strong> Revisa que sea correcta.</p>' : ''}
    <p class="small muted" style="margin-top:8px">El mensaje final de la jornada aparece cuando todo esté marcado.</p>
    <div class="refs">${pdfBtns([16, 17])}</div>
  </article>`;
}

function conclusionHtml() {
  return `<article class="card done-hero" aria-labelledby="fin-t">
    <p class="kicker" style="color:var(--ok)">Jornada concluida</p>
    <h2 id="fin-t" tabindex="-1" data-hero>Sobres entregados</h2>
    <p>Sobres 1 y 2 en el juzgado a las ${horaDe(estado.hechos['d-entrega12'])}. Sobre 3 a Correos a las ${horaDe(estado.hechos['d-entrega3'])}.</p>
    <p style="margin-top:8px">Con la entrega de los sobres 1 y 2 terminan las funciones de quienes los llevaron; con la del sobre 3, las de quienes se quedaron en el local (PDF 16–17).</p>
    <p class="small muted" style="margin-top:8px">Derechos de quienes integran la Mesa: dieta de 75 €; por cuenta ajena o funcionariado, reducción de cinco horas en la jornada del día siguiente a las elecciones (PDF 4).</p>
    <div class="refs">${pdfBtns([4, 16, 17])}</div>
  </article>`;
}

// ---------- vista «Jornada» ----------
function renderFases() {
  let h = '';
  if (estado.suspension) {
    h += `<div class="banner banner--danger"><div class="banner__body"><strong>Votación suspendida (registrada a las ${horaDe(estado.suspension.en)}).</strong> Procedimiento en «Ahora» (PDF 25).</div></div>`;
  } else if (interrupcionAbierta(estado)) {
    h += `<div class="banner banner--danger"><div class="banner__body"><strong>Votación interrumpida desde las ${horaSeg(interrupcionAbierta(estado).inicio)}.</strong> ${nivelInterrupcion(duracionMs(interrupcionAbierta(estado))) === 'supera'
      ? 'Supera una hora: puede suspenderse por decisión expresa de la Presidencia (PDF 25), o reanúdala si se puede votar.'
      : 'Máximo una hora (PDF 24): reanúdala en cuanto se pueda votar.'}
      <div><button type="button" class="btn btn--small" data-action="ir-intr">Ir al cronómetro</button></div></div></div>`;
  }
  if (jornadaVerificada(estado)) {
    h += `<div class="banner" style="background:var(--ok-soft)"><div class="banner__body"><strong>Jornada concluida.</strong> Sobres 1+2 y 3 entregados y todos los pasos marcados.</div></div>`;
  } else if (concluida(estado)) {
    const n = pendientesJornada(estado).reduce((t, g) => t + g.pasos.length, 0);
    h += `<div class="banner banner--warn"><div class="banner__body"><strong>Entregas confirmadas.</strong> ${n ? `Quedan ${n} paso${n === 1 ? '' : 's'} sin marcar: abre las fases sin ✓ para revisarlos.` : 'Revisa los avisos en «Sobres y entrega».'}</div></div>`;
  }
  h += '<ol class="timeline">';
  FASES.forEach((f, i) => {
    const pr = progreso(estado, f.id);
    const actual = f.id === estado.fase;
    const completa = pr.hechos === pr.total;
    const bloq = !puedeEntrar(estado, f.id);
    const estadoTxt = actual ? 'Fase actual' : completa ? 'Completa' : bloq ? 'Tras el Congreso' : '';
    h += `<li><button type="button" class="tl${actual ? ' is-current' : ''}${completa ? ' is-done' : ''}" data-action="ver-fase" data-id="${f.id}"${actual ? ' aria-current="step"' : ''}>
      <span class="tl__n" aria-hidden="true">${completa ? '✓' : i + 1}</span>
      <span><span class="tl__t">${esc(f.titulo)}</span><span class="tl__s">${esc(f.franja)}${estadoTxt ? ` · ${estadoTxt}` : ''}</span></span>
      <span class="tl__p">${pr.hechos}/${pr.total}</span></button></li>`;
  });
  h += '</ol>';
  h += `<p class="section-h">Esta app</p>
    <div class="card">
      <p>El progreso se guarda solo en este dispositivo. No se recogen datos de electores.</p>
      <p class="small muted" style="margin-top:8px" id="save-status">${estadoGuardadoTexto()}</p>
      <p class="small muted" style="margin-top:8px" id="offline-status">Comprobando disponibilidad sin conexión…</p>
      <p class="small muted" style="margin-top:8px">Fuente: <em>Manual de instrucciones para las personas que integran las Mesas electorales · Elecciones a Cortes Generales 2026</em>. Contexto: provincia de ${esc(CONTEXTO.provincia)}.</p>
      <div class="refs"><button type="button" class="btn btn--small" data-action="reset" style="color:var(--danger)">Reiniciar la jornada…</button></div>
    </div>`;
  $('#fases').innerHTML = h;
  estadoOffline();
}

function estadoGuardadoTexto() {
  if (alm.reinicio) return 'Reinicio sin guardar todavía: mira el aviso de arriba.';
  if (alm.fallo) return 'Hay cambios sin guardar: mira el aviso de arriba.';
  return alm.ultimo ? `✓ Progreso guardado (último cambio a las ${horaDe(alm.ultimo.toISOString())}).` : '✓ Progreso guardado en este dispositivo.';
}

// ---------- vista «Incidencias» ----------
const RAPIDAS = ['interrupcion', 'no-figura-censo', 'midni', 'voto-nulo', 'senado-limite', 'suspension'];

function renderConsultas() {
  const q = norm(ui.q.trim());
  let h = '';
  if (!q) {
    h += `<p class="section-h" style="margin-top:4px">Accesos rápidos</p><div class="quick">${RAPIDAS.map((id) => `<button type="button" class="btn" data-action="inc" data-id="${id}">${esc(INC.get(id).titulo)}</button>`).join('')}</div>`;
    h += `<div class="filters" role="group" aria-label="Filtrar por tema">
      <button type="button" class="filter" data-action="cat" data-id="todas" aria-pressed="${ui.cat === 'todas'}">Todas</button>
      ${CATEGORIAS.map((c) => `<button type="button" class="filter" data-action="cat" data-id="${c.id}" aria-pressed="${ui.cat === c.id}">${esc(c.titulo)}</button>`).join('')}</div>`;
  }
  const lista = q ? buscarIncidencias(q) : INCIDENCIAS.filter((i) => ui.cat === 'todas' || i.cat === ui.cat);
  if (!lista.length) {
    h += `<p class="empty" role="status">Sin resultados para «${esc(ui.q)}». Prueba con otra palabra o mira la lista por temas.</p>`;
  } else if (q || ui.cat !== 'todas') {
    if (q) h += `<p class="small muted" role="status" style="margin-bottom:8px">${lista.length} resultado${lista.length === 1 ? '' : 's'}</p>`;
    h += incLista(lista);
  } else {
    for (const c of CATEGORIAS) {
      const de = lista.filter((i) => i.cat === c.id);
      if (!de.length) continue;
      h += `<h2 class="section-h">${esc(c.titulo)}</h2>${incLista(de)}`;
    }
  }
  $('#consultas').innerHTML = h;
}

function incLista(lista) {
  return `<ul class="inc-list">${lista.map((i) => `<li><button type="button" class="inc-btn" data-action="inc" data-id="${i.id}">
    <span class="inc-btn__t">${esc(i.titulo)}</span><span class="inc-btn__p">PDF ${rango(i.pdf)}</span></button></li>`).join('')}</ul>`;
}

// ---------- vista «Manual» ----------
function renderManual() {
  $('#manual').innerHTML = `<div class="card">
      <p>Las páginas del manual están guardadas en el dispositivo y se ven sin conexión. Toca una para abrirla.</p>
      <div class="refs"><button type="button" class="btn btn--small" data-action="pdf-completo" data-label="Abrir el PDF completo">Abrir el PDF completo</button></div>
      <p class="small pdf-estado" id="pdf-estado" role="status" style="margin-top:8px"></p>
      <p class="small muted" style="margin-top:8px">En el iPhone, el PDF completo se abre con «Compartir» (por ejemplo, en Libros o Archivos) desde la copia guardada.</p>
      <p class="small muted" style="margin-top:8px">«PDF 23» es la página 23 del archivo, contando la portada (la página impresa es una menos).</p>
    </div>
    <ul class="inc-list">${INDICE_MANUAL.map((m) => `<li><button type="button" class="inc-btn" data-action="pdf" data-p="${m.pagina}">
      <span class="inc-btn__t">${esc(m.titulo)}</span><span class="inc-btn__p">PDF ${m.pagina}</span></button></li>`).join('')}</ul>`;
}

// ---------- hoja de incidencia ----------
const sheet = $('#sheet');
const pilaInc = [];
function abrirInc(id, { apilar = false } = {}) {
  const i = INC.get(id);
  if (!i) return;
  if (!apilar) pilaInc.length = 0;
  pilaInc.push(id);
  const rel = (i.rel || []).filter((r) => INC.has(r));
  $('#sheet-body').innerHTML = `
    ${pilaInc.length > 1 ? '<button type="button" class="btn btn--ghost btn--small" data-action="inc-atras">‹ Atrás</button>' : ''}
    <p class="kicker">${esc(CAT.get(i.cat).titulo)}</p>
    <h2 id="sheet-title" tabindex="-1">${esc(i.titulo)}</h2>
    <p class="small muted">Quién actúa</p>${quienChips(i.quien)}
    <ol>${i.actuacion.map((a) => `<li>${esc(a)}</li>`).join('')}</ol>
    ${i.nota ? `<p class="note">${esc(i.nota)}</p>` : ''}
    <p class="section-h">Páginas del manual</p><div class="refs" style="margin-top:0">${pdfBtns(i.pdf)}</div>
    ${i.id === 'suspension' ? `<p class="section-h">Registro en la app</p><div class="refs" style="margin-top:0">${estado.suspension
    ? `<p class="small">Suspensión registrada a las ${horaDe(estado.suspension.en)}.</p><button type="button" class="btn btn--small" data-action="susp-anular">Anular el registro (marcado por error)…</button>`
    : '<button type="button" class="btn btn--small" data-action="susp-registrar">Registrar suspensión (decisión de la Presidencia)…</button>'}</div>` : ''}
    ${rel.length ? `<p class="section-h">Relacionado</p><div class="refs" style="margin-top:0">${rel.map((r) => `<button type="button" class="btn btn--small" data-action="inc-rel" data-id="${r}">${esc(INC.get(r).titulo)}</button>`).join('')}</div>` : ''}`;
  $('#sheet-body').scrollTop = 0;
  if (!sheet.open) abrirDialogo(sheet);
  $('#sheet-title').focus();
}

// ---------- visor de páginas ----------
const visor = $('#visor');
const visorImg = $('#visor-img');
const visorMsg = $('#visor-msg');
let paginaVisor = 1;
function abrirPagina(p) {
  paginaVisor = Math.min(PDF_PAGES, Math.max(1, p));
  visorMsg.hidden = true;
  visorImg.hidden = false;
  visorImg.src = `pdf/paginas/p-${String(paginaVisor).padStart(2, '0')}.jpg`;
  visorImg.alt = `Página ${paginaVisor} del PDF del manual${paginaVisor > 1 ? ` (página impresa ${paginaVisor - 1})` : ''}. Imagen del documento original.`;
  $('#visor-title').textContent = `PDF ${paginaVisor} de ${PDF_PAGES}`;
  $('#visor-prev').disabled = paginaVisor <= 1;
  $('#visor-next').disabled = paginaVisor >= PDF_PAGES;
  $('#visor-scroll').scrollTo(0, 0);
  if (!visor.open) abrirDialogo(visor);
  prepararPdf();
}
// Si la imagen no está guardada (sin red antes de terminar de guardar la app) se explica.
visorImg.addEventListener('error', () => {
  if (!visor.open || !visorImg.getAttribute('src')) return;
  visorImg.hidden = true;
  visorMsg.textContent = `No se ha podido cargar la página ${paginaVisor}: no está guardada en este dispositivo y no hay conexión. Ábrela con conexión o comprueba en «Jornada → Esta app» que la app esté lista sin conexión.`;
  visorMsg.hidden = false;
});
visorImg.addEventListener('load', () => { visorMsg.hidden = true; visorImg.hidden = false; });
// Al llegar a la primera o la última página, el foco no se pierde: pasa al botón contrario.
function pasarPagina(delta, boton) {
  abrirPagina(paginaVisor + delta);
  if (boton.disabled) (delta < 0 ? $('#visor-next') : $('#visor-prev')).focus();
}
$('#visor-prev').addEventListener('click', (e) => pasarPagina(-1, e.currentTarget));
$('#visor-next').addEventListener('click', (e) => pasarPagina(1, e.currentTarget));
function zoomVisor(on) {
  const b = $('#visor-zoom');
  b.setAttribute('aria-pressed', String(on));
  b.textContent = on ? 'Ajustar' : 'Ampliar';
  $('#visor-scroll').classList.toggle('is-zoom', on);
}
$('#visor-zoom').addEventListener('click', (e) => zoomVisor(e.currentTarget.getAttribute('aria-pressed') !== 'true'));
visor.addEventListener('close', () => zoomVisor(false)); // cada página se abre ajustada

// PDF completo: en la app instalada de iOS un enlace externo puede abrirse fuera
// de la caché. Se ofrece la copia guardada mediante la hoja de compartir. La copia se
// prepara una sola vez (promesa compartida) antes de que haga falta.
let pdfFile = null;
let pdfPromesa = null;
let pdfEsperando = false;
function prepararPdf() {
  if (pdfFile) return Promise.resolve(pdfFile);
  if (!pdfPromesa) {
    pdfPromesa = (async () => {
      try {
        const res = (await window.caches?.match(PDF_FILE, { ignoreSearch: true })) || (await fetch(PDF_FILE));
        if (res.ok) pdfFile = new File([await res.blob()], 'manual-mesa-29n-2026.pdf', { type: 'application/pdf' });
      } catch { /* sin copia disponible */ }
      if (!pdfFile) pdfPromesa = null; // se podrá reintentar más tarde (por ejemplo, con red)
      return pdfFile;
    })();
  }
  return pdfPromesa;
}
function estadoPdf(texto, { preparando = false } = {}) {
  document.querySelectorAll('[data-action="pdf-completo"]').forEach((b) => {
    b.textContent = preparando ? 'Preparando el PDF…' : b.dataset.label;
    if (preparando) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
  });
  const est = $('#pdf-estado');
  if (est) est.textContent = texto;
  if (visor.open) {
    if (texto) { visorMsg.textContent = texto; visorMsg.hidden = false; } else if (visorImg.complete && visorImg.naturalWidth) visorMsg.hidden = true;
  }
}
async function compartirPdf(f) {
  try {
    await navigator.share({ files: [f], title: 'Manual de la Mesa electoral' });
    return true;
  } catch (e) {
    if (e?.name === 'AbortError') return true; // cerró la hoja de compartir
    if (e?.name === 'NotAllowedError') { estadoPdf('PDF preparado. Vuelve a pulsar «PDF completo» para abrirlo.'); return true; }
    return false;
  }
}
async function abrirPdfCompleto() {
  if (pdfEsperando) return;
  estadoPdf('');
  let f = pdfFile;
  if (!f) {
    pdfEsperando = true;
    estadoPdf('', { preparando: true });
    f = await prepararPdf();
    pdfEsperando = false;
    estadoPdf('');
    if (f && navigator.canShare?.({ files: [f] })) {
      // La preparación ha tardado: la hoja de compartir necesita un toque nuevo.
      if (!(await compartirPdf(f))) estadoPdf('No se ha podido abrir la hoja de compartir. Las páginas del manual siguen disponibles en la lista.');
      return;
    }
  } else if (navigator.canShare?.({ files: [f] })) {
    if (!(await compartirPdf(f))) estadoPdf('No se ha podido abrir la hoja de compartir. Las páginas del manual siguen disponibles en la lista.');
    return;
  }
  if (f) { // sin hoja de compartir: la copia en memoria, sin depender de la red
    const url = URL.createObjectURL(f);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return;
  }
  if (navigator.onLine) { window.open(PDF_FILE, '_blank', 'noopener'); return; }
  estadoPdf('El PDF completo aún no está guardado en este dispositivo y no hay conexión. Las páginas del manual se pueden ver en la lista de abajo.');
}

// ---------- diálogos ----------
const focoPrevio = new WeakMap();
function abrirDialogo(d) {
  focoPrevio.set(d, document.activeElement);
  d.showModal();
}
for (const d of [sheet, visor, $('#confirm')]) {
  d.addEventListener('close', () => {
    const prev = focoPrevio.get(d);
    if (prev && document.contains(prev)) prev.focus({ preventScroll: true });
  });
  d.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) { d.close(); return; }
    if (e.target !== d || d === visor) return;
    // Solo un toque fuera del rectángulo del diálogo (en el fondo) lo cierra.
    const r = d.getBoundingClientRect();
    const fuera = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    if (fuera) d.close();
  });
}

// informativo: un solo botón (no hay nada que cancelar).
function confirmar(titulo, cuerpoHtml, ok = 'Aceptar', { peligro = false, informativo = false } = {}) {
  const d = $('#confirm');
  $('#confirm-title').textContent = titulo;
  $('#confirm-body').innerHTML = cuerpoHtml;
  $('#confirm-body').scrollTop = 0;
  $('#confirm-no').hidden = informativo;
  const b = $('#confirm-ok');
  b.textContent = ok;
  b.className = `btn ${peligro ? 'btn--danger' : 'btn--primary'}`;
  d.returnValue = '';
  abrirDialogo(d);
  return new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'si'), { once: true }));
}

// ---------- toast con deshacer ----------
let toastTimer;
let deshacer = null;
function aviso(texto, undo = null) {
  clearTimeout(toastTimer);
  deshacer = undo;
  $('#toast-text').textContent = texto;
  $('#toast-undo').hidden = !undo;
  $('#toast').hidden = false;
  toastTimer = setTimeout(ocultarAviso, 7000);
}
function ocultarAviso() {
  clearTimeout(toastTimer);
  $('#toast').hidden = true;
  deshacer = null;
}
// Para acciones que cambian la jornada: indica si el cambio no se ha podido guardar.
const sinGuardar = (texto) => `${texto}${alm.fallo ? ' (sin guardar)' : ''}`;
function avisoCambio(texto, undo = null) {
  aviso(sinGuardar(texto), undo && (() => {
    const foco = undo();
    if (alm.fallo) aviso(sinGuardar('Deshecho'));
    return foco;
  }));
}
$('#toast-undo').addEventListener('click', () => {
  const fn = deshacer;
  ocultarAviso();
  const foco = fn?.();
  // El foco vuelve al control afectado o, si no, al título de la vista actual.
  const destino = (foco && document.contains(foco) && foco) || (ui.tab === 'ahora' ? $('#fase-title') : $(`#t-${ui.tab}`));
  if (destino) {
    if (!destino.hasAttribute('tabindex') && !/^(BUTTON|A|INPUT)$/.test(destino.tagName)) destino.setAttribute('tabindex', '-1');
    destino.focus({ preventScroll: true });
  }
});

// ---------- acciones ----------
function render() {
  renderAhora();
  if (ui.tab === 'fases') renderFases();
  if (ui.tab === 'consultas') renderConsultas();
}

// Coloca la tarjeta de destino justo bajo la cabecera fija, midiendo su altura real en
// este momento (con texto grande, aviso de guardado o interrupción en curso).
function mostrar(el, foco = el) {
  if (!el) return;
  const destino = el.closest('.card, .phase-head, .banner') || el;
  const cabecera = $('.top').getBoundingClientRect().bottom;
  const y = destino.getBoundingClientRect().top + window.scrollY - cabecera - 8;
  window.scrollTo(0, Math.max(0, y));
  if (foco) {
    if (!foco.hasAttribute('tabindex') && !/^(BUTTON|A|INPUT)$/.test(foco.tagName)) foco.setAttribute('tabindex', '-1');
    foco.focus({ preventScroll: true });
  }
}

function enfocarHero() {
  mostrar($('#ahora [data-hero]') || $('#fase-title'));
}

function marcar(id, desdeHero) {
  const paso = faseDePaso(id).pasos.find((p) => p.id === id);
  const previo = estado.hechos[id] ?? null;
  const nuevo = alternar(estado, id);
  if (nuevo === estado) return;
  const finAntes = concluida(estado);
  // Desde la lista: el paso pulsado se queda en el mismo sitio de la pantalla.
  const anclaAntes = desdeHero ? null : $(`#ahora .check[data-id="${id}"]`)?.getBoundingClientRect().top;
  estado = nuevo;
  persistir();
  render();
  const ahoraHecho = estaHecho(estado, id);
  const f = faseDePaso(id);
  const completa = ahoraHecho && f.id === (ui.verFase ?? estado.fase) && pendientes(estado, f.id).length === 0 && siguienteFase(f.id) && !estado.suspension;
  avisoCambio(`${ahoraHecho ? 'Hecho' : 'Desmarcado'}: ${paso.titulo}${completa ? ' · fase completa' : ''}`, () => {
    const hechos = { ...estado.hechos };
    if (previo) hechos[id] = previo; else delete hechos[id];
    estado = { ...estado, hechos };
    persistir();
    render();
    return $(`#ahora .check[data-id="${id}"]`);
  });
  if (!finAntes && concluida(estado)) {
    mostrar($('#fin-t')); // segunda entrega, desde cualquier sitio: se ve el resultado
  } else if (desdeHero) {
    enfocarHero();
  } else {
    const c = $(`#ahora .check[data-id="${id}"]`);
    if (c && anclaAntes != null) window.scrollBy(0, c.getBoundingClientRect().top - anclaAntes);
    c?.focus({ preventScroll: true });
  }
}

function irAFaseActual(id, antes) {
  ui.verFase = null;
  persistir();
  render();
  avisoCambio(`Fase actual: ${fase(id).titulo}`, () => {
    estado = irAFase(estado, antes); persistir(); render(); window.scrollTo(0, 0);
    return $('#fase-title');
  });
  window.scrollTo(0, 0);
  $('#fase-title')?.focus({ preventScroll: true });
}

async function avanzar() {
  const f = fase(estado.fase);
  const sig = siguienteFase(f.id);
  if (!sig || !puedeEntrar(estado, sig.id)) return;
  if (!(await confirmarCambioFase(sig.id))) return;
  const antes = estado.fase;
  estado = irAFase(estado, sig.id);
  irAFaseActual(sig.id, antes);
}

// Aviso común a «Pasar a…» y a «Hacer esta la fase actual»: pasos pendientes de las
// fases que se dejan atrás, interrupción abierta y suspensión registrada.
async function confirmarCambioFase(destinoId) {
  const a = avisosCambioFase(estado, destinoId);
  if (!a.total && !a.interrupcion && !a.suspension) return true;
  let cuerpo = '';
  if (a.interrupcion) cuerpo += '<p><strong>La votación sigue interrumpida.</strong> Reanúdala antes de cerrar o contar o, si la Presidencia decide suspender, sigue ese procedimiento (PDF 24–25).</p>';
  if (a.suspension) cuerpo += '<p><strong>Hay una suspensión registrada.</strong> Con la votación suspendida no se sigue el cierre ni el escrutinio ordinarios (PDF 25).</p>';
  for (const g of a.grupos) {
    cuerpo += `<p style="margin-top:8px">En «${esc(g.fase.titulo)}» falta:</p><ul>${g.pasos.map((p) => `<li>${esc(p.titulo)}</li>`).join('')}</ul>`;
  }
  cuerpo += '<p style="margin-top:8px">Puedes volver a cualquier fase cuando quieras.</p>';
  const titulo = a.total ? `Quedan ${a.total} paso${a.total === 1 ? '' : 's'} sin marcar` : 'Antes de cambiar de fase';
  return confirmar(titulo, cuerpo, 'Pasar igualmente');
}

function irACronometro() {
  const f = fase(estado.fase);
  const conCard = (f.herramientas || []).some((t) => t === 'interrupcion' || t === 'prorroga');
  ui.verFase = conCard ? null : 'votacion';
  if (sheet.open) sheet.close();
  renderAhora();
  cambiarTab('ahora');
  mostrar($('#intr-t'));
}

function cambiarTab(tab) {
  if (tab !== ui.tab) ocultarAviso(); // el aviso era de la pestaña anterior: no tapa la nueva
  ui.scroll[ui.tab] = window.scrollY;
  ui.tab = tab;
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.dataset.view !== tab; });
  document.querySelectorAll('.tab').forEach((t) => {
    if (t.dataset.tab === tab) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  if (tab === 'fases') renderFases();
  if (tab === 'consultas') renderConsultas();
  if (tab === 'manual' && !$('#manual').innerHTML) renderManual();
  if (tab === 'manual') { estadoPdf(''); prepararPdf(); }
  window.scrollTo(0, ui.scroll[tab] || 0);
}

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-action],[data-tab]');
  if (!t) return;
  const { action, id } = t.dataset;
  if (!action && t.dataset.tab) return cambiarTab(t.dataset.tab);
  switch (action) {
    case 'toggle': return marcar(id, t.dataset.from === 'hero');
    case 'expand': {
      if (ui.abiertos.has(id)) ui.abiertos.delete(id); else ui.abiertos.add(id);
      const open = ui.abiertos.has(id);
      t.setAttribute('aria-expanded', String(open));
      $(`#det-${id}`).hidden = !open;
      return;
    }
    case 'pdf': return abrirPagina(Number(t.dataset.p));
    case 'pdf-completo': return abrirPdfCompleto();
    case 'inc': return abrirInc(id);
    case 'inc-rel': return abrirInc(id, { apilar: true });
    case 'inc-atras': { pilaInc.pop(); const prev = pilaInc.pop(); return abrirInc(prev, { apilar: true }); }
    case 'tab': return cambiarTab(t.dataset.tab);
    case 'cat': ui.cat = id; renderConsultas(); return $(`#consultas .filter[data-id="${id}"]`)?.focus();
    case 'ver-fase':
      ui.verFase = id === estado.fase ? null : id;
      renderAhora();
      cambiarTab('ahora');
      window.scrollTo(0, 0);
      return $('#fase-title')?.focus({ preventScroll: true });
    case 'volver-actual':
      ui.verFase = null; renderAhora(); window.scrollTo(0, 0); return $('#fase-title')?.focus({ preventScroll: true });
    case 'hacer-actual': {
      if (!(await confirmarCambioFase(id))) return;
      const antes = estado.fase;
      estado = irAFase(estado, id);
      return irAFaseActual(id, antes);
    }
    case 'avanzar': return avanzar();
    case 'intr-inicio': {
      const ok = await confirmar('¿Iniciar la interrupción?', '<p>Se guarda la hora de inicio. Llama a la Junta Electoral de Zona al teléfono que te facilitó la persona representante de la Administración (PDF 23–24).</p>', 'Iniciar');
      if (!ok) return;
      estado = iniciarInterrupcion(estado); persistir(); renderAhora(); tick();
      mostrar($('#intr-t'));
      return avisoCambio('Interrupción iniciada', () => {
        estado = borrarInterrupcion(estado, estado.interrupciones.length - 1); persistir(); renderAhora(); tick();
        return $('#ahora [data-action="intr-inicio"]');
      });
    }
    case 'intr-fin':
      estado = terminarInterrupcion(estado); persistir(); renderAhora();
      $('#intr-t')?.setAttribute('tabindex', '-1');
      $('#intr-t')?.focus({ preventScroll: true });
      return avisoCambio('Votación reanudada', () => {
        estado = reabrirUltima(estado); persistir(); renderAhora(); tick();
        return $('#ahora [data-action="intr-fin"]');
      });
    case 'ir-intr': return irACronometro();
    case 'ver-susp':
      if (sheet.open) sheet.close();
      ui.verFase = null; renderAhora(); cambiarTab('ahora');
      return mostrar($('#susp-t'));
    case 'ir-intr-card': return mostrar($('#intr-t'));
    case 'ir-entrega': return mostrar($(`#h-${id}`));
    case 'susp-registrar': {
      const ok = await confirmar('¿Registrar la suspensión?',
        `<p>Suspender la votación es una decisión expresa de la Presidencia, después de recabar el parecer de toda la Mesa y, si es posible, consultar a la Junta Electoral de Zona.</p>
        <p style="margin-top:8px">Puede deberse a una interrupción de más de una hora o a cualquier otra causa que haga imposible votar (PDF 25). La app no suspende nada por sí sola: solo deja constancia y muestra el procedimiento.</p>`,
        'Registrar suspensión', { peligro: true });
      if (!ok) return;
      estado = registrarSuspension(estado);
      persistir();
      if (sheet.open) sheet.close();
      ui.verFase = null;
      render();
      cambiarTab('ahora');
      mostrar($('#susp-t'));
      return avisoCambio('Suspensión registrada', () => { estado = anularSuspension(estado); persistir(); render(); return null; });
    }
    case 'susp-anular': {
      const ok = await confirmar('¿Anular el registro de suspensión?', '<p>Úsalo solo si se marcó por error. Vuelve a mostrarse el flujo ordinario de la jornada.</p>', 'Anular registro', { peligro: true });
      if (!ok) return;
      const previo = estado.suspension;
      estado = anularSuspension(estado);
      persistir();
      if (sheet.open) sheet.close();
      render();
      return avisoCambio('Registro de suspensión anulado', () => { estado = { ...estado, suspension: previo }; persistir(); render(); return $('#susp-t'); });
    }
    case 'intr-reabrir': {
      const copia = estado.interrupciones;
      estado = reabrirUltima(estado); persistir(); renderAhora(); tick();
      $('#intr-t')?.setAttribute('tabindex', '-1');
      $('#intr-t')?.focus({ preventScroll: true });
      return avisoCambio('Interrupción reabierta: sigue contando desde su inicio', () => {
        estado = { ...estado, interrupciones: copia }; persistir(); renderAhora(); tick();
        return $('#ahora [data-action="intr-reabrir"]');
      });
    }
    case 'intr-borrar': {
      const n = Number(t.dataset.n);
      const ok = await confirmar('¿Borrar esta interrupción?', '<p>Úsalo solo si se registró por error. Cambia la prórroga.</p>', 'Borrar', { peligro: true });
      if (!ok) return;
      const copia = estado.interrupciones;
      estado = borrarInterrupcion(estado, n); persistir(); renderAhora();
      $('#intr-t')?.setAttribute('tabindex', '-1');
      $('#intr-t')?.focus({ preventScroll: true });
      return avisoCambio('Interrupción borrada', () => { estado = { ...estado, interrupciones: copia }; persistir(); renderAhora(); tick(); return $('#intr-t'); });
    }
    case 'reset': {
      const ok1 = await confirmar('¿Reiniciar la jornada?', '<p>Se borran todas las marcas e interrupciones de este dispositivo.</p>', 'Continuar', { peligro: true });
      if (!ok1) return;
      const ok2 = await confirmar('¿Seguro?', '<p>Esta acción no se puede deshacer.</p>', 'Reiniciar', { peligro: true });
      if (!ok2) return;
      // Intención explícita: se sustituye lo guardado, nunca se une con ello.
      estado = estadoInicial(); ui.verFase = null; ui.abiertos.clear();
      const { guardado } = guardarReinicio();
      render(); cambiarTab('ahora'); window.scrollTo(0, 0);
      $('#fase-title')?.focus({ preventScroll: true });
      return aviso(guardado ? 'Jornada reiniciada' : 'Jornada reiniciada solo en pantalla (sin guardar)');
    }
    default: return undefined;
  }
});

$('#q').addEventListener('input', (e) => { ui.q = e.target.value; renderConsultas(); });

// ---------- reloj (solo informativo: nunca cambia la fase) ----------
function tick() {
  const ahora = new Date();
  $('#clock').textContent = ahora.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  const abierta = interrupcionAbierta(estado);
  // Indicador fijo en la cabecera, visible desde cualquier pestaña.
  const strip = $('#intr-strip');
  if (estado.suspension) {
    strip.textContent = `Votación suspendida (${horaDe(estado.suspension.en)}) · ver procedimiento`;
    strip.dataset.action = 'ver-susp';
    strip.hidden = false;
  } else if (abierta) {
    const da = duracionMs(abierta, ahora);
    strip.textContent = `Votación interrumpida · lleva ${duracionTexto(da)}${nivelInterrupcion(da) === 'supera' ? ' (más de 1 h)' : ''} · ver`;
    strip.dataset.action = 'ir-intr';
    strip.hidden = false;
  } else {
    strip.hidden = true;
  }
  if (!abierta) return;
  const d = duracionMs(abierta, ahora);
  document.querySelectorAll('[data-lleva]').forEach((el) => { el.textContent = duracionTexto(d); });
  const nb = $('[data-nivel-banner]');
  if (nb && nivelInterrupcion(d) !== nivelBanner) nb.innerHTML = textoNivelBanner(nivelInterrupcion(d));
  if ($('#timer')) {
    $('#timer').textContent = duracionTexto(d);
    const pr = prorrogaMs(estado, ahora);
    $('#prorroga').textContent = prorrogaLinea(pr);
    $('#cierre-hora').textContent = cierreLinea(ahora, pr, abierta);
    const nivel = nivelInterrupcion(d);
    if (nivel !== ultimoNivel) { $('#intr-warn').innerHTML = avisoNivel(nivel); ultimoNivel = nivel; }
  }
}
setInterval(tick, 1000);
// Al volver a la app: si guardar estaba fallando, se reintenta uniendo lo que hay en
// memoria con lo guardado; si no, se relee por si otra pestaña lo cambió.
// Solo se vuelve a pintar si algo ha cambiado: así no se pierden el foco ni la posición.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (alm.fallo || alm.reinicio) {
    recuperarAlmacen(); // pinta lo necesario
  } else if (alm.ls) {
    const previo = estado;
    const r = leer(alm.ls);
    if (r.ok && r.existe) { estado = r.estado; alm.base = r.estado; } else if (r.ok) persistir(); // la copia guardada ha desaparecido: se reescribe la de memoria
    else { alm.fallo = 'escritura'; alm.sinGuardar = true; avisoAlmacen(); }
    if (!mismoEstado(previo, estado)) render();
  }
  tick();
});

// ---------- conexión y modo sin red ----------
function red() { $('#net').hidden = navigator.onLine; }
addEventListener('online', red);
addEventListener('offline', red);

let swError = null;
async function estadoOffline() {
  const el = $('#offline-status');
  if (!el) return;
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    el.textContent = 'Sin conexión no disponible: abre la app por HTTPS para guardarla en el dispositivo.';
    return;
  }
  if (!navigator.serviceWorker.controller) {
    if (swError) { el.textContent = `No se ha podido preparar el uso sin conexión (${swError}). Vuelve a abrir la app con conexión.`; return; }
    const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
    const sw = reg?.installing || reg?.waiting;
    if (sw) {
      // La descarga se guarda de una vez al terminar; hasta entonces no hay recuento.
      el.textContent = 'Guardando los archivos para uso sin conexión… Mantén la app abierta y con conexión.';
      if (!sw.__seguido) {
        sw.__seguido = true;
        sw.addEventListener('statechange', () => {
          if (sw.state === 'redundant') { swError = 'la descarga no se completó'; estadoOffline(); }
          else estadoOffline();
        });
      }
      return;
    }
    el.textContent = reg?.active
      ? 'Archivos guardados. Vuelve a abrir la app para que funcione sin conexión.'
      : 'Aún no está lista para usarse sin conexión: abre la app con conexión y espera a que termine de guardarse.';
    return;
  }
  const ch = new MessageChannel();
  ch.port1.onmessage = (ev) => {
    const { guardados, total, version } = ev.data || {};
    el.textContent = guardados >= total
      ? `✓ Lista para usarse sin conexión (${guardados} archivos, versión ${version}).`
      : `Guardando para uso sin conexión: ${guardados} de ${total} archivos…`;
  };
  navigator.serviceWorker.controller.postMessage({ tipo: 'estado' }, [ch.port2]);
}

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js')
    .then(() => estadoOffline())
    .catch(() => { swError = 'no se pudo registrar el guardado de archivos'; estadoOffline(); });
  navigator.serviceWorker.addEventListener('controllerchange', estadoOffline);
  // Con la app ya guardada, el PDF completo se prepara en segundo plano una sola vez.
  navigator.serviceWorker.ready.then(() => setTimeout(prepararPdf, 1500)).catch(() => {});
  navigator.storage?.persist?.().catch(() => {});
}

// Evita perder progreso si otra pestaña cambia el estado.
addEventListener('storage', (e) => {
  if (e.key !== STORAGE_KEY || alm.fallo || alm.reinicio || !alm.ls) return;
  const r = leer(alm.ls);
  if (r.ok && r.existe && !mismoEstado(r.estado, estado)) { estado = r.estado; alm.base = r.estado; render(); }
});

// Ajusta los elementos fijos al tamaño real de cabecera y pestañas (texto grande de iOS).
if ('ResizeObserver' in window) {
  const raiz = document.documentElement.style;
  let ajustando = false;
  const ro = new ResizeObserver(() => {
    raiz.setProperty('--top-real', `${$('.top').offsetHeight}px`);
    raiz.setProperty('--tabs-real', `${$('.tabs').offsetHeight}px`);
    // Si cambia el tamaño del texto con el aviso a la vista, se vuelve a decidir si se pliega.
    if (!ajustando && !$('#save-warn').hidden && avisoAbierto == null) {
      ajustando = true; // fuera del aviso del observador, para no encadenar cambios de tamaño
      requestAnimationFrame(() => { ajustarAviso(); requestAnimationFrame(() => { ajustando = false; }); });
    }
  });
  ro.observe($('.top'));
  ro.observe($('.tabs'));
}

red();
avisoAlmacen();
render();
tick();
