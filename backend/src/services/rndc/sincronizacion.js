// Cumplidos hechos por fuera de la plataforma (p. ej. en el portal del RNDC): se consultan los procesos 5 (cumplido de
// remesa) y 6 (cumplido de manifiesto) y se anotan en el viaje. Solo consulta: nunca registra ni anula nada en el RNDC.
//
// Tres entradas, con las mismas reglas:
//  - verificarCumplido:  botón «Verificar en RNDC» de un manifiesto (dos o tres consultas por número).
//  - sincronizar:        tarea programada, por rango de fechas desde la última vez.
//  - carga inicial:      recorre los meses de los manifiestos abiertos y muestra un informe; solo guarda al confirmarlo.
//
// Reglas:
//  - Un cumplido solo se anota si el RNDC devuelve su radicado para ese mismo número.
//  - El viaje pasa a «cumplido» únicamente con el cumplido del MANIFIESTO; con solo el de la remesa queda como parcial.
//  - No se borra ni se reemplaza un cumplido ya aceptado, ni se toca un viaje que se esté enviando en ese momento.
//  - Lo que el RNDC no devuelve sigue abierto: solo se anota la fecha de la consulta.
//  - Una diferencia que podría ser una anulación en el portal es una alerta para revisar, no un cambio automático.
import { Empresa, Viaje } from '../../models/index.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { env } from '../../config/env.js';
import { auditar } from '../auditoria.js';
import { publicar } from '../eventos.js';
import { RECHAZO_CLAVE } from '../gestion/rndcFactura.js';
import * as claveRndc from './claveGuardada.js';
import { conPrioridadBaja } from './limitador.js';
import { consultar, errorDeClave, sinDatosRndc, sinEnvioEnCurso, RESPUESTA_DUDOSA } from './operaciones.js';

const DIA = 86400000;
const COLOMBIA = 5 * 3600000;                      // UTC-5 todo el año
export const FRANJAS = [2, 6, 10, 14, 18, 22];     // cada 4 horas (hora de Colombia); la de las 2 a. m. repasa la semana
const DIAS_REPASO = 7;
const DIAS_TRAMO = 7;                              // cada consulta pide una semana: respuestas cortas del Ministerio
export const ajustes = { reintentos: [5000, 20000] };   // esperas cuando no hay conexión (trabajos de fondo)

const txt = (v) => String(v ?? '').trim();
const igual = (a, b) => txt(a).toUpperCase() === txt(b).toUpperCase();
const dormir = (ms) => new Promise(r => setTimeout(r, ms));
const diaColombia = (f) => new Date(new Date(f).getTime() - COLOMBIA).toISOString().slice(0, 10);
const sumarDias = (iso, n) => new Date(Date.parse(iso) + n * DIA).toISOString().slice(0, 10);

/** Fecha y hora del RNDC (dd/mm/aaaa o aaaa/mm/dd, con o sin hora, a. m./p. m. o 24 h) → momento exacto. */
export function momentoRndc(v) {
  const m = /^(\d{1,4})[/-](\d{1,2})[/-](\d{1,4})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap])?)?/i.exec(txt(v));
  if (!m) return null;
  const [a, d] = m[1].length === 4 ? [m[1], m[3]] : [m[3], m[1]];
  let h = Number(m[4] || 0);
  if (/p/i.test(m[7] || '') && h < 12) h += 12;
  if (/a/i.test(m[7] || '') && h === 12) h = 0;
  const f = new Date(Date.UTC(Number(a), Number(m[2]) - 1, Number(d), h, Number(m[5] || 0), Number(m[6] || 0)) + COLOMBIA);
  return Number.isNaN(f.getTime()) ? null : f;
}

// ── Consultas ───────────────────────────────────────────────────────────────
class RechazoClave extends Error {}
class SinRespuesta extends Error {}

