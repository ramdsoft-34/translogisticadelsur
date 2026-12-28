// Cumplidos hechos en el portal del RNDC: botón «Verificar en RNDC», tarea programada y primera carga con informe.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'prueba-secreta-de-mas-de-32-caracteres-000';
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/tls_test') + '_sinc';
process.env.CORREO_TRANSPORTE = 'memoria';
process.env.RNDC_PERMITIR_PRODUCCION = 'false';
process.env.RNDC_PERMITIR_PRUEBAS = 'false';
process.env.RNDC_LLAVE_MAESTRA = crypto.randomBytes(32).toString('base64');
const { crearSimulador } = await import('../tools/rndcSimulador.js');
const sim = crearSimulador();
await new Promise(r => sim.servidor.listen(0, '127.0.0.1', r));
process.env.RNDC_SIMULADOR_URL = `http://127.0.0.1:${sim.servidor.address().port}/soap/IBPMServices`;

const { default: mongoose } = await import('mongoose');
const { default: bcrypt } = await import('bcryptjs');
const { default: request } = await import('supertest');
const { conectar } = await import('../src/db.js');
const { crearApp } = await import('../src/app.js');
const M = await import('../src/models/index.js');
const S = await import('../src/services/rndc/sincronizacion.js');
const claveRndc = await import('../src/services/rndc/claveGuardada.js');
const { numeroReemplazo } = await import('../src/services/rndc/operaciones.js');
const { urlsProduccion, ENDPOINTS } = await import('../src/services/rndc/catalogos.js');

