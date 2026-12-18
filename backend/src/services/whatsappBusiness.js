// WhatsApp Business (Cloud API de Meta): manifiesto al conductor. Por defecto sale del número de Translogística,
// con el nombre de la empresa en el mensaje; la empresa que quiera registra su propia cuenta y número.
// Igual que los correos: al aceptarse el manifiesto queda «por aprobar» y solo sale con la confirmación de una persona.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Cliente, Empresa, EnvioWhatsapp, MensajeWhatsapp, PlataformaWhatsapp, Tercero, Viaje } from '../models/index.js';
import { publicar } from './eventos.js';
import { descifrar } from '../utils/cifrado.js';
import { txt } from '../utils/texto.js';
import { datosManifiesto, manifiestoPdf, nombreArchivo } from './reportes/manifiesto.js';
import { soporteInterno } from './gestion/soporteInterno.js';
import { resolverConductor } from './gestion/conductorViaje.js';
import { soporteExpedido } from './documentos/expedidos.js';
import { errorClaro, causaDeCodigo } from './erroresWhatsapp.js';

// Error de un envío con su causa (para explicar y corregir en la ventana de errores)
class ErrorEnvio extends Error { constructor(mensaje, causa) { super(mensaje); this.causa = causa; } }

const urlGraph = () => (process.env.WHATSAPP_GRAPH_URL || 'https://graph.facebook.com/v23.0').replace(/\/$/, '');
// Meta puede avisar en desorden: el estado nunca retrocede
const ORDEN = { enviado: 1, entregado: 2, leido: 3 };
const ESTADO_META = { sent: 'enviado', delivered: 'entregado', read: 'leido' };

// Celular colombiano en el formato de WhatsApp (57 + 10 dígitos); vacío si no es válido
export function celularWhatsapp(numero) {
  const d = String(numero || '').replace(/\D/g, '');
  if (/^3\d{9}$/.test(d)) return `57${d}`;
  if (/^573\d{9}$/.test(d)) return d;
  return '';
}

export const plataformaLista = (p) => !!(p?.activo && p.phoneNumberId && p.tokenCifrado);
export const cuentaPlataforma = () => PlataformaWhatsapp.findOne({ clave: 'whatsapp' }).select('+tokenCifrado +appSecretCifrado +webhookToken').lean();

// La cuenta con la que sale el mensaje: la propia de la empresa o la de Translogística
async function cuentaWhatsapp(empresaId) {
  const e = await Empresa.findById(empresaId).select('+whatsapp.tokenCifrado').lean();
  const w = e?.whatsapp || {};
  const sinCuenta = (m) => { const err = new Error(m); err.sinCuenta = true; return err; };
  if (!w.activo) throw sinCuenta('WhatsApp está desactivado para esta empresa (Configuración → WhatsApp)');
  if (w.modo === 'propia') {
    if (!w.phoneNumberId || !w.tokenCifrado) throw sinCuenta('Falta la cuenta propia de WhatsApp de la empresa (Configuración → WhatsApp)');
    return { empresa: e, cuenta: w, token: descifrar(w.tokenCifrado), tipo: 'propia' };
  }
  const p = await cuentaPlataforma();
  if (!plataformaLista(p)) throw sinCuenta('La cuenta de WhatsApp de Translogística todavía no está disponible');
  return { empresa: e, cuenta: p, token: descifrar(p.tokenCifrado), tipo: 'plataforma' };
}

async function llamarMeta(ruta, token, opciones = {}) {
  const r = await fetch(`${urlGraph()}/${ruta}`, { ...opciones, headers: { Authorization: `Bearer ${token}`, ...(opciones.headers || {}) }, signal: AbortSignal.timeout(30000) });
  const cuerpo = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = cuerpo?.error || {};
    const err = new Error(errorClaro(e.code, e.error_data?.details || e.message || `Meta respondió ${r.status}`));
    err.codigoMeta = e.code;
    throw err;
  }
  return cuerpo;
}

// Comprueba la cuenta sin enviar ningún mensaje
export const probarCuenta = async (empresaId) => probarDatos(await cuentaWhatsapp(empresaId));
export async function probarPlataforma() {
  const p = await cuentaPlataforma();
  if (!plataformaLista(p)) throw new Error('Active la cuenta e indique el identificador del número y el token');
  return probarDatos({ cuenta: p, token: descifrar(p.tokenCifrado) });
}
// Nombre visible del número: mientras Meta no lo aprueba, los mensajes se aceptan pero no se entregan
const NOMBRE_ESTADO = { APPROVED: 'aprobado', AVAILABLE_WITHOUT_REVIEW: 'aprobado', PENDING_REVIEW: 'en revisión', DECLINED: 'rechazado', EXPIRED: 'vencido', NONE: 'sin nombre' };
async function probarDatos({ cuenta, token }) {
  const r = await llamarMeta(`${cuenta.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,name_status,status`, token);
  // Sin esta suscripción Meta no avisa a la plataforma si el mensaje se entregó, se leyó o falló
  let suscrito = false, avisoSuscripcion = '';
  if (cuenta.wabaId) {
    try { suscrito = !!(await llamarMeta(`${cuenta.wabaId}/subscribed_apps`, token, { method: 'POST' })).success; }
    catch (e) { avisoSuscripcion = `No se pudo suscribir la cuenta a los avisos de entrega: ${e.message}`; }
  } else avisoSuscripcion = 'Falta el identificador de la cuenta (WABA ID): sin él no llegan los avisos de entrega';
  return { ok: true, numero: r.display_phone_number, nombre: r.verified_name, calidad: r.quality_rating,
    estadoNombre: NOMBRE_ESTADO[r.name_status] || (r.name_status ? String(r.name_status).toLowerCase() : ''), estadoNumero: r.status || '', suscrito, avisoSuscripcion };
}

