// Asistente con Gemini: contexto por permisos y empresa, memoria, datos personales tapados, validación de rutas y respaldo local.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.GEMINI_API_KEY = '';   // las pruebas nunca salen a internet
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/translogisticadelsur_test') + '_asia';

const { default: request } = await import('supertest');
const mongoose = (await import('mongoose')).default;
const bcrypt = (await import('bcryptjs')).default;
const { conectar } = await import('../src/db.js');
const { crearApp } = await import('../src/app.js');
const { env } = await import('../src/config/env.js');
const M = await import('../src/models/index.js');
const ia = await import('../src/services/asistenteIa.js');

const app = crearApp(); const CLAVE = `Prueba${crypto.randomInt(100000, 999999)}`; const SECRETO = 'clave-secreta-de-prueba';
const s = {}; const pedidos = []; let contesta; let gemini;
const bien = (x) => ({ status: 200, cuerpo: { steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(x) }] }] } });
const entrar = async (email) => {
  const { token } = (await request(app).post('/api/auth/login').send({ email, password: CLAVE })).body;
  return { get: (u) => request(app).get(`/api${u}`).set('Authorization', `Bearer ${token}`), post: (u, b = {}) => request(app).post(`/api${u}`).set('Authorization', `Bearer ${token}`).send(b) };
};
const preguntar = (u, pregunta) => u.post('/asistente/mensaje', { pregunta });
const contexto = () => JSON.parse(pedidos.at(-1).cuerpo.input[0].content[0].text);

