// Remesas de los clientes generadas desde una relación de cobro ya creada (Programación por placa → Generar relación),
// sin cargar el Excel del cliente: se elige la empresa, se elige la relación y se generan las remesas de sus viajes.
// - El VPL (planilla del cliente) se escribe a mano en la vista previa; si se deja vacío, la remesa queda «sin VPL»
//   (se guarda una clave interna que no se imprime) y se puede escribir después en «Editar».
// - Cédula y dirección del conductor: de su registro en la plataforma.
// - Un viaje que ya tiene remesa no se genera otra vez (sale «Ya tiene remesa»).
import { RemesaDulces, RelacionCliente, Viaje, pob } from '../../models/index.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { txt } from '../../utils/texto.js';
import { nombreCompleto } from '../../utils/nombres.js';
import { contenido } from './relaciones.js';
import { registrarUso } from '../usoMaestros.js';
import { directorioConductores, prepararIndices, reservar } from './remesasDulces.js';

export const PESO_RARO = 50000;   // kg: más que eso en un viaje urbano suele ser un error al escribirlo
const VPL = /^\d{1,12}$/;
const dia = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
export const claveSinVpl = (numeroViaje) => `V${numeroViaje}`;
// «Pasto TAT 3.0» → «PASTO TAT» (la ruta sin el número de la tarifa)
export const zonaDe = (destino) => txt(destino).replace(/\s+\d+([.,]\d+)?$/, '').toUpperCase();

// Relaciones de la empresa (cliente) con cuántos de sus viajes ya tienen remesa
export async function relacionesDe(empresaId, clienteId) {
  const rels = await RelacionCliente.find({ empresa: empresaId, cliente: clienteId }).select('numero desde hasta grupo titulo estado viajes totales')
    .sort({ hasta: -1, createdAt: -1 }).limit(60).lean();
  const ids = rels.flatMap(r => r.viajes);
  const conRemesa = new Set(ids.length ? (await RemesaDulces.distinct('viaje', { empresa: empresaId, viaje: { $in: ids } })).map(String) : []);
  return rels.map(r => ({ _id: r._id, numero: r.numero, desde: r.desde, hasta: r.hasta, grupo: r.grupo, titulo: r.titulo, estado: r.estado,
    viajes: r.viajes.length, conRemesa: r.viajes.filter(v => conRemesa.has(String(v))).length, total: r.totales?.total || 0 }));
}

async function relacion(empresaId, relId) {
  const rel = await RelacionCliente.findOne({ empresa: empresaId, _id: relId }).lean();
  if (!rel) throw new ErrorHttp(404, 'Relación no encontrada');
  return rel;
}

// Vista previa: una fila por viaje de la relación (no guarda nada)
export async function previaRelacion(empresaId, relId) {
  await prepararIndices();
  const rel = await relacion(empresaId, relId);
  const c = await contenido(empresaId, rel);
  const filasRel = c.grupos.flatMap(g => g.filas);
  const viajes = await Viaje.find({ empresa: empresaId, _id: { $in: filasRel.map(f => f._id) } })
    .select('numero fecha placa pesoKg destino planilla conductor conductorNombre')
    .populate(pob(empresaId, 'conductor', 'numId nombres apellido1 apellido2 direccion codMunicipio')).lean();
  const porId = new Map(viajes.map(v => [String(v._id), v]));
  const existentes = await RemesaDulces.find({ empresa: empresaId, viaje: { $in: viajes.map(v => v._id) } }).select('viaje remesa vpl sinVpl').lean();
  const yaTiene = new Map(existentes.map(x => [String(x.viaje), x]));
  const lista = filasRel.map(f => { const v = porId.get(f._id); return { conductor: txt(f.conductor).toUpperCase(), placa: f.placa, v }; });
  const conductor = await directorioConductores(empresaId, lista);
  const filas = filasRel.map((f, i) => {
    const v = porId.get(f._id) || {};
    const t = v.conductor && typeof v.conductor === 'object' ? v.conductor : null;
    const nombre = (t ? nombreCompleto(t) : '') || txt(v.conductorNombre) || f.conductor;
    const d = conductor({ conductor: nombre, placa: f.placa });
    const e = yaTiene.get(f._id);
    const peso = Number(v.pesoKg) || 0;
    return { viaje: f._id, numero: f.numero, fecha: dia(f.fecha), placa: f.placa, conductor: txt(nombre).toUpperCase(),
      cedula: txt(t?.numId) || d.cedula, direccion: d.direccion || txt(t?.direccion), manifiesto: txt(f.manifiesto).toUpperCase(),
      zona: zonaDe(f.destino), destino: f.destino, peso, pesoRaro: peso > PESO_RARO, costo: Number(f.total) || 0,
      vpl: e ? (e.sinVpl ? '' : e.vpl) : txt(v.planilla).replace(/\D/g, ''), estado: e ? 'existe' : 'nuevo', remesa: e?.remesa || '', orden: i };
  });
  const nuevos = filas.filter(x => x.estado === 'nuevo');
  const avisos = [];
  const raros = nuevos.filter(x => x.pesoRaro);
  if (raros.length) avisos.push({ nivel: 'aviso', texto: `${raros.length} viaje(s) con un peso de más de ${PESO_RARO.toLocaleString('es-CO')} kg (${raros.slice(0, 8).map(x => `N° ${x.numero}: ${x.peso.toLocaleString('es-CO')} kg`).join(', ')}). Revise el peso antes de generar: sale así en la remesa.` });
  const sinCed = [...new Set(nuevos.filter(x => !x.cedula).map(x => `${x.conductor} (${x.placa})`))];
  if (sinCed.length) avisos.push({ nivel: 'aviso', texto: `Sin cédula en el registro: ${sinCed.join(', ')}. Complétela en Conductores o después en «Editar».` });
  const existen = filas.length - nuevos.length;
  if (existen) avisos.push({ nivel: 'info', texto: `${existen} viaje(s) ya tienen remesa: no se generan otra vez.` });
  if (!avisos.some(a => a.nivel === 'aviso')) avisos.push({ nivel: 'ok', texto: 'Sin problemas en los viajes de la relación' });
  return { relacion: { _id: rel._id, numero: rel.numero, desde: rel.desde, hasta: rel.hasta, grupo: rel.grupo, titulo: rel.titulo, cliente: rel.cliente },
    filas, avisos, resumen: { viajes: filas.length, nuevos: nuevos.length, existen, total: nuevos.reduce((a, x) => a + x.costo, 0) } };
}

