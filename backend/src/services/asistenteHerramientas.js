// Herramientas del asistente: lo único que puede hacer con la operación real de la empresa.
//  - Cada una revisa el permiso del rol y filtra siempre por la empresa de la sesión: ni el modelo ni la petición eligen empresa.
//  - Devuelven dos cosas: `tarjeta`, con los datos reales, que arma la página; y `dato`, el resumen que ve el modelo, con nombres,
//    placas, documentos y teléfonos cambiados por marcas (services/asistenteIa.js → protector).
//  - Las que «preparan» un envío no envían: dejan una acción pendiente que la persona confirma en pantalla (asistenteAcciones.js).
import { P, tienePermiso } from '../config/permisos.js';
import { Cliente, EnvioCorreo, EnvioWhatsapp, Liquidacion, LiquidacionConductor, Tercero, Vehiculo, Viaje, pob } from '../models/index.js';
import { escaparRegex, fmtFecha, fmtFechaHora, hoyColombia, parseFecha, quitarTildes, soloDigitos, sumarDias, txt } from '../utils/texto.js';
import { nombreCompleto } from '../utils/nombres.js';
import { alertasCumplido } from './alertasRndc.js';
import * as facturasRemesa from './rndc/facturasRemesa.js';
import { celularWhatsapp, conductorListo } from './whatsappBusiness.js';
import { POR_ENVIAR, ANULADO_RNDC, anuladoRndc } from './viajesEstado.js';
import * as acciones from './asistenteAcciones.js';
import * as rastreo from './rastreo/surtrack.js';

const MAX_FILAS = 8;
const DIA = 86400000;
const fecha = (d) => fmtFecha(d);

// ── Búsqueda de texto sin importar tildes ni mayúsculas ──
const CON_TILDE = { a: '[aáàä]', e: '[eéèë]', i: '[iíìï]', o: '[oóòö]', u: '[uúùü]', n: '[nñ]' };
export const comoTexto = (s) => new RegExp(escaparRegex(quitarTildes(txt(s)).toLowerCase()).replace(/[aeioun]/g, (c) => CON_TILDE[c]), 'i');
const palabras = (s) => txt(s).split(/[\s,]+/).filter((p) => p.length > 1);
const enNombre = (p) => ({ $or: ['nombres', 'apellido1', 'apellido2'].map((c) => ({ [c]: comoTexto(p) })) });

/** Personas de la empresa por nombre (todas las palabras) o por documento. */
export async function buscarPersonas(empresa, texto, { conductores = false, max = 200 } = {}) {
  const num = soloDigitos(texto); const base = { empresa, ...(conductores ? { roles: 'conductor' } : {}) };
  if (num.length >= 5) return Tercero.find({ ...base, numId: num }).limit(max).lean();
  const ps = palabras(texto); if (!ps.length) return [];
  const buscar = (l) => Tercero.find({ ...base, $and: l.map(enNombre) }).sort({ activo: -1, ultimoUso: -1 }).limit(max).lean();
  const todas = await buscar(ps);
  if (todas.length || ps.length < 3) return todas;
  // Con un segundo nombre o apellido mal escrito: basta con que coincidan todas menos una
  const parecidas = await Promise.all(ps.map((_, i) => buscar(ps.filter((x, k) => k !== i))));
  return [...new Map(parecidas.flat().map((t) => [String(t._id), t])).values()];
}

// Palabras de una pregunta que nunca son un nombre: evitan consultar por ellas
const NO_NOMBRE = new Set(('el la los las lo un una unos de del al en con por para que cual como donde esta este esto ese esa eso esos hay y o a se me te mi tu su si no es son ser fue '
  + 'quiero quiere necesito puedes puede ouedes podrias dame damme pasa pasame muestra muestrame busca buscame ver dime envia enviar enviame envialo manda mandale manda reenvia expide expedir aprueba descarga descargame descargar abre '
  + 'manifiesto manifiestos remesa remesas soporte soportes interno internos viaje viajes pdf documento documentos conductor conductores chofer placa carro camion vehiculo mula carga cliente clientes flete anticipo chat numero '
  + 'hoy ayer anteayer dia semana mes ano enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre lunes martes miercoles jueves viernes sabado domingo '
  + 'estado pendiente pendientes sin enviar aprobar cumplido cumplidos anulado anulados whatsapp correo rndc gps ubicacion licencia celular telefono cedula ultimo ultimos todos todas hizo hace tiene lleva va ahora ahorita favor hola gracias buenas buenos dias tardes noches').split(' '));

