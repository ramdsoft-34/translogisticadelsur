// Asistente operativo: consultas reales con permisos y empresa, datos tapados hacia el modelo, PDF en el chat y envíos que solo salen al confirmar.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.GEMINI_API_KEY = '';
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/translogisticadelsur_test') + '_asop';
process.env.CORREO_TRANSPORTE = 'memoria';
process.env.RNDC_PERMITIR_PRODUCCION = 'false'; process.env.RNDC_PERMITIR_PRUEBAS = 'false';
process.env.RNDC_LLAVE_MAESTRA = crypto.randomBytes(32).toString('base64');
const { crearSimulador } = await import('../tools/rndcSimulador.js');
const sim = crearSimulador(); await new Promise((r) => sim.servidor.listen(0, '127.0.0.1', r));
process.env.RNDC_SIMULADOR_URL = `http://127.0.0.1:${sim.servidor.address().port}/soap/IBPMServices`;

const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { default: bcrypt } = await import('bcryptjs');
const { conectar } = await import('../src/db.js');
const { crearApp } = await import('../src/app.js');
const { env } = await import('../src/config/env.js');
const M = await import('../src/models/index.js');
const ia = await import('../src/services/asistenteIa.js');
const D = await import('../src/services/asistenteDirecto.js');
const { buzonPruebas } = await import('../src/services/correo.js');
const claveRndc = await import('../src/services/rndc/claveGuardada.js');
const { verificarCadena } = await import('../src/services/auditoria.js');
const { suscribir } = await import('../src/services/eventos.js');

const app = crearApp(); const CLAVE = `Prueba${crypto.randomInt(100000, 999999)}`; const s = {}; const pedidos = []; let guion = []; let gemini; let A; let B; let rober; let corbeta; let otro;
const hoy = new Date(Date.now() - 5 * 36e5); hoy.setUTCHours(0, 0, 0, 0); const dia = (n) => new Date(hoy.getTime() + n * 864e5); const iso = (d) => d.toISOString().slice(0, 10);
const ok = { estado: 'enviado', verificadoEn: new Date(), fecha: new Date(), hash: 'x' };
const doc = (numero, radicado, estado = 'aceptado') => ({ numero, radicado, estado, fecha: new Date() });
const llamar = (name, args, id = 'c1') => ({ status: 200, cuerpo: { steps: [{ type: 'thought', signature: 'firma-1' }, { type: 'function_call', id, name, arguments: args, signature: 'firma-2' }] } });
const decir = (respuesta, mas = {}) => ({ status: 200, cuerpo: { steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ respuesta, ...mas }) }] }] } });
const entrar = async (email) => { const { token } = (await request(app).post('/api/auth/login').send({ email, password: CLAVE })).body;
  return { get: (u) => request(app).get(`/api${u}`).set('Authorization', `Bearer ${token}`), post: (u, b = {}) => request(app).post(`/api${u}`).set('Authorization', `Bearer ${token}`).send(b) }; };
const preguntar = (u, pregunta, tarjetas = true) => u.post('/asistente/mensaje', { pregunta, ...(tarjetas ? { tarjetas } : {}) });
const terminar = async (u, id) => { for (let i = 0; i < 100; i += 1) { const r = (await u.get(`/asistente/accion/${id}`)).body; if (r.estado !== 'ejecutando') return r; await new Promise((x) => setTimeout(x, 100)); } throw new Error('no terminó'); };
const registros = () => sim.estado.log.filter((x) => x.tipo === 1).length;
const resultado = () => JSON.parse(pedidos.at(-1).cuerpo.input.filter((x) => x.type === 'function_result').at(-1).result[0].text);
let nv = 100;
const viaje = (x = {}) => { nv += 1; return M.Viaje.create({ empresa: A._id, numero: nv, fecha: hoy, cliente: corbeta._id, destino: 'TUMACO', placa: 'SRX282', conductor: rober._id, codOrigen: '52001000', codDestino: '52835000', destinatario: { tipoId: 'N', numId: '8001234567', sede: '2' },
  pesoKg: 5000, flete: 1500000, anticipo: 500000, estado: 'registrado', origen: 'manifiesto', verificadoRndc: new Date(), ...x }); };

