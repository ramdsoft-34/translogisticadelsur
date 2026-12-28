// Respuestas simuladas del monitoreo de flota (procesos 60, 46 y 68), según la guía del Ministerio del 19/11/2025 (num. 10 y 11).
// Función pura: no usa la red. La usan el piloto GPS y el simulador local (tools/rndcSimulador.js).
// Que algo pase aquí no prueba que el RNDC lo acepte.
const HORA = 3600000;
const momento = (f, h) => (f && h ? new Date(`${String(f).split('/').reverse().join('-')}T${h}:00-05:00`) : null);

// contexto: { manifiesto: { placa, tipo, anulado, citas: { 1: Date, 2: Date } } | null, registros: [{ proceso, variables, radicado, anulado }] }
// Devuelve { error }, { ok: true } o, al anular, { ok: true, anula: registro }
export function responderMonitoreo(proceso, v, { manifiesto, registros = [] }, ahora = new Date()) {
  if (!v.INGRESOIDMANIFIESTO) return { error: 'Error RMM020: Falta el nro. radicado de manifiesto' };
  if (!manifiesto) return { error: 'El radicado no corresponde a un manifiesto' };
  if (manifiesto.anulado) return { error: 'MANIFIESTO ANULADO' };
  if (manifiesto.tipo === 'U') return { error: 'El manifiesto municipal o urbano no lleva monitoreo' };
  if (v.NUMPLACA !== manifiesto.placa) return { error: 'La placa no es la del manifiesto' };
  const vigentes = registros.filter(r => !r.anulado && String(r.variables.INGRESOIDMANIFIESTO) === String(v.INGRESOIDMANIFIESTO));

  if (proceso === 68) {
    const anula = vigentes.find(r => r.proceso === 60 && r.radicado === String(v.INGRESOIDRMM));
    return anula ? { ok: true, anula } : { error: 'No existe ese registro de monitoreo' };
  }
  const punto = String(v.CODPUNTOCONTROL || '');
  if (proceso === 60) {
    if (!manifiesto.citas?.[punto]) return { error: 'El punto de control no existe en el manifiesto' };
    const previo = vigentes.find(r => r.proceso === 60 && String(r.variables.CODPUNTOCONTROL) === punto);
    if (previo) return { error: `DUPLICADO:${previo.radicado}` };
    const llegada = momento(v.FECHALLEGADA, v.HORALLEGADA); const salida = momento(v.FECHASALIDA, v.HORASALIDA);
    if (!llegada || Number.isNaN(llegada.getTime())) return { error: 'Falta la fecha y hora de llegada' };
    if (llegada > ahora || salida > ahora) return { error: 'La fecha y hora no puede ser futura' };
    if (v.SINSALIDA === 'S') return ahora - llegada >= 72 * HORA ? { ok: true } : { error: 'SINSALIDA solo aplica si el vehículo dura más de 72 horas en el punto' };
    if (!salida || Number.isNaN(salida.getTime())) return { error: 'Falta la fecha y hora de salida' };
    if (salida <= llegada) return { error: 'La salida debe ser después de la llegada' };
    if (ahora - llegada > 72 * HORA) return { error: '72 horas vencidas' };
    return { ok: true };
  }
  const nov = Number(v.CODNOVEDAD);
  if (!(nov >= 1 && nov <= 6)) return { error: 'Código de novedad no válido' };
  const general = nov >= 2 && nov <= 5;                    // aplican a todo el manifiesto, sin punto de control
  const cita = manifiesto.citas?.[general ? 1 : punto];
  if (!general && !cita) return { error: 'Falta el punto de control de la novedad' };
  const previo = vigentes.find(r => r.proceso === 46 && (general ? [2, 3, 4, 5].includes(Number(r.variables.CODNOVEDAD))
    : Number(r.variables.CODNOVEDAD) === nov && String(r.variables.CODPUNTOCONTROL) === punto));
  if (previo) return { error: `DUPLICADO:${previo.radicado}` };
  const horas = cita ? (ahora - cita) / HORA : 0;
  if (nov === 1 && (horas < 24 || horas > 25)) return { error: 'La novedad 1 solo se recibe entre 24 y 25 horas después de la cita' };
  if (horas > 36) return { error: '36 horas vencidas' };
  return { ok: true };
}
