// Revisión del cumplido ANTES de enviarlo (reglas puras, no lee la base ni el RNDC). Fuentes: guía «Cumplido de remesa y
// manifiesto» (junio de 2026) y códigos de rechazo CRE/CMA del manual del Web Service v3.0. Entre paréntesis, el código.
import { validarTiempos, deFechaHora } from './tiemposCumplido.js';
import * as cat from './catalogos.js';
import { txt } from '../../utils/texto.js';

const MIN = 60000; const DIA = 24 * 3600e3;
const n = (v) => Math.round(Number(v) || 0);
const dia = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : txt(d).slice(0, 10));          // fechas de formulario: 00:00 UTC
const diaColombia = (d) => new Date(new Date(d).getTime() - 5 * 3600e3).toISOString().slice(0, 10);   // momentos reales

// Valor a pagar del cumplido: el flete del manifiesto con los adicionales y el descuento. La FOPAT es el 0,1 % de ese valor.
export function valoresCumplido({ flete, fopatAplica }, m = {}) {
  const valorPagar = n(flete) + n(m.adicionalCargue) + n(m.adicionalDescargue) + n(m.adicionalFlete) - n(m.descuento);
  return { valorPagar, fopat: fopatAplica ? Math.round(Math.max(0, valorPagar) * 0.001) : 0 };
}

export function revisarRemesa(r = {}, { km = null, ahora = new Date() } = {}) {
  const p = [];
  if (r.tipo === 'S' && !cat.MOTIVO_SUSPENSION_REMESA[r.motivoSuspension]) p.push('Remesa: elija el motivo de la suspensión (CRE360)');
  const t = (x) => (x?.fecha && x?.hora ? deFechaHora(x.fecha, x.hora) : null);
  if (!t(r.entradaCargue)) p.push('Falta la fecha y hora de entrada al cargue (CRE120)');
  // Los seis momentos se revisan aunque el punto tenga monitoreo: si se escriben, se envían
  p.push(...validarTiempos(r, { cargueMonitoreado: false, descargueMonitoreado: false, km, ahora }).bloqueantes);
  const lc = t(r.llegadaCargue); const sc = t(r.salidaCargue); const ld = t(r.llegada); const sd = t(r.salida);
  if (lc && lc > ahora) p.push('La llegada al cargue está en el futuro: el RNDC no la acepta (CRE270)');
  if (sc && ld && ld >= sc && ld - sc < 15 * MIN) p.push('La llegada al descargue debe ser al menos 15 minutos después de la salida del cargue (CRE306)');
  if (sc && ld && ld - sc > 30 * DIA) p.push('La llegada al descargue es más de 30 días después de la salida del cargue (CRE307)');
  if (lc && sc && sc - lc > 8 * DIA) p.push('La salida del cargue es más de 8 días después de la llegada (CRE295)');
  if (ld && sd && sd - ld > 8 * DIA) p.push('La salida del descargue es más de 8 días después de la llegada (CRE325)');
  // CRE240 y CRE243 (cantidades) y CRE260 (llegada antes de la expedición) no se revisan: el RNDC aceptó cumplidos reales así
  return [...new Set(p)];
}

export function revisarManifiesto(m = {}, { flete = 0, neto = null, anticipo = 0, expedicion = null, ahora = new Date() } = {}) {
  const p = []; const f = n(flete);
  if (m.tipo === 'S') {
    if (!cat.MOTIVO_SUSPENSION_MANIFIESTO[m.motivoSuspension]) p.push('Manifiesto: elija el motivo de la suspensión (CMA060)');
    if (!cat.CONSECUENCIA_SUSPENSION[m.consecuencia]) p.push('Manifiesto: elija la consecuencia de la suspensión (CMA150)');
  }
  if (!m.fechaEntregaDocumentos) p.push('Falta la fecha de entrega de los documentos');
  else {
    if (dia(m.fechaEntregaDocumentos) > diaColombia(ahora)) p.push('La fecha de entrega de los documentos está en el futuro (CMA100)');
    if (expedicion && dia(m.fechaEntregaDocumentos) < diaColombia(expedicion)) p.push('La entrega de los documentos es anterior a la expedición del manifiesto (CMA140)');
  }
  if (n(m.adicionalFlete)) {
    if (!cat.MOTIVO_VALOR_ADICIONAL[m.motivoAdicional]) p.push('Elija el motivo del valor adicional (CMA170)');
    if (n(m.adicionalFlete) > f) p.push('El valor adicional no puede ser mayor que el flete (CMA070)');
  }
  if (n(m.descuento)) {
    if (!cat.MOTIVO_DESCUENTO[m.motivoDescuento]) p.push('Elija el motivo del descuento (CMA160)');
    if (n(m.descuento) > f) p.push('El descuento no puede ser mayor que el flete (CMA080)');
  }
  if (neto !== null) {
    const saldo = neto + n(m.adicionalCargue) + n(m.adicionalDescargue) + n(m.adicionalFlete) - n(m.descuento) - n(anticipo) - n(m.sobreanticipo);
    if ((n(m.descuento) || n(m.sobreanticipo)) && saldo < 0) p.push('Con ese descuento o sobreanticipo el saldo por pagar queda negativo: el RNDC no lo acepta');
  }
  return p;
}
