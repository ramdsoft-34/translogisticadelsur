// Validación previa a expedir: placa en el RNA (proceso 48), propietario y tenedor (Fase 4).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'prueba-secreta-de-mas-de-32-caracteres-000';
process.env.MONGODB_URI = (process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/tls_test') + '_rna';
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
const R = await import('../src/services/rndc/rna.js');

const CLAVE = 'ClavePrueba-Larga-1'; const app = crearApp(); const s = {}; let empresa; let cliente; let conductor; let n = 0;
const con = (t) => Object.fromEntries(['get', 'post', 'put'].map(m => [m, (u, b) => { const q = request(app)[m](u).set('Authorization', `Bearer ${t}`); return b ? q.send(b) : q; }]));
const consultas = () => sim.estado.log.filter(x => x.tipo === 6).length;
const registros = () => sim.estado.log.filter(x => x.tipo === 1).length;
const sincronizado = { estado: 'enviado', verificadoEn: new Date(), fecha: new Date(), hash: 'x' };
const dd = (dias) => { const t = new Date(Date.now() + dias * 86400000).toISOString(); return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`; };

// Viaje listo para expedir, con su vehículo ya registrado en el RNDC
async function listo({ rna, vehiculo = {}, viaje = {} } = {}) {
  n += 1; const placa = `RNA${100 + n}`;
  if (rna) sim.estado.rna.set(placa, rna);
  const veh = await M.Vehiculo.create({ empresa: empresa._id, placa, configuracion: '50', pesoVacio: 4000, pbv: 9000, soat: { numero: 'S1', vence: new Date(Date.now() + 200 * 864e5), aseguradoraNit: '8600284155' },
    propietario: { tipoId: 'C', numId: '12345678' }, tenedor: { tipoId: 'C', numId: '12345678' }, rndc: sincronizado, ...vehiculo });
  const hoy = new Date(); hoy.setUTCHours(0, 0, 0, 0);
  const v = await M.Viaje.create({ empresa: empresa._id, numero: n, fecha: hoy, cliente: cliente._id, destino: 'TUMACO', placa, conductor: conductor._id, codOrigen: '52001000', codDestino: '52835000',
    destinatario: { tipoId: 'N', numId: '8001234567', sede: '2' }, pesoKg: 5000, flete: 1500000, anticipo: 500000, estado: 'registrado', verificadoRndc: new Date(), ...viaje });
  return { v, veh, placa, id: v._id };
}
const enviar = (id, extra = {}) => s.ops.post(`/api/rndc/viajes/${id}/despachar`, { clave: 'clave-simulador', ...extra });
const validar = (id, extra = {}) => s.ops.post(`/api/rndc/viajes/${id}/rna`, { clave: 'clave-simulador', ...extra });
const codigos = (l) => l.map(x => x.codigo);

before(async () => {
  await conectar(process.env.MONGODB_URI); await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(M).filter(x => x?.syncIndexes).map(m => m.syncIndexes()));
  empresa = await M.Empresa.create({ nombre: 'Transportes RNA', nit: '900444555', dv: '6', rndc: { ambiente: 'SIMULADO', usuario: 'RNA@1', prefijoRemesa: 'R', prefijoManifiesto: 'M', codOrigen: '52001000', aplicarFopat: true,
    poliza: { numero: 'POL1', vence: new Date('2030-12-31'), aseguradoraNit: '8600284155', dueno: 'E' }, mercancia: { codigo: '009980', descripcion: 'VIVERES' } } });
  cliente = await M.Cliente.create({ empresa: empresa._id, nombre: 'Distribuidora', tipoId: 'N', nit: '800123456', dv: '7', sedeRemitente: '1' });
  conductor = await M.Tercero.create({ empresa: empresa._id, tipoId: 'C', numId: '12345678', nombres: 'PEDRO', apellido1: 'PEREZ', direccion: 'CL 1', codMunicipio: '52001000', celular: '3001234567',
    roles: ['conductor', 'titular'], licencia: { categoria: 'C2', numero: '12345678', vence: new Date('2030-01-01') }, rndc: sincronizado });
  for (const [sede, cod] of [['1', '52001000'], ['2', '52835000']]) {
    await M.Tercero.create({ empresa: empresa._id, tipoId: 'N', numId: '8001234567', nombres: 'DISTRIBUIDORA', direccion: 'CL 2', codMunicipio: cod, sede: { codigo: sede, nombre: `SEDE ${sede}` }, roles: ['remitente', 'destinatario'], rndc: sincronizado });
  }
  const hash = await bcrypt.hash(CLAVE, 10);
  for (const [k, rol] of [['ops', 'manifiestos'], ['reporta', 'reportero']]) {
    await M.Usuario.create({ nombre: k, email: `${k}@rna.test`, rol, empresa: empresa._id, passwordHash: hash });
    s[k] = con((await request(app).post('/api/auth/login').send({ email: `${k}@rna.test`, password: CLAVE })).body.token);
  }
});
beforeEach(() => { sim.estado.log.length = 0; });
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); sim.servidor.close(); });

test('Lee las respuestas del RNDC tal como llegan', () => {
  const irregular = R.datosRna({ placa: 'WBG332', estadomatricula: 'IRREGULAR', fechabloqueo: '20200130', fechadesbloqueo: '.', pbv: '7500', fechavence_soat: '27/05/2027', fechavence_rtm: '1/07/2027', clase: 'CAMION', servicio: 'Público', modalidad: 'CARGA' });
  assert.equal(irregular.fechaBloqueo.toISOString().slice(0, 10), '2020-01-30'); assert.equal(irregular.fechaDesbloqueo, null);
  assert.equal(irregular.rtmVence.toISOString().slice(0, 10), '2027-07-01'); assert.equal(irregular.pbv, 7500); assert.equal(irregular.encontrado, true);
  const normal = R.datosRna({ estadomatricula: '.', fechabloqueo: '.', clase: 'CAMION' });
  assert.equal(normal.estadoMatricula, ''); assert.equal(normal.fechaBloqueo, null);
  assert.equal(R.datosRna({ estadomatricula: '.', codconfiguracion: '54', clase: '', servicio: '', numero_ejes: '0' }).encontrado, false, 'una placa inexistente también trae «.»');
});

test('Reglas: qué bloquea y qué solo avisa', () => {
  const base = { consultadoEn: new Date(), encontrado: true, estadoMatricula: '', servicio: 'Público', modalidad: 'CARGA', soatVence: new Date('2027-06-30'), rtmVence: new Date('2027-06-30'), fechaMatricula: new Date('2010-01-01') };
  const ver = (rna, extra = {}) => { const r = R.evaluarPlaca({ placa: 'ABC123', rna: { ...base, ...rna }, descargue: new Date('2027-01-10'), ...extra }); return [codigos(r.bloqueos), codigos(r.avisos), r.omisiones]; };
  assert.deepEqual(ver({}), [[], [], false]);
  for (const e of ['CANCELACION MATRICULA', 'CHATARRIZADO', 'HURTO', 'PERDIDA TOTAL', 'INMOVILIZADO']) assert.deepEqual(ver({ estadoMatricula: e })[0], ['matricula'], e);
  assert.deepEqual(ver({ servicio: 'Particular' }), [[], ['servicio'], false]); assert.deepEqual(ver({ servicio: 'P\uFFFDblico' }), [[], [], false], 'la tilde dañada no cuenta');
  assert.deepEqual(ver({ modalidad: 'PASAJEROS' }), [[], ['modalidad'], false]); assert.deepEqual(ver({ modalidad: 'MIXTO' }), [[], ['modalidad'], false]);
  assert.deepEqual(ver({ estadoMatricula: 'IRREGULAR', fechaBloqueo: new Date('2020-01-30') }), [[], ['omisiones'], true]);
  assert.deepEqual(ver({ estadoMatricula: 'IRREGULAR', fechaBloqueo: new Date('2020-01-30'), fechaDesbloqueo: new Date('2021-01-30') }), [[], [], false]);
  // SOAT y técnico-mecánica se comparan con el descargue, no con hoy. No bloquean: piden confirmar que están vigentes en el RUNT
  const pide = (rna, extra = {}) => { const r = R.evaluarPlaca({ placa: 'ABC123', rna: { ...base, ...rna }, descargue: new Date('2027-01-10'), ...extra }); assert.deepEqual(r.bloqueos, []); return codigos(r.avisos.filter(a => a.confirmar)); };
  assert.deepEqual(pide({ soatVence: new Date('2027-01-10') }), [], 'vence el mismo día: solo avisa');
  assert.deepEqual(pide({ soatVence: new Date('2027-01-09') }), ['soat']); assert.deepEqual(ver({ soatVence: new Date('2027-01-10') }), [[], ['soat'], false]);
  assert.deepEqual(pide({ rtmVence: new Date('2027-01-09') }), ['rtm']); assert.deepEqual(ver({ rtmVence: null }), [[], ['rtm'], false]);
  assert.deepEqual(ver({ rtmVence: null, fechaMatricula: new Date('2025-06-01') }), [[], [], false], 'con menos de 2 años no la necesita');
  assert.deepEqual(ver({ rtmVence: new Date('2027-01-09'), fechaMatricula: new Date('2025-06-01') }), [[], [], false]);
  // El vehículo registrado en el RNDC con una póliza vigente: el RNDC acepta cualquiera de las dos fechas
  assert.deepEqual(ver({ soatVence: new Date('2027-01-09') }, { vehiculo: { rndc: { estado: 'enviado' }, soat: { vence: new Date('2027-12-01') } } }), [[], ['soat'], false]);
  assert.deepEqual(ver({ configuracion: '50', pbv: 16000 }, { vehiculo: { configuracion: '55', pbv: 9000 } })[1], ['configuracion', 'pbv']);
  assert.deepEqual(ver({ estadoMatricula: 'HURTO' }, { remolque: true }), [[], ['matricula'], false], 'el remolque solo avisa');
  assert.deepEqual(ver({ estadoMatricula: 'HURTO', consultadoEn: new Date(Date.now() - 13 * 36e5) }), [[], [], false], 'un dato de más de 12 horas no bloquea');
});

test('Vehículo normal: consulta una vez, guarda 12 horas y expide', async () => {
  const { id, placa } = await listo();
  const antes = await s.ops.get(`/api/rndc/viajes/${id}/vista-previa`);
  assert.equal(antes.body.prevalidacion.pendiente, true); assert.equal(consultas(), 0, 'la vista previa no consulta el RNDC');
  const r = await validar(id);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual([r.body.bloqueos, r.body.avisos, r.body.pendiente], [[], [], false]);
  assert.deepEqual(r.body.personas.map(p => [p.rol, p.estado]), [['Conductor', 'enviado'], ['Propietario', 'enviado'], ['Tenedor', 'enviado']]);
  const e = await enviar(id);
  assert.equal(e.body.manifiesto?.estado, 'aceptado', JSON.stringify(e.body)); assert.equal(consultas(), 1, 'al enviar se usa lo consultado');
  const t = await M.TransaccionRndc.findOne({ empresa: empresa._id, tipo: 6 }).lean();
  assert.match(t.solicitud, new RegExp(`<documento><PLACA>'${placa}'</PLACA></documento>`)); assert.ok(!/clave-simulador/.test(t.solicitud));
  assert.equal((await s.ops.get(`/api/rndc/viajes/${id}/vista-previa`)).body.prevalidacion, null, 'ya expedido no se valida');
});

test('«Reconsultar RNA ahora» vuelve a preguntar y quita el aviso', async () => {
  const { id, placa } = await listo({ rna: { FECHAVENCE_SOAT: dd(-3) }, vehiculo: { soat: { numero: 'S', vence: new Date(Date.now() - 3 * 864e5) } } });
  assert.deepEqual(codigos((await validar(id)).body.papeles), ['soat']);
  sim.estado.rna.delete(placa);
  assert.deepEqual(codigos((await validar(id)).body.papeles), ['soat'], 'dentro de las 12 horas no vuelve a consultar');
  assert.deepEqual((await validar(id, { forzar: true })).body.papeles, []); assert.equal(consultas(), 2);
});

test('Lo bloqueado no se envía ni gasta numeración', async () => {
  for (const [rna, codigo] of [[{ ESTADOMATRICULA: 'CANCELACION MATRICULA' }, /MAN077/], ['no_existe', /no aparece/], [{ ESTADOMATRICULA: 'HURTO' }, /MAN077/], [{ ESTADOMATRICULA: 'INMOVILIZADO' }, /MAN077/]]) {
    const { id } = await listo({ rna }); const antes = registros();
    const r = await enviar(id);
    assert.equal(r.status, 422, JSON.stringify(r.body)); assert.match(r.body.detalles.join(), codigo); assert.equal(registros(), antes);
    const v = await M.Viaje.findOne({ empresa: empresa._id, _id: id }).lean();
    assert.equal(v.estado, 'registrado'); assert.ok(!v.remesa?.numero); assert.equal(v.enviandoRndc, null, 'el viaje queda libre');
  }
});

test('SOAT o técnico-mecánica vencidos en el RNA: se confirma que están vigentes en el RUNT, se envía y queda en la auditoría', async () => {
  const { id, placa } = await listo({ rna: { FECHAVENCE_RTM: dd(-31), FECHAVENCE_SOAT: dd(-2) }, vehiculo: { soat: { numero: 'S', vence: new Date(Date.now() - 2 * 864e5), aseguradoraNit: '8600284155' } } });
  const antes = registros(); const r = await enviar(id);
  assert.equal(r.status, 422); assert.equal(r.body.detalles.length, 2); assert.match(r.body.detalles.join(), /SOAT.*técnico-mecánica/); assert.equal(registros(), antes);
  const lote = await s.ops.post('/api/rndc/despachar-lote', { clave: 'clave-simulador', viajes: [String(id)] });
  assert.match(lote.body[0].error, /Confirme el SOAT/); assert.equal(registros(), antes, 'el lote no lo envía sin confirmar');
  assert.equal((await enviar(id, { confirmaOmisiones: true })).status, 422, 'la otra casilla no sirve para esto');
  const ok = await enviar(id, { confirmaPapeles: true });
  assert.equal(ok.body.manifiesto?.estado, 'aceptado', JSON.stringify(ok.body));
  const a = await M.Auditoria.findOne({ empresa: empresa._id, accion: 'rndc_despachar', entidadId: String(id) }).lean();
  assert.deepEqual(a.detalle.papelesConfirmados.map(x => [x.codigo, x.placa]), [['soat', placa], ['rtm', placa]]); assert.ok(a.usuario && a.detalle.papelesConfirmados[0].vence);
  // Confirmar los papeles no abre lo que sí bloquea
  const mal = await listo({ rna: { ESTADOMATRICULA: 'HURTO', FECHAVENCE_RTM: dd(-1) } });
  assert.match((await enviar(mal.id, { confirmaPapeles: true })).body.detalles.join(), /MAN077/);
});

test('Omisiones (MAN078): pide confirmar y deja la constancia', async () => {
  const { id } = await listo({ rna: { ESTADOMATRICULA: 'IRREGULAR', FECHABLOQUEO: '20200130' } });
  const r = await enviar(id); assert.equal(r.status, 422); assert.match(r.body.detalles[0], /MAN078/);
  const ok = await enviar(id, { confirmaOmisiones: true });
  assert.equal(ok.body.manifiesto?.estado, 'aceptado', JSON.stringify(ok.body));
  const a = await M.Auditoria.findOne({ empresa: empresa._id, accion: 'rndc_despachar', entidadId: String(id) }).lean();
  assert.equal(a.detalle.omisionesConfirmadas, true);
});

test('RNDC sin respuesta o con respuesta vacía: avisa, no bloquea y queda en auditoría', async () => {
  for (const caso of ['error', 'vacio']) {
    const { id } = await listo({ rna: caso });
    const r = await validar(id);
    assert.equal(r.status, 200); assert.equal(r.body.sinRespuesta, true); assert.deepEqual(r.body.bloqueos, []); assert.deepEqual(codigos(r.body.avisos), ['sin_respuesta']);
    const antes = consultas(); const e = await enviar(id, { sinRna: true });
    assert.equal(e.body.manifiesto?.estado, 'aceptado', JSON.stringify(e.body)); assert.equal(consultas(), antes, 'la persona decidió seguir: no se espera otra vez');
    assert.equal((await M.Auditoria.findOne({ empresa: empresa._id, accion: 'rndc_despachar', entidadId: String(id) }).lean()).detalle.sinRespuestaRna, true);
  }
});

test('PBV vacío: se completa con el del RNA y el manifiesto lleva la FOPAT', async () => {
  const { id, veh } = await listo({ rna: { PBV: '16000' }, vehiculo: { pbv: null } });
  const r = await enviar(id); assert.equal(r.body.manifiesto?.estado, 'aceptado', JSON.stringify(r.body));
  assert.equal((await M.Vehiculo.findOne({ empresa: empresa._id, _id: veh._id }).lean()).pbv, 16000);
  const t = await M.TransaccionRndc.findOne({ empresa: empresa._id, viaje: id, proceso: 4, tipo: 1 }).lean();
  assert.match(t.solicitud, /<RETENCIONFOPAT>1500<\/RETENCIONFOPAT>/);
  const b = await listo({ rna: { PBV: '16000' } }); await validar(b.id);
  assert.equal((await M.Vehiculo.findOne({ empresa: empresa._id, _id: b.veh._id }).lean()).pbv, 9000, 'uno ya escrito no se toca');
});

test('Propietario y tenedor: bloquean solo si el vehículo falta por registrar', async () => {
  const en = await listo({ vehiculo: { tenedor: {}, propietario: { tipoId: 'C', numId: '99999999' } } });
  const r = (await validar(en.id)).body;
  assert.deepEqual([codigos(r.bloqueos), codigos(r.avisos)], [[], ['propietario', 'tenedor']]);
  assert.equal((await enviar(en.id)).body.manifiesto?.estado, 'aceptado');
  const nuevo = await listo({ vehiculo: { tenedor: {}, rndc: {} } });
  const x = await enviar(nuevo.id); assert.equal(x.status, 422); assert.match(x.body.detalles.join(), /Tenedor de la placa/);
  // Creado con sus datos completos y sin confirmar en el RNDC: no le falta nada, así que avisa y no bloquea
  await M.Tercero.create({ empresa: empresa._id, tipoId: 'C', numId: '55566677', nombres: 'ROSA', apellido1: 'MORA', direccion: 'CL 3', codMunicipio: '52001000', celular: '3001234567', roles: ['titular'] });
  const completo = await listo({ vehiculo: { tenedor: { tipoId: 'C', numId: '55566677' }, rndc: {} } });
  const y = (await validar(completo.id)).body;
  assert.deepEqual([codigos(y.bloqueos), codigos(y.avisos)], [[], ['tenedor']]);
});

test('Lote: salta el bloqueado con su motivo y sigue con los demás', async () => {
  const malo = await listo({ rna: 'no_existe' }); const caido = await listo({ rna: 'error' }); const bueno = await listo();
  const r = await s.ops.post('/api/rndc/despachar-lote', { clave: 'clave-simulador', viajes: [malo.id, caido.id, bueno.id] });
  assert.match(r.body[0].detalles.join(), /no aparece/); assert.equal(r.body[1].manifiesto.estado, 'aceptado'); assert.equal(r.body[1].sinRna, true); assert.equal(r.body[2].manifiesto.estado, 'aceptado');
});

test('Permisos y contraseña rechazada', async () => {
  const { id } = await listo();
  assert.equal((await s.reporta.post(`/api/rndc/viajes/${id}/rna`, { clave: 'x' })).status, 403);
  const r = await validar(id, { clave: 'clave-incorrecta' }); assert.equal(r.status, 400); assert.match(r.body.error, /contraseña/);
});

test('«Por enviar»: SOAT o técnico-mecánica vencidos se avisan desde la lista, también con un dato viejo', async () => {
  const revisar = async (id) => (await s.ops.post('/api/rndc/revision', { viajes: [String(id)] })).body.resultados[0];
  const a = await listo({ rna: { FECHAVENCE_RTM: dd(-31) } });
  let r = await revisar(a.id);
  assert.equal(r.nivel, 'ok', JSON.stringify(r.hallazgos)); assert.equal(r.placaSinConsultar, true); assert.equal(consultas(), 0, 'la lista no consulta el RNDC');
  await validar(a.id); r = await revisar(a.id);
  assert.equal(r.nivel, 'alerta'); assert.equal(r.placaSinConsultar, false); assert.deepEqual(r.hallazgos.filter(h => h.nivel === 'alerta').map(h => h.titulo), ['Técnico-mecánica vencida según el RNA']);
  // Tres días después sigue avisando; al abrir el viaje se consulta otra vez
  await M.Vehiculo.updateOne({ empresa: empresa._id, placa: a.placa }, { $set: { 'rna.consultadoEn': new Date(Date.now() - 72 * 36e5) } });
  r = await revisar(a.id); assert.equal(r.nivel, 'alerta'); assert.match(r.hallazgos[0].detalle, /Consulta del .*confírmela al expedir/);
  assert.deepEqual((await s.ops.get(`/api/rndc/viajes/${a.id}/vista-previa`)).body.prevalidacion.papeles, []);
  sim.estado.rna.delete(a.placa); await validar(a.id); assert.equal((await revisar(a.id)).nivel, 'ok', 'renovada: vuelve a quedar lista');
  // SOAT: vencido en el RNA y en la plataforma se dice una sola vez; con una póliza vigente registrada no es error
  const viejo = { soat: { numero: 'S', vence: new Date(Date.now() - 3 * 864e5), aseguradoraNit: '8600284155' } };
  const b = await listo({ rna: { FECHAVENCE_SOAT: dd(-3) }, vehiculo: viejo }); await validar(b.id);
  assert.deepEqual((await revisar(b.id)).hallazgos.filter(h => /SOAT/.test(h.titulo)).map(h => h.titulo), ['SOAT vencido según el RNA']);
  const c = await listo({ rna: { FECHAVENCE_SOAT: dd(-3) } }); await validar(c.id); assert.equal((await revisar(c.id)).nivel, 'ok');
  // Otros bloqueos tampoco dicen «Listo para enviar»
  for (const [rna, nivel] of [[{ SERVICIO: 'Particular' }, 'alerta'], ['no_existe', 'error'], [{ ESTADOMATRICULA: 'HURTO' }, 'error']]) {
    const d = await listo({ rna }); await validar(d.id); assert.equal((await revisar(d.id)).nivel, nivel);
  }
});

test('«Guardar cambios» guarda la casilla: se carga marcada, sale en la lista y se borra al cambiar la placa', async () => {
  const guardar = (id, x) => s.ops.put(`/api/rndc/viajes/${id}/datos`, x); const ver = async (id) => (await s.ops.get(`/api/rndc/viajes/${id}/vista-previa`)).body.prevalidacion;
  const revisar = async (id) => (await s.ops.post('/api/rndc/revision', { viajes: [String(id)] })).body.resultados[0];
  const auditorias = (id) => M.Auditoria.find({ empresa: empresa._id, accion: 'rndc_confirmar_papeles', entidadId: String(id) }).sort({ createdAt: 1 }).lean();
  const a = await listo({ rna: { FECHAVENCE_RTM: dd(-31) } }); await validar(a.id);
  assert.equal((await guardar(a.id, { confirmaciones: { placa: 'OTR999', papeles: true } })).body.prevalidacion.papelesConfirmados, false, 'confirmado para otra placa no vale');
  const r = await guardar(a.id, { confirmaciones: { placa: a.placa, papeles: true } });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.prevalidacion.papelesConfirmados, true); assert.equal((await ver(a.id)).confirmado.por, 'ops');
  let l = await revisar(a.id); assert.equal(l.nivel, 'ok'); assert.equal(l.confirmado.texto, 'Confirmado RUNT');
  await guardar(a.id, { confirmaciones: { placa: a.placa, papeles: true } }); await guardar(a.id, { observaciones: 'X' });
  const aud = await auditorias(a.id); assert.equal(aud.length, 1, 'repetir no repite la auditoría');
  assert.deepEqual([aud[0].detalle.placa, aud[0].detalle.papeles[0].codigo, aud[0].usuarioNombre], [a.placa, 'rtm', 'ops']); assert.ok(aud[0].createdAt);
  // Desmarcar y guardar la quita; otra fecha vencida en el RNA la vuelve a pedir
  await guardar(a.id, { confirmaciones: { placa: a.placa, papeles: false } }); assert.equal((await ver(a.id)).papelesConfirmados, false); assert.equal((await auditorias(a.id)).length, 2);
  await guardar(a.id, { confirmaciones: { placa: a.placa, papeles: true } });
  sim.estado.rna.set(a.placa, { FECHAVENCE_RTM: dd(-31), FECHAVENCE_SOAT: dd(-2) }); await M.Vehiculo.updateOne({ empresa: empresa._id, placa: a.placa }, { $set: { 'soat.vence': new Date(Date.now() - 2 * 864e5) } });
  assert.equal((await validar(a.id, { forzar: true })).body.papelesConfirmados, false); l = await revisar(a.id); assert.equal(l.nivel, 'alerta'); assert.equal(l.confirmado, null);
  // Cambiar de vehículo la borra, aunque luego se vuelva a la placa anterior
  sim.estado.rna.set(a.placa, { FECHAVENCE_RTM: dd(-31) }); await validar(a.id, { forzar: true }); await guardar(a.id, { confirmaciones: { placa: a.placa, papeles: true } }); assert.equal((await ver(a.id)).papelesConfirmados, true);
  const otro = await listo(); await guardar(a.id, { placa: otro.placa, confirmaciones: { placa: a.placa, papeles: true } });
  assert.ok(!(await M.Viaje.findOne({ empresa: empresa._id, _id: a.id }).lean()).confirmacionRna); await guardar(a.id, { placa: a.placa }); assert.equal((await ver(a.id)).papelesConfirmados, false);
  // Con lo guardado, el lote lo envía; desmarcada en la ventana (false) no se envía
  await guardar(a.id, { confirmaciones: { placa: a.placa, papeles: true } }); assert.equal((await enviar(a.id, { confirmaPapeles: false })).status, 422);
  const lote = await s.ops.post('/api/rndc/despachar-lote', { clave: 'clave-simulador', viajes: [String(a.id)] }); assert.equal(lote.body[0].manifiesto?.estado, 'aceptado', JSON.stringify(lote.body));
  // Omisiones en la matrícula: igual
  const o = await listo({ rna: { ESTADOMATRICULA: 'IRREGULAR', FECHABLOQUEO: '20200130' } }); await validar(o.id); assert.equal((await revisar(o.id)).nivel, 'alerta');
  assert.equal((await guardar(o.id, { confirmaciones: { placa: o.placa, omisiones: true } })).body.prevalidacion.omisionesConfirmadas, true);
  l = await revisar(o.id); assert.equal(l.nivel, 'ok'); assert.equal(l.confirmado.texto, 'Autorización confirmada');
  assert.equal((await s.reporta.put(`/api/rndc/viajes/${o.id}/datos`, { confirmaciones: { placa: o.placa, omisiones: false } })).status, 403);
  assert.equal((await enviar(o.id)).body.manifiesto?.estado, 'aceptado');
});
