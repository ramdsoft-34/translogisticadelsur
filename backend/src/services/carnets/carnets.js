// Carnets de conductores: quién lo tiene, qué falta, generar, pedir datos a la app y mantener los dos lados iguales.
// La web es la dueña de los datos. La app (Sur Track) recibe el carnet ya dibujado y entrega lo que envía el conductor.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Cliente, Empresa, Tercero, Viaje } from '../../models/index.js';
import { SstColaborador, SstEmpresa } from '../../models/sst.js';
import { CarnetConductor, DisenoCarnet, SolicitudCarnet } from '../../models/carnets.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { nombresSinApellidos } from '../../utils/nombres.js';
import { carpetaBase } from '../documentos/carpeta.js';
import { publicar } from '../eventos.js';
import { configuradoServidor, llamarApp } from '../rastreo/surtrack.js';
import { env } from '../../config/env.js';
import * as M from './motor.js';

export const RH = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'];
export const CATEGORIAS = ['A1', 'A2', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3'];
const DATOS = { rh: 'grupo y RH', eps: 'EPS', arl: 'ARL', emergencia: 'contacto de emergencia', licenciaCategoria: 'categoría de la licencia',
  licenciaVence: 'vencimiento de la licencia', telefono: 'celular', licenciaNumero: 'número de la licencia', nacimiento: 'fecha de nacimiento',
  direccion: 'dirección', correo: 'correo', foto: 'foto', placa: 'placa', cliente: 'empresa donde trabaja', nombres: 'nombres', cedula: 'cédula' };
// Lo que el conductor puede llenar en la app (nombre, cédula y placa solo los cambia la oficina)
const DEL_CONDUCTOR = ['rh', 'eps', 'arl', 'emergencia', 'licenciaCategoria', 'licenciaVence', 'telefono', 'licenciaNumero', 'nacimiento', 'direccion', 'correo'];
const ESPERA_AVISO = 12 * 3600000;      // no se le insiste al conductor más de una vez cada 12 horas
export const MAX_LOTE = 500;

const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const reservado = (v) => !!v && env.telefonosReservados.includes(digitos(v).slice(-10));
const esId = (v) => /^[a-f0-9]{24}$/i.test(String(v));
const diaIso = (f) => (f ? new Date(f).toISOString().slice(0, 10) : '');
// Expedido y vigencia son un momento: se muestran con el día de Colombia, igual que en el carnet impreso
const diaLocal = (f) => (f ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(f)) : null);
const deDia = (s) => (s ? new Date(`${s}T12:00:00Z`) : null);
// Vigencia: la propia del conductor manda sobre la de la empresa. Una fecha fija vale hasta el final de ese día en Colombia.
const finDelDia = (s) => new Date(`${s}T23:59:59-05:00`);
const venceCon = (v, desde) => (v.tipo === 'fecha' ? new Date(v.hasta) : M.sumarMeses(desde, v.meses));
const verVigencia = (v) => (v?.tipo ? { tipo: v.tipo, meses: v.tipo === 'meses' ? v.meses : null, hasta: v.tipo === 'fecha' ? diaLocal(v.hasta) : null } : null);
const unico = (empresaId) => ({ _id: empresaId, empresa: empresaId });     // un solo diseño por empresa: su _id es el de la empresa
const avisar = (empresaId) => publicar(empresaId, { recurso: 'carnets', ruta: '/carnets', metodo: 'PUT', origen: '' });
function anotar(c, por, que, detalle) {
  c.historial.push({ en: new Date(), por, que, ...(detalle ? { detalle } : {}) });
}

// ── Validación de los datos de la persona ──
const corto = (max) => z.string().trim().max(max).transform((s) => s.replace(/[\u0000-\u001f<>]+/g, ' ').replace(/\s+/g, ' '));
const celular = z.string().max(30).transform(digitos).refine((s) => !s || /^\d{7,12}$/.test(s), 'Escriba un teléfono válido');
const diaValido = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida').refine((s) => { const d = new Date(`${s}T12:00:00Z`); return !Number.isNaN(+d) && diaIso(d) === s && s > '2000' && s < '2100'; }, 'Fecha no válida');
export const datosSchema = z.object({
  rh: z.enum(['', ...RH]), eps: corto(60), arl: corto(60), cargo: corto(40),
  emergencia: z.object({ nombre: corto(80), parentesco: corto(40).default(''), telefono: celular }),
  licenciaCategoria: z.enum(['', ...CATEGORIAS]), licenciaVence: z.union([z.literal(''), diaValido]), telefono: celular,
  licenciaNumero: corto(20), direccion: corto(100), correo: z.union([z.literal(''), z.string().trim().max(100).email('Escriba un correo válido')]),
  nacimiento: z.union([z.literal(''), z.string().regex(/^(19|20)\d{2}-\d{2}-\d{2}$/, 'Fecha no válida').refine((s) => { const d = new Date(`${s}T12:00:00Z`); return !Number.isNaN(+d) && diaIso(d) === s && d < new Date(); }, 'Fecha no válida')]),
}).partial();