// Documentos de una consulta; «no encontrado» es una lista vacía, y cualquier otra falla se lanza (no significa «sin cumplir»)
async function pedir(empresaId, clave, usuarioId, opciones) {
  const q = await consultar(empresaId, clave, usuarioId, opciones);
  if (q.ok) return q.documentos || [];
  if (q.conectado && errorDeClave(q.mensaje)) {
    const e = new RechazoClave(`El RNDC no aceptó el usuario o la contraseña: ${q.mensaje}`);
    e.estricto = RECHAZO_CLAVE.test(q.mensaje);
    throw e;
  }
  if (q.conectado && sinDatosRndc(q.mensaje)) return [];
  throw new SinRespuesta(q.mensaje || 'El RNDC no respondió la consulta');
}
async function pedirConReintentos(...args) {
  for (let i = 0; ; i += 1) {
    try { return await pedir(...args); } catch (e) {
      if (!(e instanceof SinRespuesta) || i >= ajustes.reintentos.length) throw e;
      await dormir(ajustes.reintentos[i]);
    }
  }
}

// El cumplido de ese número: con radicado y distinto del que ya se anuló desde la plataforma. Si hay varios, el último.
function elegir(docs, campo, numero, actual) {
  const anulado = actual?.estado === 'anulado' ? txt(actual.radicado) : '';
  return (docs || []).filter(d => igual(d[campo], numero) && txt(d.ingresoid) && txt(d.ingresoid) !== anulado)
    .sort((a, b) => Number(b.ingresoid) - Number(a.ingresoid))[0] || null;
}
const cumplidoDe = (v, docsRemesa, docsManifiesto) => ({
  remesa: v.remesa?.numero ? elegir(docsRemesa, 'consecutivoremesa', v.remesa.numero, v.cumplidoRemesa) : null,
  manifiesto: elegir(docsManifiesto, 'nummanifiestocarga', v.manifiesto.numero, v.cumplidoManifiesto),
});

// ── Guardar lo encontrado ───────────────────────────────────────────────────
const ABIERTO = { estado: 'manifestado', 'manifiesto.estado': 'aceptado', 'cumplidoManifiesto.estado': { $ne: 'aceptado' } };
const CAMPOS = 'numero fecha placa estado remesa manifiesto cumplidoRemesa cumplidoManifiesto consultaCumplido';

function documento(numero, d, previo, tipo) {
  // Si un envío nuestro se cortó antes de recibir la respuesta, el cumplido que aparece es el de la plataforma
  const origen = previo?.estado === 'rechazado' && RESPUESTA_DUDOSA.test(previo.mensaje || '') ? 'plataforma' : 'portal';
  return { numero, radicado: txt(d.ingresoid), fecha: momentoRndc(d.fechaing), estado: 'aceptado', qr: '', qrObs: '', origen,
    mensaje: `${origen === 'portal' ? 'Cumplido en el portal del RNDC' : 'El envío quedó radicado aunque no llegó la respuesta'}${txt(tipo) === 'S' ? ' (viaje suspendido)' : ''}, confirmado por consulta` };
}

// Anota en el viaje lo que devolvió el RNDC. Devuelve 'cumplido' | 'parcial' | 'pendiente' | 'ocupado'.
async function guardar(empresaId, v, hallado, { via, usuario = null, req = null }) {
  const set = {};
  const nuevos = {};
  if (hallado.remesa && v.cumplidoRemesa?.estado !== 'aceptado') {
    nuevos.cumplidoRemesa = set.cumplidoRemesa = documento(v.remesa.numero, hallado.remesa, v.cumplidoRemesa, hallado.remesa.tipocumplidoremesa);
  }
  if (hallado.manifiesto) {
    nuevos.cumplidoManifiesto = set.cumplidoManifiesto = documento(v.manifiesto.numero, hallado.manifiesto, v.cumplidoManifiesto, hallado.manifiesto.tipocumplidomanifiesto);
    set.estado = 'cumplido';
  }
  const resultado = hallado.manifiesto ? 'cumplido' : (hallado.remesa || v.cumplidoRemesa?.estado === 'aceptado') ? 'parcial' : 'pendiente';
  set.consultaCumplido = { fecha: new Date(), resultado, alerta: hallado.alerta || '' };
  // Las condiciones se comprueban en la misma operación: si alguien cumplió o anuló mientras tanto, no se toca
  const r = await Viaje.updateOne({ empresa: empresaId, _id: v._id, ...ABIERTO, 'manifiesto.numero': v.manifiesto.numero, 'remesa.numero': v.remesa?.numero,
    ...(nuevos.cumplidoRemesa ? { 'cumplidoRemesa.estado': { $ne: 'aceptado' } } : {}), ...sinEnvioEnCurso() },
  { $set: set }, { timestamps: Object.keys(nuevos).length > 0 });
  if (!r.matchedCount) return 'ocupado';
  if (Object.keys(nuevos).length) {
    await auditar(req, 'rndc_cumplido_detectado', { empresa: empresaId, usuario: req ? undefined : usuario, entidad: 'Viaje', entidadId: v._id,
      detalle: { via, viaje: v.numero, manifiesto: v.manifiesto.numero, resultado,
        ...Object.fromEntries(Object.entries(nuevos).map(([k, d]) => [k, { numero: d.numero, radicado: d.radicado, fecha: d.fecha, origen: d.origen }])) } });
  }
  return resultado;
}

