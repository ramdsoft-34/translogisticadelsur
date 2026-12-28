// PILOTO de monitoreo GPS (procesos 60 y 46). No envía nada al RNDC.
//
// Con el recorrido de Sur Track propone la hora de llegada y de salida del cargue y del descargue; una persona la revisa y la
// confirma, y el mensaje, armado igual que uno real, lo responde el simulador de este mismo programa: no pasa por la red.
// Cada envío queda en su propia colección (PilotoGps), aparte del historial del RNDC, y no cambia el viaje ni sus documentos.
//
// Para usarlo de verdad faltan el certificado técnico y el usuario tipo 2 (monitoreo). Ver docs/RNDC.md.
import { Empresa, PilotoGps, Tercero, TransaccionRndc, UbicacionSede, Viaje, pob } from '../../models/index.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { txt } from '../../utils/texto.js';
import { nombreCompleto } from '../../utils/nombres.js';
import { metros } from '../rastreo/analisis.js';
import { puntosOriginales } from '../rastreo/surtrack.js';
import { detectarVisita, permanencias } from '../rastreo/visitas.js';
import { variablesDeSolicitud, variablesEnviadas } from './operaciones.js';
import { interpretarRegistro, escXml, validarVariables, xmlRegistro } from './xml.js';
import { responderMonitoreo } from './simuladorGps.js';
import { deFechaHora } from './tiemposCumplido.js';
import { diaIso } from './correccionRemesa.js';
import { NOVEDAD_MONITOREO } from './catalogos.js';

const DIA = 86400000; const HORA = 3600000; const COLOMBIA = 5 * HORA;
const DIAS_LISTA = 15; const MAX_LISTA = 60; const MAX_PUNTOS_MAPA = 600;
export const PUNTOS = { 1: 'Cargue', 2: 'Descargue' };
const CAMPOS_VIAJE = 'numero fecha placa conductorNombre destino estado cliente manifiesto remesa rastreo';
const local = (f) => { const c = new Date(new Date(f).getTime() - COLOMBIA).toISOString(); return { fecha: c.slice(0, 10), hora: c.slice(11, 16) }; };
const ddmm = (iso) => iso.split('-').reverse().join('/');

// Tipo de cada manifiesto, como se envió al RNDC (el municipal no lleva monitoreo)
async function tipos(empresaId, viajes) {
  const t = await TransaccionRndc.find({ empresa: empresaId, viaje: { $in: viajes }, tipo: 1, proceso: 4, ok: true }).sort({ createdAt: 1 }).select('viaje solicitud').lean();
  return new Map(t.map(x => [String(x.viaje), variablesDeSolicitud(x.solicitud)?.CODOPERACIONTRANSPORTE || '']));
}

/** Viajes con manifiesto aceptado y recorrido de Sur Track de los últimos días, con lo probado en cada punto. */
export async function listar(empresaId) {
  const viajes = await Viaje.find({ empresa: empresaId, fecha: { $gte: new Date(Date.now() - DIAS_LISTA * DIA) }, 'manifiesto.estado': 'aceptado', 'rastreo.externoId': { $nin: ['', null] } })
    .select(CAMPOS_VIAJE).populate(pob(empresaId, 'cliente', 'nombre')).sort({ fecha: -1, numero: -1 }).limit(MAX_LISTA).lean();
  const ids = viajes.map(v => v._id);
  const [tipo, envios] = await Promise.all([tipos(empresaId, ids), PilotoGps.find({ empresa: empresaId, viaje: { $in: ids }, anulado: false, ok: true }).select('viaje proceso punto').lean()]);
  return { dias: DIAS_LISTA, viajes: viajes.map(v => ({ _id: v._id, numero: v.numero, fecha: v.fecha, placa: v.placa, conductor: v.conductorNombre, destino: v.destino, cliente: v.cliente?.nombre || '',
    manifiesto: v.manifiesto.numero, rastreando: !!v.rastreo.activo, urbano: tipo.get(String(v._id)) === 'U',
    probados: envios.filter(e => String(e.viaje) === String(v._id)).map(e => ({ proceso: e.proceso, punto: e.punto })) })) };
}

