// Control antes de pagar el saldo a un conductor: los manifiestos de la liquidación deben estar cumplidos en el RNDC.
// Los viajes que no van al RNDC (soporte interno o históricos del Excel) no se revisan: no tienen manifiesto que cumplir.
import { Empresa, Viaje } from '../../models/index.js';

export const CAMPOS_CONTROL = 'numero placa estado requiereManifiesto historico manifiesto.numero manifiesto.estado cumplidoRemesa.estado consultaCumplido';

// Por qué no se puede pagar ese viaje; '' = sin novedad (regla pura)
export function motivoSinCumplir(v) {
  const conManifiesto = v.manifiesto?.estado === 'aceptado';
  if (!conManifiesto && (v.requiereManifiesto === false || v.historico)) return '';
  // Cumplido aquí, pero la última consulta al RNDC no encontró ese cumplido
  if (v.estado === 'cumplido') return v.consultaCumplido?.resultado === 'pendiente' && v.consultaCumplido.alerta ? 'el RNDC no devuelve su cumplido' : '';
  if (v.estado === 'anulado' || v.manifiesto?.estado === 'anulado') return 'manifiesto anulado';
  if (!conManifiesto) return 'manifiesto sin expedir';
  return v.cumplidoRemesa?.estado === 'aceptado' ? 'falta cumplir el manifiesto (la remesa ya está cumplida)' : 'manifiesto sin cumplir';
}

// Viajes con novedad: Map id → { viaje, numero, placa, manifiesto, motivo }
export async function sinCumplir(empresa, ids) {
  if (!ids?.length) return new Map();
  const [viajes, e] = await Promise.all([Viaje.find({ empresa, _id: { $in: ids } }).select(CAMPOS_CONTROL).sort({ numero: 1 }).lean(), Empresa.findById(empresa).select('rndc.usuario').lean()]);
  // Una empresa sin conexión al RNDC no expide aquí sus manifiestos: solo se revisan los que sí tengan uno aceptado
  const usaRndc = !!e?.rndc?.usuario;
  return new Map(viajes.filter(v => usaRndc || v.manifiesto?.estado === 'aceptado').map(v => [String(v._id), { viaje: String(v._id), numero: v.numero, placa: v.placa, manifiesto: v.manifiesto?.numero || '', motivo: motivoSinCumplir(v) }]).filter(([, x]) => x.motivo));
}
export const textoSinCumplir = (x) => `${x.manifiesto ? `Manifiesto ${x.manifiesto}` : 'Sin manifiesto'} (viaje ${x.numero}, ${x.placa}): ${x.motivo}`;
