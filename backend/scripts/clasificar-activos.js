// Separa los terceros y vehículos de una empresa en activos e históricos según el uso real (viajes, manifiestos y
// remesas). NO BORRA NADA: solo escribe `activo` y `ultimoUso`. Sin --aplicar solo muestra lo que cambiaría.
//
// Uso: node scripts/clasificar-activos.js "<empresa>" [--aplicar] [--meses=6] [--no-tocar=cedula,placa] [--detalle=archivo.json]
//
// Se puede repetir: con los mismos datos no cambia nada, `ultimoUso` nunca retrocede y se respeta lo que alguien
// pasó a histórico a mano (solo vuelve a activos si después tuvo un movimiento nuevo).
import fs from 'node:fs';
import { conectar, desconectar } from '../src/db.js';
import { Empresa, Tercero, Vehiculo, Viaje, RemesaDulces, Cliente, Tarifa, Prestamo, ActivoFijo } from '../src/models/index.js';
import { CarnetConductor } from '../src/models/carnets.js';
import { SstColaborador } from '../src/models/sst.js';
import { acumuladorUso, corteActivo, vinculados, MESES_ACTIVO } from '../src/services/usoMaestros.js';
import { auditar } from '../src/services/auditoria.js';
import { nombreCompleto } from '../src/utils/nombres.js';
import { escaparRegex } from '../src/utils/texto.js';
import { pathToFileURL } from 'node:url';

const DIAS_NUEVO = 30;
const ROLES_FIJOS = ['remitente', 'destinatario', 'empleado'];