async function subirPdf(cuenta, token, pdf, nombre) {
  const f = new FormData();
  f.append('messaging_product', 'whatsapp');
  f.append('type', 'application/pdf');
  f.append('file', new Blob([pdf], { type: 'application/pdf' }), nombre);
  return (await llamarMeta(`${cuenta.phoneNumberId}/media`, token, { method: 'POST', body: f })).id;
}

// Los valores de una plantilla no admiten saltos de línea ni pueden ir vacíos
const valor = (v) => ({ type: 'text', text: txt(v).replace(/\s+/g, ' ').trim().slice(0, 300) || '-' });

function mensajePlantilla(cuenta, para, mediaId, nombre, d, conductor, empresa) {
  return { messaging_product: 'whatsapp', to: para, type: 'template', template: {
    name: cuenta.plantilla, language: { code: cuenta.idioma },
    components: [
      { type: 'header', parameters: [{ type: 'document', document: { id: mediaId, filename: nombre } }] },
      // Orden de las variables {{1}} a {{8}} de la plantilla aprobada en Meta
      { type: 'body', parameters: [txt(conductor.nombres).split(/\s+/)[0] || d.condNom, empresa.nombre, d.numero, d.placa, d.origen, d.destino, d.remesa, empresa.nombre].map(valor) },
    ] } };
}

// Documento que se le envía al conductor: el manifiesto aceptado por el RNDC o, en los viajes sin RNDC,
// el soporte interno (MC/RC) mientras no esté anulado
function documentoVigente(v) {
  if (v?.manifiesto?.estado === 'aceptado' && v.manifiesto.numero) return { tipo: 'manifiesto', documento: v.manifiesto.numero };
  const s = v?.soporteInterno;
  if (s?.mc && s.estado !== 'anulado') return { tipo: 'soporte', documento: s.mc };
  return null;
}

// Envía un manifiesto (o soporte interno) ya aprobado. Se revisa de nuevo: pudo anularse o cambiar el conductor mientras esperaba.
export async function procesarEnvio(empresaId, envioId, { forzar = false } = {}) {
  // Al cliente se envía por grupos (como el correo)
  if (await EnvioWhatsapp.exists({ empresa: empresaId, _id: envioId, para: 'cliente' })) return reintentarGrupoCliente(empresaId, envioId);
  const r = await EnvioWhatsapp.findOneAndUpdate({ empresa: empresaId, _id: envioId, tipo: { $ne: 'bodega' }, para: { $ne: 'cliente' }, estado: { $in: ['pendiente', 'error'] } },
    { $set: { estado: 'enviando', error: '', causa: '' }, $inc: { intentos: 1 } }, { new: true }).lean();
  if (!r) return null;
  const terminar = async (set) => (await EnvioWhatsapp.findOneAndUpdate({ empresa: empresaId, _id: envioId }, { $set: set }, { new: true }).lean());
  try {
    const v = await Viaje.findOne({ empresa: empresaId, _id: r.viaje }).select('conductor conductorNombre placa manifiesto soporteInterno').lean();
    const doc = documentoVigente(v);
    if (!doc || doc.documento !== r.documento) {
      return await terminar({ estado: 'descartado', causa: 'no_vigente', error: `${r.tipo === 'soporte' ? 'El soporte interno' : 'El manifiesto'} ya no está vigente: no se envió` });
    }
    const idConductor = await resolverConductor(empresaId, v);
    const conductor = idConductor && await Tercero.findOne({ empresa: empresaId, _id: idConductor }).select('nombres celular whatsappAutorizado whatsappFallo').lean();
    if (!conductor) throw new ErrorEnvio(v.conductorNombre ? `No se encontró a «${v.conductorNombre}» en Conductores y terceros: edite el viaje y elija el conductor` : 'El viaje no tiene conductor', 'sin_conductor');
    if (!conductor.whatsappAutorizado) throw new ErrorEnvio('El conductor no ha autorizado recibir mensajes por WhatsApp (Conductores y terceros)', 'sin_autorizacion');
    const para = celularWhatsapp(conductor.celular);
    if (!para) throw new ErrorEnvio('El conductor no tiene un celular válido de 10 dígitos (Conductores y terceros)', 'celular_invalido');
    // Ese mismo celular ya falló por no tener WhatsApp activo: no se vuelve a intentar solo (Meta lo rechazaría igual)
    if (!forzar && conductor.whatsappFallo?.telefono === para) {
      const dia = new Date(conductor.whatsappFallo.en || Date.now()).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' });
      throw new ErrorEnvio(`WhatsApp ya no pudo entregar a ${para} el ${dia} (sin WhatsApp activo o términos sin aceptar). Confirme el número con el conductor y reintente`, 'no_entregado');
    }
    const { empresa, cuenta, token, tipo } = await cuentaWhatsapp(empresaId);
    let d, pdf, nombre;
    if (doc.tipo === 'soporte') {
      // Mismos datos de la plantilla (MC como manifiesto y RC como remesa) y el PDF tal como quedó expedido
      d = await soporteInterno(empresa, r.viaje, { asignar: false });
      const s = await soporteExpedido(empresa, r.viaje);
      pdf = s.buffer; nombre = s.nombre;
    } else {
      d = await datosManifiesto(empresa, r.viaje);
      nombre = nombreArchivo(d); pdf = await manifiestoPdf(d);
    }
    const mediaId = await subirPdf(cuenta, token, pdf, nombre);
    const res = await llamarMeta(`${cuenta.phoneNumberId}/messages`, token, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mensajePlantilla(cuenta, para, mediaId, nombre, d, conductor, empresa)) });
    return await terminar({ estado: 'enviado', tipo: doc.tipo, cuenta: tipo, conductor: conductor._id, telefono: para, idMensaje: res.messages?.[0]?.id || '', enviadoEn: new Date(), error: '', causa: '' });
  } catch (e) {
    return await terminar({ estado: 'error', error: String(e.message).slice(0, 500), causa: e.causa || (e.codigoMeta ? causaDeCodigo(e.codigoMeta) : 'meta') });
  }
}

