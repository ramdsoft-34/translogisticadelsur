// Uso de los maestros: quién se movió de verdad y cuándo (`ultimoUso`), y qué sigue activo.
// Todo lo que registra o edita un viaje, un manifiesto o una remesa pasa por registrarUso(): deja la fecha del
// movimiento y devuelve a «Activos» lo que estaba en «Históricos». Nada se borra.
import { Tercero, Vehiculo } from '../models/index.js';
import { auditar } from './auditoria.js';
import { nombreCompleto } from '../utils/nombres.js';

export const MESES_ACTIVO = 6;
/** Desde esta fecha un movimiento cuenta como reciente. */
export function corteActivo(ahora = new Date(), meses = MESES_ACTIVO) {
  const d = new Date(ahora);
  d.setUTCMonth(d.getUTCMonth() - meses);
  return d;
}

// En las remesas el conductor es un nombre escrito: solo cuenta como id lo que de verdad lo es
const idTexto = (x) => { const t = x ? String(x._id || x) : ''; return /^[a-f\d]{24}$/i.test(t) ? t : ''; };
const digitos = (x) => String(x || '').replace(/\D/g, '');
const clavePlaca = (x) => String(x || '').toUpperCase().replace(/[\s-]/g, '');
const mayor = (mapa, clave, fecha) => { if (clave && (!mapa.has(clave) || mapa.get(clave) < fecha)) mapa.set(clave, fecha); };

/**
 * Reúne la última fecha de uso por placa, por tercero (_id) y por documento.
 * Sirve igual para un viaje que se acaba de guardar y para recorrer todo el historial (scripts/clasificar-activos.js).
 */
export function acumuladorUso(ahora = new Date()) {
  const placas = new Map(); const ids = new Map(); const docs = new Map(); const cedulas = new Map();
  return {
    placas, ids, docs, cedulas,
    /** `uso`: viaje ({ placa, remolque, conductor, titular, remitente, destinatario }) o remesa ({ placa, cedula }). */
    agregar(uso, fecha) {
      const f = fecha ? new Date(fecha) : ahora;
      const cuando = Number.isNaN(f.getTime()) || f > ahora ? ahora : f;   // un viaje programado para mañana se usa hoy
      mayor(placas, clavePlaca(uso.placa), cuando); mayor(placas, clavePlaca(uso.remolque), cuando);
      mayor(ids, idTexto(uso.conductor), cuando); mayor(ids, idTexto(uso.titular), cuando);
      // Con sede: solo esa sede de la empresa
      for (const d of [uso.remitente, uso.destinatario]) if (d?.numId) mayor(docs, `${d.tipoId || ''}|${d.numId}|${d.sede || ''}`, cuando);
      mayor(cedulas, digitos(uso.cedula), cuando);
    },
    /** Fecha de uso de un tercero (null = sin movimientos). */
    deTercero(t) {
      const f = [ids.get(String(t._id)), docs.get(`${t.tipoId}|${t.numId}|${t.sede?.codigo || ''}`), docs.get(`${t.tipoId}|${t.numId}|`),
        t.tipoId !== 'N' ? cedulas.get(digitos(t.numId)) : null].filter(Boolean);
      return f.length ? new Date(Math.max(...f)) : null;
    },
  };
}

/** Propietario, tenedor y titular de un vehículo, para buscarlos en Terceros. */
export function vinculados(v) {
  return {
    ids: [idTexto(v.titularHabitual)].filter(Boolean),
    docs: [v.propietario, v.tenedor].filter((d) => d?.numId).map((d) => ({ tipoId: d.tipoId || '', numId: String(d.numId) })),
  };
}
const esVinculado = (t, vin) => vin.ids.includes(String(t._id)) || vin.docs.some((d) => d.numId === t.numId && (!d.tipoId || d.tipoId === t.tipoId));

const CAMPOS_T = 'tipoId numId nombres apellido1 apellido2 sede.codigo activo ultimoUso';

/**
 * Anota el uso de los vehículos y las personas de uno o varios viajes o remesas.
 * - `fecha`: la del movimiento (por defecto, ahora). Las importaciones pasan la fecha de cada viaje con `fechaDe`.
 * - Con un movimiento reciente, lo que estaba en históricos vuelve a activos, junto con el propietario, el tenedor
 *   y el titular del vehículo (van en el manifiesto).
 * - `ultimoUso` nunca retrocede y los registros unidos a otro (repetidos) no se tocan.
 * Si algo falla no se pierde el viaje: ya quedó guardado y solo se anota el error.
 */
