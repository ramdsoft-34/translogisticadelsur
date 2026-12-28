// Cruce de valores de un viaje: lo reportado en el manifiesto, lo del cumplido y lo que se le paga (o se le pagaría) al conductor.
// Es informativo: no cambia ninguna liquidación. El auxiliar no entra porque no se reporta en el RNDC.
import { LiquidacionConductor, Vehiculo, Viaje } from '../../models/index.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { variablesEnviadas } from '../rndc/operaciones.js';
import { valoresVigentes } from '../rndc/valoresRndc.js';
import { lineaConductor, pbvParaFopat } from './liquidacionConductor.js';
import { motivoSinCumplir } from './controlPago.js';
import { reglasDe } from './reglas.js';
import { MOTIVO_DESCUENTO, MOTIVO_VALOR_ADICIONAL } from '../rndc/catalogos.js';

const n = (v) => Math.round(Number(v) || 0);
const TOLERANCIA = 1;                              // un peso de redondeo no es una diferencia

/** Regla pura. m: valores del manifiesto · c: del cumplido (null si no hay) · l: { flete, anticipo, retefuente, fopat } del pago. */
export function cruzar({ m = null, c = null, l }) {
  const filas = []; const diferencias = [];
  // `espera`: lo que debería tener el pago según el RNDC. Sin `espera` la fila solo informa.
  const fila = (clave, nombre, { manifiesto = null, cumplido = null, pago = null, espera = null, nota = '' }) => {
    const diferencia = espera === null || pago === null ? 0 : n(pago) - n(espera); const difiere = Math.abs(diferencia) > TOLERANCIA;
    filas.push({ clave, nombre, manifiesto, cumplido, liquidacion: pago, diferencia: difiere ? diferencia : 0, difiere, nota });
    if (difiere && clave !== 'saldo') diferencias.push({ clave, nombre, diferencia });
  };
  const sobre = n(c?.sobreanticipo); const extra = n(c?.adicionalCargue) + n(c?.adicionalDescargue) + n(c?.adicionalFlete); const descuento = n(c?.descuento);
  // La FOPAT definitiva es la del cumplido (se liquida sobre el valor final del flete)
  const fopat = c ? n(c.fopat) : m ? n(m.fopat) : null;
  fila('flete', 'Flete pactado', { manifiesto: m && n(m.flete), pago: n(l.flete), espera: m && n(m.flete) });
  const adicional = MOTIVO_VALOR_ADICIONAL[c?.motivoAdicional] || c?.motivoAdicional;
  for (const [k, nombre, signo, nota] of [['adicionalCargue', 'Demora en el cargue', 1, adicional], ['adicionalDescargue', 'Demora en el descargue', 1, adicional],
    ['adicionalFlete', 'Valor adicional al flete', 1, adicional], ['descuento', 'Descuento al flete', -1, MOTIVO_DESCUENTO[c?.motivoDescuento] || c?.motivoDescuento]]) {
    if (n(c?.[k])) fila(k, nombre, { cumplido: signo * n(c[k]), pago: 0, espera: signo * n(c[k]), nota: nota ? `Motivo: ${nota}. No está en el pago al conductor.` : 'No está en el pago al conductor.' });
  }
  fila('retefuente', 'Retefuente', { manifiesto: m && -n(m.retefuente), pago: -n(l.retefuente), espera: m && -n(m.retefuente) });
  fila('ica', 'ReteICA', { manifiesto: m && -n(m.ica), pago: 0, espera: m && -n(m.ica) });
  fila('fopat', 'FOPAT', { manifiesto: m && -n(m.fopat), cumplido: c && -n(c.fopat), pago: -n(l.fopat), espera: fopat === null ? null : -fopat });
  fila('anticipo', 'Anticipo', { manifiesto: m && -n(m.anticipo), cumplido: sobre ? -sobre : null, pago: -n(l.anticipo), espera: m && -(n(m.anticipo) + sobre), nota: sobre ? 'En el cumplido se reportó un sobreanticipo.' : '' });
  const saldoRndc = m && n(m.flete) + extra - descuento - n(m.retefuente) - n(m.ica) - fopat - n(m.anticipo) - sobre;
  fila('saldo', 'Saldo', { manifiesto: m && n(m.flete) - n(m.retefuente) - n(m.ica) - n(m.fopat) - n(m.anticipo), cumplido: c && saldoRndc,
    pago: n(l.flete) - n(l.retefuente) - n(l.fopat) - n(l.anticipo), espera: saldoRndc });
  return { filas, diferencias };
}

