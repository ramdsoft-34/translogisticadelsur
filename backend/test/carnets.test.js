// Carnets de conductores: diseño por empresa, generación, pedido de datos a la app (simulada), envíos del conductor,
// aislamiento entre empresas, permisos, archivos falsos y validación pública del QR. Base de datos propia de prueba.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/translogisticadelsur_test').replace(/\/[^/]+$/, '/translogisticadelsur_carnets_test');
process.env.RNDC_PERMITIR_PRODUCCION = 'false';
process.env.RNDC_PERMITIR_PRUEBAS = 'false';
process.env.RNDC_LLAVE_MAESTRA = crypto.randomBytes(32).toString('base64');
process.env.ARCHIVO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'carnets-'));

// App Sur Track simulada
const ap = { cuentas: [['1001', 'activo'], ['1002', 'invitado']], estados: new Map(), archivos: new Map(), envios: [], foto: null, caida: false, clave: crypto.randomBytes(24).toString('hex') };
ap.servidor = http.createServer((req, res) => {
  const partes = [];
  req.on('data', (c) => partes.push(c));
  req.on('end', () => {
    const json = (st, b) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (ap.caida) return json(503, { error: 'caída' });
    if (req.headers['x-integracion-clave'] !== ap.clave) return json(401, { error: 'clave' });
    const u = new URL(req.url, 'http://x'); const p = u.pathname.replace('/api/integracion/carnets', '').split('/').filter(Boolean); const cuerpo = Buffer.concat(partes);
    if (p[0] === 'cuentas') return json(200, ap.cuentas.map(([cedula, estado]) => ({ cedula, estado })));
    if (p[0] === 'envios' && p[2] === 'foto') { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(ap.foto); }
    if (p[0] === 'envios') return json(200, ap.envios.filter((e) => new Date(e.enviadoEn) > new Date(u.searchParams.get('desde'))));
    if (p[1] === 'archivos') { ap.archivos.set(`${p[0]}/${p[2]}/${u.searchParams.get('version')}`, cuerpo); res.writeHead(204); return res.end(); }
    const b = JSON.parse(cuerpo.toString()); ap.estados.set(p[0], b); (ap.avisos ||= []).push([p[0], b.aviso]); json(200, { version: b.version });
  });
});
await new Promise((r) => ap.servidor.listen(0, '127.0.0.1', r));
process.env.SURTRACK_APP_INTEGRACION_URL = `http://127.0.0.1:${ap.servidor.address().port}/api/integracion`;
process.env.SURTRACK_APP_INTEGRACION_CLAVE = ap.clave;

const { default: request } = await import('supertest');
const mongoose = (await import('mongoose')).default;
const bcrypt = (await import('bcryptjs')).default;
const { default: sharp } = await import('sharp');
const { PDFDocument } = await import('pdf-lib');
const { conectar } = await import('../src/db.js');
const { crearApp } = await import('../src/app.js');
const M = await import('../src/models/index.js');
const S = await import('../src/models/sst.js');
const K = await import('../src/models/carnets.js');
const C = await import('../src/services/carnets/carnets.js');
const motor = await import('../src/services/carnets/motor.js');