before(async () => {
  await conectar(process.env.MONGODB_URI); await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(M).filter((x) => x?.syncIndexes).map((m) => m.syncIndexes()));
  const rndc = { ambiente: 'SIMULADO', usuario: 'ASI@1', prefijoRemesa: 'R', prefijoManifiesto: 'M', codOrigen: '52001000', aplicarFopat: true, poliza: { numero: 'POL1', vence: new Date('2030-12-31'), aseguradoraNit: '8600284155', dueno: 'E' }, mercancia: { codigo: '009980', descripcion: 'VIVERES' } };
  [A, B] = await M.Empresa.create([{ nombre: 'Empresa Secreta A', nit: '900444555', dv: '6', rndc }, { nombre: 'Empresa B', nit: '900000002', dv: '1' }]);
  await M.Empresa.updateOne({ _id: A._id }, { $set: { smtp: { activo: true, host: 'smtp.prueba.test', puerto: 587, remitenteCorreo: 'envios@op.test' } } });
  corbeta = await M.Cliente.create({ empresa: A._id, nombre: 'CORBETA SECRETA', tipoId: 'N', nit: '800123456', dv: '7', sedeRemitente: '1', envios: { activo: true, destinatarios: ['cliente@x.test'], documentos: { manifiesto: true } } });
  otro = await M.Cliente.create({ empresa: B._id, nombre: 'CORBETA AJENA', tipoId: 'N', nit: '800999999', dv: '7' });
  rober = await M.Tercero.create({ empresa: A._id, tipoId: 'C', numId: '12345678', nombres: 'ROBER MAURICIO', apellido1: 'ARAUJO', apellido2: 'URBANO', direccion: 'CL 1', codMunicipio: '52001000', celular: '3001234567', whatsappAutorizado: false, roles: ['conductor', 'titular'], licencia: { categoria: 'C2', numero: '12345678', vence: new Date('2030-01-01') }, rndc: ok });
  const ajeno = await M.Tercero.create({ empresa: B._id, tipoId: 'C', numId: '87654321', nombres: 'ROBER', apellido1: 'ARAUJO', roles: ['conductor'], celular: '3119998877' });
  for (const [sede, cod] of [['1', '52001000'], ['2', '52835000']]) await M.Tercero.create({ empresa: A._id, tipoId: 'N', numId: '8001234567', nombres: 'CORBETA', direccion: 'CL 2', codMunicipio: cod, sede: { codigo: sede, nombre: `SEDE ${sede}` }, roles: ['destinatario'], rndc: ok });
  await M.Vehiculo.create({ empresa: A._id, placa: 'SRX282', configuracion: '50', pesoVacio: 4000, pbv: 9000, soat: { numero: 'S1', vence: dia(200), aseguradoraNit: '8600284155' }, venceTecnomecanica: dia(-2), propietario: { tipoId: 'C', numId: '12345678' }, tenedor: { tipoId: 'C', numId: '12345678' }, rndc: ok });
  await viaje({ numero: 2806, fecha: dia(-1), placa: 'SVC614', destino: 'LA CRUZ', estado: 'cumplido', remesa: doc('R10063997', '129850111'), manifiesto: doc('M10063997', '129850222') });
  await viaje({ numero: 2807, fecha: hoy, placa: 'SVC614', estado: 'manifestado', remesa: doc('R10063998', '129850112'), manifiesto: doc('M10063998', '129850223') });
  await M.Viaje.create({ empresa: B._id, numero: 2806, fecha: dia(-1), cliente: otro._id, destino: 'CALI', placa: 'SVC614', conductor: ajeno._id, estado: 'manifestado', remesa: doc('R777777', '1'), manifiesto: doc('M777777', '2') });
  const passwordHash = await bcrypt.hash(CLAVE, 4);
  for (const [n, rol, e] of [['admin', 'admin', A], ['mani', 'manifiestos', A], ['repo', 'reportero', A], ['ajeno', 'admin', B]]) { await M.Usuario.create({ nombre: n, email: `${n}@op.test`, rol, empresa: e._id, passwordHash }); s[n] = await entrar(`${n}@op.test`); }
  await claveRndc.guardar(A._id, 'ASI@1', 'clave-simulador', { _id: null, nombre: 'x' });
  gemini = http.createServer((req, res) => { let t = ''; req.on('data', (c) => { t += c; }); req.on('end', () => { pedidos.push({ texto: t, cuerpo: JSON.parse(t) }); const x = guion.shift() || decir('Listo'); const r = typeof x === 'function' ? x(JSON.parse(t)) : x; res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.cuerpo)); }); });
  await new Promise((r) => gemini.listen(0, '127.0.0.1', r));
});
after(async () => { gemini?.closeAllConnections(); gemini?.close(); sim.servidor.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
beforeEach(async () => {
  Object.assign(env.gemini, { clave: 'secreto', url: `http://127.0.0.1:${gemini.address().port}` }); Object.assign(env.asistente, { activo: true, maxDia: 400, timeoutMs: 5000 });
  Object.assign(ia._estado, { dia: '', usadas: 0, pausaHasta: 0 }); ia._sinEsquema(false); pedidos.length = 0; guion = []; sim.estado.log.length = 0; buzonPruebas.length = 0;
  await Promise.all(Object.values(s).map((u) => u.post('/asistente/limpiar')));
});

test('El modelo pide datos, el servidor los consulta y responde con la tarjeta real; al modelo no le llega ningún dato personal', async () => {
  let args; guion = [(p) => { const q = JSON.parse(p.input[0].content[0].text); args = q; return llamar('obtener_documentos_viaje', { conductor: /\[PERSONA_\d+\]/.exec(q.PREGUNTA)[0], desde: iso(dia(-1)), hasta: iso(dia(-1)), tipo: 'manifiesto' }); }, () => decir('Aquí tienes el manifiesto de [PERSONA_1].')];
  const r = await preguntar(s.admin, 'quiero el manifiesto de ROBER ARAUJO de ayer');
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.respuesta, 'Aquí tienes el manifiesto de ROBER ARAUJO.'); assert.equal(r.body.motor, undefined);
  const [t] = r.body.tarjetas; assert.equal(t.tipo, 'documentos'); assert.equal(t.total, 1); const [f] = t.filas;
  assert.deepEqual([f.numero, f.placa, f.conductor, f.cliente, f.manifiesto.numero, f.manifiesto.radicado, f.estado], [2806, 'SVC614', 'ROBER MAURICIO ARAUJO URBANO', 'CORBETA SECRETA', 'M10063997', '129850222', 'Cumplido']);
  assert.deepEqual(f.pdfs, [{ tipo: 'manifiesto', texto: 'Manifiesto', url: `/reportes/manifiesto/${f.id}`, nombre: 'Manifiesto_M10063997' }]);
  assert.match(args.HOY, new RegExp(iso(hoy)));
  const todo = pedidos.map((p) => p.texto).join('\n');
  for (const no of ['ROBER', 'ARAUJO', 'URBANO', 'CORBETA', 'SVC614', '10063997', '129850222', '12345678', '3001234567', 'Empresa Secreta']) assert.ok(!todo.includes(no), `no debe salir «${no}»`);
  // Lo que devolvió el modelo vuelve intacto, con su firma, y el resultado lleva el id de la llamada
  const e = pedidos[1].cuerpo.input; assert.deepEqual(e.slice(1).map((x) => x.type), ['thought', 'function_call', 'function_result']); assert.equal(e[2].signature, 'firma-2'); assert.equal(e[3].call_id, 'c1'); assert.equal(pedidos[1].cuerpo.tools.length, 8);
  // Queda en el historial con sus botones, y sirve para la siguiente pregunta
  assert.equal((await s.admin.get('/asistente/historial')).body[0].tarjetas[0].filas[0].numero, 2806);
  guion = [(p) => { const c = JSON.parse(p.input[0].content[0].text).CONVERSACION[0]; assert.equal(c.mostrado[0].viaje, 2806); assert.ok(!/ROBER|10063997/.test(JSON.stringify(c))); return llamar('obtener_documentos_viaje', { numero_viaje: 2806, tipo: 'manifiesto' }); }, decir('Listo')];
  assert.equal((await preguntar(s.admin, '¿me lo puedes dar en el chat?')).body.tarjetas[0].filas[0].numero, 2806);
  assert.equal((await verificarCadena(A._id)).ok ?? true, true);
});

test('Las tres frases del usuario funcionan aunque Gemini no esté disponible o no consulte', async () => {
  env.asistente.activo = false; const d = dia(-1); const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][d.getUTCMonth()];
  const cual = `de ROBER ARAUJO del ${d.getUTCDate()} de ${MES}`;
  for (const q of [`quiero el manifiesto ${cual}`, `donde esta el manifiesto ${cual}`, 'ouedes damme el manifiesto en el chat?']) {
    const r = await preguntar(s.admin, q); assert.equal(r.body.ia, true, q); assert.deepEqual(r.body.tarjetas[0].filas.map((f) => f.numero), [2806], q); assert.equal(r.body.tarjetas[0].filas[0].pdfs[0].tipo, 'manifiesto');
  }
  assert.equal(pedidos.length, 0);
  env.asistente.activo = true; guion = [decir('Puedes buscarlo en Manifiestos.')];
  const r = await preguntar(s.admin, `quiero el manifiesto ${cual}`); assert.equal(r.body.tarjetas[0].filas[0].numero, 2806); assert.equal(pedidos.length, 1);
  // Una pregunta de «cómo se hace» sigue siendo de las guías
  guion = [decir('Ve a Manifiestos.')]; assert.equal((await preguntar(s.admin, '¿cómo anulo el manifiesto de un viaje?')).body.respuesta, 'Ve a Manifiestos.');
  env.asistente.activo = false; assert.deepEqual((await preguntar(s.admin, 'cómo registro un viaje')).body, { ia: false });
});

