// Contabilidad y RNDC: bloqueo del pago sin cumplir, FOPAT del vehículo marcado, factura en Cumplidos y cruce de valores.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'prueba-secreta-de-mas-de-32-caracteres-000';
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/tls_test') + '_crnd';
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
const { motivoSinCumplir } = await import('../src/services/gestion/controlPago.js');
const { cruzar } = await import('../src/services/gestion/cruceFinanciero.js');
const { completarValores } = await import('../src/services/rndc/valoresRndc.js');
const { fopat, pbvParaFopat } = await import('../src/services/gestion/liquidacionConductor.js');

const CLAVE = 'ClavePrueba-Larga-1'; const NIT = '9005556667'; const app = crearApp();
const s = {}; let empresa; let otra; let cliente; let conductor; let n = 0;
const con = (token) => Object.fromEntries(['get', 'post', 'put'].map(m => [m, (u, b) => { const q = request(app)[m](u).set('Authorization', `Bearer ${token}`); return b ? q.send(b) : q; }]));
const hace = (d) => new Date(Date.now() - d * 86400000);
const ddmm = (f) => { const t = f.toISOString(); return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)} 09:30:00`; };
const acept = (numero, radicado, dias = 5) => ({ numero, radicado, estado: 'aceptado', fecha: hace(dias) });

// Viaje con remesa y manifiesto aceptados; con `cumplido`, también cumplido aquí y en el RNDC
async function viaje({ cumplido = false, flete = 1000000, anticipo = 300000, enRndc = {}, enCumplido = {}, ...extra } = {}) {
  n += 1; const N = n;
  const v = await M.Viaje.create({ empresa: empresa._id, numero: N, fecha: hace(6), cliente: cliente._id, conductor: conductor._id, destino: 'TUMACO', placa: 'CRN100', flete, anticipo, saldo: flete - anticipo,
    estado: cumplido ? 'cumplido' : 'manifestado', remesa: acept(`R${N}`, `50${N}`), manifiesto: acept(`M${N}`, `60${N}`),
    ...(cumplido ? { cumplidoRemesa: acept(`R${N}`, `70${N}`, 2), cumplidoManifiesto: { ...acept(`M${N}`, `80${N}`, 2), origen: 'portal' } } : {}), ...extra });
  sim.estado.manifiestos.set(`${NIT}|M${N}`, { NUMNITEMPRESATRANSPORTE: NIT, NUMMANIFIESTOCARGA: `M${N}`, remesas: [`R${N}`], ingresoid: `60${N}`, fechaing: ddmm(hace(5)), VALORFLETEPACTADOVIAJE: String(flete),
    VALORANTICIPOMANIFIESTO: String(anticipo), RETENCIONFUENTEMANIFIESTO: String(flete / 100), RETENCIONICAMANIFIESTOCARGA: '0', RETENCIONFOPAT: String(flete / 1000), ...enRndc });
  if (cumplido) sim.cumplir(`CM|${NIT}|M${N}`, { ingresoid: `80${N}`, fechaing: ddmm(hace(2)), RETENCIONFOPAT: String(flete / 1000), ...enCumplido });
  return v;
}
async function liquidar(viajes) {
  const r = await s.conta.post('/api/gestion/liq-conductores', { viajes: viajes.map(v => v._id), desde: hace(10).toISOString().slice(0, 10), hasta: hace(0).toISOString().slice(0, 10) });
  assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.liquidacion;
}
const pagar = (quien, L, extra = {}) => s[quien].post('/api/gestion/contabilidad/pagos', { liquidacion: L.numero, ...extra });

before(async () => {
  await conectar(process.env.MONGODB_URI); await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(M).filter(x => x?.syncIndexes).map(m => m.syncIndexes()));
  empresa = await M.Empresa.create({ nombre: 'Transportes Cruce', nit: '900555666', dv: '7', rndc: { ambiente: 'SIMULADO', usuario: 'CRUCE@1' } });
  otra = await M.Empresa.create({ nombre: 'Otra', nit: '900555777', dv: '8', rndc: { ambiente: 'SIMULADO', usuario: 'OTRA@1' } });
  cliente = await M.Cliente.create({ empresa: empresa._id, nombre: 'Cliente', tipoId: 'N', nit: '890111222', dv: '1' });
  conductor = await M.Tercero.create({ empresa: empresa._id, tipoId: 'C', numId: '12345678', nombres: 'PEDRO', apellido1: 'PEREZ', roles: ['conductor', 'titular'] });
  // Sin PBV, pero marcado «aplica FOPAT»: el caso que se liquidaba sin el descuento
  await M.Vehiculo.create({ empresa: empresa._id, placa: 'CRN100', aplicaFopat: true });
  const hash = await bcrypt.hash(CLAVE, 10);
  for (const [k, rol, e] of [['admin', 'admin', empresa], ['conta', 'contabilidad', empresa], ['ops', 'manifiestos', empresa], ['reporta', 'reportero', empresa], ['ajeno', 'admin', otra]]) {
    await M.Usuario.create({ nombre: k, email: `${k}@crnd.test`, rol, empresa: e._id, passwordHash: hash });
    s[k] = con((await request(app).post('/api/auth/login').send({ email: `${k}@crnd.test`, password: CLAVE })).body.token);
  }
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); sim.servidor.close(); });

test('FOPAT: el vehículo marcado «aplica FOPAT» la descuenta aunque no tenga PBV', async () => {
  assert.equal(fopat(1000000, pbvParaFopat({ aplicaFopat: true }), 'TUMACO'), 1000);
  assert.equal(fopat(1000000, pbvParaFopat({ aplicaFopat: true }), 'Pasto'), 0, 'en Pasto sigue sin aplicar');
  assert.equal(fopat(1000000, pbvParaFopat({ pbv: 12000 }), 'TUMACO'), 1000); assert.equal(fopat(1000000, pbvParaFopat({ pbv: 8000 }), 'TUMACO'), 0); assert.equal(fopat(1000000, pbvParaFopat(undefined), 'TUMACO'), 0);
  const v = await viaje({ cumplido: true }); const L = await liquidar([v]);
  assert.deepEqual([L.lineas[0].retefuente, L.lineas[0].fopat, L.neto], [10000, 1000, 1000000 - 300000 - 11000]);
  // Las sumas de Viajes usan la misma regla
  const lista = (await s.admin.get('/api/viajes?extras=1&estado=cumplido')).body; assert.equal(lista.sumas?.fopat ?? 1000, 1000);
});

test('Qué viaje frena el pago (regla)', () => {
  const m = { estado: 'aceptado' };
  assert.equal(motivoSinCumplir({ estado: 'cumplido', manifiesto: m }), ''); assert.match(motivoSinCumplir({ estado: 'manifestado', manifiesto: m }), /sin cumplir/);
  assert.match(motivoSinCumplir({ estado: 'manifestado', manifiesto: m, cumplidoRemesa: m }), /remesa ya está cumplida/);
  assert.equal(motivoSinCumplir({ estado: 'registrado', requiereManifiesto: false }), '', 'el soporte interno no va al RNDC');
  assert.equal(motivoSinCumplir({ estado: 'registrado', requiereManifiesto: false, manifiesto: { estado: 'rechazado' } }), ''); assert.equal(motivoSinCumplir({ estado: 'registrado', historico: true }), '');
  assert.match(motivoSinCumplir({ estado: 'registrado' }), /sin expedir/); assert.match(motivoSinCumplir({ estado: 'registrado', manifiesto: { estado: 'anulado' } }), /anulado/);
  assert.match(motivoSinCumplir({ estado: 'cumplido', manifiesto: m, consultaCumplido: { resultado: 'pendiente', alerta: 'no aparece' } }), /no devuelve/);
});

test('El saldo no se paga sin cumplir; solo el administrador lo autoriza, con motivo y en la auditoría', async () => {
  const a = await viaje(); const b = await viaje({ cumplido: true }); const interno = await viaje({ requiereManifiesto: false, manifiesto: undefined, remesa: undefined, estado: 'registrado' });
  // Al liquidar avisa, no bloquea
  const c = (await s.conta.post('/api/gestion/liq-conductores/calcular', { desde: hace(10).toISOString().slice(0, 10), hasta: hace(0).toISOString().slice(0, 10) })).body;
  const de = (v) => c.lineas.find(l => String(l.viaje) === String(v._id)); assert.match(de(a).sinCumplir, /sin cumplir/); assert.equal(de(b).sinCumplir, ''); assert.equal(de(interno).sinCumplir, '');
  const L = await liquidar([a, b, interno]);
  const fila = async () => (await s.conta.get('/api/gestion/contabilidad/informes/cxp')).body.filas; assert.ok(await fila());
  const datos = (await s.conta.get('/api/gestion/contabilidad/informes/cxp')).body.datos.find(x => x.numero === L.numero); assert.equal(datos.sinCumplir.length, 1); assert.match(datos.sinCumplir[0], new RegExp(a.manifiesto.numero));

  const no = await pagar('conta', L); assert.equal(no.status, 422, JSON.stringify(no.body)); assert.equal(no.body.detalles.length, 1);
  assert.equal((await pagar('conta', L, { autorizar: { motivo: 'Lo pidió el conductor' } })).status, 403);
  assert.equal((await pagar('admin', L)).status, 422, 'el administrador también debe dar el motivo'); assert.equal((await pagar('admin', L, { autorizar: { motivo: 'ok' } })).status, 400);
  assert.equal((await M.LiquidacionConductor.findOne({ empresa: empresa._id, numero: L.numero }).lean()).pagado || 0, 0); assert.equal(await M.Asiento.countDocuments({ empresa: empresa._id, origen: 'PAG' }), 0, 'nada quedó contabilizado');

  const si = await pagar('admin', L, { valor: 100000, autorizar: { motivo: 'El RNDC está caído y el conductor viaja hoy' } }); assert.equal(si.status, 200, JSON.stringify(si.body));
  const au = await M.Auditoria.find({ empresa: empresa._id, accion: 'autorizar_pago_sin_cumplir' }).lean();
  assert.equal(au.length, 1); assert.equal(au[0].detalle.motivo, 'El RNDC está caído y el conductor viaja hoy'); assert.equal(au[0].detalle.valor, 100000); assert.equal(au[0].detalle.liquidacion, L.numero); assert.equal(au[0].detalle.manifiestos.length, 1);
  // Cumplido el manifiesto, contabilidad paga el resto sin autorización
  await M.Viaje.updateOne({ empresa: empresa._id, _id: a._id }, { $set: { estado: 'cumplido', cumplidoManifiesto: acept(a.manifiesto.numero, '999') } });
  assert.equal((await pagar('conta', L)).status, 200); assert.equal(await M.Auditoria.countDocuments({ empresa: empresa._id, accion: 'autorizar_pago_sin_cumplir' }), 1);
});

test('Cumplidos: la factura de cada remesa y su filtro', async () => {
  const [conF, sinF, venc, nueva] = [await viaje({ cumplido: true }), await viaje({ cumplido: true }), await viaje({ cumplido: true }), await viaje({ cumplido: true })];
  const f = (v, x) => M.FacturaRemesaRndc.create({ empresa: empresa._id, remesa: v.remesa.numero, vigente: true, cumplidoEn: hace(2), entrega: hace(1), consultadoEn: new Date(), ...x });
  await f(conF, { factura: 'FV123', sinFactura: false }); await f(sinF, { factura: '', sinFactura: true }); await f(venc, { factura: '', sinFactura: true, entrega: hace(40) });
  const pedir = async (q, quien = 'ops') => (await s[quien].get(`/api/viajes?estado=cumplido&extras=1&limite=100&${q}`)).body.viajes;
  const de = (l, v) => l.find(x => x._id === String(v._id))?.facturaRndc;
  const todos = await pedir('');
  assert.deepEqual(de(todos, conF), { estado: 'con', numero: 'FV123' }); assert.equal(de(todos, sinF).estado, 'sin'); assert.equal(de(todos, venc).estado, 'vencida'); assert.equal(de(todos, nueva).estado, 'sinConsultar', 'lo no leído nunca se da por «sin factura»');
  const nums = async (q) => (await pedir(q)).map(x => x.numero).sort((a, b) => a - b);
  assert.deepEqual(await nums('factura=con'), [conF.numero]); assert.deepEqual(await nums('factura=sin'), [sinF.numero, venc.numero]); assert.deepEqual(await nums('factura=vencida'), [venc.numero]);
  assert.ok((await nums('factura=sinConsultar')).includes(nueva.numero)); assert.ok(!(await nums('factura=sinConsultar')).includes(conF.numero));
  assert.equal((await nums('factura=cualquiera')).length, todos.length, 'un valor desconocido no filtra');
  assert.ok((await pedir('', 'reporta')).every(v => !v.facturaRndc && !v.diferenciasRndc), 'sin permiso no viajan los datos');
  assert.ok(todos.every(v => !v.valoresRndc && !v.diferenciasRndc), 'Manifiestos no ve los valores de la liquidación');
  const sem = (await s.ops.get('/api/rndc/alertas')).body; assert.equal(sem.facturas.enCumplidos, 2);
});

test('Cruce: la regla compara contra lo reportado y lo final del cumplido', () => {
  const m = { flete: 1000000, anticipo: 300000, retefuente: 10000, ica: 0, fopat: 1000 }; const l = { flete: 1000000, anticipo: 300000, retefuente: 10000, fopat: 1000 };
  const c = { adicionalCargue: 0, adicionalDescargue: 0, adicionalFlete: 0, descuento: 0, sobreanticipo: 0, fopat: 1000 };
  const claves = (x) => cruzar(x).diferencias.map(d => `${d.clave}:${d.diferencia}`);
  assert.deepEqual(claves({ m, c, l }), []); assert.deepEqual(claves({ m, l }), []); assert.deepEqual(claves({ l }), [], 'sin datos del RNDC no inventa diferencias');
  assert.deepEqual(claves({ m, c, l: { ...l, fopat: 1001 } }), [], 'un peso de redondeo no cuenta');
  assert.deepEqual(claves({ m, c, l: { ...l, fopat: 0 } }), ['fopat:1000']); assert.deepEqual(claves({ m, c, l: { ...l, flete: 1200000 } }), ['flete:200000']);
  const d = cruzar({ m, c: { ...c, adicionalCargue: 50000, descuento: 20000, sobreanticipo: 10000 }, l });
  assert.deepEqual(d.diferencias.map(x => `${x.clave}:${x.diferencia}`), ['adicionalCargue:-50000', 'descuento:20000', 'anticipo:10000']);
  const saldo = d.filas.at(-1); assert.deepEqual([saldo.clave, saldo.manifiesto, saldo.cumplido, saldo.liquidacion, saldo.diferencia], ['saldo', 689000, 709000, 689000, -20000]);
});

test('Cruce de un viaje: permisos, lectura del RNDC y aviso en la fila', async () => {
  const v = await viaje({ cumplido: true, enCumplido: { VALORADICIONALHORASDESCARGUE: '40000', MOTIVOVALORADICIONAL: 'O' } }); const bien = await viaje({ cumplido: true });
  const url = `/api/viajes/${v._id}/cruce`;
  assert.equal((await s.ops.get(url)).status, 403); assert.equal((await s.ajeno.get(url)).status, 404, 'otra empresa no lo ve'); assert.equal((await s.conta.get('/api/viajes/x/cruce')).status, 400);
  const antes = (await s.conta.get(url)).body; assert.equal(antes.leidoManifiesto, false); assert.deepEqual(antes.diferencias, []); assert.equal(antes.liquidacion, null);
  assert.equal((await s.reporta.post(`/api/rndc/viajes/${v._id}/valores`, { clave: 'clave-simulador' })).status, 403);
  const registros = () => sim.estado.log.filter(x => x.tipo === 1).length; const previos = registros();
  const r = await s.conta.post(`/api/rndc/viajes/${v._id}/valores`, { clave: 'clave-simulador' }); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.leidos, ['manifiesto', 'cumplido']);
  const x = (await s.conta.get(url)).body; assert.ok(x.leidoManifiesto && x.leidoCumplido);
  assert.deepEqual(x.diferencias, [{ clave: 'adicionalDescargue', nombre: 'Demora en el descargue', diferencia: -40000 }]); assert.match(x.filas.find(f => f.clave === 'adicionalDescargue').nota, /Motivo: Otro/);
  // La verificación automática completa los demás y no repite lo ya leído
  const hecho = await completarValores(empresa._id, 'clave-simulador'); assert.ok(hecho.manifiesto >= 1 && hecho.cumplido >= 1, JSON.stringify(hecho));
  assert.equal((await completarValores(empresa._id, 'clave-simulador')).consultas, 0, 'al día no consulta nada'); assert.equal(registros(), previos, 'nunca registra en el RNDC');
  const lista = (await s.admin.get('/api/viajes?estado=cumplido&extras=1&limite=100')).body.viajes; const de = (y) => lista.find(z => z._id === String(y._id));
  assert.equal(de(v).diferenciasRndc.length, 1); assert.equal(de(bien).diferenciasRndc, undefined, 'sin diferencias no hay aviso');
  // Si el manifiesto se reexpide, los valores del anterior no se usan
  await M.Viaje.updateOne({ empresa: empresa._id, _id: v._id }, { $set: { 'manifiesto.radicado': '777', 'cumplidoManifiesto.radicado': '778' } });
  assert.equal((await s.conta.get(url)).body.leidoManifiesto, false);
  assert.equal((await s.conta.get(`/api/viajes/${(await viaje({ manifiesto: undefined, estado: 'registrado' }))._id}/cruce`)).status, 409);
});
