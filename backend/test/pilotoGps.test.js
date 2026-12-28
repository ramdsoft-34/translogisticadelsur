// Ajustes de prevención (tipo «U» y aceptación del cumplido) y piloto GPS (procesos 60, 46 y 68, solo simulador).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'prueba-secreta-de-mas-de-32-caracteres-000';
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/tls_test') + '_gps';
process.env.CORREO_TRANSPORTE = 'memoria';
process.env.RNDC_PERMITIR_PRODUCCION = 'true';                      // el candado debe funcionar aunque el servidor permita producción
process.env.RNDC_PERMITIR_PRUEBAS = 'true';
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
const { urlsAmbiente } = await import('../src/services/rndc/cliente.js');
const { problemaTipoUrbano, valoresManifiesto } = await import('../src/services/rndc/documentos.js');
const { cierreAceptacion } = await import('../src/services/rndc/anulacion.js');
const { detectarVisita, permanencias } = await import('../src/services/rastreo/visitas.js');
const { responderMonitoreo } = await import('../src/services/rndc/simuladorGps.js');

const H = 3600000; const MIN = 60000; const CLAVE = 'ClavePrueba-Larga-1'; const app = crearApp(); const s = {};
let empresa; let cliente; let conductor; let n = 0;
const con = (token) => Object.fromEntries(['get', 'post', 'put'].map(m => [m, (u, b) => { const q = request(app)[m](u).set('Authorization', `Bearer ${token}`); return b ? q.send(b) : q; }]));
const local = (f) => { const c = new Date(new Date(f).getTime() - 5 * H).toISOString(); return { fecha: c.slice(0, 10), hora: c.slice(11, 16) }; };
const ddmm = (f) => local(f).fecha.split('-').reverse().join('/');
const minuto = (ms) => new Date(Math.floor(ms / MIN) * MIN);
const PASTO = { lat: 1.2136, lng: -77.2811 }; const TUMACO = { lat: 1.8, lng: -78.76 }; const LEJOS = { lat: 1.5, lng: -78 };
// Puntos cada 5 minutos en un lugar
const quieto = (c, desde, hasta) => { const p = []; for (let t = +desde; t <= +hasta; t += 5 * MIN) p.push({ ...c, velocidad: 0, hora: new Date(t) }); return p; };

before(async () => {
  await conectar(process.env.MONGODB_URI); await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(M).filter(x => x?.syncIndexes).map(m => m.syncIndexes()));
  empresa = await M.Empresa.create({ nombre: 'Transportes GPS', nit: '900444777', dv: '1', rndc: { ambiente: 'PRODUCCION', usuario: 'G@1', codOrigen: '52001000', aplicarFopat: true } });
  cliente = await M.Cliente.create({ empresa: empresa._id, nombre: 'Cliente', tipoId: 'N', nit: '890111222', dv: '', sedeRemitente: '1' });
  for (const [codigo, mun] of [['1', '52001000'], ['2', '52835000'], ['3', '52001001']]) await M.Tercero.create({ empresa: empresa._id, tipoId: 'N', numId: '890111222', nombres: 'CLIENTE', sede: { codigo, nombre: `SEDE ${codigo}` }, codMunicipio: mun, direccion: 'CL 1' });
  conductor = await M.Tercero.create({ empresa: empresa._id, tipoId: 'C', numId: '12345678', nombres: 'PEDRO', apellido1: 'PEREZ', roles: ['conductor'] });
  const hash = await bcrypt.hash(CLAVE, 10);
  for (const [k, rol] of [['admin', 'admin'], ['ops', 'manifiestos'], ['conta', 'contabilidad']]) {
    await M.Usuario.create({ nombre: k, email: `${k}@gps.test`, rol, empresa: empresa._id, passwordHash: hash });
    s[k] = con((await request(app).post('/api/auth/login').send({ email: `${k}@gps.test`, password: CLAVE })).body.token);
  }
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); sim.servidor.close(); });