// ── Manifiesto o soporte interno al cliente (números de WhatsApp de Clientes → WhatsApp de manifiestos) ──
// Va el manifiesto aceptado por el RNDC o, en los viajes sin RNDC, el soporte interno vigente; y solo con la plantilla
// del cliente configurada: mientras el campo esté vacío no se crea ningún envío al cliente.
// El soporte tiene su propia plantilla (la del manifiesto dice «expedidos en el RNDC»). Mientras Meta no la apruebe,
// sale con la del manifiesto; cuando la apruebe se usa sola, sin configurar nada.
export const PLANTILLA_SOPORTE = 'soporte_cliente';
const SIN_PLANTILLA = [132001, 132015, 132016];   // no existe o sin aprobar · pausada · desactivada
export async function plantillaClienteDe(empresaId) {
  const e = await Empresa.findById(empresaId).select('whatsapp.activo whatsapp.modo whatsapp.plantillaCliente').lean();
  if (!e?.whatsapp?.activo) return '';
  if (e.whatsapp.modo === 'propia') return txt(e.whatsapp.plantillaCliente);
  return txt((await PlataformaWhatsapp.findOne({ clave: 'whatsapp' }).select('plantillaCliente').lean())?.plantillaCliente);
}
// Números activos y válidos del cliente (sin repetir)
export function numerosActivos(cliente) {
  const vistos = new Set();
  return (cliente?.whatsappManifiestos || []).filter((n) => n.activo !== false).map((n) => ({ nombre: txt(n.nombre), telefono: celularWhatsapp(n.numero) }))
    .filter((n) => n.telefono && !vistos.has(n.telefono) && vistos.add(n.telefono));
}

// «el manifiesto de carga» o, en una tanda de varios, «el manifiesto de carga 2 de 5» ({{2}} de la plantilla)
export const cualManifiesto = (i, n, tipo = 'manifiesto') => `el ${tipo === 'soporte' ? 'soporte' : 'manifiesto'} de carga${n > 1 ? ` ${i} de ${n}` : ''}`;
export const manifiestoConPlaca = (d) => `${txt(d.numero)}${d.placa ? ` (${txt(d.placa)})` : ''}`;

function mensajePlantillaCliente(plantilla, idioma, para, mediaId, nombre, empresa, d, cual) {
  const parametro = (t, max) => ({ type: 'text', text: txt(t).replace(/\s+/g, ' ').trim().slice(0, max) || '-' });
  return { messaging_product: 'whatsapp', to: para, type: 'template', template: {
    name: plantilla, language: { code: idioma },
    components: [
      { type: 'header', parameters: [{ type: 'document', document: { id: mediaId, filename: nombre } }] },
      // {{1}} empresa · {{2}} cuál («el manifiesto de carga 2 de 5») · {{3}} número y placa (plantilla «manifiesto_cliente»)
      { type: 'body', parameters: [parametro(empresa.nombre, 100), parametro(cual, 60), parametro(manifiestoConPlaca(d), 120)] },
    ] } };
}

// Errores que no dependen de un manifiesto en particular: si pasan, no tiene sentido seguir con los demás de la tanda
const ERROR_DE_CUENTA = ['plantilla', 'cuenta', 'no_entregado', 'rechazo_conductor', 'celular_invalido'];

