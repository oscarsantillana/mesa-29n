// Lógica pura del progreso de la jornada (sin DOM), para poder probarla.
import {
  FASES, INCIDENCIAS, CATEGORIAS, ACTORES, BUSQUEDA_SINONIMOS, BUSQUEDA_ALIAS,
} from './data.js';

export const STORAGE_KEY = 'mesa29n.v1';
export const CIERRE_BASE_S = 20 * 3600; // 20:00:00 según el manual (PDF 9, 11)
export const LIMITE_INTERRUPCION_MS = 60 * 60 * 1000; // máximo una hora (PDF 24)
export const AVISO_PREVIO_MS = 50 * 60 * 1000; // a partir de 50 min se avisa de que se acerca el máximo

export function estadoInicial() {
  return { v: 1, fase: FASES[0].id, hechos: {}, interrupciones: [], suspension: null };
}

const PASO_IDS = new Set(FASES.flatMap((f) => f.pasos.map((p) => p.id)));
const FASE_IDS = new Set(FASES.map((f) => f.id));

function esFecha(s) {
  return typeof s === 'string' && !Number.isNaN(Date.parse(s));
}

// Acepta cualquier cosa leída del almacenamiento y devuelve un estado válido.
export function normalizar(raw) {
  const base = estadoInicial();
  if (!raw || typeof raw !== 'object') return base;
  if (FASE_IDS.has(raw.fase)) base.fase = raw.fase;
  if (raw.hechos && typeof raw.hechos === 'object') {
    for (const [id, t] of Object.entries(raw.hechos)) {
      if (PASO_IDS.has(id) && esFecha(t)) base.hechos[id] = t;
    }
  }
  if (Array.isArray(raw.interrupciones)) {
    base.interrupciones = raw.interrupciones
      .filter((i) => i && esFecha(i.inicio) && (i.fin == null || esFecha(i.fin)))
      .map((i) => ({ inicio: i.inicio, fin: i.fin ?? null }));
  }
  if (raw.suspension && esFecha(raw.suspension.en)) base.suspension = { en: raw.suspension.en };
  return base;
}

// Lee el estado guardado. ok=false si el almacenamiento no se puede leer (bloqueado):
// en ese caso no hay que sustituir el estado en memoria por uno vacío.
export function leer(storage) {
  let txt;
  try {
    txt = storage.getItem(STORAGE_KEY);
  } catch {
    return { ok: false, estado: null, existe: false };
  }
  let raw = null;
  try { raw = txt ? JSON.parse(txt) : null; } catch { raw = null; }
  return { ok: true, estado: normalizar(raw), existe: txt != null };
}

export function cargar(storage) {
  const r = leer(storage);
  return r.ok ? r.estado : estadoInicial();
}

// Devuelve true solo si la escritura se ha comprobado leyéndola de nuevo.
export function guardar(storage, estado) {
  try {
    const txt = JSON.stringify(estado);
    storage.setItem(STORAGE_KEY, txt);
    return storage.getItem(STORAGE_KEY) === txt;
  } catch {
    return false;
  }
}

export function fase(id) {
  return FASES.find((f) => f.id === id);
}

export function indiceFase(id) {
  return FASES.findIndex((f) => f.id === id);
}

export function faseDePaso(pasoId) {
  return FASES.find((f) => f.pasos.some((p) => p.id === pasoId));
}

export function estaHecho(estado, pasoId) {
  return Boolean(estado.hechos[pasoId]);
}

// Marca o desmarca un paso. Devuelve un estado nuevo.
export function alternar(estado, pasoId, ahora = new Date()) {
  if (!PASO_IDS.has(pasoId)) return estado;
  if (!puedeEntrar(estado, faseDePaso(pasoId).id)) return estado;
  const hechos = { ...estado.hechos };
  if (hechos[pasoId]) delete hechos[pasoId];
  else hechos[pasoId] = ahora.toISOString();
  return { ...estado, hechos };
}

export function pendientes(estado, faseId) {
  return fase(faseId).pasos.filter((p) => !estaHecho(estado, p.id));
}

export function faseCompleta(estado, faseId) {
  return pendientes(estado, faseId).length === 0;
}

export function progreso(estado, faseId) {
  const f = fase(faseId);
  const hechos = f.pasos.filter((p) => estaHecho(estado, p.id)).length;
  return { hechos, total: f.pasos.length };
}

// El Senado no se escruta hasta completar el Congreso (PDF 12).
export function puedeEntrar(estado, faseId) {
  const f = fase(faseId);
  if (!f) return false;
  if (f.requiere && !faseCompleta(estado, f.requiere)) return false;
  return true;
}

