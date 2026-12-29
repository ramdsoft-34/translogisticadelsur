// Condiciones de las listas de Manifiestos, en un solo lugar: las usan la lista de viajes y el asistente, así siempre coinciden.

// «Por enviar» en Manifiestos: solo lo ya reportado por WhatsApp. También lo creado desde Manifiestos
// y lo que ya tiene la remesa aceptada, que no se puede dejar sin terminar.
export const LISTOS_PARA_MANIFIESTO = [{ 'reporteWhatsapp.fecha': { $ne: null } }, { origen: 'manifiesto' }, { 'remesa.estado': 'aceptado' }];

// Con remesa o manifiesto anulados en el RNDC (sin un reemplazo aceptado): salen de «Por enviar» y quedan en «Anulados»
export const ANULADO_RNDC = [{ 'remesa.estado': 'anulado' }, { 'manifiesto.estado': 'anulado' },
  { 'anuladoBase.remesa': { $nin: ['', null] }, 'remesa.estado': { $ne: 'aceptado' } },
  { 'anuladoBase.manifiesto': { $nin: ['', null] }, 'manifiesto.estado': { $ne: 'aceptado' } }];

/** La pestaña «Por enviar» completa. */
export const POR_ENVIAR = { historico: { $ne: true }, requiereManifiesto: { $ne: false }, estado: { $in: ['registrado', 'remesa'] }, $nor: ANULADO_RNDC, $or: LISTOS_PARA_MANIFIESTO };

// Las mismas condiciones sobre un viaje ya leído
export const anuladoRndc = (v) => ['remesa', 'manifiesto'].some((d) => v[d]?.estado === 'anulado' || (!!v.anuladoBase?.[d] && v[d]?.estado !== 'aceptado'));
export const listoParaManifiesto = (v) => !!v.reporteWhatsapp?.fecha || v.origen === 'manifiesto' || v.remesa?.estado === 'aceptado';
