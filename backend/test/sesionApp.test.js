// Sesión de oficina en la app Sur Track: queda abierta hasta cerrar sesión, se renueva sola y se corta por seguridad.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/translogisticadelsur_test').replace(/\/[^/]+$/, '/translogisticadelsur_sesionapp_test');
process.env.RNDC_LLAVE_MAESTRA = crypto.randomBytes(32).toString('base64');

const { default: request } = await import('supertest');
const mongoose = (await import('mongoose')).default;
const bcrypt = (await import('bcryptjs')).default;
const { conectar } = await import('../src/db.js');
const { crearApp } = await import('../src/app.js');
const M = await import('../src/models/index.js');
const app = crearApp();
const CLAVE = `Prueba${crypto.randomInt(100000, 999999)}`;
const email = 'ana@sesion.test';
const cel = (n = 1) => ({ id: `celular-prueba-${n}`, modelo: `Celular ${n}`, android: '15' });

const entrar = async (dispositivo, password = CLAVE) => (await request(app).post('/api/auth/login').send({ email, password, dispositivo })).body;
const renovar = (renovacion) => request(app).post('/api/auth/renovar').send({ renovacion });
const yo = async (t) => (await request(app).get('/api/auth/yo').set('Authorization', `Bearer ${t}`)).status;
const post = (u, t, b = {}) => request(app).post(u).set('Authorization', `Bearer ${t}`).send(b);

before(async () => {
  await conectar(); await mongoose.connection.dropDatabase(); await M.SesionApp.init();
  const e = await M.Empresa.create({ nombre: 'Empresa Sesión', nit: '900000001' });
  await M.Usuario.create({ nombre: 'Ana', email, rol: 'consulta', empresa: e._id, passwordHash: await bcrypt.hash(CLAVE, 4) });
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

test('La web sigue igual: sin celular no se entrega token de renovación', async () => {
  const r = await entrar(undefined);
  assert.ok(r.token); assert.equal(r.renovacion, undefined);
});

test('Renueva, y si se perdió la respuesta puede repetir con el mismo token', async () => {
  const a = await entrar(cel());
  assert.equal(await yo(a.token), 200);
  await renovar(a.renovacion); await renovar(a.renovacion);   // respuestas que no llegaron
  const b = (await renovar(a.renovacion)).body;
  assert.equal(await yo(b.token), 200);
  const c = await renovar(b.renovacion);
  assert.equal(c.status, 200);
});

test('Un token viejo usado después de los nuevos cierra la sesión (copia)', async () => {
  const a = await entrar(cel());
  const b = (await renovar(a.renovacion)).body; await yo(b.token);
  const r = await renovar(a.renovacion);
  assert.equal(r.status, 401); assert.equal(r.body.codigo, 'sesion_vencida');
  assert.equal(await yo(b.token), 401); assert.equal((await renovar(b.renovacion)).status, 401);
});

test('Salir de la web no cierra la app, ni salir de la app cierra la web', async () => {
  const a = await entrar(cel()); const web = await entrar(undefined); const web2 = await entrar(undefined);
  await post('/api/auth/salir', web.token);
  assert.equal(await yo(web.token), 401); assert.equal(await yo(web2.token), 401, 'la web se cierra en todas partes, como antes');
  assert.equal(await yo(a.token), 200);
  const web3 = await entrar(undefined);
  await post('/api/auth/salir', a.token);
  assert.equal(await yo(a.token), 401); assert.equal((await renovar(a.renovacion)).status, 401);
  assert.equal(await yo(web3.token), 200);
});

test('Desde la web se cierra la sesión de un celular; nadie cierra la de otro', async () => {
  const a = await entrar(cel(1)); const b = await entrar(cel(2)); const web = await entrar(undefined);
  const mc = (await request(app).get('/api/auth/mi-cuenta').set('Authorization', `Bearer ${web.token}`)).body;
  assert.deepEqual(mc.celulares.map((c) => c.modelo).sort(), ['Celular 1', 'Celular 2']);
  const otro = await M.SesionApp.create({ usuario: new mongoose.Types.ObjectId(), dispositivo: cel(9), renovacionHash: 'x' });
  const borrar = (id) => request(app).delete(`/api/auth/celulares/${id}`).set('Authorization', `Bearer ${web.token}`);
  assert.equal((await borrar(otro._id)).status, 404);
  assert.equal((await borrar(mc.celulares.find((c) => c.modelo === 'Celular 1').id)).status, 200);
  assert.equal(await yo(a.token), 401); assert.equal(await yo(b.token), 200);
});

test('Cambiar la clave desde la app deja abierto ese celular y cierra lo demás; desactivar la cuenta cierra todo', async () => {
  const a = await entrar(cel(1)); const b = await entrar(cel(2)); const web = await entrar(undefined); const nueva = `${CLAVE}x`;
  const r = (await post('/api/auth/cambiar-clave', a.token, { actual: CLAVE, nueva })).body;
  assert.equal(await yo(r.token), 200); assert.equal((await renovar(a.renovacion)).status, 200);
  assert.equal(await yo(b.token), 401); assert.equal((await renovar(b.renovacion)).status, 401); assert.equal(await yo(web.token), 401);
  const c = await entrar(cel(3), nueva);
  await M.Usuario.updateOne({ email }, { $set: { activo: false }, $inc: { tokenVersion: 1 } });
  assert.equal(await yo(c.token), 401); assert.equal((await renovar(c.renovacion)).status, 401);
});

test('Los errores de validación salen en español y con el nombre del campo', async () => {
  const b = (await request(app).post('/api/auth/login').send({ email: 'x', password: '' })).body;
  assert.deepEqual(b.detalles, ['Correo: el correo no es válido', 'Contraseña: falta este dato']);
  const { z } = await import('zod'); const { campoVisible } = await import('../src/utils/zodEspanol.js');
  const r = z.object({ sedes: z.array(z.object({ nombre: z.string().min(2) })), pesoKg: z.number().positive() }).safeParse({ sedes: [{ nombre: 'a' }], pesoKg: 0 });
  assert.deepEqual(r.error.issues.map((i) => `${campoVisible(i.path)}: ${i.message}`), ['Sedes 1, Nombre: debe tener mínimo 2 caracteres', 'Peso kg: debe ser mayor que 0']);
});