/**
 * Los manifiestos pendientes de un cliente para un número salen juntos, uno tras otro: cada manifiesto en su propio
 * mensaje con su propio PDF (WhatsApp admite un documento por mensaje de plantilla). 5 pendientes → 5 PDF seguidos.
 */
export async function enviarGrupoWhatsappCliente(empresaId, clienteId, telefono) {
  const grupo = new mongoose.Types.ObjectId();
  const base = { empresa: empresaId, para: 'cliente', cliente: clienteId, telefono };
  const r = await EnvioWhatsapp.updateMany({ ...base, estado: 'pendiente' }, { $set: { estado: 'enviando', grupo, error: '', causa: '' }, $inc: { intentos: 1 } });
  if (!r.modifiedCount) return null;
  const envios = await EnvioWhatsapp.find({ empresa: empresaId, grupo }).sort({ documento: 1 }).lean();
  const marcar = (ids, set) => EnvioWhatsapp.updateMany({ empresa: empresaId, _id: { $in: ids } }, { $set: set });
  // Lo que ya no está vigente (anulado o reemplazado) no va en el grupo
  const viajes = new Map((await Viaje.find({ empresa: empresaId, _id: { $in: envios.map((e) => e.viaje) } }).select('manifiesto soporteInterno').lean()).map((v) => [String(v._id), v]));
  const vigentes = []; const vencidos = [];
  for (const e of envios) {
    const doc = documentoVigente(viajes.get(String(e.viaje)));
    (doc && doc.tipo === (e.tipo || 'manifiesto') && doc.documento === e.documento ? vigentes : vencidos).push(e);
  }
  if (vencidos.length) await marcar(vencidos.map((e) => e._id), { estado: 'descartado', causa: 'no_vigente', error: 'El documento ya no está vigente: no se envió' });
  if (!vigentes.length) return { grupo, cantidad: 0, estado: 'descartado' };
  const ids = vigentes.map((e) => e._id);
  const fallo = (e) => ({ causa: e.causa || (e.codigoMeta ? causaDeCodigo(e.codigoMeta) : 'meta'), error: String(e.message).slice(0, 500) });
  let cuentaW; let plantilla;
  try {
    // El número pudo apagarse o quitarse en Clientes mientras esperaba
    const c = await Cliente.findOne({ empresa: empresaId, _id: clienteId }).select('nombre whatsappManifiestos').lean();
    if (!numerosActivos(c).some((n) => n.telefono === telefono)) {
      await marcar(ids, { estado: 'descartado', causa: 'numero_inactivo', error: `El número ${telefono} ya no está activo en el cliente${c ? ` ${c.nombre}` : ''}: no se envió` });
      return { grupo, cantidad: ids.length, estado: 'descartado' };
    }
    plantilla = await plantillaClienteDe(empresaId);
    if (!plantilla) throw new ErrorEnvio('Falta la plantilla de WhatsApp para clientes (Configuración → WhatsApp)', 'plantilla');
    cuentaW = await cuentaWhatsapp(empresaId);
  } catch (e) {
    const f = fallo(e);
    await marcar(ids, { estado: 'error', ...f });
    return { grupo, cantidad: ids.length, enviados: 0, estado: 'error', ...f };
  }
  const { empresa, cuenta, token, tipo } = cuentaW;
  let enviados = 0; let ultimoError = null; let sinPlantillaSoporte = false;
  // En una tanda con manifiestos y soportes, cada clase lleva su propia cuenta («1 de 2»)
  const total = (t) => vigentes.filter((x) => (x.tipo || 'manifiesto') === t).length; const van = { manifiesto: 0, soporte: 0 };
  for (let i = 0; i < vigentes.length; i++) {
    const e = vigentes[i];
    try {
      const clase = e.tipo === 'soporte' ? 'soporte' : 'manifiesto';
      const cual = cualManifiesto(++van[clase], total(clase), clase);
      let d; let nombre; let pdf;
      if (clase === 'soporte') {
        d = await soporteInterno(empresa, e.viaje, { asignar: false });
        const s = await soporteExpedido(empresa, e.viaje);
        nombre = s.nombre; pdf = s.buffer;
      } else {
        d = await datosManifiesto(empresa, e.viaje);
        nombre = nombreArchivo(d); pdf = await manifiestoPdf(d);
      }
      const mediaId = await subirPdf(cuenta, token, pdf, nombre);
      const enviar = (p) => llamarMeta(`${cuenta.phoneNumberId}/messages`, token, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mensajePlantillaCliente(p, cuenta.idioma || 'es', telefono, mediaId, nombre, empresa, d, cual)) });
      let res;
      if (clase === 'soporte' && !sinPlantillaSoporte) {
        // Meta rechaza sin enviar nada si la plantilla del soporte aún no está aprobada: ahí sale con la del manifiesto
        res = await enviar(PLANTILLA_SOPORTE).catch((x) => {
          if (!SIN_PLANTILLA.includes(Number(x.codigoMeta))) throw x;
          sinPlantillaSoporte = true; return null;
        });
      }
      if (!res) res = await enviar(plantilla);
      await marcar([e._id], { estado: 'enviado', cuenta: tipo, idMensaje: res.messages?.[0]?.id || '', enviadoEn: new Date(), error: '', causa: '' });
      enviados++;
    } catch (x) {
      ultimoError = fallo(x);
      await marcar([e._id], { estado: 'error', ...ultimoError });
      // Un problema del número o de la cuenta afectaría igual a los siguientes: quedan con el mismo error, sin insistir
      if (ERROR_DE_CUENTA.includes(ultimoError.causa)) {
        const resto = vigentes.slice(i + 1).map((y) => y._id);
        if (resto.length) await marcar(resto, { estado: 'error', ...ultimoError });
        break;
      }
    }
  }
  const estado = enviados === vigentes.length ? 'enviado' : enviados ? 'parcial' : 'error';
  return { grupo, cantidad: vigentes.length, enviados, estado, ...(ultimoError || {}) };
}

