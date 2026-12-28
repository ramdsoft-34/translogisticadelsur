// Fase 5: corregir la remesa (proceso 38) y anulación guiada en orden (29 → 28 → 32 → 9).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'prueba-secreta-de-mas-de-32-caracteres-000';
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/tls_test') + '_f5';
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
const { problemasCita, diaIso } = await import('../src/services/rndc/correccionRemesa.js');
const { topeAnulaciones } = await import('../src/services/rndc/catalogos.js');
const { cargarViaje } = await import('../src/services/rndc/operaciones.js');
const { propuestaViaje } = await import('../src/services/rndc/tiemposCumplido.js');

const CLAVE = 'ClavePrueba-Larga-1'; const NIT = '9004445556'; const DEST = '890111222'; const app = crearApp();
S.ajustes.reintentos = [10];
const s = {}; const sedes = {}; let empresa; let cliente; let n = 0;
const con = (token) => Object.fromEntries(['get', 'post', 'put'].map(m => [m, (u, b) => { const q = request(app)[m](u).set('Authorization', `Bearer ${token}`); return b ? q.send(b) : q; }]));
// Día y hora de Colombia dentro de «horas»
const en = (horas) => { const t = new Date(Date.now() + (horas - 5) * 3600e3).toISOString(); return { fecha: t.slice(0, 10), hora: t.slice(11, 16) }; };
const ddmm = (iso) => iso.split('-').reverse().join('/');
const leer = (v) => M.Viaje.findOne({ empresa: empresa._id, _id: v._id }).lean();

async function abierto({ cumplido = '', dias = 2, extra = {} } = {}) {
  n += 1; const f = new Date(Date.now() - dias * 86400000);
  const doc = (numero, radicado) => ({ numero, radicado, estado: 'aceptado', fecha: f });
  const v = await M.Viaje.create({ empresa: empresa._id, numero: n, fecha: f, cliente: cliente._id, destino: 'CALI', placa: `COR${100 + n}`, estado: 'manifestado',
    remesa: doc(`R${n}`, `50${n}`), manifiesto: doc(`M${n}`, `60${n}`), ...extra });
  const carga = en(5); const descarga = en(20);
  const vars = { NUMNITEMPRESATRANSPORTE: NIT, CONSECUTIVOREMESA: `R${n}`, FECHACITAPACTADACARGUE: ddmm(carga.fecha), HORACITAPACTADACARGUE: carga.hora, FECHACITAPACTADADESCARGUE: ddmm(descarga.fecha),
    HORACITAPACTADADESCARGUEREMESA: descarga.hora, CODTIPOIDDESTINATARIO: 'N', NUMIDDESTINATARIO: DEST, CODSEDEDESTINATARIO: '1' };
  sim.estado.remesas.set(`${NIT}|R${n}`, { ...vars, ingresoid: `50${n}` });
  sim.estado.manifiestos.set(`${NIT}|M${n}`, { NUMNITEMPRESATRANSPORTE: NIT, NUMMANIFIESTOCARGA: `M${n}`, remesas: [`R${n}`], ingresoid: `60${n}` });
  await M.TransaccionRndc.create({ empresa: empresa._id, viaje: v._id, tipo: 1, proceso: 3, ok: true, ambiente: 'SIMULADO',
    solicitud: `<root><variables>${Object.entries(vars).map(([k, x]) => `<${k}>${x}</${k}>`).join('')}</variables></root>` });
  if (cumplido) await cumplirLocal(v, cumplido);
  return v;
}
// Cumplido en el RNDC y también en la plataforma ('remesa' o 'ambos')
async function cumplirLocal(v, cual, datosRemesa = {}) {
  const set = {}; const fecha = new Date();
  for (const [doc, k, num, d] of [['cumplidoRemesa', 'CR', v.remesa.numero, datosRemesa], ['cumplidoManifiesto', 'CM', v.manifiesto.numero, {}]]) {
    if (doc === 'cumplidoManifiesto' && cual !== 'ambos') continue;
    sim.cumplir(`${k}|${NIT}|${num}`, d);
    set[doc] = { numero: num, radicado: String(sim.estado.datosCumplido.get(`${k}|${NIT}|${num}`).ingresoid), estado: 'aceptado', fecha };
  }
  if (cual === 'ambos') set.estado = 'cumplido';
  await M.Viaje.updateOne({ empresa: empresa._id, _id: v._id }, { $set: set });
}
const estadoDe = (v, quien = 'ops') => s[quien].post(`/api/rndc/viajes/${v._id}/anulacion/estado`, { clave: 'x' });
const guiada = (v, datos, quien = 'ops') => s[quien].post(`/api/rndc/viajes/${v._id}/anulacion`, { clave: 'x', observaciones: 'Error al digitar', ...datos });
const TODO = { camino: 'todo', motivoCumplido: 'D', motivoManifiesto: 'D', motivoRemesa: 'D' };
const corregir = (v, datos, quien = 'ops') => s[quien].post(`/api/rndc/viajes/${v._id}/correccion-remesa`, { clave: 'x', ...datos });
const enviados = async (v) => (await M.TransaccionRndc.find({ empresa: empresa._id, viaje: v._id, tipo: 1, proceso: { $ne: 3 } }).sort({ _id: 1 }).lean()).map(t => t.proceso);
const pasos = (r) => r.body.pasos.map(p => [p.proceso, p.estado]);

