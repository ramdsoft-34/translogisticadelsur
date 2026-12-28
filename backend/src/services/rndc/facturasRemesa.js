// Remesas cumplidas que siguen sin factura electrónica en el RNDC (control preventivo del error MAN025).
//
// Regla (Resolución 20263040016075 de 2026): el RNDC no deja expedir remesas si las cumplidas con más de 5 días hábiles desde la
// entrega y sin el flete de la factura superan el 20 % de las cumplidas en los últimos 30 días calendario.
//
// De dónde sale: la consulta del cumplido de remesa (proceso 5) devuelve FACTURAELECTRONICA. El proceso 86 no se consulta: exige
// un usuario especial de facturación (RNDC53). Solo consulta: nunca registra nada en el RNDC.
//
// Es un ESTIMADO: el RNDC no entrega su porcentaje y la norma no dice si cuenta las antiguas. Se cuentan todas (lo más prudente).
import { Cliente, Empresa, FacturaRemesaRndc, Tercero, Viaje } from '../../models/index.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { auditar } from '../auditoria.js';
import { nombreCompleto } from '../../utils/nombres.js';
import { corteHabiles, diasHabilesDesde, hoyColombia, inicioDelDia, semaforo, DIAS_VENTANA, PLAZO_HABILES } from '../alertasRndc.js';
import * as claveRndc from './claveGuardada.js';
import { conPrioridadBaja } from './limitador.js';
import { ambienteDisponible, momentoRndc, pedir, pedirConReintentos, RechazoClave, SinRespuesta } from './sincronizacion.js';

const DIA = 86400000;
const COLOMBIA = 5 * 3600000;
const HORA_DIARIA = 5;                             // 5 a. m. de Colombia
const DIAS_HISTORIA = 365;
const DIAS_TRAMO = 30;
const MAX_GENERADORES = 80;                        // remesas sin viaje en la plataforma: clientes que se preguntan al RNDC por pasada
const ESPERA_MIN_MS = 60000;                       // «Actualizar» repetido no vuelve a consultar antes de un minuto
export const PLAZO = PLAZO_HABILES;
export const NOMBRE_ESTADO = { vencida: 'Vencida', porVencer: 'Vence pronto', enPlazo: 'En plazo' };

const txt = (v) => String(v ?? '').trim();
const iso = (f) => new Date(new Date(f).getTime() - COLOMBIA).toISOString().slice(0, 10);
const sumar = (dia, n) => new Date(Date.parse(dia) + n * DIA).toISOString().slice(0, 10);

/** Un número de factura trae al menos un dígito; el RNDC pone «.» o «NO» cuando no la tiene. */
export const numeroFactura = (v) => (/\d/.test(txt(v)) ? txt(v).toUpperCase() : '');

export function proximaDiaria(ahora = new Date()) {
  const hoy = inicioDelDia(hoyColombia(ahora)).getTime() + HORA_DIARIA * 3600000;
  return new Date(hoy > ahora.getTime() ? hoy : hoy + DIA);
}

const guardarEstado = (empresa, datos) => Empresa.updateOne({ _id: empresa },
  { $set: Object.fromEntries(Object.entries(datos).map(([k, v]) => [`rndc.facturas.${k}`, v])) }, { timestamps: false });

