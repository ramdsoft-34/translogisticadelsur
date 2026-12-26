// Activos e históricos: listas, búsqueda, reactivación (a mano y por uso), clasificación por uso real y aislamiento.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/translogisticadelsur_test') + '_act';
process.env.RNDC_PERMITIR_PRODUCCION = 'false';
process.env.RNDC_PERMITIR_PRUEBAS = 'false';

const { default: request } = await import('supertest');
const mongoose = (await import('mongoose')).default;
const bcrypt = (await import('bcryptjs')).default;
const { conectar } = await import('../src/db.js');
const { crearApp } = await import('../src/app.js');
const M = await import('../src/models/index.js');
const { registrarUso, corteActivo } = await import('../src/services/usoMaestros.js');
const { clasificar } = await import('../scripts/clasificar-activos.js');

const app = crearApp();
const CLAVE = `Prueba${crypto.randomInt(100000, 999999)}`;
const s = {};
const con = (t) => Object.fromEntries(['get', 'post', 'put', 'patch'].map(m => [m, (u, b) => { const r = request(app)[m](u).set('Authorization', `Bearer ${t}`); return b === undefined ? r : r.send(b); }]));
const entrar = async (email) => con((await request(app).post('/api/auth/login').send({ email, password: CLAVE })).body.token);
const HACE = (dias) => new Date(Date.now() - dias * 86400000);
const VIEJO = HACE(400);
const crudo = async (Modelo, d) => (await Modelo.collection.insertOne({ activo: true, ultimoUso: null, createdAt: VIEJO, updatedAt: VIEJO, ...d })).insertedId;
const T = (empresa, numId, nombres, extra = {}) => crudo(M.Tercero, { empresa, tipoId: 'C', numId, nombres, apellido1: 'PRUEBA', apellido2: '', sede: { codigo: '', nombre: '' }, roles: ['conductor'], placas: [], unidoA: null, ...extra });
const V = (empresa, placa, extra = {}) => crudo(M.Vehiculo, { empresa, placa, clase: 'vehiculo', ...extra });
const ter = (id) => M.Tercero.findOne({ empresa: { $exists: true }, _id: id }).lean();
const veh = (id) => M.Vehiculo.findOne({ empresa: { $exists: true }, _id: id }).lean();