test('Tipo U: solo dentro del mismo municipio; corregido a G lleva FOPAT', () => {
  assert.match(problemaTipoUrbano('U', '52001000', '52356000'), /mismo municipio/);
  for (const x of [['U', '52001000', '52001001'], ['G', '52001000', '52356000'], ['D', '52001000', '52356000'], ['U', '', '52356000']]) assert.equal(problemaTipoUrbano(...x), '');
  const emp = { rndc: { aplicarFopat: true } }; const v = { codOrigen: '52001000', codDestino: '52356000', flete: 1000000, tarifaRef: { operacion: 'U' } };
  assert.equal(valoresManifiesto(emp, v, { pbv: 12000 }).fopat, 1000);
  assert.equal(valoresManifiesto(emp, { ...v, codDestino: '52001000' }, { pbv: 12000 }).fopat, 0);
});

test('Tipo U: se bloquea en la vista previa, la revisión, las correcciones y los destinos', async () => {
  const mal = await M.Tarifa.create({ empresa: empresa._id, cliente: cliente._id, destino: 'TUMACO', codMunicipio: '52835000', operacion: 'U' });
  const v = await M.Viaje.create({ empresa: empresa._id, numero: ++n, fecha: new Date(), cliente: cliente._id, tarifaRef: mal._id, destino: 'TUMACO', codOrigen: '52001000', codDestino: '52835000', placa: 'AAA111', conductor: conductor._id, flete: 1000000, pesoKg: 1000 });
  const previa = async () => (await s.ops.get(`/api/rndc/viajes/${v._id}/vista-previa`)).body;
  const { vistaPrevia, despachar } = await import('../src/services/rndc/operaciones.js');
  assert.ok((await vistaPrevia(empresa._id, v._id)).manifiesto.problemas.some(x => /mismo municipio/.test(x)));
  const antes = await M.TransaccionRndc.countDocuments({ empresa: empresa._id });
  await assert.rejects(despachar(empresa._id, v._id, 'x', null), (e) => e.status === 422 && /General/.test(e.detalles[0]));
  assert.equal(await M.TransaccionRndc.countDocuments({ empresa: empresa._id }), antes, 'no se envió ni la remesa');
  const rev = (await s.ops.get(`/api/rndc/viajes/${v._id}/revision`)).body;
  assert.equal(rev.hallazgos.filter(h => /municipal o urbano/i.test(h.titulo + h.detalle)).length, 1, 'se explica una sola vez');
  assert.equal(rev.hallazgos.find(h => h.codigo === 'MAN092').correccion.valor, 'G');
  const corregir = (valor) => s.ops.post(`/api/rndc/viajes/${v._id}/aplicar-correccion`, { documento: 'manifiesto', variable: 'CODOPERACIONTRANSPORTE', valor });
  assert.equal((await corregir('U')).status, 422);
  assert.equal((await corregir('G')).status, 200);
  assert.deepEqual((await vistaPrevia(empresa._id, v._id)).manifiesto.problemas.filter(x => /mismo municipio/.test(x)), []);
  const r = await s.ops.put(`/api/rndc/viajes/${v._id}/datos`, { ajustes: { manifiesto: { CODOPERACIONTRANSPORTE: 'U' } } });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal((await s.ops.put(`/api/rndc/viajes/${v._id}/datos`, { ajustes: { manifiesto: { CODOPERACIONTRANSPORTE: 'D' } } })).status, 200);
  void previa;
  // Destinos del cliente y tipo por defecto
  const t = { cliente: String(cliente._id), destino: 'IPIALES', codMunicipio: '52356000' };
  const crear = await s.admin.post('/api/maestros/tarifas', { ...t, operacion: 'U' });
  assert.equal(crear.status, 400); assert.match(crear.body.error || crear.body.mensaje, /General/);
  assert.equal((await s.admin.post('/api/maestros/tarifas', { ...t, operacion: 'G' })).status, 201);
  assert.equal((await s.admin.post('/api/maestros/tarifas', { ...t, destino: 'CATAMBUCO', codMunicipio: '52001001', operacion: 'U' })).status, 201);
  assert.equal((await s.admin.put(`/api/maestros/tarifas/${mal._id}`, { tarifaCliente: 5 })).status, 400);
  assert.equal((await s.admin.put(`/api/maestros/tarifas/${mal._id}`, { activo: false })).status, 200, 'desactivarla sí se puede');
  assert.equal((await s.admin.put('/api/rndc/config', { operacion: 'U' })).status, 400);
});