// Nombre del cliente: el del viaje; si la remesa no está en la plataforma, el generador que figura en el RNDC
async function ponerClientes(empresa, clave) {
  const sin = await FacturaRemesaRndc.find({ empresa, vigente: true, sinFactura: true, clienteNombre: { $in: ['', null] } }).select('remesa clienteNit generadorConsultado').lean();
  if (!sin.length) return;
  const viajes = await Viaje.find({ empresa, 'remesa.numero': { $in: sin.map(x => x.remesa) } }).select('cliente remesa.numero').sort({ numero: 1 }).lean();
  const clientes = await Cliente.find({ empresa }).select('nombre nit dv').lean();
  const porId = new Map(clientes.map(c => [String(c._id), c]));
  const porNit = new Map(clientes.flatMap(c => (c.nit ? [[`${c.nit}${c.dv || ''}`, c.nombre], [String(c.nit), c.nombre]] : [])));
  const deViaje = new Map(viajes.map(v => [v.remesa.numero, porId.get(String(v.cliente))]));
  const propia = await Empresa.findById(empresa).select('nombre nit dv').lean();
  if (propia?.nit) porNit.set(`${propia.nit}${propia.dv || ''}`, `${propia.nombre} (propia empresa)`);
  const nits = await nitsPropios(empresa);
  let consultas = 0;
  for (const x of sin) {
    const set = {};
    let nombre = deViaje.get(x.remesa)?.nombre || '';
    let nit = x.clienteNit;
    // La empresa registrada como su propio cliente: se marca con su NIT para no contarla
    if (nits.includes(txt(deViaje.get(x.remesa)?.nit).replace(/\D/g, ''))) set.clienteNit = nits.at(-1);
    if (!nombre && !nit && !x.generadorConsultado && consultas < MAX_GENERADORES) {
      consultas += 1;
      try {
        const [d] = await pedir(empresa, clave, null, { que: 'generadorRemesa', filtros: { CONSECUTIVOREMESA: x.remesa } });
        nit = txt(d?.numidpropietario); set.generadorConsultado = new Date();
        if (nit) set.clienteNit = nit;
      } catch (e) { if (e instanceof RechazoClave) throw e; consultas = MAX_GENERADORES; }   // sin respuesta: se intenta en la próxima
    }
    if (!nombre && nit) {
      nombre = porNit.get(nit) || '';
      if (!nombre) { const t = await Tercero.findOne({ empresa, numId: { $in: [nit, nit.slice(0, -1)] } }).lean(); if (t) nombre = nombreCompleto(t); }
      if (!nombre && consultas < MAX_GENERADORES) {            // no está en la plataforma: el nombre registrado en el RNDC
        consultas += 1;
        try { nombre = txt((await pedir(empresa, clave, null, { que: 'tercero', filtros: { CODTIPOIDTERCERO: 'N', NUMIDTERCERO: nit } }))[0]?.nomidtercero); }
        catch (e) { if (e instanceof RechazoClave) throw e; consultas = MAX_GENERADORES; }
      }
      if (nombre) porNit.set(nit, nombre);
    }
    if (nombre) set.clienteNombre = nombre;
    if (Object.keys(set).length) await FacturaRemesaRndc.updateOne({ empresa, _id: x._id }, { $set: set });
  }
}

const ocupadas = new Set();
export async function actualizar(empresa, { ahora = new Date() } = {}) {
  const k = String(empresa);
  if (ocupadas.has(k)) throw new ErrorHttp(409, 'Ya se están consultando las facturas');
  ocupadas.add(k);
  try {
    const e = await Empresa.findById(empresa).select('rndc').lean();
    const clave = await claveRndc.usar(empresa, e?.rndc?.usuario);
    const inicio = new Date();
    const fin = sumar(iso(ahora), 1);              // el RNDC no incluye el día final
    // Un año, o desde la pendiente más antigua que ya se conozca: así ninguna queda sin volver a revisar
    const vieja = await FacturaRemesaRndc.findOne({ empresa, vigente: true, sinFactura: true, cumplidoEn: { $ne: null } }).sort({ cumplidoEn: 1 }).select('cumplidoEn').lean();
    let desde = sumar(iso(ahora), -DIAS_HISTORIA);
    if (vieja && iso(vieja.cumplidoEn) < desde) desde = iso(vieja.cumplidoEn);
    const docs = new Map();                        // si una remesa tiene varios cumplidos, vale el último radicado
    await conPrioridadBaja(async () => {
      for (let d = desde; d < fin; d = sumar(d, DIAS_TRAMO)) {
        const h = sumar(d, DIAS_TRAMO);
        for (const x of await pedirConReintentos(empresa, clave, null, { que: 'facturaRemesa', desde: d, hasta: h < fin ? h : fin })) {
          const n = txt(x.consecutivoremesa); const p = docs.get(n);
          if (n && (!p || Number(x.ingresoid) > Number(p.ingresoid))) docs.set(n, x);
        }
      }
    });
    const cambios = [...docs].map(([remesa, x]) => {
      const factura = numeroFactura(x.facturaelectronica); const cumplidoEn = momentoRndc(x.fechaing);
      return { updateOne: { filter: { empresa: e._id, remesa }, upsert: true, update: { $set: { radicado: txt(x.ingresoid), estado: txt(x.estado), cumplidoEn,
        entrega: momentoRndc(x.fechasalidadescargue) || momentoRndc(x.fechaentradadescargue) || cumplidoEn,
        sinFactura: !factura, ...(factura ? { factura } : {}), vigente: txt(x.estado).toUpperCase() !== 'AN', consultadoEn: inicio } } } };
    });
    if (cambios.length) {
      await FacturaRemesaRndc.bulkWrite(cambios, { ordered: false });
      // Lo que ya no devuelve el RNDC (cumplido anulado) deja de contar, pero no se borra
      await FacturaRemesaRndc.updateMany({ empresa, vigente: true, cumplidoEn: { $gte: new Date(Date.parse(desde) + COLOMBIA) }, consultadoEn: { $lt: inicio } }, { $set: { vigente: false } });
    }
    await conPrioridadBaja(() => ponerClientes(empresa, clave));
    await guardarEstado(empresa, { ultima: new Date(), error: '' });
    return { leidas: docs.size };
  } catch (e) {
    if (e instanceof RechazoClave && e.estricto) {
      const x = await claveRndc.invalidar(empresa);
      if (x?.modifiedCount) await auditar(null, 'clave_rndc_rechazada', { empresa, usuario: null, detalle: { via: 'facturas_remesa' } });
    }
    const conocido = e instanceof RechazoClave || e instanceof SinRespuesta || e.status;
    await guardarEstado(empresa, { error: conocido ? txt(e.message).slice(0, 300) : 'No se pudo completar la consulta' });
    throw e;
  } finally { ocupadas.delete(k); }
}