// ── Botón «Verificar en RNDC» ───────────────────────────────────────────────
export async function verificarCumplido(empresaId, viajeId, clave, usuarioId, req = null) {
  const v = await Viaje.findOne({ empresa: empresaId, _id: viajeId }).select(CAMPOS).lean();
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  if (v.manifiesto?.estado !== 'aceptado' || !['manifestado', 'cumplido'].includes(v.estado)) throw new ErrorHttp(409, 'El viaje no tiene un manifiesto aceptado para verificar');
  const q = (que, filtros) => pedir(empresaId, clave, usuarioId, { que, filtros, viaje: v._id });
  let hallado;
  try {
    // Una tras otra: si la contraseña está mala, no se intenta dos veces
    const m = await q('cumplidoManifiesto', { NUMMANIFIESTOCARGA: v.manifiesto.numero });
    const r = v.remesa?.numero ? await q('cumplidoRemesa', { CONSECUTIVOREMESA: v.remesa.numero }) : [];
    hallado = cumplidoDe(v, r, m);
    // Sin cumplido: ¿el RNDC sigue teniendo el manifiesto?
    if (!hallado.manifiesto && v.estado === 'manifestado') {
      const docs = await q('manifiesto', { NUMMANIFIESTOCARGA: v.manifiesto.numero });
      if (!docs.some(d => igual(d.nummanifiestocarga, v.manifiesto.numero))) {
        hallado.alerta = `El RNDC no devuelve el manifiesto ${v.manifiesto.numero}: revise en el portal si fue anulado`;
      }
    }
  } catch (e) {
    if (e instanceof RechazoClave) throw new ErrorHttp(400, e.message);
    if (e instanceof SinRespuesta) throw new ErrorHttp(502, `No se pudo verificar: ${e.message}`);
    throw e;
  }
  let resultado;
  if (v.estado === 'cumplido') {
    // Ya cumplido aquí: no se cambia nada; si el RNDC no lo tiene, se avisa
    const alerta = hallado.manifiesto ? '' : `El RNDC no devuelve el cumplido del manifiesto ${v.manifiesto.numero}: revise en el portal si fue anulado`;
    resultado = hallado.manifiesto ? 'cumplido' : 'pendiente';
    await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: { consultaCumplido: { fecha: new Date(), resultado, alerta } } }, { timestamps: false });
  } else {
    resultado = await guardar(empresaId, v, hallado, { via: 'boton', usuario: usuarioId, req });
    if (resultado === 'ocupado') throw new ErrorHttp(409, 'El viaje cambió o se está enviando al RNDC en este momento: actualice y vuelva a verificar');
  }
  const f = await Viaje.findOne({ empresa: empresaId, _id: v._id }).select(CAMPOS).lean();
  return { resultado, cambio: f.estado !== v.estado || f.cumplidoRemesa?.estado !== v.cumplidoRemesa?.estado, viaje: v._id, numero: v.numero, estado: f.estado,
    cumplidoRemesa: f.cumplidoRemesa, cumplidoManifiesto: f.cumplidoManifiesto, consultaCumplido: f.consultaCumplido };
}

// ── Consulta por rango ──────────────────────────────────────────────────────
// El RNDC no incluye el día final del rango (comprobado el 26/12/2026): cada tramo empieza donde termina el anterior
function tramosDe(desde, hasta) {
  const t = [];
  for (let d = desde; d < hasta; d = sumarDias(d, DIAS_TRAMO)) { const h = sumarDias(d, DIAS_TRAMO); t.push([d, h < hasta ? h : hasta]); }
  return t.length ? t : [[desde, hasta]];
}
const agrupar = (mapa, docs, campo) => { for (const d of docs) { const k = txt(d[campo]).toUpperCase(); if (k) mapa.set(k, [...(mapa.get(k) || []), d]); } };

