// Acciones del asistente: se preparan en la conversación y solo salen cuando la persona pulsa «Confirmar y enviar ahora».
//  - Preparar: revisa cada viaje con las mismas validaciones de Manifiestos y guarda una acción pendiente. No envía nada.
//  - Confirmar: llega del botón de la tarjeta, nunca del modelo. Vuelve a revisar permiso, dueño, vencimiento y que los datos no hayan
//    cambiado; es de un solo uso. Usa los mismos servicios de Manifiestos y deja «origen: Asistente» en la auditoría.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { AccionAsistente, Cliente, Empresa, EnvioCorreo, EnvioWhatsapp, Viaje, pob } from '../models/index.js';
import { ErrorHttp } from '../middleware/auth.js';
import { txt } from '../utils/texto.js';
import { nombreCompleto } from '../utils/nombres.js';
import { auditar } from './auditoria.js';
import { publicar } from './eventos.js';
import * as correo from './correo.js';
import * as whatsapp from './whatsappBusiness.js';
import * as claveRndc from './rndc/claveGuardada.js';
import { expedirLote } from './rndc/expedicion.js';
import { revisarViaje } from './rndc/revision.js';
import { anuladoRndc, listoParaManifiesto, POR_ENVIAR } from './viajesEstado.js';

export const VIGENCIA_MS = 10 * 60000; const MAXIMO = 20; const COLGADA_MS = 20 * 60000;
const ORIGEN = 'Asistente';
const CAMPOS = 'numero fecha cliente destino codOrigen codDestino codDestinoManifiesto placa remolque conductor conductorNombre titular remitente destinatario pesoKg flete anticipo estado remesa manifiesto soporteInterno requiereManifiesto historico anuladoBase reporteWhatsapp origen ajustesRndc';

// Lo que la persona ve en la tarjeta y lo que viaja al RNDC: si algo cambia después, hay que confirmar de nuevo
const huella = (v) => crypto.createHash('sha256').update(JSON.stringify([v.fecha, String(v.cliente?._id || v.cliente), v.destino, v.codOrigen, v.codDestino, v.codDestinoManifiesto, v.placa, v.remolque, String(v.conductor?._id || v.conductor), String(v.titular || ''),
  v.remitente, v.destinatario, v.pesoKg, v.flete, v.anticipo, v.estado, v.requiereManifiesto, v.remesa?.estado, v.remesa?.numero, v.manifiesto?.estado, v.manifiesto?.numero, v.soporteInterno?.mc, v.soporteInterno?.estado, v.ajustesRndc])).digest('hex').slice(0, 24);

const cargar = (empresa, filtro, max = MAXIMO + 1) => Viaje.find({ empresa, ...filtro }).sort({ numero: 1 }).limit(max).select(CAMPOS)
  .populate([pob(empresa, 'cliente', 'nombre'), pob(empresa, 'conductor', 'nombres apellido1 apellido2 celular whatsappAutorizado')]).lean();
