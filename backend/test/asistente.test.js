// Asistente: historial propio de cada usuario y empresa, «Limpiar» sin borrar, y fuera de las listas de auditoría.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/translogisticadelsur_test') + '_asi';

const { default: request } = await import('supertest');
const mongoose = (await import('mongoose')).default;
const bcrypt = (await import('bcryptjs')).default;
const { conectar } = await import('../src/db.js');
const { crearApp } = await import('../src/app.js');
const M = await import('../src/models/index.js');
const { verificarCadena } = await import('../src/services/auditoria.js');
const { suscribir } = await import('../src/services/eventos.js');

const app = crearApp();
const CLAVE = `Prueba${crypto.randomInt(100000, 999999)}`;
const s = {};
const entrar = async (email) => {
  const { token } = (await request(app).post('/api/auth/login').send({ email, password: CLAVE })).body;
  return { get: (u) => request(app).get(`/api${u}`).set('Authorization', `Bearer ${token}`), post: (u, b = {}) => request(app).post(`/api${u}`).set('Authorization', `Bearer ${token}`).send(b) };
};
const M1 = { pregunta: '¿Cómo registro un viaje?', respuesta: 'Registrar un viaje', entradaId: 'viaje-registrar', ruta: '/viajes' };
const preguntas = async (u) => (await u.get('/asistente/historial')).body.map((x) => x.pregunta);

before(async () => {
  await conectar(process.env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await Promise.all([M.Usuario, M.Auditoria].map((m) => m.syncIndexes()));
  const passwordHash = await bcrypt.hash(CLAVE, 4);
  const [a, b] = await M.Empresa.create([{ nombre: 'Empresa A', nit: '900000001', dv: '1' }, { nombre: 'Empresa B', nit: '900000002', dv: '1' }]);
  s.A = a._id;
  await M.Usuario.create([['adminA', 'admin', a._id], ['otroA', 'consulta', a._id], ['adminB', 'admin', b._id], ['super', 'superadmin', null]]
    .map(([n, rol, empresa]) => ({ nombre: n, email: `${n.toLowerCase()}@asi.test`, rol, empresa, passwordHash })));
  for (const n of ['adminA', 'otroA', 'adminB', 'super']) s[n] = await entrar(`${n.toLowerCase()}@asi.test`);
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

test('Guarda y devuelve la conversación en orden, solo a su dueño', async () => {
  assert.equal((await request(app).get('/api/asistente/historial')).status, 401);
  assert.equal((await request(app).post('/api/asistente/mensaje').send(M1)).status, 401);
  const avisos = []; const fin = suscribir(s.A, (c) => avisos.push(c));
  const r = await s.adminA.post('/asistente/mensaje', { ...M1, empresa: 'otra', usuario: 'otro' });
  assert.equal(r.status, 201); assert.ok(r.body.id);
  await s.adminA.post('/asistente/mensaje', { ...M1, pregunta: 'segunda' });
  fin(); assert.equal(avisos.length, 0, 'un mensaje no recarga las pantallas de los demás');
  assert.deepEqual(await preguntas(s.adminA), [M1.pregunta, 'segunda']);
  const [x] = (await s.adminA.get('/asistente/historial')).body;
  assert.deepEqual([x.respuesta, x.entradaId, x.ruta], [M1.respuesta, M1.entradaId, M1.ruta]);
  for (const u of [s.otroA, s.adminB, s.super]) assert.deepEqual(await preguntas(u), []);
  const d = (await M.Auditoria.findOne({ accion: 'ASISTENTE_MENSAJE' }).lean());
  assert.equal(String(d.empresa), String(s.A)); assert.deepEqual(d.detalle, M1);
  assert.equal((await s.super.post('/asistente/mensaje', M1)).status, 201, 'el SuperAdmin también tiene ayuda');
  assert.equal((await preguntas(s.super)).length, 1);
});

test('Rechaza datos inválidos y direcciones externas', async () => {
  for (const mal of [{ pregunta: '' }, { pregunta: 'x'.repeat(301) }, { respuesta: 'x'.repeat(2001) }, { ruta: 'https://otro.com' }, { ruta: '//otro.com' }, { entradaId: '$ne' }, { pregunta: { $ne: 1 } }]) {
    assert.equal((await s.otroA.post('/asistente/mensaje', { ...M1, ...mal })).status, 400, JSON.stringify(mal).slice(0, 60));
  }
  assert.deepEqual(await preguntas(s.otroA), []);
});

test('Limpiar deja una marca: el historial empieza de nuevo y la auditoría conserva todo', async () => {
  await s.otroA.post('/asistente/mensaje', { ...M1, pregunta: 'de otro' });
  const antes = await M.Auditoria.countDocuments({ accion: 'ASISTENTE_MENSAJE' });
  assert.equal((await s.adminA.post('/asistente/limpiar')).status, 200);
  assert.deepEqual(await preguntas(s.adminA), []);
  assert.deepEqual(await preguntas(s.otroA), ['de otro'], 'la de los demás sigue igual');
  assert.equal(await M.Auditoria.countDocuments({ accion: 'ASISTENTE_MENSAJE' }), antes);
  await s.adminA.post('/asistente/mensaje', { ...M1, pregunta: 'nueva' });
  assert.deepEqual(await preguntas(s.adminA), ['nueva'], 'aunque caiga en el mismo segundo');
  assert.equal((await verificarCadena(s.A)).integra, true);
});

test('No aparece en la auditoría en pantalla ni en Mi cuenta; sí en la exportación', async () => {
  for (const [u, ruta] of [[s.adminA, '/reportes/auditoria'], [s.super, '/admin/auditoria']]) for (const q of ['', '?pagina=1', '?accion=ASISTENTE_MENSAJE', '?accion=ASISTENTE_LIMPIAR']) {
    const { body } = await u.get(ruta + q); const lista = body.items || body;
    assert.ok(Array.isArray(lista)); assert.ok(!lista.some((a) => a.accion.startsWith('ASISTENTE_')), ruta + q);
    if (!q) assert.ok(lista.length, 'lo demás sigue saliendo');
  }
  const uno = (await s.adminA.get('/reportes/auditoria?accion=login')).body;
  assert.ok(uno.every((a) => a.accion === 'login'));
  assert.ok(!(await s.adminA.get('/auth/mi-cuenta')).body.actividad.some((a) => a.accion.startsWith('ASISTENTE_')));
  const xlsx = await s.adminA.get('/reportes/auditoria.xlsx').buffer().parse((res, cb) => { const p = []; res.on('data', (c) => p.push(c)); res.on('end', () => cb(null, Buffer.concat(p))); });
  const { default: ExcelJS } = await import('exceljs'); const w = new ExcelJS.Workbook(); await w.xlsx.load(xlsx.body);
  let hay = 0; w.eachSheet((h) => h.eachRow((f) => { if (JSON.stringify(f.values).includes('ASISTENTE_MENSAJE')) hay += 1; }));
  assert.ok(hay >= 3);
});