// Cumplidos radicados entre dos días (aaaa-mm-dd). Corre con prioridad baja: cede el turno a quien esté expidiendo.
async function cumplidosEntre(empresaId, clave, usuarioId, desde, hasta, { alAvanzar, cancelado } = {}) {
  const remesas = new Map(); const manifiestos = new Map();
  const tramos = tramosDe(desde, hasta);
  await conPrioridadBaja(async () => {
    for (const [i, [d, h]] of tramos.entries()) {
      if (cancelado?.()) return;
      agrupar(manifiestos, await pedirConReintentos(empresaId, clave, usuarioId, { que: 'cumplidoManifiesto', desde: d, hasta: h }), 'nummanifiestocarga');
      agrupar(remesas, await pedirConReintentos(empresaId, clave, usuarioId, { que: 'cumplidoRemesa', desde: d, hasta: h }), 'consecutivoremesa');
      alAvanzar?.(i + 1, tramos.length, h);
    }
  });
  return { remesas, manifiestos };
}

// Cruza los manifiestos abiertos con lo que devolvió el RNDC. Un número repetido en dos viajes no se decide solo.
async function cruzar(empresaId, { remesas, manifiestos }) {
  const abiertos = await Viaje.find({ empresa: empresaId, ...ABIERTO }).select(CAMPOS).sort({ fecha: 1, numero: 1 }).lean();
  const veces = new Map();
  for (const v of abiertos) { const k = txt(v.manifiesto.numero).toUpperCase(); veces.set(k, (veces.get(k) || 0) + 1); }
  return abiertos.map((v) => {
    const km = txt(v.manifiesto.numero).toUpperCase();
    if (veces.get(km) > 1) return { v, clase: 'repetido', hallado: {} };
    const hallado = cumplidoDe(v, remesas.get(txt(v.remesa?.numero).toUpperCase()), manifiestos.get(km));
    const parcialNuevo = hallado.remesa && v.cumplidoRemesa?.estado !== 'aceptado';
    return { v, hallado, clase: hallado.manifiesto ? 'cumplido' : parcialNuevo ? 'parcial' : 'pendiente' };
  });
}

// Los que siguen abiertos: se anota la fecha de la consulta, solo si lo consultado cubre toda la vida del manifiesto
async function anotarPendientes(empresaId, desde, ids) {
  const inicio = new Date(Date.parse(desde) + COLOMBIA);
  const f = { empresa: empresaId, _id: { $in: ids }, ...ABIERTO, $or: [{ 'manifiesto.fecha': { $gte: inicio } }, { 'consultaCumplido.fecha': { $gte: inicio } }] };
  const set = (resultado) => ({ $set: { 'consultaCumplido.fecha': new Date(), 'consultaCumplido.resultado': resultado } });
  await Viaje.updateMany({ ...f, 'cumplidoRemesa.estado': { $ne: 'aceptado' } }, set('pendiente'), { timestamps: false });
  await Viaje.updateMany({ ...f, 'cumplidoRemesa.estado': 'aceptado' }, set('parcial'), { timestamps: false });
}

// ── Tarea programada ────────────────────────────────────────────────────────
const ocupadas = new Set();                        // empresas con una sincronización o carga en curso

export function proximaFranja(ahora = new Date()) {
  const c = new Date(ahora.getTime() - COLOMBIA);
  const h = FRANJAS.find(x => x > c.getUTCHours());
  return new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth(), c.getUTCDate() + (h === undefined ? 1 : 0), h ?? FRANJAS[0]) + COLOMBIA);
}
const guardarEstado = (empresaId, d) => Empresa.updateOne({ _id: empresaId },
  { $set: Object.fromEntries(Object.entries(d).map(([k, v]) => [`rndc.sincronizacion.${k}`, v])) });

