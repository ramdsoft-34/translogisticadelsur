// Fase 3 del plan RNDC: semáforo preventivo de los manifiestos sin cumplir.
//
// Regla del Ministerio (Resolución 20263040016075 de 2026): no deja expedir manifiestos nuevos si los pendientes de cumplir
// con más de 5 días hábiles superan el 20 % de los expedidos en los últimos 30 días calendario.
// Aquí el plazo se cuenta desde la EXPEDICIÓN (el RNDC lo cuenta desde la entrega): avisa un poco antes, nunca después.
//
// No es el error MAN025: ese mide las remesas ya cumplidas sin la factura electrónica registrada en el RNDC (services/rndc/facturasRemesa.js).
import { Viaje } from '../models/index.js';
import { festivo } from '../utils/festivos.js';

const DIA = 86400000;
const COLOMBIA = 5 * 3600000;                      // UTC-5 todo el año
export const PLAZO_HABILES = 5;
export const DIAS_VENTANA = 30;
export const LIMITE_PCT = 20;
export const AMARILLO_PCT = 12;
export const ROJO_PCT = 17;

export const hoyColombia = (ahora) => { const d = new Date(new Date(ahora).getTime() - COLOMBIA); d.setUTCHours(0, 0, 0, 0); return d; };
export const inicioDelDia = (d) => new Date(d.getTime() + COLOMBIA);        // día de Colombia → momento exacto en que empieza
export const esHabil = (d) => ![0, 6].includes(d.getUTCDay()) && !festivo(d);

/** Días hábiles transcurridos desde un momento (sin contar ese día) hasta hoy, en Colombia. */
export function diasHabilesDesde(desde, ahora = new Date()) {
  const hoy = hoyColombia(ahora); let n = 0;
  for (let d = new Date(hoyColombia(desde).getTime() + DIA); d <= hoy; d = new Date(d.getTime() + DIA)) if (esHabil(d)) n += 1;
  return n;
}

/** Momento desde el cual lo expedido lleva como máximo n días hábiles. */
export function corteHabiles(n, ahora = new Date()) {
  let d = hoyColombia(ahora); let cuenta = 0;
  for (;;) {
    if (esHabil(d)) cuenta += 1;                   // retroceder un día suma el día que se deja atrás, si es hábil
    if (cuenta > n) return inicioDelDia(d);
    d = new Date(d.getTime() - DIA);
  }
}

// Vigentes sin cumplir. Las mismas condiciones cuentan en el panel y filtran la lista: los dos números siempre coinciden.
const PENDIENTE = { estado: 'manifestado', historico: { $ne: true }, 'manifiesto.estado': 'aceptado', 'cumplidoManifiesto.estado': { $ne: 'aceptado' } };
export function filtroPlazo(plazo, ahora = new Date()) {
  const vencido = corteHabiles(PLAZO_HABILES, ahora);
  if (plazo === 'vencidos') return { ...PENDIENTE, 'manifiesto.fecha': { $lt: vencido } };
  if (plazo === 'porVencer') return { ...PENDIENTE, 'manifiesto.fecha': { $gte: vencido, $lt: corteHabiles(PLAZO_HABILES - 2, ahora) } };
  return null;
}

/** Regla pura: porcentaje (un decimal), cupo y color. */
export function semaforo(expedidos, vencidos) {
  const porcentaje = expedidos ? Math.round((vencidos / expedidos) * 1000) / 10 : vencidos ? 100 : 0;
  return { porcentaje, cupo: Math.floor((expedidos * LIMITE_PCT) / 100), limite: LIMITE_PCT,
    nivel: porcentaje >= ROJO_PCT ? 'rojo' : porcentaje >= AMARILLO_PCT ? 'amarillo' : 'verde' };
}

export async function alertasCumplido(empresa, ahora = new Date()) {
  const desde = inicioDelDia(new Date(hoyColombia(ahora).getTime() - (DIAS_VENTANA - 1) * DIA));   // 30 días calendario, con hoy
  const [expedidos, pendientes, vencidos, porVencer] = await Promise.all([
    Viaje.countDocuments({ empresa, historico: { $ne: true }, 'manifiesto.estado': 'aceptado', 'manifiesto.fecha': { $gte: desde } }),
    Viaje.countDocuments({ empresa, ...PENDIENTE }),
    Viaje.countDocuments({ empresa, ...filtroPlazo('vencidos', ahora) }),
    Viaje.countDocuments({ empresa, ...filtroPlazo('porVencer', ahora) }),
  ]);
  return { expedidos, pendientes, vencidos, porVencer, ...semaforo(expedidos, vencidos), dias: DIAS_VENTANA, plazo: PLAZO_HABILES };
}