before(async () => {
  await conectar(process.env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(M).filter(x => x?.syncIndexes).map(m => m.syncIndexes()));
  empresa = await M.Empresa.create({ nombre: 'Transportes F5', nit: '900444555', dv: '6', rndc: { ambiente: 'SIMULADO', usuario: 'F5@1' } });
  cliente = await M.Cliente.create({ empresa: empresa._id, nombre: 'Cliente', tipoId: 'N', nit: '890111222', dv: '' });
  for (const [k, codigo, mun] of [['uno', '1', '76001000'], ['dos', '2', '76001000'], ['lejos', '3', '52001000']]) {
    sedes[k] = String((await M.Tercero.create({ empresa: empresa._id, tipoId: 'N', numId: DEST, nombres: 'BODEGAS DEL VALLE', sede: { codigo, nombre: `SEDE ${codigo}` }, codMunicipio: mun }))._id);
  }
  const hash = await bcrypt.hash(CLAVE, 10);
  for (const [k, rol] of [['admin', 'admin'], ['ops', 'manifiestos'], ['conta', 'contabilidad'], ['reporta', 'reportero']]) {
    await M.Usuario.create({ nombre: k, email: `${k}@f5.test`, rol, empresa: empresa._id, passwordHash: hash });
    const r = await request(app).post('/api/auth/login').send({ email: `${k}@f5.test`, password: CLAVE });
    assert.equal(r.status, 200, JSON.stringify(r.body)); s[k] = con(r.body.token);
  }
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); sim.servidor.close(); });

test('Tope de anulaciones de 2026: 30, 20 y 10 %', () => {
  assert.deepEqual([1, 499, 500, 2000, 2001].map(topeAnulaciones), [30, 30, 20, 20, 10]);
});

test('Reglas de la cita nueva (guía de monitoreo de flota)', () => {
  const ahora = new Date('2026-12-28T15:00:00Z');   // 10:00 a. m. en Colombia
  const c = { cargue: { fecha: '2026-12-28', hora: '09:00' }, descargue: { fecha: '2026-12-29', hora: '08:00' } };
  const p = (cambio, fecha, hora) => problemasCita(cambio, { fecha, hora }, c, ahora);
  assert.deepEqual(p('citaCargue', '2026-12-28', '11:01'), []);
  assert.match(p('citaCargue', '2026-12-28', '11:00')[0], /más de 1 hora/);
  assert.match(p('citaCargue', '2026-12-30', '08:00')[0], /antes de la de descargue/);
  assert.deepEqual(p('citaDescargue', '2026-12-29', '10:00'), []);
  assert.match(p('citaDescargue', '2026-12-29', '10:01')[0], /24 horas/);
  assert.match(p('citaDescargue', '2026-12-29', '08:00')[0], /misma cita/);
  assert.match(p('citaCargue', '', '')[0], /Escriba/);
  assert.equal(diaIso('5/1/2026'), '2026-01-05'); assert.equal(diaIso('2026/01/05'), '2026-01-05');
});

test('Permisos: solo quien opera el RNDC corrige o anula', async () => {
  const v = await abierto();
  for (const q of ['conta', 'reporta']) {
    assert.equal((await corregir(v, { cambio: 'citaCargue' }, q)).status, 403);
    assert.equal((await s[q].get(`/api/rndc/viajes/${v._id}/correccion-remesa`)).status, 403);
    assert.equal((await estadoDe(v, q)).status, 403); assert.equal((await guiada(v, TODO, q)).status, 403);
  }
});