// ── Archivos privados: carpeta de la empresa, nunca pública ──
function rutaDe(empresaId, relativo) {
  const base = path.resolve(carpetaBase(), String(empresaId), 'carnets');
  const destino = path.resolve(base, relativo);
  if (!destino.startsWith(base + path.sep)) throw new ErrorHttp(404, 'Archivo no encontrado');
  return destino;
}
async function escribir(empresaId, relativo, datos) {
  const destino = rutaDe(empresaId, relativo);
  await fs.promises.mkdir(path.dirname(destino), { recursive: true });
  const tmp = `${destino}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmp, datos);
  await fs.promises.rename(tmp, destino);   // nunca queda un archivo a medias
}
const leer = (empresaId, relativo) => fs.promises.readFile(rutaDe(empresaId, relativo)).catch(() => { throw new ErrorHttp(404, 'Archivo no encontrado'); });

// ── Diseño de la empresa ──
const logos = new Map();      // el logo preparado se reutiliza mientras no cambie
async function logoListo(url) {
  if (!url) return null;
  const k = crypto.createHash('sha1').update(url).digest('hex');
  if (!logos.has(k)) {
    if (logos.size > 20) logos.delete(logos.keys().next().value);
    logos.set(k, await M.prepararLogo(url).catch(() => null));
  }
  return logos.get(k);
}
async function contexto(empresaId, { logo: otro } = {}) {
  const [e, doc, sst, clientes] = await Promise.all([
    Empresa.findById(empresaId).select('nombre nit dv telefono rastreo +logoEmpresa').lean(),
    DisenoCarnet.findOne(unico(empresaId)).select('+logo').lean(),
    SstEmpresa.findOne({ empresa: empresaId }).select('riesgo.arl').lean(),
    Cliente.find({ empresa: empresaId }).select('nombre nit dv activo').lean()]);
  const logoEmpresa = e?.logoEmpresa || '';
  const nit = /^\d+$/.test(e?.nit || '') ? Number(e.nit).toLocaleString('es-CO') : e?.nit || '';
  return {
    empresaId, marca: { nombre: e?.nombre || 'Empresa', nit: nit && e.dv ? `${nit}-${e.dv}` : nit, telefono: e?.telefono || '' },
    logoUrl: (otro !== undefined ? otro : doc?.logo) || logoEmpresa, logoPropio: doc?.logo || '', logoEmpresa,
    diseno: M.completarDiseno(doc?.diseno), guardado: !!doc?.diseno, version: doc?.version || 1,
    vigencia: doc?.vigencia?.tipo ? doc.vigencia : { tipo: 'meses', meses: M.completarDiseno(doc?.diseno).vigenciaMeses, hasta: null },
    clientes: new Map(clientes.map((k) => [String(k._id), k])),
    arlEmpresa: sst?.riesgo?.arl || '', conApp: !!e?.rastreo?.surTrack && configuradoServidor('app'),
  };
}
export async function verDiseno(empresaId) {
  const c = await contexto(empresaId);
  const L = await logoListo(c.logoUrl);
  return { diseno: c.diseno, guardado: c.guardado, logoPropio: c.logoPropio, logoEmpresa: c.logoEmpresa, catalogo: M.catalogo(), coloresLogo: L?.colores || [],
    empresa: c.marca.nombre, conCarnet: await CarnetConductor.countDocuments({ empresa: empresaId, version: { $gt: 0 } }) };
}
const imagenLogo = z.string().max(900 * 1024).regex(/^data:image\/(png|jpe?g);base64,[A-Za-z0-9+/=]+$/, 'El logo debe ser una imagen PNG o JPG');
// logo: no viene = el guardado; '' = el de la empresa; imagen = uno solo para el carnet
const pedidoDiseno = z.object({ diseno: M.disenoSchema, logo: z.union([z.literal(''), imagenLogo]).optional() });
export async function previa(empresaId, cuerpo) {
  const { diseno, logo } = pedidoDiseno.parse(cuerpo);
  const c = await contexto(empresaId, { logo });
  const L = await logoListo(c.logoUrl);
  if (logo && !L) throw new ErrorHttp(400, 'No se pudo leer el logo: use otra imagen PNG o JPG');
  const r = await M.dibujarCarnet(M.prepararDatos(diseno, { ...M.EJEMPLO, vence: venceCon(c.vigencia, new Date()) }, c.marca, L, M.fotoEjemplo()), 1);
  return { frente: r.frente.toString('base64'), reverso: r.reverso.toString('base64'), coloresLogo: L?.colores || [] };
}
// Las cuatro plantillas con el logo y los colores de la empresa, para escoger viéndolas
export async function muestras(empresaId) {
  const c = await contexto(empresaId);
  const L = await logoListo(c.logoUrl);
  const sale = {};
  for (const p of M.catalogo().plantillas) {
    const diseno = c.guardado && c.diseno.plantilla === p.id ? c.diseno : M.conColoresDelLogo(M.disenoBase(p.id), L?.colores);
    const r = await M.dibujarCarnet(M.prepararDatos(diseno, { ...M.EJEMPLO, vence: venceCon(c.vigencia, new Date()) }, c.marca, L, M.fotoEjemplo()), .6);
    sale[p.id] = { diseno, frente: r.frente.toString('base64') };
  }
  return sale;
}
export async function coloresLogo(empresaId, cuerpo) {
  const { diseno, logo } = pedidoDiseno.parse(cuerpo);
  const L = await logoListo((await contexto(empresaId, { logo })).logoUrl);
  return { colores: M.conColoresDelLogo(diseno, L?.colores).colores };
}
export async function guardarDiseno(empresaId, cuerpo, usuario) {
  const { diseno, logo } = pedidoDiseno.parse(cuerpo);
  if (logo && !(await logoListo(logo))) throw new ErrorHttp(400, 'No se pudo leer el logo: use otra imagen PNG o JPG');
  await DisenoCarnet.findOneAndUpdate(unico(empresaId), { $set: { diseno, actualizadoPor: usuario._id, ...(logo !== undefined ? { logo } : {}) }, $inc: { version: 1 } }, { upsert: true });
  const porActualizar = await CarnetConductor.countDocuments({ empresa: empresaId, version: { $gt: 0 } });
  redibujar(empresaId);
  return { ok: true, porActualizar };
}
// Cambió el logo de la empresa: los carnets se redibujan solos
export async function alCambiarEmpresa(empresaId) {
  const r = await DisenoCarnet.updateOne(unico(empresaId), { $inc: { version: 1 } });
  if (r.matchedCount) redibujar(empresaId);
}

// ── Conductores con su carnet ──
const CAMPOS_T = 'numId nombres apellido1 apellido2 celular telefono direccion correo fechaNacimiento licencia placas placaPrincipal activo';
const limpio = (x) => String(x || '').trim();
// Datos que solo cuentan si el diseño los muestra: sin dato no impiden hacer el carnet (menos la empresa donde trabaja)
const EXTRAS = { cliente: ['empresaCliente', 'nitCliente'], licenciaNumero: ['licenciaNumero'], nacimiento: ['nacimiento'], direccion: ['direccion'], correo: ['correo'], afp: ['afp'], ingreso: ['ingreso'] };
const extrasUsados = (d) => Object.keys(EXTRAS).filter((k) => EXTRAS[k].some((f) => d.frente.includes(f) || d.reverso.includes(f)));
const sinExtras = (x) => Object.fromEntries(Object.entries(x).filter(([k]) => !(k in EXTRAS)));
// Junta lo que se sabe de la persona, sin copiarlo: licencia y celular de Terceros; EPS, ARL, cargo y emergencia de SG-SST
function unir(t, c, s, ctx) {
  const nombres = M.titulo(nombresSinApellidos(t.nombres, t.apellido1, t.apellido2));
  const apellidos = M.titulo([t.apellido1, t.apellido2].filter(Boolean).join(' '));
  const cli = c?.cliente ? ctx.clientes.get(String(c.cliente)) : null;
  const em = s?.contactoEmergencia?.nombre || s?.contactoEmergencia?.telefono ? s.contactoEmergencia : c?.emergencia;
  return {
    nombres: nombres || apellidos, apellidos: nombres ? apellidos : '', cedula: limpio(t.numId),
    licenciaCategoria: limpio(t.licencia?.categoria).toUpperCase(), licenciaVence: t.licencia?.vence || null, telefono: limpio(t.celular || t.telefono),
    placa: limpio(t.placaPrincipal || t.placas?.[0]).toUpperCase(), rh: c?.rh || '', cargo: limpio(s?.cargo) || c?.cargo || 'Conductor',
    eps: limpio(s?.seguridadSocial?.eps) || c?.eps || '', arl: limpio(s?.seguridadSocial?.arl) || c?.arl || ctx.arlEmpresa,
    emergencia: { nombre: limpio(em?.nombre), parentesco: limpio(em?.parentesco), telefono: limpio(em?.telefono) },
    cliente: cli ? { nombre: cli.nombre, nit: [cli.nit, cli.dv].filter(Boolean).join('-') } : null,
    licenciaNumero: limpio(t.licencia?.numero), nacimiento: diaIso(t.fechaNacimiento), direccion: M.titulo(t.direccion), correo: limpio(t.correo), afp: limpio(s?.seguridadSocial?.afp), ingreso: diaIso(s?.ingreso),
  };
}
const tiene = (x, k) => (k === 'emergencia' ? !!(x.emergencia.nombre && x.emergencia.telefono) : !!x[k]);
const faltantes = (x, pide) => ['nombres', 'cedula', ...pide].filter((k) => !tiene(x, k));
const huellaDe = (x, c) => crypto.createHash('sha1').update(JSON.stringify([sinExtras(x), c.foto?.archivo || ''])).digest('hex');
const cambioDesde = (x, c, ctx) => c.huella !== huellaDe(x, c) || extrasUsados(ctx.diseno).some((k) => JSON.stringify(c.impreso?.[k] || null) !== JSON.stringify(x[k] || null));
function estadoDe(c, faltan) {
  if (c?.version > 0) return c.anulado?.en ? 'anulado' : c.app?.version === c.version ? 'en_app' : 'generado';
  return faltan.length ? 'incompleto' : c?.foto?.archivo ? 'por_generar' : 'sin_foto';
}
function fila(t, c, s, ctx, pide, cuentas, solicitud = '') {
  const x = unir(t, c, s, ctx);
  const faltan = faltantes(x, pide);
  const hecho = c?.version > 0;
  return {
    id: String(t._id), nombre: [x.nombres, x.apellidos].filter(Boolean).join(' ') || `C.C. ${t.numId}`, cedula: t.numId, placa: x.placa, numero: c?.numero || '',
    estado: estadoDe(c, faltan), app: cuentas ? cuentas.get(digitos(t.numId)) || 'sin_cuenta' : 'desconocido',
    faltan: [...faltan.map((k) => DATOS[k]), ...(c?.foto?.archivo ? [] : ['foto'])], conFoto: !!c?.foto?.archivo, version: c?.version || 0,
    vigenciaPropia: verVigencia(c?.vigencia), expedido: diaLocal(c?.expedido), vence: diaLocal(c?.vence), vencido: !!(hecho && new Date(c.vence) < new Date()),
    desactualizado: !!(hecho && cambioDesde(x, c, ctx)), cliente: x.cliente?.nombre || '', solicitadoEn: c?.app?.solicitadoEn || null, recibidoEn: c?.recibidoEn || null, propuesta: !!c?.propuesta?.en, solicitud,
  };
}

// Cuentas de la app por cédula: una sola consulta para toda la empresa, que sirve un minuto
const cacheCuentas = new Map();
async function cuentasApp(ctx, { fresco = false } = {}) {
  if (!ctx.conApp) return null;
  const k = String(ctx.empresaId);
  const g = cacheCuentas.get(k);
  if (!fresco && g && Date.now() - g.en < 60000) return g.m;
  try {
    const m = new Map((await llamarApp(`/carnets/cuentas?empresaId=${k}`)).map((c) => [c.cedula, c.estado]));
    cacheCuentas.set(k, { en: Date.now(), m });
    return m;
  } catch { return g?.m || null; }
}
export const olvidarCuentas = () => cacheCuentas.clear();
// Conductores con viajes en los últimos 90 días: son los que la oficina busca primero
const recientes = new Map();
async function conViajes(empresaId) {
  const k = String(empresaId);
  const g = recientes.get(k);
  if (g && Date.now() - g.en < 300000) return g.s;
  const s = new Set((await Viaje.distinct('conductor', { empresa: empresaId, fecha: { $gte: new Date(Date.now() - 90 * 86400000) }, conductor: { $ne: null } })).map(String));
  if (process.env.NODE_ENV !== 'test') recientes.set(k, { en: Date.now(), s });
  return s;
}
async function todas(empresaId) {
  const ctx = await contexto(empresaId);
  const pide = M.pideDiseno(ctx.diseno);
  const [ts, cs, ss, cuentas, rec, sols] = await Promise.all([
    Tercero.find({ empresa: empresaId, roles: 'conductor', tipoId: { $ne: 'N' }, unidoA: null, activo: { $ne: false } }).select(CAMPOS_T).lean(),
    CarnetConductor.find({ empresa: empresaId }).select('-historial').lean(),
    SstColaborador.find({ empresa: empresaId }).select('tercero cargo ingreso seguridadSocial contactoEmergencia').lean(),
    cuentasApp(ctx), conViajes(empresaId),
    SolicitudCarnet.find({ empresa: empresaId, estado: { $in: ['pendiente', 'abierta'] } }).select('tercero estado').lean()]);
  // Si un conductor tiene de las dos, manda la que espera a la oficina
  const sol = new Map(sols.sort((a, b) => (a.estado === 'pendiente') - (b.estado === 'pendiente')).map((x) => [String(x.tercero), x.estado]));
  const c = new Map(cs.map((x) => [String(x.tercero), x]));
  const s = new Map(ss.map((x) => [String(x.tercero), x]));
  return { cuentas, vigencia: ctx.vigencia, filas: ts.map((t) => { const k = String(t._id); return { ...fila(t, c.get(k), s.get(k), ctx, pide, cuentas, sol.get(k)), reciente: rec.has(k) }; }) };
}
const plano = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const ESTADOS = ['incompleto', 'sin_foto', 'por_generar', 'generado', 'en_app', 'anulado'];
const MARCAS = {
  con: (f) => f.version > 0, sin: (f) => !f.version,
  desactualizado: (f) => f.desactualizado && f.estado !== 'anulado', vencido: (f) => f.vencido && f.estado !== 'anulado',
  propuesta: (f) => f.propuesta, vigencia_propia: (f) => !!f.vigenciaPropia, sin_cliente: (f) => !f.cliente, 
  permiso: (f) => f.solicitud === 'pendiente', solicitado: (f) => f.solicitud === 'abierta' || (!!f.solicitadoEn && !f.version && f.faltan.length > 0),
};
const filtroSchema = z.object({
  q: z.string().trim().max(80).default(''), grupo: z.enum(['recientes', 'app', 'sin_app', 'todos']).default('recientes'),
  estado: z.enum(['', ...ESTADOS, ...Object.keys(MARCAS)]).default(''),
  pagina: z.coerce.number().int().min(1).default(1), limite: z.coerce.number().int().min(1).max(100).default(25), soloIds: z.enum(['0', '1']).default('0'),
});
export async function listar(empresaId, consulta) {
  const q = filtroSchema.parse(consulta);
  const { cuentas, vigencia, filas } = await todas(empresaId);
  const enGrupo = { recientes: (f) => f.reciente || f.version > 0 || f.solicitadoEn || f.recibidoEn, app: (f) => f.app === 'activo', sin_app: (f) => f.app !== 'activo', todos: () => true }[q.grupo];
  const palabras = plano(q.q).split(/\s+/).filter(Boolean);
  // Si se busca a alguien por nombre o cédula se busca en todos, tenga o no viajes recientes
  const base = palabras.length
    ? filas.filter((f) => { const t = plano(`${f.nombre} ${f.cedula} ${f.placa} ${f.numero} ${f.cliente}`); return (q.grupo === 'recientes' || enGrupo(f)) && palabras.every((p) => t.includes(p)); })
    : filas.filter(enGrupo);
  const resumen = { total: base.length, sin_app: 0 };
  for (const k of [...ESTADOS, ...Object.keys(MARCAS)]) resumen[k] = 0;
  for (const f of base) {
    resumen[f.estado] += 1;
    for (const k of Object.keys(MARCAS)) if (MARCAS[k](f)) resumen[k] += 1;
    if (f.app !== 'activo') resumen.sin_app += 1;
  }
  const lista = base.filter((f) => !q.estado || (MARCAS[q.estado] ? MARCAS[q.estado](f) : f.estado === q.estado)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.id.localeCompare(b.id));
  if (q.soloIds === '1') return { ids: lista.slice(0, MAX_LOTE).map((f) => f.id), total: lista.length, maximo: MAX_LOTE };
  return { items: lista.slice((q.pagina - 1) * q.limite, q.pagina * q.limite), total: lista.length, pagina: q.pagina, limite: q.limite, resumen, conApp: cuentas !== null, trabajo: trabajoDe(empresaId),
    vigencia: { ...verVigencia(vigencia), propias: filas.filter((f) => f.vigenciaPropia).length } };
}

async function cargar(empresaId, terceroId, { crear = false } = {}) {
  if (!esId(terceroId)) throw new ErrorHttp(400, 'Identificador inválido');
  const t = await Tercero.findOne({ empresa: empresaId, _id: terceroId, unidoA: null });
  if (!t) throw new ErrorHttp(404, 'Conductor no encontrado');
  if (!(t.roles || []).includes('conductor')) throw new ErrorHttp(400, 'Los carnets son solo para conductores');
  let c = await CarnetConductor.findOne({ empresa: empresaId, tercero: t._id });
  if (!c && crear) {
    await CarnetConductor.updateOne({ empresa: empresaId, tercero: t._id }, { $setOnInsert: { historial: [] } }, { upsert: true }).catch((e) => { if (e.code !== 11000) throw e; });
    c = await CarnetConductor.findOne({ empresa: empresaId, tercero: t._id });
  }
  const s = await SstColaborador.findOne({ empresa: empresaId, tercero: t._id }).select('cargo ingreso seguridadSocial contactoEmergencia').lean();
  return { t, c, s };
}
export async function detalle(empresaId, terceroId) {
  const { t, c, s } = await cargar(empresaId, terceroId);
  const ctx = await contexto(empresaId);
  const pide = M.pideDiseno(ctx.diseno);
  const x = unir(t, c, s, ctx);
  return {
    ...fila(t, c, s, ctx, pide, await cuentasApp(ctx)), solicitudes: await solicitudesDe(empresaId, t._id), datos: { ...x, licenciaVence: diaIso(x.licenciaVence) }, pide, vertical: ctx.diseno.plantilla !== 'oficial', vigenciaGeneral: verVigencia(ctx.vigencia),
    clienteId: c?.cliente ? String(c.cliente) : '', clienteSugerido: c?.cliente ? null : (await sugeridos(empresaId, [t._id], ctx)).get(String(t._id)) || null,
    foto: c?.foto?.archivo ? { fecha: c.foto.fecha, origen: c.foto.origen, por: c.foto.por } : null, generadoPor: c?.generadoPor || '', autorizoEn: c?.autorizoEn || null,
    anulado: c?.anulado?.en ? { en: c.anulado.en, por: c.anulado.por, motivo: c.anulado.motivo } : null,
    propuestas: c?.propuesta?.en ? { licenciaCategoria: c.propuesta.licenciaCategoria, licenciaVence: diaIso(c.propuesta.licenciaVence), telefono: c.propuesta.telefono, en: c.propuesta.en } : null,
    historial: (c?.historial || []).slice(-30).reverse().map((h) => ({ en: h.en, por: h.por, que: h.que })), rhs: RH, categorias: CATEGORIAS,
  };
}

// Guarda datos sin borrar nunca lo que ya hay: un campo vacío no reemplaza a uno lleno, y el valor anterior queda en el historial.
// `proponer`: viene del conductor; si la licencia o el celular ya estaban y son distintos, lo decide la oficina.
async function aplicar(empresaId, { t, c, s }, d, por, { proponer = false, deLaApp = proponer, registro = {}, que = '' } = {}) {
  // El número reservado nunca se asigna a un conductor: en la oficina se avisa y de la app simplemente no se toma
  if (reservado(d.telefono) || reservado(d.emergencia?.telefono)) {
    if (!deLaApp) throw new ErrorHttp(400, 'Ese teléfono está reservado para pruebas: escriba el del conductor');
    d = { ...d, telefono: reservado(d.telefono) ? '' : d.telefono, emergencia: reservado(d.emergencia?.telefono) ? undefined : d.emergencia };
  }
  const cambios = {};
  const nota = (k, v, viejo) => { cambios[k] = { antes: viejo || '', despues: v }; };
  const sst = {};
  if (d.rh && d.rh !== c.rh) { nota('rh', d.rh, c.rh); c.rh = d.rh; }
  for (const [k, ruta] of [['eps', 'seguridadSocial.eps'], ['arl', 'seguridadSocial.arl'], ['cargo', 'cargo']]) {
    const viejo = s ? (k === 'cargo' ? s.cargo : s.seguridadSocial?.[k]) : c[k];
    if (!d[k] || d[k] === viejo) continue;
    nota(k, d[k], viejo);
    if (s) sst[ruta] = d[k]; else c[k] = d[k];
  }
  for (const k of d.emergencia ? ['nombre', 'parentesco', 'telefono'] : []) {
    const v = d.emergencia[k]; const viejo = s ? s.contactoEmergencia?.[k] : c.emergencia?.[k];
    if (!v || v === viejo) continue;
    nota(`emergencia_${k}`, v, viejo);
    if (s) sst[`contactoEmergencia.${k}`] = v; else c.set(`emergencia.${k}`, v);
  }
  if (s && Object.keys(sst).length) await SstColaborador.updateOne({ empresa: empresaId, _id: s._id }, { $set: sst });

  const propuesta = {}; let guardarT = false;
  for (const [k, viejo, poner] of [
    ['licenciaCategoria', limpio(t.licencia?.categoria).toUpperCase(), (v) => t.set('licencia.categoria', v)],
    ['licenciaVence', diaIso(t.licencia?.vence), (v) => t.set('licencia.vence', deDia(v))],
    ['telefono', digitos(t.celular || t.telefono), (v) => { t.celular = v; }],
    ['licenciaNumero', limpio(t.licencia?.numero), (v) => t.set('licencia.numero', v)],
    ['nacimiento', diaIso(t.fechaNacimiento), (v) => { t.fechaNacimiento = deDia(v); }],
    ['direccion', limpio(t.direccion), (v) => { t.direccion = v.toUpperCase(); }],
    ['correo', limpio(t.correo), (v) => { t.correo = v; }]]) {
    if (!d[k] || String(d[k]).toLowerCase() === viejo.toLowerCase()) continue;
    if (proponer && viejo) { if (['licenciaCategoria', 'licenciaVence', 'telefono'].includes(k)) propuesta[k] = d[k]; continue; }
    nota(k, d[k], viejo); poner(d[k]); guardarT = true;
  }
  if (guardarT) await t.save();
  if (Object.keys(propuesta).length) c.propuesta = { licenciaCategoria: propuesta.licenciaCategoria || '', licenciaVence: deDia(propuesta.licenciaVence), telefono: propuesta.telefono || '', en: new Date() };
  if (Object.keys(cambios).length) anotar(c, por, que || (proponer ? 'Datos recibidos de la app' : 'Datos actualizados'), cambios);
  Object.assign(registro, cambios);
  return Object.keys(cambios);
}
export async function guardarDatos(empresaId, terceroId, cuerpo, usuario) {
  const d = datosSchema.parse(cuerpo);
  const cliente = clienteSchema.optional().parse(cuerpo?.cliente);
  const ctx = cliente !== undefined ? await contexto(empresaId) : null;
  const p = await cargar(empresaId, terceroId, { crear: true });
  if (ctx) clienteValido(cliente, ctx);
  const cambio = await aplicar(empresaId, p, d, usuario.nombre);
  if (ctx && ponerCliente(p.c, cliente, usuario.nombre, ctx)) cambio.push('cliente');
  await p.c.save();
  await ponerAlDia(empresaId, terceroId);
  return { cambio, detalle: await detalle(empresaId, terceroId) };
}
// ── Empresa para la que trabaja el conductor (uno de los clientes) ──
const clienteSchema = z.string().regex(/^([a-f0-9]{24})?$/i, 'Empresa no válida');
export const clientesSchema = z.union([z.literal('sugerido'), clienteSchema]);
function clienteValido(id, ctx) { if (id && !ctx.clientes.has(id)) throw new ErrorHttp(400, 'Esa empresa no está en sus clientes'); }
function ponerCliente(c, id, por, ctx) {
  if (String(c.cliente || '') === id) return false;
  const nombre = (k) => (k ? ctx.clientes.get(String(k))?.nombre || '' : '');
  anotar(c, por, id ? `Empresa donde trabaja: ${nombre(id)}` : 'Se quitó la empresa donde trabaja', { antes: nombre(c.cliente) });
  c.cliente = id || null;
  return true;
}
export async function listarClientes(empresaId) {
  return (await Cliente.find({ empresa: empresaId, activo: { $ne: false } }).select('nombre nit dv').sort({ nombre: 1 }).lean()).map((k) => ({ id: String(k._id), nombre: k.nombre, nit: [k.nit, k.dv].filter(Boolean).join('-') }));
}
// Según sus viajes de los últimos 90 días. Solo se propone si casi todos (8 de cada 10) son para la misma empresa.
async function sugeridos(empresaId, ids, ctx) {
  const l = await Viaje.aggregate([{ $match: { empresa: new mongoose.Types.ObjectId(String(empresaId)), conductor: { $in: ids.map((i) => new mongoose.Types.ObjectId(String(i))) }, fecha: { $gte: new Date(Date.now() - 90 * 86400000) } } },
    { $group: { _id: { t: '$conductor', k: '$cliente' }, n: { $sum: 1 } } }]);
  const por = new Map();
  for (const { _id: { t, k }, n } of l) { const p = por.get(String(t)) || { total: 0, viajes: 0, id: '' }; p.total += n; if (n > p.viajes) { p.viajes = n; p.id = String(k); } por.set(String(t), p); }
  for (const [t, p] of por) { const k = ctx.clientes.get(p.id); if (!k || k.activo === false || p.viajes < p.total * .8) por.delete(t); else p.nombre = k.nombre; }
  return por;
}
export async function asignarCliente(empresaId, ids, cliente, usuario) {
  const ctx = await contexto(empresaId); const lista = [...new Set(ids)];
  if (cliente !== 'sugerido') clienteValido(cliente, ctx);
  const propone = cliente === 'sugerido' ? await sugeridos(empresaId, lista, ctx) : null;
  const r = { asignados: 0, iguales: 0, sinSugerencia: 0 };
  for (const id of lista) await enTurno(id, async () => {
    if (propone && !propone.has(id)) { r.sinSugerencia += 1; return; }
    const { c } = await cargar(empresaId, id, { crear: true });
    // Con «según sus viajes» no se cambia a quien ya tiene una puesta
    if ((propone && c.cliente) || !ponerCliente(c, propone ? propone.get(id).id : cliente, usuario.nombre, ctx)) { r.iguales += 1; return; }
    await c.save(); r.asignados += 1;
  });
  avisar(empresaId);
  return r;
}
export async function resolverPropuesta(empresaId, terceroId, aceptar, usuario) {
  const p = await cargar(empresaId, terceroId);
  if (!p.c?.propuesta?.en) throw new ErrorHttp(409, 'No hay cambios por revisar');
  const d = { licenciaCategoria: p.c.propuesta.licenciaCategoria, licenciaVence: diaIso(p.c.propuesta.licenciaVence), telefono: p.c.propuesta.telefono };
  if (aceptar) await aplicar(empresaId, p, d, usuario.nombre);
  anotar(p.c, usuario.nombre, aceptar ? 'Aceptó los cambios que envió el conductor' : 'Dejó los datos que había, no los que envió el conductor', d);
  p.c.propuesta = { licenciaCategoria: '', licenciaVence: null, telefono: '', en: null };
  await p.c.save();
  await ponerAlDia(empresaId, terceroId);
  return detalle(empresaId, terceroId);
}
async function ponerFoto(empresaId, c, datos, origen, por) {
  const lista = await M.normalizarFoto(datos);
  const archivo = `${c.tercero}/foto-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.jpg`;
  await escribir(empresaId, archivo, lista);          // la foto anterior se conserva en la carpeta y en el historial
  anotar(c, por, origen === 'app' ? 'Foto recibida de la app' : 'Foto cambiada', { anterior: c.foto?.archivo || '' });
  c.foto = { archivo, fecha: new Date(), origen, por };
}
export async function guardarFoto(empresaId, terceroId, datos, usuario) {
  if (!Buffer.isBuffer(datos) || !datos.length) throw new ErrorHttp(400, 'Envíe la foto en JPG o PNG');
  const { c } = await cargar(empresaId, terceroId, { crear: true });
  await ponerFoto(empresaId, c, datos, 'web', usuario.nombre);
  await c.save();
  await ponerAlDia(empresaId, terceroId);
  return detalle(empresaId, terceroId);
}
export async function verFoto(empresaId, terceroId) {
  const { c } = await cargar(empresaId, terceroId);
  if (!c?.foto?.archivo) throw new ErrorHttp(404, 'Este conductor todavía no tiene foto');
  return leer(empresaId, c.foto.archivo);
}

// Dos registros de la misma persona se unieron: queda un solo carnet y no se pierde nada.
export async function alUnirTerceros(empresaId, conservarId, quitarIds, por) {
  await SolicitudCarnet.updateMany({ empresa: empresaId, tercero: { $in: quitarIds } }, { $set: { tercero: conservarId } });
  for (const id of quitarIds) {
    const viejo = await CarnetConductor.findOne({ empresa: empresaId, tercero: id });
    if (!viejo) continue;
    const c = await CarnetConductor.findOne({ empresa: empresaId, tercero: conservarId });
    if (!c) {
      for (const cual of ['frente', 'reverso']) if (viejo.version) await escribir(empresaId, `${conservarId}/${cual}.jpg`, await leer(empresaId, `${id}/${cual}.jpg`)).catch(() => {});
      viejo.tercero = conservarId; viejo.app.version = 0;
      anotar(viejo, por, 'Se unieron dos registros de la misma persona');
      await viejo.save();
      continue;
    }
    for (const k of ['rh', 'eps', 'arl', 'cargo']) c[k] ||= viejo[k];
    for (const k of ['nombre', 'parentesco', 'telefono']) if (!c.emergencia?.[k]) c.set(`emergencia.${k}`, viejo.emergencia?.[k] || '');
    if (!c.cliente && viejo.cliente) c.cliente = viejo.cliente;
    if (!c.foto?.archivo && viejo.foto?.archivo) c.foto = viejo.toObject().foto;
    anotar(c, por, 'Se unieron dos registros de la misma persona', { carnetAnulado: viejo.numero });
    await c.save();
    if (viejo.numero && !viejo.anulado?.en) {
      viejo.anulado = { en: new Date(), por, motivo: 'La persona estaba registrada dos veces' };
      anotar(viejo, por, 'Carnet anulado', { motivo: viejo.anulado.motivo });
      await viejo.save();
    }
  }
  await ponerAlDia(empresaId, conservarId).catch(() => {});
}

// ── Generar ──
async function dibujarYGuardar(empresaId, c, x, ctx) {
  const datos = { ...x, numero: c.numero, expedicion: c.expedido, vence: c.vence, qr: `${env.urlPublica}/c/${c.token}` };
  const r = await M.dibujarCarnet(M.prepararDatos(ctx.diseno, datos, ctx.marca, await logoListo(ctx.logoUrl), await leer(empresaId, c.foto.archivo)), 2);
  await escribir(empresaId, `${c.tercero}/frente.jpg`, r.frente);
  await escribir(empresaId, `${c.tercero}/reverso.jpg`, r.reverso);
  c.version += 1; c.disenoVersion = ctx.version;
}
// Un conductor a la vez: dos clics seguidos (o dos personas) no se pisan los archivos ni gastan dos números
const turnos = new Map();
async function enTurno(terceroId, fn) {
  const k = String(terceroId);
  const yo = (turnos.get(k) || Promise.resolve()).catch(() => {}).then(fn);
  turnos.set(k, yo);
  try { return await yo; } finally { if (turnos.get(k) === yo) turnos.delete(k); }
}
const generarUno = (empresaId, terceroId, por, ctx) => enTurno(terceroId, () => generarEnTurno(empresaId, terceroId, por, ctx));
async function generarEnTurno(empresaId, terceroId, por, ctx) {
  const { t, c, s } = await cargar(empresaId, terceroId, { crear: true });
  const x = unir(t, c, s, ctx);
  const faltan = [...faltantes(x, M.pideDiseno(ctx.diseno)).map((k) => DATOS[k]), ...(c.foto?.archivo ? [] : ['foto'])];
  if (faltan.length) return { faltan, c };
  if (c.anulado?.en) throw new ErrorHttp(409, 'El carnet está anulado: reactívelo primero');
  const expedido = new Date(); const vence = venceCon(c.vigencia?.tipo ? c.vigencia : ctx.vigencia, expedido);
  if (vence < expedido) throw new ErrorHttp(409, `La vigencia terminó el ${M.fechaCorta(vence)}: cámbiela antes de generar el carnet`);
  if (!c.numero) {
    const d = await DisenoCarnet.findOneAndUpdate(unico(empresaId), { $inc: { consecutivo: 1 } }, { upsert: true, returnDocument: 'after' });
    c.numero = String(d.consecutivo).padStart(4, '0');
  }
  c.token ||= crypto.randomBytes(16).toString('hex');
  const nuevo = !c.version;
  c.expedido = expedido; c.vence = vence; c.generadoPor = por;
  await dibujarYGuardar(empresaId, c, x, ctx);
  c.impreso = x; c.huella = huellaDe(x, c);
  anotar(c, por, nuevo ? 'Carnet generado' : 'Carnet regenerado', { vence: c.vence });
  await c.save();
  return { c, nuevo };
}

// Trabajos en segundo plano: uno a la vez por empresa, para no frenar la plataforma
const trabajos = new Map();
const trabajoDe = (empresaId) => { const t = trabajos.get(String(empresaId)); return t ? { ...t, errores: t.errores.slice(0, 20) } : null; };
const nuevoTrabajo = (tipo, total) => ({ id: crypto.randomBytes(4).toString('hex'), tipo, total, hechos: 0, generados: 0, pedidos: 0, sinApp: 0, errores: [], fin: null });
const colas = new Map();
function enCola(empresaId, fn) {
  const k = String(empresaId);
  const sig = (colas.get(k) || Promise.resolve()).then(fn).catch((e) => console.error('[carnets]', e));
  colas.set(k, sig);
  sig.finally(() => { if (colas.get(k) === sig) colas.delete(k); });
  return sig;
}
export const esperarCola = (empresaId) => colas.get(String(empresaId)) || Promise.resolve();

export async function generar(empresaId, ids, usuario) {
  const lista = [...new Set(ids)];
  if (lista.length === 1) {
    const r = await generarUno(empresaId, lista[0], usuario.nombre, await contexto(empresaId));
    if (!r.faltan) { await entregar(empresaId, r.c, { conAviso: true }).catch(() => {}); return { detalle: await detalle(empresaId, lista[0]) }; }
    const a = await solicitar(empresaId, lista, usuario, { automatico: true });
    const extra = a.pedidos ? 'Se lo pedimos al conductor por la app.' : a.recientes ? 'Ya se lo habíamos pedido al conductor por la app.' : a.completos ? 'Complételo aquí.' : 'El conductor no tiene la app: complételo aquí.';
    throw new ErrorHttp(409, `Falta: ${r.faltan.join(', ')}. ${extra}`);
  }
  const ya = trabajos.get(String(empresaId));
  if (ya && !ya.fin) throw new ErrorHttp(409, 'Ya hay carnets en proceso: espere a que terminen');
  const t = nuevoTrabajo('generar', lista.length);
  trabajos.set(String(empresaId), t);
  enCola(empresaId, async () => {
    const ctx = await contexto(empresaId);
    const pedir = [];
    for (const id of lista) {
      try {
        const r = await generarUno(empresaId, id, usuario.nombre, ctx);
        if (r.faltan) pedir.push(id); else { t.generados += 1; await entregar(empresaId, r.c, { conAviso: true }).catch(() => {}); }
      } catch (e) {
        t.errores.push({ id, error: e.status ? e.message : 'No se pudo generar' });
        if (!e.status) console.error('[carnets]', e);
      }
      t.hechos += 1;
      if (t.hechos % 5 === 0) avisar(empresaId);
    }
    if (pedir.length) {
      const a = await solicitar(empresaId, pedir, usuario, { automatico: true }).catch(() => ({ pedidos: 0, recientes: 0, sinApp: 0 }));
      t.pedidos = a.pedidos + a.recientes; t.sinApp = a.sinApp;
    }
  }).finally(() => { t.fin = new Date(); avisar(empresaId); });
  return { trabajo: trabajoDe(empresaId) };
}
// Dibuja otra vez el mismo carnet: lo impreso no cambia sin regenerar
async function redibujarUno(empresaId, { t, c, s }, ctx) {
  const x = unir(t, c, s, ctx);
  for (const [k, valor] of Object.entries(c.impreso || {})) if (k in x && tiene(c.impreso, k)) x[k] = valor;
  await dibujarYGuardar(empresaId, c, x, ctx);
  // Un diseño nuevo puede mostrar datos que antes no salían: quedan como impresos
  c.impreso = { ...c.impreso, ...Object.fromEntries(extrasUsados(ctx.diseno).filter((k) => x[k]).map((k) => [k, x[k]])) };
}
// Vuelve a dibujar los carnets hechos con un diseño anterior: mismo número, mismos datos y mismas fechas. La app recibe el nuevo.
export function redibujar(empresaId) {
  return enCola(empresaId, async () => {
    const ctx = await contexto(empresaId);
    const l = await CarnetConductor.find({ empresa: empresaId, version: { $gt: 0 }, disenoVersion: { $ne: ctx.version } }).select('tercero').lean();
    if (!l.length) return;
    const t = nuevoTrabajo('diseno', l.length);
    trabajos.set(String(empresaId), t);
    for (const { tercero } of l) {
      const v = (await DisenoCarnet.findOne(unico(empresaId)).select('version').lean())?.version;
      if (v !== ctx.version) break;                 // lo volvieron a cambiar: sigue el trabajo que viene en la cola
      try {
        const c = await enTurno(tercero, async () => {
          const p = await cargar(empresaId, tercero);
          await redibujarUno(empresaId, p, ctx);
          await p.c.save();
          return p.c;
        });
        t.generados += 1;
        await entregar(empresaId, c).catch(() => {});
      } catch (e) { t.errores.push({ id: String(tercero), error: e.status ? e.message : 'No se pudo actualizar' }); if (!e.status) console.error('[carnets]', e); }
      t.hechos += 1;
      if (t.hechos % 5 === 0) avisar(empresaId);
    }
    t.fin = new Date();
    avisar(empresaId);
  });
}

// ── Vigencia: la de la empresa, o una propia para los conductores que se elijan ──
const mesesOk = z.number({ error: 'Escriba los meses' }).int('Escriba los meses sin decimales').min(1, 'Mínimo 1 mes').max(120, 'Máximo 120 meses');
const hastaOk = diaValido.refine((s) => s >= diaLocal(new Date()), 'La fecha ya pasó: elija una de hoy en adelante');
const porMeses = z.object({ tipo: z.literal('meses'), meses: mesesOk });
const porFecha = z.object({ tipo: z.literal('fecha'), hasta: hastaOk });
export const vigenciaSchema = z.discriminatedUnion('tipo', [porMeses, porFecha, z.object({ tipo: z.literal('general') })]);
export const vigenciaGeneralSchema = z.discriminatedUnion('tipo', [porMeses, porFecha]);
const deVigencia = (v) => ({ tipo: v.tipo === 'general' ? '' : v.tipo, meses: v.meses ?? null, hasta: v.hasta ? finDelDia(v.hasta) : null });
const textoVigencia = (v) => (v?.tipo === 'fecha' ? `hasta el ${M.fechaCorta(v.hasta)}` : v?.tipo === 'meses' ? `${v.meses} ${v.meses === 1 ? 'mes' : 'meses'}` : 'la de la empresa');
// El carnet ya hecho conserva número y fecha de expedición; solo cambia hasta cuándo vale
async function ponerVigencia(empresaId, terceroId, propia, por, ctx) {
  const c = await enTurno(terceroId, async () => {
    const p = await cargar(empresaId, terceroId, { crear: true });
    const antes = { regla: textoVigencia(p.c.vigencia), vence: p.c.vence };
    p.c.vigencia = propia;
    const regla = propia.tipo ? propia : ctx.vigencia;
    let dibujado = false;
    if (p.c.version) {
      const vence = venceCon(regla, p.c.expedido);
      if (vence < new Date()) throw new ErrorHttp(409, `El carnet N.º ${p.c.numero} quedaría vencido desde el ${M.fechaCorta(vence)}: use más meses o regenérelo`);
      if (+vence !== +new Date(p.c.vence)) { p.c.vence = vence; await redibujarUno(empresaId, p, ctx); dibujado = true; }
    }
    if (dibujado || antes.regla !== textoVigencia(propia)) anotar(p.c, por, `Vigencia: ${textoVigencia(propia)}`, { antes, vence: p.c.vence });
    await p.c.save();
    return dibujado ? p.c : null;
  });
  if (c) await entregar(empresaId, c).catch(() => {});
}
const libre = (empresaId) => { const ya = trabajos.get(String(empresaId)); if (ya && !ya.fin) throw new ErrorHttp(409, 'Ya hay carnets en proceso: espere a que terminen'); };
function vigenciaEnLote(empresaId, lista, propia, por) {
  const t = nuevoTrabajo('vigencia', lista.length);
  trabajos.set(String(empresaId), t);
  enCola(empresaId, async () => {
    const ctx = await contexto(empresaId);
    for (const id of lista) {
      try { await ponerVigencia(empresaId, id, propia, por, ctx); t.generados += 1; }
      catch (e) { t.errores.push({ id, error: e.status ? e.message : 'No se pudo cambiar la vigencia' }); if (!e.status) console.error('[carnets]', e); }
      t.hechos += 1;
      if (t.hechos % 5 === 0) avisar(empresaId);
    }
  }).finally(() => { t.fin = new Date(); avisar(empresaId); });
  return { trabajo: trabajoDe(empresaId) };
}
export async function cambiarVigencia(empresaId, ids, v, usuario) {
  const lista = [...new Set(ids)]; const propia = deVigencia(v);
  if (lista.length === 1) {
    await ponerVigencia(empresaId, lista[0], propia, usuario.nombre, await contexto(empresaId));
    return { detalle: await detalle(empresaId, lista[0]) };
  }
  libre(empresaId);
  return vigenciaEnLote(empresaId, lista, propia, usuario.nombre);
}
// La de la empresa: vale para los carnets que vengan y para los ya hechos. `respetar` deja quietas las propias.
export async function cambiarVigenciaGeneral(empresaId, v, respetar, usuario) {
  libre(empresaId);
  await DisenoCarnet.updateOne(unico(empresaId), { $set: { vigencia: deVigencia(v), actualizadoPor: usuario._id } }, { upsert: true });
  const propias = { 'vigencia.tipo': { $in: ['meses', 'fecha'] } };
  const l = await CarnetConductor.find({ empresa: empresaId, ...(respetar ? { version: { $gt: 0 }, $nor: [propias] } : { $or: [{ version: { $gt: 0 } }, propias] }) }).select('tercero').lean();
  return vigenciaEnLote(empresaId, l.map((c) => String(c.tercero)), deVigencia({ tipo: 'general' }), usuario.nombre);
}

// ── Ver y descargar ──
async function hecho(empresaId, terceroId) {
  const p = await cargar(empresaId, terceroId);
  if (!p.c?.version) throw new ErrorHttp(404, 'Este conductor todavía no tiene carnet');
  return p;
}
const caras = async (empresaId, terceroId) => ({ frente: await leer(empresaId, `${terceroId}/frente.jpg`), reverso: await leer(empresaId, `${terceroId}/reverso.jpg`) });
export async function archivo(empresaId, terceroId, cual) {
  const { t, c } = await hecho(empresaId, terceroId);
  const nombre = `Carnet-${c.numero}-${M.titulo([t.nombres, t.apellido1].join(' ')).normalize('NFD').replace(/[^A-Za-z0-9 ]/g, '').trim().replace(/ +/g, '-')}`.slice(0, 80);
  const k = await caras(empresaId, String(t._id));
  if (cual === 'pdf') return { datos: await M.armarPdf([k], nombre), tipo: 'application/pdf', nombre: `${nombre}.pdf` };
  return { datos: k[cual], tipo: 'image/jpeg', nombre: `${nombre}-${cual}.jpg` };
}
export async function pdfVarios(empresaId, ids, modo) {
  const l = await CarnetConductor.find({ empresa: empresaId, tercero: { $in: ids }, version: { $gt: 0 }, 'anulado.en': null }).sort({ numero: 1 }).select('tercero').lean();
  if (!l.length) throw new ErrorHttp(409, 'Ninguno de los elegidos tiene carnet para descargar');
  const cs = [];
  for (const c of l) cs.push(await caras(empresaId, String(c.tercero)));
  return { datos: modo === 'hoja' ? await M.armarHoja(cs) : await M.armarPdf(cs, 'Carnets'), n: l.length };
}
export async function anular(empresaId, terceroId, motivo, usuario) {
  const { c } = await hecho(empresaId, terceroId);
  if (c.anulado?.en) throw new ErrorHttp(409, 'El carnet ya está anulado');
  c.anulado = { en: new Date(), por: usuario.nombre, motivo };
  anotar(c, usuario.nombre, 'Carnet anulado', { motivo });
  await c.save();
  await entregar(empresaId, c).catch(() => {});
  return detalle(empresaId, terceroId);
}
export async function reactivar(empresaId, terceroId, usuario) {
  const { c } = await hecho(empresaId, terceroId);
  if (!c.anulado?.en) throw new ErrorHttp(409, 'El carnet no está anulado');
  anotar(c, usuario.nombre, 'Carnet reactivado', { motivo: c.anulado.motivo });
  c.anulado = { en: null, por: '', motivo: '' };
  await c.save();
  await entregar(empresaId, c).catch(() => {});
  return detalle(empresaId, terceroId);
}

// ── Hacia la app ──
async function estadoApp(empresaId, terceroId, ctx) {
  const { t, c, s } = await cargar(empresaId, terceroId);
  const pide = M.pideDiseno(ctx.diseno);
  const x = unir(t, c, s, ctx);
  const faltan = faltantes(x, pide);
  const [abierta, pedida] = await Promise.all([SolicitudCarnet.findOne({ empresa: empresaId, tercero: t._id, estado: 'abierta' }).sort({ createdAt: -1 }).lean(),
    SolicitudCarnet.findOne({ empresa: empresaId, tercero: t._id, origen: 'conductor' }).sort({ createdAt: -1 }).lean()]);
  return {
    c, cedula: digitos(t.numId),
    cuerpo: {
      empresaId: String(empresaId), cedula: digitos(t.numId), estado: c?.version > 0 ? (c.anulado?.en ? 'anulado' : 'generado') : estadoDe(c, faltan),
      numero: c?.numero || '', expedido: c?.expedido || null, vence: c?.vence || null, vertical: ctx.diseno.plantilla !== 'oficial',
      pide: pide.filter((k) => DEL_CONDUCTOR.includes(k)), faltan: faltan.filter((k) => DEL_CONDUCTOR.includes(k)), faltaFoto: !c?.foto?.archivo, version: c?.app?.version || 0,
      datos: { rh: x.rh, eps: x.eps, arl: x.arl, emergencia: x.emergencia, licenciaCategoria: x.licenciaCategoria, licenciaVence: diaIso(x.licenciaVence), telefono: digitos(x.telefono), licenciaNumero: x.licenciaNumero, nacimiento: x.nacimiento, direccion: x.direccion, correo: x.correo },
      // Con el carnet hecho, la app no deja cambiar nada que no esté abierto aquí
      bloqueado: c?.version > 0,
      abierto: abierta ? { id: String(abierta._id), origen: abierta.origen, campos: abierta.campos.filter((k) => k !== 'foto'), foto: abierta.campos.includes('foto'), pregunta: abierta.pregunta, mensaje: abierta.mensaje || abierta.respuestaOficina } : null,
      permiso: pedida ? { envio: pedida.envio, estado: { pendiente: 'pendiente', rechazada: 'rechazada' }[pedida.estado] || 'aprobada', campos: pedida.campos, respuesta: pedida.respuestaOficina, en: new Date(pedida.decididoEn || pedida.createdAt).toISOString() } : null,
    },
  };
}
// Deja el carnet en la app: primero los archivos y al final el estado, así el conductor nunca ve uno a medias
async function entregar(empresaId, c, { conAviso = false } = {}) {
  const ctx = await contexto(empresaId);
  const cuentas = await cuentasApp(ctx);
  const id = String(c.tercero);
  if (!cuentas) return false;
  const { cuerpo, cedula } = await estadoApp(empresaId, id, ctx);
  if (cuentas.get(cedula) !== 'activo') return false;
  const version = c.version;
  if (!c.anulado?.en) {
    const k = await caras(empresaId, id);
    for (const [cual, datos, tipo] of [['frente', k.frente, 'image/jpeg'], ['reverso', k.reverso, 'image/jpeg'], ['pdf', await M.armarPdf([k], `Carnet ${c.numero}`), 'application/pdf']]) {
      await llamarApp(`/carnets/${id}/archivos/${cual}?empresaId=${empresaId}&cedula=${cedula}&version=${version}`, { metodo: 'PUT', archivo: { tipo, datos } });
    }
  }
  await llamarApp(`/carnets/${id}`, { metodo: 'PUT', cuerpo: { ...cuerpo, version, aviso: conAviso ? 'listo' : '' } });
  await CarnetConductor.updateOne({ empresa: empresaId, _id: c._id }, { $set: { 'app.version': version, 'app.entregadoEn': new Date() } });
  avisar(empresaId);
  return true;
}
// Los datos cambiaron en la web: la app muestra los mismos, sin mandar aviso
async function ponerAlDia(empresaId, terceroId) {
  const ctx = await contexto(empresaId);
  const cuentas = await cuentasApp(ctx);
  if (!cuentas) return;
  const { cuerpo, cedula } = await estadoApp(empresaId, terceroId, ctx);
  if (cuentas.get(cedula) === 'activo') await llamarApp(`/carnets/${terceroId}`, { metodo: 'PUT', cuerpo: { ...cuerpo, aviso: '' } }).catch(() => {});
}
// Le pide al conductor, con una notificación, lo que falta
export async function solicitar(empresaId, ids, usuario, { automatico = false } = {}) {
  const ctx = await contexto(empresaId);
  const cuentas = await cuentasApp(ctx, { fresco: true });
  const r = { pedidos: 0, recientes: 0, sinApp: 0, completos: 0 };
  for (const id of new Set(ids)) {
    const { c, cedula, cuerpo } = await estadoApp(empresaId, id, ctx);
    if (cuentas?.get(cedula) !== 'activo') { r.sinApp += 1; continue; }
    if (!cuerpo.faltan.length && !cuerpo.faltaFoto) { r.completos += 1; continue; }
    // Con el carnet hecho los datos están cerrados: se le abre justo lo que falta
    if (c?.version > 0) {
      if (cuerpo.abierto) { r.recientes += 1; continue; }
      await abrirSolicitud(empresaId, id, { campos: [...cuerpo.faltan, ...(cuerpo.faltaFoto ? ['foto'] : [])] }, usuario.nombre);
      r.pedidos += 1; continue;
    }
    if (c?.app?.solicitadoEn && Date.now() - new Date(c.app.solicitadoEn) < (automatico ? ESPERA_AVISO : 60000)) { r.recientes += 1; continue; }
    try { await llamarApp(`/carnets/${id}`, { metodo: 'PUT', cuerpo: { ...cuerpo, aviso: 'solicitud' } }); }
    catch (e) { if (e.codigo === 'sin_conductor') { r.sinApp += 1; continue; } throw e; }
    const k = c || (await cargar(empresaId, id, { crear: true })).c;
    k.app.solicitadoEn = new Date();
    anotar(k, usuario.nombre, 'Se le pidió al conductor completar sus datos');
    await k.save();
    r.pedidos += 1;
  }
  avisar(empresaId);
  return r;
}

// ── Solicitudes: la oficina pide un dato o le aprueba al conductor cambiarlo ──
const CAMPOS_SOLICITUD = [...DEL_CONDUCTOR, 'foto'];
export const camposSolicitud = () => CAMPOS_SOLICITUD.map((k) => ({ k, nombre: DATOS[k] }));
const camposOk = z.array(z.enum(CAMPOS_SOLICITUD)).max(CAMPOS_SOLICITUD.length).transform((l) => [...new Set(l)]);
export const solicitudSchema = z.object({ campos: camposOk.default([]), pregunta: corto(200).default(''), mensaje: corto(300).default('') })
  .refine((s) => s.campos.length || s.pregunta, 'Elija qué dato necesita o escriba una pregunta');
export const decisionSchema = z.object({ aprobar: z.boolean(), campos: camposOk.optional(), respuesta: corto(300).default('') })
  .refine((s) => s.aprobar || s.respuesta.length >= 5, 'Escríbale al conductor por qué no');
const verSolicitud = (s) => ({ id: String(s._id), conductor: String(s.tercero), origen: s.origen, estado: s.estado, campos: s.campos, nombres: s.campos.map((k) => DATOS[k] || k), pregunta: s.pregunta, mensaje: s.mensaje,
  motivo: s.motivo, en: s.createdAt, por: s.por, decidioPor: s.decidioPor, decididoEn: s.decididoEn, respuestaOficina: s.respuestaOficina, respondidaEn: s.respondidaEn, respuesta: s.respuesta, avisadoEn: s.avisadoEn,
  cambios: Object.entries(s.cambios || {}).map(([k, v]) => ({ dato: DATOS[k.split('_')[0]] + (k.includes('_') ? ` (${k.split('_')[1]})` : ''), antes: v.antes, despues: v.despues })) });
const solicitudesDe = async (empresaId, terceroId) => (await SolicitudCarnet.find({ empresa: empresaId, tercero: terceroId, estado: { $ne: 'reemplazada' } }).sort({ createdAt: -1 }).limit(10).lean()).map(verSolicitud);
async function avisarApp(empresaId, terceroId, aviso) {
  const { cuerpo } = await estadoApp(empresaId, terceroId, await contexto(empresaId));
  await llamarApp(`/carnets/${terceroId}`, { metodo: 'PUT', cuerpo: { ...cuerpo, aviso } });
}
// Una sola abierta por conductor: si ya tenía otra sin responder, la nueva la reemplaza y conserva lo que faltaba por enviar
async function abrirSolicitud(empresaId, terceroId, { campos, pregunta = '', mensaje = '' }, por) {
  await enTurno(terceroId, async () => {
    const antes = await SolicitudCarnet.findOne({ empresa: empresaId, tercero: terceroId, estado: 'abierta' }).sort({ createdAt: -1 });
    const nueva = await SolicitudCarnet.create({ empresa: empresaId, tercero: terceroId, origen: 'oficina', estado: 'abierta', campos: [...new Set([...(antes?.campos || []), ...campos])],
      pregunta: pregunta || antes?.pregunta || '', mensaje: mensaje || antes?.mensaje || '', por, avisadoEn: new Date() });
    if (antes) await SolicitudCarnet.updateOne({ empresa: empresaId, _id: antes._id }, { $set: { estado: 'reemplazada' } });
    try { await avisarApp(empresaId, terceroId, 'pedido'); } catch (e) {
      // No llegó a la app: queda como estaba, para que nadie crea que el conductor ya fue avisado
      await SolicitudCarnet.deleteOne({ empresa: empresaId, _id: nueva._id });
      if (antes) await SolicitudCarnet.updateOne({ empresa: empresaId, _id: antes._id }, { $set: { estado: 'abierta' } });
      throw e;
    }
    const { c } = await cargar(empresaId, terceroId, { crear: true });
    anotar(c, por, `Se le pidió al conductor: ${[...campos.map((k) => DATOS[k]), pregunta && `«${pregunta}»`].filter(Boolean).join(', ')}`);
    await c.save();
  });
}
export async function pedirDatos(empresaId, ids, cuerpo, usuario) {
  const d = solicitudSchema.parse(cuerpo);
  const ctx = await contexto(empresaId);
  await sincronizar(empresaId).catch(() => {});
  const cuentas = await cuentasApp(ctx, { fresco: true });
  if (!cuentas) throw new ErrorHttp(503, 'Por ahora no hay conexión con SurTrack. Intente en unos minutos.');
  const r = { pedidos: 0, sinApp: 0 };
  for (const id of new Set(ids)) {
    const { t } = await cargar(empresaId, id);
    if (cuentas.get(digitos(t.numId)) !== 'activo') { r.sinApp += 1; continue; }
    try { await abrirSolicitud(empresaId, id, d, usuario.nombre); } catch (e) { if (e.codigo === 'sin_conductor') { r.sinApp += 1; continue; } throw e; }
    r.pedidos += 1;
  }
  avisar(empresaId);
  return r;
}
async function laSolicitud(empresaId, id, estado, mensaje) {
  const s = esId(id) ? await SolicitudCarnet.findOne({ empresa: empresaId, _id: id }) : null;
  if (!s) throw new ErrorHttp(404, 'Solicitud no encontrada');
  if (s.estado !== estado) throw new ErrorHttp(409, mensaje);
  return s;
}
// La decisión ya está guardada: si la app no responde ahora, la ronda de cada minuto la vuelve a llevar
async function llevarDecision(empresaId, s) {
  const llego = await avisarApp(empresaId, String(s.tercero), s.estado === 'abierta' ? 'aprobado' : 'rechazado').then(() => true, (e) => e.codigo === 'sin_conductor');
  if (llego) await SolicitudCarnet.updateOne({ empresa: empresaId, _id: s._id }, { $set: { avisadoEn: new Date() } });
  return llego;
}
export async function decidirSolicitud(empresaId, id, cuerpo, usuario) {
  const d = decisionSchema.parse(cuerpo);
  const YA = 'Esta solicitud ya fue respondida';
  const tercero = String((await laSolicitud(empresaId, id, 'pendiente', YA)).tercero);
  const s = await enTurno(tercero, async () => {
    const x = await laSolicitud(empresaId, id, 'pendiente', YA);
    const elegidos = d.campos ? x.campos.filter((k) => d.campos.includes(k)) : [...x.campos];
    if (d.aprobar && !elegidos.length) throw new ErrorHttp(400, 'Elija al menos un dato para aprobar');
    const { c } = await cargar(empresaId, tercero, { crear: true });
    const otra = d.aprobar ? await SolicitudCarnet.findOne({ empresa: empresaId, tercero, estado: 'abierta' }) : null;
    Object.assign(x, { estado: d.aprobar ? 'abierta' : 'rechazada', decidioPor: usuario.nombre, decididoEn: new Date(), respuestaOficina: d.respuesta });
    if (d.aprobar) x.campos = [...new Set([...elegidos, ...(otra?.campos || [])])];
    if (otra) { x.pregunta = otra.pregunta; x.mensaje = otra.mensaje; otra.estado = 'reemplazada'; await otra.save(); }
    await x.save();
    anotar(c, usuario.nombre, d.aprobar ? `Aprobó cambiar: ${elegidos.map((k) => DATOS[k]).join(', ')}` : 'No aprobó el cambio que pidió el conductor', { motivo: x.motivo, respuesta: d.respuesta });
    await c.save();
    return x;
  });
  const avisado = await llevarDecision(empresaId, s);
  avisar(empresaId);
  return { conductor: tercero, campos: s.campos, avisado };
}
export async function cancelarSolicitud(empresaId, id, usuario) {
  const s = await laSolicitud(empresaId, id, 'abierta', 'Esta solicitud ya no está abierta');
  s.estado = 'cancelada'; s.decidioPor = usuario.nombre; s.decididoEn = new Date(); await s.save();
  const { c } = await cargar(empresaId, String(s.tercero), { crear: true });
  anotar(c, usuario.nombre, 'Cerró la solicitud: el conductor ya no puede cambiar esos datos'); await c.save();
  await ponerAlDia(empresaId, String(s.tercero)); avisar(empresaId);
  return { conductor: String(s.tercero) };
}
export async function recordarSolicitud(empresaId, id) {
  const s = await laSolicitud(empresaId, id, 'abierta', 'Esta solicitud ya no está abierta');
  if (s.avisadoEn && Date.now() - new Date(s.avisadoEn) < 3600000) throw new ErrorHttp(409, 'Ya se le avisó hace menos de una hora');
  await avisarApp(empresaId, String(s.tercero), s.origen === 'conductor' ? 'aprobado' : 'pedido');
  s.avisadoEn = new Date(); await s.save();
  return { ok: true };
}
const VISTAS = { resolver: ['pendiente'], esperando: ['abierta'], respondidas: ['respondida'], todas: ['pendiente', 'abierta', 'respondida', 'rechazada', 'cancelada'] };
const filtroSolicitudes = z.object({ vista: z.enum(Object.keys(VISTAS)).default('resolver'), q: z.string().trim().max(80).default(''), pagina: z.coerce.number().int().min(1).default(1), limite: z.coerce.number().int().min(1).max(100).default(25) });
export async function listarSolicitudes(empresaId, consulta) {
  const q = filtroSolicitudes.parse(consulta);
  const todas = await SolicitudCarnet.find({ empresa: empresaId, estado: { $in: VISTAS[q.vista] } }).sort(q.vista === 'resolver' ? { createdAt: 1 } : { updatedAt: -1 }).limit(2000).lean();
  const ts = new Map((await Tercero.find({ empresa: empresaId, _id: { $in: todas.map((s) => s.tercero) } }).select('nombres apellido1 apellido2 numId').lean()).map((t) => [String(t._id), t]));
  const palabras = plano(q.q).split(/\s+/).filter(Boolean);
  const l = todas.map((s) => { const t = ts.get(String(s.tercero)); return { ...verSolicitud(s), nombre: t ? M.titulo([nombresSinApellidos(t.nombres, t.apellido1, t.apellido2), t.apellido1, t.apellido2].filter(Boolean).join(' ')) : 'Conductor', cedula: t?.numId || '' }; })
    .filter((s) => palabras.every((p) => plano(`${s.nombre} ${s.cedula}`).includes(p)));
  const cuenta = Object.fromEntries((await SolicitudCarnet.aggregate([{ $match: { empresa: new mongoose.Types.ObjectId(String(empresaId)) } }, { $group: { _id: '$estado', n: { $sum: 1 } } }])).map((x) => [x._id, x.n]));
  return { items: l.slice((q.pagina - 1) * q.limite, q.pagina * q.limite), total: l.length, pagina: q.pagina, limite: q.limite, resumen: { resolver: cuenta.pendiente || 0, esperando: cuenta.abierta || 0, respondidas: cuenta.respondida || 0 } };
}

// ── Desde la app: trae lo que enviaron los conductores ──
const sincronizando = new Map();
export function sincronizar(empresaId) {
  const k = String(empresaId);
  if (!sincronizando.has(k)) sincronizando.set(k, traer(empresaId).finally(() => sincronizando.delete(k)));
  return sincronizando.get(k);
}
async function recibir(empresaId, v) {
  if (v.tipo === 'permiso') return recibirPermiso(empresaId, v);
  const p = await cargar(empresaId, v.terceroId, { crear: true });
  if (p.c.ultimoEnvio === v.id) return false;
  // Lo que la oficina pidió o aprobó entra directo. Lo demás, sin carnet hecho, completa lo vacío y lo distinto lo decide la oficina
  const sol = esId(v.solicitud) ? await SolicitudCarnet.findOne({ empresa: empresaId, _id: v.solicitud, tercero: p.t._id }) : null;
  const pedido = (k) => !!sol?.campos.includes(k); const cerrado = p.c.version > 0;
  const datos = {};
  for (const k of DEL_CONDUCTOR) { if (cerrado && !pedido(k)) continue; const r = datosSchema.safeParse({ [k]: v.datos?.[k] }); if (v.datos?.[k] && r.success) datos[k] = r.data[k]; }
  const por = M.titulo([p.t.nombres, p.t.apellido1].filter(Boolean).join(' ')) || 'Conductor';
  const conFoto = v.conFoto && (!cerrado || pedido('foto'));
  if (conFoto) await ponerFoto(empresaId, p.c, (await llamarApp(`/carnets/envios/${v.id}/foto?empresaId=${empresaId}`, { binario: true })).datos, 'app', por);
  const registro = {}; const parte = (si) => Object.fromEntries(Object.entries(datos).filter(([k]) => pedido(k) === si));
  if (sol) await aplicar(empresaId, p, parte(true), por, { deLaApp: true, registro, que: sol.origen === 'oficina' ? 'Respondió lo que pidió la oficina' : 'Cambió los datos que la oficina le aprobó' });
  await aplicar(empresaId, p, parte(false), por, { proponer: true });
  p.c.ultimoEnvio = v.id; p.c.recibidoEn = new Date(v.enviadoEn); p.c.autorizoEn = new Date(v.enviadoEn);
  await p.c.save();
  if (sol) {
    await SolicitudCarnet.updateOne({ empresa: empresaId, _id: sol._id }, { $set: { respondidaEn: new Date(v.enviadoEn), respuesta: corto(500).catch('').parse(v.respuesta || '').trim(),
      cambios: { ...registro, ...(conFoto ? { foto: { antes: '', despues: 'Foto nueva' } } : {}) }, ...(['abierta', 'cancelada'].includes(sol.estado) ? { estado: 'respondida' } : {}) } });
  }
  await ponerAlDia(empresaId, v.terceroId);
  return true;
}
// El conductor pide que le dejen cambiar algo del carnet ya hecho
async function recibirPermiso(empresaId, v) {
  if (await SolicitudCarnet.exists({ empresa: empresaId, envio: v.id })) return false;
  const { t, c } = await cargar(empresaId, v.terceroId, { crear: true });
  const campos = [...new Set(v.campos)].filter((k) => k === 'foto' || DEL_CONDUCTOR.includes(k));
  if (!campos.length) return false;
  const por = M.titulo([t.nombres, t.apellido1].filter(Boolean).join(' ')) || 'Conductor';
  await SolicitudCarnet.create({ empresa: empresaId, tercero: t._id, origen: 'conductor', estado: 'pendiente', campos, motivo: corto(300).catch('').parse(v.motivo || ''), envio: v.id, por, createdAt: new Date(v.enviadoEn) });
  anotar(c, por, `Pidió permiso para cambiar: ${campos.map((k) => DATOS[k]).join(', ')}`);
  await c.save();
  await ponerAlDia(empresaId, v.terceroId);
  return true;
}
async function traer(empresaId) {
  const ctx = await contexto(empresaId);
  if (!ctx.conApp) return 0;
  const d = await DisenoCarnet.findOne(unico(empresaId)).select('enviosHasta').lean();
  const l = await llamarApp(`/carnets/envios?empresaId=${empresaId}&desde=${encodeURIComponent(new Date(d?.enviosHasta || 0).toISOString())}`);
  let n = 0;
  for (const v of l) {
    try { if (await recibir(empresaId, v)) n += 1; } catch (e) {
      if (!e.status || e.status >= 500) throw e;          // sin conexión: se reintenta completo en la próxima vuelta
      console.warn(`[carnets] envío ${v.id}: ${e.message}`);
    }
    await DisenoCarnet.updateOne(unico(empresaId), { $set: { enviosHasta: new Date(v.enviadoEn) } }, { upsert: true });
  }
  if (n) avisar(empresaId);
  return n;
}
// Cada minuto: trae envíos, entrega lo que no se pudo entregar y termina de redibujar lo que quedó pendiente
export async function ronda() {
  for (const e of await Empresa.find({ activa: { $ne: false } }).select('_id rastreo').lean()) {
    try {
      const ocupada = colas.has(String(e._id));
      const d = await DisenoCarnet.findOne(unico(e._id)).select('version').lean();
      if (d && !ocupada && await CarnetConductor.exists({ empresa: e._id, version: { $gt: 0 }, disenoVersion: { $ne: d.version } })) { redibujar(e._id); continue; }
      if (!e.rastreo?.surTrack || !configuradoServidor('app')) continue;
      await sincronizar(e._id);
      for (const s of await SolicitudCarnet.find({ empresa: e._id, avisadoEn: null, origen: 'conductor', estado: { $in: ['abierta', 'rechazada'] } }).limit(100).lean()) await llevarDecision(e._id, s);
      if (ocupada) continue;
      for (const c of await CarnetConductor.find({ empresa: e._id, version: { $gt: 0 }, $expr: { $ne: ['$app.version', '$version'] } }).limit(500)) await entregar(e._id, c, { conAviso: !c.app?.version }).catch(() => {});
    } catch (err) { console.warn('[carnets] sincronizar:', err.message); }
  }
}
let corriendo = false;
export function iniciarCarnets() {
  if (process.env.NODE_ENV === 'test') return;
  setInterval(() => { if (corriendo) return; corriendo = true; ronda().catch(() => {}).finally(() => { corriendo = false; }); }, 60000).unref();
}

// ── Validación pública (QR): lo mínimo para saber si el carnet es real ──
async function porToken(token) {
  if (!/^[a-f0-9]{32}$/.test(String(token))) return null;
  const c = await CarnetConductor.findOne({ empresa: { $exists: true }, token }).lean();
  return c?.version ? c : null;
}
export async function validar(token) {
  const c = await porToken(token);
  if (!c) return null;
  const [e, t, d] = await Promise.all([Empresa.findById(c.empresa).select('nombre telefono activa +logoEmpresa').lean(),
    Tercero.findOne({ empresa: c.empresa, _id: c.tercero }).select('activo').lean(), DisenoCarnet.findOne(unico(c.empresa)).select('diseno.colores +logo').lean()]);
  const x = c.impreso || {};
  const estado = c.anulado?.en || !e?.activa || t?.activo === false ? 'anulado' : new Date(c.vence) < new Date() ? 'vencido' : 'vigente';
  return { estado, numero: c.numero, vence: diaLocal(c.vence), nombre: [x.nombres, x.apellidos].filter(Boolean).join(' '), cedula: `•••• ${String(x.cedula || '').slice(-4)}`, cargo: x.cargo || '', licencia: x.licenciaCategoria || '',
    empresa: { nombre: e?.nombre || '', telefono: e?.telefono || '', logo: d?.logo || e?.logoEmpresa || '' } };
}
export async function fotoPublica(token) {
  if ((await validar(token))?.estado !== 'vigente') return null;
  const c = await porToken(token);
  return M.miniatura(await leer(c.empresa, c.foto.archivo));
}