// Botón «Actualizar»: responde de una vez y consulta en segundo plano
export async function pedirActualizacion(empresa) {
  if (ocupadas.has(String(empresa))) return { actualizando: true };
  const e = await Empresa.findById(empresa).select('rndc').lean();
  if (!(await claveRndc.estado(empresa)).guardada) throw new ErrorHttp(400, 'Guarde la contraseña del RNDC en Configuración para consultar las facturas');
  if (!ambienteDisponible(e.rndc?.ambiente)) throw new ErrorHttp(400, 'El ambiente del RNDC no está disponible en este servidor');
  const u = e.rndc?.facturas;
  if (u?.ultima && !u.error && Date.now() - new Date(u.ultima).getTime() < ESPERA_MIN_MS) return { actualizando: false };
  actualizar(empresa).catch(err => console.warn(`Facturas de remesas del RNDC (${empresa}): ${err.message}`));
  return { actualizando: true };
}

const PENDIENTE = { vigente: true, sinFactura: true };
// Remesas en las que el generador es la propia empresa: movimientos internos que no se facturan. No cuentan en el porcentaje ni
// salen en la lista; se muestran aparte. El RNDC guarda el NIT con el dígito de verificación.
async function nitsPropios(empresa) {
  const e = await Empresa.findById(empresa).select('nit dv').lean(); const nit = txt(e?.nit).replace(/\D/g, '');
  return nit ? [nit, ...(txt(e.dv) ? [`${nit}${txt(e.dv)}`] : [])] : [];
}
export const contarPropias = async (empresa) => FacturaRemesaRndc.countDocuments({ empresa, ...PENDIENTE, clienteNit: { $in: await nitsPropios(empresa) } });
export async function resumen(empresa, ahora = new Date()) {
  const mes = inicioDelDia(new Date(hoyColombia(ahora).getTime() - (DIAS_VENTANA - 1) * DIA));
  const vence = corteHabiles(PLAZO_HABILES, ahora); const pronto = corteHabiles(PLAZO_HABILES - 2, ahora);
  const nits = await nitsPropios(empresa);
  const contar = (f) => FacturaRemesaRndc.countDocuments({ empresa, vigente: true, clienteNit: { $nin: nits }, ...f });
  const propia = { clienteNit: { $in: nits } };
  const [cumplidas, sinFactura, vencidas, recientes, porVencer, propias, propiasVencidas, propiasMes, e, clave] = await Promise.all([
    contar({ cumplidoEn: { $gte: mes } }), contar(PENDIENTE), contar({ ...PENDIENTE, entrega: { $lt: vence } }),
    contar({ ...PENDIENTE, entrega: { $lt: vence }, cumplidoEn: { $gte: mes } }), contar({ ...PENDIENTE, entrega: { $gte: vence, $lt: pronto } }),
    contar({ ...PENDIENTE, ...propia }), contar({ ...PENDIENTE, ...propia, entrega: { $lt: vence } }), contar({ ...propia, cumplidoEn: { $gte: mes } }),
    Empresa.findById(empresa).select('rndc.facturas').lean(), claveRndc.estado(empresa),
  ]);
  const f = e?.rndc?.facturas || {};
  // De las pendientes, las que tienen su viaje en la pestaña «Cumplidos» (las demás se expidieron fuera de la plataforma)
  const enCumplidos = sinFactura ? await Viaje.countDocuments({ empresa, estado: 'cumplido', historico: { $ne: true }, ...(await filtroFactura(empresa, 'sin', ahora)) }) : 0;
  // `conPropias`: el porcentaje si el RNDC también contara las propias (no dice cuáles cuenta)
  return { propias, propiasVencidas, conPropias: semaforo(cumplidas + propiasMes, vencidas + propiasVencidas).porcentaje, enCumplidos, cumplidas, sinFactura, vencidas, recientes, porVencer, ...semaforo(cumplidas, vencidas), dias: DIAS_VENTANA, plazo: PLAZO_HABILES,
    consultado: f.ultima || null, error: f.error || '', actualizando: ocupadas.has(String(empresa)), claveGuardada: clave.guardada };
}

