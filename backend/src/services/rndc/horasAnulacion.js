// Hora exacta de las anulaciones hechas antes de guardar «anuladoEn»: se toma de la transacción del RNDC que la registró
// (proceso 9 remesa, 32 manifiesto). Solo completa el dato que falta; no cambia nada más ni la fecha de modificación.
import { Viaje, TransaccionRndc } from '../../models/index.js';

const PROCESOS = { remesa: 9, manifiesto: 32 };

export async function completarHorasAnulacion(empresaId) {
  let n = 0;
  for (const [doc, proceso] of Object.entries(PROCESOS)) {
    const viajes = await Viaje.find({ empresa: empresaId, [`${doc}.estado`]: 'anulado', [`${doc}.anuladoEn`]: null }).select('_id').lean();
    for (const v of viajes) {
      const t = await TransaccionRndc.findOne({ empresa: empresaId, viaje: v._id, proceso, tipo: 1 }).sort({ createdAt: -1 }).select('createdAt').lean();
      if (!t) continue;
      await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: { [`${doc}.anuladoEn`]: t.createdAt } }, { timestamps: false });
      n++;
    }
  }
  return n;
}