test('Corregir: cita de cargue aceptada; queda en el viaje, en el RNDC, en la auditoría y en la propuesta del cumplido', async () => {
  const v = await abierto();
  const d = (await s.ops.get(`/api/rndc/viajes/${v._id}/correccion-remesa`)).body;
  assert.equal(d.remesa, v.remesa.numero); assert.equal(d.citaCargue.hora, en(5).hora);
  assert.deepEqual(d.sedes.map(x => [x.sede, x.actual]), [['1', true], ['2', false]], 'solo sedes del mismo municipio');
  const nueva = en(8);
  const r = await corregir(v, { cambio: 'citaCargue', motivo: '2', ...nueva });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.ok, true, JSON.stringify(r.body)); assert.ok(r.body.radicado);
  const x = sim.estado.remesas.get(`${NIT}|${v.remesa.numero}`);
  assert.deepEqual([x.FECHACITAPACTADACARGUE, x.HORACITAPACTADACARGUE], [ddmm(nueva.fecha), nueva.hora]);
  const t = await M.TransaccionRndc.findOne({ empresa: empresa._id, viaje: v._id, proceso: 38 }).lean();
  for (const p of [/<procesoid>38<\/procesoid>/, /<CODIGOCAMBIO>1</, /<MOTIVOCAMBIO>2</, new RegExp(`<HORACITAPACTADACARGUENUEVO>${nueva.hora}<`)]) assert.match(t.solicitud, p);
  const f = await leer(v);
  assert.equal(f.estado, 'manifestado'); assert.equal(f.enviandoRndc, null); assert.equal(f.correccionesRemesa.length, 1);
  assert.equal((await M.Auditoria.countDocuments({ empresa: empresa._id, accion: 'rndc_corregir_remesa', entidadId: String(v._id) })), 1);
  assert.deepEqual((await propuestaViaje(empresa._id, v._id)).citaCargue, nueva);
  const otra = (await s.ops.get(`/api/rndc/viajes/${v._id}/correccion-remesa`)).body;
  assert.deepEqual(otra.citaCargue, nueva); assert.equal(otra.historial.length, 1);
});

test('Corregir: cita de descargue y sede del mismo municipio; otra ciudad no', async () => {
  const v = await abierto();
  const nueva = en(22);
  assert.equal((await corregir(v, { cambio: 'citaDescargue', motivo: '1', ...nueva })).body.ok, true);
  assert.equal(sim.estado.remesas.get(`${NIT}|${v.remesa.numero}`).HORACITAPACTADADESCARGUEREMESA, nueva.hora);
  const lejos = await corregir(v, { cambio: 'sedeDescargue', sede: sedes.lejos });
  assert.equal(lejos.status, 422); assert.match(lejos.body.error, /anular la remesa/);
  assert.equal((await corregir(v, { cambio: 'sedeDescargue', sede: sedes.uno })).status, 422, 'la misma sede');
  const r = await corregir(v, { cambio: 'sedeDescargue', sede: sedes.dos });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  const f = await leer(v);
  assert.equal(f.destinatario.sede, '2');
  assert.equal((await cargarViaje(empresa._id, v._id)).v.destinatarioRemesa.sede, '2', 'los PDF y el cumplido toman la sede corregida');
  assert.deepEqual(await enviados(v), [38, 38]);
});

test('Corregir: no se envía si la cita no es válida, falta el motivo, está cumplida o tiene factura', async () => {
  const v = await abierto();
  assert.equal((await corregir(v, { cambio: 'citaCargue', motivo: '1', ...en(0.5) })).status, 422);
  assert.equal((await corregir(v, { cambio: 'citaDescargue', motivo: '1', ...en(30) })).status, 422);
  assert.equal((await corregir(v, { cambio: 'citaCargue', ...en(8) })).status, 422, 'sin motivo');
  assert.equal((await corregir(v, { cambio: 'cantidad' })).status, 400);
  // Cumplida en el portal sin que la plataforma lo sepa
  sim.cumplir(`CR|${NIT}|${v.remesa.numero}`);
  const c = await corregir(v, { cambio: 'citaCargue', motivo: '1', ...en(8) });
  assert.equal(c.status, 409); assert.match(c.body.error, /cumplida en el RNDC/);
  assert.deepEqual(await enviados(v), []);
  const w = await abierto({ cumplido: 'remesa' });
  assert.equal((await corregir(w, { cambio: 'citaCargue', motivo: '1', ...en(8) })).status, 409);
  const z = await abierto();
  await M.FacturaRemesaRndc.create({ empresa: empresa._id, remesa: z.remesa.numero, factura: 'FV9', sinFactura: false, vigente: true });
  const q = await corregir(z, { cambio: 'citaCargue', motivo: '1', ...en(8) });
  assert.equal(q.status, 409); assert.match(q.body.error, /FV9/);
});