/** Nombres de conductores escritos en una pregunta: [{ texto, ids }]. Pide dos palabras seguidas que sean de la misma persona. */
export async function nombresEn(empresa, texto) {
  const partes = [...String(texto || '').matchAll(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{3,}/g)].map((m) => ({ p: m[0], i: m.index, f: m.index + m[0].length }));
  const sirven = partes.filter((x) => !NO_NOMBRE.has(quitarTildes(x.p).toLowerCase()));
  if (!empresa || sirven.length < 2) return [];
  const tramos = [];
  for (const x of partes) {
    const u = tramos.at(-1);
    if (NO_NOMBRE.has(quitarTildes(x.p).toLowerCase())) { tramos.push(null); continue; }
    if (u && /^\s+$/.test(texto.slice(u.at(-1).f, x.i))) u.push(x); else tramos.push([x]);
  }
  const salida = [];
  for (const t of tramos.filter((x) => x?.length > 1).slice(0, 4)) {
    // Primero el tramo completo; si trae una palabra de más («rober araujo salio»), las parejas seguidas
    for (const corte of [t.slice(0, 5), ...t.slice(0, 4).map((_, i) => t.slice(i, i + 2)).filter((c) => c.length === 2 && t.length > 2)]) {
      const escrito = texto.slice(corte[0].i, corte.at(-1).f);
      const lista = await Tercero.find({ empresa, roles: 'conductor', $and: corte.map((x) => enNombre(x.p)) }).select('_id').limit(50).lean();
      if (lista.length) { salida.push({ texto: escrito, ids: lista.map((x) => x._id) }); break; }
    }
  }
  return salida;
}

// ── Viajes ──
const CAMPOS = 'numero fecha cliente destino codOrigen placa conductor conductorNombre flete anticipo estado remesa manifiesto soporteInterno requiereManifiesto historico anuladoBase reporteWhatsapp origen rastreo.activo rastreo.estado';
const ESTADOS = ['todos', 'por_enviar', 'manifestado', 'cumplido', 'anulado', 'soporte_interno', 'soporte_por_aprobar'];

export const estadoViaje = (v) => {
  if (v.requiereManifiesto === false) {
    const e = v.soporteInterno?.estado;
    return ['Soporte interno', e === 'anulado' ? 'error' : e === 'cumplido' ? 'ok' : 'info', e === 'anulado' ? 'Anulado' : e === 'cumplido' ? 'Cumplido' : ''];
  }
  if (v.estado === 'anulado' || (v.estado !== 'manifestado' && v.estado !== 'cumplido' && anuladoRndc(v))) return ['Anulado', 'error', ''];
  if (v.estado === 'cumplido') return ['Cumplido', 'ok', ''];
  if (v.estado === 'manifestado') return ['Manifestado', 'info', ''];
  if (v.historico) return ['Histórico', '', ''];
  const doc = ['manifiesto', 'remesa'].find((d) => v[d]?.estado === 'rechazado');
  return ['Por enviar', 'alerta', doc ? `El RNDC rechazó ${doc === 'remesa' ? 'la remesa' : 'el manifiesto'}` : ''];
};

// PDF que ya existen de verdad: los mismos que abre la plataforma en Manifiestos
export function pdfsDe(v) {
  const id = String(v._id); const l = [];
  if (v.requiereManifiesto === false) {
    if (v.soporteInterno?.mc) l.push({ tipo: 'soporte', texto: 'Soporte interno', url: `/gestion/soportes/viajes/${id}/pdf`, nombre: `Soporte_${v.soporteInterno.mc}` });
    return l;
  }
  if (v.manifiesto?.estado === 'aceptado') l.push({ tipo: 'manifiesto', texto: 'Manifiesto', url: `/reportes/manifiesto/${id}`, nombre: `Manifiesto_${v.manifiesto.numero}` });
  if (v.remesa?.estado === 'aceptado') l.push({ tipo: 'remesa', texto: 'Remesa', url: `/reportes/remesa/${id}`, nombre: `Remesa_${v.remesa.numero}` });
  return l;
}