test('Cumplido: el plazo del titular cierra al final del día siguiente, hora de Colombia', () => {
  assert.equal(cierreAceptacion(new Date('2026-12-28T15:00:00Z')).toISOString(), '2026-12-30T05:00:00.000Z');
  assert.equal(cierreAceptacion(new Date('2026-12-29T03:00:00Z')).toISOString(), '2026-12-30T05:00:00.000Z', '10 p. m. del 28 en Colombia sigue siendo 28');
  assert.equal(cierreAceptacion(null), null);
});

test('Llegada y salida: pasar por el frente no cuenta, una vuelta corta no corta la visita y lo que no se vio se dice', () => {
  const t0 = Date.parse('2026-12-28T13:00:00Z'); const c = { ...PASTO, radio: 250 }; const a = (min) => t0 + min * MIN;
  const lejos = (m1, m2) => quieto(LEJOS, a(m1), a(m2));
  let d = detectarVisita([...lejos(0, 10), ...quieto(PASTO, a(15), a(75)), ...lejos(80, 120)], c);
  assert.deepEqual([d.llegada.getTime(), d.salida.getTime(), d.minutos, d.avisos], [a(15), a(80), 65, []]);
  assert.equal(detectarVisita([...lejos(0, 10), { ...PASTO, hora: new Date(a(12)) }, ...lejos(14, 60)], c), null);
  d = detectarVisita([...lejos(0, 10), ...quieto(PASTO, a(15), a(40)), ...lejos(45, 50), ...quieto(PASTO, a(55), a(90)), ...lejos(95, 130)], c);
  assert.equal(d.salida.getTime(), a(95));
  d = detectarVisita(quieto(PASTO, a(0), a(30)), c, { activo: true });
  assert.equal(d.salida, null); assert.equal(d.dentro, true); assert.match(d.avisos[0], /empezó con el vehículo ya en el sitio/);
  assert.match(detectarVisita([...lejos(0, 5), ...quieto(PASTO, a(10), a(30))], c).avisos[0], /terminó con el vehículo en el sitio/);
  assert.match(detectarVisita([...lejos(0, 5), ...quieto(PASTO, a(60), a(80)), ...lejos(140, 160)], c).avisos.join(' '), /55 minutos sin señal.*60 minutos sin señal/);
  assert.equal(detectarVisita([...quieto(PASTO, a(0), a(30)), ...lejos(35, 200)], c, { despuesDe: new Date(a(35)) }), null);
  assert.deepEqual(permanencias([...lejos(0, 5), ...quieto(PASTO, a(10), a(50)), ...quieto(TUMACO, a(300), a(305))]).map(p => [p.lat, p.minutos]), [[PASTO.lat, 40]], 'un camión totalmente quieto también cuenta');
  assert.equal(detectarVisita([], c), null); assert.equal(detectarVisita(quieto(PASTO, a(0), a(30)), {}), null);
});