const CLAVE = 'ClavePrueba-Larga-1'; const NIT = '9003334445'; const app = crearApp();
S.ajustes.reintentos = [10];
const s = {}; let empresa; let cliente; let otra;
const con = (token) => Object.fromEntries(['get', 'post', 'put'].map(m => [m, (u, b) => { const q = request(app)[m](u).set('Authorization', `Bearer ${token}`); return b ? q.send(b) : q; }]));
const hace = (dias) => new Date(Date.now() - dias * 86400000);
const ddmm = (f) => { const t = f.toISOString(); return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)} 09:30:00`; };

let n = 0;
async function abierto({ dias = 3, de = empresa, extra = {} } = {}) {
  n += 1;
  const f = hace(dias);
  const v = await M.Viaje.create({ empresa: de._id, numero: n, fecha: f, cliente: cliente._id, destino: 'CALI', placa: `SIN${100 + n}`, estado: 'manifestado',
    remesa: { numero: `R${n}`, radicado: `50${n}`, estado: 'aceptado', fecha: f }, manifiesto: { numero: `M${n}`, radicado: `60${n}`, estado: 'aceptado', fecha: f }, ...extra });
  const nit = `${de.nit}${de.dv}`;
  sim.estado.remesas.set(`${nit}|R${n}`, { NUMNITEMPRESATRANSPORTE: nit, CONSECUTIVOREMESA: `R${n}`, ingresoid: `50${n}` });
  sim.estado.manifiestos.set(`${nit}|M${n}`, { NUMNITEMPRESATRANSPORTE: nit, NUMMANIFIESTOCARGA: `M${n}`, remesas: [`R${n}`], ingresoid: `60${n}` });
  return v;
}
const enPortal = (v, { remesa = true, manifiesto = true, dias = 1, nit = NIT } = {}) => {
  if (remesa) sim.cumplir(`CR|${nit}|${v.remesa.numero}`, { fechaing: ddmm(hace(dias)) });
  if (manifiesto) sim.cumplir(`CM|${nit}|${v.manifiesto.numero}`, { fechaing: ddmm(hace(dias)) });
};
const anularPortal = (v, { remesa = true, manifiesto = true, dias = 1, motivo = 'D', nit = NIT } = {}) => {
  const f = { fechaing: ddmm(hace(dias)) };
  if (manifiesto) { sim.estado.manifiestos.delete(`${nit}|${v.manifiesto.numero}`); sim.anular(`M|${nit}|${v.manifiesto.numero}`, { ...f, MOTIVOANULACIONMANIFIESTO: motivo }); }
  if (remesa) { sim.estado.remesas.delete(`${nit}|${v.remesa.numero}`); sim.anular(`R|${nit}|${v.remesa.numero}`, f); }
};
const leer = (v) => M.Viaje.findOne({ empresa: v.empresa, _id: v._id }).lean();
const verificar = (v, quien = 'ops', clave = 'clave-simulador') => s[quien].post(`/api/rndc/viajes/${v._id}/verificar-cumplido`, { clave });
const auditorias = (v) => M.Auditoria.find({ empresa: v.empresa, accion: 'rndc_cumplido_detectado', entidadId: String(v._id) }).lean();
async function esperarCarga(estados) {
  for (let i = 0; i < 200; i += 1) { const r = await s.admin.get('/api/rndc/sincronizacion'); if (estados.includes(r.body.carga?.estado)) return r.body.carga; await new Promise(x => setTimeout(x, 25)); }
  throw new Error('La carga no terminó');
}

before(async () => {
  await conectar(process.env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(M).filter(x => x?.syncIndexes).map(m => m.syncIndexes()));
  empresa = await M.Empresa.create({ nombre: 'Transportes Sinc', nit: '900333444', dv: '5', rndc: { ambiente: 'SIMULADO', usuario: 'SINC@1' } });
  otra = await M.Empresa.create({ nombre: 'Otra', nit: '900333555', dv: '6', rndc: { ambiente: 'SIMULADO', usuario: 'OTRA@1' } });
  cliente = await M.Cliente.create({ empresa: empresa._id, nombre: 'Cliente', tipoId: 'N', nit: '890111222', dv: '1' });
  const hash = await bcrypt.hash(CLAVE, 10);
  for (const [k, rol] of [['admin', 'admin'], ['ops', 'manifiestos'], ['conta', 'contabilidad'], ['reporta', 'reportero']]) {
    await M.Usuario.create({ nombre: k, email: `${k}@sinc.test`, rol, empresa: empresa._id, passwordHash: hash });
    const r = await request(app).post('/api/auth/login').send({ email: `${k}@sinc.test`, password: CLAVE });
    assert.equal(r.status, 200, JSON.stringify(r.body)); s[k] = con(r.body.token);
  }
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); sim.servidor.close(); });

test('URLs V5: cada petición va a su servidor, con respaldo', () => {
  const p = ENDPOINTS.PRODUCCION;
  for (const proceso of [3, 4]) assert.deepEqual(urlsProduccion({ tipo: 1, proceso }), [p.expedir, p.general]);
  for (const proceso of [5, 6, 9, 11, 12, 28, 29, 32, 86]) assert.equal(urlsProduccion({ tipo: 1, proceso })[0], p.general);
  for (const tipo of [2, 3]) assert.equal(urlsProduccion({ tipo, proceso: 6 })[0], p.consultar);
  assert.deepEqual(urlsProduccion({ tipo: 6, proceso: 48 }), [p.general], 'el RNA no responde en el servidor de consultas');
  assert.equal(urlsProduccion({ tipo: 3, proceso: 4, confirmar: true })[0], p.general, 'confirmar un envío no depende del servidor de consultas');
  assert.match(p.expedir, /\/\/rndcws2\./); assert.match(p.consultar, /\/\/plc\./); assert.match(p.general, /\/\/rndcws\./); assert.match(ENDPOINTS.PRUEBAS, /\/\/rndcpruebas\./);
});

test('Fechas del RNDC en sus formatos, en hora de Colombia', () => {
  assert.equal(S.momentoRndc('26/12/2026 15:04:05').toISOString(), '2026-12-26T20:04:05.000Z');
  assert.equal(S.momentoRndc('2026/12/26 03:04 p. m.').toISOString(), '2026-12-26T20:04:00.000Z');
  assert.equal(S.momentoRndc('26/12/2026').toISOString(), '2026-12-26T05:00:00.000Z');
  assert.equal(S.momentoRndc('11/10/2026 9:16:48 a. m.').toISOString(), '2026-10-11T14:16:48.000Z', 'como responde el RNDC real');
  assert.equal(S.momentoRndc('sin fecha'), null);
});

test('Marca del reemplazo: la pone el sistema y distingue mayúscula de minúscula', () => {
  const serie = (clave, n0) => { const r = []; let x = n0; for (let i = 0; i < 4; i += 1) { x = numeroReemplazo(clave, x); r.push(x); } return r; };
  assert.deepEqual(serie('remesa', 'R100'), ['R100A', 'R100a', 'R100Aa', 'R100Aaa']);
  assert.deepEqual(serie('manifiesto', 'M100'), ['M100.', 'M100..', 'M100...', 'M100....']);
});

test('Anulada la R…A, la vigente R…a no se toca', async () => {
  const v = await abierto(); const vieja = `${v.remesa.numero}A`; const nueva = `${v.remesa.numero}a`; const k = `${NIT}|${nueva}`;
  await M.Viaje.updateOne({ empresa: empresa._id, _id: v._id }, { $set: { estado: 'remesa', 'remesa.numero': nueva, manifiesto: {} } });
  sim.estado.remesas.set(k, { ...sim.estado.remesas.get(`${NIT}|${v.remesa.numero}`), CONSECUTIVOREMESA: nueva }); sim.anular(`R|${NIT}|${vieja}`);
  await claveRndc.guardar(empresa._id, 'SINC@1', 'clave-simulador', { _id: null, nombre: 'Prueba' });
  assert.equal((await S.sincronizar(empresa._id)).anulados, 0); assert.equal((await leer(v)).remesa.estado, 'aceptado');
  await claveRndc.quitar?.(empresa._id); await M.Empresa.updateOne({ _id: empresa._id }, { $unset: { 'rndc.sincronizacion': 1 } });
  await M.Viaje.deleteOne({ empresa: empresa._id, _id: v._id }); sim.estado.remesas.delete(k);
});

test('Franjas: cada 4 horas en hora de Colombia', () => {
  assert.equal(S.proximaFranja(new Date('2026-12-26T15:00:00Z')).toISOString(), '2026-12-26T19:00:00.000Z');   // 10:00 → 14:00
  assert.equal(S.proximaFranja(new Date('2026-12-27T03:30:00Z')).toISOString(), '2026-12-27T07:00:00.000Z');   // 22:30 → 2:00
});

test('Botón: sin cumplir sigue abierto y queda la fecha de la consulta', async () => {
  const v = await abierto();
  const r = await verificar(v);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.resultado, 'pendiente'); assert.equal(r.body.cambio, false);
  const f = await leer(v);
  assert.equal(f.estado, 'manifestado'); assert.ok(f.consultaCumplido.fecha); assert.equal(f.consultaCumplido.alerta, '');
  assert.equal(f.updatedAt.getTime(), v.updatedAt.getTime(), 'consultar no cuenta como modificar el viaje');
  assert.equal((await auditorias(v)).length, 0);
});

test('Botón: cumplido en el portal → cumplido aquí, con radicado, fecha, origen y auditoría; no se cumple dos veces', async () => {
  const v = await abierto(); enPortal(v);
  const r = await verificar(v);
  assert.equal(r.body.resultado, 'cumplido', JSON.stringify(r.body));
  const f = await leer(v);
  assert.equal(f.estado, 'cumplido'); assert.equal(f.cumplidoManifiesto.origen, 'portal'); assert.equal(f.cumplidoRemesa.estado, 'aceptado');
  assert.ok(f.cumplidoManifiesto.radicado); assert.equal(f.cumplidoManifiesto.fecha.toISOString().slice(11, 16), '14:30');
  const a = await auditorias(v);
  assert.equal(a.length, 1); assert.equal(a[0].detalle.cumplidoManifiesto.radicado, f.cumplidoManifiesto.radicado); assert.equal(a[0].usuarioNombre, 'ops');
  const registros = sim.estado.log.filter(x => x.tipo === 1).length;
  assert.equal((await s.ops.post(`/api/rndc/viajes/${v._id}/cumplir`, { clave: 'clave-simulador', remesa: {}, manifiesto: {} })).status, 409);
  assert.equal(sim.estado.log.filter(x => x.tipo === 1).length, registros, 'no se envía nada al RNDC');
});

test('Botón: solo la remesa cumplida es un parcial; el viaje no cambia de estado', async () => {
  const v = await abierto(); enPortal(v, { manifiesto: false });
  assert.equal((await verificar(v)).body.resultado, 'parcial');
  const f = await leer(v);
  assert.equal(f.estado, 'manifestado'); assert.equal(f.cumplidoRemesa.origen, 'portal'); assert.notEqual(f.cumplidoManifiesto.estado, 'aceptado');
});

test('Botón: manifiesto que el RNDC ya no devuelve → alerta, sin cambiar el viaje', async () => {
  const v = await abierto(); sim.estado.manifiestos.delete(`${NIT}|${v.manifiesto.numero}`);
  const r = await verificar(v);
  assert.match(r.body.consultaCumplido.alerta, /revise en el portal/);
  const f = await leer(v); assert.equal(f.estado, 'manifestado'); assert.equal(f.manifiesto.estado, 'aceptado');
});

test('Botón: anulado en el portal → pasa a «Anulados» con radicado y auditoría, y no a «Por enviar»', async () => {
  const v = await abierto(); anularPortal(v);
  const r = await verificar(v);
  assert.equal(r.body.resultado, 'anulado', JSON.stringify(r.body)); assert.equal(r.body.cambio, true);
  const f = await leer(v);
  assert.equal(f.estado, 'registrado'); assert.equal(f.manifiesto.estado, 'anulado'); assert.equal(f.remesa.estado, 'anulado');
  assert.match(f.manifiesto.mensaje, /portal del RNDC \(radicado \d+\)/); assert.equal(f.manifiesto.anuladoEn.toISOString().slice(11, 16), '14:30');
  assert.equal(f.manifiesto.numero, v.manifiesto.numero); assert.equal(f.manifiesto.radicado, v.manifiesto.radicado, 'no se borra nada');
  assert.deepEqual({ ...f.anuladoBase }, { remesa: v.remesa.numero, manifiesto: v.manifiesto.numero }); assert.equal(f.manifiestoReemplazado, '');
  assert.equal(await M.Auditoria.countDocuments({ empresa: empresa._id, accion: 'rndc_anulacion_detectada', entidadId: String(v._id) }), 1);
  const lista = async (q) => (await s.ops.get(`/api/viajes?estado=registrado,remesa&${q}&porPagina=100`)).body;
  const tiene = (b) => JSON.stringify(b).includes(String(v._id));
  assert.equal(tiene(await lista('anulados=1')), true); assert.equal(tiene(await lista('anulados=0&reportados=1')), false);
});

test('Botón: solo el manifiesto anulado para reemplazo; la remesa sigue vigente', async () => {
  const v = await abierto(); anularPortal(v, { remesa: false, motivo: 'V' });
  assert.equal((await verificar(v)).body.resultado, 'anulado');
  const f = await leer(v);
  assert.equal(f.estado, 'remesa'); assert.equal(f.remesa.estado, 'aceptado'); assert.equal(f.manifiestoReemplazado, v.manifiesto.numero);
});

test('Una anulación con el manifiesto todavía vigente en el RNDC no cambia el viaje', async () => {
  const v = await abierto(); sim.anular(`M|${NIT}|${v.manifiesto.numero}`);
  assert.equal((await verificar(v)).body.resultado, 'pendiente'); assert.equal((await leer(v)).manifiesto.estado, 'aceptado');
  await M.Viaje.deleteOne({ empresa: empresa._id, _id: v._id });
});

test('Un cumplido anulado desde la plataforma no revive aunque la consulta lo devuelva', async () => {
  const v = await abierto({ extra: { cumplidoManifiesto: { numero: 'x', radicado: '777', estado: 'anulado' } } });
  sim.cumplir(`CM|${NIT}|${v.manifiesto.numero}`, { ingresoid: '777' });
  assert.equal((await verificar(v)).body.resultado, 'pendiente'); assert.equal((await leer(v)).estado, 'manifestado');
  sim.cumplir(`CM|${NIT}|${v.manifiesto.numero}`, { ingresoid: '9778' });
  assert.equal((await verificar(v)).body.resultado, 'cumplido'); assert.equal((await leer(v)).cumplidoManifiesto.radicado, '9778');
});

test('Permisos, clave rechazada, viaje de otra empresa y viaje en envío', async () => {
  const v = await abierto(); enPortal(v);
  assert.equal((await verificar(v, 'conta')).status, 403);
  const antes = sim.estado.log.length;
  assert.equal((await verificar(v, 'ops', 'clave-incorrecta')).status, 400);
  assert.equal(sim.estado.log.length, antes, 'rechazada en el primer intento');
  assert.equal((await leer(v)).estado, 'manifestado');
  assert.equal((await M.TransaccionRndc.countDocuments({ empresa: empresa._id, viaje: v._id, ok: false })), 1, 'un solo intento con la clave mala');
  const ajeno = await abierto({ de: otra }); assert.equal((await verificar(ajeno)).status, 404);
  await M.Viaje.updateOne({ empresa: empresa._id, _id: v._id }, { $set: { enviandoRndc: new Date() } });
  assert.equal((await verificar(v)).status, 409); assert.equal((await leer(v)).estado, 'manifestado');
  for (const m of [['get', ''], ['put', ''], ['post', '/carga'], ['post', '/carga/guardar']]) assert.equal((await s.ops[m[0]](`/api/rndc/sincronizacion${m[1]}`, m[0] === 'get' ? undefined : {})).status, 403, m.join(' '));
  await M.Viaje.deleteOne({ empresa: empresa._id, _id: v._id });
});

test('Primera carga: el informe no guarda nada; al confirmar guarda lo mismo que mostró', async () => {
  await M.Viaje.deleteMany({ empresa: empresa._id }); await M.Viaje.deleteMany({ empresa: otra._id });
  const viejo = await abierto({ dias: 70 }); enPortal(viejo, { dias: 60 });
  const parcial = await abierto({ dias: 40 }); enPortal(parcial, { manifiesto: false, dias: 30 });
  const sigue = await abierto({ dias: 35 });
  const cambia = await abierto({ dias: 10 }); enPortal(cambia, { dias: 5 });
  const rep1 = await abierto({ dias: 9 }); enPortal(rep1);
  await abierto({ dias: 9, extra: { manifiesto: { ...rep1.manifiesto.toObject(), estado: 'aceptado' } } });
  const anu = await abierto({ dias: 30 }); anularPortal(anu, { dias: 20 });
  const r = await s.admin.post('/api/rndc/sincronizacion/carga', { clave: 'clave-simulador' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const c = await esperarCarga(['informe', 'error']);
  assert.equal(c.estado, 'informe', c.mensaje);
  assert.deepEqual({ ...c.resumen, enRndc: undefined }, { cumplidos: 2, parciales: 1, anulados: 1, pendientes: 1, repetidos: 2, pendientesMas30: 1, enRndc: undefined });
  assert.ok(c.total >= 10, 'recorre los meses por semanas');
  assert.equal('cruce' in c, false);
  for (const v of [viejo, parcial, sigue, cambia, anu]) { const f = await leer(v); assert.equal(f.estado, 'manifestado'); assert.equal(f.consultaCumplido?.fecha ?? null, null, 'el informe no escribe'); }
  // Mientras se revisaba el informe, alguien anuló uno: no se toca
  await M.Viaje.updateOne({ empresa: empresa._id, _id: cambia._id }, { $set: { estado: 'remesa', 'manifiesto.estado': 'anulado' } });
  assert.equal((await s.admin.post('/api/rndc/sincronizacion/carga/guardar', {})).status, 400, 'exige confirmar');
  assert.equal((await s.admin.post('/api/rndc/sincronizacion/carga/guardar', { confirmar: true })).status, 202);
  const g = await esperarCarga(['guardada', 'error']);
  assert.deepEqual(g.guardado, { cumplidos: 1, parciales: 1, anulados: 1, omitidos: 1 }, g.mensaje);
  assert.equal((await leer(anu)).manifiesto.estado, 'anulado'); assert.equal((await leer(viejo)).estado, 'cumplido'); assert.equal((await leer(parcial)).cumplidoRemesa.estado, 'aceptado');
  assert.equal((await leer(cambia)).manifiesto.estado, 'anulado'); assert.equal((await leer(rep1)).estado, 'manifestado', 'un número repetido no se decide solo');
  const f = await leer(sigue); assert.equal(f.estado, 'manifestado'); assert.equal(f.consultaCumplido.resultado, 'pendiente');
  assert.equal((await s.admin.post('/api/rndc/sincronizacion/carga/guardar', { confirmar: true })).status, 409, 'no se guarda dos veces');
  const e = (await s.admin.get('/api/rndc/sincronizacion')).body; assert.equal(e.cargaInicial.cumplidos, 1); assert.ok(e.alDia);
});

test('Consultas RNDC: un solo día trae los de ese día y no los del siguiente', async () => {
  const [v1, v2] = [await abierto(), await abierto()];
  sim.cumplir(`CM|${NIT}|${v1.manifiesto.numero}`, { fechaing: '03/02/2026 11:59:59 p. m.' });
  sim.cumplir(`CM|${NIT}|${v2.manifiesto.numero}`, { fechaing: '04/02/2026 12:00:00 a. m.' });
  const pedir = async (desde, hasta) => s.ops.post('/api/rndc/consultar', { clave: 'clave-simulador', que: 'cumplidoManifiesto', desde, hasta });
  const numeros = async (...r) => (await pedir(...r)).body.documentos.map(d => d.nummanifiestocarga);
  assert.deepEqual(await numeros('2026-02-03', '2026-02-03'), [v1.manifiesto.numero]);
  assert.deepEqual(await numeros('2026-02-03', '2026-02-04'), [v1.manifiesto.numero, v2.manifiesto.numero]);
  assert.equal((await pedir('2026-02-04', '2026-02-03')).status, 400);
  await M.Viaje.deleteMany({ empresa: empresa._id, _id: { $in: [v1._id, v2._id] } });
});

test('Tarea programada: apagada no consulta; encendida trae lo nuevo de su empresa y programa la siguiente franja', async () => {
  const v = await abierto(); enPortal(v); const p = await abierto({ dias: 0 });
  assert.deepEqual(await S.pasada(), []); assert.equal((await leer(v)).estado, 'manifestado');
  assert.equal((await s.admin.put('/api/rndc/sincronizacion', { activa: true })).body.activa, true);
  const antes = sim.estado.log.length;
  assert.deepEqual(await S.pasada(new Date(Date.now() + 1000)), [], 'sin contraseña guardada no consulta'); assert.equal(sim.estado.log.length, antes);
  assert.match((await s.admin.get('/api/rndc/sincronizacion')).body.error, /Guarde la contraseña/);
  // Anulados en el portal: uno abierto, uno que aquí figura cumplido (el RNDC aún lista su cumplido por fechas) y una remesa sola
  const an = await abierto(); anularPortal(an);
  const cu = await abierto({ extra: { estado: 'cumplido', cumplidoManifiesto: { numero: 'x', radicado: '881', estado: 'aceptado', origen: 'portal' }, cumplidoRemesa: { numero: 'y', radicado: '882', estado: 'aceptado', origen: 'portal' } } });
  enPortal(cu); anularPortal(cu);
  const re = await abierto({ extra: { estado: 'remesa', manifiesto: {} } }); sim.estado.remesas.delete(`${NIT}|${re.remesa.numero}`); sim.anular(`R|${NIT}|${re.remesa.numero}`);
  await claveRndc.guardar(empresa._id, 'SINC@1', 'clave-simulador', { _id: null, nombre: 'Prueba' });
  await S.activar(empresa._id, true);
  const h = await S.pasada(new Date(Date.now() + 1000));
  assert.equal(h.length, 1); assert.ok(h[0].cumplidos >= 1, JSON.stringify(h)); assert.equal(h[0].anulados, 3, JSON.stringify(h));
  for (const x of [an, cu, re]) { const f = await leer(x); assert.equal(f.estado, 'registrado', String(x.numero)); assert.equal(f.remesa.estado, 'anulado'); }
  assert.equal((await leer(cu)).cumplidoManifiesto.estado, 'anulado'); assert.equal((await leer(cu)).cumplidoManifiesto.radicado, '881');
  assert.equal((await leer(v)).estado, 'cumplido'); assert.equal((await auditorias(v))[0].detalle.via, 'automatica');
  assert.equal((await leer(p)).consultaCumplido.resultado, 'pendiente');
  assert.deepEqual(await S.pasada(new Date(Date.now() + 2000)), [], 'hasta la siguiente franja no repite');
  const e = (await s.admin.get('/api/rndc/sincronizacion')).body; assert.equal(e.error, ''); assert.ok(new Date(e.proximo) > new Date());
});

test('Tarea programada: contraseña rechazada → se deja de usar y avisa; no insiste', async () => {
  await claveRndc.guardar(empresa._id, 'SINC@1', 'clave-incorrecta', { _id: null, nombre: 'Prueba' });
  await S.activar(empresa._id, true);
  const n0 = await M.TransaccionRndc.countDocuments({ empresa: empresa._id });
  assert.deepEqual(await S.pasada(new Date(Date.now() + 1000)), []);
  assert.equal(await M.TransaccionRndc.countDocuments({ empresa: empresa._id }), n0 + 1, 'un solo intento');
  assert.equal((await claveRndc.estado(empresa._id)).invalida, true);
  await S.activar(empresa._id, true); await S.pasada(new Date(Date.now() + 1000));
  assert.equal(await M.TransaccionRndc.countDocuments({ empresa: empresa._id }), n0 + 1);
  assert.match((await s.admin.get('/api/rndc/sincronizacion')).body.error, /rechazó la contraseña/);
});

// ── Remesas sin factura (estimado del MAN025) ────────────────────────────────
test('Facturas de remesas: lee el RNDC, guarda el número, cuenta por plazo y arma la lista', async () => {
  const F = await import('../src/services/rndc/facturasRemesa.js'); const { corteHabiles } = await import('../src/services/alertasRndc.js');
  assert.deepEqual(['FV4485', '.', 'NO', '', 'fv 12'].map(F.numeroFactura), ['FV4485', '', '', '', 'FV 12']);
  assert.equal(F.proximaDiaria(new Date('2026-12-28T09:00:00Z')).toISOString(), '2026-12-28T10:00:00.000Z');
  assert.equal(F.proximaDiaria(new Date('2026-12-28T10:00:00Z')).toISOString(), '2026-12-29T10:00:00.000Z');
  sim.estado.cumplidos.clear(); sim.estado.datosCumplido.clear();
  const col = (f) => { const t = new Date(f.getTime() - 5 * 3600000).toISOString(); return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`; };
  const limite = corteHabiles(5); const antes = new Date(limite - 1);          // último día vencido y primer día en plazo
  const poner = (r, entrega, factura, ingreso = entrega, extra = {}) => sim.cumplir(`CR|${NIT}|${r}`, { fechaing: `${col(ingreso)} 10:00:00`, FECHASALIDADESCARGUE: col(entrega), FACTURAELECTRONICA: factura, ESTADO: 'AC', ...extra });
  const v = await abierto();
  poner(v.remesa.numero, antes, '.'); poner('FA1', limite, 'NO'); poner('FA2', antes, 'FV77'); poner('FA3', hace(200), '.'); poner('FA4', new Date(), '.'); poner('FA5', antes, '.', antes, { ESTADO: 'AN' });
  sim.estado.remesas.set(`${NIT}|FA3`, { NUMNITEMPRESATRANSPORTE: NIT, CONSECUTIVOREMESA: 'FA3', NUMIDPROPIETARIO: '8901112221', ingresoid: '1' });
  sim.estado.remesas.set(`${NIT}|FA1`, { NUMNITEMPRESATRANSPORTE: NIT, CONSECUTIVOREMESA: 'FA1', NUMIDPROPIETARIO: NIT, ingresoid: '2' });
  sim.estado.remesas.set(`${NIT}|FA4`, { NUMNITEMPRESATRANSPORTE: NIT, CONSECUTIVOREMESA: 'FA4', NUMIDPROPIETARIO: '8605550001', ingresoid: '3' });
  sim.estado.maestros.set('T|prueba-fa4', { NUMNITEMPRESATRANSPORTE: NIT, CODTIPOIDTERCERO: 'N', NUMIDTERCERO: '8605550001', NOMIDTERCERO: 'GENERADOR DEL RNDC' });
  // Sin contraseña guardada no consulta
  await claveRndc.quitar(empresa._id); assert.equal((await s.ops.post('/api/rndc/facturas-remesa/actualizar', {})).status, 400);
  await claveRndc.guardar(empresa._id, 'SINC@1', 'clave-simulador', { _id: null, nombre: 'Prueba' });
  const n0 = sim.estado.log.length;
  assert.equal((await s.ops.post('/api/rndc/facturas-remesa/actualizar', {})).status, 202);
  let x; for (let i = 0; i < 200; i += 1) { x = (await s.ops.get('/api/rndc/alertas')).body.facturas; if (!x.actualizando && x.consultado) break; await new Promise(r => setTimeout(r, 25)); }
  assert.ok(sim.estado.log.slice(n0).length && sim.estado.log.slice(n0).every(l => [2, 3].includes(l.tipo)), 'solo consultas: nunca registra (tipo 1)');
  assert.deepEqual([x.cumplidas, x.sinFactura, x.vencidas, x.recientes, x.porVencer, x.error], [3, 3, 2, 1, 0, '']);
  assert.deepEqual([x.propias, x.propiasVencidas, x.conPropias], [1, 0, 50], 'FA1 es de la propia empresa: aparte');
  assert.equal(x.porcentaje, 66.7); assert.equal(x.nivel, 'rojo');
  assert.equal((await M.FacturaRemesaRndc.findOne({ empresa: empresa._id, remesa: 'FA2' }).lean()).factura, 'FV77');
  const l = (await s.ops.get('/api/rndc/facturas-remesa')).body.filas;
  assert.deepEqual(l.map(f => [f.remesa, f.cliente, f.estado]), [['FA3', 'Cliente', 'vencida'], [v.remesa.numero, 'Cliente', 'vencida'], ['FA4', 'GENERADOR DEL RNDC', 'enPlazo']]);
  assert.ok(l[0].atraso > 100); assert.equal(l[1].atraso, 1); assert.equal(l[2].atraso, 0); assert.equal((await s.ops.get('/api/rndc/facturas-remesa')).body.propias, 1);
  assert.equal((await F.facturasDe(empresa._id, ['FA1'])).get('FA1').estado, 'propia'); assert.equal(l[1].entrega.split('-').reverse().join('/'), col(antes));
  assert.equal((await s.ops.get('/api/rndc/facturas-remesa?solo=vencidas')).body.filas.length, 2);
  const xl = await s.ops.get('/api/rndc/facturas-remesa?formato=xlsx'); assert.equal(xl.status, 200); assert.match(xl.headers['content-type'], /spreadsheetml/);
  assert.equal((await s.conta.get('/api/rndc/facturas-remesa')).status, 200, 'contabilidad puede ver la lista');
  for (const q of [s.reporta.get('/api/rndc/facturas-remesa'), s.reporta.post('/api/rndc/facturas-remesa/actualizar', {})]) assert.equal((await q).status, 403);
  assert.equal((await F.resumen(otra._id)).sinFactura, 0, 'otra empresa no las ve');
  // Aparece la factura de una y otra deja de salir en el RNDC: se actualiza sin borrar nada
  poner('FA3', hace(200), 'FV90'); sim.estado.cumplidos.delete(`CR|${NIT}|FA4`);
  await F.actualizar(empresa._id); const y = await F.resumen(empresa._id);
  assert.deepEqual([y.sinFactura, y.vencidas, y.propias], [1, 1, 1]);
  const guardadas = await M.FacturaRemesaRndc.find({ empresa: empresa._id }).lean(); assert.equal(guardadas.length, 6);
  assert.equal(guardadas.find(g => g.remesa === 'FA3').factura, 'FV90'); assert.equal(guardadas.find(g => g.remesa === 'FA4').vigente, false);
  // «Actualizar» repetido no vuelve a consultar enseguida
  assert.deepEqual((await s.ops.post('/api/rndc/facturas-remesa/actualizar', {})).body, { actualizando: false });
  // Tarea diaria: una vez, y contraseña rechazada → se deja de usar
  await S.activar(empresa._id, true); assert.equal((await F.pasadaFacturas()).length, 1); assert.equal((await F.pasadaFacturas()).length, 0);
  await claveRndc.guardar(empresa._id, 'SINC@1', 'clave-incorrecta', { _id: null, nombre: 'Prueba' });
  await assert.rejects(F.actualizar(empresa._id)); assert.equal((await claveRndc.estado(empresa._id)).invalida, true);
  const z = await F.resumen(empresa._id); assert.match(z.error, /no aceptó/); assert.equal(z.sinFactura, 1, 'una consulta fallida no cambia los datos');
});