const ENVIO = { por_aprobar: ['Por aprobar', 'alerta'], pendiente: ['Saliendo', 'alerta'], enviando: ['Saliendo', 'alerta'], enviado: ['Enviado', 'ok'], entregado: ['Entregado', 'ok'], leido: ['Leído', 'ok'], error: ['Error', 'error'] };
async function enviosDe(empresa, ids) {
  const f = { empresa, viaje: { $in: ids }, estado: { $ne: 'descartado' } };
  const [wa, co] = await Promise.all([EnvioWhatsapp.find(f).sort({ _id: 1 }).select('viaje para estado').lean(), EnvioCorreo.find(f).sort({ _id: 1 }).select('viaje estado').lean()]);
  const m = new Map(); const anotar = (x, k) => { const id = String(x.viaje); m.set(id, { ...m.get(id), [k]: ENVIO[x.estado] || [x.estado, ''] }); };   // queda el más reciente
  for (const x of wa) anotar(x, x.para === 'cliente' ? 'waCliente' : 'whatsapp');
  for (const x of co) anotar(x, 'correo');
  return m;
}

/** Viajes con soporte interno que tienen envíos sin aprobar. */
export async function soportesPorAprobar(empresa, extra = {}) {
  const f = { empresa, estado: 'por_aprobar' };
  const ids = (await Promise.all([EnvioWhatsapp.distinct('viaje', f), EnvioCorreo.distinct('viaje', f)])).flat();
  return Viaje.find({ empresa, _id: { $in: ids }, requiereManifiesto: false, estado: { $ne: 'anulado' }, 'soporteInterno.estado': { $ne: 'anulado' }, ...extra }).select('_id numero').sort({ numero: 1 }).lean();
}

const fechaDe = (s) => (/^\d{4}-\d{2}-\d{2}/.test(txt(s)) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(txt(s)) ? parseFecha(s) : null);

/** Filtro de viajes con lo que pidió la persona. Devuelve { filtro, falta } — `falta` explica por qué no hay qué buscar. */
async function filtroViajes(empresa, a) {
  const y = []; const f = { empresa };
  const n = Number(a.numero_viaje); if (n > 0) f.numero = n;
  if (txt(a.placa)) f.placa = txt(a.placa).replace(/[ -]/g, '').toUpperCase();
  if (txt(a.documento)) {
    const num = soloDigitos(a.documento);
    if (!num) return { falta: 'Ese número de documento no es válido' };
    const re = new RegExp(`^[A-Za-z-]*0*${escaparRegex(num.replace(/^0+/, ''))}[A-Za-z]*$`);
    y.push({ $or: ['manifiesto.numero', 'remesa.numero', 'soporteInterno.mc', 'soporteInterno.rc', 'manifiestoReemplazado'].map((c) => ({ [c]: re })).concat(['manifiesto.radicado', 'remesa.radicado'].map((c) => ({ [c]: num }))) });
  }
  if (txt(a.conductor)) {
    const ps = palabras(a.conductor); const lista = await buscarPersonas(empresa, a.conductor);
    y.push({ $or: [{ conductor: { $in: lista.map((t) => t._id) } }, ...(ps.length && !soloDigitos(a.conductor) ? [{ $and: ps.map((p) => ({ conductorNombre: comoTexto(p) })) }] : [])] });
  }
  if (txt(a.cliente)) y.push({ cliente: { $in: (await Cliente.find({ empresa, $and: palabras(a.cliente).map((p) => ({ nombre: comoTexto(p) })) }).select('_id').lean()).map((c) => c._id) } });
  if (txt(a.destino)) y.push({ destino: comoTexto(a.destino) });
  const desde = fechaDe(a.desde); const hasta = fechaDe(a.hasta);
  if (desde || hasta) f.fecha = { ...(desde ? { $gte: desde } : {}), ...(hasta ? { $lt: sumarDias(hasta, 1) } : {}) };
  const estado = ESTADOS.includes(a.estado) ? a.estado : 'todos';
  const no = { requiereManifiesto: { $ne: false } };
  if (estado === 'por_enviar') y.push(POR_ENVIAR);
  if (estado === 'manifestado' || estado === 'cumplido') y.push({ ...no, estado });
  if (estado === 'anulado') y.push({ $or: [{ estado: 'anulado' }, { ...no, estado: { $in: ['registrado', 'remesa'] }, $or: ANULADO_RNDC }, { 'soporteInterno.estado': 'anulado' }] });
  if (estado === 'soporte_interno') y.push({ requiereManifiesto: false });
  if (estado === 'soporte_por_aprobar') y.push({ _id: { $in: (await soportesPorAprobar(empresa)).map((v) => v._id) } });
  if (!y.length && Object.keys(f).length === 1) return { falta: 'Falta saber qué buscar: número de viaje, manifiesto, remesa, placa, conductor, cliente, fecha o estado' };
  if (y.length) f.$and = y;
  return { filtro: f };
}