test('Corregir: si el RNDC rechaza, el viaje no cambia; si responde con error interno, se confirma por consulta', async () => {
  const v = await abierto();
  sim.estado.fallas.set(38, { rechazo: 'Error REC010: no permitido' });
  const r = await corregir(v, { cambio: 'sedeDescargue', sede: sedes.dos });
  assert.equal(r.body.ok, false); assert.match(r.body.mensaje, /REC010/);
  assert.equal((await leer(v)).correccionesRemesa?.length || 0, 0);
  sim.estado.fallas.set(38, { dudoso: 'Paso7 Expidiendo' });
  const d = await corregir(v, { cambio: 'sedeDescargue', sede: sedes.dos });
  sim.estado.fallas.clear();
  assert.equal(d.body.ok, true, JSON.stringify(d.body)); assert.match(d.body.mensaje, /confirmado por consulta/);
  assert.equal((await leer(v)).destinatario.sede, '2');
});

test('Anulación guiada completa: 29 → 28 → 32 → 9', async () => {
  const v = await abierto({ cumplido: 'ambos' });
  const e = await estadoDe(v);
  assert.equal(e.status, 200, JSON.stringify(e.body)); assert.equal(e.body.bloqueo, '');
  assert.deepEqual(e.body.caminos.todo.map(p => p.proceso), [29, 28, 32, 9]);
  assert.deepEqual(e.body.caminos.reversar.map(p => p.proceso), [29, 28]);
  assert.equal(e.body.tope.porcentaje, 30); assert.deepEqual(await enviados(v), [], 'consultar no anula');
  const falta = await guiada(v, { ...TODO, motivoRemesa: '' });
  assert.equal(falta.status, 400); assert.match(falta.body.error, /remesa/); assert.deepEqual(await enviados(v), []);
  assert.equal((await guiada(v, { ...TODO, observaciones: '' })).status, 400, 'observación obligatoria');
  const r = await guiada(v, TODO);
  assert.equal(r.body.ok, true, JSON.stringify(r.body)); assert.deepEqual(pasos(r), [[29, 'hecho'], [28, 'hecho'], [32, 'hecho'], [9, 'hecho']]);
  assert.deepEqual(await enviados(v), [29, 28, 32, 9]);
  const f = await leer(v);
  assert.equal(f.estado, 'registrado');
  for (const d of ['cumplidoManifiesto', 'cumplidoRemesa', 'manifiesto', 'remesa']) { assert.equal(f[d].estado, 'anulado', d); assert.ok(f[d].anuladoEn); }
  assert.deepEqual([f.anuladoBase.manifiesto, f.anuladoBase.remesa], [v.manifiesto.numero, v.remesa.numero]);
  assert.equal(await M.Auditoria.countDocuments({ empresa: empresa._id, accion: 'rndc_anular', entidadId: String(v._id) }), 4);
  assert.equal((await guiada(v, TODO)).status, 409, 'ya no queda nada por anular');
});

