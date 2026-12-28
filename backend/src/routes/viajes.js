// Viajes (bitácora). Cada viaje concentra los datos operativos y el estado de
// sus documentos en el RNDC (remesa, manifiesto y cumplidos).
import { Router } from 'express';
import { paginacion, listarPagina } from '../utils/paginacion.js';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Viaje, Cliente, Tarifa, Tercero, Vehiculo, PlantillaWhatsapp, siguiente, proximo, pob } from '../models/index.js';
import { autenticar, permitir, soloEmpresa, deEmpresa, ErrorHttp } from '../middleware/auth.js';
import { P, tienePermiso } from '../config/permisos.js';
import { auditar, cambios } from '../services/auditoria.js';
import { filtroPlazo } from '../services/alertasRndc.js';
import { mensajesPorCliente, PLANTILLA_BASE, MARCADORES } from '../services/whatsapp.js';
import { asegurarMesAbierto } from '../services/gestion/cierre.js';
import { exigirDocumentosVigentes, registrarAutorizacion } from '../services/gestion/documentos.js';
import { reglasDe, pesoPorTamano } from '../services/gestion/reglas.js';
import { lineaLiquidacion, respaldosAuxiliar } from '../services/calculos.js';
import * as liq from '../services/gestion/liquidacionConductor.js';
import { parseFecha, hoyColombia, escaparRegex } from '../utils/texto.js';
import { auxiliarYaPagado, saldoViaje, utilidadViaje, valoresDesdeTarifa } from '../services/calculos.js';
// Autorización del administrador para registrar con documentos vencidos (CA-06)
export const autorizacionSchema = z.object({ email: z.string().trim().max(120), clave: z.string().max(100), codigo: z.string().max(10).optional().default(''),
  motivo: z.string().trim().max(300) }).optional();
import * as rastreo from '../services/rastreo/surtrack.js';
import { asegurarSoporte } from '../services/gestion/soporteInterno.js';
import { bloqueoCambio, bloqueoDocumento, exigirSinDocumento, soporteVigente } from '../services/gestion/bloqueoDocumento.js';
import { exigirNoFacturado, bloqueadosPorRelacion } from '../services/gestion/relaciones.js';
import { datosSeguro, limiteSeguro } from '../services/gestion/seguros.js';
import { nombreCompleto } from '../utils/nombres.js';
import { facturasDe, filtroFactura } from '../services/rndc/facturasRemesa.js';
import { cruceDe, diferenciasDe } from '../services/gestion/cruceFinanciero.js';
import { registrarUso } from '../services/usoMaestros.js';

const r = Router();
r.use(autenticar, soloEmpresa);

const oid = z.string().refine(v => mongoose.isValidObjectId(v), 'identificador inválido');
const dinero = z.coerce.number().min(0);
const viajeSchema = z.object({
  fecha: z.union([z.string(), z.date()]).transform(v => parseFecha(v)).refine(Boolean, 'fecha inválida'),
  cliente: oid,
  tarifaRef: oid.nullable().optional(),
  destino: z.string().trim().min(2).max(120),
  codOrigen: z.string().trim().regex(/^(\d{8})?$/, 'DIVIPOLA de 8 dígitos').optional(),
  codDestino: z.string().trim().regex(/^(\d{8})?$/, 'DIVIPOLA de 8 dígitos').optional(),
  placa: z.string().trim().toUpperCase().transform(v => v.replace(/[\s-]/g, '')).pipe(z.string().regex(/^[A-Z0-9]{5,6}$/, 'placa inválida')),
  remolque: z.string().trim().toUpperCase().max(6).optional(),
  conductor: oid,
  titular: oid.nullable().optional(),
  destinatario: z.object({ tipoId: z.string().trim().max(1).optional().default(''), numId: z.string().trim().max(15).optional().default(''),
    sede: z.string().trim().max(6).optional().default('') }).optional(),
  remitente: z.object({ tipoId: z.string().trim().toUpperCase().max(1).optional().default(''), numId: z.string().trim().transform(v => v.replace(/\D/g, '')).pipe(z.string().max(15)).optional().default(''),
    sede: z.string().trim().max(6).optional().default('') }).optional(),
  pesoKg: dinero.optional(), cantidad: dinero.optional(), conAuxiliar: z.boolean().optional(),
  diasAuxiliar: z.coerce.number().int().min(0).max(5, 'el auxiliar va de 1 a 5 días').optional(), planilla: z.string().trim().max(30).optional(),
  auxiliarPagado: z.boolean().nullable().optional(),
  tarifa: dinero.optional(), flete: dinero.optional(), anticipo: dinero.optional(),
  observaciones: z.string().trim().max(500).optional(),
  licencia: z.string().trim().max(40).optional(),
  // N° de manifiesto escrito a mano (opcional): se usa al expedir en el RNDC
  numeroManifiesto: z.string().trim().max(15).transform(n => n.replace(/^\D*\d+/, x => x.toUpperCase())).optional(),
  historico: z.boolean().optional(),
  requiereManifiesto: z.boolean().optional(),
  origen: z.enum(['viajes', 'manifiesto']).optional(),
});

// El titular del manifiesto sale del vehículo (titular habitual); si no tiene, es el conductor (null).
export async function titularDePlaca(empresaId, placa) {
  const v = await Vehiculo.findOne({ empresa: empresaId, placa }).select('titularHabitual').lean();
  return v?.titularHabitual || null;
}
// Cliente o destino corregidos (sin documentos vigentes en el RNDC): lo anterior no pasa al nuevo.
// Con otro cliente, el origen vuelve a salir de su sede y el viaje queda por reportar,
// para que salga en el mensaje del cliente correcto.
export function corregirCliente(v, d) {
  const cambiaCliente = !!d.cliente && d.cliente !== String(v.cliente);
  const cambiaDestino = d.tarifaRef !== undefined && String(d.tarifaRef || '') !== String(v.tarifaRef || '');
  if (!cambiaCliente && !cambiaDestino) return;
  if (d.destinatario === undefined) d.destinatario = { tipoId: '', numId: '', sede: '' };
  d.codDestinoManifiesto = '';
  d['ajustesRndc.remesa'] = {};
  if (!cambiaCliente) return;
  if (d.tarifaRef === undefined) d.tarifaRef = null;
  d.codOrigen = '';
  if (d.remitente === undefined) d.remitente = { tipoId: '', numId: '', sede: '' };
  d['reporteWhatsapp.fecha'] = null;
  d['reporteWhatsapp.usuario'] = null;
}
// «Manifiesto» del formulario → número manual del manifiesto para el RNDC
function numeroManifiestoA(d) {
  if (d.numeroManifiesto === undefined) return;
  d['numerosManuales.manifiesto'] = d.numeroManifiesto; delete d.numeroManifiesto;
}

const POBLAR = (req) => [
  pob(req.empresaId, 'cliente', 'nombre nit dv tipoId seguros'),
  pob(req.empresaId, 'conductor', 'nombres apellido1 apellido2 numId tipoId celular whatsappAutorizado'),
  pob(req.empresaId, 'titular', 'nombres apellido1 apellido2 numId tipoId'),
];

