// Envío de varios viajes seguidos al RNDC. Lo usan «Enviar seleccionados» de Manifiestos y el asistente (después de la confirmación
// en pantalla), con las mismas validaciones: verificación contra el RNDC, RNA, tipo de manifiesto y casillas confirmadas.
import { Viaje } from '../../models/index.js';
import { auditar } from '../auditoria.js';
import { programarEnvios } from '../correo.js';
import { prepararEnvio as prepararWhatsapp } from '../whatsappBusiness.js';
import * as op from './operaciones.js';
import { verificarViaje, verificacionVigente } from './verificacion.js';

export async function expedirLote(req, viajes, clave, { origen = '' } = {}) {
  const empresa = req.empresaId; const usuario = req.usuario._id;
  const resultados = [];
  for (const id of viajes) {
    try {
      // Antes de enviar se verifica contra el RNDC lo que no se haya verificado en los últimos días
      const v0 = await Viaje.findOne({ empresa, _id: id }).select('verificadoRndc').lean();
      if (v0 && !verificacionVigente(v0)) {
        const ver = await verificarViaje(empresa, id, clave, usuario);
        if (ver.bloqueantes.length) { resultados.push({ viaje: id, error: 'Verificación con el RNDC', detalles: ver.bloqueantes }); continue; }
      }
      resultados.push({ viaje: id, ...(await op.despachar(empresa, id, clave, usuario)) });
    } catch (e) {
      resultados.push({ viaje: id, error: e.message, detalles: e.detalles });
      if (e.status === 403) break;     // ambiente bloqueado: no tiene sentido seguir
    }
  }
  await auditar(req, 'rndc_despachar_lote', { detalle: { ...(origen ? { origen } : {}), viajes: viajes.length, sinRespuestaRna: resultados.filter(x => x.sinRna).map(x => x.viaje),
    confirmados: resultados.filter(x => x.papelesConfirmados || x.omisionesConfirmadas).map(x => x.viaje),
    ...(origen ? { resultados: resultados.map(x => ({ viaje: x.viaje, remesa: x.remesa?.numero, manifiesto: x.manifiesto?.numero, estado: x.manifiesto?.estado || x.remesa?.estado || 'no enviado', error: x.error })) } : {}) } });
  // Correos y WhatsApp del lote: quedan por aprobar en «Manifestados» (un solo correo por cliente al aprobarlos)
  const aceptados = resultados.filter(x => x.manifiesto?.estado === 'aceptado').map(x => x.viaje);
  (async () => {
    for (const id of aceptados) {
      await programarEnvios(empresa, id, { origen: 'automatico', usuario }).catch(() => {});
      await prepararWhatsapp(empresa, id, { usuario }).catch(() => {});
    }
  })().catch(e => console.error('Correos del lote:', e.message));
  return resultados;
}