test('Cada empresa ve solo lo suyo, aunque pregunte por lo de otra', async () => {
  env.asistente.activo = false;
  assert.deepEqual((await preguntar(s.ajeno, 'viaje 2806')).body.tarjetas[0].filas.map((f) => [f.manifiesto.numero, f.cliente]), [['M777777', 'CORBETA AJENA']]);
  assert.equal((await preguntar(s.ajeno, 'qué manifiestos faltan por enviar')).body.respuesta, 'No hay viajes por enviar al RNDC.');
  assert.equal((await preguntar(s.ajeno, 'dame el manifiesto M10063997')).body.tarjetas, undefined);
  assert.equal((await preguntar(s.ajeno, 'dónde está el camión SRX282')).body.tarjetas, undefined);
  env.asistente.activo = true; guion = [llamar('buscar_operaciones', { conductor: 'rober araujo', empresa: String(A._id) }), decir('x')];
  assert.deepEqual((await preguntar(s.ajeno, 'viajes de rober')).body.tarjetas[0].filas.map((f) => f.manifiesto.numero), ['M777777']);
});

test('Consultas por placa, fecha, estado, cliente y documento', async () => {
  const v = await viaje({ placa: 'SRX282' }); const de = async (args) => { guion = [llamar('buscar_operaciones', args), decir('x')]; return (await preguntar(s.admin, 'busca')).body.tarjetas?.[0]; };
  assert.deepEqual((await de({ placa: 'srx 282', desde: iso(hoy), hasta: iso(hoy) })).filas.map((f) => [f.numero, f.estado]), [[v.numero, 'Por enviar']]);
  assert.ok((await de({ estado: 'por_enviar' })).filas.some((f) => f.numero === v.numero)); assert.equal(await de({ estado: 'por_enviar', desde: iso(dia(-1)), hasta: iso(dia(-1)) }), undefined);
  for (const documento of ['M10063997', 'R10063997', '10063997', '129850222']) assert.equal((await de({ documento })).filas[0].numero, 2806, documento);
  assert.ok((await de({ cliente: 'corbeta', desde: iso(hoy) })).filas.length >= 2); assert.equal(await de({}), undefined); assert.match(resultado().error, /Falta saber/);
  assert.equal(await de({ conductor: '$where' }), undefined); assert.equal((await de({ conductor: 'araújo roberr mauricio', numero_viaje: 2806 })).total, 1, 'tolera una palabra mal escrita');
  await M.Viaje.deleteOne({ empresa: A._id, _id: v._id });
});