const app = crearApp();
const CLAVE = `Prueba${crypto.randomInt(100000, 999999)}`;
const s = {};
const login = async (email) => { const r = await request(app).post('/api/auth/login').send({ email, password: CLAVE }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.token; };
const con = (t) => ({
  get: (u) => request(app).get(u).set('Authorization', `Bearer ${t}`),
  post: (u, b) => request(app).post(u).set('Authorization', `Bearer ${t}`).send(b),
  put: (u, b) => request(app).put(u).set('Authorization', `Bearer ${t}`).send(b),
  foto: (u, b, tipo = 'image/jpeg') => request(app).put(u).set('Authorization', `Bearer ${t}`).set('Content-Type', tipo).send(b),
});
const foto = (w = 900, h = 1200, color = '#8899aa') => sharp({ create: { width: w, height: h, channels: 3, background: color } }).jpeg().toBuffer();
const conductor = (empresa, numId, extra = {}) => M.Tercero.create({ empresa, tipoId: 'C', numId, nombres: 'CARLOS ANDRES', apellido1: 'BENAVIDES', apellido2: 'ORTEGA', roles: ['conductor'], ...extra });
const DATOS = { rh: 'O+', eps: 'Emssanar', arl: 'Positiva', emergencia: { nombre: 'María Ortega', parentesco: 'Madre', telefono: '318 765 4321' }, licenciaCategoria: 'C2', licenciaVence: '2030-05-10' };
const estado = async (id, quien = s.a) => (await quien.get(`/api/carnets/${id}`)).body;

before(async () => {
  await conectar(process.env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await Promise.all([...Object.values(M), ...Object.values(S), ...Object.values(K)].filter((x) => x?.syncIndexes).map((m) => m.syncIndexes()));
  await M.Usuario.create({ nombre: 'Super', email: 'super@c.test', rol: 'superadmin', passwordHash: await bcrypt.hash(CLAVE, 10) });
  const sa = con(await login('super@c.test'));
  for (const [k, nit] of [['A', '901111222'], ['B', '901333444']]) {
    const r = await sa.post('/api/admin/empresas', { nombre: `Transportes ${k}`, nit, dv: '1', ciudad: 'Cali', telefono: '3104567890', administrador: { nombre: `Admin ${k}`, email: `admin${k.toLowerCase()}@c.test`, password: CLAVE } });
    assert.equal(r.status, 201, JSON.stringify(r.body)); s[`empresa${k}`] = r.body.empresa._id;
  }
  await M.Empresa.updateOne({ _id: s.empresaA }, { $set: { 'rastreo.surTrack': true } });
  s.a = con(await login('admina@c.test')); s.b = con(await login('adminb@c.test')); s.super = sa;
  for (const rol of ['consulta', 'manifiestos']) { await s.a.post('/api/usuarios', { nombre: `Usuario ${rol}`, email: `${rol}@c.test`, rol, password: CLAVE }); s[rol] = con(await login(`${rol}@c.test`)); }
  s.t1 = String((await conductor(s.empresaA, '1001'))._id);
  s.t2 = String((await conductor(s.empresaA, '1002', { nombres: 'LUIS' }))._id);
  s.t3 = String((await conductor(s.empresaA, '1003', { nombres: 'ANA' }))._id);
  s.tb = String((await conductor(s.empresaB, '1001'))._id);
  ap.foto = await foto(700, 900, '#446688');
});
after(async () => { await mongoose.disconnect(); ap.servidor.close(); });

test('las cuatro plantillas dibujan frente y reverso, sin nombrar a la plataforma, y con textos larguísimos', async () => {
  const { dibujarCara } = await import('../src/services/carnets/plantillas.js');
  for (const p of ['nocturno', 'oficial', 'cartel', 'clasico']) {
    const d = motor.disenoBase(p); motor.disenoSchema.parse(d);
    assert.doesNotMatch(JSON.stringify(d), /translog/i);
    const largo = { ...motor.EJEMPLO, nombres: 'Maximiliano Alexander De Jesús', apellidos: 'Benavides-Montenegro Castellanos', eps: 'X'.repeat(60), emergencia: { nombre: 'Nombre muy largo '.repeat(5), telefono: '3001112233' } };
    const r = await motor.dibujarCarnet(motor.prepararDatos(d, largo, { nombre: 'Empresa con un nombre bastante largo S.A.S.', nit: '1', telefono: '' }, null, motor.fotoEjemplo()), 1);
    const m = await sharp(r.frente).metadata();
    assert.deepEqual([m.width, m.height], p === 'oficial' ? [856, 540] : [540, 856]);
    // Nada que escriba una persona puede meterse como código dentro del dibujo
    const malo = dibujarCara(motor.prepararDatos(d, { ...motor.EJEMPLO, nombres: '"><script>x</script>', cargo: '<image href="file:///etc/passwd"/>' }, { nombre: '<svg onload=1>' }, null, motor.fotoEjemplo()), 'frente');
    assert.doesNotMatch(malo, /script|passwd|onload/);
  }
});

test('diseño: cada empresa el suyo, validado, y con vista previa sin guardar', async () => {
  const d = (await s.a.get('/api/carnets/diseno')).body;
  assert.equal(d.guardado, false); assert.equal(d.catalogo.plantillas.length, 4);
  const nuevo = { ...d.catalogo.plantillas.find((p) => p.id === 'nocturno').base, vigenciaMeses: 24, frente: ['cedula', 'licencia', 'rh'] };
  nuevo.colores = { ...nuevo.colores, acento: '#FF8800' };
  const pv = await s.a.post('/api/carnets/diseno/previa', { diseno: nuevo });
  assert.equal(pv.status, 200, JSON.stringify(pv.body)); assert.ok(pv.body.frente.length > 5000);
  assert.equal((await s.a.get('/api/carnets/diseno')).body.guardado, false);
  assert.equal((await s.a.put('/api/carnets/diseno', { diseno: nuevo })).status, 200);
  assert.equal((await s.a.get('/api/carnets/diseno')).body.diseno.colores.acento, '#ff8800');
  assert.equal((await s.b.get('/api/carnets/diseno')).body.diseno.plantilla, 'clasico');
  assert.equal(Object.keys((await s.a.get('/api/carnets/diseno/muestras')).body).length, 4);
  for (const malo of [{ plantilla: '../x' }, { letra: 'Comic Sans' }, { colores: { ...nuevo.colores, principal: 'red;}' } }, { frente: ['cedula', 'rh', 'licencia', 'numero', 'eps', 'arl', 'cargo', 'placa', 'telefono', 'vigencia'] }, { frente: ['cedula', 'cedula'] }, { frente: ['otro'] },
    { reverso: ['eps', 'arl', 'rh', 'cargo', 'placa', 'telefono', 'numero', 'emergencia', 'correo', 'direccion', 'afp'] }, { vigenciaMeses: 0 }, { textos: { ...nuevo.textos, mensaje: 'x'.repeat(500) } }]) {
    assert.equal((await s.a.put('/api/carnets/diseno', { diseno: { ...nuevo, ...malo } })).status, 400, JSON.stringify(malo));
  }
  assert.equal((await s.a.post('/api/carnets/diseno/previa', { diseno: nuevo, logo: 'data:image/png;base64,AAAA' })).status, 400);
  assert.equal((await s.a.post('/api/carnets/diseno/previa', { diseno: nuevo, logo: 'https://sitio.com/logo.png' })).status, 400);
});

test('permisos: consulta y superadmin no entran; manifiestos opera pero no cambia el diseño', async () => {
  assert.equal((await request(app).get('/api/carnets')).status, 401);
  assert.equal((await s.consulta.get('/api/carnets')).status, 403);
  assert.equal((await s.super.get('/api/carnets')).status, 403);
  assert.equal((await s.manifiestos.get('/api/carnets?grupo=todos')).status, 200);
  assert.equal((await s.manifiestos.get('/api/carnets/diseno')).status, 403);
  assert.equal((await s.manifiestos.put('/api/carnets/diseno', {})).status, 403);
});

test('generar sin datos: pide al conductor por la app una sola vez; el que no tiene app queda señalado', async () => {
  ap.avisos = [];
  const r = await s.a.post('/api/carnets/generar', { conductores: [s.t1] });
  assert.equal(r.status, 409); assert.match(r.body.error, /Falta: .*foto.*Se lo pedimos/);
  assert.deepEqual(ap.avisos, [[s.t1, 'solicitud']]);
  assert.ok(ap.estados.get(s.t1).faltan.includes('rh')); assert.equal(ap.estados.get(s.t1).faltaFoto, true);
  assert.match((await s.a.post('/api/carnets/generar', { conductores: [s.t1] })).body.error, /Ya se lo habíamos pedido/);
  assert.equal(ap.avisos.length, 1);
  assert.match((await s.a.post('/api/carnets/generar', { conductores: [s.t3] })).body.error, /no tiene la app/);
  const l = (await s.a.get('/api/carnets?grupo=todos')).body;
  assert.deepEqual([l.total, l.resumen.incompleto, l.resumen.sin_app, l.resumen.solicitado], [3, 3, 2, 1]);
  assert.deepEqual(l.items.map((x) => [x.cedula, x.app]).sort(), [['1001', 'activo'], ['1002', 'invitado'], ['1003', 'sin_cuenta']]);
});

test('el conductor envía sus datos y su foto: llegan solos, completan lo vacío y lo distinto lo decide la oficina', async () => {
  await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.t1 }, { $set: { celular: '3001112233', 'licencia.categoria': 'C1' } });
  ap.envios.push({ id: 'a'.repeat(24), terceroId: s.t1, enviadoEn: new Date().toISOString(), conFoto: true, datos: { ...DATOS, telefono: '3209998877', rh: 'O+' } });
  assert.equal((await s.a.post('/api/carnets/sincronizar')).body.nuevos, 1);
  assert.equal((await s.a.post('/api/carnets/sincronizar')).body.nuevos, 0);
  const d = await estado(s.t1);
  assert.equal(d.estado, 'por_generar'); assert.equal(d.foto.origen, 'app'); assert.equal(d.datos.rh, 'O+'); assert.equal(d.datos.emergencia.telefono, '3187654321');
  assert.equal(d.datos.telefono, '3001112233'); assert.equal(d.datos.licenciaCategoria, 'C1'); assert.equal(d.datos.licenciaVence, '2030-05-10');
  assert.equal(d.propuestas.telefono, '3209998877'); assert.equal(d.propuestas.licenciaCategoria, 'C2');
  const r = await s.a.post(`/api/carnets/${s.t1}/propuesta`, { aceptar: true });
  assert.equal(r.body.datos.licenciaCategoria, 'C2'); assert.equal(r.body.propuestas, null);
  assert.equal((await M.Tercero.findOne({ empresa: s.empresaA, _id: s.t1 })).celular, '3209998877');
});