test('Simulador: reglas de la guía para los procesos 60 y 46', () => {
  const ahora = new Date('2026-12-28T15:00:00Z'); const cita = (h) => new Date(ahora - h * H);
  const m = (h = 5) => ({ placa: 'AAA111', tipo: 'G', citas: { 1: cita(h), 2: cita(h) } });
  const v = (llego, salio, x = {}) => ({ INGRESOIDMANIFIESTO: '1', NUMPLACA: 'AAA111', CODPUNTOCONTROL: '1', FECHALLEGADA: ddmm(cita(llego)), HORALLEGADA: local(cita(llego)).hora, ...(salio === null ? {} : { FECHASALIDA: ddmm(cita(salio)), HORASALIDA: local(cita(salio)).hora }), ...x });
  const r60 = (vars, ctx = {}) => responderMonitoreo(60, vars, { manifiesto: m(), ...ctx }, ahora).error || 'ok';
  assert.equal(r60(v(4, 2)), 'ok'); assert.match(r60(v(73, 70)), /72 horas vencidas/); assert.match(r60(v(2, 4)), /después de la llegada/); assert.match(r60(v(4, null)), /salida/);
  assert.equal(r60(v(80, null, { SINSALIDA: 'S' })), 'ok'); assert.match(r60(v(4, null, { SINSALIDA: 'S' })), /72 horas/);
  assert.match(r60(v(4, 2, { INGRESOIDMANIFIESTO: '' })), /RMM020/); assert.match(r60(v(4, 2), { manifiesto: { ...m(), tipo: 'U' } }), /urbano/); assert.match(r60(v(4, 2), { manifiesto: { ...m(), anulado: true } }), /ANULADO/);
  assert.match(r60(v(4, 2), { registros: [{ proceso: 60, radicado: '9', variables: v(4, 2) }] }), /DUPLICADO:9/);
  const r46 = (nov, horas, registros = []) => responderMonitoreo(46, { INGRESOIDMANIFIESTO: '1', NUMPLACA: 'AAA111', CODNOVEDAD: String(nov), ...([1, 6].includes(nov) ? { CODPUNTOCONTROL: '1' } : {}) }, { manifiesto: m(horas), registros }, ahora).error || 'ok';
  assert.equal(r46(1, 24.5), 'ok'); assert.match(r46(1, 23), /24 y 25/); assert.match(r46(1, 26), /24 y 25/); assert.equal(r46(4, 30), 'ok'); assert.match(r46(4, 37), /36 horas/);
  assert.match(r46(3, 5, [{ proceso: 46, radicado: '8', variables: { INGRESOIDMANIFIESTO: '1', CODNOVEDAD: '2' } }]), /DUPLICADO:8/);
});

test('Candado: los procesos del piloto no salen a los ambientes oficiales', () => {
  for (const ambiente of ['PRODUCCION', 'PRUEBAS']) for (const proceso of [46, 60, 68]) assert.throws(() => urlsAmbiente(ambiente, { tipo: 1, proceso }), /piloto/);
  assert.ok(urlsAmbiente('PRODUCCION', { tipo: 1, proceso: 3 }).length);
});

