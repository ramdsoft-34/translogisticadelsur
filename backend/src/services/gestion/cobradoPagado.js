// Relación de lo cobrado contra lo pagado, viaje por viaje:
//   queda = (flete cobrado − flete pagado) + (auxiliar cobrado − auxiliar pagado) − retefuente − FOPAT
// Retefuente y FOPAT van sobre el total cobrado (los que descuenta la empresa al pagar); el FOPAT solo si el vehículo lo aplica.
// Lo cobrado es lo de la relación de cobro (tarifa del destino o lo escrito a mano) y el flete pagado es el del viaje, como en
// el pago a conductores. Un viaje «[NO FACTURAR]» no se cobra, pero sí se paga.
import { noFacturar } from '../calculos.js';
import { fopat } from './liquidacionConductor.js';
import { REGLAS_BASE } from './reglas.js';

const n = (v) => Math.round(Number(v) || 0);
export const CAMPOS = ['fleteCobrado', 'fletePagado', 'auxiliarCobrado', 'auxiliarPagado', 'cobrado', 'retefuente', 'fopat', 'queda'];

// `l`: línea de liquidación del viaje (lineaLiquidacion); `vehiculo`: { pbv, aplicaFopat }
export function lineaCobradoPagado(v, l, vehiculo, reglas = REGLAS_BASE) {
  const cobra = !noFacturar(v);
  const fleteCobrado = cobra ? n(l.totalTarifa) : 0; const auxiliarCobrado = cobra ? n(l.totalAuxiliar) : 0;
  const fletePagado = n(v.flete); const auxiliarPagado = n(l.totalAuxiliarPagado);
  const cobrado = fleteCobrado + auxiliarCobrado;
  const retefuente = n(cobrado * (Number(reglas.retefuenteFacturaPct) || 0) / 100);
  const fp = fopat(cobrado, vehiculo?.aplicaFopat === true ? Infinity : vehiculo?.pbv, v.destino, reglas);
  return { fleteCobrado, fletePagado, auxiliarCobrado, auxiliarPagado, cobrado, retefuente, fopat: fp,
    queda: cobrado - fletePagado - auxiliarPagado - retefuente - fp, noFacturar: !cobra };
}

// Porcentaje que se gana: lo que queda sobre el total cobrado (sin cobro no hay porcentaje)
export const porcentaje = (x) => (x.cobrado ? x.queda / x.cobrado : null);

export const sumar = (filas) => filas.reduce((a, x) => { a.viajes += 1; for (const k of CAMPOS) a[k] += x[k]; return a; },
  { viajes: 0, ...Object.fromEntries(CAMPOS.map(k => [k, 0])) });