before(async () => {
  await conectar(process.env.MONGODB_URI); await mongoose.connection.dropDatabase();
  await Promise.all([M.Usuario, M.Auditoria].map((m) => m.syncIndexes()));
  const passwordHash = await bcrypt.hash(CLAVE, 4);
  const [a, b] = await M.Empresa.create([{ nombre: 'Empresa Secreta A', nit: '900000001', dv: '1' }, { nombre: 'Empresa B', nit: '900000002', dv: '1' }]);
  await M.Usuario.create([['adminA', 'admin', a._id], ['repA', 'reportero', a._id], ['adminB', 'admin', b._id], ['super', 'superadmin', null]].map(([n, rol, empresa]) => ({ nombre: `${n} Apellido`, email: `${n.toLowerCase()}@ia.test`, rol, empresa, passwordHash })));
  const viaje = (empresa, numero, estado) => ({ empresa, cliente: new mongoose.Types.ObjectId(), numero, fecha: new Date(), destino: 'PASTO', placa: 'AAA111', estado });
  await M.Viaje.insertMany([viaje(a._id, 1, 'registrado'), viaje(a._id, 2, 'registrado'), viaje(a._id, 3, 'manifestado'), viaje(b._id, 1, 'registrado')]);
  for (const n of ['adminA', 'repA', 'adminB', 'super']) s[n] = await entrar(`${n.toLowerCase()}@ia.test`);
  gemini = http.createServer((req, res) => { let t = ''; req.on('data', (c) => { t += c; }); req.on('end', async () => {
    pedidos.push({ cabeceras: req.headers, cuerpo: JSON.parse(t), texto: t }); const r = await contesta();
    res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.cuerpo)); }); });
  await new Promise((r) => gemini.listen(0, '127.0.0.1', r));
});
after(async () => { gemini?.closeAllConnections(); gemini?.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
beforeEach(async () => {
  Object.assign(env.gemini, { clave: SECRETO, url: `http://127.0.0.1:${gemini.address().port}` }); Object.assign(env.asistente, { activo: true, maxDia: 400, timeoutMs: 3000 });
  Object.assign(ia._estado, { dia: '', usadas: 0, pausaHasta: 0 }); pedidos.length = 0; contesta = () => bien({ respuesta: 'Listo' });
  for (const u of ['adminA', 'repA']) await s[u].post('/asistente/limpiar');
});

test('Responde con guías, datos de su empresa y botón válido; queda en el historial sin la clave', async () => {
  contesta = () => bien({ respuesta: '**Claro**, pulsa «Cumplir».', rutaSugerida: '/manifiestos', textoBoton: 'Borrar todo', sugerencias: ['¿Y si ya tiene factura?', '', 'b', 'c', 'd'] });
  const r = await preguntar(s.adminA, '¿Cómo cumplo un manifiesto?');
  assert.equal(r.status, 200); assert.deepEqual(r.body, { ia: true, guardado: true, respuesta: 'Claro, pulsa «Cumplir».', rutaSugerida: '/manifiestos', textoBoton: 'Ir a Manifiestos', sugerencias: ['¿Y si ya tiene factura?', 'b', 'c'] });
  const p = pedidos[0]; const c = contexto();
  assert.equal(p.cabeceras['x-goog-api-key'], SECRETO); assert.equal(p.cuerpo.store, false); assert.equal(p.cuerpo.model, env.asistente.modelo); assert.equal(p.cuerpo.response_format.mime_type, 'application/json');
  assert.ok(c.GUIAS.some((g) => g.titulo === 'Cumplir un manifiesto' && g.pasos.length)); assert.ok(c.GUIAS.length <= 10);
  assert.deepEqual(c.DATOS.viajesAbiertos, { registradosSinManifiesto: 2, conRemesaSinManifiesto: 0, manifestadosSinCumplir: 1 }); assert.equal(c.DATOS.manifiestos.limitePorcentaje, 20);
  assert.ok(!/Empresa Secreta|Apellido|@ia\.test/.test(p.texto), 'no salen nombres de la empresa ni del usuario');
  const [h] = (await s.adminA.get('/asistente/historial')).body; assert.deepEqual([h.boton, h.sugerencias.length], [{ ruta: '/manifiestos', texto: 'Ir a Manifiestos' }, 3]);
  assert.ok(!JSON.stringify(await M.Auditoria.find({}).lean()).includes(SECRETO)); assert.ok(!JSON.stringify(r.body).includes(SECRETO));
});

test('Cada quien recibe solo lo suyo: permisos y empresa', async () => {
  contesta = () => bien({ respuesta: 'x', rutaSugerida: '/manifiestos' });
  const r = await preguntar(s.repA, 'anular un manifiesto'); const c = contexto();
  assert.equal(r.body.rutaSugerida, undefined, 'no lleva a una página que su rol no abre');
  assert.ok(![...c.GUIAS, ...c.OTRAS_GUIAS].some((g) => g.ruta.startsWith('/manifiestos') || g.ruta.startsWith('/configuracion'))); assert.deepEqual(Object.keys(c.DATOS), ['viajesAbiertos']); assert.deepEqual(c.LISTAS, []);
  await preguntar(s.adminB, 'viajes'); assert.equal(contexto().DATOS.viajesAbiertos.registradosSinManifiesto, 1);
  assert.equal((await preguntar(s.super, 'crear empresa')).body.ia, true); assert.deepEqual(contexto().DATOS, {});
  assert.equal((await request(app).post('/api/asistente/mensaje').send({ pregunta: 'x' })).status, 401);
  assert.equal((await preguntar(s.adminA, 'x'.repeat(301))).status, 400);
});

test('Recuerda los últimos 6 mensajes propios y olvida al limpiar', async () => {
  for (let i = 1; i <= 7; i += 1) await s.adminA.post('/asistente/mensaje', { pregunta: `pregunta ${i}`, respuesta: `respuesta ${i}` });
  await s.repA.post('/asistente/mensaje', { pregunta: 'de otro', respuesta: 'ajena' });
  await preguntar(s.adminA, '¿y dónde queda ese botón?');
  assert.deepEqual(contexto().CONVERSACION.map((m) => m.usuario), [2, 3, 4, 5, 6, 7].map((i) => `pregunta ${i}`)); assert.equal(contexto().CONVERSACION[5].asistente, 'respuesta 7');
  await s.adminA.post('/asistente/limpiar'); await preguntar(s.adminA, 'hola'); assert.deepEqual(contexto().CONVERSACION, []);
});

test('Tapa placas, documentos, teléfonos y correos, y los devuelve en la respuesta', async () => {
  contesta = () => bien({ respuesta: 'Busca [PLACA_2] y a [NUMERO_3]. [PLACA_9]' });
  const r = await preguntar(s.adminA, 'el carro abc123 de 1.087.046.502 con correo juan@x.com y celular 300 123 4567, error MAN025, viaje 2797');
  const q = contexto().PREGUNTA; assert.ok(!/abc123|1\.087|juan@|300 123/.test(q), q); assert.ok(q.includes('MAN025') && q.includes('2797'));
  assert.equal(r.body.respuesta, 'Busca abc123 y a 1.087.046.502. ese dato');
});

test('Rutas inventadas o externas no pasan', () => {
  const b = new Map([['/viajes', 'Ir a Viajes']]);
  for (const ruta of ['https://otro.com', '//otro.com', '/inventada', '/viajes/../x', 5]) assert.equal(ia.validar(JSON.stringify({ respuesta: 'a', rutaSugerida: ruta }), b).rutaSugerida, undefined);
  assert.equal(ia.validar('{"respuesta":"a","rutaSugerida":"/viajes"}', b).textoBoton, 'Ir a Viajes');
  for (const mala of ['', 'hola', '{}', '{"respuesta":""}', '[]', 'null']) assert.equal(ia.validar(mala, b), null);
});

test('Sin clave, apagado, sin cupo, con fallas o demoras: responde el motor local y no se guarda nada', async () => {
  const local = async (nota, llamadas) => { const r = await preguntar(s.adminA, 'cumplir'); assert.equal(r.status, 200, nota); assert.deepEqual(r.body, { ia: false }, nota); assert.equal(pedidos.length, llamadas, nota); };
  env.gemini.clave = ''; await local('sin clave', 0); env.gemini.clave = SECRETO;
  env.asistente.activo = false; await local('apagado', 0); env.asistente.activo = true;
  env.asistente.maxDia = 0; await local('tope diario', 0); env.asistente.maxDia = 400;
  const libre = () => { ia._estado.pausaHasta = 0; pedidos.length = 0; };
  for (const [status, minutos] of [[429, 5], [403, 60], [400, 60], [503, 1]]) {
    libre(); contesta = () => ({ status, cuerpo: { error: { message: 'falla' } } }); await local(`HTTP ${status}`, 1);
    assert.ok(Math.abs(ia._estado.pausaHasta - Date.now() - minutos * 60000) < 5000); await local('en pausa no se vuelve a llamar', 1);
  }
  libre(); contesta = () => ({ status: 200, cuerpo: { output_text: 'no es json' } }); await local('respuesta inválida', 1);
  libre(); env.asistente.timeoutMs = 100; contesta = () => new Promise((r) => setTimeout(() => r(bien({ respuesta: 'tarde' })), 400)); await local('demora', 1);
  libre(); env.gemini.url = 'http://127.0.0.1:9'; await local('sin red', 0);
  assert.deepEqual((await s.adminA.get('/asistente/historial')).body, []);
});

test('Encuentra las guías por como pregunta la gente y con el contexto', () => {
  const primera = (q, c) => ia.relevantes('admin', q, c).slice(0, 3).map((g) => g.id);
  for (const [q, id] of [['anular un manifiesto', 'manifiesto-anular'], ['pagarle a un chofer', 'pago-conductor'], ['no aparece un conductor', 'historicos-buscar'], ['cambiar mi clave', 'mi-clave'], ['cierre de mes', 'cierre-mes'], ['imprimir remesas', 'remesas-imprimir']]) assert.ok(primera(q).includes(id), `${q}: ${primera(q)}`);
  assert.ok(primera('¿y dónde queda ese botón?', 'cumplir manifiesto').includes('manifiesto-cumplir'));
});

test('La guía del servidor es igual a la de la página', { skip: !existsSync(new URL('../../frontend/node_modules/typescript', import.meta.url)) }, async () => {
  const { armarGuia, DESTINO } = await import('../scripts/guiaAsistente.mjs');
  assert.equal(readFileSync(DESTINO, 'utf8').replace(/\r\n/g, '\n'), await armarGuia(), 'corra: node scripts/guiaAsistente.mjs');
});