test('generar: número consecutivo, imágenes, PDF de tamaño real y entrega a la app', async () => {
  ap.avisos = [];
  const r = await s.a.post('/api/carnets/generar', { conductores: [s.t1] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.detalle.numero, '0001'); assert.equal(r.body.detalle.estado, 'en_app');
  assert.equal(new Date(r.body.detalle.vence).getUTCFullYear() - new Date(r.body.detalle.expedido).getUTCFullYear(), 2);
  for (const c of ['frente', 'reverso', 'pdf']) assert.ok(ap.archivos.get(`${s.t1}/${c}/1`).length > 5000);
  assert.deepEqual(ap.avisos, [[s.t1, 'listo']]);
  const pdf = await s.a.get(`/api/carnets/${s.t1}/archivo/pdf?descargar=1`).buffer(true).parse((x, cb) => { const b = []; x.on('data', (y) => b.push(y)); x.on('end', () => cb(null, Buffer.concat(b))); });
  const doc = await PDFDocument.load(pdf.body); assert.equal(doc.getPageCount(), 2);
  assert.ok(Math.abs(doc.getPage(0).getWidth() - 153.07) < .1); assert.match(pdf.headers['content-disposition'], /attachment; filename="Carnet-0001-Carlos-Andres-Benavides\.pdf"/);
  const img = await s.a.get(`/api/carnets/${s.t1}/archivo/frente`); assert.equal((await sharp(img.body).metadata()).width, 1080);
  // Regenerar conserva el número: nunca hay dos carnets de la misma persona
  const otra = await s.a.post('/api/carnets/generar', { conductores: [s.t1] }); assert.equal(otra.body.detalle.numero, '0001');
  assert.equal(await K.CarnetConductor.countDocuments({ empresa: s.empresaA, tercero: s.t1 }), 1);
});

test('foto y datos desde la web; un campo vacío no borra; SG-SST se actualiza si la persona ya está allá', async () => {
  const col = await S.SstColaborador.create({ empresa: s.empresaA, tercero: s.t2, tipo: 'conductor', cargo: 'Conductor de tractomula' });
  assert.equal((await s.a.put(`/api/carnets/${s.t2}`, { ...DATOS, telefono: '3150001122' })).status, 200);
  const c = await S.SstColaborador.findOne({ empresa: s.empresaA, _id: col._id }).lean();
  assert.equal(c.seguridadSocial.eps, 'Emssanar'); assert.equal(c.contactoEmergencia.nombre, 'María Ortega');
  const d = (await s.a.put(`/api/carnets/${s.t2}`, { eps: '', rh: '', telefono: '' })).body; assert.equal(d.datos.eps, 'Emssanar'); assert.equal(d.datos.rh, 'O+');
  assert.equal(d.datos.cargo, 'Conductor de tractomula'); assert.equal(d.estado, 'sin_foto');
  for (const malo of [{ rh: 'X' }, { licenciaVence: '2026-02-31' }, { telefono: '12' }, { emergencia: { nombre: { $gt: '' }, telefono: '' } }]) assert.equal((await s.a.put(`/api/carnets/${s.t2}`, malo)).status, 400, JSON.stringify(malo));
  assert.equal((await s.a.foto(`/api/carnets/${s.t2}/foto`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).status, 400);
  assert.equal((await s.a.foto(`/api/carnets/${s.t2}/foto`, await foto(100, 100))).status, 400);
  assert.equal((await s.a.foto(`/api/carnets/${s.t2}/foto`, await foto(3000, 4000))).body.estado, 'por_generar');
  const conGps = await sharp(await foto()).withExif({ IFD0: { Artist: 'secreto' } }).jpeg().toBuffer();
  await s.a.foto(`/api/carnets/${s.t2}/foto`, conGps);
  assert.equal((await sharp((await s.a.get(`/api/carnets/${s.t2}/foto`)).body).metadata()).exif, undefined, 'la foto guardada no lleva datos ocultos');
});

test('varios a la vez: genera los completos, informa el resto, y no repite números', async () => {
  for (const n of [2001, 2002, 2003]) { const t = await conductor(s.empresaA, String(n)); await s.a.put(`/api/carnets/${t._id}`, DATOS); await s.a.foto(`/api/carnets/${t._id}/foto`, await foto()); }
  const ids = (await s.a.get('/api/carnets?grupo=todos&soloIds=1')).body.ids; assert.equal(ids.length, 6);
  const r = await s.a.post('/api/carnets/generar', { conductores: ids }); assert.equal(r.status, 202);
  assert.equal((await s.a.post('/api/carnets/generar', { conductores: ids })).status, 409);
  await C.esperarCola(s.empresaA); await new Promise((x) => setTimeout(x, 50));
  const l = (await s.a.get('/api/carnets?grupo=todos')).body;
  assert.deepEqual([l.trabajo.hechos, l.trabajo.generados, l.trabajo.sinApp, l.trabajo.errores.length, !!l.trabajo.fin], [6, 5, 1, 0, true]);
  const nums = l.items.map((x) => x.numero).filter(Boolean); assert.equal(new Set(nums).size, 5);
  assert.deepEqual([l.resumen.en_app, l.resumen.generado, l.resumen.con, l.resumen.sin], [1, 4, 5, 1]);
  const h = await s.a.post('/api/carnets/descargar', { conductores: ids, modo: 'hoja' }).buffer(true).parse((x, cb) => { const b = []; x.on('data', (y) => b.push(y)); x.on('end', () => cb(null, Buffer.concat(b))); });
  assert.equal((await PDFDocument.load(h.body)).getPageCount(), 2);
});

test('cambiar la plantilla actualiza los carnets ya hechos y la app recibe la misma, con igual número y fechas', async () => {
  const antes = await estado(s.t1); const d = (await s.a.get('/api/carnets/diseno')).body;
  const oficial = { ...d.catalogo.plantillas.find((p) => p.id === 'oficial').base, frente: ['cedula', 'rh', 'licencia', 'licenciaVence', 'expedicion', 'vigencia'] };
  assert.equal((await s.a.put('/api/carnets/diseno', { diseno: oficial })).body.porActualizar, 5);
  await C.esperarCola(s.empresaA);
  const x = await estado(s.t1); assert.deepEqual([x.numero, x.vence, x.estado], [antes.numero, antes.vence, 'en_app']); assert.equal(x.version, antes.version + 1);
  const m = await sharp(ap.archivos.get(`${s.t1}/frente/${x.version}`)).metadata(); assert.ok(m.width > m.height, 'la app tiene la plantilla horizontal');
  assert.equal(ap.estados.get(s.t1).vertical, false);
  // El dato cambió después de imprimir: se avisa, no se cambia solo
  assert.equal((await s.a.put(`/api/carnets/${s.t1}`, { rh: 'A-' })).body.desactualizado, true);
  assert.equal((await s.a.post('/api/carnets/generar', { conductores: [s.t1] })).body.detalle.desactualizado, false);
});

test('vigencia: de toda la empresa, de varios o de uno; el carnet hecho cambia de fecha con el mismo número y llega a la app', async () => {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
  const mas = (n) => { const [a, ...r] = hoy.split('-'); return [Number(a) + n, ...r].join('-').replace('-02-29', '-02-28'); };
  const antes = await estado(s.t1);
  // Uno, hasta una fecha fija: vale ese día completo en Colombia
  const uno = await s.a.post('/api/carnets/vigencia', { conductores: [s.t1], vigencia: { tipo: 'fecha', hasta: mas(3) } });
  assert.equal(uno.status, 200, JSON.stringify(uno.body)); const d = uno.body.detalle;
  assert.deepEqual([d.vence, d.numero, d.expedido, d.version], [mas(3), antes.numero, antes.expedido, antes.version + 1]);
  assert.equal(ap.estados.get(s.t1).vence, new Date(`${mas(3)}T23:59:59-05:00`).toISOString());
  assert.deepEqual(d.vigenciaPropia, { tipo: 'fecha', meses: null, hasta: mas(3) });
  // Ponerle lo mismo no vuelve a dibujar; regenerar conserva la propia
  assert.equal((await s.a.post('/api/carnets/vigencia', { conductores: [s.t1], vigencia: { tipo: 'fecha', hasta: mas(3) } })).body.detalle.version, d.version);
  assert.equal((await s.a.post('/api/carnets/generar', { conductores: [s.t1] })).body.detalle.vence, mas(3));
  // Toda la empresa, respetando la propia
  const otros = await K.CarnetConductor.find({ empresa: s.empresaA, version: { $gt: 0 }, tercero: { $ne: s.t1 } }).lean(); assert.ok(otros.length >= 2);
  const g = await s.a.post('/api/carnets/vigencia/general', { vigencia: { tipo: 'meses', meses: 36 } });
  assert.equal(g.status, 202, JSON.stringify(g.body)); assert.equal(g.body.trabajo.total, otros.length); await C.esperarCola(s.empresaA);
  assert.equal((await estado(s.t1)).vence, mas(3));
  for (const o of otros) { const x = await estado(String(o.tercero)); assert.deepEqual([x.vence.slice(0, 4), x.numero, x.vigenciaPropia], [String(Number(x.expedido.slice(0, 4)) + 3), o.numero, null]); }
  const l = (await s.a.get('/api/carnets?grupo=todos&estado=vigencia_propia')).body;
  assert.deepEqual([l.total, l.items[0].id, l.vigencia], [1, s.t1, { tipo: 'meses', meses: 36, hasta: null, propias: 1 }]);
  // Varios elegidos, con y sin carnet; luego vuelven a la de la empresa
  const sinCarnet = String((await conductor(s.empresaA, '1999'))._id); const varios = [String(otros[0].tercero), sinCarnet];
  assert.equal((await s.a.post('/api/carnets/vigencia', { conductores: varios, vigencia: { tipo: 'meses', meses: 6 } })).status, 202); await C.esperarCola(s.empresaA);
  assert.equal((await estado(varios[0])).vigenciaPropia.meses, 6); assert.deepEqual([(await estado(sinCarnet)).vigenciaPropia.meses, (await estado(sinCarnet)).version], [6, 0]);
  assert.equal((await s.a.post('/api/carnets/vigencia', { conductores: [varios[0]], vigencia: { tipo: 'general' } })).body.detalle.vigenciaPropia, null);
  // Todos, también los que tenían una propia
  await s.a.post('/api/carnets/vigencia/general', { vigencia: { tipo: 'fecha', hasta: mas(2) }, respetar: false }); await C.esperarCola(s.empresaA);
  assert.equal((await s.a.get('/api/carnets?grupo=todos')).body.vigencia.propias, 0); assert.equal((await estado(s.t1)).vence, mas(2));
  // Nunca deja un carnet vencido sin avisar, ni genera uno ya vencido
  await K.CarnetConductor.updateOne({ empresa: s.empresaA, tercero: s.t1 }, { $set: { expedido: new Date(Date.now() - 100 * 86400000) } });
  assert.equal((await s.a.post('/api/carnets/vigencia', { conductores: [s.t1], vigencia: { tipo: 'meses', meses: 1 } })).status, 409); assert.equal((await estado(s.t1)).vence, mas(2));
  await K.CarnetConductor.updateOne({ empresa: s.empresaA, tercero: s.t1 }, { $set: { vigencia: { tipo: 'fecha', meses: null, hasta: new Date('2020-01-01') } } });
  assert.equal((await s.a.post('/api/carnets/generar', { conductores: [s.t1] })).status, 409);
  assert.equal((await s.a.post('/api/carnets/vigencia', { conductores: [s.t1], vigencia: { tipo: 'general' } })).status, 200);
  // Validación, permisos y otra empresa
  for (const v of [{ tipo: 'meses', meses: 0 }, { tipo: 'meses', meses: 1.5 }, { tipo: 'meses' }, { tipo: 'fecha', hasta: '2020-01-01' }, { tipo: 'fecha', hasta: '2030-02-31' }, { tipo: 'x' }]) assert.equal((await s.a.post('/api/carnets/vigencia', { conductores: [s.t1], vigencia: v })).status, 400, JSON.stringify(v));
  assert.equal((await s.a.post('/api/carnets/vigencia/general', { vigencia: { tipo: 'general' } })).status, 400);
  assert.equal((await s.manifiestos.post('/api/carnets/vigencia/general', { vigencia: { tipo: 'meses', meses: 12 } })).status, 403);
  assert.equal((await s.consulta.post('/api/carnets/vigencia', { conductores: [s.t1], vigencia: { tipo: 'meses', meses: 12 } })).status, 403);
  assert.equal((await s.b.post('/api/carnets/vigencia', { conductores: [s.t1], vigencia: { tipo: 'meses', meses: 12 } })).status, 404);
  assert.equal((await s.b.get('/api/carnets?grupo=todos')).body.vigencia.meses, 12);
});

test('empresa donde trabaja: se asigna a uno o a varios, se propone por sus viajes y sale en el carnet', async () => {
  const [alpina, corbeta] = await M.Cliente.create([{ empresa: s.empresaA, nombre: 'Alpina', nit: '9017879341' }, { empresa: s.empresaA, nombre: 'Corbeta', nit: '890900943', dv: '1' }]);
  const ajena = await M.Cliente.create({ empresa: s.empresaB, nombre: 'Ajena', nit: '900000001' });
  assert.deepEqual((await s.manifiestos.get('/api/carnets/clientes')).body.map((k) => [k.nombre, k.nit]), [['Alpina', '9017879341'], ['Corbeta', '890900943-1']]);
  // El diseño la pide: mientras falte, se dice; el carnet ya hecho sigue igual
  const d = (await s.a.get('/api/carnets/diseno')).body.diseno;
  assert.equal((await s.a.put('/api/carnets/diseno', { diseno: { ...d, frente: ['empresaCliente', 'nitCliente', ...d.frente], reverso: [...d.reverso, 'direccion', 'correo', 'cedula'] } })).status, 200); await C.esperarCola(s.empresaA);
  let x = await estado(s.t1); assert.ok(x.faltan.includes('empresa donde trabaja')); assert.equal(x.estado, 'en_app'); assert.equal(x.desactualizado, false);
  const falta = await s.a.post('/api/carnets/generar', { conductores: [s.t1] }); assert.equal(falta.status, 409); assert.match(falta.body.error, /empresa donde trabaja.*Complételo aquí/);
  assert.equal((await s.a.put(`/api/carnets/${s.t1}`, { cliente: String(ajena._id) })).status, 400);
  assert.equal((await s.a.put(`/api/carnets/${s.t1}`, { cliente: { $ne: null } })).status, 400);
  x = (await s.a.put(`/api/carnets/${s.t1}`, { cliente: String(alpina._id) })).body; assert.deepEqual([x.cliente, x.clienteId, x.desactualizado], ['Alpina', String(alpina._id), true]);
  x = (await s.a.post('/api/carnets/generar', { conductores: [s.t1] })).body.detalle; assert.equal(x.desactualizado, false);
  assert.deepEqual((await K.CarnetConductor.findOne({ empresa: s.empresaA, tercero: s.t1 }).lean()).impreso.cliente, { nombre: 'Alpina', nit: '9017879341' });
  // Varios, y según los viajes: no pisa la que ya está puesta ni propone si trabaja para varias
  const [p1, p2] = await Promise.all(['1771', '1772'].map(async (n) => String((await conductor(s.empresaA, n))._id)));
  const viaje = (c, k, numero) => ({ empresa: new mongoose.Types.ObjectId(String(s.empresaA)), conductor: new mongoose.Types.ObjectId(c), cliente: k._id, fecha: new Date(), numero });
  await M.Viaje.collection.insertMany([viaje(p1, corbeta, 90001), viaje(p1, corbeta, 90002), viaje(p2, corbeta, 90003), viaje(p2, alpina, 90004), viaje(s.t1, corbeta, 90005)]);
  assert.deepEqual([(await estado(p1)).clienteSugerido.nombre, (await estado(p2)).clienteSugerido], ['Corbeta', null]);
  assert.deepEqual((await s.a.post('/api/carnets/cliente', { conductores: [p1, p2, s.t1], cliente: 'sugerido' })).body, { asignados: 1, iguales: 1, sinSugerencia: 1 });
  assert.deepEqual([(await estado(p1)).cliente, (await estado(s.t1)).cliente], ['Corbeta', 'Alpina']);
  assert.equal((await s.a.post('/api/carnets/cliente', { conductores: [p1, p2], cliente: String(alpina._id) })).body.asignados, 2);
  assert.equal((await s.a.get('/api/carnets?grupo=todos&q=alpina')).body.total, 3);
  assert.equal((await s.a.post('/api/carnets/cliente', { conductores: [p2], cliente: '' })).body.asignados, 1); assert.equal((await estado(p2)).clienteId, '');
  assert.equal((await s.b.post('/api/carnets/cliente', { conductores: [s.t1], cliente: '' })).status, 404);
  assert.equal((await s.consulta.post('/api/carnets/cliente', { conductores: [s.t1], cliente: '' })).status, 403);
  await M.Viaje.collection.deleteMany({ numero: { $gte: 90001 } });
  await s.a.put('/api/carnets/diseno', { diseno: d }); await C.esperarCola(s.empresaA);
});

test('con el carnet hecho los datos quedan cerrados: la oficina pide o aprueba, y queda el registro', async () => {
  const app1 = () => ap.estados.get(s.t1); let reloj = Date.now() - 60000; let n = 0;
  const envio = (x) => { const id = (++n).toString(16).padStart(24, 'd'); reloj = Math.max(reloj + 10, Date.now()); ap.envios.push({ id, terceroId: s.t1, enviadoEn: new Date(reloj).toISOString(), tipo: 'datos', solicitud: '', campos: [], motivo: '', respuesta: '', datos: {}, conFoto: false, ...x }); return id; };
  const traer = () => s.a.post('/api/carnets/sincronizar'); const lista = async (v, quien = s.a) => (await quien.get(`/api/carnets/solicitudes?vista=${v}`)).body;
  await s.a.put(`/api/carnets/${s.t1}`, { eps: 'Emssanar', rh: 'A-' }); assert.equal(app1().bloqueado, true); assert.equal(app1().abierto, null);
  // Sin permiso no entra nada, aunque llegue
  envio({ datos: { eps: 'Pirata' }, conFoto: true }); await traer(); let d = await estado(s.t1); assert.equal(d.datos.eps, 'Emssanar'); const fotoAntes = d.foto.fecha;

  // El conductor pide permiso: la oficina no aprueba, y tiene que decir por qué
  envio({ tipo: 'permiso', campos: ['eps', 'foto', 'cedula'], motivo: 'Me cambié de EPS' }); await traer();
  let l = await lista('resolver'); assert.deepEqual([l.total, l.resumen.resolver, l.items[0].campos, l.items[0].motivo], [1, 1, ['eps', 'foto'], 'Me cambié de EPS']);
  assert.equal(app1().permiso.estado, 'pendiente'); assert.equal((await estado(s.t1)).solicitudes[0].estado, 'pendiente');
  assert.equal((await s.a.get('/api/carnets?grupo=todos&estado=permiso')).body.total, 1);
  const u = `/api/carnets/solicitudes/${l.items[0].id}`;
  assert.equal((await s.a.post(`${u}/decidir`, { aprobar: false })).status, 400);
  for (const [quien, st] of [[s.b, 404], [s.consulta, 403]]) assert.equal((await quien.post(`${u}/decidir`, { aprobar: true })).status, st);
  ap.avisos = []; assert.equal((await s.a.post(`${u}/decidir`, { aprobar: false, respuesta: 'Falta el certificado' })).status, 200);
  assert.deepEqual(ap.avisos, [[s.t1, 'rechazado']]); assert.deepEqual([app1().permiso.estado, app1().permiso.respuesta, app1().abierto], ['rechazada', 'Falta el certificado', null]);
  assert.equal((await s.a.post(`${u}/decidir`, { aprobar: true })).status, 409);

  // Aprueba solo uno de los dos datos: lo demás sigue cerrado
  envio({ tipo: 'permiso', campos: ['eps', 'foto'], motivo: 'Ya tengo el certificado' }); await traer(); const p2 = (await lista('resolver')).items[0].id;
  assert.equal((await s.a.post(`/api/carnets/solicitudes/${p2}/decidir`, { aprobar: true, campos: ['rh'] })).status, 400);
  assert.equal((await s.a.post(`/api/carnets/solicitudes/${p2}/decidir`, { aprobar: true, campos: ['eps'] })).status, 200);
  assert.deepEqual([app1().abierto.id, app1().abierto.campos, app1().abierto.foto, app1().abierto.origen], [p2, ['eps'], false, 'conductor']);
  envio({ solicitud: p2, datos: { eps: 'Sura', rh: 'B+' }, conFoto: true }); await traer(); d = await estado(s.t1);
  assert.deepEqual([d.datos.eps, d.datos.rh, d.foto.fecha, d.desactualizado], ['Sura', 'A-', fotoAntes, true]); assert.equal(app1().abierto, null);
  l = await lista('respondidas'); assert.deepEqual(l.items[0].cambios, [{ dato: 'EPS', antes: 'Emssanar', despues: 'Sura' }]);

  // La oficina pide varios datos y hace una pregunta; una segunda solicitud conserva lo que faltaba
  assert.equal((await s.a.post('/api/carnets/solicitudes', { conductores: [s.t1] })).status, 400);
  assert.equal((await s.a.post('/api/carnets/solicitudes', { conductores: [s.t1], campos: ['cedula'] })).status, 400);
  assert.equal((await s.b.post('/api/carnets/solicitudes', { conductores: [s.t1], campos: ['eps'] })).status, 503);
  ap.avisos = []; const r = await s.a.post('/api/carnets/solicitudes', { conductores: [s.t1, s.t2], campos: ['telefono'], mensaje: 'Cambió de número' }); assert.deepEqual(r.body, { pedidos: 1, sinApp: 1 });
  await s.a.post('/api/carnets/solicitudes', { conductores: [s.t1], campos: ['foto', 'direccion', 'correo'], pregunta: '¿Talla de camisa?' });
  assert.deepEqual(ap.avisos, [[s.t1, 'pedido'], [s.t1, 'pedido']]); const a = app1().abierto;
  assert.deepEqual([a.campos, a.foto, a.pregunta, a.mensaje], [['telefono', 'direccion', 'correo'], true, '¿Talla de camisa?', 'Cambió de número']); assert.equal((await lista('esperando')).total, 1);
  assert.ok((await s.a.get('/api/carnets?grupo=todos&estado=solicitado')).body.items.some((x) => x.id === s.t1));
  envio({ solicitud: a.id, datos: { telefono: '3112223344', direccion: 'Calle 5 # 1-2', correo: 'Juan@Correo.com' }, respuesta: 'Talla <M>', conFoto: true }); await traer();
  const t = await M.Tercero.findOne({ empresa: s.empresaA, _id: s.t1 }); assert.deepEqual([t.celular, t.direccion, t.correo], ['3112223344', 'CALLE 5 # 1-2', 'juan@correo.com']);
  l = await lista('respondidas'); assert.equal(l.items[0].respuesta, 'Talla M'); assert.ok(l.items[0].cambios.some((c) => c.dato === 'foto')); assert.equal((await estado(s.t1)).propuestas, null);

  // Cerrar, recordar sin insistir, y si la app no responde no queda una solicitud fantasma
  await s.a.post('/api/carnets/solicitudes', { conductores: [s.t1], campos: ['rh'] }); const ab = app1().abierto.id;
  assert.equal((await s.a.post(`/api/carnets/solicitudes/${ab}/recordar`)).status, 409);
  assert.equal((await s.b.post(`/api/carnets/solicitudes/${ab}/cancelar`)).status, 404);
  assert.equal((await s.a.post(`/api/carnets/solicitudes/${ab}/cancelar`)).status, 200); assert.equal(app1().abierto, null);
  envio({ tipo: 'permiso', campos: ['rh'], motivo: 'Está mal escrito' }); await traer(); const p3 = (await lista('resolver')).items[0].id;
  ap.caida = true; assert.ok((await s.a.post('/api/carnets/solicitudes', { conductores: [s.t1], campos: ['rh'] })).status >= 500); assert.equal((await lista('esperando')).total, 0);
  assert.equal((await s.a.post(`/api/carnets/solicitudes/${p3}/decidir`, { aprobar: true })).body.avisado, false);
  ap.caida = false; C.olvidarCuentas(); await C.ronda(); assert.equal(app1().abierto.id, p3); await s.a.post(`/api/carnets/solicitudes/${p3}/cancelar`);
  assert.equal((await s.a.post('/api/carnets/generar', { conductores: [s.t1] })).body.detalle.desactualizado, false); ap.envios.length = 0;
});

test('validación pública del QR: lo mínimo, sin cédula completa, y cambia al anular', async () => {
  const { token } = await K.CarnetConductor.findOne({ empresa: s.empresaA, tercero: s.t1 }).lean(); assert.match(token, /^[a-f0-9]{32}$/);
  const v = await request(app).get(`/api/publico/carnets/${token}`); assert.equal(v.body.estado, 'vigente'); assert.equal(v.body.cedula, '•••• 1001');
  for (const k of ['rh', 'eps', 'emergencia', 'telefono']) assert.equal(v.body[k], undefined);
  assert.equal((await request(app).get(`/api/publico/carnets/${token}/foto`)).status, 200);
  assert.equal((await request(app).get(`/api/publico/carnets/${'0'.repeat(32)}`)).status, 404);
  assert.equal((await request(app).get('/api/publico/carnets/%7B%22$ne%22:1%7D')).status, 404);
  assert.equal((await s.a.post(`/api/carnets/${s.t1}/anular`, { motivo: 'Ya no trabaja aquí' })).body.estado, 'anulado');
  assert.equal((await request(app).get(`/api/publico/carnets/${token}`)).body.estado, 'anulado');
  assert.equal((await request(app).get(`/api/publico/carnets/${token}/foto`)).status, 404);
  assert.equal(ap.estados.get(s.t1).estado, 'anulado');
  assert.equal((await s.a.post('/api/carnets/generar', { conductores: [s.t1] })).status, 409);
  assert.equal((await s.a.post(`/api/carnets/${s.t1}/reactivar`)).body.estado, 'en_app');
});

test('aislamiento: otra empresa no ve, no cambia ni descarga nada', async () => {
  for (const u of ['', '/foto', '/archivo/frente', '/archivo/pdf']) assert.equal((await s.b.get(`/api/carnets/${s.t1}${u}`)).status, 404, u);
  assert.equal((await s.b.put(`/api/carnets/${s.t1}`, { rh: 'B+' })).status, 404);
  assert.equal((await s.b.foto(`/api/carnets/${s.t1}/foto`, await foto())).status, 404);
  assert.equal((await s.b.post('/api/carnets/descargar', { conductores: [s.t1] })).status, 409);
  assert.equal((await s.b.post('/api/carnets/generar', { conductores: [s.t1] })).status, 404);
  assert.equal((await s.b.get('/api/carnets?grupo=todos')).body.total, 1);
  for (const u of ['/api/carnets/xyz', '/api/carnets?limite=99999', `/api/carnets/${s.t1}/archivo/..%2F..%2Fetc`]) assert.equal((await s.a.get(u)).status, 400, u);
});

test('si la app no responde, la web sigue y lo entrega después', async () => {
  ap.caida = true; C.olvidarCuentas();
  const r = await s.a.post('/api/carnets/generar', { conductores: [s.t1] }); assert.equal(r.status, 200); assert.equal(r.body.detalle.estado, 'generado');
  assert.equal((await s.a.get('/api/carnets?grupo=todos')).body.conApp, false);
  ap.caida = false; C.olvidarCuentas(); await C.ronda();
  assert.equal((await estado(s.t1)).estado, 'en_app');
});

test('el vencimiento de la licencia se imprime tal como está guardado', () => {
  for (const f of ['2028-04-10T00:00:00Z', '2028-04-10T05:00:00Z', '2028-04-10T12:00:00Z']) assert.equal(motor.diaCorto(f), '10/04/2028');
});

test('varios clics seguidos en Generar: todos responden, con el mismo número', async () => {
  const r = await Promise.all(Array(6).fill(0).map(() => s.a.post('/api/carnets/generar', { conductores: [s.t1] })));
  assert.deepEqual([...new Set(r.map((x) => x.status))], [200]);
  assert.equal(new Set(r.map((x) => x.body.detalle.numero)).size, 1);
});

test('un teléfono reservado no se asigna ni desde la web ni desde la app', async () => {
  const { env } = await import('../src/config/env.js');
  env.telefonosReservados.push('3000000001');
  const antes = (await M.Tercero.findOne({ empresa: s.empresaA, _id: s.t3 })).celular;
  assert.equal((await s.a.put(`/api/carnets/${s.t3}`, { telefono: '57 300 000 0001' })).status, 400);
  ap.envios.push({ id: 'e'.repeat(24), terceroId: s.t3, enviadoEn: new Date(Date.now() + 5000).toISOString(), conFoto: false, datos: { ...DATOS, telefono: '3000000001', rh: 'A+' } });
  await s.a.post('/api/carnets/sincronizar');
  assert.equal((await estado(s.t3)).datos.rh, 'A+');
  assert.equal((await M.Tercero.findOne({ empresa: s.empresaA, _id: s.t3 })).celular, antes);
  env.telefonosReservados.pop();
});

test('al unir dos registros de la misma persona queda un solo carnet', async () => {
  const { alUnirTerceros } = await import('../src/services/carnets/carnets.js');
  const { CarnetConductor } = await import('../src/models/carnets.js');
  const mongoose = (await import('mongoose')).default;
  const [a, b] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  await CarnetConductor.create({ empresa: s.empresaA, tercero: a, rh: 'B+', numero: '9001', token: 't'.repeat(32) });
  await alUnirTerceros(s.empresaA, b, [a], 'Prueba');
  assert.equal((await CarnetConductor.findOne({ empresa: s.empresaA, tercero: b })).numero, '9001');
  const c = new mongoose.Types.ObjectId();
  await CarnetConductor.create({ empresa: s.empresaA, tercero: c, eps: 'Emssanar', numero: '9002', token: 'u'.repeat(32) });
  await alUnirTerceros(s.empresaA, b, [c], 'Prueba');
  assert.equal((await CarnetConductor.findOne({ empresa: s.empresaA, tercero: b })).eps, 'Emssanar');
  assert.ok((await CarnetConductor.findOne({ empresa: s.empresaA, tercero: c })).anulado.en);
  await CarnetConductor.deleteMany({ empresa: s.empresaA, numero: /^900/ });
});