// Genera las remesas de los viajes elegidos. elegidos = [{ viaje, vpl, peso }]
export async function generarDesdeRelacion(empresaId, relId, elegidos) {
  const p = await previaRelacion(empresaId, relId);
  const clienteId = p.relacion.cliente;
  const porViaje = new Map(p.filas.map(x => [x.viaje, x]));
  const lista = [];
  const errores = [];
  for (const el of elegidos) {
    const x = porViaje.get(String(el.viaje));
    if (!x) { errores.push(`Un viaje elegido no está en la relación ${p.relacion.numero}`); continue; }
    if (x.estado !== 'nuevo') continue;
    const vpl = txt(el.vpl);
    if (vpl && !VPL.test(vpl)) errores.push(`Viaje N° ${x.numero}: el VPL solo lleva números (hasta 12)`);
    const peso = el.peso === undefined || el.peso === null || el.peso === '' ? x.peso : Number(el.peso);
    if (!Number.isFinite(peso) || peso < 0 || peso > 1e7) errores.push(`Viaje N° ${x.numero}: peso inválido`);
    lista.push({ ...x, vpl, peso });
  }
  // El VPL no se repite: ni entre los elegidos ni con una remesa que ya está en la base de este cliente
  const vpls = lista.map(x => x.vpl).filter(Boolean);
  const repetidos = [...new Set(vpls.filter((v, i) => vpls.indexOf(v) !== i))];
  if (repetidos.length) errores.push(`VPL repetido entre los viajes: ${repetidos.join(', ')}`);
  if (vpls.length) {
    const ocupados = await RemesaDulces.find({ empresa: empresaId, cliente: { $in: [clienteId, null] }, vpl: { $in: vpls } }).select('vpl remesa').lean();
    for (const o of ocupados) errores.push(`El VPL ${o.vpl} ya está en la base (remesa ${o.remesa || 'sin número'})`);
  }
  if (errores.length) throw new ErrorHttp(400, errores.slice(0, 8).join(' · '), errores);
  if (!lista.length) return { nuevos: 0, sinVpl: 0, remesas: [], sinCedula: [] };
  lista.sort((a, b) => a.orden - b.orden);
  const reservados = new Set();
  const creadas = [];
  for (const x of lista) {
    const n = await reservar(empresaId, reservados);
    reservados.add(n);
    const doc = await RemesaDulces.create({ empresa: empresaId, cliente: clienteId, vpl: x.vpl || claveSinVpl(x.numero), sinVpl: !x.vpl,
      fecha: new Date(`${x.fecha}T00:00:00Z`), zona: x.zona, peso: x.peso, manifiesto: x.manifiesto, conductor: x.conductor, cedula: x.cedula,
      direccion: x.direccion, placa: x.placa, remesa: String(n), remesaNum: n, costo: x.costo, relacion: p.relacion.numero,
      archivo: `Relación ${p.relacion.numero}`, viaje: x.viaje });
    creadas.push({ _id: doc._id, remesa: doc.remesa, viaje: x.numero });
  }
  await registrarUso(empresaId, lista, { fechaDe: (x) => new Date(`${x.fecha}T00:00:00Z`), origen: 'Remesas' });
  return { nuevos: creadas.length, sinVpl: lista.filter(x => !x.vpl).length, remesas: creadas,
    desde: creadas[0]?.remesa, hasta: creadas.at(-1)?.remesa, sinCedula: [...new Set(lista.filter(x => !x.cedula).map(x => x.conductor))] };
}

// El VPL se puede escribir después en «Editar» (no se repite en la base del cliente)
export async function vplLibre(empresaId, remesa, vpl) {
  if (!VPL.test(vpl)) throw new ErrorHttp(400, 'El VPL solo lleva números (hasta 12)');
  const otro = await RemesaDulces.findOne({ empresa: empresaId, _id: { $ne: remesa._id }, cliente: { $in: [remesa.cliente, null] }, vpl }).select('remesa').lean();
  if (otro) throw new ErrorHttp(409, `El VPL ${vpl} ya lo tiene la remesa ${otro.remesa || 'sin número'}`);
}