test('Vehículo, conductor y resumen: datos, vencimientos y lo que falta', async () => {
  guion = [llamar('consultar_vehiculo_gps', { placa: 'SRX282' }), decir('x')]; let [t] = (await preguntar(s.admin, 'papeles del carro SRX282')).body.tarjetas;
  assert.deepEqual([t.activo, t.soat.tono, t.rtm.texto, t.propietario.nombre, t.gps], [true, 'ok', 'Vencido', 'ROBER MAURICIO ARAUJO URBANO', null]);
  await M.Viaje.updateOne({ empresa: A._id, numero: 2807 }, { $set: { 'rastreo.estado': 'detenido', 'rastreo.ultima': { lat: 1.2, lng: -77.2, velocidad: 0, hora: new Date() } } });
  guion = [llamar('consultar_vehiculo_gps', { placa: 'SVC614' }), decir('x')]; [t] = (await preguntar(s.admin, 'dónde está SVC614')).body.tarjetas; assert.deepEqual([t.gps.estado, t.gps.lat, t.viajeAbierto, t.viaje.numero], ['Detenido', 1.2, true, 2807]); assert.ok(!pedidos.at(-1).texto.includes('77.2'), 'las coordenadas no salen');
  guion = [llamar('buscar_tercero_conductor', { nombre: 'rober araujo' }), decir('x')]; [t] = (await preguntar(s.admin, 'datos de rober')).body.tarjetas; assert.deepEqual([t.filas[0].celular, t.filas[0].falta], ['3001234567', ['autorización de WhatsApp']]); assert.ok(!pedidos.at(-1).texto.includes('3001234567'));
  guion = [llamar('resumen_operativo', {}), decir('x')]; [t] = (await preguntar(s.admin, 'dame un resumen de la operación')).body.tarjetas; assert.ok(t.cifras.some((x) => x.texto === 'Liquidaciones por pagar')); assert.ok(t.cifras.some((x) => x.texto === 'Cupo RNDC usado'));
  guion = [llamar('resumen_operativo', {}), decir('x')]; [t] = (await preguntar(s.repo, 'dame un resumen de la operación')).body.tarjetas; assert.ok(!t.cifras.some((x) => /Liquidaciones|Cupo|factura/.test(x.texto)));
});