const nombreTercero = (t) => (t ? nombreCompleto(t) : '');
function presentar(v) {
  const { valoresRndc, ...resto } = v;             // los valores del RNDC se ven en el cruce (GET /:id/cruce), con su permiso
  return { ...resto, conductorNombre: nombreTercero(v.conductor) || v.conductorNombre || '', titularNombre: nombreTercero(v.titular),
    saldo: saldoViaje(v), utilidad: utilidadViaje(v), auxiliarPagado: auxiliarYaPagado(v), bloqueo: bloqueoDocumento(v) };
}

// Verifica que todas las referencias pertenezcan a la empresa del usuario.
async function validarReferencias(req, d) {
  const chequeos = [];
  if (d.cliente) chequeos.push(Cliente.exists(deEmpresa(req, { _id: d.cliente })).then(x => x || 'cliente'));
  if (d.tarifaRef) chequeos.push(Tarifa.exists(deEmpresa(req, { _id: d.tarifaRef, cliente: d.cliente })).then(x => x || 'destino/tarifa'));
  if (d.conductor) chequeos.push(Tercero.exists(deEmpresa(req, { _id: d.conductor })).then(x => x || 'conductor'));
  if (d.titular) chequeos.push(Tercero.exists(deEmpresa(req, { _id: d.titular })).then(x => x || 'titular'));
  const malos = (await Promise.all(chequeos)).filter(x => typeof x === 'string');
  if (malos.length) throw new ErrorHttp(400, `Datos que no pertenecen a su empresa: ${malos.join(', ')}`);
}

// «Por enviar» en Manifiestos: solo lo ya reportado por WhatsApp. También lo creado desde Manifiestos
// y lo que ya tiene la remesa aceptada, que no se puede dejar sin terminar.
const LISTOS_PARA_MANIFIESTO = [{ 'reporteWhatsapp.fecha': { $ne: null } }, { origen: 'manifiesto' }, { 'remesa.estado': 'aceptado' }];

function filtroLista(req) {
  const f = deEmpresa(req);
  const desde = parseFecha(req.query.desde); const hasta = parseFecha(req.query.hasta);
  if (desde || hasta) f.fecha = { ...(desde ? { $gte: desde } : {}), ...(hasta ? { $lte: hasta } : {}) };
  if (req.query.cliente && mongoose.isValidObjectId(req.query.cliente)) f.cliente = req.query.cliente;
  if (req.query.estado) f.estado = { $in: String(req.query.estado).split(',') };
  if (req.query.placa) f.placa = new RegExp(escaparRegex(String(req.query.placa).toUpperCase()));
  if (req.query.sinLiquidar === '1') f.liquidacion = null;
  if (req.query.historico === '0') f.historico = { $ne: true };
  if (req.query.historico === '1') f.historico = true;
  // Solo los viajes que deben expedir remesa y manifiesto (módulo Manifiestos RNDC)
  if (req.query.rndc === '1') f.requiereManifiesto = { $ne: false };
  // Viajes sin manifiesto del RNDC (pestaña «Soporte interno»)
  if (req.query.soporte === '1') f.requiereManifiesto = false;
  // Estado del soporte interno: vigente (sin cumplir), cumplido o anulado
  if (['vigente', 'cumplido', 'anulado'].includes(req.query.soporteEstado)) f['soporteInterno.estado'] = req.query.soporteEstado === 'vigente' ? { $in: ['', null] } : req.query.soporteEstado;
  // Con remesa o manifiesto anulados en el RNDC: fuera de «Por enviar» (anulados=0) o solo ellos (anulados=1)
  const anulado = [{ 'remesa.estado': 'anulado' }, { 'manifiesto.estado': 'anulado' },
    { 'anuladoBase.remesa': { $nin: ['', null] }, 'remesa.estado': { $ne: 'aceptado' } },
    { 'anuladoBase.manifiesto': { $nin: ['', null] }, 'manifiesto.estado': { $ne: 'aceptado' } }];
  if (req.query.reportados === '1') (f.$and ||= []).push({ $or: LISTOS_PARA_MANIFIESTO });
  if (req.query.anulados === '0') f.$nor = anulado;
  if (req.query.anulados === '1') (f.$and ||= []).push({ $or: anulado });
  // Semáforo del RNDC: manifiestos sin cumplir vencidos (más de 5 días hábiles) o por vencer (días 4 y 5)
  const plazo = filtroPlazo(req.query.plazoRndc);
  if (plazo) (f.$and ||= []).push(plazo);
  if (req.query.q) {
    const re = new RegExp(escaparRegex(req.query.q), 'i');
    f.$or = [{ destino: re }, { placa: re }, { 'manifiesto.numero': re }, { 'remesa.numero': re }, { observaciones: re }, { conductorNombre: re }, { planilla: re }];
  }
  return f;
}

r.get('/', permitir(P.VIAJES_VER), async (req, res) => {
  // Página con cursor para la contigua y total/sumas solo en la primera (ver utils/paginacion.js)
  const p = paginacion(req.query, { porDefecto: 100, maximo: 1000, minimo: 1 });
  const { pagina, limite } = p;
  const filtro = filtroLista(req);
  // Buscar también por el nombre completo del conductor vinculado (los importados guardaron solo el nombre corto del Excel)
  if (req.query.q && filtro.$or) {
    const palabras = String(req.query.q).trim().split(/\s+/).filter((w) => w.length > 1).slice(0, 6).map((w) => new RegExp(escaparRegex(w), 'i'));
    if (palabras.length) {
      const ids = await Tercero.find(deEmpresa(req, { roles: 'conductor', $and: palabras.map((re) => ({ $or: [{ nombres: re }, { apellido1: re }, { apellido2: re }, { numId: re }] })) }))
        .select('_id').limit(200).lean();
      if (ids.length) filtro.$or.push({ conductor: { $in: ids.map((t) => t._id) } });
    }
  }
  // En la agregación los identificadores no se convierten solos
  const filtroAgg = { ...filtro, empresa: new mongoose.Types.ObjectId(String(req.empresaId)) };
  if (typeof filtroAgg.cliente === 'string') filtroAgg.cliente = new mongoose.Types.ObjectId(filtroAgg.cliente);
  const factura = z.enum(['', 'con', 'sin', 'vencida', 'sinConsultar']).catch('').parse(req.query.factura);
  if (factura) { const c = await filtroFactura(req.empresaId, factura); filtro.$and = [...(filtro.$and || []), c]; filtroAgg.$and = filtro.$and; }
  // Total y sumas de todo el filtro solo en la primera página (o si se piden con contar=1): en las demás el navegador ya los tiene
  const contar = p.contar;
  const [{ items: listaSinAux, total }, sumas] = await Promise.all([
    // El N° de viaje es único por empresa: el orden (fecha, número) coincide con los índices y no necesita desempate
    listarPagina(Viaje, filtro, p, { orden: { fecha: -1, numero: -1 }, unico: true, populate: POBLAR(req) }),
    // Totales de TODO el filtro (no solo de la página cargada)
    contar ? Viaje.aggregate([{ $match: filtroAgg }, { $group: { _id: null, flete: { $sum: '$flete' }, anticipo: { $sum: '$anticipo' }, tarifa: { $sum: '$tarifa' } } }]) : null,
  ]);
  const lista = await conAuxiliar(req, listaSinAux);
  // Manifiestos: factura de cada remesa cumplida y diferencias de valores, según los permisos de quien consulta
  if (req.query.extras === '1') {
    const puede = (...ps) => ps.some(p => tienePermiso(req.usuario.rol, p));
    const [fact, dif] = await Promise.all([
      puede(P.RNDC_OPERAR, P.RNDC_CONSULTAR, P.LIQUIDACION_VER) ? facturasDe(req.empresaId, lista.filter(v => v.estado === 'cumplido').map(v => v.remesa?.numero)) : null,
      puede(P.LIQUIDACION_VER) ? diferenciasDe(req.empresaId, lista.map(v => v._id)) : null]);
    for (const v of lista) {
      if (fact && v.estado === 'cumplido' && v.remesa?.numero) v.facturaRndc = fact.get(v.remesa.numero) || { estado: 'sinConsultar', numero: '' };
      const d = dif?.get(String(v._id)); if (d) v.diferenciasRndc = d;
    }
  }
  // Sin coincidencias la agregación no devuelve grupo: las sumas son cero
  const s = sumas ? (sumas[0] || { flete: 0, anticipo: 0, tarifa: 0 }) : null;
  res.json({ total, pagina, limite, viajes: lista.map(presentar),
    ...(s ? { sumas: { flete: s.flete, anticipo: s.anticipo, tarifa: s.tarifa, saldo: s.flete - s.anticipo, ...(await sumasConductor(req, filtro)) } } : {}) });
});

