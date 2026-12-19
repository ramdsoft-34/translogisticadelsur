// Regla de la empresa: un viaje con documento vigente no se modifica. Para cambiar cualquier dato (también la tarifa o la
// planilla) primero se anula el manifiesto y la remesa en el RNDC, o el soporte interno (MC/RC).
// Única excepción: el auxiliar (días y si ya se pagó), que se corrige aunque el documento esté vigente.
import { ErrorHttp } from '../../middleware/auth.js';

/** Soporte interno numerado y sin anular (vigente o cumplido) */
export const soporteVigente = (v) => !!v?.soporteInterno?.mc && v.soporteInterno.estado !== 'anulado';

/** Filtro de Mongo: viajes SIN soporte interno vigente */
export const SIN_SOPORTE_VIGENTE = { $or: [{ 'soporteInterno.mc': { $in: [null, ''] } }, { 'soporteInterno.estado': 'anulado' }] };

/** Por qué no se puede modificar el viaje y qué hacer ('' = se puede) */
export function bloqueoDocumento(v) {
  if (!v) return '';
  if (v.estado === 'anulado') return 'El viaje está anulado: no se puede modificar';
  const num = (d) => (d?.numero ? ` ${d.numero}` : '');
  if (v.manifiesto?.estado === 'aceptado') return `El viaje tiene el manifiesto${num(v.manifiesto)} vigente: para modificar cualquier dato, primero anule el manifiesto y la remesa en Manifiestos`;
  if (v.remesa?.estado === 'aceptado') return `El viaje tiene la remesa${num(v.remesa)} vigente: para modificar cualquier dato, primero anúlela en Manifiestos`;
  if (soporteVigente(v)) return `El viaje tiene el soporte interno ${v.soporteInterno.mc} vigente: para modificar cualquier dato, primero anúlelo en Manifiestos → Soporte interno`;
  if (v.estado && v.estado !== 'registrado') return 'El viaje ya tiene documentos en el RNDC: anúlelos en Manifiestos para poder modificarlo';
  return '';
}

export const CAMPOS_AUXILIAR = ['conAuxiliar', 'diasAuxiliar', 'auxiliarPagado'];

/** Igual que bloqueoDocumento, pero deja pasar un cambio que solo toca el auxiliar */
export function bloqueoCambio(v, campos) {
  const soloAuxiliar = campos.length > 0 && campos.every((k) => CAMPOS_AUXILIAR.includes(k));
  return soloAuxiliar && v.estado !== 'anulado' ? '' : bloqueoDocumento(v);
}

export function exigirSinDocumento(v, campos = []) {
  const motivo = bloqueoCambio(v, campos);
  if (motivo) throw new ErrorHttp(409, motivo);
}