before(async () => {
  await conectar(process.env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await Promise.all([M.Tercero, M.Vehiculo, M.Viaje, M.Auditoria].map(m => m.syncIndexes()));
  const hash = await bcrypt.hash(CLAVE, 4);
  for (const k of ['A', 'B']) {
    const e = await M.Empresa.create({ nombre: `Empresa ${k}`, nit: `90000000${k === 'A' ? 1 : 2}`, dv: '1' });
    s[k] = e._id;
    await M.Usuario.create({ nombre: `Admin ${k}`, email: `admin${k}@act.test`, rol: 'admin', empresa: e._id, passwordHash: hash });
    s[`admin${k}`] = await entrar(`admin${k.toLowerCase()}@act.test`);
  }
  await M.Usuario.create({ nombre: 'Consulta', email: 'consulta@act.test', rol: 'consulta', empresa: s.A, passwordHash: hash });
  s.consulta = await entrar('consulta@act.test');
  s.dueno = await T(s.A, '5001', 'DUEÑO', { activo: false, roles: ['propietario'] });
  s.tenedor = await T(s.A, '5002', 'TENEDOR', { activo: false, roles: ['tenedor'] });
  s.titular = await T(s.A, '5003', 'TITULAR', { activo: false, roles: ['titular'] });
  s.viejo = await T(s.A, '5004', 'ANTIGUO', { activo: false });
  s.act = await T(s.A, '5005', 'ZACARIAS');
  s.unido = await T(s.A, '5006', 'REPETIDO', { activo: false, unidoA: s.act });
  s.vViejo = await V(s.A, 'HIS001', { activo: false, propietario: { tipoId: 'C', numId: '5001' }, tenedor: { tipoId: 'C', numId: '5002' }, titularHabitual: s.titular });
  s.vAct = await V(s.A, 'HIS999');
  // La otra empresa tiene las mismas cédulas y placas en históricos
  s.bT = await T(s.B, '5001', 'DE OTRA EMPRESA', { activo: false });
  s.bV = await V(s.B, 'HIS001', { activo: false });
  s.cliente = (await M.Cliente.create({ empresa: s.A, nombre: 'Cliente', tipoId: 'N', nit: '900111222', dv: '3' }))._id;
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

test('Las listas muestran solo activos; al buscar aparecen también los históricos, después de los activos', async () => {
  const placas = async (q) => { const b = (await s.adminA.get(`/api/maestros/vehiculos${q}`)).body; return (b.items || b).map(v => v.placa); };
  assert.deepEqual(await placas(''), ['HIS999']);
  assert.deepEqual(await placas('?estado=inactivos'), ['HIS001']);
  assert.deepEqual(await placas('?activos=0'), ['HIS001']);
  assert.deepEqual(await placas('?incluirInactivos=true'), ['HIS999', 'HIS001']);
  assert.deepEqual(await placas('?buscar=his'), ['HIS999', 'HIS001'], 'primero el activo');
  assert.deepEqual(await placas('?activos=1&q=HIS&limite=15'), ['HIS999', 'HIS001'], 'así buscan los selectores y la app');
  assert.deepEqual(await placas('?activos=1&q=HIS&pagina=1'), ['HIS999'], 'lista con filtro Activos: estricta');
  const nombres = async (q) => { const b = (await s.adminA.get(`/api/maestros/terceros${q}`)).body; return (b.items || b).map(t => t.nombres); };
  assert.deepEqual(await nombres(''), ['ZACARIAS']);
  assert.deepEqual(await nombres('?buscar=5004'), ['ANTIGUO']);
  assert.deepEqual(await nombres('?activos=1&q=prueba&limite=20'), ['ZACARIAS', 'ANTIGUO', 'DUEÑO', 'TENEDOR', 'TITULAR']);
  assert.deepEqual(await nombres('?rol=conductor&conPlacas=1&activos=1&q=antiguo'), ['ANTIGUO']);
  assert.equal((await s.adminA.get('/api/maestros/terceros?buscar=5004')).body[0].activo, false, 'viene marcado');
  assert.equal((await nombres('?buscar=5006')).length, 0, 'los repetidos ya unidos no aparecen');
  assert.deepEqual((await s.adminA.get('/api/maestros/terceros/conteo')).body, { activos: 1, historicos: 4 });
  assert.deepEqual((await s.adminA.get('/api/maestros/vehiculos/conteo')).body, { activos: 1, historicos: 1 });
});

test('Activar a mano: exige permiso y empresa; el vehículo vuelve con propietario, tenedor y titular', async () => {
  const u = `/api/maestros/vehiculos/${s.vViejo}/estado`;
  assert.equal((await request(app).patch(u).send({ activo: true })).status, 401);
  assert.equal((await s.consulta.patch(u, { activo: true })).status, 403);
  assert.equal((await s.adminB.patch(u, { activo: true })).status, 404);
  assert.equal((await s.adminA.patch(u, { activo: 'si' })).status, 400);
  assert.equal((await s.adminA.patch(`/api/maestros/terceros/${s.unido}/estado`, { activo: true })).status, 409);
  assert.equal((await s.adminA.patch('/api/maestros/terceros/no-es-id/estado', { activo: true })).status, 400);
  assert.equal((await veh(s.vViejo)).activo, false, 'nada cambió hasta aquí');
  const r = await s.adminA.patch(u, { activo: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.vinculados.map(x => x.numId).sort(), ['5001', '5002', '5003']);
  for (const id of [s.dueno, s.tenedor, s.titular]) { const t = await ter(id); assert.equal(t.activo, true); assert.ok(t.ultimoUso); }
  assert.equal((await ter(s.viejo)).activo, false);
  assert.equal((await ter(s.bT)).activo, false, 'la otra empresa no cambia');
  // Y a históricos otra vez
  for (const id of [s.dueno, s.tenedor, s.titular]) assert.equal((await s.adminA.patch(`/api/maestros/terceros/${id}/estado`, { activo: false })).status, 200);
  assert.equal((await s.adminA.patch(u, { activo: false })).status, 200);
  assert.equal(await M.Auditoria.countDocuments({ empresa: s.A, accion: 'pasar_a_historico_tercero' }), 3);
});

test('Registrar un viaje reactiva placa, conductor y vinculados, solo en su empresa', async () => {
  const r = await s.adminA.post('/api/viajes', { fecha: new Date().toISOString().slice(0, 10), cliente: String(s.cliente), destino: 'Pasto', placa: 'HIS001', conductor: String(s.viejo),
    requiereManifiesto: true, tarifa: 1000, flete: 500, pesoKg: 100 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  for (const id of [s.viejo, s.dueno, s.tenedor, s.titular]) { const t = await ter(id); assert.equal(t.activo, true, t.nombres); assert.ok(Date.now() - t.ultimoUso < 60000); }
  assert.equal((await veh(s.vViejo)).activo, true);
  assert.equal((await ter(s.unido)).activo, false);
  assert.equal((await veh(s.bV)).activo, false); assert.equal((await ter(s.bT)).activo, false);
  const a = await M.Auditoria.findOne({ empresa: s.A, accion: 'reactivar_por_uso' }).lean();
  assert.deepEqual(a.detalle.vehiculos, ['HIS001']); assert.equal(a.detalle.terceros.length, 4);
  // Editar también cuenta
  await s.adminA.patch(`/api/maestros/vehiculos/${s.vViejo}/estado`, { activo: false });
  const ed = await s.adminA.put(`/api/viajes/${r.body._id}`, { observaciones: 'cambio' });
  assert.equal(ed.status, 200, JSON.stringify(ed.body));
  assert.equal((await veh(s.vViejo)).activo, true);
});

test('Importar viajes viejos anota la fecha pero no reactiva; la fecha de uso nunca retrocede', async () => {
  const id = await T(s.A, '6001', 'LEJANO', { activo: false }); const v = await V(s.A, 'LEJ001', { activo: false });
  const lejos = HACE(300);
  await registrarUso(s.A, [{ placa: 'LEJ001', conductor: id, fecha: lejos }], { fechaDe: x => x.fecha });
  assert.equal((await ter(id)).activo, false); assert.equal((await veh(v)).ultimoUso.getTime(), lejos.getTime());
  const cerca = HACE(20);
  await registrarUso(s.A, { placa: 'lej-001', conductor: id }, { fecha: cerca });
  await registrarUso(s.A, { placa: 'LEJ001', conductor: id }, { fecha: lejos });
  const t = await ter(id);
  assert.equal(t.activo, true); assert.equal(t.ultimoUso.getTime(), cerca.getTime());
  await registrarUso(s.A, { placa: 'LEJ001' }, { fecha: new Date(Date.now() + 9 * 86400000) });
  assert.ok((await veh(v)).ultimoUso <= new Date(), 'un viaje programado no deja una fecha futura');
});

test('Remesa: reactiva por placa y cédula', async () => {
  const id = await T(s.A, '6002', 'REMESERO', { activo: false }); const v = await V(s.A, 'REM001', { activo: false });
  await registrarUso(s.A, { placa: 'REM001', cedula: '6.002', conductor: 'REMESERO PRUEBA' });   // en la remesa el conductor va escrito
  assert.equal((await ter(id)).activo, true); assert.equal((await veh(v)).activo, true);
});

test('Clasificación: simula sin escribir, respeta lo que debe quedar activo, no borra y se puede repetir', async () => {
  const e = (await M.Empresa.create({ nombre: 'Empresa C', nit: '900000003', dv: '1' }))._id;
  const x = {
    usado: await T(e, '1', 'USADO'), sinUso: await T(e, '2', 'SIN USO'), dueno: await T(e, '3', 'DUENO', { roles: ['propietario'] }), duenoViejo: await T(e, '4', 'DUENO VIEJO', { roles: ['propietario'] }),
    nit: await T(e, '9001', 'EMPRESA', { tipoId: 'N', roles: ['destinatario'], sede: { codigo: '1', nombre: 'X' } }), nuevo: await T(e, '5', 'NUEVO', { createdAt: HACE(3) }),
    empleado: await T(e, '6', 'EMPLEADO', { roles: ['empleado'] }), mio: await T(e, '7', 'PROTEGIDO'), prestamo: await T(e, '8', 'CON PRESTAMO'), antiguo: await T(e, '10', 'VIAJE ANTIGUO'),
  };
  const v = { usado: await V(e, 'USA001', { propietario: { tipoId: 'C', numId: '3' } }), sinUso: await V(e, 'NOU001', { propietario: { tipoId: 'C', numId: '4' } }) };
  await M.Prestamo.create({ empresa: e, numero: 'PR-1', fecha: new Date(), conductor: x.prestamo, capital: 1000, nCuotas: 1 });
  const viaje = (numero, fecha, placa, conductor) => M.Viaje.create({ empresa: e, numero, fecha, cliente: s.cliente, destino: 'X', placa, conductor });
  await viaje(1, HACE(10), 'USA001', x.usado); await viaje(2, HACE(300), 'ZZZ999', x.antiguo);
  const total = async () => [await M.Tercero.countDocuments({ empresa: e }), await M.Vehiculo.countDocuments({ empresa: e })];
  const antes = await total();

  const sim = await clasificar(e, { noTocar: ['7'] });
  assert.equal(sim.aplicado, false);
  assert.equal(await M.Tercero.countDocuments({ empresa: e, activo: false }), 0, 'la simulación no escribe');
  assert.deepEqual([sim.terceros.pasanAHistorico, sim.vehiculos.pasanAHistorico], [3, 1]);

  await clasificar(e, { aplicar: true, noTocar: ['7'] });
  const activos = Object.fromEntries(await Promise.all(Object.entries(x).map(async ([k, id]) => [k, (await ter(id)).activo])));
  assert.deepEqual(activos, { usado: true, sinUso: false, dueno: true, duenoViejo: false, nit: true, nuevo: true, empleado: true, mio: true, prestamo: true, antiguo: false });
  assert.ok((await ter(x.antiguo)).ultimoUso, 'el histórico conserva su última fecha de uso');
  assert.equal((await ter(x.mio)).ultimoUso, null);
  assert.equal((await veh(v.usado)).activo, true); assert.equal((await veh(v.sinUso)).activo, false);
  assert.deepEqual(await total(), antes, 'no se borra nada');
  assert.equal((await clasificar(e, { aplicar: true, noTocar: ['7'] })).cambios, 0, 'repetirla no cambia nada');

  // Lo que alguien cambió a mano se respeta al repetirla
  await M.Tercero.updateMany({ empresa: e, _id: { $in: [x.usado, x.nit] } }, { $set: { activo: false } });
  await M.Vehiculo.updateOne({ empresa: e, _id: v.sinUso }, { $set: { activo: true, ultimoUso: new Date() } });
  await clasificar(e, { aplicar: true, noTocar: ['7'] });
  assert.equal((await ter(x.usado)).activo, false); assert.equal((await ter(x.nit)).activo, false);
  assert.equal((await veh(v.sinUso)).activo, true);
  assert.equal((await ter(s.act)).activo, true, 'las demás empresas no se tocan');
  assert.ok(corteActivo() < new Date());
});