// Auxiliar pagado al conductor de cada viaje de la página (columna «Auxiliar» de la lista)
async function conAuxiliar(req, viajes) {
  if (!viajes.length) return viajes;
  const tarifas = await Tarifa.find(deEmpresa(req, { cliente: { $in: [...new Set(viajes.map(v => String(v.cliente?._id || v.cliente)))] } })).lean();
  const porId = new Map(tarifas.map(t => [String(t._id), t])); const respaldo = respaldosAuxiliar(tarifas);
  return viajes.map(v => ({ ...v, auxiliar: lineaLiquidacion(v, porId.get(String(v.tarifaRef?._id || v.tarifaRef)), { respaldo: respaldo.get(String(v.cliente?._id || v.cliente)) }).totalAuxiliarPagado }));
}

// Cruce de valores: manifiesto, cumplido y pago al conductor (solo lectura)
r.get('/:id/cruce', permitir(P.LIQUIDACION_VER), async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ErrorHttp(400, 'Identificador inválido');
  res.json(await cruceDe(req.empresaId, req.params.id));
});

// Próximo N° de registro (sin consumirlo), para mostrarlo en el formulario
r.get('/siguiente-numero', permitir(P.VIAJES_VER), async (req, res) => res.json({ numero: await proximo(req.empresaId, 'viaje') }));

// Auxiliar pagado, retefuente y FOPAT de todos los viajes del filtro (mismas reglas de la liquidación del conductor)
async function sumasConductor(req, filtro) {
  const viajes = await Viaje.find(filtro).select('flete anticipo destino placa cliente tarifaRef conAuxiliar diasAuxiliar cobroManual cantidad').limit(20000).lean();
  if (!viajes.length) return { auxiliar: 0, retefuente: 0, fopat: 0 };
  const [reglas, tarifas, vehiculos] = await Promise.all([reglasDe(req.empresaId),
    Tarifa.find(deEmpresa(req, { cliente: { $in: [...new Set(viajes.map(v => String(v.cliente)))] } })).lean(),
    Vehiculo.find(deEmpresa(req, { placa: { $in: [...new Set(viajes.map(v => v.placa))] } })).select('placa pbv aplicaFopat').lean()]);
  const porId = new Map(tarifas.map(t => [String(t._id), t])); const respaldo = respaldosAuxiliar(tarifas);
  const pbv = new Map(vehiculos.map(v => [v.placa, liq.pbvParaFopat(v)]));
  const t = { auxiliar: 0, retefuente: 0, fopat: 0 };
  for (const v of viajes) {
    const flete = Number(v.flete) || 0;
    t.auxiliar += lineaLiquidacion(v, porId.get(String(v.tarifaRef)), { respaldo: respaldo.get(String(v.cliente)) }).totalAuxiliarPagado;
    t.retefuente += liq.retefuente(flete, reglas); t.fopat += liq.fopat(flete, pbv.get(v.placa), v.destino, reglas);
  }
  return t;
}

r.get('/resumen', permitir(P.VIAJES_VER), async (req, res) => {
  const hoy = hoyColombia();
  const inicioMes = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1));
  const base = { empresa: new mongoose.Types.ObjectId(String(req.empresaId)) };
  const [hoyN, porEstado, mes] = await Promise.all([
    Viaje.countDocuments(deEmpresa(req, { fecha: hoy })),
    // Los históricos importados del Excel no cuentan como pendientes de RNDC
    // Igual que «Por enviar» en Manifiestos RNDC: reportados, sin históricos, sin los que no requieren manifiesto y sin anulados
    Viaje.aggregate([{ $match: { ...base, historico: { $ne: true }, requiereManifiesto: { $ne: false }, $or: LISTOS_PARA_MANIFIESTO,
      $nor: [{ 'remesa.estado': 'anulado' }, { 'manifiesto.estado': 'anulado' }] } }, { $group: { _id: '$estado', n: { $sum: 1 } } }]),
    Viaje.aggregate([{ $match: { ...base, fecha: { $gte: inicioMes }, estado: { $ne: 'anulado' } } },
      { $group: { _id: null, viajes: { $sum: 1 }, tarifa: { $sum: '$tarifa' }, flete: { $sum: '$flete' }, anticipo: { $sum: '$anticipo' } } }]),
  ]);
  const estados = Object.fromEntries(porEstado.map(x => [x._id, x.n]));
  // Tablero de inicio: tendencia de 14 días, mes anterior al mismo día, clientes, rechazos, en ruta y últimos viajes
  const desde14 = new Date(hoy.getTime() - 13 * 86400000);
  const inicioAnt = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - 1, 1));
  const mismoDiaAnt = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - 1, Math.min(hoy.getUTCDate(), 28), 23, 59));
  const vivos = { ...base, estado: { $ne: 'anulado' } };
  const [serie, mesAnt, clientes, rechazos, enRuta, ultimos] = await Promise.all([
    Viaje.aggregate([{ $match: { ...vivos, fecha: { $gte: desde14 } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$fecha' } }, viajes: { $sum: 1 }, tarifa: { $sum: '$tarifa' } } }]),
    Viaje.aggregate([{ $match: { ...vivos, fecha: { $gte: inicioAnt, $lte: mismoDiaAnt } } },
      { $group: { _id: null, viajes: { $sum: 1 }, tarifa: { $sum: '$tarifa' } } }]),
    Viaje.aggregate([{ $match: { ...vivos, fecha: { $gte: inicioMes } } },
      { $group: { _id: '$cliente', viajes: { $sum: 1 }, tarifa: { $sum: '$tarifa' } } }, { $sort: { tarifa: -1 } }, { $limit: 5 },
      { $lookup: { from: 'clientes', localField: '_id', foreignField: '_id', as: 'c' } }]),
    Viaje.countDocuments(deEmpresa(req, { historico: { $ne: true }, requiereManifiesto: { $ne: false },
      $or: [{ 'remesa.estado': 'rechazado' }, { 'manifiesto.estado': 'rechazado' }], estado: { $in: ['registrado', 'remesa'] } })),
    Viaje.countDocuments(deEmpresa(req, { 'rastreo.activo': true })),
    Viaje.find(deEmpresa(req, {})).sort({ createdAt: -1 }).limit(6)
      .select('numero fecha placa destino estado conductorNombre tarifa cliente requiereManifiesto').populate(pob(req.empresaId, 'cliente', 'nombre')).lean(),
  ]);
  const porDia = new Map(serie.map(x => [x._id, x]));
  const dias = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(desde14.getTime() + i * 86400000).toISOString().slice(0, 10);
    return { dia: d, viajes: porDia.get(d)?.viajes || 0, tarifa: porDia.get(d)?.tarifa || 0 };
  });
  // Seguros por anular (el día siguiente antes de las 9:00 a. m.)
  const segs = await Viaje.find(deEmpresa(req, { 'seguro.marcado': true, estado: { $ne: 'anulado' }, 'manifiesto.estado': { $ne: 'anulado' } }))
    .select('estado manifiesto seguro createdAt').lean();
  const ahoraS = new Date();
  const seguros = { pendientes: segs.length, vencidos: segs.filter(v => limiteSeguro(v) < ahoraS).length };
  res.json({ hoy: hoyN, estados, seguros, mes: mes[0] || { viajes: 0, tarifa: 0, flete: 0, anticipo: 0 },
    mesAnterior: mesAnt[0] || { viajes: 0, tarifa: 0 }, dias, rechazos, enRuta,
    clientes: clientes.map(c => ({ nombre: c.c?.[0]?.nombre || 'Sin cliente', viajes: c.viajes, tarifa: c.tarifa })),
    ultimos: ultimos.map(v => ({ _id: v._id, numero: v.numero, fecha: v.fecha, placa: v.placa, destino: v.destino, estado: v.estado,
      conductor: v.conductorNombre, cliente: v.cliente?.nombre || '', tarifa: v.tarifa, sinManifiesto: v.requiereManifiesto === false })) });
});