test('Sin permiso no se consulta ni se prepara nada, y se dice con amabilidad', async () => {
  const v = await viaje(); guion = [llamar('preparar_envio_rndc', { viajes: [v.numero] }), decir('Tu usuario no puede enviar al RNDC.')];
  const r = await preguntar(s.repo, `envía al rndc el viaje ${v.numero}`); assert.equal(r.body.tarjetas, undefined); assert.equal(resultado().sinPermiso, true); assert.equal(await M.AccionAsistente.countDocuments({ empresa: A._id }), 0);
  env.asistente.activo = false; assert.match((await preguntar(s.repo, `envía al rndc el viaje ${v.numero}`)).body.respuesta, /no tiene permiso/);
  await M.Viaje.deleteOne({ empresa: A._id, _id: v._id });
});

test('Expedir: prepara, no envía nada hasta confirmar, sale una sola vez y queda en la auditoría como del Asistente', async () => {
  const v = await viaje(); guion = [llamar('preparar_envio_rndc', { viajes: [v.numero] }), decir('Revisa y confirma.')];
  const [t] = (await preguntar(s.mani, `expide el viaje ${v.numero}`)).body.tarjetas;
  assert.deepEqual([t.tipo, t.estado, t.accion, t.filas[0].placa, t.filas[0].destino, t.filas[0].flete, t.filas[0].impide], ['accion', 'pendiente', 'expedir', 'SRX282', 'TUMACO', 1500000, '']); assert.equal(registros(), 0); assert.equal(resultado().enviado, false);
  // Ni otra persona de la empresa, ni otra empresa, ni sin permiso
  assert.equal((await s.admin.post(`/asistente/accion/${t.id}/confirmar`)).status, 404); assert.equal((await s.ajeno.post(`/asistente/accion/${t.id}/confirmar`)).status, 404); assert.equal((await s.repo.post(`/asistente/accion/${t.id}/confirmar`)).status, 403); assert.equal(registros(), 0);
  const avisos = []; const quitar = suscribir(A._id, (x) => avisos.push(x.recurso));
  await Promise.all([1, 2, 3].map(() => s.mani.post(`/asistente/accion/${t.id}/confirmar`))); const fin = await terminar(s.mani, t.id); quitar();
  assert.equal(fin.estado, 'lista', JSON.stringify(fin)); assert.equal(fin.resultado.filas[0].ok, true); assert.ok(fin.resultado.filas[0].radicado); assert.equal(registros(), 2, 'una remesa y un manifiesto'); assert.ok(avisos.includes('rndc'));
  assert.equal((await M.Viaje.findOne({ empresa: A._id, _id: v._id }).lean()).estado, 'manifestado');
  const aud = await M.Auditoria.find({ empresa: A._id, accion: { $in: ['asistente_confirmar', 'rndc_despachar_lote'] } }).sort({ seq: 1 }).lean(); assert.deepEqual(aud.map((x) => [x.accion, x.detalle.origen, x.usuarioNombre]), [['asistente_confirmar', 'Asistente', 'mani'], ['rndc_despachar_lote', 'Asistente', 'mani']]);
  assert.ok(!JSON.stringify(aud).includes('clave-simulador'));
  await s.mani.post(`/asistente/accion/${t.id}/confirmar`); await s.mani.post(`/asistente/accion/${t.id}/cancelar`); assert.equal(registros(), 2); assert.equal((await s.mani.get('/asistente/historial')).body.at(-1).tarjetas[0].estado, 'lista', 'el historial muestra cómo terminó');
  // Pedirlo otra vez: ya está expedido
  guion = [llamar('preparar_envio_rndc', { viajes: [v.numero] }), decir('x')]; const [u] = (await preguntar(s.mani, `expide el viaje ${v.numero}`)).body.tarjetas; assert.equal(u.estado, 'imposible'); assert.match(u.filas[0].impide, /aceptado por el RNDC/); assert.equal(u.id, '');
});