test('Piloto completo en una empresa en PRODUCCION: ubicar, detectar, confirmar, duplicado, anular y repetir, sin tocar la red', async () => {
  const llegaC = minuto(Date.now() - 20 * H); const saleC = new Date(+llegaC + 65 * MIN); const llegaD = new Date(+llegaC + 8 * H); const saleD = new Date(+llegaD + 65 * MIN);
  const puntos = [...quieto(LEJOS, +llegaC - 10 * MIN, +llegaC - 5 * MIN), ...quieto(PASTO, llegaC, +llegaC + 60 * MIN), ...quieto(LEJOS, saleC, +llegaD - 5 * MIN), ...quieto(TUMACO, llegaD, +llegaD + 60 * MIN), ...quieto(LEJOS, saleD, +saleD + 30 * MIN)];
  const doc = (numero, radicado) => ({ numero, radicado, estado: 'aceptado', fecha: new Date() });
  const v = await M.Viaje.create({ empresa: empresa._id, numero: ++n, fecha: new Date(), cliente: cliente._id, destino: 'TUMACO', placa: 'AAA111', estado: 'manifestado', remesa: doc('R9', '509'), manifiesto: doc('M9', '609'), rastreo: { externoId: 'x1', activo: false, estado: 'finalizado' } });
  await M.RecorridoRastreo.create({ empresa: empresa._id, viaje: v._id, puntos: puntos.map(p => [p.lat, p.lng, 0, +p.hora]) });
  const vars = { CONSECUTIVOREMESA: 'R9', CODTIPOIDREMITENTE: 'N', NUMIDREMITENTE: '890111222', CODSEDEREMITENTE: '1', CODTIPOIDDESTINATARIO: 'N', NUMIDDESTINATARIO: '890111222', CODSEDEDESTINATARIO: '2',
    FECHACITAPACTADACARGUE: ddmm(+llegaC + 15 * MIN), HORACITAPACTADACARGUE: local(+llegaC + 15 * MIN).hora, FECHACITAPACTADADESCARGUE: ddmm(llegaD), HORACITAPACTADADESCARGUEREMESA: local(llegaD).hora };
  const tx = (proceso, x) => M.TransaccionRndc.create({ empresa: empresa._id, viaje: v._id, tipo: 1, proceso, ok: true, ambiente: 'PRODUCCION', solicitud: `<root><variables>${Object.entries(x).map(([k, y]) => `<${k}>${y}</${k}>`).join('')}</variables></root>` });
  await tx(3, vars); await tx(4, { CODOPERACIONTRANSPORTE: 'G' });
  const intacto = async () => JSON.stringify([await M.Viaje.findOne({ empresa: empresa._id, _id: v._id }).lean(), await M.TransaccionRndc.countDocuments({ empresa: empresa._id })]);
  const antes = await intacto(); const red = globalThis.fetch; let llamadas = 0; globalThis.fetch = (...a) => { llamadas += 1; return red(...a); };
  try {
    const base = `/api/rndc/piloto-gps/viajes/${v._id}`;
    assert.equal((await s.conta.get('/api/rndc/piloto-gps')).status, 403); assert.equal((await s.conta.get(base)).status, 403);
    assert.equal((await s.ops.get('/api/rndc/piloto-gps')).body.viajes.length, 1);
    let d = (await s.ops.get(base)).body;
    assert.deepEqual(d.puntos.map(p => [p.ubicacion, p.detectado]), [[null, null], [null, null]]);
    const hora = (f) => local(f);
    assert.equal((await s.ops.post(`${base}/registro`, { punto: 1, llegada: hora(llegaC), salida: hora(saleC) })).status, 409, 'sin ubicación no se confirma');
    assert.equal((await s.ops.put(`${base}/ubicacion`, { punto: 1, lat: -77.2, lng: 1.2 })).status, 400, 'latitud y longitud cambiadas');
    await s.ops.put(`${base}/ubicacion`, { punto: 1, ...PASTO }); d = (await s.ops.put(`${base}/ubicacion`, { punto: 2, ...TUMACO })).body;
    assert.deepEqual(d.puntos.map(p => [p.detectado.llegada, p.detectado.salida]), [[hora(llegaC), hora(saleC)], [hora(llegaD), hora(saleD)]]);
    assert.equal(d.puntos[0].detectado.frenteACita, -15);
    const enviar = (p, a, b) => s.ops.post(`${base}/registro`, { punto: p, llegada: hora(a), salida: hora(b) });
    let r = (await enviar(1, llegaC, saleC)).body; assert.equal(r.ok, true, JSON.stringify(r));
    r = (await enviar(2, llegaD, +saleD + 5 * MIN)).body; assert.equal(r.ok, true, JSON.stringify(r));
    const g = await M.PilotoGps.find({ empresa: empresa._id }).sort({ _id: 1 }).lean();
    assert.deepEqual(g.map(x => [x.punto, x.corregido]), [[1, false], [2, true]]);
    assert.deepEqual([g[0].variables.NUMIDGPS, g[0].variables.INGRESOIDMANIFIESTO, g[0].variables.LATITUD, g[0].variables.CODPUNTOCONTROL], ['9004447771', '609', '1.213600', '1']);
    assert.match((await enviar(1, llegaC, saleC)).body.mensaje, /^SIMULADOR: DUPLICADO/);
    assert.equal((await s.ops.post(`${base}/registros/${g[0]._id}/anular`, { motivo: 'Repetir la prueba' })).body.ok, true);
    assert.equal((await enviar(1, llegaC, saleC)).body.ok, true, 'anulado, se puede repetir');
    assert.equal(await M.PilotoGps.countDocuments({ empresa: empresa._id }), 4, 'nada se borra');
    assert.equal((await s.ops.post(`${base}/novedad`, { novedad: 6 })).status, 422);
    assert.equal((await s.ops.post(`${base}/novedad`, { novedad: 4 })).body.ok, true); assert.match((await s.ops.post(`${base}/novedad`, { novedad: 2 })).body.mensaje, /DUPLICADO/);
    assert.equal(llamadas, 0, 'el piloto no usa la red'); assert.equal(await intacto(), antes, 'el viaje y el historial del RNDC quedan igual');
    await tx(4, { CODOPERACIONTRANSPORTE: 'U' });
    assert.equal((await s.ops.get(base)).body.urbano, true); assert.equal((await enviar(1, llegaC, saleC)).status, 409);
  } finally { globalThis.fetch = red; }
});