const CAMPOS = 'numero fecha placa destino flete anticipo estado historico requiereManifiesto manifiesto cumplidoManifiesto cumplidoRemesa.estado consultaCumplido valoresRndc liquidacionConductor';
async function contexto(empresa, viajes) {
  const [reglas, vehiculos, liquidaciones] = await Promise.all([reglasDe(empresa),
    Vehiculo.find({ empresa, placa: { $in: [...new Set(viajes.map(v => v.placa))] } }).select('placa pbv aplicaFopat').lean(),
    LiquidacionConductor.find({ empresa, _id: { $in: [...new Set(viajes.map(v => v.liquidacionConductor).filter(Boolean).map(String))] } }).select('numero fecha estado neto pagado lineas').lean()]);
  const porPlaca = new Map(vehiculos.map(v => [v.placa, v])); const porId = new Map(liquidaciones.map(l => [String(l._id), l]));
  return (v) => {
    const liq = porId.get(String(v.liquidacionConductor)); const linea = liq?.lineas.find(x => String(x.viaje) === String(v._id));
    if (linea) return { liq, l: linea };
    const flete = n(v.flete); const anticipo = n(v.anticipo);
    return { liq: null, l: { flete, anticipo, ...lineaConductor({ flete, anticipo, pbv: pbvParaFopat(porPlaca.get(v.placa)), destino: v.destino }, reglas) } };
  };
}

/** Diferencias de varios viajes (aviso en la fila): Map id → [{ clave, nombre, diferencia }]. Solo con lo ya leído del RNDC. */
export async function diferenciasDe(empresa, ids) {
  const viajes = ids.length ? await Viaje.find({ empresa, _id: { $in: ids }, 'manifiesto.estado': 'aceptado', 'valoresRndc.manifiesto.numero': { $exists: true } }).select(CAMPOS).lean() : [];
  if (!viajes.length) return new Map();
  const pago = await contexto(empresa, viajes);
  return new Map(viajes.map((v) => {
    const m = valoresVigentes(v, 'manifiesto');
    return [String(v._id), m ? cruzar({ m, c: valoresVigentes(v, 'cumplido'), l: pago(v).l }).diferencias : []];
  }).filter(([, d]) => d.length));
}

/** Panel «$» de un viaje. */
export async function cruceDe(empresa, viajeId) {
  const v = await Viaje.findOne({ empresa, _id: viajeId }).select(CAMPOS).lean();
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  if (v.manifiesto?.estado !== 'aceptado') throw new ErrorHttp(409, 'El viaje no tiene un manifiesto aceptado para cruzar');
  let m = valoresVigentes(v, 'manifiesto'); let c = valoresVigentes(v, 'cumplido');
  // Aún no se ha leído del RNDC: lo que envió la plataforma, si fue ese mismo manifiesto
  if (!m) {
    const e = await variablesEnviadas(empresa, v._id, 4);
    if (e && e.NUMMANIFIESTOCARGA === v.manifiesto.numero) m = { flete: e.VALORFLETEPACTADOVIAJE, anticipo: e.VALORANTICIPOMANIFIESTO, retefuente: e.RETENCIONFUENTEMANIFIESTO, ica: e.RETENCIONICAMANIFIESTOCARGA, fopat: e.RETENCIONFOPAT };
  }
  if (!c && v.estado === 'cumplido' && v.cumplidoManifiesto?.origen === 'plataforma') {
    const e = await variablesEnviadas(empresa, v._id, 6);
    if (e && e.NUMMANIFIESTOCARGA === v.manifiesto.numero && e.RETENCIONFOPAT !== undefined) c = { adicionalCargue: e.VALORADICIONALHORASCARGUE, adicionalDescargue: e.VALORADICIONALHORASDESCARGUE, adicionalFlete: e.VALORADICIONALFLETE,
      descuento: e.VALORDESCUENTOFLETE, sobreanticipo: e.VALORSOBREANTICIPO, fopat: e.RETENCIONFOPAT, motivoAdicional: e.MOTIVOVALORADICIONAL, motivoDescuento: e.MOTIVOVALORDESCUENTOMANIFIESTO };
  }
  const { liq, l } = (await contexto(empresa, [v]))(v);
  return { viaje: String(v._id), numero: v.numero, placa: v.placa, destino: v.destino, manifiesto: v.manifiesto.numero, estado: v.estado, sinCumplir: motivoSinCumplir(v),
    leidoManifiesto: !!m, leidoCumplido: !!c, cumplido: v.estado === 'cumplido',
    liquidacion: liq ? { numero: liq.numero, fecha: liq.fecha, pagada: liq.neto - (liq.pagado || 0) <= 0 } : null, ...cruzar({ m, c, l }) };
}