test('Cancelar, vencer o cambiar el viaje después de preparar: no se envía', async () => {
  const preparar = async (v) => { guion = [llamar('preparar_envio_rndc', { viajes: [v.numero] }), decir('x')]; return (await preguntar(s.mani, `expide el viaje ${v.numero}`)).body.tarjetas[0]; };
  const v = await viaje(); let t = await preparar(v);
  assert.equal((await s.mani.post(`/asistente/accion/${t.id}/cancelar`)).body.estado, 'cancelada'); assert.equal((await s.mani.post(`/asistente/accion/${t.id}/confirmar`)).body.estado, 'cancelada');
  t = await preparar(v); await M.AccionAsistente.updateOne({ empresa: A._id, _id: t.id }, { $set: { vence: new Date(Date.now() - 1000) } }); assert.equal((await s.mani.post(`/asistente/accion/${t.id}/confirmar`)).body.estado, 'vencida');
  t = await preparar(v); await M.Viaje.updateOne({ empresa: A._id, _id: v._id }, { $set: { flete: 1600000 } }); await s.mani.post(`/asistente/accion/${t.id}/confirmar`); const fin = await terminar(s.mani, t.id); assert.equal(fin.estado, 'error'); assert.match(fin.resultado.texto, /cambiaron/);
  assert.equal((await s.mani.post('/asistente/accion/no-es-un-id/confirmar')).status, 404); assert.equal(registros(), 0);
});