// Tarea que toca: el primer paso sin marcar de la fase actual. Nunca depende del reloj.
export function tareaActual(estado) {
  return pendientes(estado, estado.fase)[0] ?? null;
}

export function siguienteFase(faseId) {
  const i = indiceFase(faseId);
  return i >= 0 && i < FASES.length - 1 ? FASES[i + 1] : null;
}

export function irAFase(estado, faseId) {
  if (!FASE_IDS.has(faseId) || !puedeEntrar(estado, faseId)) return estado;
  return { ...estado, fase: faseId };
}

// Entregas confirmadas: sobres 1+2 (juzgado) y 3 (Correos). Con ellas terminan las
// funciones de la Mesa (PDF 16–17), aunque la lista de la app no esté completa.
export function concluida(estado) {
  return estaHecho(estado, 'd-entrega12') && estaHecho(estado, 'd-entrega3');
}

// Pasos sin marcar en todas las fases, salvo las propias entregas, agrupados por fase.
export function pendientesJornada(estado) {
  return FASES.map((f) => ({ fase: f, pasos: f.pasos.filter((p) => !p.entrega && !estaHecho(estado, p.id)) }))
    .filter((g) => g.pasos.length);
}

// Control completo: entregas confirmadas, ningún otro paso pendiente, sin interrupción
// abierta y sin suspensión registrada.
export function jornadaVerificada(estado) {
  return concluida(estado) && pendientesJornada(estado).length === 0
    && !interrupcionAbierta(estado) && !estado.suspension;
}

// Avisos antes de convertir otra fase en la actual. Solo al ir hacia delante:
// pasos pendientes desde la fase actual hasta la anterior al destino.
export function avisosCambioFase(estado, destinoId) {
  const desde = indiceFase(estado.fase);
  const hasta = indiceFase(destinoId);
  const grupos = hasta > desde
    ? FASES.slice(desde, hasta).map((f) => ({ fase: f, pasos: pendientes(estado, f.id) })).filter((g) => g.pasos.length)
    : [];
  const adelante = hasta > desde;
  return {
    grupos,
    total: grupos.reduce((n, g) => n + g.pasos.length, 0),
    interrupcion: adelante && Boolean(interrupcionAbierta(estado)),
    suspension: adelante && Boolean(estado.suspension),
  };
}

// ---- Interrupciones (PDF 11, 24, 25) ----

export function interrupcionAbierta(estado) {
  return estado.interrupciones.find((i) => !i.fin) ?? null;
}

export function iniciarInterrupcion(estado, ahora = new Date()) {
  if (interrupcionAbierta(estado)) return estado;
  return {
    ...estado,
    interrupciones: [...estado.interrupciones, { inicio: ahora.toISOString(), fin: null }],
  };
}

export function terminarInterrupcion(estado, ahora = new Date()) {
  const abierta = interrupcionAbierta(estado);
  if (!abierta) return estado;
  const fin = Math.max(ahora.getTime(), Date.parse(abierta.inicio));
  return {
    ...estado,
    interrupciones: estado.interrupciones.map((i) =>
      i === abierta ? { ...i, fin: new Date(fin).toISOString() } : i,
    ),
  };
}

// Reabre la última interrupción cerrada (deshacer un «Reanudar» pulsado por error).
export function reabrirUltima(estado) {
  if (interrupcionAbierta(estado) || estado.interrupciones.length === 0) return estado;
  const ult = estado.interrupciones.length - 1;
  return {
    ...estado,
    interrupciones: estado.interrupciones.map((i, n) => (n === ult ? { ...i, fin: null } : i)),
  };
}

// Suspensión de la votación (PDF 25): solo por decisión expresa de la Presidencia.
export function registrarSuspension(estado, ahora = new Date()) {
  if (estado.suspension) return estado;
  return { ...estado, suspension: { en: ahora.toISOString() } };
}

export function anularSuspension(estado) {
  if (!estado.suspension) return estado;
  return { ...estado, suspension: null };
}

export function borrarInterrupcion(estado, indice) {
  return { ...estado, interrupciones: estado.interrupciones.filter((_, n) => n !== indice) };
}

export function duracionMs(intr, ahora = new Date()) {
  const fin = intr.fin ? Date.parse(intr.fin) : ahora.getTime();
  return Math.max(0, fin - Date.parse(intr.inicio));
}

export function prorrogaMs(estado, ahora = new Date()) {
  // Dos registros recuperados pueden describir el mismo tiempo sin votación.
  const tramos = estado.interrupciones.map(i => ({
    inicio: Date.parse(i.inicio),
    fin: i.fin ? Date.parse(i.fin) : ahora.getTime(),
  })).sort((a, b) => a.inicio - b.inicio);
  let total = 0;
  let contadoHasta = -Infinity;
  for (const { inicio, fin } of tramos) {
    total += Math.max(0, fin - Math.max(inicio, contadoHasta));
    contadoHasta = Math.max(contadoHasta, fin);
  }
  return total;
}