async function viajeDelPiloto(empresaId, viajeId) {
  const v = await Viaje.findOne({ empresa: empresaId, _id: viajeId }).select(CAMPOS_VIAJE).populate(pob(empresaId, 'cliente', 'nombre')).lean();
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  if (v.manifiesto?.estado !== 'aceptado' || !txt(v.manifiesto.radicado)) throw new ErrorHttp(409, 'El viaje no tiene un manifiesto aceptado con su radicado');
  const [R, tipo] = await Promise.all([variablesEnviadas(empresaId, v._id, 3), tipos(empresaId, [v._id])]);
  const sede = (rol) => ({ tipoId: txt(R?.[`CODTIPOID${rol}`]), numId: txt(R?.[`NUMID${rol}`]), sede: txt(R?.[`CODSEDE${rol}`]) });
  const cita = (f, h) => deFechaHora(diaIso(R?.[f]), txt(R?.[h]).padStart(5, '0'));
  return { v, tipo: tipo.get(String(v._id)) || '', sedes: { 1: sede('REMITENTE'), 2: sede('DESTINATARIO') },
    citas: { 1: cita('FECHACITAPACTADACARGUE', 'HORACITAPACTADACARGUE'), 2: cita('FECHACITAPACTADADESCARGUE', 'HORACITAPACTADADESCARGUEREMESA') } };
}

const reducir = (puntos) => { const paso = Math.ceil(puntos.length / MAX_PUNTOS_MAPA); return puntos.filter((_, i) => i % paso === 0 || i === puntos.length - 1).map(p => ({ lat: p.lat, lng: p.lng, hora: p.hora })); };

/** Lo que se revisa antes de confirmar: ubicación de cada sede, cita, horas detectadas y lo ya probado. No envía ni guarda nada. */
export async function detalle(empresaId, viajeId, ahora = new Date()) {
  const { v, tipo, sedes, citas } = await viajeDelPiloto(empresaId, viajeId);
  const [{ puntos, activo }, envios, guardadas, terceros] = await Promise.all([
    puntosOriginales(empresaId, v),
    PilotoGps.find({ empresa: empresaId, viaje: v._id }).sort({ createdAt: -1 }).lean(),
    UbicacionSede.find({ empresa: empresaId, numId: { $in: [sedes[1].numId, sedes[2].numId].filter(Boolean) } }).lean(),
    Tercero.find({ empresa: empresaId, numId: { $in: [sedes[1].numId, sedes[2].numId].filter(Boolean) } }).select('tipoId numId nombres apellido1 apellido2 sede direccion').lean(),
  ]);
  const paradas = permanencias(puntos);
  const lista = []; let finCargue = null;
  for (const codigo of [1, 2]) {
    const s = sedes[codigo]; const igual = (x) => x.tipoId === s.tipoId && x.numId === s.numId && txt(x.sede?.codigo ?? x.sede) === s.sede;
    const g = guardadas.find(igual); const ter = terceros.find(igual);
    const u = g ? { lat: g.lat, lng: g.lng, radio: g.radio } : null;
    const det = u ? detectarVisita(puntos, u, { activo, despuesDe: codigo === 2 ? finCargue : null }) : null;
    if (codigo === 1) finCargue = det?.salida || null;
    const cita = citas[codigo]; const horas = cita ? (ahora - cita) / HORA : null;
    const cerca = u && puntos.length ? Math.round(Math.min(...puntos.map(p => metros(p, u)))) : null;
    lista.push({ codigo, nombre: PUNTOS[codigo], sede: { ...s, nombre: ter ? nombreCompleto(ter) : s.numId, nombreSede: ter?.sede?.nombre || '', direccion: ter?.direccion || '' },
      cita, ubicacion: u, masCerca: cerca,
      detectado: det ? { ...det, llegada: local(det.llegada), salida: det.salida ? local(det.salida) : null, frenteACita: cita ? Math.round((det.llegada - cita) / 60000) : null, vencido: ahora - det.llegada > 72 * HORA } : null,
      noAparecio: { ahora: horas !== null && horas >= 24 && horas <= 25, desde: cita ? new Date(cita.getTime() + 24 * HORA) : null },
      registro: envios.find(e => e.proceso === 60 && e.punto === codigo && e.ok && !e.anulado) || null });
  }
  const destino = v.rastreo.modalidad !== 'clientes' && v.rastreo.destino?.lat ? { lat: v.rastreo.destino.lat, lng: v.rastreo.destino.lng, nombre: v.rastreo.destino.nombre } : null;
  return { viaje: { _id: v._id, numero: v.numero, placa: v.placa, conductor: v.conductorNombre, cliente: v.cliente?.nombre || '', destino: v.destino, manifiesto: v.manifiesto.numero, radicado: v.manifiesto.radicado },
    urbano: tipo === 'U', activo, recorrido: reducir(puntos), paradas, destino, puntos: lista, novedades: NOVEDAD_MONITOREO, envios };
}