test('Las validaciones de Manifiestos mandan: tipo «U» entre municipios, SOAT sin confirmar y contraseña sin guardar', async () => {
  const pedir = async (v) => { guion = [llamar('preparar_envio_rndc', { viajes: [v.numero] }), decir('x')]; return (await preguntar(s.mani, `expide el viaje ${v.numero}`)).body; };
  const u = await viaje({ ajustesRndc: { manifiesto: { CODOPERACIONTRANSPORTE: 'U' }, remesa: {} } }); const [t] = (await pedir(u)).tarjetas; assert.equal(t.estado, 'imposible', JSON.stringify(t)); assert.match(t.filas[0].impide, /municipi|urbano/i);
  await M.Vehiculo.create({ empresa: A._id, placa: 'SOA111', configuracion: '50', pesoVacio: 4000, pbv: 9000, soat: { numero: 'S', vence: dia(-3), aseguradoraNit: '8600284155' }, propietario: { tipoId: 'C', numId: '12345678' }, tenedor: { tipoId: 'C', numId: '12345678' }, rndc: ok, rna: { consultadoEn: new Date(), encontrado: true, servicio: 'Público', modalidad: 'CARGA', soatVence: dia(-3), rtmVence: dia(90), fechaMatricula: new Date('2010-01-01') } });
  const p = await viaje({ placa: 'SOA111' }); const [x] = (await pedir(p)).tarjetas; assert.equal(x.estado, 'imposible'); assert.match(x.filas[0].impide, /SOAT.*casilla/s);
  // Varios a la vez: van los que están bien y se explica el que no
  const bien = await viaje(); guion = [llamar('preparar_envio_rndc', { viajes: [bien.numero, p.numero] }), decir('x')]; const [l] = (await preguntar(s.mani, 'expide esos dos viajes')).body.tarjetas; assert.deepEqual([l.estado, l.listos, l.filas.map((f) => !!f.impide)], ['pendiente', 1, [true, false]]);
  await claveRndc.quitar(A._id); assert.equal((await pedir(bien)).tarjetas, undefined); assert.match(resultado().error, /contraseña/); await claveRndc.guardar(A._id, 'ASI@1', 'clave-simulador', { _id: null, nombre: 'x' });
  assert.equal(registros(), 0); await M.Viaje.deleteMany({ empresa: A._id, _id: { $in: [u._id, p._id, bien._id] } });
});

test('Soportes internos: no van al RNDC, se aprueban al confirmar; el que está incompleto queda por completar', async () => {
  const con = (x) => viaje({ requiereManifiesto: false, soporteInterno: { mc: `MC-${nv}`, rc: `RC-${nv}`, codigo: `c${nv}`, fecha: new Date() }, ...x }); const [a, b] = [await con(), await con()];
  await M.EnvioCorreo.create({ empresa: A._id, viaje: a._id, cliente: corbeta._id, tipo: 'manifiesto', documento: a.soporteInterno.mc, destinatarios: ['cliente@x.test'], estado: 'por_aprobar' });
  await M.EnvioWhatsapp.create({ empresa: A._id, viaje: b._id, conductor: rober._id, documento: b.soporteInterno.mc, tipo: 'soporte', estado: 'por_aprobar' });
  env.asistente.activo = false; assert.equal((await preguntar(s.mani, 'qué soportes internos hay pendientes de aprobar')).body.tarjetas[0].total, 2);
  const [t] = (await preguntar(s.mani, 'aprueba y envía los soportes internos pendientes')).body.tarjetas; assert.deepEqual([t.accion, t.listos, t.filas.map((f) => f.impide.slice(0, 20))], ['aprobar', 1, ['', 'Falta la autorizació']]); assert.equal(buzonPruebas.length, 0);
  await s.mani.post(`/asistente/accion/${t.id}/confirmar`); const fin = await terminar(s.mani, t.id); assert.equal(fin.estado, 'lista', JSON.stringify(fin)); assert.equal(buzonPruebas.length, 1); assert.equal(registros(), 0);
  assert.equal((await M.EnvioWhatsapp.findOne({ empresa: A._id, viaje: b._id }).lean()).estado, 'por_aprobar');
  assert.equal((await M.Auditoria.findOne({ empresa: A._id, accion: 'aprobar_correos' }).sort({ seq: -1 }).lean()).detalle.origen, 'Asistente');
  // Pedir «enviar al RNDC» un soporte lleva a aprobarlo, nunca al RNDC
  const [r] = (await preguntar(s.mani, `envía al rndc el viaje ${b.numero}`)).body.tarjetas; assert.equal(r.accion, 'aprobar'); assert.equal(r.estado, 'imposible');
  await M.Viaje.deleteMany({ empresa: A._id, _id: { $in: [a._id, b._id] } });
});