// Reintento de un envío al cliente (ventana de errores o «Reintentar»): salen de nuevo los de su tanda que fallaron (los ya enviados no se repiten)
async function reintentarGrupoCliente(empresaId, envioId) {
  const e = await EnvioWhatsapp.findOne({ empresa: empresaId, _id: envioId, para: 'cliente' }).lean();
  if (!e || !['pendiente', 'error'].includes(e.estado)) return null;
  const mismos = e.grupo ? { $or: [{ _id: e._id }, { grupo: e.grupo }] } : { _id: e._id };
  await EnvioWhatsapp.updateMany({ empresa: empresaId, para: 'cliente', estado: { $in: ['pendiente', 'error'] }, ...mismos }, { $set: { estado: 'pendiente' } });
  await enviarGrupoWhatsappCliente(empresaId, e.cliente, e.telefono);
  return EnvioWhatsapp.findOne({ empresa: empresaId, _id: envioId }).lean();
}

/** Crea los envíos del manifiesto a los números activos del cliente del viaje. Automático: una vez por número y documento. */
/**
 * Envío manual al cliente de varios viajes a la vez: todos salen en una sola tanda por número
 * («el manifiesto de carga 1 de N», «2 de N»…), cada manifiesto con su PDF.
 */
export async function enviarVariosACliente(empresaId, viajes, { usuario = null } = {}) {
  const creados = []; const omitidos = [];
  for (const v of viajes) {
    try {
      // Lo que ya le llegó al cliente (ese manifiesto a ese número) no se vuelve a enviar
      const x = await prepararEnviosCliente(empresaId, v, { origen: 'manual', usuario, enviar: false, saltarEnviados: true });
      if (x.length) creados.push(...x); else omitidos.push({ viaje: String(v), motivo: 'ya enviado', yaEnviado: true });
    } catch (e) { omitidos.push({ viaje: String(v), motivo: e.message }); }
  }
  const grupos = new Map(creados.map((x) => [`${x.cliente}|${x.telefono}`, x]));
  for (const x of grupos.values()) await enviarGrupoWhatsappCliente(empresaId, x.cliente, x.telefono);
  const envios = await EnvioWhatsapp.find({ empresa: empresaId, _id: { $in: creados.map((x) => x._id) } }).lean();
  return { envios, omitidos };
}

export async function prepararEnviosCliente(empresaId, viajeId, { origen = 'automatico', usuario = null, enviar = true, saltarEnviados = false } = {}) {
  const plantilla = await plantillaClienteDe(empresaId);
  const v = await Viaje.findOne({ empresa: empresaId, _id: viajeId }).select('cliente manifiesto soporteInterno').lean();
  const doc = documentoVigente(v);
  const falla = (m, st = 409) => { const err = new Error(m); err.status = st; throw err; };
  if (!plantilla) { if (origen === 'automatico') return []; falla('El envío al cliente aún no está activo: falta la plantilla de WhatsApp para clientes (Configuración → WhatsApp)', 400); }
  if (!doc) { if (origen === 'automatico') return []; falla('Al cliente solo se envía el manifiesto aceptado por el RNDC o el soporte interno vigente'); }
  const c = v.cliente && await Cliente.findOne({ empresa: empresaId, _id: v.cliente }).select('whatsappManifiestos').lean();
  const numeros = numerosActivos(c);
  if (!numeros.length) { if (origen === 'automatico') return []; falla('Este cliente no tiene números de WhatsApp activos para manifiestos (Clientes → WhatsApp de manifiestos)'); }
  const e = await Empresa.findById(empresaId).select('whatsapp.modo').lean();
  if (origen === 'manual') await EnvioWhatsapp.updateMany({ empresa: empresaId, viaje: viajeId, para: 'cliente', estado: 'por_aprobar' }, { $set: { estado: 'descartado', error: 'Reemplazado por un envío manual' } });
  const creados = [];
  for (const n of numeros) {
    if (origen === 'automatico' && await EnvioWhatsapp.exists({ empresa: empresaId, viaje: viajeId, documento: doc.documento, para: 'cliente', telefono: n.telefono })) continue;
    // Envío de varios: si ese manifiesto ya le llegó (o está saliendo) a ese número, no se repite
    if (saltarEnviados && await EnvioWhatsapp.exists({ empresa: empresaId, viaje: viajeId, documento: doc.documento, para: 'cliente', telefono: n.telefono,
      estado: { $in: ['pendiente', 'enviando', 'enviado', 'entregado', 'leido'] } })) continue;
    creados.push(await EnvioWhatsapp.create({ empresa: empresaId, viaje: viajeId, para: 'cliente', cliente: v.cliente, destinatario: n.nombre, telefono: n.telefono,
      tipo: doc.tipo, documento: doc.documento, origen, usuario, cuenta: e?.whatsapp?.modo || 'plataforma', estado: origen === 'automatico' ? 'por_aprobar' : 'pendiente' }));
  }
  if (origen === 'automatico' || !enviar) return creados.map((x) => x.toObject());
  for (const n of numeros) await enviarGrupoWhatsappCliente(empresaId, v.cliente, n.telefono);
  return EnvioWhatsapp.find({ empresa: empresaId, _id: { $in: creados.map((x) => x._id) } }).lean();
}