// Hora de cierre prorrogada, en segundos desde medianoche. Se suman las duraciones
// exactas (ms) y solo se trunca a segundos al final, una vez.
export function cierreSegundos(estado, ahora = new Date()) {
  return CIERRE_BASE_S + Math.floor(prorrogaMs(estado, ahora) / 1000);
}

// «20:04» si no hay segundos; «20:04:01» si los hay.
export function horaTexto(segundos) {
  const t = ((Math.floor(segundos) % 86400) + 86400) % 86400;
  const pad = (n) => String(n).padStart(2, '0');
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return `${pad(h)}:${pad(m)}${s ? `:${pad(s)}` : ''}`;
}

export function cierreTexto(estado, ahora = new Date()) {
  return horaTexto(cierreSegundos(estado, ahora));
}

// Duración legible con precisión de segundos: «4 min 1 s», «1 h», «1 h 0 min 5 s».
export function duracionLarga(ms) {
  const t = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const partes = [];
  if (h) partes.push(`${h} h`);
  if (m || (h && s)) partes.push(`${m} min`);
  if (s || !t) partes.push(`${s} s`);
  return partes.join(' ');
}

// Nivel de aviso de una interrupción (PDF 24–25):
//  null · 'cerca' (≥ 50 min) · 'limite' (llega a una hora, el máximo) · 'supera' (más de una hora).
export function nivelInterrupcion(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  const lim = LIMITE_INTERRUPCION_MS / 1000;
  if (s > lim) return 'supera';
  if (s === lim) return 'limite';
  if (s >= AVISO_PREVIO_MS / 1000) return 'cerca';
  return null;
}