test('Reversar el cumplido: el viaje vuelve a Manifestado y la tarea automática no lo vuelve a cumplir', async () => {
  const v = await abierto({ cumplido: 'ambos' });
  await M.FacturaRemesaRndc.create({ empresa: empresa._id, remesa: v.remesa.numero, factura: '', sinFactura: true, vigente: true });
  const viejos = ['CR', 'CM'].map(k => { const id = `${k}|${NIT}|${k === 'CR' ? v.remesa.numero : v.manifiesto.numero}`; return [id, sim.estado.datosCumplido.get(id)]; });
  const r = await guiada(v, { camino: 'reversar', motivoCumplido: 'O' });
  assert.equal(r.body.ok, true, JSON.stringify(r.body)); assert.equal(r.body.estado, 'manifestado'); assert.deepEqual(await enviados(v), [29, 28]);
  let f = await leer(v);
  assert.equal(f.manifiesto.estado, 'aceptado'); assert.equal(f.remesa.estado, 'aceptado'); assert.equal(f.consultaCumplido.resultado, 'pendiente');
  assert.equal((await M.FacturaRemesaRndc.findOne({ empresa: empresa._id, remesa: v.remesa.numero }).lean()).vigente, false);
  // El RNDC devuelve todavía el cumplido anulado en la consulta por fechas, incluso después de un intento de cumplir rechazado
  for (const [k, d] of viejos) { sim.estado.cumplidos.add(k); sim.estado.datosCumplido.set(k, d); }
  const verificar = () => s.ops.post(`/api/rndc/viajes/${v._id}/verificar-cumplido`, { clave: 'x' });
  await verificar(); assert.equal((await leer(v)).estado, 'manifestado');
  await M.Viaje.updateOne({ empresa: empresa._id, _id: v._id }, { $set: { cumplidoRemesa: { estado: 'rechazado' }, cumplidoManifiesto: { estado: 'rechazado' } } });
  await verificar(); assert.equal((await leer(v)).estado, 'manifestado');
  await claveRndc.guardar(empresa._id, 'F5@1', 'x', { _id: null, nombre: 'Prueba' });
  await S.sincronizar(empresa._id); assert.equal((await leer(v)).estado, 'manifestado', 'la tarea automática no pisa el reverso');
  await claveRndc.quitar?.(empresa._id);
  // Un cumplido nuevo sí se detecta
  for (const [k] of viejos) sim.estado.datosCumplido.delete(k);
  sim.cumplir(viejos[0][0]); sim.cumplir(viejos[1][0]);
  await verificar(); f = await leer(v);
  assert.equal(f.estado, 'cumplido'); assert.ok(Number(f.cumplidoManifiesto.radicado) > Number(viejos[1][1].ingresoid));
});

test('Con factura electrónica registrada no se anula nada', async () => {
  const v = await abierto();
  await cumplirLocal(v, 'ambos', { FACTURAELECTRONICA: 'FV77' });
  const e = (await estadoDe(v)).body;
  assert.equal(e.factura, 'FV77'); assert.match(e.bloqueo, /proceso 96/);
  for (const camino of ['reversar', 'todo']) { const r = await guiada(v, { ...TODO, camino }); assert.equal(r.status, 409); assert.match(r.body.error, /FV77/); }
  const suelta = await s.ops.post(`/api/rndc/viajes/${v._id}/anular`, { clave: 'x', documento: 'cumplidoManifiesto', motivo: 'D', observaciones: 'Prueba' });
  assert.equal(suelta.status, 409); assert.match(suelta.body.error, /FV77/);
  assert.deepEqual(await enviados(v), []); assert.equal((await leer(v)).estado, 'cumplido');
});

test('Falla a mitad de cadena: se detiene, guarda lo hecho y continúa desde ahí', async () => {
  const v = await abierto({ cumplido: 'ambos' });
  sim.estado.fallas.set(32, { rechazo: 'Error ANM099: servicio en mantenimiento' });
  const r = await guiada(v, TODO);
  sim.estado.fallas.clear();
  assert.equal(r.body.ok, false); assert.match(r.body.mensaje, /ANM099/);
  assert.deepEqual(pasos(r), [[29, 'hecho'], [28, 'hecho'], [32, 'fallo'], [9, 'pendiente']]);
  let f = await leer(v);
  assert.deepEqual([f.estado, f.cumplidoManifiesto.estado, f.manifiesto.estado, f.enviandoRndc], ['manifestado', 'anulado', 'aceptado', null]);
  assert.deepEqual((await estadoDe(v)).body.caminos.todo.map(p => p.proceso), [32, 9]);
  const c = await guiada(v, TODO);
  assert.equal(c.body.ok, true, JSON.stringify(c.body)); assert.deepEqual(await enviados(v), [29, 28, 32, 32, 9]);
  f = await leer(v); assert.equal(f.estado, 'registrado');
});

test('Respuesta dudosa del RNDC: se confirma por consulta antes de seguir', async () => {
  const v = await abierto({ cumplido: 'ambos' });
  sim.estado.fallas.set(29, { dudoso: 'Paso3 Expidiendo' });
  const r = await guiada(v, { camino: 'reversar', motivoCumplido: 'D' });
  sim.estado.fallas.clear();
  assert.equal(r.body.ok, true, JSON.stringify(r.body)); assert.match(r.body.pasos[0].mensaje, /confirmada por consulta/);
  assert.equal((await leer(v)).estado, 'manifestado');
});