export async function registrarUso(empresaId, usos, { req = null, fecha = null, fechaDe = null, origen = '' } = {}) {
  try {
    const lista = (Array.isArray(usos) ? usos : [usos]).filter(Boolean);
    if (!lista.length || !empresaId) return { vehiculos: [], terceros: [] };
    const ahora = new Date();
    const corte = corteActivo(ahora);
    const uso = acumuladorUso(ahora);
    for (const x of lista) uso.agregar(x, fechaDe ? fechaDe(x) : fecha);

    const vehiculos = uso.placas.size
      ? await Vehiculo.find({ empresa: empresaId, placa: { $in: [...uso.placas.keys()] } }).select('placa activo propietario tenedor titularHabitual').lean() : [];
    // Los vinculados al vehículo toman su misma fecha
    for (const v of vehiculos) {
      const f = uso.placas.get(v.placa); const vin = vinculados(v);
      for (const id of vin.ids) mayor(uso.ids, id, f);
      for (const d of vin.docs) mayor(d.tipoId ? uso.docs : uso.cedulas, d.tipoId ? `${d.tipoId}|${d.numId}|` : d.numId, f);
    }
    const numeros = [...new Set([...[...uso.docs.keys()].map((k) => k.split('|')[1]), ...uso.cedulas.keys()])];
    const terceros = uso.ids.size || numeros.length
      ? await Tercero.find({ empresa: empresaId, unidoA: null, $or: [{ _id: { $in: [...uso.ids.keys()] } }, { numId: { $in: numeros } }] }).select(CAMPOS_T).lean() : [];

    const cambios = (docs, fechaUso) => docs.map((d) => [d, fechaUso(d)]).filter(([, f]) => f).map(([d, f]) => ({
      d, reactiva: d.activo === false && f >= corte,
      op: { updateOne: { filter: { empresa: d.empresa || empresaId, _id: d._id }, update: { $max: { ultimoUso: f }, ...(f >= corte ? { $set: { activo: true } } : {}) }, timestamps: false } },
    }));
    const cv = cambios(vehiculos, (v) => uso.placas.get(v.placa));
    const ct = cambios(terceros, uso.deTercero);
    if (cv.length) await Vehiculo.bulkWrite(cv.map((x) => x.op), { ordered: false });
    if (ct.length) await Tercero.bulkWrite(ct.map((x) => x.op), { ordered: false });

    const reactivados = { vehiculos: cv.filter((x) => x.reactiva).map((x) => x.d.placa), terceros: ct.filter((x) => x.reactiva).map((x) => `${nombreCompleto(x.d)} (${x.d.tipoId} ${x.d.numId})`) };
    if (reactivados.vehiculos.length || reactivados.terceros.length) {
      await auditar(req, 'reactivar_por_uso', { empresa: empresaId, detalle: { origen, vehiculos: reactivados.vehiculos.slice(0, 100), terceros: reactivados.terceros.slice(0, 100) } });
    }
    return reactivados;
  } catch (e) {
    console.error('[uso de maestros]', e.message);
    return { vehiculos: [], terceros: [] };
  }
}

/** Reactiva propietario, tenedor y titular de un vehículo que se activó a mano. Devuelve cuántos volvieron a activos. */
export async function reactivarVinculados(empresaId, vehiculo) {
  const vin = vinculados(vehiculo);
  if (!vin.ids.length && !vin.docs.length) return [];
  const candidatos = await Tercero.find({ empresa: empresaId, unidoA: null, activo: false,
    $or: [{ _id: { $in: vin.ids } }, { numId: { $in: vin.docs.map((d) => d.numId) } }] }).select(CAMPOS_T).lean();
  const ts = candidatos.filter((t) => esVinculado(t, vin));
  if (ts.length) await Tercero.updateMany({ empresa: empresaId, _id: { $in: ts.map((t) => t._id) } }, { $set: { activo: true, ultimoUso: new Date() } });
  return ts;
}

/** De una lista de fichas de SG-SST, las de personas activas (las de históricos se conservan, pero no se cuentan). */
export async function deActivos(empresaId, fichas) {
  const historicos = new Set((await Tercero.find({ empresa: empresaId, activo: false }).select('_id').lean()).map((t) => String(t._id)));
  return historicos.size ? fichas.filter((c) => !historicos.has(String(c.tercero))) : fichas;
}