export function hhmm(minutos) {
  const m = ((Math.round(minutos) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
export function duracionTexto(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${pad(m)}:${pad(ss)}`;
}

// ---- Reconciliación con la copia guardada ----

export const mismoEstado = (a, b) => JSON.stringify(normalizar(a)) === JSON.stringify(normalizar(b));

// Une a tres bandas: «base» es lo que había guardado cuando la memoria empezó a
// divergir (estadoInicial() si no se pudo leer), «mem» lo que hay en memoria y «disco»
// la copia guardada leída ahora. Los cambios de esta sesión se aplican encima de la
// copia guardada, que nunca se pierde. Los casos ambiguos se resuelven con una regla
// fija y se devuelven en «avisos» para explicárselos a la Presidencia.
export function fusionar(base, mem, disco) {
  base = normalizar(base); mem = normalizar(mem); disco = normalizar(disco);
  const avisos = [];

  // Pasos: lo que la sesión cambió (marcar o desmarcar) se aplica; lo demás, del disco.
  const hechos = { ...disco.hechos };
  for (const id of new Set([...Object.keys(base.hechos), ...Object.keys(mem.hechos)])) {
    if (mem.hechos[id] === base.hechos[id]) continue;
    if (mem.hechos[id]) hechos[id] = disco.hechos[id] && !base.hechos[id] ? disco.hechos[id] : mem.hechos[id];
    else if (disco.hechos[id] === base.hechos[id]) delete hechos[id];
  }

  // Interrupciones, identificadas por su hora de inicio.
  const porInicio = (l) => new Map(l.map((i) => [i.inicio, i]));
  const b = porInicio(base.interrupciones);
  const m = porInicio(mem.interrupciones);
  const d = porInicio(disco.interrupciones);
  for (const [ini, i] of b) {
    if (!m.has(ini) && d.has(ini) && d.get(ini).fin === i.fin) d.delete(ini); // borrada en la sesión
  }
  for (const [ini, i] of m) {
    const bi = b.get(ini);
    if (!bi) { if (!d.has(ini)) d.set(ini, i); else if (!d.get(ini).fin && i.fin) d.set(ini, i); continue; }
    if (i.fin !== bi.fin && d.has(ini) && d.get(ini).fin === bi.fin) d.set(ini, i);
  }
  let interrupciones = [...d.values()].sort((x, y) => Date.parse(x.inicio) - Date.parse(y.inicio));
  const abiertas = interrupciones.filter((i) => !i.fin);
  if (abiertas.length > 1) {
    // Solo puede haber una abierta: se mantiene la que empezó antes (la votación ya
    // estaba interrumpida desde entonces) y se descartan las abiertas posteriores.
    interrupciones = interrupciones.filter((i) => i.fin || i === abiertas[0]);
    avisos.push('interrupcion');
  }
  // Conserva los registros solapados para su revisión. El tiempo común cuenta una vez.
  const solapes = [];
  for (let n = 1; n < interrupciones.length; n++) {
    const a = interrupciones[n - 1];
    const b2 = interrupciones[n];
    if (!a.fin || Date.parse(a.fin) > Date.parse(b2.inicio)) solapes.push([a, b2]);
  }
  if (solapes.length) avisos.push('solape');

  // Suspensión.
  let suspension = disco.suspension;
  const sm = mem.suspension?.en ?? null;
  const sb = base.suspension?.en ?? null;
  const sd = disco.suspension?.en ?? null;
  if (sm !== sb) {
    if (sd === sb || sd === sm) suspension = mem.suspension;
    else if (sm && sd) { suspension = sm < sd ? mem.suspension : disco.suspension; avisos.push('suspension'); }
    else { suspension = disco.suspension; avisos.push('suspension'); } // una parte la anuló y la otra la cambió: se conserva la guardada
  }

  let estado = { ...disco, hechos, interrupciones, suspension };

  // Fase: si ambas cambiaron a fases distintas, se queda la más avanzada que se pueda abrir.
  let faseId = disco.fase;
  if (mem.fase !== base.fase && mem.fase !== disco.fase) {
    if (disco.fase === base.fase) faseId = mem.fase;
    else {
      const cand = [mem.fase, disco.fase].sort((x, y) => indiceFase(y) - indiceFase(x));
      faseId = cand.find((id) => puedeEntrar(estado, id)) ?? disco.fase;
      avisos.push('fase');
    }
  }
  if (!puedeEntrar(estado, faseId)) faseId = puedeEntrar(estado, disco.fase) ? disco.fase : FASES[0].id;
  estado = normalizar({ ...estado, fase: faseId });
  return { estado, avisos, solapes };
}

// ---- Búsqueda de incidencias ----

export const normTexto = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Variantes cotidianas: plural y género (ciego → ciega, sordo → sorda, papeletas → papeleta).
function raiz(t) {
  let r = t;
  if (r.length > 4 && r.endsWith('s')) r = r.slice(0, -1);
  if (r.length > 4 && /[aeo]$/.test(r)) r = r.slice(0, -1);
  return r;
}
const CAT_TITULO = new Map(CATEGORIAS.map((c) => [c.id, c.titulo]));
const textoBusqueda = new Map(INCIDENCIAS.map((i) => [i.id, normTexto([
  i.titulo, ...i.actuacion, i.nota || '', CAT_TITULO.get(i.cat) || '', i.quien.map((k) => ACTORES[k]).join(' '),
  ...(BUSQUEDA_ALIAS[i.id] || []),
].join(' '))]));

// Palabras gramaticales que en frases cotidianas («se han acabado las papeletas»,
// «interventor de otra provincia») no aportan contenido y estorban la coincidencia.
// No se ignoran palabras con carga discriminante («no», «sin», «otra», «dos», «c», «x»).
const PALABRAS_VACIAS = new Set([
  'a', 'al', 'con', 'de', 'del', 'el', 'en', 'ha', 'han', 'he', 'hemos',
  'la', 'las', 'le', 'les', 'lo', 'los', 'me', 'o', 'para', 'por', 'que', 'se', 'un', 'una', 'unos', 'unas', 'y',
]);

// Devuelve las incidencias en las que aparece cada palabra buscada (o una de sus variantes).
export function buscarIncidencias(q, lista = INCIDENCIAS) {
  const todas = normTexto(q).split(/[^a-z0-9ñ]+/).filter(Boolean);
  if (!todas.length) return lista;
  const utiles = todas.filter((t) => !PALABRAS_VACIAS.has(t));
  const palabras = utiles.length ? utiles : todas;
  const formas = palabras.map((t) => [...new Set([t, raiz(t), ...(BUSQUEDA_SINONIMOS[t] || []), ...(BUSQUEDA_SINONIMOS[raiz(t)] || [])])]);
  const esta = (txt) => (alt) => alt.some((f) => txt.includes(f));
  // Primero las fichas cuyo título o términos cotidianos coinciden; después, el resto.
  return lista
    .filter((i) => formas.every(esta(textoBusqueda.get(i.id) ?? normTexto([i.titulo, ...i.actuacion].join(' ')))))
    .map((i, n) => {
      const titulo = normTexto(i.titulo);
      const alias = normTexto((BUSQUEDA_ALIAS[i.id] || []).join(' '));
      return { i, n, p: formas.filter(esta(titulo)).length * 2 + formas.filter(esta(alias)).length };
    })
    .sort((a, b) => b.p - a.p || a.n - b.n)
    .map((x) => x.i);
}