// ── Reporte de vehículos por WhatsApp (plantillas editables) ──────────────
const plantillaSchema = z.object({
  nombre: z.string().trim().min(2).max(60),
  encabezado: z.string().max(1000).optional().default(''),
  linea: z.string().min(1, 'Escriba el texto de cada viaje').max(1000),
  separador: z.enum(['blanco', 'linea', 'guiones']).optional().default('blanco'),
  pie: z.string().max(1000).optional().default(''),
  predeterminada: z.boolean().optional().default(false),
});

async function viajesDelReporte(req, fecha, incluirReportados) {
  const filtro = deEmpresa(req, { fecha, estado: { $ne: 'anulado' } });
  if (!incluirReportados) filtro['reporteWhatsapp.fecha'] = null;
  const viajes = (await Viaje.find(filtro).sort({ numero: 1 }).populate(POBLAR(req))
    .populate(pob(req.empresaId, 'cliente', 'nombre whatsapp seguros')).lean()).map(presentar);
  // Auxiliar pagado al conductor de cada viaje (para el reporte y la opción «Unificar auxiliar»)
  const tarifas = viajes.length ? await Tarifa.find(deEmpresa(req, { cliente: { $in: [...new Set(viajes.map(v => String(v.cliente?._id)))] } })).lean() : [];
  const porId = new Map(tarifas.map(t => [String(t._id), t])); const respaldo = respaldosAuxiliar(tarifas);
  return viajes.map(v => ({ ...v, auxiliar: lineaLiquidacion(v, porId.get(String(v.tarifaRef)), { respaldo: respaldo.get(String(v.cliente?._id)) }).totalAuxiliarPagado }));
}

// Plantilla pedida, la predeterminada de la empresa o la de la plataforma.
async function plantillaDe(req, id) {
  if (id && id !== 'base' && mongoose.isValidObjectId(id)) {
    const p = await PlantillaWhatsapp.findOne(deEmpresa(req, { _id: id })).lean();
    if (p) return p;
  }
  if (id === 'base') return { _id: 'base', ...PLANTILLA_BASE };
  return (await PlantillaWhatsapp.findOne(deEmpresa(req, { predeterminada: true })).lean()) || { _id: 'base', ...PLANTILLA_BASE };
}

r.get('/reporte-whatsapp', permitir(P.VIAJES_VER), async (req, res) => {
  const fecha = parseFecha(req.query.fecha) || hoyColombia();
  const plantilla = await plantillaDe(req, req.query.plantilla);
  const viajes = await viajesDelReporte(req, fecha, req.query.incluirReportados === '1');
  // unificar=id1,id2: viajes cuyo auxiliar se unifica en el mensaje (unificarAuxiliar=1: todos)
  const opciones = { unificarAuxiliar: req.query.unificarAuxiliar === '1' };
  if (req.query.unificar !== undefined) opciones.unificarIds = new Set(String(req.query.unificar).split(',').filter(Boolean));
  // Con seleccion=1 el mensaje lleva solo los viajes elegidos (ninguno si no se eligió nada)
  const elegidos = req.query.seleccion === '1'
    ? (() => { const ids = new Set(String(req.query.viajes || '').split(',').filter(Boolean)); return viajes.filter(v => ids.has(String(v._id))); })()
    : viajes;
  res.json({
    fecha, plantilla: plantilla._id,
    // Valores originales del viaje (la unificación del auxiliar solo cambia el texto del mensaje)
    viajes: viajes.map(v => ({ _id: v._id, numero: v.numero, placa: v.placa, conductor: v.conductorNombre, destino: v.destino,
      cliente: v.cliente?.nombre || '', reportado: !!v.reporteWhatsapp?.fecha, reportadoEn: v.reporteWhatsapp?.fecha || null,
      permiteSeguro: !!v.cliente?.seguros, seguro: !!v.seguro?.marcado,
      flete: Number(v.flete) || 0, anticipo: Number(v.anticipo) || 0, auxiliar: Number(v.auxiliar) || 0, diasAuxiliar: v.auxiliar ? (Number(v.diasAuxiliar) || 1) : 0 })),
    mensajes: mensajesPorCliente(elegidos, fecha, new Date(), plantilla, opciones),
  });
});

// Cuántos viajes del día faltan por reportar por WhatsApp (el número del botón «Reporte por WhatsApp» en Viajes)
r.get('/por-reportar', permitir(P.VIAJES_VER), async (req, res) => {
  const fecha = parseFecha(req.query.fecha) || hoyColombia();
  const cantidad = await Viaje.countDocuments(deEmpresa(req, { fecha, estado: { $ne: 'anulado' }, 'reporteWhatsapp.fecha': null }));
  res.json({ fecha, cantidad });
});

// Vista previa de una plantilla en edición con los viajes de la fecha (no guarda nada).
r.post('/reporte-whatsapp/vista-previa', permitir(P.VIAJES_VER), async (req, res) => {
  const d = z.object({ fecha: z.string().optional(), plantilla: plantillaSchema.partial({ nombre: true }), unificarAuxiliar: z.boolean().optional().default(false) }).parse(req.body);
  const fecha = parseFecha(d.fecha) || hoyColombia();
  const viajes = await viajesDelReporte(req, fecha, true);
  res.json({ fecha, mensajes: mensajesPorCliente(viajes, fecha, new Date(), d.plantilla, { unificarAuxiliar: d.unificarAuxiliar }) });
});