export async function sincronizar(empresaId, { ahora = new Date() } = {}) {
  const k = String(empresaId);
  if (ocupadas.has(k)) throw new ErrorHttp(409, 'Ya hay una consulta de cumplidos en curso');
  ocupadas.add(k);
  try {
    const e = await Empresa.findById(empresaId).select('rndc').lean();
    const clave = await claveRndc.usar(empresaId, e?.rndc?.usuario);
    const hoy = diaColombia(ahora);
    const repaso = new Date(ahora.getTime() - COLOMBIA).getUTCHours() < FRANJAS[1];   // la de la noche repasa la semana
    // Desde la última vez con un día de más; la primera vez, el repaso de la semana
    let desde = sumarDias(e.rndc?.sincronizacion?.alDia ? diaColombia(e.rndc.sincronizacion.alDia) : hoy, e.rndc?.sincronizacion?.alDia ? -1 : -DIAS_REPASO);
    if (repaso && desde > sumarDias(hoy, -DIAS_REPASO)) desde = sumarDias(hoy, -DIAS_REPASO);
    const datos = await cumplidosEntre(empresaId, clave, null, desde, sumarDias(hoy, 1));
    const cruce = await cruzar(empresaId, datos);
    const r = { cumplidos: 0, parciales: 0, pendientes: 0 };
    const abiertos = [];
    for (const { v, hallado, clase } of cruce) {
      let res = clase;
      if (clase === 'cumplido' || clase === 'parcial') res = await guardar(empresaId, v, hallado, { via: 'automatica' });
      else if (clase === 'pendiente') abiertos.push(v._id);
      if (res === 'cumplido') r.cumplidos += 1; else if (clase === 'parcial' && res === 'parcial') r.parciales += 1; else r.pendientes += 1;
    }
    await anotarPendientes(empresaId, desde, abiertos);
    await guardarEstado(empresaId, { alDia: ahora, ultima: new Date(), error: '', ultimoResultado: r });
    if (r.cumplidos || r.parciales) publicar(empresaId, { recurso: 'viajes', ruta: '/rndc/sincronizacion', metodo: 'POST', origen: '' });
    return { desde, hasta: hoy, ...r };
  } catch (e) {
    // Contraseña rechazada: se deja de usar para no bloquear el usuario del RNDC (queda el aviso en Configuración)
    if (e instanceof RechazoClave && e.estricto) {
      const x = await claveRndc.invalidar(empresaId);
      if (x?.modifiedCount) await auditar(null, 'clave_rndc_rechazada', { empresa: empresaId, usuario: null, detalle: { via: 'sincronizacion' } });
    }
    await guardarEstado(empresaId, { error: txt(e.message).slice(0, 300), ultima: new Date() });
    if (e instanceof RechazoClave) throw new ErrorHttp(400, e.message);
    if (e instanceof SinRespuesta) throw new ErrorHttp(502, e.message);
    throw e;
  } finally { ocupadas.delete(k); }
}

const ambienteDisponible = (a) => (a === 'PRODUCCION' ? env.rndc.permitirProduccion : a === 'PRUEBAS' ? env.rndc.permitirPruebas : env.nodeEnv !== 'production');

// Una pasada: las empresas que lo activaron y a las que ya les toca. Una por una.
export async function pasada(ahora = new Date()) {
  const hechas = [];
  const lista = await Empresa.find({ 'rndc.sincronizacion.activa': true, activa: { $ne: false },
    $or: [{ 'rndc.sincronizacion.proximo': null }, { 'rndc.sincronizacion.proximo': { $lte: ahora } }] }).select('rndc.ambiente rndc.sincronizacion').lean();
  for (const e of lista) {
    if (!ambienteDisponible(e.rndc?.ambiente) || ocupadas.has(String(e._id))) continue;
    const siguiente = proximaFranja(ahora);
    const s = await claveRndc.estado(e._id);
    if (!s.guardada) {
      await guardarEstado(e._id, { proximo: siguiente, error: s.invalida ? 'El RNDC rechazó la contraseña guardada: guarde la nueva para reanudar' : 'Guarde la contraseña del RNDC para que la verificación automática funcione' });
      continue;
    }
    await guardarEstado(e._id, { proximo: siguiente });
    try { hechas.push({ empresa: String(e._id), ...(await sincronizar(e._id, { ahora })) }); } catch (err) {
      // Sin respuesta del Ministerio: se reintenta en media hora, no hasta la franja siguiente
      const pronto = new Date(ahora.getTime() + 30 * 60000);
      if (err.status === 502 && pronto < siguiente) await guardarEstado(e._id, { proximo: pronto });
      console.warn(`Cumplidos del RNDC (${e._id}): ${err.message}`);
    }
  }
  return hechas;
}