// Al aceptarse el manifiesto (o numerarse el soporte interno) queda por aprobar; un envío manual sale de una vez.
// Lo automático también deja por aprobar el documento a los números del cliente; el envío manual es solo al conductor.
export async function prepararEnvio(empresaId, viajeId, { origen = 'automatico', usuario = null } = {}) {
  const e = await Empresa.findById(empresaId).select('whatsapp.activo whatsapp.modo').lean();
  if (!e?.whatsapp?.activo) {
    if (origen === 'automatico') return null;
    const err = new Error('WhatsApp está desactivado para esta empresa (Configuración → WhatsApp)'); err.status = 400; throw err;
  }
  const v = await Viaje.findOne({ empresa: empresaId, _id: viajeId }).select('conductor conductorNombre placa manifiesto soporteInterno').lean();
  const doc = documentoVigente(v);
  if (!doc) { const err = new Error('Solo se envía el manifiesto aceptado por el RNDC o el soporte interno vigente'); err.status = 409; throw err; }
  const { tipo, documento } = doc;
  if (origen === 'automatico') await prepararEnviosCliente(empresaId, viajeId, { usuario }).catch(() => {});
  const alConductor = { para: { $ne: 'cliente' } };
  // Automático una sola vez por documento: si ya se envió, se descartó o falló, no se vuelve a crear (abrir el soporte no lo repite)
  if (origen === 'automatico' && await EnvioWhatsapp.exists({ empresa: empresaId, viaje: viajeId, documento, ...alConductor })) return null;
  if (origen === 'manual') await EnvioWhatsapp.updateMany({ empresa: empresaId, viaje: viajeId, estado: 'por_aprobar', ...alConductor }, { $set: { estado: 'descartado', error: 'Reemplazado por un envío manual' } });
  const envio = await EnvioWhatsapp.create({ empresa: empresaId, viaje: viajeId, conductor: await resolverConductor(empresaId, v), tipo, documento, origen, usuario, cuenta: e.whatsapp.modo || 'plataforma',
    estado: origen === 'automatico' ? 'por_aprobar' : 'pendiente' });
  return origen === 'automatico' ? envio.toObject() : procesarEnvio(empresaId, envio._id);
}

// Aprobación: cada conductor recibe su documento; cada número del cliente recibe sus manifiestos pendientes, cada uno con su PDF
// Conductor listo para WhatsApp: con celular válido y autorización
export const conductorListo = (t) => !!t && !!celularWhatsapp(t.celular) && !!t.whatsappAutorizado;