export async function guardarUbicacion(empresaId, viajeId, usuarioId, { punto, lat, lng, radio }) {
  const { sedes } = await viajeDelPiloto(empresaId, viajeId);
  const s = sedes[punto];
  if (!s.numId) throw new ErrorHttp(409, 'No se encontró la sede de este punto en la remesa enviada');
  const antes = await UbicacionSede.findOne({ empresa: empresaId, ...s }).select('lat lng radio').lean();
  await UbicacionSede.updateOne({ empresa: empresaId, ...s }, { $set: { lat, lng, radio, usuario: usuarioId } }, { upsert: true });
  return { sede: s, antes: antes ? { lat: antes.lat, lng: antes.lng, radio: antes.radio } : null };
}

// Arma el mensaje como el real y lo responde el simulador, sin red. El usuario y la clave son de mentira a propósito
async function simular(empresaId, ctx, proceso, variables) {
  const problemas = validarVariables(proceso, variables);
  if (problemas.length) throw new ErrorHttp(422, 'Faltan datos', problemas);
  const v = variablesDeSolicitud(xmlRegistro({ usuario: 'PILOTO', clave: 'SIMULADO', proceso, variables }));
  const registros = await PilotoGps.find({ empresa: empresaId, viaje: ctx.v._id, ok: true }).lean();
  const r = responderMonitoreo(proceso, v, { registros, manifiesto: { placa: ctx.v.placa, tipo: ctx.tipo, citas: ctx.citas } });
  const xml = r.ok ? `<root><ingresoid>${Date.now()}</ingresoid></root>` : `<root><ErrorMSG>SIMULADOR: ${escXml(r.error)}</ErrorMSG></root>`;
  return { ...interpretarRegistro(`<return>${escXml(xml)}</return>`), variables: v, anula: r.anula };
}
async function comunes(empresaId, v) {
  const e = await Empresa.findById(empresaId).select('nit dv rndc.nitMonitoreoFlota').lean();
  return [['NUMIDGPS', txt(e.rndc?.nitMonitoreoFlota).replace(/\D/g, '') || `${e.nit}${e.dv || ''}`], ['INGRESOIDMANIFIESTO', v.manifiesto.radicado], ['NUMPLACA', v.placa]];
}
const ficha = (ctx, usuarioId) => ({ viaje: ctx.v._id, manifiesto: ctx.v.manifiesto.numero, radicadoManifiesto: ctx.v.manifiesto.radicado, usuario: usuarioId });