/** Calcula la clasificación de una empresa y, con `aplicar`, la guarda. */
export async function clasificar(empresaId, { aplicar = false, meses = MESES_ACTIVO, noTocar = [], ahora = new Date() } = {}) {
  const E = { empresa: empresaId };
  const corte = corteActivo(ahora, meses);
  const nuevoDesde = new Date(ahora.getTime() - DIAS_NUEVO * 86400000);
  const fuera = new Set(noTocar.map((x) => String(x).toUpperCase().replace(/[\s-]/g, '')));

  // ── 1. Uso real: todos los viajes (con su manifiesto) y las remesas ──
  const uso = acumuladorUso(ahora);
  let nViajes = 0; let nRemesas = 0;
  for await (const v of Viaje.find(E).select('fecha placa remolque conductor titular remitente destinatario manifiesto.fecha remesa.fecha').lean().cursor()) {
    nViajes += 1;
    uso.agregar(v, new Date(Math.max(...[v.fecha, v.manifiesto?.fecha, v.remesa?.fecha].filter(Boolean).map(Number))));
  }
  for await (const r of RemesaDulces.find(E).select('fecha placa cedula createdAt').lean().cursor()) { nRemesas += 1; uso.agregar(r, r.fecha || r.createdAt); }

  const [vehiculos, terceros, clientes, tarifas, prestamos, carnets, directos, fijos] = await Promise.all([
    Vehiculo.find(E).select('placa clase activo ultimoUso createdAt propietario tenedor titularHabitual surTrack').lean(),
    Tercero.find({ ...E, unidoA: null }).select('tipoId numId nombres apellido1 apellido2 sede roles activo ultimoUso createdAt').lean(),
    Cliente.find(E).select('nit dv').lean(), Tarifa.find(E).select('destinatario').lean(),
    Prestamo.distinct('conductor', { ...E, estado: { $ne: 'ANULADO' } }), CarnetConductor.distinct('tercero', E),
    SstColaborador.distinct('tercero', { ...E, tipo: 'directo', activo: { $ne: false } }), ActivoFijo.distinct('placa', E),
  ]);

  // Decide un registro: motivo por el que queda activo ('' = histórico) y qué se escribiría
  const decidir = (d, ultimo, motivoFijo, vuelve = false) => {
    // Ya es histórico: solo vuelve si tuvo un movimiento nuevo desde la última vez (se respeta lo que alguien cambió a mano)
    if (d.activo === false) {
      if (ultimo && ultimo >= corte && (!d.ultimoUso || ultimo > d.ultimoUso)) return { activo: true, motivo: 'uso reciente' };
      return vuelve ? { activo: true, motivo: motivoFijo } : { activo: false, motivo: 'ya estaba en históricos' };
    }
    const motivo = ultimo && ultimo >= corte ? 'uso reciente' : motivoFijo || (d.createdAt && d.createdAt >= nuevoDesde ? `creado hace menos de ${DIAS_NUEVO} días` : '');
    // Uso anotado que no viene de un viaje (se activó a mano): también cuenta
    if (!motivo && d.ultimoUso && d.ultimoUso >= corte) return { activo: true, motivo: 'activado a mano o uso anotado' };
    return { activo: !!motivo, motivo: motivo || 'sin movimiento reciente' };
  };

  // ── 2. Vehículos ──
  const propios = new Set(fijos.filter(Boolean));
  const planV = vehiculos.map((v) => {
    const ultimo = uso.placas.get(v.placa) || null;
    if (fuera.has(v.placa)) return { d: v, ultimo: null, omitido: true, activo: v.activo !== false, motivo: 'no se toca (indicado)' };
    return { d: v, ultimo, ...decidir(v, ultimo, v.surTrack?.choferId ? 'vinculado a SurTrack' : propios.has(v.placa) ? 'activo fijo de la empresa' : '') };
  });

  // ── 3. Terceros: propietario, tenedor y titular de los vehículos activos siguen activos ──
  const idsVin = new Set(); const docsVin = new Set(); const vuelven = new Set();
  for (const x of planV) {
    if (!x.activo) continue;
    const vin = vinculados(x.d);
    vin.ids.forEach((i) => idsVin.add(i));
    vin.docs.forEach((q) => docsVin.add(q.numId));
    if (x.d.activo === false) [...vin.ids, ...vin.docs.map((q) => q.numId)].forEach((k) => vuelven.add(k));
  }
  const conjunto = (l) => new Set(l.filter(Boolean).map(String));
  const conPrestamo = conjunto(prestamos); const conCarnet = conjunto(carnets); const empleados = conjunto(directos);
  const docsClientes = conjunto([...clientes.flatMap((c) => [c.nit, c.nit && `${c.nit}${c.dv || ''}`]), ...tarifas.map((t) => t.destinatario?.numId)]);
  const planT = terceros.map((t) => {
    const ultimo = uso.deTercero(t); const id = String(t._id);
    if (fuera.has(String(t.numId).toUpperCase())) return { d: t, ultimo: null, omitido: true, activo: t.activo !== false, motivo: 'no se toca (indicado)' };
    const fijo = t.tipoId === 'N' ? 'empresa o sede (NIT)' : (t.roles || []).some((x) => ROLES_FIJOS.includes(x)) || docsClientes.has(t.numId) ? 'remitente, destinatario o empleado'
      : idsVin.has(id) || docsVin.has(t.numId) ? 'propietario, tenedor o titular de un vehículo activo'
        : conPrestamo.has(id) ? 'tiene préstamo' : conCarnet.has(id) ? 'tiene carnet' : empleados.has(id) ? 'empleado en SG-SST' : '';
    return { d: t, ultimo, ...decidir(t, ultimo, fijo, vuelven.has(id) || vuelven.has(t.numId)) };
  });

  // ── 4. Solo se escribe lo que cambia ──
  const operaciones = (plan) => plan.filter((x) => !x.omitido).map((x) => {
    const set = {};
    if (x.d.activo !== x.activo) set.activo = x.activo;
    const avanza = x.ultimo && (!x.d.ultimoUso || x.ultimo > x.d.ultimoUso);
    if (!Object.keys(set).length && !avanza) return null;
    // El filtro repite el estado leído: si alguien lo cambió mientras corría el script, se respeta lo de esa persona
    return { updateOne: { filter: { ...E, _id: x.d._id, ...('activo' in set ? { activo: x.d.activo === undefined ? { $exists: false } : x.d.activo } : {}) },
      update: { ...(Object.keys(set).length ? { $set: set } : {}), ...(avanza ? { $max: { ultimoUso: x.ultimo } } : {}) }, timestamps: false } };
  }).filter(Boolean);
  const opsV = operaciones(planV); const opsT = operaciones(planT);
  if (aplicar) {
    for (const [Modelo, ops] of [[Vehiculo, opsV], [Tercero, opsT]]) for (let i = 0; i < ops.length; i += 500) await Modelo.bulkWrite(ops.slice(i, i + 500), { ordered: false });
  }

  const resumir = (plan) => {
    const motivos = {};
    for (const x of plan) { const k = `${x.activo ? 'ACTIVO' : 'HISTÓRICO'} · ${x.motivo}`; motivos[k] = (motivos[k] || 0) + 1; }
    return { total: plan.length, activos: plan.filter((x) => x.activo).length, historicos: plan.filter((x) => !x.activo).length,
      pasanAHistorico: plan.filter((x) => !x.omitido && x.d.activo !== false && !x.activo).length, vuelvenAActivos: plan.filter((x) => !x.omitido && x.d.activo === false && x.activo).length,
      conFechaDeUso: plan.filter((x) => x.ultimo).length, motivos };
  };
  return { aplicado: aplicar, desde: corte, viajes: nViajes, remesas: nRemesas, cambios: opsV.length + opsT.length,
    vehiculos: resumir(planV), terceros: resumir(planT), plan: { vehiculos: planV, terceros: planT } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const nombre = args.find((a) => !a.startsWith('--'));
  const opcion = (k) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) || '';
  if (!nombre) { console.error('Indique la empresa: node scripts/clasificar-activos.js "<empresa>" [--aplicar]'); process.exit(1); }
  const meses = Number(opcion('meses') || MESES_ACTIVO);
  if (!(meses >= 1 && meses <= 60)) { console.error('--meses debe estar entre 1 y 60'); process.exit(1); }
  await conectar();
  try {
    const empresas = await Empresa.find({ nombre: new RegExp(escaparRegex(nombre), 'i') }).select('nombre').lean();
    if (empresas.length !== 1) throw new Error(empresas.length ? `Hay ${empresas.length} empresas con ese nombre: ${empresas.map((e) => e.nombre).join(', ')}` : 'Empresa no encontrada');
    const aplicar = args.includes('--aplicar');
    const { plan, ...r } = await clasificar(empresas[0]._id, { aplicar, meses, noTocar: opcion('no-tocar').split(',').filter(Boolean) });
    if (opcion('detalle')) {
      const fila = (x, ref) => ({ ref, activo: x.activo, motivo: x.motivo, ultimoUso: x.ultimo });
      fs.writeFileSync(opcion('detalle'), JSON.stringify({ vehiculos: plan.vehiculos.map((x) => fila(x, x.d.placa)), terceros: plan.terceros.map((x) => fila(x, `${nombreCompleto(x.d)} (${x.d.tipoId} ${x.d.numId})`)) }, null, 1));
    }
    if (aplicar) await auditar(null, 'clasificar_activos', { empresa: empresas[0]._id, detalle: { meses, vehiculos: { ...r.vehiculos, motivos: undefined }, terceros: { ...r.terceros, motivos: undefined } } });
    console.log(JSON.stringify({ empresa: empresas[0].nombre, ...r }, null, 1));
    if (!aplicar) console.log('\nSimulación: no se cambió nada. Agregue --aplicar para guardar.');
  } catch (e) { console.error(e.message); process.exitCode = 1; } finally { await desconectar(); }
}