export async function aprobarEnvios(empresaId, viajes, usuario) {
  // Viajes cuyo conductor no está completo (sin celular válido o sin autorización): no se envía nada de ese viaje
  // y queda todo por aprobar, sin error, para completarlo y enviarlo después
  const vs = await Viaje.find({ empresa: empresaId, _id: { $in: viajes } }).select('numero conductor').lean();
  const conductores = new Map((await Tercero.find({ empresa: empresaId, _id: { $in: vs.map((v) => v.conductor).filter(Boolean) } })
    .select('celular whatsappAutorizado').lean()).map((t) => [String(t._id), t]));
  const conDocConductor = new Set((await EnvioWhatsapp.find({ empresa: empresaId, viaje: { $in: viajes }, estado: 'por_aprobar', para: { $ne: 'cliente' } }).select('viaje').lean()).map((x) => String(x.viaje)));
  const omitidos = vs.filter((v) => conDocConductor.has(String(v._id)) && !conductorListo(conductores.get(String(v.conductor))));
  const saltar = new Set(omitidos.map((v) => String(v._id)));
  const lista = (await EnvioWhatsapp.find({ empresa: empresaId, viaje: { $in: viajes }, estado: 'por_aprobar' }).select('_id viaje para cliente telefono').lean())
    .filter((x) => !saltar.has(String(x.viaje)));
  const ids = lista.map(x => x._id);
  await EnvioWhatsapp.updateMany({ empresa: empresaId, _id: { $in: ids } }, { $set: { estado: 'pendiente', aprobadoPor: usuario, aprobadoEn: new Date() } });
  const resultados = [];
  for (const x of lista.filter((e) => e.para !== 'cliente')) {
    const r = await procesarEnvio(empresaId, x._id);
    if (r) resultados.push({ id: r._id, viaje: r.viaje, para: 'conductor', estado: r.estado, error: r.error, causa: r.causa });
  }
  const grupos = new Map();
  for (const x of lista.filter((e) => e.para === 'cliente')) grupos.set(`${x.cliente}|${x.telefono}`, x);
  for (const x of grupos.values()) {
    const g = await enviarGrupoWhatsappCliente(empresaId, x.cliente, x.telefono);
    if (!g) continue;
    // Si algo falló, el primer envío con error representa a la tanda en la ventana de errores
    const conError = g.estado !== 'enviado' && g.estado !== 'descartado';
    const uno = await EnvioWhatsapp.findOne({ empresa: empresaId, grupo: g.grupo, ...(conError ? { estado: 'error' } : {}) }).select('_id viaje estado error causa').lean();
    resultados.push({ id: uno?._id, viaje: uno?.viaje, para: 'cliente', cantidad: g.cantidad, enviados: g.enviados || 0, estado: conError ? 'error' : g.estado, error: g.error || '', causa: g.causa || '' });
  }
  return { aprobados: ids.length, resultados, omitidos: omitidos.map((v) => ({ viaje: String(v._id), numero: v.numero })) };
}

export async function descartarEnvios(empresaId, viajes, usuario) {
  const r = await EnvioWhatsapp.updateMany({ empresa: empresaId, viaje: { $in: viajes }, estado: 'por_aprobar' },
    { $set: { estado: 'descartado', aprobadoPor: usuario, aprobadoEn: new Date() } });
  return { descartados: r.modifiedCount };
}

// Firma de Meta (X-Hub-Signature-256) sobre el cuerpo exacto recibido
export function firmaValida(cuerpo, firma, secreto) {
  if (!secreto || !firma) return false;
  const esperada = Buffer.from(`sha256=${crypto.createHmac('sha256', secreto).update(cuerpo).digest('hex')}`);
  const recibida = Buffer.from(String(firma));
  return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida);
}

// Estados que avisa Meta: enviado, entregado, leído o fallido
const estadosDe = (datos) => (datos?.entry || []).flatMap(x => x.changes || []).flatMap(c => c.value?.statuses || []);

async function aplicarEstado(empresaId, s) {
  const envio = await EnvioWhatsapp.findOne({ empresa: empresaId, idMensaje: String(s.id || '') }).select('estado conductor telefono').lean();
  if (!envio) return;
  // El estado aplica a los envíos de ese mensaje (normalmente uno)
  const delMensaje = { empresa: empresaId, idMensaje: String(s.id) };
  if (s.status === 'failed') {
    const e = s.errors?.[0] || {};
    const causa = causaDeCodigo(e.code);
    await EnvioWhatsapp.updateMany(delMensaje, { $set: { estado: 'error', causa, error: errorClaro(e.code, e.error_data?.details || e.title || e.message || '') } });
    if (causa === 'no_entregado' && envio.conductor && envio.telefono) {
      await Tercero.updateOne({ empresa: empresaId, _id: envio.conductor }, { $set: { whatsappFallo: { telefono: envio.telefono, codigo: Number(e.code) || 0, en: new Date() } } });
    }
    return;
  }
  if (['delivered', 'read'].includes(s.status) && envio.conductor && envio.telefono) {
    await Tercero.updateOne({ empresa: empresaId, _id: envio.conductor, 'whatsappFallo.telefono': envio.telefono }, { $unset: { whatsappFallo: 1 } });
  }
  const estado = ESTADO_META[s.status];
  if (!estado || (ORDEN[estado] || 0) <= (ORDEN[envio.estado] || 0)) return;
  const fecha = new Date(Number(s.timestamp) * 1000 || Date.now());
  await EnvioWhatsapp.updateMany(delMensaje, { $set: { estado, ...(estado === 'entregado' ? { entregadoEn: fecha } : {}), ...(estado === 'leido' ? { leidoEn: fecha } : {}) } });
}

export async function registrarEstados(empresaId, datos) {
  for (const s of estadosDe(datos)) await aplicarEstado(empresaId, s);
  await registrarRecibidos(datos, { empresaId, cuenta: 'propia' });
}

// ── Mensajes que la gente le escribe al número ──
// Se guardan solo para leerlos en «Mensajes de WhatsApp». No se responde nada desde la plataforma.
const recibidosDe = (datos) => (datos?.entry || []).flatMap((x) => x.changes || []).map((c) => c.value || {})
  .flatMap((v) => (v.messages || []).map((m) => ({ m, nombre: (v.contacts || []).find((k) => k.wa_id === m.from)?.profile?.name || '', phoneNumberId: v.metadata?.phone_number_id || '' })));