test('Cumplido en el portal que la plataforma no conocía: también se reversa', async () => {
  const v = await abierto();
  sim.cumplir(`CR|${NIT}|${v.remesa.numero}`); sim.cumplir(`CM|${NIT}|${v.manifiesto.numero}`);
  assert.equal((await s.ops.get(`/api/viajes/${v._id}`)).body.estado, 'manifestado');
  const r = await guiada(v, TODO);
  assert.equal(r.body.ok, true, JSON.stringify(r.body)); assert.deepEqual(await enviados(v), [29, 28, 32, 9]);
});

test('Lo que ya se anuló en el portal no se envía otra vez; sin rastro en el RNDC no se anula nada', async () => {
  const v = await abierto({ cumplido: 'ambos' });
  sim.estado.cumplidos.delete(`CM|${NIT}|${v.manifiesto.numero}`);
  const r = await guiada(v, TODO);
  assert.equal(r.body.ok, true, JSON.stringify(r.body)); assert.deepEqual(pasos(r)[0], [29, 'yaEstaba']); assert.deepEqual(await enviados(v), [28, 32, 9]);
  const w = await abierto(); sim.estado.manifiestos.delete(`${NIT}|${w.manifiesto.numero}`);
  const e = await estadoDe(w);
  assert.equal(e.status, 409); assert.match(e.body.error, /ni su anulación/); assert.equal((await guiada(w, TODO)).status, 409); assert.deepEqual(await enviados(w), []);
});

test('Anulación suelta y por lote: respetan el orden', async () => {
  const suelta = (v, documento, motivo = 'D') => s.ops.post(`/api/rndc/viajes/${v._id}/anular`, { clave: 'x', documento, motivo, observaciones: 'Prueba' });
  const v = await abierto({ cumplido: 'ambos' });
  for (const d of ['cumplidoRemesa', 'manifiesto', 'remesa']) { const r = await suelta(v, d); assert.equal(r.status, 409, d); assert.match(r.body.error, /cumplido del manifiesto/); }
  assert.equal((await suelta(v, 'cumplidoManifiesto')).body.ok, true);
  const r = await suelta(v, 'manifiesto'); assert.equal(r.status, 409); assert.match(r.body.error, /cumplido de la remesa/);
  const lote = await s.ops.post('/api/rndc/anular-lote', { clave: 'x', viajes: [String(v._id)], documento: 'manifiesto', motivo: 'D', observaciones: 'Prueba' });
  assert.equal(lote.body[0].ok, false); assert.match(JSON.stringify(lote.body[0]), /cumplido de la remesa/);
  assert.deepEqual(await enviados(v), [29]);
});

test('El RNDC no responde: no se anula ni se corrige nada', async () => {
  const v = await abierto({ cumplido: 'ambos' }); const w = await abierto();
  const url = process.env.RNDC_SIMULADOR_URL;
  const { env } = await import('../src/config/env.js');
  const clave = Object.keys(env.rndc).find(k => env.rndc[k] === url);
  assert.ok(clave, 'la dirección del simulador está en la configuración');
  env.rndc[clave] = 'http://127.0.0.1:9/soap';
  try {
    for (const r of [await estadoDe(v), await guiada(v, TODO)]) { assert.equal(r.status, 502, JSON.stringify(r.body)); assert.match(r.body.error, /No se anuló nada/); }
    const c = await corregir(w, { cambio: 'citaCargue', motivo: '1', ...en(8) }); assert.equal(c.status, 502); assert.match(c.body.error, /No se corrigió nada/);
  } finally { env.rndc[clave] = url; }
  assert.deepEqual(await enviados(v), []); assert.equal((await leer(v)).estado, 'cumplido'); assert.equal((await leer(v)).enviandoRndc, null);
});

test('Anulación: avisa cuando el titular ya no puede rechazar el cumplido, sin bloquear', async () => {
  const v = await abierto({ cumplido: 'ambos' }); const k = `CM|${NIT}|${v.manifiesto.numero}`;
  const con = async (dias) => { const c = new Date(Date.now() - 5 * 3600e3 - dias * 86400e3).toISOString();
    sim.cumplir(k, { fechaing: `${c.slice(8, 10)}/${c.slice(5, 7)}/${c.slice(0, 4)} 08:00:00` }); return (await estadoDe(v)).body; };
  const tacito = (e) => e.avisos.filter(a => /da por aceptado/.test(a)).length;
  assert.equal(tacito(await con(0)), 0); assert.equal(tacito(await con(1)), 0, 'el día siguiente todavía puede');
  const e = await con(2); assert.equal(tacito(e), 1, JSON.stringify(e.avisos)); assert.ok(e.caminos.todo.length, 'se puede intentar');
});