let temporizador = null; let corriendo = false;
export function iniciarSincronizacion(intervaloMs = 5 * 60 * 1000) {
  if (temporizador) return;
  temporizador = setInterval(async () => {
    if (corriendo) return;
    corriendo = true;
    try { await pasada(); } catch (e) { console.error('Cumplidos del RNDC:', e.message); } finally { corriendo = false; }
  }, intervaloMs);
  temporizador.unref?.();
}

// ── Carga inicial con informe previo ────────────────────────────────────────
const cargas = new Map();                          // empresa → carga (en memoria: si el servidor se reinicia, se repite la consulta)
const VIGENCIA_INFORME = 2 * 3600000;              // pasado ese tiempo se consulta de nuevo antes de guardar

const vistaCarga = (c) => {
  if (!c) return null;
  const { cruce, cancelar, ...publica } = c;       // el cruce trae los documentos completos: se queda en el servidor
  return publica;
};
export const estadoCarga = (empresaId) => vistaCarga(cargas.get(String(empresaId)));

const fila = ({ v, hallado, clase }, hoy) => ({
  viaje: v._id, numero: v.numero, fecha: v.fecha, placa: v.placa, manifiesto: v.manifiesto.numero, remesa: v.remesa?.numero || '', clase,
  radicadoManifiesto: txt(hallado.manifiesto?.ingresoid), radicadoRemesa: txt(hallado.remesa?.ingresoid),
  cumplidoEn: momentoRndc(hallado.manifiesto?.fechaing || hallado.remesa?.fechaing),
  dias: Math.max(0, Math.floor((hoy - new Date(v.manifiesto.fecha || v.fecha)) / DIA)),
});

// Paso 1: consulta y arma el informe. No guarda nada en los viajes.
export async function iniciarCarga(empresaId, clave, usuario) {
  const k = String(empresaId);
  if (ocupadas.has(k)) throw new ErrorHttp(409, 'Ya hay una consulta de cumplidos en curso');
  ocupadas.add(k);
  let c;
  try {
    const abiertos = await Viaje.find({ empresa: empresaId, ...ABIERTO }).select('fecha manifiesto.fecha').lean();
    if (!abiertos.length) throw new ErrorHttp(409, 'No hay manifiestos abiertos para verificar');
    const primero = Math.min(...abiertos.map(v => new Date(v.manifiesto?.fecha || v.fecha).getTime()));
    c = { estado: 'consultando', inicio: new Date(), fin: null, usuario: usuario.nombre || '', desde: sumarDias(diaColombia(primero), -1), hasta: diaColombia(new Date()),
      abiertos: abiertos.length, hechos: 0, total: 0, mensaje: '', resumen: null, filas: [], cancelar: false, cruce: null };
    cargas.set(k, c);
  } catch (e) { ocupadas.delete(k); throw e; }
  const trabajo = (async () => {
    try {
      const datos = await cumplidosEntre(empresaId, clave, usuario._id, c.desde, sumarDias(c.hasta, 1), {
        alAvanzar: (n, total, dia) => { c.hechos = n; c.total = total; c.mensaje = `Consultado hasta el ${dia}`; }, cancelado: () => c.cancelar });
      if (c.cancelar) { c.estado = 'detenida'; c.mensaje = 'Consulta detenida: no se guardó nada'; return; }
      c.cruce = await cruzar(empresaId, datos);
      const n = (x) => c.cruce.filter(y => y.clase === x).length;
      const pendientes = c.cruce.filter(y => y.clase === 'pendiente').map(y => fila(y, Date.now()));
      c.resumen = { cumplidos: n('cumplido'), parciales: n('parcial'), pendientes: n('pendiente'), repetidos: n('repetido'), pendientesMas30: pendientes.filter(x => x.dias > 30).length,
        enRndc: { manifiestos: datos.manifiestos.size, remesas: datos.remesas.size } };
      c.filas = c.cruce.map(y => fila(y, Date.now()));
      c.estado = 'informe'; c.mensaje = 'Informe listo: todavía no se ha guardado nada';
    } catch (e) {
      c.estado = 'error'; c.mensaje = e instanceof RechazoClave || e instanceof SinRespuesta || e.status ? e.message : 'No se pudo completar la consulta';
      if (e instanceof RechazoClave && e.estricto) await claveRndc.invalidar(empresaId).catch(() => {});
      if (!(e instanceof RechazoClave || e instanceof SinRespuesta || e.status)) console.error('Carga de cumplidos del RNDC:', e);
    } finally { c.fin = new Date(); ocupadas.delete(k); }
  })();
  return { vista: vistaCarga(c), trabajo };
}