const TIPOS = { image: 'Imagen', audio: 'Audio', video: 'Video', document: 'Documento', sticker: 'Sticker', location: 'Ubicación', contacts: 'Contacto', reaction: 'Reacción' };
function textoDe(m) {
  if (m.type === 'text') return m.text?.body || '';
  if (m.type === 'button') return m.button?.text || '';
  if (m.type === 'interactive') return m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || '';
  if (m.type === 'reaction') return m.reaction?.emoji || '';
  const caption = m[m.type]?.caption || m.document?.filename || '';
  return `[${TIPOS[m.type] || m.type}]${caption ? ` ${caption}` : ''}`;
}

async function conductorDe(empresaId, numero) {
  const diez = String(numero || '').replace(/\D/g, '').slice(-10);
  if (diez.length !== 10) return null;
  const t = await Tercero.findOne({ empresa: empresaId, celular: { $in: [diez, `57${diez}`, `+57${diez}`] } }).select('_id').lean();
  return t?._id || null;
}

/** Guarda los mensajes recibidos. Con empresaId (cuenta propia) o, en el número de Translogística, la del último envío a ese número. */
export async function registrarRecibidos(datos, { empresaId = null, cuenta = 'propia' } = {}) {
  for (const { m, nombre } of recibidosDe(datos)) {
    const de = String(m.from || '').replace(/\D/g, '');
    if (!de) continue;
    let empresa = empresaId;
    if (!empresa) {
      const ultimo = await EnvioWhatsapp.collection.findOne({ telefono: de, cuenta: 'plataforma' }, { sort: { createdAt: -1 }, projection: { empresa: 1 } });
      empresa = ultimo?.empresa;
      if (!empresa) continue;              // nadie de la plataforma le ha escrito a ese número
    }
    if (m.id && await MensajeWhatsapp.exists({ empresa, idMensaje: String(m.id) })) continue;
    const doc = await MensajeWhatsapp.create({ empresa, cuenta, idMensaje: String(m.id || ''), de, nombre: String(nombre).slice(0, 120), tipo: String(m.type || ''),
      texto: textoDe(m).slice(0, 4000), fecha: new Date(Number(m.timestamp) * 1000 || Date.now()), conductor: await conductorDe(empresa, de) }).catch((e) => (e?.code === 11000 ? null : Promise.reject(e)));
    if (!doc) continue;
    if (!empresaId) publicar(empresa, { recurso: 'whatsapp', ruta: '/recibidos', metodo: 'POST' });
  }
}

// Avisos del número de Translogística: la empresa sale del propio envío. Es una búsqueda global,
// por eso va directo a la colección: el identificador lo genera Meta y el aviso viene firmado.
export async function registrarEstadosPlataforma(datos) {
  for (const s of estadosDe(datos)) {
    const x = await EnvioWhatsapp.collection.findOne({ idMensaje: String(s.id || ''), cuenta: 'plataforma' }, { projection: { empresa: 1 } });
    if (x) await aplicarEstado(x.empresa, s);
  }
  await registrarRecibidos(datos, { cuenta: 'plataforma' });
}

// Mensajes que salieron en el mes, por empresa y número (para cobrarlos). Mira todas las empresas: solo SuperAdmin.
export async function consumoDelMes(mes) {
  const desde = new Date(`${mes}-01T05:00:00.000Z`);            // hora de Colombia
  const hasta = new Date(desde); hasta.setUTCMonth(hasta.getUTCMonth() + 1);
  const filas = await EnvioWhatsapp.collection.aggregate([
    { $match: { enviadoEn: { $gte: desde, $lt: hasta } } },
    { $group: { _id: { empresa: '$empresa', cuenta: '$cuenta' }, mensajes: { $sum: 1 } } },
  ]).toArray();
  const empresas = await Empresa.find({ _id: { $in: filas.map(x => x._id.empresa) } }).select('nombre').lean();
  const nombres = new Map(empresas.map(e => [String(e._id), e.nombre]));
  return filas.map(x => ({ empresa: nombres.get(String(x._id.empresa)) || '', cuenta: x._id.cuenta, mensajes: x.mensajes }))
    .sort((a, b) => a.empresa.localeCompare(b.empresa, 'es'));
}

/** Envía una plantilla de texto con un botón de enlace cuyo final es variable (cargues de bodega). Devuelve el id del mensaje. */
export async function enviarPlantillaEnlace(empresaId, para, { plantilla, idioma = 'es', cuerpo = [], sufijo = '' }) {
  const { cuenta, token } = await cuentaWhatsapp(empresaId);
  const components = [{ type: 'body', parameters: cuerpo.map(valor) }];
  if (sufijo) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: String(sufijo) }] });
  const r = await llamarMeta(`${cuenta.phoneNumberId}/messages`, token, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: para, type: 'template', template: { name: plantilla, language: { code: idioma }, components } }) });
  return r.messages?.[0]?.id || '';
}