async function filasDe(empresa, viajes) {
  const envios = await enviosDe(empresa, viajes.map((v) => v._id));
  return viajes.map((v) => {
    const [estado, tono, nota] = estadoViaje(v); const e = envios.get(String(v._id)) || {};
    const doc = (d) => (v[d]?.numero ? { numero: v[d].numero, radicado: v[d].radicado || '', estado: v[d].estado || '' } : null);
    return { id: String(v._id), numero: v.numero, fecha: fecha(v.fecha), estado, tono, nota, soporte: v.requiereManifiesto === false, mc: v.soporteInterno?.mc || '',
      manifiesto: doc('manifiesto'), remesa: doc('remesa'), placa: v.placa, conductor: nombreCompleto(v.conductor) || v.conductorNombre || '', cliente: v.cliente?.nombre || '', destino: v.destino,
      flete: v.flete || 0, anticipo: v.anticipo || 0, whatsapp: e.whatsapp || null, whatsappCliente: e.waCliente || null, correo: e.correo || null, gps: !!v.rastreo?.activo, pdfs: pdfsDe(v) };
  });
}

// Lo que ve el modelo de cada viaje: sin nombres, placas ni números de documento a la vista
const viajeParaModelo = (c) => (f) => ({ viaje: f.numero, fecha: f.fecha, estado: f.estado, ...(f.nota ? { nota: f.nota } : {}), ...(f.manifiesto ? { manifiesto: c.tapar(f.manifiesto.numero), radicado: c.tapar(f.manifiesto.radicado) } : {}),
  ...(f.remesa ? { remesa: c.tapar(f.remesa.numero) } : {}), ...(f.mc ? { soporteInterno: c.tapar(f.mc) } : {}), placa: c.nombrar('PLACA', f.placa), conductor: c.nombrar('PERSONA', f.conductor), cliente: c.nombrar('CLIENTE', f.cliente), destino: f.destino,
  flete: f.flete, anticipo: f.anticipo, whatsappConductor: f.whatsapp?.[0] || 'sin envío', ...(f.whatsappCliente ? { whatsappCliente: f.whatsappCliente[0] } : {}), correo: f.correo?.[0] || 'sin envío', documentosPdf: f.pdfs.map((p) => p.tipo) });

const LISTA = { por_enviar: 'por enviar', manifestado: 'manifestados', cumplido: 'cumplidos', anulado: 'anulados', soporte_interno: 'con soporte interno', soporte_por_aprobar: 'con soporte por aprobar' };

async function buscarOperaciones(c, a, { soloDocumentos = false } = {}) {
  const { filtro, falta } = await filtroViajes(c.empresa, a);
  if (falta) return { dato: { error: falta } };
  const [total, viajes] = await Promise.all([Viaje.countDocuments(filtro),
    Viaje.find(filtro).sort({ fecha: -1, numero: -1 }).limit(MAX_FILAS).select(CAMPOS).populate([pob(c.empresa, 'cliente', 'nombre'), pob(c.empresa, 'conductor', 'nombres apellido1 apellido2')]).lean()]);
  if (!total) return { total: 0, dato: { total: 0, nota: 'No hay viajes con esos datos en la empresa. Dilo y sugiere revisar el dato o la fecha.' } };
  const filas = await filasDe(c.empresa, viajes);
  const tipo = ['manifiesto', 'remesa', 'soporte'].includes(a.tipo) ? a.tipo : '';
  if (soloDocumentos && tipo) for (const f of filas) f.pdfs = f.pdfs.filter((p) => p.tipo === tipo || (tipo !== 'remesa' && f.soporte));
  const titulo = soloDocumentos ? (total === 1 ? `Documentos del viaje ${filas[0].numero}` : 'Documentos') : total === 1 ? `Viaje ${filas[0].numero}` : `${total} viajes ${LISTA[a.estado] || ''}`.trim();
  const tarjeta = { tipo: soloDocumentos ? 'documentos' : 'viajes', titulo, total, filas };
  return { total, tarjeta, dato: { total, ...(total > filas.length ? { mostrados: filas.length } : {}), nota: 'Todos cumplen lo que se pidió. La página ya los muestra en tarjetas, con sus botones para ver y descargar los PDF.', viajes: filas.map(viajeParaModelo(c)) } };
}

// ── Vehículo y ubicación ──
const vence = (d) => { if (!d) return null; const dias = Math.round((new Date(d) - hoyColombia()) / DIA); return { fecha: fecha(d), tono: dias < 0 ? 'error' : dias <= 15 ? 'alerta' : 'ok', texto: dias < 0 ? 'Vencido' : dias === 0 ? 'Vence hoy' : dias <= 15 ? `Vence en ${dias} días` : 'Vigente' }; };
const ESTADO_GPS = { en_ruta: 'En ruta', detenido: 'Detenido', sin_senal: 'Sin señal', esperando: 'Esperando que el conductor inicie', llego: 'Llegó', finalizado: 'Viaje finalizado' };
const km = (a, b) => { const r = Math.PI / 180; const x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2; return Math.round(12742 * Math.asin(Math.sqrt(x))); };
const conTope = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('demora')), ms); })]).finally(() => clearTimeout(t)); };