export function detenerCarga(empresaId) {
  const c = cargas.get(String(empresaId));
  if (c?.estado === 'consultando') c.cancelar = true;
  return vistaCarga(c);
}

// Paso 2: guarda exactamente lo que mostró el informe (cada viaje se vuelve a comprobar al guardarlo).
export async function aplicarCarga(empresaId, usuario) {
  const k = String(empresaId); const c = cargas.get(k);
  if (c?.estado !== 'informe') throw new ErrorHttp(409, 'Primero consulte y revise el informe');
  if (Date.now() - c.fin.getTime() > VIGENCIA_INFORME) throw new ErrorHttp(409, 'El informe ya tiene más de 2 horas: consulte de nuevo');
  if (ocupadas.has(k)) throw new ErrorHttp(409, 'Ya hay una consulta de cumplidos en curso');
  ocupadas.add(k);
  const consultado = c.fin;
  c.estado = 'guardando'; c.hechos = 0;
  const porGuardar = c.cruce.filter(y => ['cumplido', 'parcial'].includes(y.clase));
  c.total = porGuardar.length;
  const trabajo = (async () => {
    const r = { cumplidos: 0, parciales: 0, omitidos: 0 };
    try {
      for (const y of porGuardar) {
        const res = await guardar(empresaId, y.v, y.hallado, { via: 'carga_inicial', usuario: usuario._id });
        if (res === 'cumplido') r.cumplidos += 1; else if (res === 'parcial') r.parciales += 1; else r.omitidos += 1;
        c.hechos += 1;
      }
      await anotarPendientes(empresaId, c.desde, c.cruce.filter(y => y.clase === 'pendiente').map(y => y.v._id));
      await guardarEstado(empresaId, { alDia: consultado, ultima: new Date(), error: '',
        cargaInicial: { fecha: new Date(), usuario: usuario.nombre || '', cumplidos: r.cumplidos, parciales: r.parciales } });
      await auditar(null, 'rndc_carga_cumplidos', { empresa: empresaId, usuario: usuario._id, entidad: 'Empresa', entidadId: empresaId, detalle: { desde: c.desde, hasta: c.hasta, abiertos: c.abiertos, ...r } });
      c.guardado = r; c.estado = 'guardada'; c.cruce = null;
      c.mensaje = `Guardado: ${r.cumplidos} cumplido(s) y ${r.parciales} parcial(es)${r.omitidos ? `; ${r.omitidos} cambiaron mientras tanto y no se tocaron` : ''}`;
    } catch (e) {
      console.error('Carga de cumplidos del RNDC:', e);
      c.estado = 'error'; c.mensaje = `Se detuvo al guardar (${c.hechos} de ${c.total}). Lo guardado está bien; consulte de nuevo para seguir.`;
    } finally {
      ocupadas.delete(k);
      publicar(empresaId, { recurso: 'viajes', ruta: '/rndc/sincronizacion', metodo: 'POST', origen: '' });
    }
  })();
  return { vista: vistaCarga(c), trabajo };
}

export async function estadoSincronizacion(empresaId) {
  const e = await Empresa.findById(empresaId).select('rndc.sincronizacion rndc.ambiente').lean();
  const s = e?.rndc?.sincronizacion || {};
  const [abiertos, clave] = await Promise.all([Viaje.countDocuments({ empresa: empresaId, ...ABIERTO }), claveRndc.estado(empresaId)]);
  return { activa: !!s.activa, alDia: s.alDia || null, ultima: s.ultima || null, proximo: s.activa ? (s.proximo || new Date()) : null, error: s.error || '',
    ultimoResultado: s.ultimoResultado || null, cargaInicial: s.cargaInicial?.fecha ? s.cargaInicial : null, abiertos, claveGuardada: clave.guardada, ambiente: e?.rndc?.ambiente || 'SIMULADO',
    enCurso: ocupadas.has(String(empresaId)), carga: vistaCarga(cargas.get(String(empresaId))) };
}
export async function activar(empresaId, activa) {
  await guardarEstado(empresaId, { activa, proximo: activa ? new Date() : null, error: '' });
}