test('Reenviar por correo sale al confirmar; por WhatsApp dice qué falta', async () => {
  guion = [llamar('preparar_reenvio', { viaje: 2807, canal: 'correo' }), decir('x')]; const [t] = (await preguntar(s.mani, 'reenvía por correo el viaje 2807')).body.tarjetas; assert.match(t.texto, /cliente@x\.test/); assert.ok(!pedidos.at(-1).texto.includes('cliente@x.test')); assert.equal(buzonPruebas.length, 0);
  await s.mani.post(`/asistente/accion/${t.id}/confirmar`); const c = await terminar(s.mani, t.id); assert.equal(c.estado, 'lista', JSON.stringify(c.resultado)); assert.equal(buzonPruebas.length, 1);
  assert.equal((await M.Auditoria.findOne({ empresa: A._id, accion: 'enviar_correo_manual' }).lean()).detalle.origen, 'Asistente');
  guion = [llamar('preparar_reenvio', { viaje: 2807, canal: 'whatsapp', para: 'conductor' }), decir('x')]; const [w] = (await preguntar(s.mani, 'reenvíalo por whatsapp')).body.tarjetas; assert.equal(w.estado, 'imposible'); assert.match(w.filas[0].impide, /WhatsApp/);
});

test('La app del celular (sin tarjetas) recibe texto y no puede preparar envíos', async () => {
  guion = [llamar('preparar_envio_rndc', { viajes: [2807] }), decir('Eso se hace en la web.')]; const r = await preguntar(s.mani, 'expide el viaje 2807', false); assert.equal(r.body.tarjetas, undefined); assert.ok(!pedidos[0].cuerpo.tools.some((t) => /^preparar_/.test(t.name))); assert.match(resultado().error, /no existe/);
  env.asistente.activo = false; const d = await preguntar(s.mani, 'viaje 2806', false); assert.match(d.body.respuesta, /Viaje 2806 .*Cumplido, manifiesto M10063997/); assert.equal(d.body.tarjetas, undefined);
});

test('Funciones inventadas, vueltas sin fin y límites: nunca se cuelga', async () => {
  guion = Array(9).fill(llamar('borrar_todo', {})); const r = await preguntar(s.admin, 'haz algo raro'); assert.equal(r.status, 200); assert.equal(pedidos.length, 4); assert.equal(pedidos.at(-1).cuerpo.generation_config.tool_choice, 'none');
  pedidos.length = 0; guion = [{ status: 400, cuerpo: { error: { message: 'response_format is not supported with tools' } } }, { status: 200, cuerpo: { output_text: 'Hola, dime.' } }]; const t = await preguntar(s.admin, 'cuéntame'); assert.equal(t.body.respuesta, 'Hola, dime.'); assert.equal(pedidos[1].cuerpo.response_format, undefined);
});

test('Entiende fechas y pedidos como habla la gente', () => {
  const h = new Date('2027-01-05T00:00:00Z'); const f = (t) => D.fechasDe(t, h)?.desde;
  assert.equal(f('del 28 de diciembre'), '2026-12-28'); assert.equal(f('ayer'), '2027-01-04'); assert.equal(f('el 3/01'), '2027-01-03'); assert.equal(f('28 de diciembre de 2025'), '2025-12-28'); assert.equal(f('el 31 de febrero'), undefined); assert.equal(D.fechasDe('esta semana', h).desde, '2027-01-04');
  const e = (t) => { const x = D.entender(t); return [x.args, x.estado, x.accion, x.pdf]; };
  assert.deepEqual(e('muéstrame los manifiestos sin enviar')[1], 'por_enviar'); assert.equal(e('pásame el PDF del manifiesto M10063997')[0].documento, 'M10063997'); assert.equal(e('pásame el PDF del manifiesto M10063997')[2], '');
  for (const q of ['¿qué manifiestos faltan por enviar?', 'manifiestos pendientes de enviar', '¿qué viajes faltan por enviar al RNDC?', 'dame los manifiestos por expedir']) assert.deepEqual(e(q).slice(1, 3), ['por_enviar', ''], q);
  assert.equal(e('envía al RNDC el viaje 2806 que está sin enviar')[2], 'expedir');
  assert.deepEqual(e('dame la remesa del viaje 2806')[0], { numero_viaje: 2806 }); assert.equal(e('envíame el pdf del viaje 2806')[2], ''); assert.equal(e('reenvía el manifiesto del viaje 2806 por whatsapp')[2], 'reenviar'); assert.equal(D.entender('¿cómo envío un manifiesto al RNDC?').accion, '');
});