async function ubicacion(empresa, placa) {
  const f = { empresa, placa, estado: { $nin: ['anulado'] } };
  const activo = await Viaje.findOne({ ...f, 'rastreo.activo': true }).sort({ fecha: -1 }).select('numero destino rastreo').lean();
  const v = activo || await Viaje.findOne({ ...f, 'rastreo.ultima.lat': { $nin: [null, 0] } }).sort({ 'rastreo.ultima.hora': -1 }).select('numero destino rastreo').lean();
  if (!v) return null;
  let u = v.rastreo?.ultima; let estado = v.rastreo?.estado; let alertas = []; let destino = v.rastreo?.destino;
  if (activo) {
    try { const x = (await conTope(rastreo.enVivo(empresa), 6000)).viajes.find((z) => String(z._id) === String(v._id)); if (x) { u = x.ultima || u; estado = x.estado; alertas = x.alertas; destino = x.puntoDestino || destino; } }
    catch { /* Sur Track no respondió: queda la última posición guardada */ }
  }
  return { viaje: v.numero, destino: v.destino, activo: !!activo, estado: ESTADO_GPS[estado] || estado || 'Sin datos', alertas,
    ...(u?.lat ? { lat: u.lat, lng: u.lng, velocidad: Math.round(u.velocidad || 0), hora: u.hora ? fmtFechaHora(u.hora) : '', ...(activo && destino?.lat ? { faltanKm: km(u, destino) } : {}) } : {}) };
}

async function consultarVehiculo(c, a) {
  const placa = txt(a.placa).replace(/[ -]/g, '').toUpperCase();
  if (!placa) return { dato: { error: 'Falta la placa' } };
  const [veh, ultimo, abierto, gps] = await Promise.all([Vehiculo.findOne({ empresa: c.empresa, placa }).lean(),
    ...[{ estado: { $ne: 'anulado' } }, { estado: { $in: ['registrado', 'remesa', 'manifestado'] }, historico: { $ne: true } }].map((f) => Viaje.findOne({ empresa: c.empresa, placa, ...f }).sort({ fecha: -1, numero: -1 }).select(CAMPOS)
      .populate([pob(c.empresa, 'cliente', 'nombre'), pob(c.empresa, 'conductor', 'nombres apellido1 apellido2')]).lean()), ubicacion(c.empresa, placa)]);
  if (!veh && !ultimo) return { total: 0, dato: { total: 0, nota: 'Esa placa no está registrada en la empresa ni tiene viajes.' } };
  const quien = async (x) => (x?.numId ? { nombre: nombreCompleto(await Tercero.findOne({ empresa: c.empresa, tipoId: x.tipoId, numId: x.numId }).select('nombres apellido1 apellido2').lean()), documento: x.numId } : null);
  const [propietario, tenedor] = await Promise.all([quien(veh?.propietario), quien(veh?.tenedor)]);
  // El RNA manda si se consultó; si no, lo escrito en la ficha
  const soat = vence(veh?.rna?.soatVence || veh?.soat?.vence); const rtm = vence(veh?.rna?.rtmVence || veh?.venceTecnomecanica);
  const v = abierto || ultimo; const [fila] = v ? await filasDe(c.empresa, [v]) : [];
  const tarjeta = { tipo: 'vehiculo', titulo: `Vehículo ${placa}`, placa, registrado: !!veh, activo: veh?.activo !== false, configuracion: veh?.configuracionNombre || veh?.configuracion || '', propietario, tenedor, soat, rtm, gps, viaje: fila || null, viajeAbierto: !!abierto };
  const persona = (x) => (x ? c.nombrar('PERSONA', x.nombre) || c.tapar(x.documento) : 'sin registrar');
  const { lat, lng, ...deGps } = gps || {};
  return { total: 1, tarjeta, dato: { placa: c.nombrar('PLACA', placa), estadoFicha: !veh ? 'sin ficha en Vehículos' : tarjeta.activo ? 'activo' : 'histórico', propietario: persona(propietario), tenedor: persona(tenedor),
    soat: soat || 'sin fecha registrada', tecnicoMecanica: rtm || 'sin fecha registrada', gps: gps ? { ...deGps, tienePosicion: !!lat } : 'Sin seguimiento por GPS (Sur Track)',
    ...(fila ? { [abierto ? 'viajeEnCurso' : 'ultimoViaje']: viajeParaModelo(c)(fila) } : {}), nota: 'La página ya muestra esta ficha con el botón del mapa. No inventes el lugar exacto: di el estado, la hora y cuánto falta.' } };
}