r.get('/plantillas-whatsapp', permitir(P.VIAJES_VER), async (req, res) => {
  const propias = await PlantillaWhatsapp.find(deEmpresa(req)).sort({ nombre: 1 }).lean();
  res.json({ marcadores: MARCADORES, plantillas: [{ _id: 'base', ...PLANTILLA_BASE, predeterminada: !propias.some(p => p.predeterminada), base: true }, ...propias] });
});

async function guardarPlantilla(req, res, existente) {
  const d = plantillaSchema.parse(req.body);
  if (d.predeterminada) await PlantillaWhatsapp.updateMany(deEmpresa(req, { predeterminada: true }), { $set: { predeterminada: false } });
  let p;
  if (existente) { existente.set(d); p = await existente.save(); }
  else p = await PlantillaWhatsapp.create({ ...d, empresa: req.empresaId, creadoPor: req.usuario._id });
  await auditar(req, existente ? 'editar_plantilla_whatsapp' : 'crear_plantilla_whatsapp', { entidad: 'PlantillaWhatsapp', entidadId: p._id, detalle: { nombre: p.nombre } });
  res.status(existente ? 200 : 201).json(p);
}
r.post('/plantillas-whatsapp', permitir(P.VIAJES_REGISTRAR), (req, res) => guardarPlantilla(req, res, null));
r.put('/plantillas-whatsapp/:id', permitir(P.VIAJES_REGISTRAR), async (req, res) => {
  const p = mongoose.isValidObjectId(req.params.id) && await PlantillaWhatsapp.findOne(deEmpresa(req, { _id: req.params.id }));
  if (!p) throw new ErrorHttp(404, 'Plantilla no encontrada (la de la plataforma no se modifica: cree una copia)');
  await guardarPlantilla(req, res, p);
});
r.delete('/plantillas-whatsapp/:id', permitir(P.VIAJES_REGISTRAR), async (req, res) => {
  const p = mongoose.isValidObjectId(req.params.id) && await PlantillaWhatsapp.findOneAndDelete(deEmpresa(req, { _id: req.params.id }));
  if (!p) throw new ErrorHttp(404, 'Plantilla no encontrada');
  await auditar(req, 'eliminar_plantilla_whatsapp', { entidad: 'PlantillaWhatsapp', entidadId: p._id, detalle: { nombre: p.nombre } });
  res.json({ ok: true });
});

// Marca los viajes como reportados (columna «Reportado» de la bitácora).
r.post('/reporte-whatsapp/marcar', permitir(P.VIAJES_REGISTRAR), async (req, res) => {
  const { viajes } = z.object({ viajes: z.array(oid).min(1).max(500) }).parse(req.body);
  const r2 = await Viaje.updateMany(deEmpresa(req, { _id: { $in: viajes } }),
    { $set: { 'reporteWhatsapp.fecha': new Date(), 'reporteWhatsapp.usuario': req.usuario._id } });
  await auditar(req, 'reporte_whatsapp', { entidad: 'Viaje', detalle: { viajes: viajes.length, marcados: r2.modifiedCount } });
  res.json({ marcados: r2.modifiedCount });
});

// Seguros pendientes de anular (manifiesto sin anular), con la hora límite: el día siguiente antes de las 9:00 a. m.
r.get('/seguros', permitir(P.VIAJES_VER), async (req, res) => {
  const lista = await Viaje.find(deEmpresa(req, { 'seguro.marcado': true, estado: { $ne: 'anulado' }, 'manifiesto.estado': { $ne: 'anulado' } }))
    .select('numero fecha placa conductorNombre destino cliente manifiesto remesa estado seguro createdAt').populate(pob(req.empresaId, 'cliente', 'nombre')).sort({ fecha: 1, numero: 1 }).lean();
  const ahora = new Date();
  res.json(lista.map(v => ({ _id: v._id, numero: v.numero, fecha: v.fecha, placa: v.placa, conductor: v.conductorNombre, destino: v.destino, cliente: v.cliente?.nombre || '',
    estado: v.estado, manifiesto: v.manifiesto?.numero || '', manifiestoEstado: v.manifiesto?.estado || '', ...datosSeguro(v, ahora) })).sort((a, b) => a.limite - b.limite));
});

// Marcar o quitar «seguro» (solo clientes con la opción de seguros)
r.post('/:id/seguro', permitir(P.VIAJES_REGISTRAR), async (req, res) => {
  const { marcado } = z.object({ marcado: z.boolean() }).parse(req.body);
  const v = await Viaje.findOne(deEmpresa(req, { _id: req.params.id })).populate(pob(req.empresaId, 'cliente', 'nombre seguros'));
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  if (marcado && !v.cliente?.seguros) throw new ErrorHttp(400, `El cliente ${v.cliente?.nombre || ''} no maneja seguros: actívelo en Clientes y tarifas`);
  if (v.estado === 'anulado' || v.manifiesto?.estado === 'anulado') throw new ErrorHttp(409, 'El manifiesto ya está anulado');
  // El soporte interno imprime el encabezado del seguro: con él vigente no se cambia. En el manifiesto es solo la alerta para anularlo
  if (soporteVigente(v)) exigirSinDocumento(v);
  v.seguro = marcado ? { marcado: true, fecha: v.seguro?.marcado ? v.seguro.fecha : new Date(), usuario: req.usuario._id } : { marcado: false, fecha: null, usuario: null };
  await v.save();
  await auditar(req, marcado ? 'marcar_seguro' : 'quitar_seguro', { entidad: 'Viaje', entidadId: v._id, detalle: { numero: v.numero, placa: v.placa } });
  res.json({ seguro: datosSeguro(v.toObject()) });
});

r.get('/:id', permitir(P.VIAJES_VER), async (req, res) => {
  const v = await Viaje.findOne(deEmpresa(req, { _id: req.params.id })).populate(POBLAR(req)).populate(pob(req.empresaId, 'tarifaRef')).lean();
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  res.json(presentar(v));
});