// Factura de unas remesas cumplidas: Map remesa → { estado: 'con' | 'sin' | 'vencida' | 'propia', numero }. La que no está no se ha consultado.
export async function facturasDe(empresa, remesas, ahora = new Date()) {
  const lista = remesas.filter(Boolean); if (!lista.length) return new Map();
  const nits = await nitsPropios(empresa);
  const vence = corteHabiles(PLAZO_HABILES, ahora);
  return new Map((await FacturaRemesaRndc.find({ empresa, vigente: true, remesa: { $in: lista } }).select('remesa factura sinFactura entrega clienteNit').lean())
    .map(x => [x.remesa, x.sinFactura && nits.includes(x.clienteNit) ? { estado: 'propia', numero: '' } : x.sinFactura ? { estado: x.entrega && x.entrega < vence ? 'vencida' : 'sin', numero: '' } : { estado: 'con', numero: x.factura }]));
}
// Condición para filtrar viajes por la factura de su remesa: 'con' | 'sin' (incluye las vencidas) | 'vencida' | 'sinConsultar'
export async function filtroFactura(empresa, cual, ahora = new Date()) {
  const f = { empresa, vigente: true, ...(cual === 'con' ? { sinFactura: false } : cual === 'sinConsultar' ? {} : { sinFactura: true, clienteNit: { $nin: await nitsPropios(empresa) } }),
    ...(cual === 'vencida' ? { entrega: { $lt: corteHabiles(PLAZO_HABILES, ahora) } } : {}) };
  const remesas = await FacturaRemesaRndc.distinct('remesa', f);
  return { 'remesa.numero': cual === 'sinConsultar' ? { $nin: remesas } : { $in: remesas } };
}

// De la más antigua a la más reciente
export async function pendientes(empresa, { solo = 'todas', ahora = new Date() } = {}) {
  const vence = corteHabiles(PLAZO_HABILES, ahora); const pronto = corteHabiles(PLAZO_HABILES - 2, ahora);
  const lista = await FacturaRemesaRndc.find({ empresa, ...PENDIENTE, clienteNit: { $nin: await nitsPropios(empresa) }, ...(solo === 'vencidas' ? { entrega: { $lt: vence } } : {}) }).sort({ entrega: 1, remesa: 1 }).lean();
  return lista.map(x => ({ remesa: x.remesa, radicado: x.radicado, cliente: x.clienteNombre || (x.clienteNit ? `NIT ${x.clienteNit}` : 'Sin identificar'), entrega: x.entrega ? iso(x.entrega) : '',
    atraso: Math.max(0, diasHabilesDesde(x.entrega, ahora) - PLAZO_HABILES), estado: x.entrega < vence ? 'vencida' : x.entrega < pronto ? 'porVencer' : 'enPlazo' }));
}

// ── Una vez al día, en las empresas que tienen encendida la verificación automática del RNDC ──
export async function pasadaFacturas(ahora = new Date()) {
  const lista = await Empresa.find({ 'rndc.sincronizacion.activa': true, activa: { $ne: false },
    $or: [{ 'rndc.facturas.proximo': null }, { 'rndc.facturas.proximo': { $lte: ahora } }] }).select('rndc.ambiente').lean();
  const hechas = [];
  for (const e of lista) {
    if (!ambienteDisponible(e.rndc?.ambiente) || ocupadas.has(String(e._id)) || !(await claveRndc.estado(e._id)).guardada) continue;
    const siguiente = proximaDiaria(ahora);
    await guardarEstado(e._id, { proximo: siguiente });
    try { hechas.push({ empresa: String(e._id), ...(await actualizar(e._id, { ahora })) }); } catch (err) {
      const pronto = new Date(ahora.getTime() + 30 * 60000);     // sin respuesta del Ministerio: en media hora
      if (err instanceof SinRespuesta && pronto < siguiente) await guardarEstado(e._id, { proximo: pronto });
      console.warn(`Facturas de remesas del RNDC (${e._id}): ${err.message}`);
    }
  }
  return hechas;
}

let temporizador = null; let corriendo = false;
export function iniciarFacturasRemesa(intervaloMs = 5 * 60 * 1000) {
  if (temporizador) return;
  temporizador = setInterval(async () => {
    if (corriendo) return;
    corriendo = true;
    try { await pasadaFacturas(); } catch (e) { console.error('Facturas de remesas del RNDC:', e.message); } finally { corriendo = false; }
  }, intervaloMs);
  temporizador.unref?.();
}