// ── Personas ──
async function buscarTercero(c, a) {
  const que = txt(a.nombre) || txt(a.cedula);
  if (!que) return { dato: { error: 'Falta el nombre o la cédula' } };
  const lista = await buscarPersonas(c.empresa, txt(a.cedula) || que); const total = lista.length;
  if (!total) return { total: 0, dato: { total: 0, nota: 'No hay nadie con ese nombre o documento en la empresa.' } };
  const filas = await Promise.all(lista.slice(0, 4).map(async (t) => {
    const esConductor = (t.roles || []).includes('conductor'); const viajes = await Viaje.find({ empresa: c.empresa, conductor: t._id }).sort({ fecha: -1, numero: -1 }).limit(3).select(CAMPOS).populate(pob(c.empresa, 'cliente', 'nombre')).lean();
    const lic = vence(t.licencia?.vence);
    const falta = [!celularWhatsapp(t.celular) && 'celular válido', esConductor && !t.whatsappAutorizado && 'autorización de WhatsApp', esConductor && !t.licencia?.numero && 'número de licencia', esConductor && !lic && 'fecha de vencimiento de la licencia', lic?.tono === 'error' && 'renovar la licencia', !t.direccion && 'dirección'].filter(Boolean);
    return { nombre: nombreCompleto(t), tipoId: t.tipoId, documento: t.numId, activo: t.activo !== false, unido: !!t.unidoA, roles: t.roles || [], celular: t.celular || t.telefono || '', whatsapp: conductorListo(t), licencia: t.licencia?.numero || lic ? { categoria: t.licencia?.categoria || '', ...lic } : null, falta,
      viajes: viajes.map((v) => ({ numero: v.numero, fecha: fecha(v.fecha), destino: v.destino, placa: v.placa, estado: estadoViaje(v)[0], tono: estadoViaje(v)[1] })) };
  }));
  return { total, tarjeta: { tipo: 'personas', titulo: total === 1 ? filas[0].nombre : `${total} personas`, total, filas },
    dato: { total, nota: 'La página ya muestra las fichas.', personas: filas.map((p) => ({ nombre: c.nombrar('PERSONA', p.nombre), documento: c.tapar(p.documento), estado: p.activo ? 'activo' : 'histórico', roles: p.roles, celular: p.celular ? c.tapar(p.celular) : 'sin registrar', listoParaWhatsapp: p.whatsapp,
      licencia: p.licencia || 'sin registrar', falta: p.falta, ultimosViajes: p.viajes.map((v) => ({ viaje: v.numero, fecha: v.fecha, destino: v.destino, placa: c.nombrar('PLACA', v.placa), estado: v.estado })) })) } };
}