r.post('/', permitir(P.VIAJES_REGISTRAR), async (req, res) => {
  const rastrear = req.body?.rastrear === true;
  const autorizacion = autorizacionSchema.parse(req.body?.autorizacion);
  const d = viajeSchema.parse(req.body);
  if (d.numeroManifiesto) d.numerosManuales = { remesa: '', manifiesto: d.numeroManifiesto };
  delete d.numeroManifiesto;
  await validarReferencias(req, d);
  // La placa ya tiene viaje ese día: se confirma para no registrar (ni cobrar) dos veces el mismo viaje
  if (req.body?.confirmarRepetido !== true && d.origen !== 'manifiesto' && d.placa && d.fecha) {
    const mismos = await Viaje.find(deEmpresa(req, { placa: d.placa, fecha: d.fecha, estado: { $ne: 'anulado' } })).select('numero destino manifiesto.numero soporteInterno.mc').lean();
    if (mismos.length) throw new ErrorHttp(428, `La placa ${d.placa} ya tiene ${mismos.length === 1 ? 'un viaje' : `${mismos.length} viajes`} ese día. Si es el mismo viaje, no lo registre otra vez.`,
      mismos.map(x => `N° ${x.numero} · ${x.destino || 'sin destino'} · ${x.manifiesto?.numero || x.soporteInterno?.mc || 'sin documento'}`));
  }
  // Mes cerrado y documentos del viaje (licencia, SOAT y tecnomecánica vencidos no dejan registrar sin autorización del administrador)
  await asegurarMesAbierto(req.empresaId, d.fecha);
  const { avisos: avisosDocumentos, autorizado } = await exigirDocumentosVigentes(req.empresaId, { conductor: d.conductor, placa: d.placa }, autorizacion);
  // Con auxiliar: de 1 a 5 días (sin indicar, 1)
  if (d.conAuxiliar && !d.diasAuxiliar) d.diasAuxiliar = 1;
  // Valores sugeridos por la tarifa del destino cuando no se escriben
  if (d.tarifaRef) {
    const t = await Tarifa.findOne(deEmpresa(req, { _id: d.tarifaRef })).lean();
    const sug = valoresDesdeTarifa(t);
    for (const k of ['tarifa', 'flete', 'anticipo', 'pesoKg', 'codDestino']) if (d[k] === undefined || d[k] === '') d[k] = sug[k];
    if (!d.destinatario?.numId && sug.destinatario?.numId) d.destinatario = sug.destinatario;
  }
  // Remolque habitual / conductor del vehículo no se imponen: solo se sugieren en la interfaz.
  if (!d.titular) d.titular = await titularDePlaca(req.empresaId, d.placa);
  if (d.origen === 'manifiesto') d.requiereManifiesto = true;
  // Seguro marcado al registrar: queda antes de numerar el soporte interno, que lo imprime
  if (req.body?.seguro === true && await Cliente.exists(deEmpresa(req, { _id: d.cliente, seguros: true }))) d.seguro = { marcado: true, fecha: new Date(), usuario: req.usuario._id };
  const numero = await siguiente(req.empresaId, 'viaje');
  const cond = await Tercero.findOne(deEmpresa(req, { _id: d.conductor })).select('nombres apellido1 apellido2').lean();
  const v = await Viaje.create({ ...d, numero, conductorNombre: nombreTercero(cond), empresa: req.empresaId,
    creadoPor: req.usuario._id, actualizadoPor: req.usuario._id });
  // Sin manifiesto del RNDC: el soporte interno es obligatorio y se numera al registrar
  await asegurarSoporte(req.empresaId, v._id);
  await registrarUso(req.empresaId, v, { req, origen: `Viaje N° ${numero}` });
  await auditar(req, 'crear_viaje', { entidad: 'Viaje', entidadId: v._id, detalle: { numero, placa: v.placa, destino: v.destino } });
  if (autorizado) {
    await registrarAutorizacion(req.empresaId, autorizado, [v], req.usuario);
    await auditar(req, 'autorizar_documentos_vencidos', { entidad: 'Viaje', entidadId: v._id,
      detalle: { numero, administrador: autorizado.admin.email, motivo: autorizado.motivo, vencidos: autorizado.vencidos } });
  }
  // «Rastrear este viaje con Sur Track»: si falla, el viaje queda registrado igual y se avisa
  let errorRastreo = '';
  if (rastrear) {
    try {
      await rastreo.activar(req.empresaId, v._id, req.usuario._id);
      await auditar(req, 'activar_rastreo', { entidad: 'Viaje', entidadId: v._id });
    } catch (e) { errorRastreo = e.message; }
  }
  res.status(201).json({ ...presentar((await Viaje.findOne(deEmpresa(req, { _id: v._id })).populate(POBLAR(req)).lean())), avisosDocumentos, errorRastreo });
});

async function viajeEditable(req) {
  const v = await Viaje.findOne(deEmpresa(req, { _id: req.params.id }));
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  const propio = String(v.creadoPor) === String(req.usuario._id);
  if (!tienePermiso(req.usuario.rol, P.VIAJES_EDITAR_TODOS) && !propio) throw new ErrorHttp(403, 'Solo puede modificar los viajes que usted registró');
  if (v.liquidacion) throw new ErrorHttp(409, 'El viaje ya está en una liquidación de fletes');
  if (v.liquidacionConductor) throw new ErrorHttp(409, 'El viaje ya está liquidado al conductor: anule esa liquidación para modificarlo');
  await asegurarMesAbierto(req.empresaId, v.fecha);
  return v;
}

r.put('/:id', permitir(P.VIAJES_REGISTRAR), async (req, res) => {
  const v = await viajeEditable(req);
  let d = viajeSchema.partial().parse(req.body);
  // Con documento vigente solo se corrige el auxiliar (días y pagado): para lo demás primero se anula
  exigirSinDocumento(v, Object.keys(d));
  // En una relación de cobro facturada solo se corrigen observaciones y licencia
  if (Object.keys(d).some(k => !['observaciones', 'licencia'].includes(k))) await exigirNoFacturado(req.empresaId, [v._id]);
  if (d.numeroManifiesto !== undefined && v.manifiesto?.estado === 'aceptado') delete d.numeroManifiesto;
  numeroManifiestoA(d);
  if (d.fecha) await asegurarMesAbierto(req.empresaId, d.fecha);
  // Cambio de «¿Requiere manifiesto?» al editar: mismas reglas que el cambio desde la lista
  if (d.requiereManifiesto !== undefined && (v.requiereManifiesto !== false) !== d.requiereManifiesto) {
    if (v.estado !== 'registrado' || v.remesa?.estado === 'aceptado' || v.manifiesto?.estado === 'aceptado')
      throw new ErrorHttp(409, 'No se puede cambiar si requiere manifiesto: tiene documentos vigentes en el RNDC (anúlelos primero en Manifiestos)');
  }
  await validarReferencias(req, { ...d, cliente: d.cliente || (d.tarifaRef ? String(v.cliente) : undefined) });
  if (d.historico !== undefined && !tienePermiso(req.usuario.rol, P.VIAJES_EDITAR_TODOS)) throw new ErrorHttp(403, 'No puede cambiar el estado histórico del viaje');
  const antes = v.toObject();
  corregirCliente(v, d);
  if (d.conductor) {
    const cond = await Tercero.findOne(deEmpresa(req, { _id: d.conductor })).select('nombres apellido1 apellido2').lean();
    d.conductorNombre = nombreTercero(cond);
  }
  delete d.origen;
  // Si cambia la placa, el titular vuelve a tomarse del vehículo
  if (d.placa && d.placa !== v.placa && d.titular === undefined) d.titular = await titularDePlaca(req.empresaId, d.placa);
  v.set({ ...d, actualizadoPor: req.usuario._id });
  await v.save();
  await asegurarSoporte(req.empresaId, v._id);
  await registrarUso(req.empresaId, v, { req, origen: `Viaje N° ${v.numero}` });
  await auditar(req, 'editar_viaje', { entidad: 'Viaje', entidadId: v._id,
    detalle: { numero: v.numero, cambios: cambios(antes, v.toObject(), Object.keys(d)) } });
  res.json(presentar(await Viaje.findOne(deEmpresa(req, { _id: v._id })).populate(POBLAR(req)).lean()));
});