const filaDe = (v) => ({ id: String(v._id), numero: v.numero, placa: v.placa, conductor: nombreCompleto(v.conductor) || v.conductorNombre || '', cliente: v.cliente?.nombre || '', destino: v.destino, flete: v.flete || 0, anticipo: v.anticipo || 0, avisos: [], impide: '' });
const numeros = (l) => [...new Set((Array.isArray(l) ? l : [l]).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// Para el modelo: qué quedó listo y qué no, sin nombres ni placas a la vista
const paraModelo = (c, filas, extra) => ({ ...extra, viajes: filas.map((f) => ({ viaje: f.numero, placa: c.nombrar('PLACA', f.placa), conductor: c.nombrar('PERSONA', f.conductor), destino: f.destino, flete: f.flete, ...(f.impide ? { noSePuede: c.tapar(f.impide) } : {}), ...(f.avisos.length ? { advertencias: f.avisos.map((a) => c.tapar(a.titulo)) } : {}) })) });

async function proponer(c, { tipo, titulo, texto, filas, viajes, canal = '', para = '' }) {
  const listas = filas.filter((f) => !f.impide);
  if (!listas.length) return { total: 0, tarjeta: { tipo: 'accion', id: '', accion: tipo, estado: 'imposible', titulo, texto: '', filas }, dato: paraModelo(c, filas, { preparado: false, nota: 'No se puede enviar. Explica en una frase qué lo impide y qué debe corregir.' }) };
  const porId = new Map(viajes.map((v) => [String(v._id), v])); const van = listas.map((f) => porId.get(f.id));
  const vence = new Date(Date.now() + VIGENCIA_MS);
  const tarjeta = { titulo, texto, filas };
  const a = await AccionAsistente.create({ empresa: c.empresa, usuario: c.usuario, tipo, canal, para, viajes: van.map((v) => v._id), huellas: van.map(huella), tarjeta, vence });
  return { total: listas.length, tarjeta: deAccion(a), dato: paraModelo(c, filas, { preparado: true, enviado: false, nota: 'Todavía NO se ha enviado nada. La página muestra la tarjeta con el botón «Confirmar y enviar ahora». Di que la revise y la confirme; no digas que ya se envió.' }) };
}

/** Tarjeta con el estado real de la acción (también para el historial). */
export function deAccion(a, ahora = Date.now()) {
  const quieta = a.estado === 'ejecutando' && ahora - new Date(a.confirmadaEn || 0).getTime() > COLGADA_MS;
  return { tipo: 'accion', id: String(a._id), accion: a.tipo, titulo: a.tarjeta?.titulo || '', texto: a.tarjeta?.texto || '', filas: a.tarjeta?.filas || [], vence: new Date(a.vence).toISOString(),
    estado: quieta ? 'error' : a.estado === 'pendiente' && new Date(a.vence).getTime() <= ahora ? 'vencida' : a.estado, listos: a.viajes.length,
    resultado: quieta ? { texto: 'No se supo cómo terminó. Revisa el viaje en Manifiestos antes de volver a enviarlo.', filas: [] } : a.resultado || null };
}

// ── Enviar al RNDC ──
const PROBLEMA = (v) => {
  if (v.requiereManifiesto === false) return 'Es un soporte interno: no va al RNDC, se aprueba y sale por WhatsApp o correo';
  if (v.historico) return 'Es un viaje histórico: sus documentos se gestionaron fuera de la plataforma';
  if (v.manifiesto?.estado === 'aceptado' || ['manifestado', 'cumplido'].includes(v.estado)) return `Ya tiene el manifiesto ${v.manifiesto?.numero || ''} aceptado por el RNDC`;
  if (v.estado === 'anulado' || anuladoRndc(v)) return 'Tiene un documento anulado: se expide de nuevo desde la pestaña «Anulados» de Manifiestos';
  if (!listoParaManifiesto(v)) return 'Falta reportarlo por WhatsApp en Viajes para que pase a «Por enviar»';
  return '';
};
export async function prepararExpedicion(c, a) {
  const { empresa } = c; const lista = numeros(a.viajes);
  if (!lista.length && a.todos_los_por_enviar !== true) return { dato: { error: 'Falta el número del viaje. Pregúntalo, o búscalo primero con buscar_operaciones.' } };
  const viajes = await cargar(empresa, lista.length ? { numero: { $in: lista } } : POR_ENVIAR);
  if (!viajes.length) return { total: 0, dato: { error: lista.length ? 'No existe un viaje con ese número' : 'No hay viajes por enviar' } };
  if (viajes.length > MAXIMO) return { total: 0, dato: { error: `Son más de ${MAXIMO} viajes: desde el chat se envían máximo ${MAXIMO} a la vez. Que los envíe desde Manifiestos o indique cuáles.` } };
  // Todos son soportes internos: lo que corresponde es aprobarlos
  if (viajes.every((v) => v.requiereManifiesto === false)) return prepararAprobacion(c, { viajes: viajes.map((v) => v.numero) });
  const s = await claveRndc.estado(empresa);
  if (!s.guardada) return { total: 0, aviso: 'Para enviar desde el chat, la empresa debe tener guardada la contraseña del RNDC en Configuración.', dato: { error: s.invalida ? 'El RNDC rechazó la contraseña guardada: el administrador debe actualizarla en Configuración' : 'La empresa no tiene guardada la contraseña del RNDC. Se envía desde Manifiestos, o el administrador la guarda en Configuración' } };
  const filas = [];
  for (const v of viajes) {
    const f = filaDe(v); f.impide = PROBLEMA(v);
    if (!f.impide) {
      const r = await revisarViaje(empresa, v._id, { conIa: false });
      // Un rechazo anterior no impide volver a intentarlo, pero se muestra: puede que ya se haya corregido
      const impiden = r.hallazgos.filter((x) => x.nivel === 'error' && x.mensajeRndc === undefined);
      f.avisos = r.hallazgos.filter((x) => (x.nivel === 'alerta' || (x.nivel === 'error' && x.mensajeRndc !== undefined))).slice(0, 5).map((x) => ({ titulo: x.titulo, detalle: txt(x.detalle).slice(0, 300) }));
      // SOAT y técnico-mecánica sin confirmar: el envío los exige, igual que en Manifiestos
      const papeles = r.hallazgos.filter((x) => x.nivel === 'alerta' && x.fuente === 'regla' && ['soat', 'rtm', 'omisiones'].includes(x.codigo));
      if (impiden.length) f.impide = impiden.slice(0, 3).map((x) => `${x.titulo}: ${txt(x.detalle).slice(0, 220)}`).join(' ');
      else if (papeles.length) f.impide = `${papeles.map((x) => x.titulo).join(' y ')}. Ábrelo en Manifiestos y marca la casilla de confirmación antes de enviarlo.`;
      if (r.placaSinConsultar && !f.impide) f.avisos.push({ titulo: 'La placa se consulta en el RNA al enviar', detalle: 'Si el RNA la reporta con un bloqueo, el viaje no se envía y no gasta numeración.' });
    }
    filas.push(f);
  }
  const n = filas.filter((f) => !f.impide).length;
  return proponer(c, { tipo: 'expedir', viajes, filas, titulo: n ? `Enviar al RNDC ${n === 1 ? `el viaje ${filas.find((f) => !f.impide).numero}` : `${n} viajes`}` : 'No se puede enviar todavía', texto: 'Se expiden la remesa y el manifiesto. Es un envío real y queda a tu nombre.' });
}

// ── Reenviar un documento ──
export async function prepararReenvio(c, a) {
  const { empresa } = c; const [numero] = numeros(a.viaje);
  if (!numero) return { dato: { error: 'Falta el número del viaje' } };
  const [v] = await cargar(empresa, { numero }, 1);
  if (!v) return { total: 0, dato: { error: 'No existe un viaje con ese número' } };
  const canal = a.canal === 'correo' ? 'correo' : 'whatsapp'; const para = canal === 'correo' || a.para === 'cliente' ? 'cliente' : 'conductor';
  const f = filaDe(v); const manifiesto = v.manifiesto?.estado === 'aceptado' && v.remesa?.estado === 'aceptado'; const soporte = !manifiesto && !!v.soporteInterno?.mc && v.soporteInterno.estado !== 'anulado';
  let destino = '';
  if (!manifiesto && !soporte) f.impide = 'Todavía no tiene un manifiesto aceptado ni un soporte interno vigente para enviar';
  else if (canal === 'correo') {
    const cl = await Cliente.findOne({ empresa, _id: v.cliente?._id }).select('envios').lean();
    if (!cl?.envios?.activo || !cl.envios.destinatarios?.length) f.impide = 'El cliente no tiene activado el envío por correo o no tiene destinatarios (Configuración → Correo)';
    else destino = cl.envios.destinatarios.join(', ');
  } else {
    const e = await Empresa.findById(empresa).select('whatsapp.activo').lean();
    if (!e?.whatsapp?.activo) f.impide = 'WhatsApp está desactivado para esta empresa (Configuración → WhatsApp)';
    else if (para === 'conductor') {
      if (whatsapp.conductorListo(v.conductor)) destino = `${f.conductor} · ${v.conductor.celular}`;
      else f.impide = !v.conductor ? 'El viaje no tiene conductor' : !whatsapp.celularWhatsapp(v.conductor.celular) ? 'El conductor no tiene un celular válido: complétalo en Manifiestos' : 'El conductor no ha autorizado los mensajes de WhatsApp: complétalo en Manifiestos';
    } else {
      const cl = await Cliente.findOne({ empresa, _id: v.cliente?._id }).select('whatsappManifiestos').lean(); const ns = whatsapp.numerosActivos(cl);
      if (!ns.length) f.impide = 'El cliente no tiene números de WhatsApp activos para manifiestos (Clientes)';
      else if (!await whatsapp.plantillaClienteDe(empresa)) f.impide = 'Falta la plantilla de WhatsApp para clientes (Configuración → WhatsApp)';
      else destino = ns.map((x) => [x.nombre, x.telefono].filter(Boolean).join(' ')).join(', ');
    }
  }
  const doc = manifiesto ? `manifiesto ${v.manifiesto.numero}` : `soporte interno ${v.soporteInterno?.mc || ''}`.trim();
  return proponer(c, { tipo: 'reenviar', canal, para, viajes: [v], filas: [f], titulo: f.impide ? 'No se puede enviar todavía' : `Enviar el ${doc} por ${canal === 'correo' ? 'correo' : 'WhatsApp'}`, texto: destino ? `Le llega al ${para}: ${destino}` : '' });
}

// ── Aprobar los envíos pendientes de los soportes internos ──
export async function prepararAprobacion(c, a) {
  const { empresa } = c; const lista = numeros(a.viajes); const f = { empresa, estado: 'por_aprobar' };
  const [wa, co] = await Promise.all([EnvioWhatsapp.find(f).select('viaje para').lean(), EnvioCorreo.find(f).select('viaje').lean()]);
  const ids = [...wa, ...co].map((x) => x.viaje);
  const viajes = await cargar(empresa, lista.length ? { numero: { $in: lista } } : { _id: { $in: ids }, requiereManifiesto: false, estado: { $ne: 'anulado' }, 'soporteInterno.estado': { $ne: 'anulado' } });
  if (!viajes.length) return { total: 0, dato: { total: 0, nota: lista.length ? 'No existe un viaje con ese número' : 'No hay soportes internos pendientes de aprobar. Está todo al día.' } };
  if (viajes.length > MAXIMO) viajes.length = MAXIMO;
  const filas = viajes.map((v) => {
    const x = filaDe(v); const id = String(v._id); const mios = wa.filter((e) => String(e.viaje) === id); const correos = co.filter((e) => String(e.viaje) === id).length;
    const alConductor = mios.some((e) => e.para !== 'cliente');
    if (v.estado === 'anulado' || v.soporteInterno?.estado === 'anulado') x.impide = 'El soporte está anulado';
    else if (!mios.length && !correos) x.impide = 'No tiene envíos por aprobar';
    else if (alConductor && !whatsapp.conductorListo(v.conductor)) x.impide = !whatsapp.celularWhatsapp(v.conductor?.celular) ? 'Falta el celular del conductor: pulsa «Completar» en Manifiestos' : 'Falta la autorización de WhatsApp del conductor: pulsa «Completar» en Manifiestos';
    x.documento = v.requiereManifiesto === false ? v.soporteInterno?.mc || '' : v.manifiesto?.numero || '';
    x.envios = [alConductor && 'WhatsApp al conductor', mios.some((e) => e.para === 'cliente') && 'WhatsApp al cliente', correos && 'correo al cliente'].filter(Boolean).join(', ');
    return x;
  });
  const n = filas.filter((x) => !x.impide).length; const internos = viajes.every((v) => v.requiereManifiesto === false);
  return proponer(c, { tipo: 'aprobar', viajes, filas, titulo: n ? `Aprobar y enviar ${internos ? plural(n, 'soporte interno', 'soportes internos') : plural(n, 'envío', 'envíos')}` : 'No se puede aprobar todavía', texto: internos ? 'Salen por WhatsApp y correo. Los soportes internos no se reportan al RNDC.' : 'Salen por WhatsApp y correo.' });
}

// ── Confirmar, cancelar y consultar ──
const mia = (req, id) => {
  if (!mongoose.isValidObjectId(id)) throw new ErrorHttp(404, 'Esa acción no existe');
  return { empresa: req.empresaId, usuario: req.usuario._id, _id: id };
};
export async function consultar(req, id) {
  const a = await AccionAsistente.findOne(mia(req, id)).lean(); if (!a) throw new ErrorHttp(404, 'Esa acción no existe');
  return deAccion(a);
}
export async function cancelar(req, id) {
  const a = await AccionAsistente.findOneAndUpdate({ ...mia(req, id), estado: 'pendiente' }, { $set: { estado: 'cancelada', terminadaEn: new Date() } }, { returnDocument: 'after' }).lean();
  if (a) await auditar(req, 'asistente_cancelar', { entidad: 'Asistente', entidadId: id, detalle: { origen: ORIGEN, tipo: a.tipo, viajes: a.tarjeta.filas.filter((f) => !f.impide).map((f) => f.numero) } });
  return a ? deAccion(a) : consultar(req, id);
}

/** Empieza a ejecutar y responde de una vez: el RNDC puede tardar varios minutos. La página consulta el avance. */
export async function confirmar(req, id, { esperar = false } = {}) {
  const filtro = mia(req, id);
  // Un solo uso: de dos clics (o dos pestañas) solo uno pasa de «pendiente» a «ejecutando»
  const a = await AccionAsistente.findOneAndUpdate({ ...filtro, estado: 'pendiente', vence: { $gt: new Date() } }, { $set: { estado: 'ejecutando', confirmadaEn: new Date() } }, { returnDocument: 'after' }).lean();
  if (!a) return consultar(req, id);
  // Lo necesario de la petición: el trabajo sigue después de responder
  const quien = { empresaId: req.empresaId, usuario: { _id: req.usuario._id, nombre: req.usuario.nombre, rol: req.usuario.rol }, ip: req.ip };
  await auditar(quien, 'asistente_confirmar', { entidad: 'Asistente', entidadId: id, detalle: { origen: ORIGEN, tipo: a.tipo, canal: a.canal, para: a.para, viajes: a.tarjeta.filas.filter((f) => !f.impide).map((f) => f.numero) } });
  const trabajo = ejecutar(quien, a).then((r) => ['lista', r], (e) => {
    if (!e?.status) console.error('Acción del asistente:', e?.message);
    return ['error', { texto: e?.status ? e.message : 'No se pudo completar. Revisa el viaje en Manifiestos antes de volver a intentarlo.', filas: [] }];
  }).then(async ([estado, resultado]) => {
    await AccionAsistente.updateOne({ empresa: a.empresa, _id: a._id }, { $set: { estado: resultado.filas.length && resultado.filas.every((f) => !f.ok) ? 'error' : estado, resultado, terminadaEn: new Date() } });
    // Las pantallas abiertas de la empresa se actualizan solas, como con cualquier otro envío
    for (const recurso of ['rndc', 'viajes', 'whatsapp', 'correo']) publicar(quien.empresaId, { recurso, ruta: `/${recurso}`, metodo: 'POST', origen: '' });
  }).catch((e) => console.error('Acción del asistente:', e.message));
  if (esperar) await trabajo;
  return consultar(req, id);
}

async function ejecutar(req, a) {
  const viajes = await cargar(a.empresa, { _id: { $in: a.viajes } }); const porId = new Map(viajes.map((v) => [String(v._id), v]));
  if (a.viajes.some((id, i) => !porId.has(String(id)) || huella(porId.get(String(id))) !== a.huellas[i])) throw new ErrorHttp(409, 'Los datos del viaje cambiaron desde que se preparó el envío. No se envió nada: pídemelo otra vez para revisarlo de nuevo.');
  const numero = (id) => porId.get(String(id))?.numero;
  if (a.tipo === 'expedir') return expedir(req, a, numero);
  if (a.tipo === 'reenviar') return reenviar(req, a, viajes[0]);
  return aprobar(req, a, viajes);
}

async function expedir(req, a, numero) {
  const e = await Empresa.findById(a.empresa).select('rndc.usuario').lean();
  const lista = await expedirLote(req, a.viajes.map(String), await claveRndc.usar(a.empresa, e?.rndc?.usuario), { origen: ORIGEN });
  if (claveRndc.mensajesDeError(lista).some((m) => claveRndc.RECHAZO_CLAVE.test(m))) await claveRndc.invalidar(a.empresa).then((x) => x.modifiedCount && auditar(req, 'clave_rndc_rechazada'));
  const filas = a.viajes.map((id) => {
    const x = lista.find((y) => String(y.viaje) === String(id)); const f = { id: String(id), numero: numero(id), ok: false, texto: 'No se envió' };
    if (!x) return f;
    if (x.manifiesto?.estado === 'aceptado') return { ...f, ok: true, texto: `Manifiesto ${x.manifiesto.numero} aceptado`, radicado: x.manifiesto.radicado || '', pdf: { texto: 'Manifiesto', url: `/reportes/manifiesto/${id}`, nombre: `Manifiesto_${x.manifiesto.numero}` } };
    if (x.error) return { ...f, texto: [x.error, ...(x.detalles || [])].join('. ').slice(0, 500) };
    const malo = [['manifiesto', 'El manifiesto'], ['remesa', 'La remesa']].find(([d]) => x[d] && x[d].estado !== 'aceptado');
    return { ...f, texto: malo ? `${malo[1]} no fue aceptad${malo[0] === 'remesa' ? 'a' : 'o'}: ${txt(x[malo[0]].mensaje) || 'el RNDC no dio el motivo'}`.slice(0, 500) : f.texto };
  });
  const bien = filas.filter((f) => f.ok).length;
  return { filas, texto: bien === filas.length ? (bien === 1 ? 'El RNDC aceptó la remesa y el manifiesto.' : `El RNDC aceptó los ${bien} viajes.`) : bien ? `El RNDC aceptó ${bien} de ${filas.length}. Revisa los demás en Manifiestos.` : 'No quedó expedido. Revísalo en Manifiestos.' };
}

const BIEN = new Set(['enviado', 'entregado', 'leido', 'pendiente', 'enviando']);
async function reenviar(req, a, v) {
  const op = { origen: 'manual', usuario: req.usuario._id }; const de = { entidad: 'Viaje', entidadId: String(v._id) }; let l;
  if (a.canal === 'correo') {
    l = await correo.programarEnvios(a.empresa, v._id, op);
    if (!l.length) throw new ErrorHttp(400, 'El cliente no tiene activado el envío por correo o no tiene destinatarios (Configuración → Correo)');
    await auditar(req, 'enviar_correo_manual', { ...de, detalle: { origen: ORIGEN, envios: l.map((x) => ({ tipo: x.tipo, estado: x.estado })) } });
  } else if (a.para === 'cliente') {
    l = await whatsapp.prepararEnviosCliente(a.empresa, v._id, op);
    await auditar(req, 'enviar_whatsapp_cliente', { ...de, detalle: { origen: ORIGEN, numeros: l.length, estados: l.map((x) => x.estado) } });
  } else {
    const x = await whatsapp.prepararEnvio(a.empresa, v._id, op); l = [x];
    await auditar(req, 'enviar_whatsapp_manual', { ...de, detalle: { origen: ORIGEN, estado: x?.estado } });
  }
  const malos = l.filter((x) => !BIEN.has(x?.estado)); const medio = a.canal === 'correo' ? 'correo' : 'WhatsApp';
  return { texto: malos.length ? `No salió por ${medio}.` : `Salió por ${medio}.`, filas: [{ id: String(v._id), numero: v.numero, ok: !malos.length, texto: malos.length ? txt(malos[0]?.error) || 'No se pudo enviar' : `Enviado al ${a.para}` }] };
}

async function aprobar(req, a, viajes) {
  const ids = a.viajes.map(String); const u = req.usuario._id;
  const w = await whatsapp.aprobarEnvios(a.empresa, ids, u);
  await auditar(req, 'aprobar_whatsapp', { detalle: { origen: ORIGEN, viajes: ids.length, aprobados: w.aprobados } });
  const c = await correo.aprobarEnvios(a.empresa, ids, u);
  await auditar(req, 'aprobar_correos', { detalle: { origen: ORIGEN, viajes: ids.length, aprobados: c.aprobados } });
  // El resultado de cada viaje sale de cómo quedaron sus envíos, no de lo que se intentó
  const f = { empresa: a.empresa, viaje: { $in: a.viajes }, updatedAt: { $gte: new Date(new Date(a.confirmadaEn).getTime() - 1000) } };
  const quedo = (await Promise.all([EnvioWhatsapp.find(f).select('viaje estado error').lean(), EnvioCorreo.find(f).select('viaje estado error').lean()])).flat().filter((x) => x.estado !== 'descartado');
  const filas = viajes.map((v) => {
    const mios = quedo.filter((x) => String(x.viaje) === String(v._id)); const malo = mios.find((x) => !BIEN.has(x.estado));
    return { id: String(v._id), numero: v.numero, ok: mios.length > 0 && !malo, texto: malo ? txt(malo.error) || 'Quedó sin enviar' : mios.length ? 'Aprobado y enviado' : 'No tenía envíos por aprobar' };
  });
  const bien = filas.filter((x) => x.ok).length;
  return { filas, texto: bien === filas.length ? `Listo: ${bien === 1 ? 'salió 1' : `salieron ${bien}`}.` : bien ? `Salieron ${bien} de ${filas.length}. Revisa los demás en Manifiestos.` : 'No salió ninguno. Revísalos en Manifiestos.' };
}