// ── Resumen ──
async function resumenOperativo(c) {
  const { empresa } = c; const puede = (p) => tienePermiso(c.rol, p); const opera = puede(P.RNDC_OPERAR); const rndc = opera || puede(P.RNDC_CONSULTAR);
  const [porEnviar, soportes, hoy, al, fac, pago, borrador] = await Promise.all([Viaje.countDocuments({ empresa, ...POR_ENVIAR }), soportesPorAprobar(empresa), Viaje.countDocuments({ empresa, fecha: { $gte: hoyColombia(), $lt: sumarDias(hoyColombia(), 1) }, estado: { $ne: 'anulado' } }),
    rndc ? alertasCumplido(empresa) : null, rndc ? facturasRemesa.resumen(empresa) : null,
    puede(P.LIQUIDACION_VER) ? LiquidacionConductor.aggregate([{ $match: { empresa: c.empresaId, estado: 'VIGENTE' } }, { $project: { saldo: { $subtract: [{ $ifNull: ['$neto', 0] }, { $ifNull: ['$pagado', 0] }] } } }, { $match: { saldo: { $gt: 0.5 } } }, { $group: { _id: null, n: { $sum: 1 }, valor: { $sum: '$saldo' } } }]) : null,
    puede(P.LIQUIDACION_VER) ? Liquidacion.countDocuments({ empresa, estado: 'borrador' }) : null]);
  const cifras = [{ texto: 'Viajes de hoy', valor: hoy, tono: '', ruta: '/viajes' }, { texto: 'Por enviar al RNDC', valor: porEnviar, tono: porEnviar ? 'alerta' : 'ok', ruta: opera ? '/manifiestos' : '' }, { texto: 'Soportes por aprobar', valor: soportes.length, tono: soportes.length ? 'alerta' : 'ok', ruta: opera ? '/manifiestos' : '' }];
  if (al) cifras.push({ texto: 'Manifiestos sin cumplir', valor: al.pendientes, nota: al.vencidos ? `${al.vencidos} vencidos` : 'ninguno vencido', tono: al.vencidos ? 'error' : 'ok', ruta: opera ? '/manifiestos?mostrar=vencidos' : '' },
    { texto: 'Cupo RNDC usado', valor: `${String(al.porcentaje).replace('.', ',')} %`, nota: `límite ${al.limite} %`, tono: { verde: 'ok', amarillo: 'alerta', rojo: 'error' }[al.nivel] || '', ruta: opera ? '/manifiestos?mostrar=cupo' : '' });
  if (fac?.consultado) cifras.push({ texto: 'Remesas sin factura', valor: fac.sinFactura, nota: fac.vencidas ? `${fac.vencidas} vencidas` : '', tono: fac.vencidas ? 'error' : fac.sinFactura ? 'alerta' : 'ok', ruta: opera ? '/manifiestos?mostrar=sinFactura' : '' });
  if (pago) cifras.push({ texto: 'Liquidaciones por pagar', valor: pago[0]?.n || 0, dinero: pago[0]?.valor || 0, tono: pago[0]?.n ? 'alerta' : 'ok', ruta: '/pago-conductores' }, { texto: 'Relaciones en borrador', valor: borrador, tono: borrador ? 'alerta' : 'ok', ruta: '/liquidaciones' });
  return { total: 1, tarjeta: { tipo: 'resumen', titulo: 'Cómo va la operación', cifras }, dato: { nota: 'La página ya muestra las cifras. Destaca solo lo más urgente.', cifras: cifras.map(({ ruta, tono, ...x }) => x) } };
}

// ── Definición para el modelo ──
const T = (description) => ({ type: 'string', description }); const FECHA = 'Fecha en formato AAAA-MM-DD, calculada desde HOY';
const FILTROS = { numero_viaje: { type: 'integer', description: 'Número del viaje, p. ej. 2806' }, documento: T('Número de manifiesto (M…), remesa (R…), soporte interno o radicado'), placa: T('Placa del vehículo'), conductor: T('Nombre o cédula del conductor'), cliente: T('Nombre del cliente dueño de la carga'),
  desde: T(FECHA), hasta: T(`${FECHA}. Igual a «desde» si es un solo día`) };
const ver = [P.VIAJES_VER]; const operar = [P.RNDC_OPERAR];
const NUMEROS = { type: 'array', items: { type: 'integer' }, description: 'Números de viaje' };