// Un documento del RNDC impide eliminar el viaje mientras tenga número o radicado y no esté anulado
// (anulado en el RNDC ya no cuenta: el historial queda en la auditoría y en los envíos al RNDC).
const docVigente = (d) => !!(d?.numero || d?.radicado) && d?.estado !== 'anulado';
export const conDocumentosVigentes = (v) => v.estado !== 'registrado' || docVigente(v.remesa) || docVigente(v.manifiesto);

// Solo se eliminan viajes sin documentos vigentes en el RNDC.
r.delete('/:id', permitir(P.VIAJES_REGISTRAR), async (req, res) => {
  const v = await viajeEditable(req);
  await exigirNoFacturado(req.empresaId, [v._id]);
  if (conDocumentosVigentes(v)) {
    throw new ErrorHttp(409, 'El viaje tiene documentos en el RNDC; debe anularlos en lugar de eliminar el viaje');
  }
  exigirSinDocumento(v);
  if (v.rastreo?.activo) await rastreo.finalizar(req.empresaId, v._id);
  await Viaje.deleteOne(deEmpresa(req, { _id: v._id }));
  await auditar(req, 'eliminar_viaje', { entidad: 'Viaje', entidadId: v._id, detalle: { numero: v.numero, placa: v.placa, destino: v.destino } });
  res.json({ ok: true });
});

// ── Acciones con varios viajes a la vez ─────────────────────────────────────
// Cada viaje se revisa con las mismas reglas que al editarlo uno por uno (permiso, liquidaciones, mes cerrado,
// relación facturada, documentos del RNDC). Con simular=true solo dice a cuáles se aplicaría y por qué se omiten los demás.
const ACCIONES_MASIVAS = ['auxiliar_pagado', 'auxiliar', 'valores', 'aplicar_tarifa', 'observaciones', 'no_facturar', 'manifiesto', 'eliminar'];
const masivoSchema = z.object({
  ids: z.array(oid).min(1).max(1000),
  accion: z.enum(ACCIONES_MASIVAS),
  valores: z.object({
    pagado: z.boolean().optional(), dias: z.coerce.number().int().min(0).max(5).optional(),
    flete: dinero.optional(), anticipo: dinero.optional(), tarifa: dinero.optional(),
    texto: z.string().trim().max(200).optional(), modo: z.enum(['agregar', 'reemplazar', 'quitar']).optional(),
    marcar: z.boolean().optional(), requiere: z.boolean().optional(),
  }).optional().default({}),
  simular: z.boolean().optional().default(true),
});
const NO_FACTURAR = '[NO FACTURAR]';
const pesosTxt = (n) => `$ ${Math.round(Number(n) || 0).toLocaleString('es-CO')}`;
const TITULO = { tarifa: 'Tarifa', flete: 'Flete', anticipo: 'Anticipo' };

// Cambios de una acción para un viaje: { set, texto }, { eliminar, texto } o { omitir: motivo }
export function cambioMasivo(v, accion, x, tarifa) {
  switch (accion) {
    case 'auxiliar_pagado': {
      if (!v.conAuxiliar) return { omitir: 'No lleva auxiliar' };
      if (auxiliarYaPagado(v) === !!x.pagado) return { omitir: x.pagado ? 'Ya está como pagado' : 'Ya está como pendiente' };
      return { set: { auxiliarPagado: !!x.pagado }, texto: x.pagado ? 'Auxiliar: pagado' : 'Auxiliar: pendiente de pago' };
    }
    case 'auxiliar': {
      const dias = Number(x.dias) || 0;
      if ((v.conAuxiliar ? (v.diasAuxiliar || 1) : 0) === dias) return { omitir: 'Ya tiene ese auxiliar' };
      return { set: { conAuxiliar: dias > 0, diasAuxiliar: dias, ...(dias ? {} : { auxiliarPagado: null }) }, texto: dias ? `Auxiliar: ${dias} día(s)` : 'Sin auxiliar' };
    }
    case 'valores': {
      const set = {}; const t = [];
      for (const k of ['tarifa', 'flete', 'anticipo']) {
        if (x[k] !== undefined && Number(v[k] || 0) !== Number(x[k])) { set[k] = x[k]; t.push(`${TITULO[k]} ${pesosTxt(v[k])} → ${pesosTxt(x[k])}`); }
      }
      return t.length ? { set, texto: t.join(' · ') } : { omitir: 'Ya tiene esos valores' };
    }
    case 'aplicar_tarifa': {
      if (!tarifa) return { omitir: 'No tiene tarifa (destino) registrada' };
      const sug = valoresDesdeTarifa(tarifa); const set = {}; const t = [];
      // Con documentos del RNDC el flete y el anticipo ya van en el manifiesto: solo se actualiza la tarifa del cliente
      const campos = v.estado === 'registrado' ? ['tarifa', 'flete', 'anticipo'] : ['tarifa'];
      for (const k of campos) {
        if (Number(v[k] || 0) !== Number(sug[k] || 0)) { set[k] = sug[k] || 0; t.push(`${TITULO[k]} ${pesosTxt(v[k])} → ${pesosTxt(sug[k])}`); }
      }
      return t.length ? { set, texto: t.join(' · ') } : { omitir: 'Ya tiene los valores de su tarifa' };
    }
    case 'observaciones': {
      const actual = String(v.observaciones || ''); const txt = String(x.texto || '');
      const nuevo = x.modo === 'reemplazar' ? txt
        : x.modo === 'quitar' ? actual.split(txt).join('').replace(/\s{2,}/g, ' ').trim()
          : [actual, txt].filter(Boolean).join(' ').trim();
      if (nuevo === actual) return { omitir: x.modo === 'quitar' ? 'No tiene ese texto' : 'Ya tiene esas observaciones' };
      if (nuevo.length > 500) return { omitir: 'Las observaciones pasarían de 500 caracteres' };
      return { set: { observaciones: nuevo }, texto: `Observaciones: «${nuevo || '(vacías)'}»` };
    }
    case 'no_facturar': {
      const actual = String(v.observaciones || ''); const tiene = actual.toUpperCase().includes(NO_FACTURAR);
      if (tiene === !!x.marcar) return { omitir: x.marcar ? 'Ya está marcado [NO FACTURAR]' : 'No está marcado [NO FACTURAR]' };
      const nuevo = x.marcar ? `${NO_FACTURAR} ${actual}`.trim().slice(0, 500) : actual.replace(/\[NO FACTURAR\]/ig, '').replace(/\s{2,}/g, ' ').trim();
      return { set: { observaciones: nuevo }, texto: x.marcar ? 'No se factura al cliente' : 'Vuelve a facturarse' };
    }
    case 'manifiesto': {
      // Solo impide el cambio lo que sigue vigente en el RNDC: una remesa anulada o un manifiesto rechazado o anulado
      // (p. ej. se envió por error) permiten pasarlo a soporte interno
      if (v.estado !== 'registrado' || v.remesa?.estado === 'aceptado' || v.manifiesto?.estado === 'aceptado') return { omitir: 'Tiene documentos vigentes en el RNDC: anúlelos primero en Manifiestos' };
      // Un soporte interno anulado no impide pasarlo al RNDC (queda su registro como anulado)
      if (v.soporteInterno?.mc && v.soporteInterno.estado !== 'anulado' && x.requiere) return { omitir: 'Ya tiene soporte interno vigente (anúlelo primero)' };
      if ((v.requiereManifiesto !== false) === !!x.requiere) return { omitir: x.requiere ? 'Ya lleva manifiesto' : 'Ya va con soporte interno' };
      return { set: { requiereManifiesto: !!x.requiere }, texto: x.requiere ? 'Lleva manifiesto del RNDC' : 'Sin manifiesto: soporte interno' };
    }
    case 'eliminar': {
      if (conDocumentosVigentes(v)) return { omitir: 'Tiene documentos vigentes en el RNDC: anúlelos en Manifiestos' };
      if (v.soporteInterno?.mc) return { omitir: 'Tiene soporte interno numerado: anúlelo primero' };
      return { eliminar: true, texto: 'Se elimina el viaje' };
    }
    default: return { omitir: 'Acción no válida' };
  }
}