/** Proceso 60 de prueba. datos: { punto, llegada: {fecha, hora}, salida: {fecha, hora} | null, sinSalida } */
export async function probarRegistro(empresaId, viajeId, usuarioId, datos) {
  const d = await detalle(empresaId, viajeId); const p = d.puntos.find(x => x.codigo === datos.punto);
  if (d.urbano) throw new ErrorHttp(409, 'El manifiesto municipal o urbano no lleva monitoreo');
  if (!p.ubicacion) throw new ErrorHttp(409, `Ubique primero en el mapa la sede de ${p.nombre.toLowerCase()}`);
  const ctx = await viajeDelPiloto(empresaId, viajeId);
  const salida = datos.sinSalida ? null : datos.salida;
  const r = await simular(empresaId, ctx, 60, [...await comunes(empresaId, ctx.v), ['CODPUNTOCONTROL', String(datos.punto)],
    ['LATITUD', p.ubicacion.lat.toFixed(6)], ['LONGITUD', p.ubicacion.lng.toFixed(6)], ['FECHALLEGADA', ddmm(datos.llegada.fecha)], ['HORALLEGADA', datos.llegada.hora],
    ['FECHASALIDA', salida ? ddmm(salida.fecha) : ''], ['HORASALIDA', salida?.hora || ''], ['SINSALIDA', datos.sinSalida ? 'S' : '']]);
  const mismo = (a, b) => (a?.fecha || '') === (b?.fecha || '') && (a?.hora || '') === (b?.hora || '');
  const det = p.detectado ? { llegada: p.detectado.llegada, salida: p.detectado.salida } : null;
  await PilotoGps.create({ empresa: empresaId, ...ficha(ctx, usuarioId), proceso: 60, punto: datos.punto, variables: r.variables, detectado: det,
    corregido: !det || !mismo(det.llegada, datos.llegada) || !mismo(det.salida, salida), ok: r.ok, radicado: r.radicado, mensaje: r.mensaje });
  return { ok: r.ok, radicado: r.radicado, mensaje: r.mensaje };
}

/** Proceso 46 de prueba. Las novedades 2 a 5 son de todo el manifiesto; la 1 y la 6, de un punto. */
export async function probarNovedad(empresaId, viajeId, usuarioId, { novedad, punto }) {
  const ctx = await viajeDelPiloto(empresaId, viajeId);
  if (ctx.tipo === 'U') throw new ErrorHttp(409, 'El manifiesto municipal o urbano no lleva monitoreo');
  const conPunto = [1, 6].includes(novedad);
  if (conPunto && !punto) throw new ErrorHttp(422, 'Elija si la novedad es del cargue o del descargue');
  const r = await simular(empresaId, ctx, 46, [...await comunes(empresaId, ctx.v), ['CODPUNTOCONTROL', conPunto ? String(punto) : ''], ['CODNOVEDAD', String(novedad)]]);
  await PilotoGps.create({ empresa: empresaId, ...ficha(ctx, usuarioId), proceso: 46, punto: conPunto ? punto : null, variables: r.variables, ok: r.ok, radicado: r.radicado, mensaje: r.mensaje });
  return { ok: r.ok, radicado: r.radicado, mensaje: r.mensaje };
}

/** Proceso 68 de prueba: anula un registro para poder repetirlo. El registro no se borra. */
export async function anularRegistro(empresaId, viajeId, envioId, motivo) {
  const ctx = await viajeDelPiloto(empresaId, viajeId);
  const e = await PilotoGps.findOne({ empresa: empresaId, _id: envioId, viaje: ctx.v._id, proceso: 60, ok: true, anulado: false }).lean();
  if (!e) throw new ErrorHttp(404, 'Ese registro no existe o ya está anulado');
  const r = await simular(empresaId, ctx, 68, [(await comunes(empresaId, ctx.v))[0], ['INGRESOIDRMM', e.radicado], ...(await comunes(empresaId, ctx.v)).slice(1), ['CODPUNTOCONTROL', String(e.punto)], ['OBSERVACIONES', motivo]]);
  if (r.ok) await PilotoGps.updateOne({ empresa: empresaId, _id: e._id }, { $set: { anulado: true, anuladoEn: new Date(), anuladoMotivo: motivo } });
  return { ok: r.ok, radicado: r.radicado, mensaje: r.mensaje };
}