export const HERRAMIENTAS = {
  buscar_operaciones: { permisos: ver, hace: 'consultar viajes', correr: buscarOperaciones, descripcion: 'Busca viajes, manifiestos, remesas y soportes internos reales de la empresa. Devuelve estado, radicado del RNDC, ruta, flete y si salió por WhatsApp o correo. También sirve para saber qué carro o conductor lleva la carga de un cliente.',
    parametros: { ...FILTROS, destino: T('Ciudad o destino'), estado: { type: 'string', enum: ESTADOS, description: 'por_enviar = falta enviarlo al RNDC; soporte_por_aprobar = soportes internos pendientes de aprobar' } } },
  consultar_vehiculo_gps: { permisos: [P.VIAJES_VER, P.MAESTROS_VER], hace: 'consultar vehículos', correr: consultarVehiculo, descripcion: 'Ficha de un vehículo por placa (activo o histórico, propietario, tenedor, SOAT y técnico-mecánica), dónde está según Sur Track y su viaje en curso.', parametros: { placa: T('Placa') }, obligatorios: ['placa'] },
  buscar_tercero_conductor: { permisos: [P.MAESTROS_VER], hace: 'consultar conductores y terceros', correr: buscarTercero, descripcion: 'Busca un conductor, propietario o tercero por nombre o cédula: estado, celular, licencia, últimos viajes y qué dato le falta.', parametros: { nombre: T('Nombre o apellidos'), cedula: T('Documento') } },
  resumen_operativo: { permisos: ver, hace: 'ver el resumen de la operación', correr: resumenOperativo, descripcion: 'Resumen de hoy: viajes por enviar, soportes por aprobar, manifiestos sin cumplir, cupo RNDC, remesas sin factura y liquidaciones por pagar.', parametros: {} },
  obtener_documentos_viaje: { permisos: ver, hace: 'descargar documentos de los viajes', correr: (c, a) => buscarOperaciones(c, a, { soloDocumentos: true }), descripcion: 'Entrega en el chat el PDF del manifiesto, la remesa o el soporte interno. Úsala siempre que pidan un documento: «quiero el manifiesto de…», «pásame la remesa del viaje…».',
    parametros: { ...FILTROS, tipo: { type: 'string', enum: ['manifiesto', 'remesa', 'soporte', 'todos'] } } },
  preparar_envio_rndc: { permisos: operar, accion: true, hace: 'enviar manifiestos al RNDC', correr: acciones.prepararExpedicion, descripcion: 'Prepara el envío al RNDC de la remesa y el manifiesto de uno o varios viajes «Por enviar». NO los envía: revisa los datos y muestra una tarjeta que la persona confirma.',
    parametros: { viajes: NUMEROS, todos_los_por_enviar: { type: 'boolean', description: 'true solo si pide enviar todos los pendientes' } } },
  preparar_reenvio: { permisos: operar, accion: true, hace: 'enviar documentos por WhatsApp o correo', correr: acciones.prepararReenvio, descripcion: 'Prepara el envío o reenvío del manifiesto o soporte interno por WhatsApp (al conductor o al cliente) o por correo (al cliente). NO lo envía: muestra una tarjeta que la persona confirma.',
    parametros: { viaje: { type: 'integer', description: 'Número del viaje' }, canal: { type: 'string', enum: ['whatsapp', 'correo'] }, para: { type: 'string', enum: ['conductor', 'cliente'] } }, obligatorios: ['viaje', 'canal'] },
  preparar_aprobacion: { permisos: operar, accion: true, hace: 'aprobar envíos', correr: acciones.prepararAprobacion, descripcion: 'Prepara la aprobación y el envío por WhatsApp y correo de los soportes internos pendientes de aprobar (o de los viajes indicados). Los soportes internos no van al RNDC. NO los envía: muestra una tarjeta que la persona confirma.', parametros: { viajes: NUMEROS } },
};

/** Declaración para Gemini. Sin tarjetas (app del celular) no se ofrecen las que necesitan confirmación en pantalla. */
export const declaraciones = (tarjetas) => Object.entries(HERRAMIENTAS).filter(([, h]) => tarjetas || !h.accion).map(([name, h]) => ({ type: 'function', name, description: h.descripcion,
  parameters: { type: 'object', properties: h.parametros, ...(h.obligatorios ? { required: h.obligatorios } : {}) } }));

/** Corre una herramienta con los permisos de la persona. Nunca lanza: devuelve siempre { dato, tarjeta?, total?, sinPermiso? }. */
export async function correr(nombre, args, c) {
  const h = Object.hasOwn(HERRAMIENTAS, nombre) ? HERRAMIENTAS[nombre] : null;
  if (!h || (h.accion && !c.tarjetas)) return { dato: { error: 'Esa función no existe' } };
  if (!c.empresa) return { dato: { error: 'Este usuario no pertenece a una empresa: no hay operación que consultar' } };
  if (!h.permisos.every((p) => tienePermiso(c.rol, p))) return { sinPermiso: h.hace, dato: { sinPermiso: true, nota: `Esta persona no tiene permiso para ${h.hace}. Díselo con amabilidad y que lo consulte con el administrador.` } };
  try { return await h.correr(c, args && typeof args === 'object' ? args : {}); }
  catch (e) {
    if (e?.status && e.status < 500) return { dato: { error: c.tapar(e.message) }, aviso: e.message };
    console.warn('[asistente-herramienta]', nombre, String(e?.message).slice(0, 160));
    return { dato: { error: 'No se pudo consultar en este momento' }, falla: true };
  }
}

// Tarjetas del historial: solo las que el rol todavía puede ver
const VER_TARJETA = { viajes: ver, documentos: ver, vehiculo: [P.VIAJES_VER, P.MAESTROS_VER], personas: [P.MAESTROS_VER], resumen: ver, accion: operar };
export const puedeVerTarjeta = (rol, t) => !!VER_TARJETA[t?.tipo] && VER_TARJETA[t.tipo].every((p) => tienePermiso(rol, p)) && (t.tipo !== 'resumen' || tienePermiso(rol, P.LIQUIDACION_VER) || !t.cifras?.some((x) => x.dinero !== undefined));