r.post('/masivo', permitir(P.VIAJES_REGISTRAR), async (req, res) => {
  const d = masivoSchema.parse(req.body);
  const x = d.valores;
  if (d.accion === 'auxiliar_pagado' && x.pagado === undefined) throw new ErrorHttp(400, 'Indique si el auxiliar queda pagado o pendiente');
  if (d.accion === 'auxiliar' && x.dias === undefined) throw new ErrorHttp(400, 'Indique los días de auxiliar (0 = sin auxiliar)');
  if (d.accion === 'valores' && ['tarifa', 'flete', 'anticipo'].every((k) => x[k] === undefined)) throw new ErrorHttp(400, 'Escriba al menos un valor');
  if (d.accion === 'observaciones' && (!x.modo || (x.modo !== 'reemplazar' && !x.texto))) throw new ErrorHttp(400, 'Escriba el texto de las observaciones');
  if (d.accion === 'no_facturar' && x.marcar === undefined) throw new ErrorHttp(400, 'Indique si se marca o se quita');
  if (d.accion === 'manifiesto' && x.requiere === undefined) throw new ErrorHttp(400, 'Indique si llevan manifiesto');
  const ids = [...new Set(d.ids)];
  const viajes = await Viaje.find(deEmpresa(req, { _id: { $in: ids } })).populate(pob(req.empresaId, 'tarifaRef')).sort({ numero: 1 });
  const facturados = await bloqueadosPorRelacion(req.empresaId, viajes.map((v) => v._id));
  const todos = tienePermiso(req.usuario.rol, P.VIAJES_EDITAR_TODOS);
  const aplicables = []; const omitidos = [];
  for (const v of viajes) {
    const base = { _id: v._id, numero: v.numero, placa: v.placa, fecha: v.fecha, destino: v.destino };
    const omitir = (motivo) => omitidos.push({ ...base, motivo });
    if (v.estado === 'anulado') { omitir('Está anulado'); continue; }
    if (!todos && String(v.creadoPor) !== String(req.usuario._id)) { omitir('Solo puede modificar los viajes que usted registró'); continue; }
    if (v.liquidacion) { omitir('Está en una liquidación de fletes'); continue; }
    if (v.liquidacionConductor) { omitir('Ya está liquidado al conductor'); continue; }
    try { await asegurarMesAbierto(req.empresaId, v.fecha); } catch { omitir('El mes está cerrado'); continue; }
    const c = cambioMasivo(v.toObject(), d.accion, x, v.tarifaRef);
    if (c.omitir) { omitir(c.omitir); continue; }
    const campos = Object.keys(c.set || {});
    if (facturados.has(String(v._id)) && (c.eliminar || campos.some((k) => k !== 'observaciones'))) { omitir(`Está en la relación ${facturados.get(String(v._id))}, ya facturada`); continue; }
    const bloqueo = bloqueoCambio(v, campos);
    if (bloqueo) { omitir(bloqueo); continue; }
    aplicables.push({ ...base, cambio: c.texto, _c: c, _v: v });
  }
  const resumen = (l) => l.map(({ _c, _v, ...resto }) => resto);
  if (d.simular) return res.json({ aplicables: resumen(aplicables), omitidos, noEncontrados: ids.length - viajes.length });

  const aplicados = []; const fallidos = []; const editados = [];
  for (const a of aplicables) {
    try {
      if (a._c.eliminar) {
        if (a._v.rastreo?.activo) await rastreo.finalizar(req.empresaId, a._v._id);
        await Viaje.deleteOne(deEmpresa(req, { _id: a._v._id }));
        await auditar(req, 'eliminar_viaje', { entidad: 'Viaje', entidadId: a._v._id, detalle: { numero: a.numero, placa: a.placa, destino: a.destino, masivo: true } });
      } else {
        const antes = a._v.toObject();
        a._v.set({ ...a._c.set, actualizadoPor: req.usuario._id });
        await a._v.save();
        editados.push(a._v);
        if (a._c.set.requiereManifiesto === false || a._v.soporteInterno?.mc) await asegurarSoporte(req.empresaId, a._v._id);
        await auditar(req, 'editar_viaje', { entidad: 'Viaje', entidadId: a._v._id, detalle: { numero: a.numero, masivo: d.accion, cambios: cambios(antes, a._v.toObject(), Object.keys(a._c.set)) } });
      }
      aplicados.push({ _id: a._id, numero: a.numero, cambio: a.cambio, eliminado: !!a._c.eliminar });
    } catch (e) { fallidos.push({ _id: a._id, numero: a.numero, motivo: e.message }); }
  }
  await registrarUso(req.empresaId, editados, { req, origen: 'Cambio de varios viajes' });
  res.json({ aplicados, fallidos, omitidos });
});

// Placa principal del conductor (o la de su último viaje) para proponerla al registrar
r.get('/sugerencias/conductor/:id', permitir(P.VIAJES_VER), async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ErrorHttp(400, 'Identificador inválido');
  const t = await Tercero.findOne(deEmpresa(req, { _id: req.params.id })).select('placas placaPrincipal').lean();
  if (!t) throw new ErrorHttp(404, 'Conductor no encontrado');
  const ultimo = await Viaje.findOne(deEmpresa(req, { conductor: t._id })).sort({ fecha: -1, numero: -1 }).select('placa remolque').lean();
  res.json({ placa: t.placaPrincipal || t.placas?.[0] || ultimo?.placa || '', placas: t.placas || [], placaPrincipal: t.placaPrincipal || '', remolque: ultimo?.remolque || '' });
});

// Datos sugeridos para el formulario: tarifa del destino y conductor habitual de la placa.
r.get('/sugerencias/placa/:placa', permitir(P.VIAJES_VER), async (req, res) => {
  const placa = String(req.params.placa).toUpperCase().replace(/[\s-]/g, '');
  const v = await Vehiculo.findOne(deEmpresa(req, { placa })).populate(pob(req.empresaId, 'conductorHabitual', 'nombres apellido1 apellido2 numId')).lean();
  const ultimo = await Viaje.findOne(deEmpresa(req, { placa })).sort({ fecha: -1, numero: -1 }).select('conductor remolque titular').lean();
  res.json({ vehiculo: v, conductor: v?.conductorHabitual?._id || ultimo?.conductor || null, remolque: ultimo?.remolque || '', titular: v?.titularHabitual || null });
});

export default r;
