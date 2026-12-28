// Prueba integral de la API contra MongoDB local (base *_test) y el simulador
// local del RNDC. Nunca contacta el RNDC real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.MONGODB_URI = process.env.MONGODB_URI_TEST || 'mongodb://127.0.0.1:27017/translogisticadelsur_test';
process.env.RNDC_PERMITIR_PRODUCCION = 'false';
process.env.RNDC_PERMITIR_PRUEBAS = 'false';
process.env.GEMINI_API_KEY = '';   // la revisión con IA nunca sale a internet en las pruebas
process.env.RNDC_LLAVE_MAESTRA = crypto.randomBytes(32).toString('base64');

const { crearSimulador } = await import('../tools/rndcSimulador.js');
const sim = crearSimulador();
await new Promise(r => sim.servidor.listen(0, '127.0.0.1', r));
process.env.RNDC_SIMULADOR_URL = `http://127.0.0.1:${sim.servidor.address().port}/soap/IBPMServices`;

// Sur Track simulado (puerta de integración de Cooespatrans) para las pruebas de rastreo
const http = await import('node:http');
const surTrack = { viajes: new Map(), activos: [], clave: crypto.randomBytes(24).toString('hex') };
surTrack.servidor = http.createServer((req, res) => {
  let cuerpo = '';
  req.on('data', c => { cuerpo += c; });
  req.on('end', () => {
    const json = (st, b) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (req.url.startsWith('/search')) return json(200, [{ display_name: 'Ipiales, Nariño, Colombia', lat: '0.8300', lon: '-77.6400' }]);
    if (req.url.startsWith('/route/v1/driving/')) return json(200, { code: 'Ok', routes: [{ distance: 82318, duration: 4467,
      geometry: { coordinates: [[-77.28, 1.21], [-77.4, 1.08], [-77.64, 0.83]] } }] });
    if (req.headers['x-integracion-clave'] !== surTrack.clave) return json(401, { mensaje: 'clave' });
    const ruta = new URL(req.url, 'http://x').pathname.replace('/api/integracion', '');
    const choferes = [{ choferId: 'c1', nombre: 'Pedro Pablo Perez Gomez', cedula: '12345678', placa: 'ABC123' },
      { choferId: 'c2', nombre: 'Ana Ruiz', cedula: '55667788', placa: 'XYZ987' }, { choferId: 'c3', nombre: 'Sin Placa', cedula: '1', placa: '' }];
    if (ruta === '/vehiculos') return json(200, choferes);
    if (ruta === '/rastreo/activos') return json(200, surTrack.activos);
    const ck = { checklistId: 'c'.repeat(24), fecha: new Date().toISOString(), completo: true, vigente: true, documentos: { seguroSOAT: true }, equipos: { luces: false }, vehiculo: {},
      firma: { nombre: 'Pedro', cedula: '12345678', fecha: new Date().toISOString(), imagenBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' } };
    if (ruta === '/checklist') return json(200, { chofer: { nombre: 'Pedro' }, checklist: { ...ck, firma: { ...ck.firma, imagenBase64: undefined } } });
    if (ruta === '/checklist/' + 'c'.repeat(24)) return json(200, { chofer: { nombre: 'Pedro' }, checklist: ck });
    if (ruta === '/viajes' && req.method === 'GET') return json(200, [...surTrack.viajes.values()]);
    if (ruta === '/viajes' && req.method === 'POST') {
      const b = JSON.parse(cuerpo);
      const previo = [...surTrack.viajes.values()].find(v => v.referenciaExterna === b.referencia);
      if (previo) return json(200, { ...previo, existente: true });
      const ch = choferes.find(c => c.placa === String(b.placa).toUpperCase());
      if (!ch) return json(404, { mensaje: 'El conductor o la placa no están registrados en Sur Track' });
      const viajeId = crypto.randomBytes(12).toString('hex');
      const clientes = (b.clientes || []).map((c, i) => ({ ...c, clienteId: crypto.randomBytes(12).toString('hex'), estadoEntrega: 'pendiente' }));
      const v = { viajeId, codigo: b.codigo, estado: 'pendiente', chofer: ch, referenciaExterna: b.referencia, clientesSt: clientes, rutaSugerida: b.rutaSugerida };
      surTrack.viajes.set(viajeId, v);
      return json(201, { ...v, clientes: clientes.map(c => ({ clienteId: c.clienteId, referencia: c.referencia })) });
    }
    let m = ruta.match(/^\/viajes\/([a-f0-9]{24})\/clientes$/);
    if (m && req.method === 'PUT') {
      const v = surTrack.viajes.get(m[1]); if (!v) return json(404, {});
      if (v.estado !== 'pendiente') return json(409, { mensaje: 'El conductor ya aceptó el viaje en Sur Track: los clientes no se pueden cambiar' });
      v.clientesSt = (JSON.parse(cuerpo).clientes || []).map(c => ({ ...c, clienteId: crypto.randomBytes(12).toString('hex'), estadoEntrega: 'pendiente' }));
      return json(200, { clientes: v.clientesSt.map(c => ({ clienteId: c.clienteId, referencia: c.referencia })) });
    }
    m = ruta.match(/^\/viajes\/([a-f0-9]{24})\/finalizar$/);
    if (m) { const v = surTrack.viajes.get(m[1]); if (!v) return json(404, {}); v.estado = 'completado'; return json(200, { estado: v.estado }); }
    m = ruta.match(/^\/rastreo\/([a-f0-9]{24})$/);
    if (m) {
      const v = surTrack.viajes.get(m[1]); if (!v) return json(404, { mensaje: 'no' });
      return json(200, { viaje: v, ultima: null, clientes: (v.clientesSt || []).map(c => ({ clienteId: c.clienteId, nombre: c.nombre, direccion: c.direccion,
        estadoEntrega: c.estadoEntrega, valorRecibido: c.valorRecibido || 0, fechaEntrega: c.fechaEntrega || null, entrega: c.entrega || null })),
        ruta: v.clientesSt?.length ? { coordenadas: [{ lat: 1.21, lng: -77.28 }, { lat: 1.22, lng: -77.29 }] } : null, puntos: [{ lat: 1.2136, lng: -77.2811, velocidad: 10, hora: '2026-11-20T10:00:00Z' },
        { lat: 1.2236, lng: -77.2811, velocidad: 25, hora: '2026-11-20T10:05:00Z' }] });
    }
    json(404, { mensaje: 'ruta' });
  });
});
await new Promise(r => surTrack.servidor.listen(0, '127.0.0.1', r));
process.env.COOESPATRANS_INTEGRACION_URL = `http://127.0.0.1:${surTrack.servidor.address().port}/api/integracion`;
process.env.COOESPATRANS_INTEGRACION_CLAVE = surTrack.clave;
process.env.OSRM_URL = `http://127.0.0.1:${surTrack.servidor.address().port}`;
process.env.NOMINATIM_URL = `http://127.0.0.1:${surTrack.servidor.address().port}`;

// Servidor de la app Sur Track nueva, simulado: solo recibe viajes de conductores con la cuenta activada
const appSt = { viajes: new Map(), activos: [], cuentas: new Map(), autorizado: null, pagos: new Map(), padron: null, planillas: [], documentos: new Map(), clave: crypto.randomBytes(24).toString('hex') };
const FOTO = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
appSt.servidor = http.createServer((req, res) => {
  const partes = [];
  req.on('data', c => { partes.push(c); });
  req.on('end', () => {
    const json = (st, b) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (req.headers['x-integracion-clave'] !== appSt.clave) return json(401, { error: 'clave' });
    const url = new URL(req.url, 'http://x'); const ruta = url.pathname.replace('/api/integracion', '');
    const crudo = Buffer.concat(partes);
    // Documentos del viaje (manifiesto, remesa, soporte interno) para la app del conductor
    const md = ruta.match(/^\/viajes\/([^/]+)\/documentos\/([a-z]+)$/);
    if (md && req.method === 'PUT') {
      if (crudo.subarray(0, 5).toString() !== '%PDF-') return json(415, { error: 'no es PDF' });
      appSt.documentos.set(`${md[1]}:${md[2]}`, { numero: url.searchParams.get('numero'), tamano: crudo.length }); return json(201, { tipo: md[2] });
    }
    if (md && req.method === 'DELETE') { appSt.documentos.delete(`${md[1]}:${md[2]}`); res.writeHead(204); return res.end(); }
    let mp = ruta.match(/^\/pagos\/([^/]+)\/([^/]+)\/pdf$/);
    if (mp && req.method === 'PUT') {
      const pg = appSt.pagos.get(decodeURIComponent(mp[2])); if (!pg) return json(404, { error: 'no' });
      if (req.headers['content-type'] !== 'application/pdf' || crudo.subarray(0, 5).toString() !== '%PDF-') return json(415, { error: 'pdf' });
      pg.pdf = crudo.length; res.writeHead(204); return res.end();
    }
    const cuerpo = crudo.toString();
    const b = cuerpo ? JSON.parse(cuerpo) : {};
    mp = ruta.match(/^\/pagos\/([^/]+)\/([^/]+)$/);
    if (mp && req.method === 'PUT') {
      if (!appSt.cuentas.has(b.cedula)) return json(404, { error: 'sin cuenta', codigo: 'sin_conductor' });
      const num = decodeURIComponent(mp[2]); const nuevo = !appSt.pagos.has(num);
      appSt.pagos.set(num, { ...appSt.pagos.get(num), ...b, empresaId: mp[1] });
      return json(nuevo ? 201 : 200, { pagoId: 'p-' + num });
    }
    // Planillas (la lógica real se prueba en el backend de Sur Track; aquí solo el paso de datos)
    if (ruta === '/planillas/padron' && req.method === 'PUT') { appSt.padron = b; return json(200, { activos: b.conductores.length, inactivados: 0, planillasNuevas: b.conductores.length }); }
    if (ruta === '/planillas' && req.method === 'GET') {
      appSt.ultimaConsulta = Object.fromEntries(url.searchParams);
      return json(200, { periodo: '2026-12', ahora: new Date().toISOString(), indicadores: { total: appSt.planillas.length, recibidas: 0, pendientes: appSt.planillas.length, vencidas: 0, excluidas: 0, porDecidir: 0, cumplimiento: 0 }, items: appSt.planillas });
    }
    mp = ruta.match(/^\/planillas\/([a-f0-9]{24})\/archivo$/);
    if (mp && req.method === 'GET') { if (url.searchParams.get('empresaId') !== appSt.empresaPlanillas) return json(404, { error: 'no' }); res.writeHead(200, { 'content-type': 'application/pdf' }); return res.end(Buffer.from('%PDF-1.4 planilla')); }
    mp = ruta.match(/^\/planillas\/([a-f0-9]{24})\/(excluir|incluir|carga-tardia)$/);
    if (mp && req.method === 'POST') { appSt.ultimaDecision = { accion: mp[2], ...b }; return json(200, { id: mp[1], nombre: 'Pedro', periodo: '2026-12', estado: mp[2] === 'excluir' ? 'excluida' : 'pendiente' }); }
    // Versión de la app (superadministrador)
    if (ruta === '/app-version' && req.method === 'GET') return json(200, appSt.version || null);
    if (ruta === '/app-version' && req.method === 'PUT') { appSt.version = b; return json(200, b); }
    // Avisos a conductores (la lógica real se prueba en el backend de Sur Track)
    if (ruta === '/avisos/conductores') return json(200, [{ id: 'c'.repeat(24), nombre: 'Pedro', cedula: '12345678', terceroId: 'x' }]);
    if (ruta === '/avisos/vista-previa') { appSt.ultimoAviso = b; return json(200, { total: 1, masivo: false, nombres: ['Pedro'] }); }
    if (ruta === '/avisos' && req.method === 'POST') { appSt.ultimoAviso = b; return json(201, { id: 'a'.repeat(24), titulo: b.titulo, total: 1, estado: 'enviada' }); }
    if (ruta === '/avisos' && req.method === 'GET') return json(200, { total: 0, pagina: 1, items: [], automaticos: [], empresaId: url.searchParams.get('empresaId') });
    if (ruta.startsWith('/avisos/automaticos/reglas') && req.method === 'PUT') { appSt.ultimoAviso = b; return json(200, { clave: 'pago', activa: b.activa }); }
    if (ruta === '/conductores' && req.method === 'GET') {
      return json(200, url.searchParams.get('cedulas').split(',').filter(c => appSt.cuentas.has(c)).map(c => ({ cedula: c, ...appSt.cuentas.get(c) })));
    }
    if (ruta === '/conductores/invitar') {
      appSt.cuentas.set(b.cedula, { estado: 'invitado', email: b.email, invitacionVence: new Date(Date.now() + 72 * 3600000).toISOString() });
      appSt.ultimaInvitacion = b;
      return json(201, { conductorId: 'x', estado: 'invitado', codigo: 'K7P2QX9M', vence: appSt.cuentas.get(b.cedula).invitacionVence });
    }
    if (ruta === '/conductores/desvincular') { appSt.cuentas.delete(b.cedula); res.writeHead(204); return res.end(); }
    if (ruta === '/rastreo/activos') return json(200, appSt.activos);
    if (ruta === '/viajes' && req.method === 'GET') return json(200, [...appSt.viajes.values()].map(v => ({ viajeId: v.viajeId, codigo: v.codigo, estado: v.estado })));
    if (ruta === '/viajes' && req.method === 'POST') {
      if (appSt.cuentas.get(b.cedula)?.estado !== 'activo') return json(404, { error: 'El conductor no tiene cuenta activa en la app para esta empresa.', codigo: 'sin_conductor' });
      const viajeId = crypto.randomBytes(12).toString('hex');
      const clientes = (b.clientes || []).map(c => ({ ...c, clienteId: crypto.randomBytes(12).toString('hex') }));
      appSt.viajes.set(viajeId, { viajeId, codigo: b.codigo, estado: 'pendiente', clientes });
      return json(201, { viajeId, codigo: b.codigo, estado: 'pendiente', clientes: clientes.map(c => ({ clienteId: c.clienteId, referencia: c.referencia })) });
    }
    let m = ruta.match(/^\/viajes\/([a-f0-9]{24})\/finalizar$/);
    if (m) { const v = appSt.viajes.get(m[1]); if (!v) return json(404, {}); v.estado = 'completado'; return json(200, { viajeId: m[1], estado: v.estado }); }
    m = ruta.match(/^\/rastreo\/([a-f0-9]{24})$/);
    if (m) {
      const v = appSt.viajes.get(m[1]); if (!v) return json(404, { error: 'no' });
      return json(200, { viaje: { viajeId: v.viajeId, codigo: v.codigo, estado: v.estado }, ultima: null, ruta: null, puntos: [],
        clientes: v.clientes.map(c => ({ clienteId: c.clienteId, nombre: c.nombre, estadoEntrega: c.entrega ? 'entregado' : 'pendiente', valorRecibido: 0,
          entrega: c.entrega || null })) });
    }
    if (ruta === '/fotos/' + 'a'.repeat(24)) { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(FOTO); }
    const ck = { checklistId: 'd'.repeat(24), fecha: new Date().toISOString(), placa: 'ABC123', kilometraje: 184520, completo: true, vigente: !!appSt.autorizado,
      resultado: 'no_apto', criticosMal: ['luces'], autorizacion: appSt.autorizado,
      detalle: [{ grupo: 'equipos', clave: 'luces', nombre: 'Luces', critico: true, valor: 'mal', observacion: 'Direccional dañada' },
        { grupo: 'documentos', clave: 'seguroSOAT', nombre: 'SOAT', critico: true, valor: 'bien', observacion: '' }],
      firma: { nombre: 'Pedro', cedula: '12345678', fecha: new Date().toISOString() } };
    if (ruta === '/checklist') return appSt.cuentas.get(url.searchParams.get('cedula'))?.estado === 'activo' ? json(200, { chofer: { nombre: 'Pedro' }, checklist: ck }) : json(404, { error: 'no' });
    if (ruta === '/checklist/' + 'd'.repeat(24)) return json(200, { chofer: { nombre: 'Pedro' }, checklist: ck });
    if (ruta === `/checklist/${'d'.repeat(24)}/autorizar`) { appSt.autorizado = { ...b, fecha: new Date().toISOString() }; return json(200, { ...ck, vigente: true, autorizacion: appSt.autorizado }); }
    json(404, { error: 'ruta' });
  });
});
await new Promise(r => appSt.servidor.listen(0, '127.0.0.1', r));
process.env.SURTRACK_APP_INTEGRACION_URL = `http://127.0.0.1:${appSt.servidor.address().port}/api/integracion`;
process.env.SURTRACK_APP_INTEGRACION_CLAVE = appSt.clave;

const { default: request } = await import('supertest');
const mongoose = (await import('mongoose')).default;
const bcrypt = (await import('bcryptjs')).default;
const { conectar } = await import('../src/db.js');
const { crearApp } = await import('../src/app.js');
const M = await import('../src/models/index.js');
const { importarMunicipios } = await import('../scripts/importarMunicipios.js');

const app = crearApp();
const api = () => request(app);
const CLAVE = `Prueba${crypto.randomInt(100000, 999999)}`;   // contraseña local de prueba
const CLAVE_RNDC = 'clave-simulador';
const s = {};                                                  // estado compartido entre pruebas

const login = async (email, password = CLAVE) => {
  const r = await api().post('/api/auth/login').send({ email, password });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token;
};
const con = (token) => ({
  get: (u) => api().get(u).set('Authorization', `Bearer ${token}`),
  // Varios viajes de la misma placa el mismo día se registran a propósito en estas pruebas: se confirman (la pregunta
  // del viaje repetido tiene su propia prueba, que manda confirmarRepetido: false)
  post: (u, b) => api().post(u).set('Authorization', `Bearer ${token}`)
    .send(u === '/api/viajes' && b && b.confirmarRepetido === undefined ? { ...b, confirmarRepetido: true } : b),
  put: (u, b) => api().put(u).set('Authorization', `Bearer ${token}`).send(b),
  del: (u) => api().delete(u).set('Authorization', `Bearer ${token}`),
});

before(async () => {
  await conectar(process.env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(M).filter(x => x?.syncIndexes).map(m => m.syncIndexes()));
  await importarMunicipios();
  await M.Usuario.create({ nombre: 'Super', email: 'super@prueba.test', rol: 'superadmin', passwordHash: await bcrypt.hash(CLAVE, 10) });
});

after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  sim.servidor.close();
  surTrack.servidor.close();
  appSt.servidor.close();
});

test('SuperAdmin crea dos empresas con su administrador', async () => {
  s.sa = con(await login('super@prueba.test'));
  for (const [k, nit] of [['A', '900111222'], ['B', '900333444']]) {
    const r = await s.sa.post('/api/admin/empresas', {
      nombre: `Transportes ${k}`, nit, dv: '1', ciudad: 'Pasto',
      administrador: { nombre: `Admin ${k}`, email: `admin${k.toLowerCase()}@prueba.test`, password: CLAVE },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    s[`empresa${k}`] = r.body.empresa._id;
  }
  const lista = await s.sa.get('/api/admin/empresas');
  assert.equal(lista.body.length, 2);
  s.adminA = con(await login('admina@prueba.test'));
  s.adminB = con(await login('adminb@prueba.test'));
});

test('Solo hay un SuperAdmin y un Administrador por empresa', async () => {
  await assert.rejects(M.Usuario.create({ nombre: 'Otro', email: 'super2@prueba.test', rol: 'superadmin', passwordHash: 'x' }), { code: 11000 });
  const segundo = await s.sa.post(`/api/admin/empresas/${s.empresaA}/administradores`, { nombre: 'Otro admin', email: 'admin2@prueba.test', password: CLAVE });
  assert.equal(segundo.status, 409);
  await assert.rejects(M.Usuario.create({ nombre: 'Otro', email: 'admin3@prueba.test', rol: 'admin', empresa: s.empresaA, passwordHash: 'x' }), { code: 11000 });
  const porAdmin = await s.adminA.post('/api/usuarios', { nombre: 'Otro admin', email: 'admin4@prueba.test', rol: 'admin', password: CLAVE });
  assert.equal(porAdmin.status, 409);
  const roles = (await s.adminA.get('/api/usuarios/roles')).body;
  assert.equal(roles.find(r => r.clave === 'admin').asignable, false);
  // El SuperAdmin reemplaza a la persona encargada editando el único administrador
  const [admin] = (await s.sa.get(`/api/admin/empresas/${s.empresaB}/administradores`)).body;
  const cambio = await s.sa.put(`/api/admin/administradores/${admin._id}`, { nombre: 'Admin B2', email: 'adminb2@prueba.test' });
  assert.equal(cambio.status, 200, JSON.stringify(cambio.body));
  s.adminB = con(await login('adminb2@prueba.test'));
});

test('El SuperAdmin no opera datos de empresas y los demás no administran empresas', async () => {
  assert.equal((await s.sa.get('/api/viajes')).status, 403);
  assert.equal((await s.adminA.get('/api/admin/empresas')).status, 403);
});

test('Administrador crea usuarios de su empresa con roles válidos', async () => {
  for (const [rol, email] of [['reportero', 'reportero@a.test'], ['manifiestos', 'manif@a.test'], ['contabilidad', 'conta@a.test']]) {
    const r = await s.adminA.post('/api/usuarios', { nombre: rol, email, rol, password: CLAVE });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  const malo = await s.adminA.post('/api/usuarios', { nombre: 'x', email: 'x@a.test', rol: 'superadmin', password: CLAVE });
  assert.equal(malo.status, 400);
  s.reportero = con(await login('reportero@a.test'));
  s.manif = con(await login('manif@a.test'));
  s.conta = con(await login('conta@a.test'));
  assert.equal((await s.reportero.get('/api/usuarios')).status, 403);
  assert.equal((await s.adminB.get('/api/usuarios')).body.length, 1, 'B solo ve su propio usuario');
});

test('Maestros: cliente, destino/tarifa, conductor y vehículo', async () => {
  const cli = await s.adminA.post('/api/maestros/clientes', { nombre: 'Distribuidora Sur', tipoId: 'N', nit: '800123456', dv: '7', sedeRemitente: '1' });
  assert.equal(cli.status, 201, JSON.stringify(cli.body));
  s.cliente = cli.body._id;
  const tar = await s.adminA.post('/api/maestros/tarifas', {
    cliente: s.cliente, destino: 'Tumaco', codMunicipio: '52835000', tarifaCliente: 2000000, tarifaAuxiliar: 50000,
    destinatario: { tipoId: 'N', numId: '8001234567', sede: '2' },
    fleteConductor: 1500000, auxiliarPagado: 40000, anticipoHabitual: 500000, pesoKg: 5000,
  });
  assert.equal(tar.status, 201, JSON.stringify(tar.body));
  s.tarifa = tar.body._id;
  const cond = await s.manif.post('/api/maestros/terceros', {
    tipoId: 'C', numId: '12.345.678', nombres: 'Pedro', apellido1: 'Pérez', apellido2: 'Gómez', celular: '3001234567',
    direccion: 'Calle 1 # 2-3', codMunicipio: '52001000', roles: ['conductor', 'titular'],
    licencia: { categoria: 'C2', numero: '12345678', vence: '2030-01-01' },
  });
  assert.equal(cond.status, 201, JSON.stringify(cond.body));
  assert.equal(cond.body.numId, '12345678');
  s.conductor = cond.body._id;
  const veh = await s.manif.post('/api/maestros/vehiculos', {
    placa: 'abc-123', configuracion: '50', configuracionNombre: '2', marca: '1', modelo: 2015, pesoVacio: 4000, pbv: 9000,
    soat: { numero: 'S1', vence: '2030-01-01', aseguradoraNit: '8600284155' },
    propietario: { tipoId: 'C', numId: '12345678' }, tenedor: { tipoId: 'C', numId: '12345678' }, conductorHabitual: s.conductor,
  });
  assert.equal(veh.status, 201, JSON.stringify(veh.body));
  assert.equal(veh.body.placa, 'ABC123');
  s.vehiculo = veh.body._id;
  // Un conductor con NIT no es válido (manual RNDC 8.1)
  const malo = await s.manif.post('/api/maestros/terceros', { tipoId: 'N', numId: '9001112221', nombres: 'Empresa', roles: ['conductor'] });
  assert.equal(malo.status, 400);
  // El reportero no edita maestros
  assert.equal((await s.reportero.post('/api/maestros/clientes', { nombre: 'X' })).status, 403);
});

test('Aislamiento: la empresa B no ve ni usa datos de A', async () => {
  assert.equal((await s.adminB.get('/api/maestros/clientes')).body.length, 0);
  assert.equal((await s.adminB.get(`/api/maestros/terceros/${s.conductor}`)).status, 404);
  assert.equal((await s.adminB.put(`/api/maestros/clientes/${s.cliente}`, { nombre: 'Robado' })).status, 404);
  const cruzado = await s.adminB.post('/api/viajes', { fecha: '2026-10-10', cliente: s.cliente, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  assert.equal(cruzado.status, 400, 'no puede usar cliente/conductor de otra empresa');
  // Defensa en profundidad: una consulta sin empresa es rechazada por el modelo
  await assert.rejects(() => M.Viaje.find({}).lean(), /sin empresa/);
});

test('Reportero registra un viaje; se completan valores desde la tarifa', async () => {
  const r = await s.reportero.post('/api/viajes', {
    fecha: '2026-10-10', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123',
    conductor: s.conductor, conAuxiliar: true, observaciones: 'Entrega en bodega',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.numero, 1);
  assert.equal(r.body.flete, 1500000);
  assert.equal(r.body.tarifa, 2000000);
  assert.equal(r.body.codDestino, '52835000');
  assert.equal(r.body.saldo, 1000000);
  s.viaje = r.body._id;
  const lista = await s.manif.get('/api/viajes?estado=registrado');
  assert.equal(lista.body.total, 1);
  assert.equal((await s.adminB.get(`/api/viajes/${s.viaje}`)).status, 404);
});

test('RNDC: sin configuración la remesa no se envía y se informan los faltantes', async () => {
  const prev = await s.manif.get(`/api/rndc/viajes/${s.viaje}/vista-previa`);
  assert.equal(prev.status, 200);
  assert.ok(prev.body.remesa.problemas.some(p => p.startsWith('MERCANCIAREMESA')), JSON.stringify(prev.body.remesa.problemas));
  const r = await s.manif.post(`/api/rndc/viajes/${s.viaje}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(r.status, 422);
  assert.ok(r.body.detalles.length > 0);
  assert.equal(sim.estado.log.length, 0, 'no se envió nada al simulador');
});

test('RNDC: configuración (solo admin) y bloqueo de ambientes oficiales', async () => {
  assert.equal((await s.manif.put('/api/rndc/config', { prefijoRemesa: 'R' })).status, 403);
  const prod = await s.adminA.put('/api/rndc/config', { ambiente: 'PRODUCCION' });
  assert.equal(prod.status, 400, 'producción deshabilitada en el servidor de pruebas');
  const r = await s.adminA.put('/api/rndc/config', {
    ambiente: 'SIMULADO', usuario: 'USUARIOWS@1', prefijoRemesa: 'R', prefijoManifiesto: 'M', codOrigen: '52001000',
    poliza: { numero: 'POL1', vence: '2027-12-31', aseguradoraNit: '8600284155', dueno: 'E' },
    mercancia: { codigo: '009980', descripcion: 'VIVERES Y ABARROTES' }, siguienteRemesa: 500, siguienteManifiesto: 700,
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const cfg = await s.adminA.get('/api/rndc/config');
  assert.equal(cfg.body.siguienteRemesa, 500);
  assert.equal(cfg.body.usuario, 'USUARIOWS@1');
  assert.equal(cfg.body.mercancia.codigo, '009980');
});

test('RNDC: consecutivo con letras y números', async () => {
  const cfg = (await s.adminA.get('/api/rndc/config')).body;
  assert.equal(cfg.consecutivoRemesa, 'R500');
  assert.equal((await s.adminA.put('/api/rndc/config', { consecutivoRemesa: 'R-500' })).status, 400, 'solo letras y números');
  assert.equal((await s.adminA.put('/api/rndc/config', { consecutivoRemesa: 'REM' })).status, 400, 'debe terminar en número');
  // Se puede bajar si el número no está usado (corrección de un número mal escrito)
  assert.equal((await s.adminA.put('/api/rndc/config', { consecutivoRemesa: 'R499', motivoConsecutivo: 'Prueba de cambio de consecutivo' })).status, 200);
  assert.equal((await s.adminA.get('/api/rndc/config')).body.consecutivoRemesa, 'R499');
  await s.adminA.put('/api/rndc/config', { consecutivoRemesa: 'R500', motivoConsecutivo: 'Prueba de cambio de consecutivo' });
  // Cambio de serie con ceros a la izquierda: se conservan
  assert.equal((await s.adminA.put('/api/rndc/config', { consecutivoManifiesto: 'mc0700', motivoConsecutivo: 'Prueba de cambio de serie' })).status, 200);
  const c2 = (await s.adminA.get('/api/rndc/config')).body;
  assert.equal(c2.consecutivoManifiesto, 'MC0700');
  assert.equal(c2.prefijoManifiesto, 'MC0');
  // Se vuelve a la serie de las demás pruebas
  await s.adminA.put('/api/rndc/config', { consecutivoManifiesto: 'M700', motivoConsecutivo: 'Prueba de cambio de serie' });
  assert.equal((await s.adminA.get('/api/rndc/config')).body.consecutivoManifiesto, 'M700');
});

test('RNDC: el reportero no puede despachar', async () => {
  assert.equal((await s.reportero.post(`/api/rndc/viajes/${s.viaje}/despachar`, { clave: CLAVE_RNDC })).status, 403);
});

test('RNDC: despacho de remesa + manifiesto contra el simulador', async () => {
  const r = await s.manif.post(`/api/rndc/viajes/${s.viaje}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.remesa.estado, 'aceptado', JSON.stringify(r.body));
  assert.equal(r.body.remesa.numero, 'R500');
  assert.equal(r.body.manifiesto.estado, 'aceptado', JSON.stringify(r.body));
  // El manifiesto lleva el mismo número de su remesa (R500 → M500)
  assert.equal(r.body.manifiesto.numero, 'M500');
  assert.equal(r.body.manifiesto.qr.length, 28);
  // El RNDC radicó el manifiesto pero la plataforma lo tiene como rechazado (p. ej. respondió «No active document»
  // y el reintento dio MAN352): al reenviar se toma el que ya está en el RNDC, sin enviar otro
  const antes = await M.TransaccionRndc.countDocuments({ empresa: { $exists: true }, viaje: s.viaje, proceso: 4 });
  await M.Viaje.updateOne({ empresa: { $exists: true }, _id: s.viaje }, { $set: { estado: 'remesa', 'manifiesto.estado': 'rechazado', 'manifiesto.numero': 'M999', 'manifiesto.mensaje': 'Error MAN352' } });
  const rr = await s.manif.post(`/api/rndc/viajes/${s.viaje}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(rr.status, 200, JSON.stringify(rr.body));
  assert.equal(rr.body.manifiesto.estado, 'aceptado', JSON.stringify(rr.body));
  assert.equal(rr.body.manifiesto.numero, 'M500', 'el parejo que ya estaba en el RNDC');
  assert.match(rr.body.manifiesto.mensaje, /ya tenía radicado/);
  assert.equal(await M.TransaccionRndc.countDocuments({ empresa: { $exists: true }, viaje: s.viaje, proceso: 4 }), antes, 'no se envió otro manifiesto');
  await M.Viaje.updateOne({ empresa: { $exists: true }, _id: s.viaje }, { $set: { 'manifiesto.qr': r.body.manifiesto.qr } });
  // Un número cuyo reemplazo lleva otro viaje (M500. tras anular M500) cuenta como usado: el RNDC no lo deja repetir
  const { numeroUsado } = await import('../src/services/rndc/operaciones.js');
  const emp = (await M.Viaje.findOne({ empresa: { $exists: true }, _id: s.viaje }).select('empresa').lean()).empresa;
  await M.Viaje.updateOne({ empresa: emp, _id: s.viaje }, { $set: { 'manifiesto.numero': 'M500.' } });
  assert.ok(await numeroUsado(emp, 'manifiesto', 'M500'), 'M500 ya se usó (su reemplazo es M500.)');
  assert.equal(await numeroUsado(emp, 'manifiesto', 'M50'), null, 'M50 no');
  await M.Viaje.updateOne({ empresa: emp, _id: s.viaje }, { $set: { 'manifiesto.numero': 'M500' } });
  const v = (await s.manif.get(`/api/viajes/${s.viaje}`)).body;
  assert.equal(v.estado, 'manifestado');
  // Los datos bloqueados ya no se pueden cambiar
  assert.equal((await s.manif.put(`/api/viajes/${s.viaje}`, { placa: 'XYZ999' })).status, 409);
  // Con el manifiesto vigente no se cambia ningún dato, tampoco los internos; solo el auxiliar (días y pagado)
  for (const c of [{ observaciones: 'Ok' }, { tarifa: 1 }, { planilla: 'X' }, { auxiliarPagado: true, tarifa: 1 }]) {
    const b = await s.manif.put(`/api/viajes/${s.viaje}`, c);
    assert.equal(b.status, 409, JSON.stringify(c)); assert.match(b.body.error, /anule el manifiesto/);
  }
  assert.match((await s.manif.get(`/api/viajes/${s.viaje}`)).body.bloqueo, /anule el manifiesto/);
  const auxAntes = (await s.manif.get(`/api/viajes/${s.viaje}`)).body;
  const aux = await s.manif.put(`/api/viajes/${s.viaje}`, { conAuxiliar: true, diasAuxiliar: 2, auxiliarPagado: true });
  assert.equal(aux.status, 200, JSON.stringify(aux.body)); assert.equal(aux.body.diasAuxiliar, 2); assert.equal(aux.body.auxiliarPagado, true);
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: s.viaje }, { $set: { conAuxiliar: auxAntes.conAuxiliar, diasAuxiliar: auxAntes.diasAuxiliar ?? 0, auxiliarPagado: null } });
  // La transacción quedó registrada sin la clave
  const tx = await s.manif.get(`/api/rndc/transacciones?viaje=${s.viaje}`);
  // Remesa y manifiesto (tipo 1) y la consulta previa de la placa en el RNA (tipo 6, proceso 48)
  assert.deepEqual(tx.body.map(t => `${t.tipo}/${t.proceso}`).sort(), ['1/3', '1/4', '6/48']);
  // La lista no lleva el XML (es pesado); lo guardado tiene la clave oculta
  assert.ok(tx.body.every(t => t.solicitud === undefined && t.respuesta === undefined));
  const guardadas = await M.TransaccionRndc.find({ empresa: { $exists: true }, viaje: s.viaje }).lean();
  assert.equal(guardadas.length, 3);
  assert.ok(guardadas.every(t => !t.solicitud.includes(CLAVE_RNDC) && t.solicitud.includes('<password>*****</password>')));
  // Envío al simulador con el NIT con dígito de verificación y la remesa en el manifiesto
  const m = [...sim.estado.manifiestos.values()][0];
  assert.equal(m.NUMNITEMPRESATRANSPORTE, '9001112221');
  assert.deepEqual(m.remesas, ['R500']);
  assert.equal(m.CODMUNICIPIODESTINOMANIFIESTO, '52835000');
  assert.equal(m.RETENCIONFUENTEMANIFIESTO, '15000');
});

test('Manifiesto PDF con QR', async () => {
  const r = await s.manif.get(`/api/reportes/manifiesto/${s.viaje}`).buffer(true).parse((res, cb) => {
    const partes = []; res.on('data', c => partes.push(c)); res.on('end', () => cb(null, Buffer.concat(partes)));
  });
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/pdf');
  assert.equal(r.body.subarray(0, 4).toString(), '%PDF');
  const { textoQR } = await import('../src/services/reportes/manifiesto.js');
  const t = textoQR({ radicado: '1', fechaExp: '2026/10/10', placa: 'ABC123', config: '2', origen: 'PASTO NARIÑO', destino: 'TUMACO NARIÑO',
    mercancia: 'VIVERES', condDoc: '12345678', empresa: 'Transportes A', seguro: 'x'.repeat(28) });
  assert.ok(t.startsWith('MEC:1\r\nFecha:2026/10/10\r\nPlaca:ABC123\r\nConfig:2\r\nOrig:PASTO NARINO'));
  assert.ok(t.endsWith(`Seguro:${'x'.repeat(28)}`));
  assert.ok(!t.includes('Remolque:'), 'sin remolque no va el dato');
});

test('RNDC: consulta de manifiesto en el simulador', async () => {
  const r = await s.manif.post('/api/rndc/consultar', { clave: CLAVE_RNDC, que: 'manifiesto', filtros: { NUMMANIFIESTOCARGA: 'M500' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.documentos.length, 1);
  assert.equal(r.body.documentos[0].numplaca, 'ABC123');
});

test('RNDC: tercero se envía una vez y no se reenvía sin cambios', async () => {
  const r1 = await s.manif.post(`/api/rndc/terceros/${s.conductor}/enviar`, { clave: CLAVE_RNDC });
  assert.equal(r1.body.ok, true, JSON.stringify(r1.body));
  const r2 = await s.manif.post(`/api/rndc/terceros/${s.conductor}/enviar`, { clave: CLAVE_RNDC });
  assert.equal(r2.body.sinCambios, true);
  await s.manif.put(`/api/maestros/terceros/${s.conductor}`, { celular: '3109998888' });
  const t = (await s.manif.get(`/api/maestros/terceros/${s.conductor}`)).body;
  assert.equal(t.rndc.estado, 'sin_enviar', 'al cambiar datos queda pendiente de sincronizar');
  const r3 = await s.manif.post(`/api/rndc/terceros/${s.conductor}/enviar`, { clave: CLAVE_RNDC });
  assert.equal(r3.body.ok, true);
});

test('RNDC: contraseña incorrecta queda como rechazo del RNDC', async () => {
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-10-11', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  s.viaje2 = v.body._id;
  // Con la contraseña mal, la consulta del número al RNDC falla antes de enviar
  const sinClave = await s.manif.post(`/api/rndc/viajes/${s.viaje2}/despachar`, { clave: 'clave-incorrecta' });
  assert.equal(sinClave.status, 400);
  assert.match(sinClave.body.error, /no aceptó el usuario o la contraseña/);
  const r = await s.manif.post(`/api/rndc/viajes/${s.viaje2}/despachar`, { clave: 'rechaza-registros' });
  assert.equal(r.body.remesa.estado, 'rechazado', JSON.stringify(r.body));
  assert.match(r.body.remesa.mensaje, /no válidos/);
  // El reintento usa el mismo consecutivo (la remesa rechazada no existe en el RNDC)
  const r2 = await s.manif.post(`/api/rndc/viajes/${s.viaje2}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(r2.body.remesa.numero, r.body.remesa.numero);
  assert.equal(r2.body.manifiesto.estado, 'aceptado');
});

test('Viaje con otro remitente: se guarda, va en la remesa y el cliente queda como propietario', async () => {
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-10-12', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor,
    remitente: { tipoId: 'n', numId: '900.123.456-7', sede: '3' } });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  assert.deepEqual(v.body.remitente, { tipoId: 'N', numId: '9001234567', sede: '3' });
  const p = (await s.manif.get(`/api/rndc/viajes/${v.body._id}/vista-previa`)).body;
  const R = Object.fromEntries(p.remesa.variables);
  assert.deepEqual([R.NUMIDREMITENTE, R.CODSEDEREMITENTE, R.NUMIDPROPIETARIO], ['9001234567', '3', '8001234567']);
  assert.equal(p.remitente.origen, 'otro');
  // Volver al predeterminado
  const e = await s.reportero.put(`/api/viajes/${v.body._id}`, { remitente: { tipoId: '', numId: '', sede: '' } });
  assert.equal(e.status, 200, JSON.stringify(e.body));
  const R2 = Object.fromEntries((await s.manif.get(`/api/rndc/viajes/${v.body._id}/vista-previa`)).body.remesa.variables);
  assert.equal(R2.NUMIDREMITENTE, '8001234567');
  const b = await s.adminA.del(`/api/viajes/${v.body._id}`);
  assert.ok([200, 204].includes(b.status), JSON.stringify(b.body));
});

test('Manifiestos RNDC: revisar, corregir tras un rechazo y reenviar', async () => {
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-02', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  s.viaje3 = v.body._id;
  // Solo quien opera el RNDC corrige los datos de envío
  assert.equal((await s.reportero.put(`/api/rndc/viajes/${s.viaje3}/datos`, { pesoKg: 1 })).status, 403);
  const malo = await s.manif.post(`/api/rndc/viajes/${s.viaje3}/despachar`, { clave: 'rechaza-registros' });
  assert.equal(malo.body.remesa.estado, 'rechazado');
  const prev = (await s.manif.get(`/api/rndc/viajes/${s.viaje3}/vista-previa`)).body;
  assert.match(prev.ultimoError.mensaje, /no válidos/, 'se muestra la respuesta real del RNDC');
  assert.equal(prev.documentos.remesa.estado, 'rechazado');
  assert.deepEqual(prev.maestros.map(m => m.rol), ['Vehículo', 'Conductor']);
  // Corrección antes de reenviar (devuelve la nueva vista previa)
  const c = await s.manif.put(`/api/rndc/viajes/${s.viaje3}/datos`, { pesoKg: 4200, observaciones: 'Corregido', flete: 1400000 });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.ok(c.body.manifiesto.variables.some(([n, x]) => n === 'VALORFLETEPACTADOVIAJE' && x === '1400000'));
  const ok = await s.manif.post(`/api/rndc/viajes/${s.viaje3}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(ok.body.manifiesto.estado, 'aceptado', JSON.stringify(ok.body));
  assert.equal((await s.manif.get(`/api/rndc/viajes/${s.viaje3}/vista-previa`)).body.ultimoError, null);
  // Con manifiesto aceptado ya no se editan sus datos aquí
  assert.equal((await s.manif.put(`/api/rndc/viajes/${s.viaje3}/datos`, { pesoKg: 1 })).status, 409);
});

test('Revisión «Por enviar»: detecta MAN092 antes de enviar, aplica la corrección y explica un rechazo', async () => {
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-06-17', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor, pesoKg: 3000 });
  const id = v.body._id;
  // Manifiesto forzado a «municipal o urbano» con origen y destino en municipios distintos
  const aj = await s.manif.put(`/api/rndc/viajes/${id}/datos`, { ajustes: { manifiesto: { CODOPERACIONTRANSPORTE: 'U' } } });
  assert.equal(aj.status, 422, 'ya no se deja elegir'); assert.match(aj.body.error, /General/);
  // Un viaje guardado antes del bloqueo puede traerlo: la revisión lo sigue detectando y corrigiendo
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: id }, { $set: { 'ajustesRndc.manifiesto': { CODOPERACIONTRANSPORTE: 'U' } } });
  assert.equal((await s.reportero.post('/api/rndc/revision', { viajes: [id] })).status, 403, 'solo quien opera el RNDC');
  assert.equal((await s.manif.post('/api/rndc/revision', { viajes: ['x'] })).status, 400);
  const r = await s.manif.post('/api/rndc/revision', { viajes: [id] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ia.activa, false);
  const rev = r.body.resultados[0];
  const h = rev.hallazgos.find(x => x.codigo === 'MAN092');
  assert.equal(rev.nivel, 'error');
  assert.ok(h, JSON.stringify(rev.hallazgos));
  assert.deepEqual([h.correccion.documento, h.correccion.variable, h.correccion.valor, h.correccion.aplicable], ['manifiesto', 'CODOPERACIONTRANSPORTE', 'G', true]);
  // Correcciones que no se aplican con un clic o con valores inválidos
  assert.equal((await s.manif.post(`/api/rndc/viajes/${id}/aplicar-correccion`, { documento: 'manifiesto', variable: 'NUMPLACA', valor: 'ZZZ999' })).status, 400);
  assert.equal((await s.manif.post(`/api/rndc/viajes/${id}/aplicar-correccion`, { documento: 'manifiesto', variable: 'CODOPERACIONTRANSPORTE', valor: 'Q' })).status, 400);
  const ap = await s.manif.post(`/api/rndc/viajes/${id}/aplicar-correccion`, { documento: 'manifiesto', variable: 'CODOPERACIONTRANSPORTE', valor: 'G' });
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
  assert.ok(!ap.body.hallazgos.some(x => x.codigo === 'MAN092'), 'ya no aparece');
  const prev = (await s.manif.get(`/api/rndc/viajes/${id}/vista-previa`)).body;
  assert.ok(prev.manifiesto.variables.some(([n, x]) => n === 'CODOPERACIONTRANSPORTE' && x === 'G'));
  // Rechazo del RNDC: la revisión lo muestra con la respuesta real; sin clave de IA no consulta afuera
  await s.manif.post(`/api/rndc/viajes/${id}/despachar`, { clave: 'rechaza-registros' });
  const r2 = (await s.manif.get(`/api/rndc/viajes/${id}/revision`)).body;
  assert.equal(r2.nivel, 'error');
  assert.ok(r2.hallazgos[0].mensajeRndc, JSON.stringify(r2.hallazgos[0]));
  assert.ok(r2.ia === null || r2.ia.motivo === 'sin_clave', JSON.stringify(r2.ia));
  // Enviado y aceptado: ya no se aplican correcciones al manifiesto
  const ok = await s.manif.post(`/api/rndc/viajes/${id}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(ok.body.manifiesto.estado, 'aceptado', JSON.stringify(ok.body));
  assert.equal((await s.manif.post(`/api/rndc/viajes/${id}/aplicar-correccion`, { documento: 'manifiesto', variable: 'CODOPERACIONTRANSPORTE', valor: 'U' })).status, 409);
});

test('IA: el diagnóstico de un rechazo desconocido se guarda y se puede leer', async () => {
  const { env } = await import('../src/config/env.js');
  const ia = await import('../src/services/rndc/ia.js');
  const respuesta = { causa: 'Causa de prueba', queHacer: 'Reenviar', correcciones: [], confianza: 'media' };
  const gemini = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: JSON.stringify(respuesta) }] }] })); }); });
  await new Promise(r => gemini.listen(0, '127.0.0.1', r));
  const antes = { ...env.gemini };
  Object.assign(env.gemini, { clave: 'clave-prueba', url: `http://127.0.0.1:${gemini.address().port}`, pausaMs: 0 });
  try {
    const datos = { documentos: { remesa: [], manifiesto: [['CODOPERACIONTRANSPORTE', 'G']] }, proceso: 4, mensaje: 'Error XYZ999 desconocido' };
    assert.equal((await ia.diagnostico(s.empresaA, s.viaje3, 'huella-prueba', datos)).estado, 'pendiente');
    let d;
    for (let i = 0; i < 60; i++) { d = await M.RevisionIaRndc.findOne({ empresa: s.empresaA, viaje: s.viaje3, huella: 'huella-prueba' }).lean(); if (d && d.estado !== 'pendiente') break; await new Promise(r => setTimeout(r, 100)); }
    assert.equal(d?.estado, 'listo', JSON.stringify(d));
    assert.equal(d.resultado.causa, 'Causa de prueba');
    assert.equal((await ia.diagnostico(s.empresaA, s.viaje3, 'huella-prueba', datos)).estado, 'listo', 'la segunda vez sale de lo guardado');
  } finally { Object.assign(env.gemini, antes); gemini.close(); }
});

test('Duplicados: detecta la misma persona con la cédula mal digitada, une sin perder relaciones y corrige nombres', async () => {
  const crear = (numId, extra = {}) => s.adminA.post('/api/maestros/terceros', { tipoId: 'C', numId, nombres: 'LUISA FERNANDA', apellido1: 'ORTIZ', apellido2: 'BRAVO', roles: ['conductor'], direccion: 'Calle 5', codMunicipio: '52001000', ...extra });
  const bueno = (await crear('1085278424', { celular: '3001112233' })).body;
  const malo = (await crear('1085278442', { telefono: '7210000' })).body;   // dos dígitos intercambiados
  assert.ok(bueno._id && malo._id, JSON.stringify(malo));
  const otra = (await s.adminA.post('/api/maestros/terceros', { tipoId: 'C', numId: '55001234', nombres: 'MAYRA ORTIZ BRAVO', apellido1: 'ORTIZ', apellido2: 'BRAVO', direccion: 'Calle 6', codMunicipio: '52001000' })).body;
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-06-18', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'XYZ987', conductor: malo._id });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  const d = (await s.adminA.get('/api/maestros/duplicados')).body;
  const g = d.terceros.find(x => x.registros.some(r => r._id === malo._id));
  assert.ok(g, 'encuentra el par');
  assert.deepEqual([g.motivo, g.certeza], ['mismo_nombre', 'alta']);
  assert.equal(g.registros.find(r => r._id === malo._id).relaciones.viajes, 1, 'cuenta sus viajes');
  assert.ok(d.nombresConApellidos.some(x => x._id === otra._id && x.sugerido === 'MAYRA'), 'nombres con los apellidos repetidos');
  assert.equal((await s.adminB.get('/api/maestros/duplicados')).body.terceros.length, 0, 'otra empresa no ve estos registros');
  // Unir: solo el administrador y con confirmación
  assert.equal((await s.manif.post('/api/maestros/duplicados/unir', { conservar: bueno._id, quitar: [malo._id], confirmar: true })).status, 403);
  assert.equal((await s.adminA.post('/api/maestros/duplicados/unir', { conservar: bueno._id, quitar: [malo._id] })).status, 400, 'sin confirmar no une');
  assert.equal((await s.adminA.post('/api/maestros/duplicados/unir', { conservar: bueno._id, quitar: [otra._id], confirmar: true })).status, 409, 'personas distintas no se unen');
  const u = await s.adminA.post('/api/maestros/duplicados/unir', { conservar: bueno._id, quitar: [malo._id], confirmar: true });
  assert.equal(u.status, 200, JSON.stringify(u.body));
  assert.equal(u.body.movidos['viajes (conductor)'], 1);
  const vj = (await s.manif.get(`/api/viajes/${v.body._id}`)).body;
  assert.equal(String(vj.conductor?._id || vj.conductor), bueno._id, 'el viaje queda con el registro conservado');
  const conservado = (await s.adminA.get(`/api/maestros/terceros?q=1085278424`)).body;
  const lista = conservado.items || conservado;
  assert.equal(lista[0].telefono, '7210000', 'completa los datos que le faltaban');
  assert.equal(((await s.adminA.get(`/api/maestros/terceros?q=1085278442`)).body.items || []).length, 0, 'el unido queda archivado y no sale en la lista');
  assert.ok(!(await s.adminA.get('/api/maestros/duplicados')).body.terceros.some(x => x.registros.some(r => r._id === malo._id)));
  // Corregir nombres con apellidos repetidos: solo con confirmación
  assert.equal((await s.adminA.post('/api/maestros/nombres/corregir', { ids: [otra._id] })).status, 400);
  const c = (await s.adminA.post('/api/maestros/nombres/corregir', { ids: [otra._id], confirmar: true })).body;
  assert.deepEqual(c.corregidos.map(x => x.despues), ['MAYRA']);
  await s.manif.del(`/api/viajes/${v.body._id}`);
});

test('Viaje repetido: la misma placa el mismo día pide confirmación (428) y con ella se registra', async () => {
  const cuerpo = { fecha: '2026-12-01', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor };
  const a = await s.reportero.post('/api/viajes', { ...cuerpo, confirmarRepetido: false });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const b = await s.reportero.post('/api/viajes', { ...cuerpo, confirmarRepetido: false });
  assert.equal(b.status, 428);
  assert.match(b.body.error, /ya tiene un viaje ese día/);
  assert.ok(b.body.detalles[0].includes(`N° ${a.body.numero}`));
  const c = await s.reportero.post('/api/viajes', { ...cuerpo, confirmarRepetido: true });
  assert.equal(c.status, 201);
  for (const x of [a, c]) assert.equal((await s.reportero.del(`/api/viajes/${x.body._id}`)).status, 200);
});

test('Viajes que no requieren manifiesto no aparecen en Manifiestos RNDC', async () => {
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-02', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123',
    conductor: s.conductor, requiereManifiesto: false });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  assert.equal(v.body.requiereManifiesto, false);
  const pendientes = (await s.manif.get('/api/viajes?estado=registrado,remesa&rndc=1')).body.viajes.map(x => x._id);
  assert.ok(!pendientes.includes(v.body._id));
  const r = await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(r.status, 409);
  // Con el soporte vigente no se cambia ni se elimina: primero se anula
  assert.equal((await s.reportero.put(`/api/viajes/${v.body._id}`, { requiereManifiesto: true })).status, 409);
  assert.equal((await s.reportero.del(`/api/viajes/${v.body._id}`)).status, 409);
  assert.equal((await s.manif.post(`/api/gestion/soportes/viajes/${v.body._id}/anular`, { motivo: 'Lleva manifiesto' })).status, 200);
  assert.equal((await s.reportero.put(`/api/viajes/${v.body._id}`, { requiereManifiesto: true })).status, 200);
  assert.ok((await s.manif.get('/api/viajes?estado=registrado,remesa&rndc=1')).body.viajes.some(x => x._id === v.body._id));
  assert.equal((await s.reportero.del(`/api/viajes/${v.body._id}`)).status, 200);
});

test('Titular automático según la placa y manifiesto sin pasar por Viajes', async () => {
  const tit = await s.manif.post('/api/maestros/terceros', { tipoId: 'C', numId: '7654321', nombres: 'Rosa', apellido1: 'Titular', celular: '3001112233',
    direccion: 'Calle 9', codMunicipio: '52001000', roles: ['titular'] });
  assert.equal(tit.status, 201, JSON.stringify(tit.body));
  await s.manif.put(`/api/maestros/vehiculos/${s.vehiculo}`, { titularHabitual: tit.body._id });
  // Creado desde Manifiestos RNDC: no se pide titular; sale del vehículo
  const v = await s.manif.post('/api/viajes', { fecha: '2026-11-03', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123',
    conductor: s.conductor, origen: 'manifiesto', requiereManifiesto: false });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  assert.equal(v.body.titular._id, tit.body._id);
  assert.equal(v.body.origen, 'manifiesto');
  assert.equal(v.body.requiereManifiesto, true, 'lo creado en Manifiestos siempre requiere manifiesto');
  // Sin titular habitual, el titular es el conductor (vacío)
  await s.manif.put(`/api/maestros/vehiculos/${s.vehiculo}`, { titularHabitual: null });
  const v2 = await s.reportero.post('/api/viajes', { fecha: '2026-11-03', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  assert.equal(v2.body.titular, null);
  for (const x of [v.body._id, v2.body._id]) await s.manif.del(`/api/viajes/${x}`);
});

test('Actualizar vehículos desde el RNDC: individual y por lotes de 30', async () => {
  const esperar = async (estados) => {
    for (let i = 0; i < 150; i += 1) {
      const p = (await s.manif.get('/api/rndc/vehiculos/actualizacion')).body.proceso;
      if (p && estados.includes(p.estado)) return p;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('el proceso no llegó a ' + estados.join('/'));
  };
  // El vehículo está en el RNDC; aquí se le cambia un dato y se recupera
  const env = await s.manif.post(`/api/rndc/vehiculos/${s.vehiculo}/enviar`, { clave: CLAVE_RNDC, forzar: true });
  assert.equal(env.body.ok, true, JSON.stringify(env.body));
  await M.Vehiculo.updateOne({ empresa: s.empresaA, _id: s.vehiculo }, { $set: { pesoVacio: 1111 } });
  const uno = await s.manif.post('/api/rndc/vehiculos/actualizar', { clave: CLAVE_RNDC, placa: 'abc-123' });
  assert.equal(uno.body.estado, 'actualizado', JSON.stringify(uno.body));
  assert.ok(uno.body.campos.includes('pesoVacio'), JSON.stringify(uno.body.campos));
  assert.equal((await M.Vehiculo.findOne({ empresa: s.empresaA, _id: s.vehiculo }).lean()).pesoVacio, 4000);
  assert.equal((await s.manif.post('/api/rndc/vehiculos/actualizar', { clave: CLAVE_RNDC, placa: 'ABC123' })).body.estado, 'sin_cambios');
  assert.equal((await s.manif.post('/api/rndc/vehiculos/actualizar', { clave: CLAVE_RNDC, placa: 'ZZZ999' })).body.estado, 'no_registrado');
  assert.equal((await s.reportero.post('/api/rndc/vehiculos/actualizar', { clave: CLAVE_RNDC, placa: 'ABC123' })).status, 403);

  // 31 vehículos más (no están en el RNDC) para tener dos lotes
  await M.Vehiculo.insertMany(Array.from({ length: 31 }, (_, i) => ({ empresa: s.empresaA, placa: `LOT${String(i).padStart(3, '0')}` })));
  const total = await M.Vehiculo.countDocuments({ empresa: s.empresaA });
  const ini = await s.manif.post('/api/rndc/vehiculos/actualizacion', { clave: CLAVE_RNDC, modo: 'lotes', solo: 'todos' });
  assert.equal(ini.status, 202, JSON.stringify(ini.body));
  assert.equal(ini.body.clave, undefined, 'la contraseña no se devuelve');
  assert.equal((await s.manif.post('/api/rndc/vehiculos/actualizacion', { clave: CLAVE_RNDC, modo: 'todos' })).status, 409, 'un solo proceso por empresa');
  const p1 = await esperar(['esperando']);
  assert.equal(p1.lotes.length, 1);
  assert.equal(p1.lotes[0].resultados.length, 30);
  assert.equal(p1.procesados, 30);
  const p2 = await (async () => { await s.manif.post('/api/rndc/vehiculos/actualizacion/continuar', {}); return esperar(['esperando', 'terminado']); })();
  assert.equal(p2.loteActual, 2);
  let fin = p2;
  while (fin.estado === 'esperando') { await s.manif.post('/api/rndc/vehiculos/actualizacion/continuar', {}); fin = await esperar(['esperando', 'terminado']); }
  assert.equal(fin.procesados, total);
  assert.equal(fin.actualizados + fin.sinCambios + fin.noEncontrados + fin.errores, total);
  assert.ok(fin.noEncontrados >= 31, 'las placas que el RNDC no tiene quedan como no encontradas');
  assert.equal(await M.Vehiculo.countDocuments({ empresa: s.empresaA }), total, 'no se crean vehículos');

  // Contraseña rechazada: el proceso se detiene de inmediato
  await s.manif.post('/api/rndc/vehiculos/actualizacion', { clave: 'clave-incorrecta', modo: 'todos', solo: 'todos' });
  const det = await esperar(['detenido']);
  assert.equal(det.procesados, 1);
  assert.match(det.mensaje, /contraseña/);
  // Sigue donde quedó: con «solo pendientes» se saltan los consultados en los últimos días
  await M.Vehiculo.updateMany({ empresa: s.empresaA, placa: /^LOT0[0-1]/ }, { $set: { 'rndc.consultadoEn': null } });
  const resto = await s.manif.post('/api/rndc/vehiculos/actualizacion', { clave: CLAVE_RNDC, modo: 'todos', solo: 'pendientes' });
  assert.equal(resto.status, 202, JSON.stringify(resto.body));
  assert.equal(resto.body.total, 20, 'solo los no consultados');
  await esperar(['terminado']);
  assert.equal((await s.manif.post('/api/rndc/vehiculos/actualizacion', { clave: CLAVE_RNDC, modo: 'todos', solo: 'pendientes' })).status, 400, 'nada pendiente');
  await M.Vehiculo.deleteMany({ empresa: s.empresaA, placa: /^LOT/ });
});

test('Actualizar terceros desde el RNDC: confirma los importados del Excel', async () => {
  const esperar = async (estados) => {
    for (let i = 0; i < 150; i += 1) {
      const p = (await s.manif.get('/api/rndc/terceros/actualizacion')).body.proceso;
      if (p && estados.includes(p.estado)) return p;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('el proceso no llegó a ' + estados.join('/'));
  };
  // El conductor está en el RNDC; aquí queda como «importado sin confirmar» y con un dato distinto
  const env = await s.manif.post(`/api/rndc/terceros/${s.conductor}/enviar`, { clave: CLAVE_RNDC, forzar: true });
  assert.equal(env.body.ok, true, JSON.stringify(env.body));
  const c = await M.Tercero.findOne({ empresa: s.empresaA, _id: s.conductor }).lean();
  await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: { direccion: 'CAMBIADA', 'rndc.mensaje': 'Importado de la plantilla (datos del RNDC)' } });
  const uno = await s.manif.post('/api/rndc/terceros/actualizar', { clave: CLAVE_RNDC, tipoId: c.tipoId, numId: c.numId });
  assert.equal(uno.body.estado, 'actualizado', JSON.stringify(uno.body));
  assert.ok(uno.body.campos.includes('direccion'), JSON.stringify(uno.body.campos));
  const conf = await M.Tercero.findOne({ empresa: s.empresaA, _id: s.conductor }).lean();
  assert.equal(conf.direccion, c.direccion);
  assert.doesNotMatch(conf.rndc.mensaje, /^Importado/, 'queda confirmado con el RNDC');
  assert.equal((await s.manif.post('/api/rndc/terceros/actualizar', { clave: CLAVE_RNDC, tipoId: 'C', numId: '99999999' })).body.estado, 'no_registrado');
  assert.equal((await s.reportero.post('/api/rndc/terceros/actualizar', { clave: CLAVE_RNDC, tipoId: c.tipoId, numId: c.numId })).status, 403);
  // El celular registrado en la plataforma no se pierde al volver a traer el conductor del RNDC (ni al verificar antes de expedir)
  const celAntes = (await M.Tercero.findOne({ empresa: s.empresaA, _id: s.conductor }).lean()).celular;
  await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: { celular: '3009990011', telefono: '7234567' } });
  assert.equal((await s.manif.post('/api/rndc/terceros/actualizar', { clave: CLAVE_RNDC, tipoId: c.tipoId, numId: c.numId })).status, 200);
  await s.manif.post('/api/rndc/verificar/tercero', { tipoId: c.tipoId, numId: c.numId, clave: CLAVE_RNDC, roles: ['conductor'] });
  const conCel = await M.Tercero.findOne({ empresa: s.empresaA, _id: s.conductor }).lean();
  assert.equal(conCel.celular, '3009990011', 'el celular sigue igual después de traerlo del RNDC');
  assert.equal(conCel.telefono, '7234567', 'el teléfono no se borra con un vacío del RNDC');
  await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: { celular: celAntes || '' } });
  // El RNDC devuelve, junto al registro actual, uno antiguo de la misma cédula sin licencia ni celular («0»):
  // la licencia del conductor llega, no se borra y el «0» no queda como celular (caso ABELARDO ROSERO, ACEGRALES PARRA)
  {
    const [llave, actual] = [...sim.estado.maestros.entries()].find(([k]) => k.startsWith('T|') && k.includes(`|${c.tipoId}|${c.numId}|`));
    assert.ok(/[1-9]/.test(actual.NUMLICENCIACONDUCCION || ''), 'el conductor del simulador tiene licencia');
    const viejo = { ...actual, NUMCELULARPERSONA: '0', NUMTELEFONOCONTACTO: '0', CODCATEGORIALICENCIACONDUCCION: '0', NUMLICENCIACONDUCCION: '0', FECHAVENCIMIENTOLICENCIA: '' };
    const llaveVieja = `${llave}-viejo`;
    sim.estado.maestros.set(llaveVieja, viejo);
    try {
      await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: { celular: '0', telefono: '0', 'licencia.numero': '', 'licencia.categoria': '', 'licencia.vence': null } });
      const r0 = await s.manif.post('/api/rndc/terceros/actualizar', { clave: CLAVE_RNDC, tipoId: c.tipoId, numId: c.numId });
      assert.equal(r0.status, 200, JSON.stringify(r0.body));
      const t0 = await M.Tercero.findOne({ empresa: s.empresaA, _id: s.conductor }).lean();
      assert.equal(t0.licencia.numero, actual.NUMLICENCIACONDUCCION, 'la licencia del registro actual llega aunque el antiguo venga después');
      assert.equal(t0.licencia.categoria, actual.CODCATEGORIALICENCIACONDUCCION);
      assert.ok(t0.licencia.vence, 'con su vencimiento');
      assert.notEqual(t0.celular, '0', 'el «0» no es un celular');
      assert.notEqual(t0.telefono, '0', 'ni un teléfono');
      // Si el RNDC solo tiene el registro sin licencia, la que ya estaba en la plataforma se conserva
      sim.estado.maestros.delete(llave);
      assert.equal((await s.manif.post('/api/rndc/terceros/actualizar', { clave: CLAVE_RNDC, tipoId: c.tipoId, numId: c.numId })).status, 200);
      const t1 = await M.Tercero.findOne({ empresa: s.empresaA, _id: s.conductor }).lean();
      assert.equal(t1.licencia.numero, actual.NUMLICENCIACONDUCCION, 'un registro sin licencia no borra la guardada');
      assert.ok(t1.licencia.vence);
    } finally {
      sim.estado.maestros.delete(llaveVieja); sim.estado.maestros.set(llave, actual);
      await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: { celular: celAntes || '', telefono: c.telefono || '' } });
    }
  }
  // Otro registro con la misma cédula (histórico del RNDC con otro nombre) en la sede que trae el RNDC:
  // traer al conductor no choca con el índice único (antes: E11000 al verificar) ni le cambia el nombre al otro
  await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: { 'sede.codigo': 'Z9' } });
  // Directo en la base: hoy la plataforma no deja crear dos personas con un documento, pero hay datos de antes
  const { insertedId: otro } = await M.Tercero.collection.insertOne({ empresa: c.empresa, tipoId: c.tipoId, numId: c.numId, nombres: 'OTRO', apellido1: 'NOMBRE', sede: { codigo: c.sede?.codigo ?? '', nombre: '' }, roles: ['titular'] });
  try {
    const conOtro = await s.manif.post('/api/rndc/terceros/actualizar', { clave: CLAVE_RNDC, tipoId: c.tipoId, numId: c.numId });
    assert.equal(conOtro.status, 200, JSON.stringify(conOtro.body));
    assert.equal((await M.Tercero.findOne({ empresa: s.empresaA, _id: otro }).lean()).nombres, 'OTRO');
    assert.notEqual((await M.Tercero.findOne({ empresa: s.empresaA, _id: s.conductor }).lean()).nombres, 'OTRO');
  } finally { await M.Tercero.collection.deleteOne({ _id: otro }); }
  await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: { 'sede.codigo': c.sede?.codigo ?? '' } });

  // Masivo solo de los sin confirmar
  await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: { 'rndc.mensaje': 'Importado de la plantilla' } });
  const ini = await s.manif.post('/api/rndc/terceros/actualizacion', { clave: CLAVE_RNDC, modo: 'todos', solo: 'pendientes' });
  assert.equal(ini.status, 202, JSON.stringify(ini.body));
  assert.equal(ini.body.clave, undefined, 'la contraseña no se devuelve');
  assert.equal(ini.body.placas, undefined, 'no expone la lista completa');
  const fin = await esperar(['terminado', 'detenido', 'error']);
  assert.equal(fin.estado, 'terminado', fin.mensaje);
  assert.ok(fin.lotes[0].resultados.some(r => r.ref.includes(c.numId) && ['actualizado', 'sin_cambios'].includes(r.estado)), JSON.stringify(fin.lotes[0].resultados));
  assert.doesNotMatch((await M.Tercero.findOne({ empresa: s.empresaA, _id: s.conductor }).lean()).rndc.mensaje, /^Importado/);
  // El de vehículos es un proceso aparte
  assert.notEqual((await s.manif.get('/api/rndc/vehiculos/actualizacion')).body.proceso?.tipo, 'terceros');
  // Se deja el conductor como estaba para las pruebas siguientes
  const { _id, empresa, createdAt, updatedAt, __v, ...original } = c;
  await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: original });
});

test('Vehículos y terceros: verificar antes de crear (base local, RNDC o nuevo)', async () => {
  // Ya existe en la empresa: no se duplica
  const local = await s.manif.post('/api/rndc/verificar/vehiculo', { placa: 'abc-123' });
  assert.equal(local.body.origen, 'local');
  assert.equal(local.body.registro._id, s.vehiculo);
  // Sin contraseña no se consulta el RNDC
  assert.deepEqual((await s.manif.post('/api/rndc/verificar/vehiculo', { placa: 'NUE321' })).body, { origen: 'nuevo', consultado: false });
  // Consulta al RNDC: no lo tiene → nuevo con el mensaje real
  const nuevo = await s.manif.post('/api/rndc/verificar/vehiculo', { placa: 'NUE321', clave: CLAVE_RNDC });
  assert.equal(nuevo.body.origen, 'nuevo');
  assert.equal(nuevo.body.consultado, true);
  assert.ok(nuevo.body.mensaje);
  // Un conductor registrado en el RNDC desde otra plataforma (aquí se envía y se borra de la empresa)
  const prop = await s.manif.post('/api/maestros/terceros', { tipoId: 'C', numId: '1098765432', nombres: 'Ana', apellido1: 'Rosero', celular: '3005556666',
    direccion: 'Carrera 5 # 10-20', codMunicipio: '52001000', roles: ['conductor'], licencia: { categoria: 'C3', numero: '1098765432', vence: '2031-05-01' } });
  assert.equal(prop.status, 201, JSON.stringify(prop.body));
  const env = await s.manif.post(`/api/rndc/terceros/${prop.body._id}/enviar`, { clave: CLAVE_RNDC });
  assert.equal(env.body.ok, true, JSON.stringify(env.body));
  // Si existe en el RNDC pero no en la empresa, se crea con esos datos y queda sincronizado
  await M.Tercero.deleteOne({ empresa: s.empresaA, _id: prop.body._id });
  const rndc = await s.manif.post('/api/rndc/verificar/tercero', { tipoId: 'C', numId: '1098765432', clave: CLAVE_RNDC, roles: ['conductor'] });
  assert.equal(rndc.body.origen, 'rndc', JSON.stringify(rndc.body));
  assert.equal(rndc.body.registro.nombres, 'Ana');
  assert.equal(rndc.body.registro.licencia.numero, '1098765432');
  assert.equal(rndc.body.registro.rndc.estado, 'enviado');
  assert.deepEqual(rndc.body.faltantes, []);
  // Los faltantes se informan con su etiqueta
  const f = await s.manif.get(`/api/rndc/faltantes/vehiculo/${s.vehiculo}`);
  assert.equal(f.status, 200);
  assert.ok(f.body.faltantes.every(x => x.etiqueta && x.variable));
  // El reportero no verifica (no edita maestros)
  assert.equal((await s.reportero.post('/api/rndc/verificar/vehiculo', { placa: 'NUE321' })).status, 403);
});

test('Plantillas de WhatsApp: crear, predeterminar, vista previa y eliminar', async () => {
  const base = (await s.reportero.get('/api/viajes/plantillas-whatsapp')).body;
  assert.equal(base.plantillas[0]._id, 'base');
  assert.ok(base.marcadores.viaje.placa);
  const p = await s.reportero.post('/api/viajes/plantillas-whatsapp', { nombre: 'Corta', encabezado: '{cliente} {fecha}', linea: '{placa} · {conductor} · {flete}',
    separador: 'linea', pie: 'Total {total_flete}', predeterminada: true });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const rep = (await s.reportero.get('/api/viajes/reporte-whatsapp?fecha=2026-11-02&incluirReportados=1')).body;
  assert.equal(rep.plantilla, p.body._id);
  assert.match(rep.mensajes[0].texto, /^Distribuidora Sur 02\/11\/2026\n\nABC123 · Pedro Pérez Gómez · \$ 1\.400\.000\n\nTotal \$ 1\.400\.000\n$/);
  const prev = await s.reportero.post('/api/viajes/reporte-whatsapp/vista-previa', { fecha: '2026-11-02', plantilla: { linea: 'Placa {placa}' } });
  assert.match(prev.body.mensajes[0].texto, /Placa ABC123/);
  assert.equal((await s.adminB.put(`/api/viajes/plantillas-whatsapp/${p.body._id}`, { nombre: 'X', linea: 'x' })).status, 404, 'otra empresa no la ve');
  assert.equal((await s.reportero.del(`/api/viajes/plantillas-whatsapp/${p.body._id}`)).status, 200);
  assert.equal((await s.reportero.get('/api/viajes/reporte-whatsapp?fecha=2026-11-02&incluirReportados=1')).body.plantilla, 'base');
});

test('Nuevo en el RNDC: próxima sede de una empresa y vista previa sin enviar', async () => {
  const nit = '9007770001';
  assert.equal((await s.adminA.get(`/api/maestros/terceros/sedes?numId=${nit}`)).body.siguiente, '1');
  for (const c of ['1', '3']) assert.equal((await s.adminA.post('/api/maestros/terceros', { tipoId: 'N', numId: nit, nombres: 'Sedes SAS', sede: { codigo: c, nombre: `S${c}` }, direccion: 'CALLE 1', codMunicipio: '52001000', roles: ['destinatario'] })).status, 201);
  // Sin dirección ni municipio no se crea; el vehículo nuevo solo exige el peso vacío
  assert.equal((await s.adminA.post('/api/maestros/terceros', { tipoId: 'C', numId: '70808080', roles: ['conductor'] })).status, 400);
  assert.equal((await s.adminA.post('/api/maestros/terceros', { tipoId: 'C', numId: '70808080', direccion: 'CALLE 2', codMunicipio: '52001000', roles: ['conductor'] })).status, 201);
  assert.equal((await s.adminA.post('/api/maestros/vehiculos', { placa: 'QWE852' })).status, 400);
  assert.equal((await s.adminA.post('/api/maestros/vehiculos', { placa: 'QWE852', pesoVacio: 4800 })).status, 201);
  const r = (await s.adminA.get(`/api/maestros/terceros/sedes?numId=${nit}`)).body;
  assert.equal(r.sedes.length, 2); assert.equal(r.siguiente, '4');
  const v = await s.adminA.post('/api/maestros/terceros/vista-rndc', { tipoId: 'N', numId: nit, nombres: 'Sedes SAS', sede: { codigo: '4', nombre: 'NUEVA' }, roles: ['destinatario'] });
  assert.equal(v.status, 200);
  assert.ok(v.body.variables.some(([n, x]) => n === 'CODSEDETERCERO' && x === '4'));
  assert.equal((await s.adminA.get(`/api/maestros/terceros/sedes?numId=${nit}`)).body.sedes.length, 2, 'la vista previa no guarda');
});

test('Conductores: búsqueda por varias palabras y placa asociada', async () => {
  const r = (await s.reportero.get('/api/maestros/terceros?rol=conductor&conPlacas=1&q=pedro%20gomez')).body;
  const pedro = r.find(t => String(t._id) === String(s.conductor));
  assert.ok(pedro, JSON.stringify(r.map(t => t.nombres)));
  assert.ok(pedro.placas.includes('ABC123'), JSON.stringify(pedro.placas));
  // Sin texto: primero los que manejaron más recientemente, con su placa
  const recientes = (await s.reportero.get('/api/maestros/terceros?rol=conductor&conPlacas=1')).body;
  assert.equal(String(recientes[0]._id), String(s.conductor));
  assert.equal((await s.reportero.get('/api/maestros/terceros?rol=conductor&conPlacas=1&q=pedro%20zzz')).body.length, 0);
});

test('WhatsApp: el mensaje lleva solo los viajes seleccionados', async () => {
  const a = await s.reportero.post('/api/viajes', { fecha: '2026-11-09', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const b = await s.reportero.post('/api/viajes', { fecha: '2026-11-09', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'XYZ987', conductor: s.conductor });
  const url = '/api/viajes/reporte-whatsapp?fecha=2026-11-09&seleccion=1';
  const nada = (await s.reportero.get(`${url}&viajes=`)).body;
  assert.equal(nada.viajes.length, 2, 'lista los viajes para elegir');
  assert.equal(nada.mensajes.length, 0, 'sin selección no se arma ningún mensaje');
  const uno = (await s.reportero.get(`${url}&viajes=${b.body._id}`)).body;
  assert.equal(uno.mensajes.length, 1);
  assert.deepEqual(uno.mensajes[0].viajes.map(String), [String(b.body._id)]);
  assert.match(uno.mensajes[0].texto, /XYZ987/);
  assert.doesNotMatch(uno.mensajes[0].texto, /ABC123/);
  for (const x of [a, b]) await s.manif.del(`/api/viajes/${x.body._id}`);
});

test('Remesa: destinatario en la sede del municipio de destino y bloqueo de origen = destino', async () => {
  // Tarifa sin destinatario y viaje sin destinatario
  const t2 = await s.adminA.post('/api/maestros/tarifas', { cliente: s.cliente, destino: 'Ipiales', codMunicipio: '52356000', tarifaCliente: 900000, fleteConductor: 700000 });
  assert.equal(t2.status, 201, JSON.stringify(t2.body));
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-04', cliente: s.cliente, tarifaRef: t2.body._id, destino: 'Ipiales', placa: 'ABC123', conductor: s.conductor });
  // Sin sede del cliente en Ipiales: sería el mismo remitente y sede → se bloquea antes de enviar
  const p1 = (await s.manif.get(`/api/rndc/viajes/${v.body._id}/vista-previa`)).body;
  assert.ok(p1.remesa.problemas.some(x => x.includes('REM019')), JSON.stringify(p1.remesa.problemas));
  const antes = (await s.adminA.get('/api/rndc/config')).body.consecutivoRemesa;
  assert.equal((await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC })).status, 422);
  assert.equal((await s.adminA.get('/api/rndc/config')).body.consecutivoRemesa, antes, 'el rechazo por datos no consume consecutivo');
  // Con la sede del cliente registrada en Ipiales se usa sola
  await s.manif.post('/api/maestros/terceros', { tipoId: 'N', numId: '8001234567', nombres: 'Distribuidora Sur', sede: { codigo: '6', nombre: 'IPIALES' },
    direccion: 'Ipiales', codMunicipio: '52356000', celular: '3000000000', roles: ['destinatario'] });
  const p2 = (await s.manif.get(`/api/rndc/viajes/${v.body._id}/vista-previa`)).body;
  assert.deepEqual([p2.destinatario.numId, p2.destinatario.sede, p2.destinatario.origen], ['8001234567', '6', 'municipio']);
  assert.ok(!p2.remesa.problemas.some(x => x.includes('REM019')));
  await s.manif.del(`/api/viajes/${v.body._id}`);
});

test('MAN354: sede «EL PLATEADO» guardada en Argelia → se sugiere el centro poblado y el destino se puede fijar', async () => {
  await s.manif.post('/api/maestros/terceros', { tipoId: 'N', numId: '8001234567', nombres: 'Distribuidora Sur', sede: { codigo: '34', nombre: 'EL PLATEADO' },
    direccion: 'Calle principal', codMunicipio: '19050000', celular: '3000000001', roles: ['destinatario'] });
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-05', cliente: s.cliente, destino: 'Argelia', codDestino: '19050000', placa: 'ABC123', conductor: s.conductor, flete: 900000 });
  const p1 = (await s.manif.get(`/api/rndc/viajes/${v.body._id}/vista-previa`)).body;
  assert.deepEqual([p1.destinatario.sede, p1.destinatario.origen], ['34', 'municipio']);
  assert.match(p1.destinoManifiesto, /^19050000/);
  assert.equal(p1.destinoSugerido?.codigo, '19050006', JSON.stringify(p1.destinoSugerido));
  const p2 = (await s.manif.put(`/api/rndc/viajes/${v.body._id}/datos`, { codDestinoManifiesto: '19050006' })).body;
  assert.match(p2.destinoManifiesto, /^19050006 · EL PLATEADO \(ARGELIA\)/);
  assert.equal(p2.destinoSugerido, null);
  const vars = Object.fromEntries(p2.manifiesto.variables);
  assert.equal(vars.CODMUNICIPIODESTINOMANIFIESTO, '19050006');
  await s.manif.del(`/api/viajes/${v.body._id}`);
});

test('Revisión de datos: sedes en centros poblados, licencias y SOAT, con corrección en lote', async () => {
  const r1 = await s.manif.get('/api/maestros/revision');
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const sede = r1.body.items.find(x => x.categoria === 'sede' && x.referencia.includes('EL PLATEADO'));
  assert.ok(sede, JSON.stringify(r1.body.items.map(x => x.referencia)));
  assert.equal(sede.sugerencia.codigo, '19050006');
  assert.ok(r1.body.items.every(x => x.problema && x.referencia));
  assert.equal((await s.reportero.post('/api/maestros/revision/sedes', { cambios: [{ id: sede.id, codMunicipio: '19050006' }] })).status, 403);
  const ok = await s.manif.post('/api/maestros/revision/sedes', { cambios: [{ id: sede.id, codMunicipio: '19050006' }, { id: sede.id, codMunicipio: '99999999' }] });
  assert.deepEqual(ok.body, { corregidas: 1 });
  const r2 = (await s.manif.get('/api/maestros/revision')).body;
  assert.ok(!r2.items.some(x => x.categoria === 'sede' && String(x.id) === String(sede.id)), 'ya corregida');
});

test('Correo: cuenta SMTP cifrada, envío por cliente al aceptar el RNDC, trazabilidad y reintento', async () => {
  process.env.CORREO_TRANSPORTE = 'memoria';
  const { buzonPruebas } = await import('../src/services/correo.js');
  const { descifrar } = await import('../src/utils/cifrado.js');
  buzonPruebas.length = 0;
  const smtp = { activo: true, host: 'smtp.prueba.local', puerto: 587, seguridad: 'starttls', usuario: 'envios@transportesa.test',
    clave: 'Secreto-SMTP-1', remitenteNombre: 'Transportes A', remitenteCorreo: 'envios@transportesa.test' };
  assert.equal((await s.manif.put('/api/correo/config', smtp)).status, 403, 'solo el administrador configura el correo');
  assert.equal((await s.adminA.put('/api/correo/config', smtp)).status, 200);
  const cfg = (await s.adminA.get('/api/correo/config')).body;
  assert.equal(cfg.tieneClave, true);
  assert.equal(cfg.claveCifrada, undefined, 'la contraseña no se devuelve');
  const guardada = (await M.Empresa.findById(s.empresaA).select('+smtp.claveCifrada').lean()).smtp.claveCifrada;
  assert.notEqual(guardada, 'Secreto-SMTP-1');
  assert.equal(descifrar(guardada), 'Secreto-SMTP-1', 'cifrada y recuperable solo por el servidor');
  // Destinatarios y documentos del cliente
  const cfgCli = await s.adminA.put(`/api/correo/clientes/${s.cliente}`, { activo: true, destinatarios: ['logistica@cliente.test'], cc: ['copia@cliente.test'],
    documentos: { manifiesto: true, salida: true }, salida: {} });
  assert.equal(cfgCli.status, 200, JSON.stringify(cfgCli.body));
  // Sin aceptación del RNDC no se envía nada
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-05', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  assert.equal((await s.manif.post(`/api/correo/viajes/${v.body._id}/enviar`, {})).status, 409);
  await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: 'clave-incorrecta' });
  await new Promise(r => setTimeout(r, 300));
  assert.equal(buzonPruebas.length, 0, 'un rechazo del RNDC no envía correos');
  // Aceptados dos viajes del mismo cliente: la carta de salida sale por vehículo y los manifiestos quedan pendientes
  const ok = await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(ok.body.manifiesto.estado, 'aceptado', JSON.stringify(ok.body));
  const v2 = await s.reportero.post('/api/viajes', { fecha: '2026-11-05', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const ok2 = await s.manif.post(`/api/rndc/viajes/${v2.body._id}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(ok2.body.manifiesto.estado, 'aceptado', JSON.stringify(ok2.body));
  // Nada sale sin aprobación: quedan «por aprobar» (2 manifiestos y 2 cartas de salida)
  await new Promise(r => setTimeout(r, 300));
  assert.equal(buzonPruebas.length, 0, 'sin aprobación no se envía ningún correo');
  assert.equal((await s.manif.get('/api/correo/envios?estado=por_aprobar')).body.length, 4);
  assert.equal((await s.manif.post('/api/correo/pendientes/enviar', {})).body.length, 0, 'el envío de pendientes no toma lo que falta aprobar');
  assert.equal((await s.reportero.post('/api/correo/aprobar', { viajes: [v.body._id] })).status, 403);
  // Al aprobar: un solo correo con los dos manifiestos del cliente y una carta de salida por vehículo
  const ap = (await s.manif.post('/api/correo/aprobar', { viajes: [v.body._id, v2.body._id] })).body;
  assert.equal(ap.aprobados, 4, JSON.stringify(ap));
  const grupo = ap.resultados.filter(x => x.tipo === 'manifiesto');
  assert.equal(grupo.length, 1);
  assert.equal(grupo[0].cantidad, 2);
  assert.equal(buzonPruebas.length, 3);
  const man = buzonPruebas.find(m => m.attachments?.length);
  assert.deepEqual(man.to, ['logistica@cliente.test']);
  assert.deepEqual(man.cc, ['copia@cliente.test']);
  assert.equal(man.attachments.length, 2);
  assert.match(man.subject, /^MANIFIESTOS DISTRIBUIDORA SUR - .+ \(2\)$/);
  // Solo el número del manifiesto y el agradecimiento: sin remesa, placa, conductor, destino ni fecha
  assert.match(man.text, / {2}- Manifiesto M\d+\n/);
  assert.doesNotMatch(man.text, /Remesa/);
  assert.match(man.text, /Muchas gracias\./);
  assert.doesNotMatch(man.text, /Placa|Conductor|Destino|C\.C\./);
  assert.equal(man.attachments[0].contentType, 'application/pdf');
  assert.equal(man.attachments[0].content.subarray(0, 4).toString(), '%PDF');
  // Lo ya enviado no se repite
  assert.equal((await s.manif.post('/api/correo/pendientes/enviar', {})).body.length, 0);
  const sal = buzonPruebas.find(m => !m.attachments);
  assert.match(sal.subject, /^Autorización de salida ABC123 - Distribuidora Sur$/);
  assert.match(sal.text, /Señores:\nDISTRIBUIDORA SUR\n/);
  assert.match(sal.text, /  - Placa:      ABC123\n  - Conductor:  Pedro Pérez\n  - Destino:    Tumaco/);
  const envios = (await s.manif.get(`/api/correo/envios?viaje=${v.body._id}`)).body;
  assert.deepEqual(envios.map(x => x.estado).sort(), ['enviado', 'enviado']);
  const [m1, m2] = await Promise.all([v, v2].map(async x => (await s.manif.get(`/api/correo/envios?viaje=${x.body._id}`)).body.find(e => e.tipo === 'manifiesto')));
  assert.equal(String(m1.grupo), String(m2.grupo), 'salieron en el mismo correo');
  // Falla (cuenta desactivada): queda el error y se puede reintentar
  await s.adminA.put('/api/correo/config', { ...smtp, activo: false, clave: undefined });
  const manual = (await s.manif.post(`/api/correo/viajes/${v.body._id}/enviar`, { tipos: ['manifiesto'] })).body;
  assert.equal(manual[0].estado, 'error');
  assert.match(manual[0].error, /no está configurada/);
  await s.adminA.put('/api/correo/config', { ...smtp, clave: undefined });
  const re = await s.manif.post(`/api/correo/envios/${manual[0]._id}/reintentar`, {});
  assert.equal(re.body.estado, 'enviado', JSON.stringify(re.body));
  assert.equal(re.body.intentos, 2);
  // Reenvío individual: solo la carta de salida, al instante
  const antes = buzonPruebas.length;
  const soloSalida = (await s.manif.post(`/api/correo/viajes/${v.body._id}/enviar`, { tipos: ['salida'] })).body;
  assert.deepEqual(soloSalida.map(x => [x.tipo, x.estado]), [['salida', 'enviado']]);
  assert.equal(buzonPruebas.length, antes + 1);
  assert.ok(!buzonPruebas.at(-1).attachments, 'la carta de salida va sin el PDF del manifiesto');
  assert.equal((await s.reportero.get(`/api/correo/envios?viaje=${v.body._id}`)).status, 403);

  // Gmail ocupado (421, caso real): queda pendiente con la hora del reintento y un mensaje claro; no se marca error
  const { fallasPruebas, reintentarVencidos } = await import('../src/services/correo.js');
  const ocupado = { message: 'Invalid greeting. response=421 4.4.5 Server busy, try again later.', code: 'EPROTOCOL', responseCode: 421 };
  fallasPruebas.push(ocupado);
  const [temporal] = (await s.manif.post(`/api/correo/viajes/${v.body._id}/enviar`, { tipos: ['salida'] })).body;
  assert.equal(temporal.estado, 'pendiente', JSON.stringify(temporal));
  assert.ok(temporal.reintentarEn, 'queda la hora del reintento');
  assert.match(temporal.error, /Gmail\) estaba ocupado.*Se reintenta a las/);
  const enLista = (await s.manif.get(`/api/correo/envios?viaje=${v.body._id}`)).body.find(x => x._id === temporal._id);
  assert.equal(enLista.estado, 'pendiente');
  // Antes de su hora no se reintenta; al llegar la hora el agrupador lo envía solo
  assert.equal(await reintentarVencidos(s.empresaA), 0);
  await M.EnvioCorreo.updateOne({ empresa: s.empresaA, _id: temporal._id }, { $set: { reintentarEn: new Date(Date.now() - 1000) } });
  assert.equal(await reintentarVencidos(s.empresaA), 1);
  assert.equal((await M.EnvioCorreo.findOne({ empresa: s.empresaA, _id: temporal._id }).lean()).estado, 'enviado');
  // Después de 3 intentos fallidos ya no se reintenta solo: queda como error para revisarlo
  fallasPruebas.push(ocupado, ocupado, ocupado, ocupado);
  const [t2] = (await s.manif.post(`/api/correo/viajes/${v.body._id}/enviar`, { tipos: ['salida'] })).body;
  for (let i = 0; i < 3; i++) {
    await M.EnvioCorreo.updateOne({ empresa: s.empresaA, _id: t2._id }, { $set: { reintentarEn: new Date(Date.now() - 1000) } });
    await reintentarVencidos(s.empresaA);
  }
  const agotado = await M.EnvioCorreo.findOne({ empresa: s.empresaA, _id: t2._id }).lean();
  assert.deepEqual([agotado.estado, agotado.intentos, agotado.reintentarEn], ['error', 4, null]);
  assert.match(agotado.error, /estaba ocupado/);
  fallasPruebas.length = 0;
  // Error permanente (contraseña): queda como error de una vez, sin reintento
  fallasPruebas.push({ message: 'Invalid login: 535-5.7.8 Username and Password not accepted', code: 'EAUTH', responseCode: 535 });
  const [perm] = (await s.manif.post(`/api/correo/viajes/${v.body._id}/enviar`, { tipos: ['salida'] })).body;
  assert.equal(perm.estado, 'error');
  assert.match(perm.error, /contraseña de la cuenta de correo/);
  assert.equal((await s.manif.post(`/api/correo/envios/${perm._id}/reintentar`, {})).body.estado, 'enviado');
  // Viaje sin RNDC: el soporte interno y su carta de salida quedan por aprobar y salen igual que los del manifiesto
  const vSop = await s.manif.post('/api/viajes', { fecha: '2026-11-05', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Pasto urbano', placa: 'ABC123', conductor: s.conductor, requiereManifiesto: false });
  assert.equal(vSop.status, 201, JSON.stringify(vSop.body));
  const mc = (await M.Viaje.findOne({ empresa: s.empresaA, _id: vSop.body._id }).lean()).soporteInterno.mc;
  const correosSop = () => M.EnvioCorreo.find({ empresa: s.empresaA, viaje: vSop.body._id }).lean();
  assert.deepEqual((await correosSop()).map(x => [x.tipo, x.estado]).sort(), [['manifiesto', 'por_aprobar'], ['salida', 'por_aprobar']]);
  buzonPruebas.length = 0;
  assert.equal((await s.manif.post('/api/correo/aprobar', { viajes: [vSop.body._id] })).body.aprobados, 2);
  assert.ok((await correosSop()).every(x => x.estado === 'enviado'));
  assert.equal(buzonPruebas.length, 2, 'el soporte y la carta de salida');
  const conPdf = buzonPruebas.find(m => m.attachments?.length);
  assert.match(conPdf.subject, /soporte/i);
  assert.match(conPdf.attachments[0].filename, new RegExp(`^Soporte.*${mc}`));
  delete process.env.CORREO_TRANSPORTE;
});

test('WhatsApp Business: manifiesto al conductor con aprobación, firma de Meta y estados', async () => {
  const llamadas = [];
  let soporteAprobada = false;   // ¿Meta ya aprobó la plantilla «soporte_cliente»?
  const meta = http.createServer((req, res) => {
    const partes = [];
    req.on('data', c => partes.push(c));
    req.on('end', () => {
      const cuerpo = Buffer.concat(partes);
      llamadas.push({ metodo: req.method, ruta: req.url, auth: req.headers.authorization, cuerpo });
      res.setHeader('Content-Type', 'application/json');
      if (req.url.endsWith('/media')) return res.end(JSON.stringify({ id: 'media-1' }));
      if (req.url.endsWith('/messages') && !soporteAprobada && cuerpo.includes('"soporte_cliente"')) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ error: { code: 132001, message: 'Template name does not exist in the translation' } }));
      }
      if (req.url.endsWith('/messages')) return res.end(JSON.stringify({ messages: [{ id: `wamid.prueba${llamadas.filter(x => x.ruta.endsWith('/messages')).length}` }] }));
      res.end(JSON.stringify({ display_phone_number: '57 300 000 0000', verified_name: 'Transportes Prueba', quality_rating: 'GREEN' }));
    });
  });
  await new Promise(r => meta.listen(0, '127.0.0.1', r));
  process.env.WHATSAPP_GRAPH_URL = `http://127.0.0.1:${meta.address().port}/v23.0`;
  try {
    const base = { activo: true, modo: 'propia', phoneNumberId: '1234567890', wabaId: '99', plantilla: 'manifiesto_conductor', idioma: 'es' };
    assert.equal((await s.manif.put('/api/whatsapp/config', base)).status, 403, 'solo el administrador configura WhatsApp');
    assert.equal((await s.adminA.put('/api/whatsapp/config', base)).status, 400, 'no se activa sin token ni secreto');
    assert.equal((await s.adminA.put('/api/whatsapp/config', { ...base, token: 'token-secreto', appSecret: 'secreto-app' })).status, 200);
    const cfg = (await s.adminA.get('/api/whatsapp/config')).body;
    assert.ok(cfg.tieneToken && cfg.tieneSecreto && cfg.webhookToken);
    assert.ok(!JSON.stringify(cfg).includes('token-secreto'), 'el token nunca vuelve al navegador');
    const prueba = (await s.adminA.post('/api/whatsapp/config/probar', {})).body;
    assert.equal(prueba.nombre, 'Transportes Prueba');
    assert.ok(llamadas.some(x => x.metodo === 'POST' && x.ruta.endsWith('/99/subscribed_apps')), 'al probar suscribe la cuenta a los avisos de entrega');

    // Al aceptarse el manifiesto queda por aprobar y no sale nada
    const antes = llamadas.length;
    const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-05', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
    const ok = await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC });
    assert.equal(ok.body.manifiesto.estado, 'aceptado', JSON.stringify(ok.body));
    await new Promise(r => setTimeout(r, 300));
    const lista = async () => (await s.manif.get(`/api/whatsapp/envios?viajes=${v.body._id}`)).body;
    assert.equal((await lista())[0].estado, 'por_aprobar');
    assert.equal(llamadas.length, antes, 'sin aprobación no se envía');
    assert.equal((await s.reportero.post('/api/whatsapp/aprobar', { viajes: [v.body._id] })).status, 403);
    assert.equal((await s.adminB.get('/api/whatsapp/envios')).body.length, 0, 'otra empresa no ve estos envíos');

    // Sin autorización del conductor no sale, y queda el motivo
    await s.adminA.put(`/api/maestros/terceros/${s.conductor}`, { celular: '3001234567', whatsappAutorizado: false });
    // Al aprobar, un viaje con el conductor incompleto se salta: no se envía, no queda error y sigue por aprobar
    const ap = (await s.manif.post('/api/whatsapp/aprobar', { viajes: [v.body._id] })).body;
    assert.deepEqual([ap.aprobados, ap.omitidos.length], [0, 1], JSON.stringify(ap));
    assert.equal((await lista())[0].estado, 'por_aprobar');
    // Un envío manual sí se intenta y deja el motivo para la ventana de errores
    const manualSinAut = (await s.manif.post(`/api/whatsapp/viajes/${v.body._id}/enviar`, {})).body;
    assert.equal(manualSinAut.estado, 'error');
    assert.match(manualSinAut.error, /no ha autorizado/);
    assert.equal(llamadas.length, antes);

    // Ventana de errores: explica solo la causa que corresponde, corrige desde ahí y reenvía
    const envio = (await lista())[0];
    assert.equal(envio.causa, 'sin_autorizacion');
    const dg = (await s.manif.get(`/api/whatsapp/envios/${envio._id}/diagnostico`)).body;
    assert.equal(dg.explicacion.id, 'sin_autorizacion');
    assert.ok(dg.explicacion.acciones.includes('autorizar'));
    assert.ok(!dg.explicacion.acciones.includes('config'), 'no propone soluciones que no corresponden');
    assert.deepEqual([dg.conductor.whatsappAutorizado, dg.conductor.celularValido], [false, true]);
    assert.equal((await s.reportero.get(`/api/whatsapp/envios/${envio._id}/diagnostico`)).status, 403);
    assert.equal((await s.manif.post(`/api/whatsapp/envios/${envio._id}/corregir`, { celular: '12345' })).status, 400, 'celular inválido');
    assert.equal(llamadas.length, antes);
    // Autorizado desde la ventana: sube el PDF y envía la plantilla con los datos del viaje
    const cr = (await s.manif.post(`/api/whatsapp/envios/${envio._id}/corregir`, { autorizado: true })).body;
    assert.equal(cr.envio.estado, 'enviado', JSON.stringify(cr));
    assert.equal(cr.envio.telefono, '573001234567');
    assert.equal(cr.envio.solucion.accion, 'autorizar', 'queda guardada la solución');
    assert.equal(cr.conductor.whatsappAutorizado, true);
    // Completar datos del conductor desde Manifiestos (antes de enviar): celular válido y autorización
    assert.equal((await s.reportero.post(`/api/whatsapp/viajes/${v.body._id}/conductor`, { celular: '3001234567' })).status, 403);
    assert.equal((await s.manif.post(`/api/whatsapp/viajes/${v.body._id}/conductor`, { celular: '12345' })).status, 400, 'celular inválido');
    const dc = (await s.manif.post(`/api/whatsapp/viajes/${v.body._id}/conductor`, { celular: '300 123 4567', autorizado: true })).body;
    assert.deepEqual([dc.conductor.celular, dc.conductor.whatsappAutorizado, dc.conductor.listo], ['3001234567', true, true]);
    const conDatos = (await s.manif.get(`/api/viajes/${v.body._id}`)).body;
    assert.equal(conDatos.conductor.whatsappAutorizado, true, 'la lista de viajes trae la autorización para habilitar el botón');
    const media = llamadas.find(x => x.ruta.endsWith('/media'));
    assert.equal(media.auth, 'Bearer token-secreto');
    assert.ok(media.cuerpo.includes('%PDF'), 'adjunta el PDF real del manifiesto');
    const m = JSON.parse(llamadas.find(x => x.ruta.endsWith('/messages')).cuerpo.toString());
    assert.equal(m.to, '573001234567');
    assert.equal(m.template.name, 'manifiesto_conductor');
    assert.equal(m.template.components[0].parameters[0].document.id, 'media-1');
    const textos = m.template.components[1].parameters.map(x => x.text);
    assert.equal(textos.length, 8);
    assert.equal(textos[1], textos[7], 'el nombre de la empresa va en el mensaje');
    assert.ok(textos[1].length > 2);
    assert.equal(textos[2], ok.body.manifiesto.numero);
    assert.equal(textos[3], 'ABC123');
    assert.ok(textos.every(t => t && !/\n/.test(t)));

    // Avisos de Meta: verificación, firma obligatoria y el estado no retrocede
    const hook = `/api/whatsapp/webhook/${s.empresaA}`;
    assert.equal((await api().get(`${hook}?hub.mode=subscribe&hub.verify_token=malo&hub.challenge=7`)).status, 403);
    assert.equal((await api().get(`${hook}?hub.mode=subscribe&hub.verify_token=${cfg.webhookToken}&hub.challenge=7`)).text, '7');
    const aviso = (estado) => JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.prueba1', status: estado, timestamp: '1793900000' }] } }] }] });
    const firmar = (t) => `sha256=${crypto.createHmac('sha256', 'secreto-app').update(t).digest('hex')}`;
    const avisar = (t, firma) => api().post(hook).set('Content-Type', 'application/json').set('X-Hub-Signature-256', firma).send(t);
    assert.equal((await avisar(aviso('read'), 'sha256=falsa')).status, 403);
    assert.equal((await lista())[0].estado, 'enviado', 'un aviso sin firma no cambia nada');
    assert.equal((await avisar(aviso('read'), firmar(aviso('read')))).status, 200);
    assert.equal((await lista())[0].estado, 'leido');
    await avisar(aviso('delivered'), firmar(aviso('delivered')));
    assert.equal((await lista())[0].estado, 'leido', 'el estado no retrocede');

    // Meta no pudo entregar (131026): queda la causa, se recuerda el celular y no se le insiste solo
    const fallo = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.prueba1', status: 'failed', timestamp: '1793900050',
      errors: [{ code: 131026, title: 'Message undeliverable' }] }] } }] }] });
    assert.equal((await avisar(fallo, firmar(fallo))).status, 200);
    const fl = (await lista())[0];
    assert.deepEqual([fl.estado, fl.causa], ['error', 'no_entregado']);
    const dgf = (await s.manif.get(`/api/whatsapp/envios/${fl._id}/diagnostico`)).body;
    assert.equal(dgf.conductor.whatsappFallo.telefono, '573001234567');
    const llamadasAntes = llamadas.length;
    const sinInsistir = (await s.manif.post(`/api/whatsapp/envios/${fl._id}/reintentar`, {})).body;
    assert.deepEqual([sinInsistir.estado, sinInsistir.causa], ['error', 'no_entregado']);
    assert.match(sinInsistir.error, /ya no pudo entregar/);
    assert.equal(llamadas.length, llamadasAntes, 'no se vuelve a llamar a Meta por un celular que ya falló');
    // Reintentar a propósito desde la ventana sí envía; al entregarse se olvida el fallo
    const forzado = (await s.manif.post(`/api/whatsapp/envios/${fl._id}/corregir`, {})).body;
    assert.equal(forzado.envio.estado, 'enviado', JSON.stringify(forzado.envio));
    const idNuevo = `wamid.prueba${llamadas.filter(x => x.ruta.endsWith('/messages')).length}`;
    const entregado = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: idNuevo, status: 'delivered', timestamp: '1793900060' }] } }] }] });
    await avisar(entregado, firmar(entregado));
    assert.equal((await s.manif.get(`/api/whatsapp/envios/${fl._id}/diagnostico`)).body.conductor.whatsappFallo, null);

    // Alguien le escribe al número: se guarda para leerlo y no se le responde nada
    const recibido = (id, texto) => JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '99' },
      contacts: [{ wa_id: '573001112233', profile: { name: 'Pedro' } }], messages: [{ id, from: '573001112233', timestamp: '1793900100', type: 'text', text: { body: texto } }] } }] }] });
    const antesResp = llamadas.filter(x => x.ruta.endsWith('/messages')).length;
    assert.equal((await avisar(recibido('wamid.in1', 'Buenas, ya cargué'), firmar(recibido('wamid.in1', 'Buenas, ya cargué')))).status, 200);
    await avisar(recibido('wamid.in1', 'Buenas, ya cargué'), firmar(recibido('wamid.in1', 'Buenas, ya cargué')));   // Meta repite el aviso
    await avisar(recibido('wamid.in2', '¿Me oye?'), firmar(recibido('wamid.in2', '¿Me oye?')));
    const resp = llamadas.filter(x => x.ruta.endsWith('/messages')).slice(antesResp).map(x => JSON.parse(x.cuerpo.toString()));
    assert.equal(resp.length, 0, 'la plataforma no responde');
    const rec = (await s.manif.get('/api/whatsapp/recibidos?desde=2020-01-01&hasta=2099-12-31')).body;
    assert.equal(rec.total, 2, 'el aviso repetido no se guarda dos veces');
    assert.equal(rec.mensajes[0].nombre, 'Pedro');
    assert.equal((await s.adminB.get('/api/whatsapp/recibidos?desde=2020-01-01&hasta=2099-12-31')).body.total, 0);

    // Viaje sin RNDC: el soporte interno (MC/RC) también queda por aprobar y sale con la misma plantilla
    const vs = await s.manif.post('/api/viajes', { fecha: '2026-11-06', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Pasto urbano', placa: 'ABC123', conductor: s.conductor, requiereManifiesto: false });
    assert.equal(vs.status, 201, JSON.stringify(vs.body));
    const listaS = async () => (await s.manif.get(`/api/whatsapp/envios?viajes=${vs.body._id}`)).body;
    const porAprobarS = (await listaS())[0];
    assert.equal(porAprobarS.tipo, 'soporte');
    assert.equal(porAprobarS.estado, 'por_aprobar');
    assert.match(porAprobarS.documento, /^MC/);
    await s.manif.post(`/api/gestion/soportes/viajes/${vs.body._id}`, {});
    assert.equal((await listaS()).length, 1, 'abrir el soporte no crea otro envío');
    const apS = (await s.manif.post('/api/whatsapp/aprobar', { viajes: [vs.body._id] })).body;
    assert.equal(apS.resultados[0].estado, 'enviado', JSON.stringify(apS));
    const mS = JSON.parse(llamadas.filter(x => x.ruta.endsWith('/messages')).at(-1).cuerpo.toString());
    const textosS = mS.template.components[1].parameters.map(x => x.text);
    assert.equal(textosS[2], porAprobarS.documento, 'el MC va como número del documento');
    assert.match(textosS[6], /^RC/, 'el RC va como remesa');
    assert.match(mS.template.components[0].parameters[0].document.filename, /^Soporte_MC/);

    // ── Manifiestos al WhatsApp del cliente: agrupados como el correo (un mensaje por número con un PDF que los reúne) ──
    const clientesCfg = (await s.adminA.get('/api/correo/clientes')).body.clientes;
    const cfgCliente = clientesCfg.find(x => String(x._id) === String(s.cliente));
    const enviosCli = { activo: false, destinatarios: [], cc: [], documentos: { manifiesto: true, salida: false }, ...(cfgCliente.envios || {}) };
    const conNumeros = (numeros) => s.adminA.put(`/api/correo/clientes/${s.cliente}`, { ...enviosCli, whatsappManifiestos: numeros });
    assert.equal((await conNumeros([{ nombre: 'Malo', numero: '12345' }])).status, 400, 'número inválido');
    assert.equal((await conNumeros([{ nombre: 'A', numero: '3009998877' }, { nombre: 'B', numero: '573009998877' }])).status, 400, 'número repetido');
    const numeros = [{ nombre: 'Despachos', numero: '300 999 8877' }, { nombre: 'Respaldo', numero: '3105556677' }, { nombre: 'Apagado', numero: '3201112233', activo: false }];
    const rNum = await conNumeros(numeros);
    assert.equal(rNum.status, 200, JSON.stringify(rNum.body));
    assert.deepEqual(rNum.body.whatsappManifiestos.map(n => n.numero), ['3009998877', '3105556677', '3201112233']);
    const clienteDe = async (viaje) => (await s.manif.get(`/api/whatsapp/envios?viajes=${viaje}`)).body.filter(x => x.para === 'cliente');
    const despacharViaje = async (fecha) => {
      const vv = await s.reportero.post('/api/viajes', { fecha, cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
      assert.equal(vv.status, 201, JSON.stringify(vv.body));
      const d = await s.manif.post(`/api/rndc/viajes/${vv.body._id}/despachar`, { clave: CLAVE_RNDC });
      assert.equal(d.body.manifiesto.estado, 'aceptado', JSON.stringify(d.body));
      // Los envíos se preparan en segundo plano, el del conductor de último: se espera a que exista
      for (let i = 0; i < 100 && !(await M.EnvioWhatsapp.exists({ empresa: s.empresaA, viaje: vv.body._id, para: { $ne: 'cliente' } })); i++) await new Promise(r => setTimeout(r, 50));
      return { id: vv.body._id, manifiesto: d.body.manifiesto.numero };
    };
    // Sin la plantilla del cliente configurada (Meta aún no la aprueba) no se prepara nada para el cliente
    const sinPlantilla = await despacharViaje('2026-06-22');
    assert.equal((await clienteDe(sinPlantilla.id)).length, 0, 'sin plantilla no se crean envíos al cliente');
    assert.equal((await s.manif.post(`/api/whatsapp/viajes/${sinPlantilla.id}/enviar-cliente`, {})).status, 400);
    await s.manif.post('/api/whatsapp/descartar', { viajes: [sinPlantilla.id] });
    assert.equal((await s.adminA.put('/api/whatsapp/config', { ...base, plantillaCliente: 'Manifiesto Cliente' })).status, 400, 'nombre de plantilla inválido');
    assert.equal((await s.adminA.put('/api/whatsapp/config', { ...base, plantillaCliente: 'manifiesto_cliente' })).status, 200);
    assert.equal((await s.adminA.get('/api/whatsapp/config')).body.plantillaCliente, 'manifiesto_cliente');
    assert.equal((await s.adminA.put('/api/whatsapp/config', base)).status, 200);
    assert.equal((await s.adminA.get('/api/whatsapp/config')).body.plantillaCliente, 'manifiesto_cliente', 'guardar sin el campo no lo borra');

    // Tres manifiestos aceptados: por aprobar al conductor y a cada número ACTIVO del cliente (no al apagado)
    const tres = [await despacharViaje('2026-06-23'), await despacharViaje('2026-06-24'), await despacharViaje('2026-06-25')];
    for (const x of tres) {
      const cl = await clienteDe(x.id);
      assert.deepEqual(cl.map(e => e.telefono).sort(), ['573009998877', '573105556677'], JSON.stringify(cl));
      assert.ok(cl.every(e => e.estado === 'por_aprobar' && e.documento === x.manifiesto && e.tipo === 'manifiesto'));
    }
    const antesTres = llamadas.filter(x => x.ruta.endsWith('/messages')).length;
    const apTres = (await s.manif.post('/api/whatsapp/aprobar', { viajes: tres.map(x => x.id) })).body;
    assert.equal(apTres.aprobados, 9, JSON.stringify(apTres));
    const mensajesTres = llamadas.filter(x => x.ruta.endsWith('/messages')).slice(antesTres).map(x => JSON.parse(x.cuerpo.toString()));
    const alCliente = mensajesTres.filter(x => x.template.name === 'manifiesto_cliente');
    assert.equal(mensajesTres.filter(x => x.template.name === 'manifiesto_conductor').length, 3, 'cada conductor recibe el suyo');
    assert.equal(alCliente.length, 6, 'cada manifiesto en su propio mensaje: 3 por número');
    const aDespachos = alCliente.filter(x => x.to === '573009998877');
    assert.equal(aDespachos.length, 3);
    assert.equal(alCliente.filter(x => x.to === '573105556677').length, 3);
    const textosD = aDespachos.map(x => x.template.components[1].parameters.map(p => p.text));
    assert.ok(textosD.every(t => t[0].length > 2));
    assert.deepEqual(textosD.map(t => t[1]), ['el manifiesto de carga 1 de 3', 'el manifiesto de carga 2 de 3', 'el manifiesto de carga 3 de 3']);
    assert.deepEqual(textosD.map(t => t[2]).sort(), tres.map(x => `${x.manifiesto} (ABC123)`).sort());
    // Cada mensaje lleva el PDF de su propio manifiesto
    assert.deepEqual(aDespachos.map(x => x.template.components[0].parameters[0].document.filename).sort(), tres.map(x => `Manifiesto_${x.manifiesto}.pdf`).sort());
    const ultimaMedia = llamadas.filter(x => x.ruta.endsWith('/media')).at(-1);
    assert.ok(ultimaMedia.cuerpo.includes('%PDF'), 'adjunta un PDF');
    const enviosTres = (await Promise.all(tres.map(x => clienteDe(x.id)))).flat();
    assert.ok(enviosTres.every(e => e.estado === 'enviado'), JSON.stringify(enviosTres.map(e => e.estado)));
    const porNumero = (tel) => enviosTres.filter(e => e.telefono === tel);
    assert.equal(new Set(porNumero('573009998877').map(e => e.idMensaje)).size, 3, 'un mensaje por manifiesto');
    assert.equal(new Set(porNumero('573009998877').map(e => String(e.grupo))).size, 1, 'aprobados en la misma tanda');

    // Meta avisa leído para un mensaje: aplica solo a ese manifiesto
    const idLeido = porNumero('573009998877')[0].idMensaje;
    const leidoCli = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: idLeido, status: 'read', timestamp: '1793900200' }] } }] }] });
    await avisar(leidoCli, firmar(leidoCli));
    const trasLeer = (await Promise.all(tres.map(x => clienteDe(x.id)))).flat().filter(e => e.telefono === '573009998877');
    assert.deepEqual(trasLeer.map(e => e.estado).sort(), ['enviado', 'enviado', 'leido']);

    // Meta no pudo entregar uno al otro número: ese queda con error; la ventana habla del número del cliente, no del conductor
    const idFallo = porNumero('573105556677')[0].idMensaje;
    const falloCli = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: idFallo, status: 'failed', timestamp: '1793900210', errors: [{ code: 131026, title: 'Message undeliverable' }] }] } }] }] });
    await avisar(falloCli, firmar(falloCli));
    const conError = (await Promise.all(tres.map(x => clienteDe(x.id)))).flat().filter(e => e.telefono === '573105556677' && e.estado === 'error');
    assert.equal(conError.length, 1);
    assert.equal(conError[0].causa, 'no_entregado');
    const dgCli = (await s.manif.get(`/api/whatsapp/envios/${conError[0]._id}/diagnostico`)).body;
    assert.equal(dgCli.conductor, null, 'no muestra ni corrige al conductor');
    assert.equal(dgCli.envio.para, 'cliente');
    assert.equal(dgCli.cliente.destinatario, 'Respaldo');
    assert.deepEqual(dgCli.cliente.documentos, [conError[0].documento], 'solo el que falló');
    assert.ok(dgCli.explicacion.acciones.includes('cliente') && !dgCli.explicacion.acciones.includes('celular'), JSON.stringify(dgCli.explicacion));
    assert.match(dgCli.explicacion.pasos.join(' '), /Clientes/);
    assert.equal((await s.manif.post(`/api/whatsapp/envios/${conError[0]._id}/corregir`, { celular: '3001234567' })).status, 400);
    // Reintentar envía de nuevo solo el que falló (los ya enviados no se repiten)
    const antesRe = llamadas.filter(x => x.ruta.endsWith('/messages')).length;
    const reCli = (await s.manif.post(`/api/whatsapp/envios/${conError[0]._id}/corregir`, {})).body;
    assert.equal(reCli.envio.estado, 'enviado', JSON.stringify(reCli.envio));
    const reMsj = llamadas.filter(x => x.ruta.endsWith('/messages')).slice(antesRe).map(x => JSON.parse(x.cuerpo.toString()));
    assert.equal(reMsj.length, 1);
    assert.equal(reMsj[0].template.components[1].parameters[1].text, 'el manifiesto de carga');
    assert.equal(reMsj[0].template.components[1].parameters[2].text, `${conError[0].documento} (ABC123)`);
    assert.ok((await Promise.all(tres.map(x => clienteDe(x.id)))).flat().filter(e => e.telefono === '573105556677').every(e => e.estado === 'enviado'));

    // Un solo manifiesto pendiente: un mensaje con ese manifiesto a cada número
    const uno = await despacharViaje('2026-06-26');
    const antesUno = llamadas.filter(x => x.ruta.endsWith('/messages')).length;
    await s.manif.post('/api/whatsapp/aprobar', { viajes: [uno.id] });
    const msjUno = llamadas.filter(x => x.ruta.endsWith('/messages')).slice(antesUno).map(x => JSON.parse(x.cuerpo.toString())).filter(x => x.template.name === 'manifiesto_cliente');
    assert.equal(msjUno.length, 2);
    assert.equal(msjUno[0].template.components[1].parameters[1].text, 'el manifiesto de carga');
    assert.equal(msjUno[0].template.components[0].parameters[0].document.filename, `Manifiesto_${uno.manifiesto}.pdf`);
    // Reenvío manual al cliente
    const manual = (await s.manif.post(`/api/whatsapp/viajes/${uno.id}/enviar-cliente`, {})).body;
    assert.equal(manual.length, 2);
    assert.ok(manual.every(e => e.estado === 'enviado'), JSON.stringify(manual));
    // Envío manual de varios en una tanda (viajes que el cliente aún no ha recibido): cada manifiesto con su PDF, 1 de N…
    const dosNuevos = [await despacharViaje('2026-06-29'), await despacharViaje('2026-06-30')];
    await s.manif.post('/api/whatsapp/descartar', { viajes: dosNuevos.map(x => x.id) });   // no se aprobaron: no le han llegado
    const antesVarios = llamadas.filter(x => x.ruta.endsWith('/messages')).length;
    assert.equal((await s.reportero.post('/api/whatsapp/enviar-cliente', { viajes: [uno.id] })).status, 403);
    const varios = (await s.manif.post('/api/whatsapp/enviar-cliente', { viajes: dosNuevos.map(x => x.id) })).body;
    assert.equal(varios.envios.length, 4, JSON.stringify(varios));
    assert.ok(varios.envios.every(e => e.estado === 'enviado'));
    const msjVarios = llamadas.filter(x => x.ruta.endsWith('/messages')).slice(antesVarios).map(x => JSON.parse(x.cuerpo.toString())).filter(x => x.to === '573009998877');
    assert.deepEqual(msjVarios.map(x => x.template.components[1].parameters[1].text), ['el manifiesto de carga 1 de 2', 'el manifiesto de carga 2 de 2']);
    // Volver a seleccionarlos y enviar: lo que ya le llegó al cliente no se repite (ni los de antes aprobados)
    const antesRepite = llamadas.filter(x => x.ruta.endsWith('/messages')).length;
    const repite = (await s.manif.post('/api/whatsapp/enviar-cliente', { viajes: dosNuevos.map(x => x.id) })).body;
    assert.equal(repite.envios.length, 0, JSON.stringify(repite));
    assert.deepEqual(repite.omitidos.map(x => x.yaEnviado), [true, true]);
    assert.equal(llamadas.filter(x => x.ruta.endsWith('/messages')).length, antesRepite, 'no sale ningún mensaje repetido');
    // Aprobar de nuevo lo ya enviado tampoco reenvía (solo sale lo que está por aprobar)
    const reAprobar = (await s.manif.post('/api/whatsapp/aprobar', { viajes: tres.map(x => x.id) })).body;
    assert.equal(reAprobar.aprobados, 0);
    assert.equal(llamadas.filter(x => x.ruta.endsWith('/messages')).length, antesRepite);

    // Número apagado mientras esperaba: no se envía y queda explicado
    const apagado = await despacharViaje('2026-06-27');
    await conNumeros([{ nombre: 'Despachos', numero: '3009998877', activo: false }, { nombre: 'Respaldo', numero: '3105556677' }]);
    await s.manif.post('/api/whatsapp/aprobar', { viajes: [apagado.id] });
    const trasApagar = await clienteDe(apagado.id);
    assert.deepEqual(trasApagar.find(e => e.telefono === '573009998877').causa, 'numero_inactivo');
    assert.equal(trasApagar.find(e => e.telefono === '573009998877').estado, 'descartado');
    assert.equal(trasApagar.find(e => e.telefono === '573105556677').estado, 'enviado');
    // Conductor incompleto (sin autorización): al aprobar varios, ese viaje se salta sin enviarse y sin error, y sigue por aprobar
    const incompleto = await despacharViaje('2026-06-28');
    await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: { whatsappAutorizado: false } });
    const antesInc = llamadas.filter(x => x.ruta.endsWith('/messages')).length;
    const apInc = (await s.manif.post('/api/whatsapp/aprobar', { viajes: [incompleto.id] })).body;
    assert.deepEqual([apInc.aprobados, apInc.omitidos.map(x => x.viaje)], [0, [incompleto.id]], JSON.stringify(apInc));
    assert.equal(llamadas.filter(x => x.ruta.endsWith('/messages')).length, antesInc, 'no sale ningún mensaje de ese viaje');
    const trasInc = (await s.manif.get(`/api/whatsapp/envios?viajes=${incompleto.id}`)).body;
    assert.ok(trasInc.length && trasInc.every(e => e.estado === 'por_aprobar' && !e.error), JSON.stringify(trasInc.map(e => [e.para, e.estado, e.error])));
    await M.Tercero.updateOne({ empresa: s.empresaA, _id: s.conductor }, { $set: { whatsappAutorizado: true } });
    await s.manif.post('/api/whatsapp/descartar', { viajes: [incompleto.id] });
    // ── Soporte interno (viaje sin RNDC) al WhatsApp del cliente ──
    const conSoporte = async (fecha) => {
      const x = await s.manif.post('/api/viajes', { fecha, cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Pasto urbano', placa: 'ABC123', conductor: s.conductor, requiereManifiesto: false });
      assert.equal(x.status, 201, JSON.stringify(x.body));
      const v = (await M.Viaje.findOne({ empresa: s.empresaA, _id: x.body._id }).lean());
      return { id: x.body._id, mc: v.soporteInterno.mc };
    };
    const mensajesDesde = (n) => llamadas.filter(x => x.ruta.endsWith('/messages')).slice(n).map(x => JSON.parse(x.cuerpo.toString())).filter(x => x.to === '573105556677');
    const cuantos = () => llamadas.filter(x => x.ruta.endsWith('/messages')).length;
    const sop = await conSoporte('2026-06-27');
    const sopCli = await clienteDe(sop.id);
    assert.deepEqual(sopCli.map(e => [e.tipo, e.estado, e.documento, e.telefono]), [['soporte', 'por_aprobar', sop.mc, '573105556677']], 'queda por aprobar al número activo');
    // Meta aún no aprueba la plantilla del soporte: sale con la del manifiesto
    let n0 = cuantos();
    await s.manif.post('/api/whatsapp/aprobar', { viajes: [sop.id] });
    assert.deepEqual(mensajesDesde(n0).map(x => x.template.name), ['soporte_cliente', 'manifiesto_cliente']);
    const mSop = mensajesDesde(n0).at(-1).template.components;
    assert.equal(mSop[0].parameters[0].document.filename, `Soporte_${sop.mc}.pdf`);
    assert.equal(mSop[1].parameters[1].text, 'el soporte de carga');
    assert.equal(mSop[1].parameters[2].text, `${sop.mc} (ABC123)`);
    assert.equal((await clienteDe(sop.id))[0].estado, 'enviado');
    assert.equal((await s.manif.post('/api/whatsapp/enviar-cliente', { viajes: [sop.id] })).body.omitidos[0].yaEnviado, true, 'no se repite');
    // Aprobada: se usa sola. Tanda con dos soportes y un manifiesto: cada clase con su cuenta
    soporteAprobada = true;
    const mezcla = [await conSoporte('2026-06-28'), await conSoporte('2026-06-29'), await despacharViaje('2026-06-30')];
    n0 = cuantos();
    assert.equal((await s.manif.post('/api/whatsapp/aprobar', { viajes: mezcla.map(x => x.id) })).body.resultados.filter(x => x.estado !== 'enviado').length, 0);
    assert.deepEqual(mensajesDesde(n0).map(x => [x.template.name, x.template.components[1].parameters[1].text]).sort(),
      [['manifiesto_cliente', 'el manifiesto de carga'], ['soporte_cliente', 'el soporte de carga 1 de 2'], ['soporte_cliente', 'el soporte de carga 2 de 2']]);
    // Anulado mientras esperaba: no sale
    const anulado = await conSoporte('2026-06-26');
    await s.manif.post(`/api/gestion/soportes/viajes/${anulado.id}/anular`, { motivo: 'Placa equivocada' });
    n0 = cuantos();
    await s.manif.post('/api/whatsapp/aprobar', { viajes: [anulado.id] });
    assert.equal(mensajesDesde(n0).length, 0, 'un soporte anulado no se envía');
    assert.equal((await s.manif.post(`/api/whatsapp/viajes/${anulado.id}/enviar-cliente`, {})).status, 409);

    // Se deja como estaba para las demás pruebas
    await conNumeros([]);
    await s.adminA.put('/api/whatsapp/config', { ...base, plantillaCliente: '' });

    // Mensajes de WhatsApp: lista del periodo con totales; otra empresa no los ve
    const msj =(await s.manif.get('/api/whatsapp/mensajes?desde=2020-01-01&hasta=2099-12-31')).body;
    assert.ok(msj.totales.enviados >= 2 && msj.totales.entregados + msj.totales.leidos >= 1, JSON.stringify(msj.totales));   // el primero se reenvió tras el fallo 131026
    const mSoporte = msj.mensajes.find(x => x.documento === porAprobarS.documento);
    assert.equal(mSoporte.tipo, 'soporte');
    assert.equal(mSoporte.viaje.placa, 'ABC123');
    assert.ok(mSoporte.conductor.nombre);
    assert.equal((await s.manif.get(`/api/whatsapp/mensajes?desde=2020-01-01&hasta=2099-12-31&estado=leido`)).body.mensajes.every(x => x.estado === 'leido'), true);
    assert.equal((await s.manif.get(`/api/whatsapp/mensajes?desde=2020-01-01&hasta=2099-12-31&texto=${porAprobarS.documento}`)).body.mensajes.length, 1);
    assert.equal((await s.adminB.get('/api/whatsapp/mensajes?desde=2020-01-01&hasta=2099-12-31')).body.mensajes.length, 0);
    assert.ok(msj.mensajes.every(x => !['por_aprobar', 'descartado'].includes(x.estado)), 'solo lo que se mandó a enviar');
    assert.equal(msj.totales.porAprobar, undefined);
    assert.equal((await s.reportero.get('/api/whatsapp/mensajes?desde=2020-01-01&hasta=2099-12-31')).status, 403);

    // Solicitud al jefe de bodega: también queda en Mensajes de WhatsApp (sin viaje) y Meta le avisa entregado / leído
    const cfgB = { activa: true, envioAutomatico: false, hora: '07:00', dias: [1, 2, 3, 4, 5], manifiestoUrbanos: false, manifiestoCorrerias: true, auxiliarPagado: true,
      jefes: [{ nombre: 'Marta Bodega', cedula: '1085123456', celular: '3157778899' }] };
    assert.equal((await s.adminA.put(`/api/bodega/config/${s.cliente}`, cfgB)).status, 200);
    const sol = (await s.manif.post('/api/bodega/enviar', { clientes: [s.cliente] })).body;
    assert.equal(sol.resultados[0].enviados, 1, JSON.stringify(sol));
    const mB = JSON.parse(llamadas.filter(x => x.ruta.endsWith('/messages')).at(-1).cuerpo.toString());
    assert.equal(mB.template.name, 'cargues_bodega');
    const enLista = async () => (await s.manif.get('/api/whatsapp/mensajes?desde=2020-01-01&hasta=2099-12-31&texto=Marta')).body.mensajes;
    const [bod] = await enLista();
    assert.ok(bod, 'la solicitud a bodega aparece en Mensajes');
    assert.equal(bod.tipo, 'bodega');
    assert.equal(bod.estado, 'enviado');
    assert.equal(bod.destinatario, 'Marta Bodega');
    assert.equal(bod.cliente.nombre, 'Distribuidora Sur');
    assert.equal(bod.telefono, '573157778899');
    assert.equal(bod.viaje, null);
    const idB = `wamid.prueba${llamadas.filter(x => x.ruta.endsWith('/messages')).length}`;
    const avisoB = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: idB, status: 'read', timestamp: '1793900500' }] } }] }] });
    assert.equal((await avisar(avisoB, firmar(avisoB))).status, 200);
    assert.equal((await enLista())[0].estado, 'leido', 'Meta avisa que el jefe de bodega lo leyó');
    assert.equal((await s.manif.get('/api/whatsapp/mensajes?desde=2020-01-01&hasta=2099-12-31&texto=Distribuidora')).body.mensajes.some(x => x.tipo === 'bodega'), true);
    assert.equal((await s.manif.post(`/api/whatsapp/envios/${bod._id}/reintentar`, {})).status, 409, 'se reenvía desde Cargues de bodega');
    await s.adminA.put(`/api/bodega/config/${s.cliente}`, { ...cfgB, activa: false, jefes: [] });

    // El SuperAdmin deja lista la cuenta de cada empresa por separado; el token nunca vuelve y la otra empresa no cambia
    assert.equal((await s.adminA.get('/api/admin/whatsapp/empresas')).status, 403);
    const listaEmp = (await s.sa.get('/api/admin/whatsapp/empresas')).body;
    assert.ok(listaEmp.some(x => String(x._id) === String(s.empresaA) && x.activo && x.modo === 'propia'));
    const otra = listaEmp.find(x => String(x._id) !== String(s.empresaA));
    assert.equal(otra.activo, false);
    const cuentaOtra = { activo: true, modo: 'propia', phoneNumberId: '7770001', wabaId: '', plantilla: 'manifiesto_conductor', idioma: 'es', token: 'token-otra', appSecret: 'secreto-otra' };
    assert.equal((await s.sa.put(`/api/admin/whatsapp/empresas/${otra._id}`, cuentaOtra)).status, 200);
    const verOtra = (await s.sa.get(`/api/admin/whatsapp/empresas/${otra._id}`)).body;
    assert.equal(verOtra.phoneNumberId, '7770001');
    assert.ok(verOtra.tieneToken && !JSON.stringify(verOtra).includes('token-otra'));
    assert.notEqual(verOtra.webhookToken, cfg.webhookToken);
    assert.equal((await s.adminA.get('/api/whatsapp/config')).body.phoneNumberId, '1234567890', 'la otra empresa no cambia');
    await s.sa.put(`/api/admin/whatsapp/empresas/${otra._id}`, { ...cuentaOtra, activo: false, token: undefined, appSecret: undefined });

    // Sin número propio: sale de la cuenta de Translogística, que configura solo el SuperAdmin
    const plano = { activo: true, modo: 'plataforma', phoneNumberId: '', plantilla: 'manifiesto_conductor', idioma: 'es' };
    assert.equal((await s.adminA.put('/api/whatsapp/config', plano)).status, 400, 'la cuenta de Translogística aún no está lista');
    const plataforma = { activo: true, phoneNumberId: '5550001', plantilla: 'manifiesto_conductor', idioma: 'es', token: 'token-plataforma', appSecret: 'secreto-plataforma' };
    assert.equal((await s.adminA.put('/api/admin/whatsapp', plataforma)).status, 403);
    assert.equal((await s.sa.put('/api/admin/whatsapp', plataforma)).status, 200);
    const cfgP = (await s.sa.get('/api/admin/whatsapp')).body;
    assert.ok(cfgP.tieneToken && cfgP.webhookToken);
    assert.ok(!JSON.stringify(cfgP).includes('token-plataforma'));
    assert.equal((await s.adminA.put('/api/whatsapp/config', plano)).status, 200);
    const enviado = (await s.manif.post(`/api/whatsapp/viajes/${v.body._id}/enviar`, {})).body;
    assert.equal(enviado.estado, 'enviado', JSON.stringify(enviado));
    assert.equal(enviado.cuenta, 'plataforma');
    const ultima = llamadas.filter(x => x.ruta.endsWith('/messages')).at(-1);
    assert.match(ultima.ruta, /\/5550001\/messages$/);
    assert.equal(ultima.auth, 'Bearer token-plataforma');
    // Sus avisos llegan a una sola dirección, firmados con el secreto de Translogística
    const avisoP = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: enviado.idMensaje, status: 'delivered', timestamp: '1793900000' }] } }] }] });
    const hookP = '/api/whatsapp/webhook';
    assert.equal((await api().get(`${hookP}?hub.mode=subscribe&hub.verify_token=${cfgP.webhookToken}&hub.challenge=9`)).text, '9');
    assert.equal((await api().post(hookP).set('Content-Type', 'application/json').set('X-Hub-Signature-256', firmar(avisoP)).send(avisoP)).status, 403, 'con el secreto de otra cuenta se rechaza');
    const firmaP = `sha256=${crypto.createHmac('sha256', 'secreto-plataforma').update(avisoP).digest('hex')}`;
    assert.equal((await api().post(hookP).set('Content-Type', 'application/json').set('X-Hub-Signature-256', firmaP).send(avisoP)).status, 200);
    assert.equal((await lista())[0].estado, 'entregado');
    // Conteo por empresa y número para cobrar
    const consumo = (await s.sa.get(`/api/admin/whatsapp/consumo?mes=${enviado.enviadoEn.slice(0, 7)}`)).body;
    assert.ok(consumo.filas.some(x => x.cuenta === 'plataforma' && x.mensajes === 1 && x.empresa), JSON.stringify(consumo));
    assert.equal((await s.adminA.get('/api/admin/whatsapp/consumo')).status, 403);
    await s.sa.put('/api/admin/whatsapp', { ...plataforma, activo: false, token: undefined, appSecret: undefined });
  } finally {
    await s.adminA.put('/api/whatsapp/config', { activo: false, modo: 'plataforma', phoneNumberId: '', plantilla: 'manifiesto_conductor', idioma: 'es' });
    delete process.env.WHATSAPP_GRAPH_URL;
    meta.close();
  }
});

test('RNDC: la numeración sigue el consecutivo y pide autorización si el siguiente ya está radicado', async () => {
  const usado = (await s.manif.get(`/api/viajes/${s.viaje}`)).body.remesa.numero;     // R500
  const r1 = await s.adminA.put('/api/rndc/config', { consecutivoRemesa: usado, motivoConsecutivo: 'Prueba de número ya usado' });
  assert.equal(r1.status, 400);
  assert.match(r1.body.error, /ya se usó en el viaje/);
  const nuevo = () => s.reportero.post('/api/viajes', { fecha: '2026-11-06', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const n = Number((await s.adminA.get('/api/rndc/config')).body.consecutivoRemesa.slice(1));
  // Números radicados por fuera de la plataforma (portal del Ministerio): se detiene y pide autorización
  for (const x of [n, n + 1]) sim.estado.remesas.set(`9001112221|R${x}`, { NUMNITEMPRESATRANSPORTE: '9001112221', CONSECUTIVOREMESA: `R${x}` });
  const viaje = (await nuevo()).body._id;
  const detenido = await s.manif.post(`/api/rndc/viajes/${viaje}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(detenido.status, 409);
  assert.match(detenido.body.error, new RegExp(`el siguiente libre es R${n + 2}`));
  assert.equal((await s.adminA.get('/api/rndc/config')).body.consecutivoRemesa, `R${n}`, 'no avanzó solo');
  assert.equal((await s.adminA.put('/api/rndc/config', { consecutivoRemesa: `R${n + 2}`, motivoConsecutivo: 'Radicados por fuera en el portal' })).status, 200);
  const rb = (await s.manif.post(`/api/rndc/viajes/${viaje}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(rb.remesa.numero, `R${n + 2}`, JSON.stringify(rb.remesa));
  assert.equal(rb.manifiesto.estado, 'aceptado', JSON.stringify(rb));
});

test('RNDC: un número anulado o radicado muy adelante no hace saltar la numeración (caso M10063274 → M10063903)', async () => {
  const nuevo = () => s.reportero.post('/api/viajes', { fecha: '2026-11-06', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const a = (await s.manif.post(`/api/rndc/viajes/${(await nuevo()).body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(a.remesa.estado, 'aceptado', JSON.stringify(a));
  const n = Number(a.remesa.numero.slice(1));
  // Un viaje de la plataforma con un número muy adelante, radicado y luego anulado (el RNDC ya no lo lista)
  const raro = await M.Viaje.collection.insertOne({ empresa: new mongoose.Types.ObjectId(String(s.empresaA)), numero: 990001, estado: 'registrado', fecha: new Date(), placa: 'ABC123',
    remesa: { numero: `R${n + 50}`, radicado: '999', estado: 'anulado' }, manifiesto: { numero: `M${n + 50}`, radicado: '999', estado: 'anulado' } });
  const b = (await s.manif.post(`/api/rndc/viajes/${(await nuevo()).body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  await M.Viaje.collection.deleteOne({ _id: raro.insertedId });
  assert.equal(b.remesa.numero, `R${n + 1}`, 'sigue el consecutivo, no el número de más adelante');
  assert.equal(b.manifiesto.numero, `M${n + 1}`);
  // Radicado por fuera muy adelante: tampoco salta; al llegar a uno usado se detiene, queda registrado y pide autorización
  sim.estado.remesas.set(`9001112221|R${n + 40}`, { NUMNITEMPRESATRANSPORTE: '9001112221', CONSECUTIVOREMESA: `R${n + 40}` });
  sim.estado.remesas.set(`9001112221|R${n + 3}`, { NUMNITEMPRESATRANSPORTE: '9001112221', CONSECUTIVOREMESA: `R${n + 3}` });
  const c = (await s.manif.post(`/api/rndc/viajes/${(await nuevo()).body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(c.remesa.numero, `R${n + 2}`);
  const viajeD = (await nuevo()).body._id;
  const parado = await s.manif.post(`/api/rndc/viajes/${viajeD}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(parado.status, 409, 'no se salta sin autorización');
  assert.match(parado.body.error, /No se saltó ningún número/);
  const auditoria = await M.Auditoria.findOne({ accion: 'consecutivo_detenido' }).sort({ _id: -1 }).lean();
  assert.equal(auditoria.detalle.numero, `R${n + 3}`);
  assert.equal(auditoria.detalle.siguienteLibre, `R${n + 4}`);
  assert.equal((await s.manif.put('/api/rndc/config', { consecutivoRemesa: `R${n + 4}`, motivoConsecutivo: 'Intento sin ser administrador' })).status, 403);
  assert.equal((await s.adminA.put('/api/rndc/config', { consecutivoRemesa: `R${n + 4}`, motivoConsecutivo: 'R ocupado por fuera, autorizado' })).status, 200);
  const d = (await s.manif.post(`/api/rndc/viajes/${viajeD}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(d.remesa.numero, `R${n + 4}`);
  sim.estado.remesas.delete(`9001112221|R${n + 40}`);
  sim.estado.remesas.delete(`9001112221|R${n + 3}`);
  // A mano no se puede saltar la numeración
  const man = (await nuevo()).body._id;
  assert.equal((await s.manif.put(`/api/rndc/viajes/${man}/datos`, { numeroRemesa: `R${n + 30}` })).status, 200);
  const salto = await s.manif.post(`/api/rndc/viajes/${man}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(salto.status, 409);
  assert.match(salto.body.error, /se salta la numeración/);
  await s.manif.put(`/api/rndc/viajes/${man}/datos`, { numeroRemesa: '' });
  await s.manif.del(`/api/viajes/${man}`);
  // Cambiar el consecutivo exige motivo, solo el administrador, y queda en la auditoría
  const conf = (await s.adminA.get('/api/rndc/config')).body;
  assert.equal(conf.consecutivoRemesa, `R${n + 5}`);
  assert.equal((await s.adminA.put('/api/rndc/config', { consecutivoRemesa: `R${n + 20}` })).status, 400, 'sin motivo');
  assert.equal((await s.manif.put('/api/rndc/config', { consecutivoRemesa: `R${n + 20}`, motivoConsecutivo: 'Intento sin ser administrador' })).status, 403);
  assert.equal((await s.adminA.put('/api/rndc/config', { consecutivoRemesa: `R${n + 20}`, motivoConsecutivo: 'Salto aprobado por la gerencia' })).status, 200);
  const cambio = await M.Auditoria.findOne({ accion: 'editar_config_rndc' }).sort({ _id: -1 }).lean();
  assert.equal(cambio.detalle.motivoConsecutivo, 'Salto aprobado por la gerencia');
  const e = (await s.manif.post(`/api/rndc/viajes/${(await nuevo()).body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(e.remesa.numero, `R${n + 20}`);
  // Con la contraseña guardada, el número elegido se verifica: radicado no se acepta; libre, la numeración sigue desde él
  assert.equal((await s.adminA.post('/api/rndc/clave-guardada', { clave: CLAVE_RNDC, miClave: CLAVE })).status < 300, true);
  sim.estado.remesas.set(`9001112221|R${n + 70}`, { NUMNITEMPRESATRANSPORTE: '9001112221', CONSECUTIVOREMESA: `R${n + 70}` });
  const ocupado = await s.adminA.put('/api/rndc/config', { consecutivoRemesa: `R${n + 70}`, motivoConsecutivo: 'Prueba de número ocupado' });
  assert.equal(ocupado.status, 400);
  assert.match(ocupado.body.error, /ya está radicado en el RNDC/);
  const libre = await s.adminA.put('/api/rndc/config', { consecutivoRemesa: `R${n + 71}`, motivoConsecutivo: 'Prueba de número libre' });
  assert.equal(libre.body.verificacion.remesa, 'libre', JSON.stringify(libre.body));
  sim.estado.remesas.delete(`9001112221|R${n + 70}`);
  await s.adminA.del('/api/rndc/clave-guardada');
  const f = (await s.manif.post(`/api/rndc/viajes/${(await nuevo()).body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(f.remesa.numero, `R${n + 71}`);
});

test('RNDC: un número con un dígito de más no cambia la numeración (caso R100632601)', async () => {
  const nuevo = () => s.reportero.post('/api/viajes', { fecha: '2026-11-06', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const a = (await s.manif.post(`/api/rndc/viajes/${(await nuevo()).body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(a.remesa.estado, 'aceptado', JSON.stringify(a));
  const n = Number(a.remesa.numero.slice(1));
  // Alguien radicó por fuera un número con un dígito de más (R5231 en una serie de 3 dígitos)
  const raro = `R${n}1`;
  sim.estado.remesas.set(`9001112221|${raro}`, { NUMNITEMPRESATRANSPORTE: '9001112221', CONSECUTIVOREMESA: raro });
  const b = (await s.manif.post(`/api/rndc/viajes/${(await nuevo()).body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(b.remesa.numero, `R${n + 1}`, 'el siguiente de la serie, no el del número raro');
  // A mano tampoco se acepta un número fuera de la serie
  const c = (await nuevo()).body._id;
  assert.equal((await s.manif.put(`/api/rndc/viajes/${c}/datos`, { numeroRemesa: `R${n + 2}1` })).status, 200);
  const r = await s.manif.post(`/api/rndc/viajes/${c}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /dígitos/);
  await s.manif.put(`/api/rndc/viajes/${c}/datos`, { numeroRemesa: '' });
  sim.estado.remesas.delete(`9001112221|${raro}`);
  await s.manif.del(`/api/viajes/${c}`);
});

test('RNDC: verificación previa contra el RNDC y consecutivos', async () => {
  const m = con(await login('manif@a.test'));   // sesión nueva: las anteriores pueden haberse cerrado en otras pruebas
  { const u = await M.Usuario.findOne({ email: 'manif@a.test' }).lean(); console.log('DEPURAR', u.activo, u.tokenVersion, u.empresa); }
  const v = await m.post('/api/viajes', { fecha: '2026-11-08', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const r1 = await s.manif.post(`/api/rndc/viajes/${v.body._id}/verificar`, { clave: CLAVE_RNDC, forzar: true });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const roles = r1.body.resultados.map(x => x.rol);
  assert.ok(roles.includes('Vehículo') && roles.includes('Conductor') && roles.includes('Remitente'), JSON.stringify(r1.body.resultados));
  assert.ok(r1.body.resultados.every(x => ['verificado', 'no_existe', 'reciente'].includes(x.estado)), JSON.stringify(r1.body.resultados));
  assert.equal(r1.body.previa.verificacionVigente, true);
  // Lo recién verificado no se vuelve a consultar
  const r2 = (await s.manif.post(`/api/rndc/viajes/${v.body._id}/verificar`, { clave: CLAVE_RNDC })).body;
  assert.ok(r2.resultados.filter(x => x.estado !== 'no_existe').every(x => x.estado === 'reciente'), JSON.stringify(r2.resultados));
  assert.equal((await s.manif.post(`/api/rndc/viajes/${v.body._id}/verificar`, { clave: 'clave-incorrecta', forzar: true })).status, 400);
  // RNDC lento: la verificación sigue en segundo plano (antes se cortaba con 504) y se consulta su avance hasta el resultado
  process.env.RNDC_VERIFICAR_ESPERA_MS = '0';
  try {
    const lenta = await s.manif.post(`/api/rndc/viajes/${v.body._id}/verificar`, { clave: CLAVE_RNDC, forzar: true });
    assert.equal(lenta.status, 202, JSON.stringify(lenta.body));
    assert.equal(lenta.body.enCurso, true);
    // Otra petición mientras corre no lanza una segunda verificación: devuelve la misma
    const otra = await s.manif.post(`/api/rndc/viajes/${v.body._id}/verificar`, { clave: CLAVE_RNDC, forzar: true });
    if (otra.status === 202) assert.equal(otra.body.trabajo, lenta.body.trabajo);
    let avance;
    for (let i = 0; i < 50; i++) {
      avance = await s.manif.get(`/api/rndc/viajes/${v.body._id}/verificar/${lenta.body.trabajo}`);
      if (avance.status !== 202) break;
      await new Promise(r => setTimeout(r, 100));
    }
    assert.equal(avance.status, 200, JSON.stringify(avance.body));
    assert.ok(avance.body.resultados.length && avance.body.previa, 'llega el mismo resultado de siempre');
    assert.equal((await s.manif.get(`/api/rndc/viajes/${v.body._id}/verificar/000000000000000000000000`)).status, 404);
    assert.equal((await s.reportero.get(`/api/rndc/viajes/${v.body._id}/verificar/${lenta.body.trabajo}`)).status, 403);
  } finally { delete process.env.RNDC_VERIFICAR_ESPERA_MS; }
  // Consecutivos: último radicado en el RNDC frente al siguiente de la plataforma
  assert.equal((await s.manif.post('/api/rndc/consecutivos/verificar', { clave: CLAVE_RNDC })).status, 403, 'solo el administrador');
  const c = await s.adminA.post('/api/rndc/consecutivos/verificar', { clave: CLAVE_RNDC });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.match(c.body.remesa.siguientePlataforma, /^R\d+$/);
  assert.match(c.body.remesa.ultimoRndc, /^R\d+$/, JSON.stringify(c.body));
  assert.ok(Number(c.body.remesa.ultimoRndc.slice(1)) < Number(c.body.remesa.siguientePlataforma.slice(1)), 'la plataforma va adelante');
  assert.equal(c.body.remesa.adelante, false);
  assert.ok(c.body.remesa.consultasPorNumero >= 1, 'pregunta al RNDC por el número siguiente');
  // Remesas radicadas por fuera de la plataforma (portal del Ministerio): el último real es el del RNDC
  const sig = Number(c.body.remesa.siguientePlataforma.slice(1));
  for (const n of [sig, sig + 1, sig + 2]) sim.estado.remesas.set(`9001112221|R${n}`, { NUMNITEMPRESATRANSPORTE: '9001112221', CONSECUTIVOREMESA: `R${n}` });
  const c2 = (await s.adminA.post('/api/rndc/consecutivos/verificar', { clave: CLAVE_RNDC })).body;
  assert.equal(c2.remesa.ultimoRndc, `R${sig + 2}`, JSON.stringify(c2.remesa));
  assert.equal(c2.remesa.adelante, true, 'se informa, pero la numeración no salta');
  for (const n of [sig, sig + 1, sig + 2]) sim.estado.remesas.delete(`9001112221|R${n}`);
  await s.manif.del(`/api/viajes/${v.body._id}`);
});

test('RNDC: tras un DUPLICADO se escriben a mano los números de remesa y manifiesto', async () => {
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-08', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const id = v.body._id;
  const usado = (await s.manif.get(`/api/viajes/${s.viaje}`)).body.remesa.numero;
  const r1 = await s.manif.put(`/api/rndc/viajes/${id}/datos`, { numeroRemesa: usado });
  assert.equal(r1.status, 400);
  assert.match(r1.body.error, /ya lo tiene el viaje/);
  const cfg = (await s.adminA.get('/api/rndc/config')).body;
  const libreR = `R${cfg.siguienteRemesa}`;
  const libreM = `M${cfg.siguienteManifiesto}`;
  const r2 = await s.manif.put(`/api/rndc/viajes/${id}/datos`, { numeroRemesa: libreR.toLowerCase(), numeroManifiesto: libreM });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.equal(r2.body.numeros.remesa, libreR);
  assert.equal(r2.body.numeros.manifiesto, libreM);
  const d = (await s.manif.post(`/api/rndc/viajes/${id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(d.remesa.numero, libreR);
  assert.equal(d.manifiesto.numero, libreM, JSON.stringify(d));
  const x = (await s.manif.get(`/api/viajes/${id}`)).body;
  assert.equal(x.numerosManuales.remesa, '');
  const cfg2 = (await s.adminA.get('/api/rndc/config')).body;
  assert.equal(cfg2.siguienteRemesa, cfg.siguienteRemesa + 1, 'el consecutivo avanza para no repetir el número');
  assert.equal(cfg2.siguienteManifiesto, cfg.siguienteManifiesto + 1);
});

test('RNDC: semáforo de manifiestos sin cumplir (20 %), solo de la empresa y con el mismo filtro de la lista', async () => {
  const { corteHabiles, alertasCumplido: alertasDe } = await import('../src/services/alertasRndc.js');
  const antes = (await s.manif.get('/api/rndc/alertas')).body;
  const n0 = 990000; const venc = corteHabiles(5); const pronto = corteHabiles(3);
  const casos = [['manifestado', 'aceptado', new Date(venc - 1)], ['manifestado', 'aceptado', venc], ['manifestado', 'aceptado', new Date(pronto - 1)], ['manifestado', 'aceptado', pronto],
    ['cumplido', 'aceptado', new Date(venc - 1)], ['remesa', 'anulado', new Date(venc - 1)], ['manifestado', 'aceptado', new Date(Date.now() - 60 * 86400000)]];
  await M.Viaje.insertMany(casos.map(([estado, doc, fecha], i) => ({ empresa: s.empresaA, numero: n0 + i, fecha, cliente: s.cliente, destino: 'Tumaco', placa: 'ABC123', estado,
    manifiesto: { numero: `SEM${i}`, radicado: `9${i}`, estado: doc, fecha } })));
  try {
    const r = await s.manif.get('/api/rndc/alertas'); const x = r.body;
    assert.equal(r.status, 200, JSON.stringify(x));
    // El anulado no cuenta; el de hace 60 días está vencido pero no entra en los expedidos del mes
    assert.deepEqual([x.expedidos - antes.expedidos, x.pendientes - antes.pendientes, x.vencidos - antes.vencidos, x.porVencer - antes.porVencer], [5, 5, 2, 2]);
    assert.equal(x.cupo, Math.floor(x.expedidos * 0.2));
    // La lista filtrada trae exactamente los mismos que cuenta el panel
    for (const p of ['vencidos', 'porVencer']) assert.equal((await s.manif.get(`/api/viajes?estado=manifestado&historico=0&plazoRndc=${p}`)).body.total, x[p], p);
    assert.equal((await s.reportero.get('/api/rndc/alertas')).status, 403);
    assert.equal((await alertasDe(s.empresaB)).vencidos, 0, 'otra empresa no ve estos manifiestos');
  } finally { await M.Viaje.deleteMany({ empresa: s.empresaA, numero: { $gte: n0, $lt: n0 + casos.length } }); }
});

test('RNDC: cumplir y anular varios viajes a la vez', async () => {
  const nuevo = async (placa) => {
    const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-10', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa, conductor: s.conductor });
    const d = (await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC })).body;
    assert.equal(d.manifiesto?.estado, 'aceptado', JSON.stringify(d));
    return v.body._id;
  };
  const [a, b, c, d] = [await nuevo('ABC123'), await nuevo('ABC123'), await nuevo('ABC123'), await nuevo('ABC123')];
  // Cumplido en lote: cada viaje con su fecha y su cantidad
  assert.equal((await s.reportero.post('/api/rndc/cumplir-lote', { clave: CLAVE_RNDC, viajes: [a, b] })).status, 403);
  const hora = { fecha: '', hora: '08:00' };
  const cum = await s.manif.post('/api/rndc/cumplir-lote', { clave: CLAVE_RNDC, viajes: [a, b], usarFechaViaje: true,
    remesa: { tipo: 'C', llegadaCargue: { fecha: '', hora: '05:00' }, entradaCargue: { fecha: '', hora: '05:30' }, salidaCargue: { fecha: '', hora: '06:00' }, llegada: hora, entrada: { fecha: '', hora: '08:30' }, salida: { fecha: '', hora: '10:00' } },
    manifiesto: { tipo: 'C', fechaEntregaDocumentos: new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10) } });
  assert.equal(cum.status, 200, JSON.stringify(cum.body));
  assert.deepEqual(cum.body.map(x => x.ok), [true, true], JSON.stringify(cum.body));
  for (const id of [a, b]) assert.equal((await s.manif.get(`/api/viajes/${id}`)).body.estado, 'cumplido');
  // Anulación en lote de manifiesto y remesa
  const sinMotivo = await s.manif.post('/api/rndc/anular-lote', { clave: CLAVE_RNDC, viajes: [c, d], documento: 'ambos', motivo: 'V', observaciones: 'Cambio de vehiculo' });
  assert.equal(sinMotivo.status, 400);
  const an = await s.manif.post('/api/rndc/anular-lote', { clave: CLAVE_RNDC, viajes: [c, d], documento: 'ambos', motivo: 'V', motivoRemesa: 'D', observaciones: 'Cambio de vehiculo' });
  assert.deepEqual(an.body.map(x => x.ok), [true, true], JSON.stringify(an.body));
  for (const id of [c, d]) {
    const x = (await s.manif.get(`/api/viajes/${id}`)).body;
    assert.deepEqual([x.remesa.estado, x.manifiesto.estado], ['anulado', 'anulado']);
  }
  // Manifiesto suspendido: solo se envía su cumplido; la remesa sigue sin cumplir (CMA190)
  const e = await nuevo('ABC123'); const suspender = (m) => s.manif.post(`/api/rndc/viajes/${e}/cumplir`, { clave: CLAVE_RNDC, manifiesto: { tipo: 'S', fechaEntregaDocumentos: new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10), ...m } });
  assert.equal((await suspender({ motivoSuspension: 'V' })).status, 422, 'falta la consecuencia');
  const su = await suspender({ motivoSuspension: 'V', consecuencia: 'T' });
  assert.equal(su.body.cumplidoManifiesto?.estado, 'aceptado', JSON.stringify(su.body));
  assert.equal(su.body.cumplidoRemesa, null);
});

test('RNDC: anulación de manifiesto por cambio de conductor y reemplazo', async () => {
  const r = await s.manif.post(`/api/rndc/viajes/${s.viaje2}/anular`, { clave: CLAVE_RNDC, documento: 'manifiesto', motivo: 'C', observaciones: 'Cambio de conductor' });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  let v = (await s.manif.get(`/api/viajes/${s.viaje2}`)).body;
  assert.equal(v.estado, 'remesa');
  assert.equal(v.manifiestoReemplazado, v.manifiesto.numero);
  // Con documento anulado sale de «Por enviar» y queda en «Anulados»
  const ids = async (q) => (await s.manif.get(`/api/viajes?estado=registrado,remesa&rndc=1&${q}`)).body.viajes.map(x => x._id);
  assert.ok(!(await ids('anulados=0')).includes(s.viaje2));
  assert.ok((await ids('anulados=1')).includes(s.viaje2));
  const nuevo = await s.manif.post(`/api/rndc/viajes/${s.viaje2}/despachar`, { clave: CLAVE_RNDC });
  assert.equal(nuevo.body.manifiesto.estado, 'aceptado', JSON.stringify(nuevo.body));
  assert.equal(nuevo.body.manifiesto.numero, `${v.manifiesto.numero}.`, 'el reemplazo conserva el número con un punto al final');
  const enviado = sim.estado.manifiestos.get(`9001112221|${nuevo.body.manifiesto.numero}`);
  assert.equal(enviado.MANNROMANIFIESTOTRANSBORDO, v.manifiesto.numero);
});

test('RNDC: anular manifiesto y remesa a la vez; el reemplazo conserva los números (R…A y M….)', async () => {
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-07', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const d = (await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(d.manifiesto.estado, 'aceptado', JSON.stringify(d));
  const sinMotivo = await s.manif.post(`/api/rndc/viajes/${v.body._id}/anular`, { clave: CLAVE_RNDC, documento: 'ambos', motivo: 'V', observaciones: 'Cambio de vehiculo' });
  assert.equal(sinMotivo.status, 400);
  const r = await s.manif.post(`/api/rndc/viajes/${v.body._id}/anular`, { clave: CLAVE_RNDC, documento: 'ambos', motivo: 'V', motivoRemesa: 'D', observaciones: 'Cambio de vehiculo' });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  let x = (await s.manif.get(`/api/viajes/${v.body._id}`)).body;
  assert.equal(x.estado, 'registrado');
  assert.equal(x.remesa.estado, 'anulado');
  assert.equal(x.manifiesto.estado, 'anulado');
  // Hora exacta de la anulación (se muestra debajo de la fecha en las listas)
  assert.ok(Math.abs(new Date(x.manifiesto.anuladoEn) - Date.now()) < 60000, 'guarda la hora de anulación del manifiesto');
  assert.ok(x.remesa.anuladoEn, 'guarda la hora de anulación de la remesa');
  // Las anulaciones viejas sin hora la toman de la transacción del RNDC, sin tocar la fecha de modificación
  const { completarHorasAnulacion } = await import('../src/services/rndc/horasAnulacion.js');
  const antes = (await M.Viaje.findOne({ empresa: s.empresaA, _id: v.body._id }).lean()).updatedAt;
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: v.body._id }, { $set: { 'manifiesto.anuladoEn': null } }, { timestamps: false });
  assert.ok(await completarHorasAnulacion(s.empresaA) >= 1);
  const y = await M.Viaje.findOne({ empresa: s.empresaA, _id: v.body._id }).lean();
  assert.ok(y.manifiesto.anuladoEn, 'completa la hora desde la transacción');
  assert.equal(String(y.updatedAt), String(antes));
  const previa = (await s.manif.get(`/api/rndc/viajes/${v.body._id}/vista-previa`)).body;
  assert.deepEqual(previa.reemplazo, { remesa: `${d.remesa.numero}A`, manifiesto: `${d.manifiesto.numero}.` });
  // Un intento de reemplazo rechazado no cambia la regla: sigue en «Anulados» y el nuevo vuelve a ser R…A y M….
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: v.body._id }, { $set: {
    remesa: { numero: `${d.remesa.numero}A`, estado: 'rechazado', mensaje: 'Error de prueba' },
    manifiesto: { numero: `${d.manifiesto.numero}.`, estado: '', mensaje: '' } } });
  const enAnulados = (await s.manif.get('/api/viajes?estado=registrado,remesa&anulados=1&historico=0&rndc=1')).body.viajes.map(y => y._id);
  assert.ok(enAnulados.includes(v.body._id), 'sigue en la pestaña Anulados');
  const previa2 = (await s.manif.get(`/api/rndc/viajes/${v.body._id}/vista-previa`)).body;
  assert.deepEqual(previa2.reemplazo, { remesa: `${d.remesa.numero}A`, manifiesto: `${d.manifiesto.numero}.` });
  const nuevo = (await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(nuevo.remesa.numero, `${d.remesa.numero}A`);
  assert.equal(nuevo.manifiesto.numero, `${d.manifiesto.numero}.`);
  assert.equal(nuevo.manifiesto.estado, 'aceptado', JSON.stringify(nuevo));
  assert.equal((await M.Viaje.findOne({ empresa: s.empresaA, _id: v.body._id }).lean()).anuladoBase.manifiesto, '', 'aceptado el reemplazo, sale de Anulados');
  // Se anula también el reemplazo: la remesa pasa a «a» minúscula y el manifiesto a «..», aunque quede un número escrito a mano
  assert.equal((await s.manif.post(`/api/rndc/viajes/${v.body._id}/anular`, { clave: CLAVE_RNDC, documento: 'ambos', motivo: 'V', motivoRemesa: 'D', observaciones: 'Otro cambio' })).body.ok, true);
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: v.body._id }, { $set: { 'numerosManuales.remesa': d.remesa.numero } });
  const segundo = { remesa: `${d.remesa.numero}a`, manifiesto: `${d.manifiesto.numero}..` };
  assert.deepEqual((await s.manif.get(`/api/rndc/viajes/${v.body._id}/vista-previa`)).body.reemplazo, segundo);
  const tercero = (await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(tercero.manifiesto.estado, 'aceptado', JSON.stringify(tercero));
  assert.deepEqual({ remesa: tercero.remesa.numero, manifiesto: tercero.manifiesto.numero }, segundo);
  // Marca escrita a mano: se respeta la minúscula; un número distinto del anulado no se acepta
  assert.equal((await s.manif.post(`/api/rndc/viajes/${v.body._id}/anular`, { clave: CLAVE_RNDC, documento: 'ambos', motivo: 'V', motivoRemesa: 'D', observaciones: 'Otro cambio' })).body.ok, true);
  assert.equal((await s.manif.put(`/api/rndc/viajes/${v.body._id}/datos`, { numeroRemesa: 'R999999' })).status, 400);
  const g = await s.manif.put(`/api/rndc/viajes/${v.body._id}/datos`, { numeroRemesa: `${d.remesa.numero.toLowerCase()}b` });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  const cuarto = (await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.deepEqual({ remesa: cuarto.remesa.numero, manifiesto: cuarto.manifiesto.numero }, { remesa: `${d.remesa.numero}b`, manifiesto: `${d.manifiesto.numero}...` });
});

test('RNDC: remesa ya anulada en el RNDC (ANR010) queda anulada en la plataforma; el rechazo de la anulación no se muestra como el del manifiesto', async () => {
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-07', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const d = (await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(d.manifiesto.estado, 'aceptado', JSON.stringify(d));
  assert.equal((await s.manif.post(`/api/rndc/viajes/${v.body._id}/anular`, { clave: CLAVE_RNDC, documento: 'ambos', motivo: 'V', motivoRemesa: 'D', observaciones: 'Prueba' })).body.ok, true);
  // La plataforma no se enteró: la remesa sigue «aceptada» y el manifiesto rechazado (como el viaje 2644)
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: v.body._id }, { $set: { estado: 'remesa', 'remesa.estado': 'aceptado',
    manifiesto: { numero: d.manifiesto.numero, estado: 'rechazado', mensaje: 'Error MAN245: La licencia de conducción del Conductor se encuentra vencida.' } } });
  const r = (await s.manif.post(`/api/rndc/viajes/${v.body._id}/anular`, { clave: CLAVE_RNDC, documento: 'remesa', motivo: 'D', observaciones: 'Prueba' })).body;
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.yaAnulado, true);
  const x = (await M.Viaje.findOne({ empresa: s.empresaA, _id: v.body._id }).lean());
  assert.equal(x.remesa.estado, 'anulado');
  assert.equal(x.estado, 'registrado');
  assert.match(x.remesa.mensaje, /Ya estaba anulado en el RNDC \(radicado 3375837\)/);
  const previa = (await s.manif.get(`/api/rndc/viajes/${v.body._id}/vista-previa`)).body;
  assert.ok(!previa.ultimoError || [3, 4].includes(Number(previa.ultimoError.proceso)), JSON.stringify(previa.ultimoError));
});

test('RNDC: MAN276 (exige FOPAT) marca el vehículo y el reenvío ya la lleva', async () => {
  const emp = { _id: s.empresaA }; const veh = { empresa: s.empresaA, _id: s.vehiculo };
  const antes = !!(await M.Empresa.findOne(emp).lean()).rndc?.aplicarFopat;
  await M.Empresa.updateOne(emp, { $set: { 'rndc.aplicarFopat': true } });
  sim.estado.exigeFopat.add('ABC123');
  const v = await s.reportero.post('/api/viajes', { fecha: '2026-11-08', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const uno = (await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(uno.manifiesto.estado, 'rechazado', JSON.stringify(uno));
  assert.match(uno.manifiesto.mensaje, /MAN276.*ya marcó el vehículo ABC123/);
  const dos = (await s.manif.post(`/api/rndc/viajes/${v.body._id}/despachar`, { clave: CLAVE_RNDC })).body;
  assert.equal(dos.manifiesto.estado, 'aceptado', JSON.stringify(dos));
  const flete = (await M.Viaje.findOne({ empresa: s.empresaA, _id: v.body._id }).lean()).flete;
  assert.equal(sim.estado.manifiestos.get(`9001112221|${dos.manifiesto.numero}`).RETENCIONFOPAT, String(Math.round(flete * 0.001)));
  sim.estado.exigeFopat.clear();
  await M.Vehiculo.updateOne(veh, { $set: { aplicaFopat: false } });
  await M.Empresa.updateOne(emp, { $set: { 'rndc.aplicarFopat': antes } });
});

test('RNDC: cumplido de remesa y manifiesto', async () => {
  const url = `/api/rndc/viajes/${s.viaje}`; const enRndc = sim.estado.cumplidos.size;
  const pr = await s.manif.get(`${url}/propuesta-cumplido`);
  assert.equal(pr.status, 200, JSON.stringify(pr.body));
  assert.ok(pr.body.tiempos.entradaCargue.hora && pr.body.tiempos.entrada.hora);
  assert.equal((await s.reportero.get(`${url}/propuesta-cumplido`)).status, 403);
  // Sin la entrada al cargue o con un adicional sin motivo no se envía nada (ni la remesa)
  const falta = await s.manif.post(`${url}/cumplir`, { clave: CLAVE_RNDC,
    remesa: { cantidadEntregada: 5000, llegada: { fecha: '2026-10-11', hora: '08:00' }, entrada: { fecha: '2026-10-11', hora: '08:30' }, salida: { fecha: '2026-10-11', hora: '10:00' } },
    manifiesto: { fechaEntregaDocumentos: '2026-10-12', adicionalFlete: 1000 } });
  assert.equal(falta.status, 422);
  assert.match(falta.body.detalles.join(' '), /entrada al cargue.*motivo del valor adicional/s);
  assert.equal(sim.estado.cumplidos.size, enRndc, 'no se envió nada');
  const r = await s.manif.post(`/api/rndc/viajes/${s.viaje}/cumplir`, {
    clave: CLAVE_RNDC,
    remesa: { tipo: 'C', cantidadEntregada: 5000, llegadaCargue: { fecha: '2026-10-11', hora: '5:00' }, entradaCargue: { fecha: '2026-10-11', hora: '05:30' }, salidaCargue: { fecha: '2026-10-11', hora: '06:00' }, llegada: { fecha: '2026-10-11', hora: '08:00' }, entrada: { fecha: '2026-10-11', hora: '08:30' }, salida: { fecha: '2026-10-11', hora: '10:00' } },
    manifiesto: { tipo: 'C', fechaEntregaDocumentos: new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10) },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.cumplidoRemesa.estado, 'aceptado');
  assert.equal(r.body.cumplidoManifiesto.estado, 'aceptado');
  const cr = sim.estado.datosCumplido.get(`CR|9001112221|${r.body.cumplidoRemesa.numero}`);
  assert.equal(cr.FECHAENTRADACARGUE, '11/10/2026'); assert.equal(cr.HORALLEGADACARGUEREMESA, '05:00');
  assert.equal((await s.manif.get(`/api/viajes/${s.viaje}`)).body.estado, 'cumplido');
});

test('Liquidación de fletes: cálculo, guardado, sin doble cobro y descargas', async () => {
  const calc = await s.conta.post('/api/liquidaciones/calcular', { cliente: s.cliente, desde: '2026-10-01', hasta: '2026-10-31' });
  assert.equal(calc.status, 200, JSON.stringify(calc.body));
  assert.equal(calc.body.totales.viajes, 2);
  // Viaje 1 con auxiliar: 2.000.000 + 50.000 cobrado; 1.500.000 + 40.000 pagado
  const l1 = calc.body.lineas.find(l => l.numero === 1);
  assert.equal(l1.totalCobrado, 2050000);
  assert.equal(l1.utilidad, 2050000 - 1540000);
  const g = await s.conta.post('/api/liquidaciones', { cliente: s.cliente, desde: '2026-10-01', hasta: '2026-10-31' });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  s.liq = g.body._id;
  assert.equal((await s.conta.post('/api/liquidaciones', { cliente: s.cliente, desde: '2026-10-01', hasta: '2026-10-31' })).status, 400);
  assert.equal((await s.manif.put(`/api/viajes/${s.viaje}`, { observaciones: 'x' })).status, 409, 'viaje liquidado no se edita');
  const xlsx = await s.conta.get(`/api/reportes/liquidacion/${s.liq}.xlsx`);
  assert.equal(xlsx.status, 200);
  const pdf = await s.conta.get(`/api/reportes/liquidacion/${s.liq}.pdf`);
  assert.equal(pdf.status, 200);
  assert.equal((await s.adminB.get(`/api/reportes/liquidacion/${s.liq}.pdf`)).status, 404);
  assert.equal((await s.reportero.get('/api/liquidaciones')).status, 403);
  // Anular libera los viajes
  await s.conta.put(`/api/liquidaciones/${s.liq}/estado`, { estado: 'anulada' });
  assert.equal((await s.conta.post('/api/liquidaciones/calcular', { cliente: s.cliente, desde: '2026-10-01', hasta: '2026-10-31' })).body.totales.viajes, 2);
});

test('Bitácora en Excel y PDF', async () => {
  const x = await s.manif.get('/api/reportes/bitacora.xlsx?desde=2026-10-01&hasta=2026-10-31');
  assert.equal(x.status, 200);
  assert.match(x.headers['content-type'], /spreadsheetml/);
  const p = await s.manif.get('/api/reportes/bitacora.pdf?desde=2026-10-01&hasta=2026-10-31');
  assert.equal(p.status, 200);
});

test('Seguridad de sesión: desactivar usuario invalida su token y bloqueo por intentos', async () => {
  const lista = (await s.adminA.get('/api/usuarios')).body;
  const rep = lista.find(u => u.email === 'reportero@a.test');
  await s.adminA.put(`/api/usuarios/${rep._id}`, { activo: false });
  assert.equal((await s.reportero.get('/api/viajes')).status, 401);
  for (let i = 0; i < 5; i++) await api().post('/api/auth/login').send({ email: 'conta@a.test', password: 'Incorrecta123' });
  const r = await api().post('/api/auth/login').send({ email: 'conta@a.test', password: CLAVE });
  assert.equal(r.status, 423, 'bloqueado tras 5 intentos fallidos');
  // Desactivar la empresa corta el acceso de sus usuarios
  await s.sa.put(`/api/admin/empresas/${s.empresaB}`, { activa: false });
  assert.equal((await s.adminB.get('/api/viajes')).status, 403);
});

test('Auditoría registra acciones globales y de empresa por separado', async () => {
  const global = await s.sa.get('/api/admin/auditoria?empresa=global');
  assert.ok(global.body.some(a => a.accion === 'crear_empresa'));
  assert.ok(global.body.every(a => a.empresa === null));
  const deA = await s.adminA.get('/api/reportes/auditoria');
  assert.ok(deA.body.some(a => a.accion === 'rndc_despachar'));
  assert.ok(deA.body.every(a => String(a.empresa) === String(s.empresaA)));
});

// ═══════════ Módulos de gestión de la plantilla ═══════════
test('Gestión: documentos vencidos no dejan registrar el viaje', async () => {
  const veh = await s.manif.post('/api/maestros/vehiculos', { placa: 'VEN111', configuracion: '50', configuracionNombre: '2', marca: '1', modelo: 2015, pesoVacio: 4000,
    soat: { numero: 'S9', vence: '2020-01-01', aseguradoraNit: '8600284155' }, propietario: { tipoId: 'C', numId: '12345678' }, tenedor: { tipoId: 'C', numId: '12345678' } });
  assert.equal(veh.status, 201, JSON.stringify(veh.body));
  const doc = (await s.manif.get(`/api/gestion/documentos?placa=VEN111&conductor=${s.conductor}`)).body;
  assert.ok(doc.vencidos.some(x => /SOAT de VEN111/.test(x)), JSON.stringify(doc));
  const v = await s.manif.post('/api/viajes', { fecha: '2026-11-12', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'VEN111', conductor: s.conductor });
  assert.equal(v.status, 422);
  assert.ok(v.body.detalles.some(x => /SOAT/.test(x)));
});

test('Gestión: préstamo, liquidación del conductor con descuento y contabilidad', async () => {
  // Préstamo de la plantilla: 279.980 al 0,1 % mensual en 1 cuota quincenal = 280.120
  const sim1 = (await s.conta.post('/api/gestion/prestamos/simular', { capital: 279980, tasaMensual: 0.1, nCuotas: 1, primeraCuota: '2026-11-15' })).body;
  assert.equal(sim1.valorCuota, 280120);
  const p = await s.conta.post('/api/gestion/prestamos', { conductor: s.conductor, placa: 'ABC123', concepto: 'Faltante de entregas', capital: 279980, tasaMensual: 0.1, nCuotas: 1, primeraCuota: '2026-11-15' });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  assert.equal(p.body.numero, 'PR-0001');
  assert.equal(p.body.cuotas[0].interes, 140);
  // Plan quincenal: 15 y último día del mes
  const p3 = (await s.conta.post('/api/gestion/prestamos/simular', { capital: 300000, tasaMensual: 2, nCuotas: 3, primeraCuota: '2026-11-15' })).body;
  assert.deepEqual(p3.cuotas.map(c => new Date(c.fecha).toISOString().slice(0, 10)), ['2026-11-15', '2026-11-30', '2026-12-15']);
  assert.equal(p3.cuotas.reduce((a, c) => a + c.capital, 0), 300000);
  // Viajes del conductor y su liquidación
  const v1 = await s.manif.post('/api/viajes', { fecha: '2026-11-12', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor, flete: 1000000, anticipo: 300000 });
  assert.equal(v1.status, 201, JSON.stringify(v1.body));
  const c = (await s.conta.post('/api/gestion/liq-conductores/calcular', { desde: '2026-11-12', hasta: '2026-11-30', placa: 'ABC123' })).body;
  const linea = c.lineas.find(l => String(l.viaje) === String(v1.body._id));
  assert.deepEqual([linea.flete, linea.anticipo, linea.retefuente, linea.fopat, linea.saldo], [1000000, 300000, 10000, 0, 690000]);
  assert.equal(c.prestamos['12345678'].total, 280120);
  const lq = await s.conta.post('/api/gestion/liq-conductores', { viajes: [v1.body._id], desde: '2026-11-12', hasta: '2026-11-30' });
  assert.equal(lq.status, 201, JSON.stringify(lq.body));
  const L = lq.body.liquidacion;
  assert.deepEqual([L.descuentoPrestamos, L.interesPrestamos, L.neto], [280120, 140, 690000 - 280120]);
  assert.equal((await s.conta.get('/api/gestion/prestamos')).body.find(x => x.numero === 'PR-0001').estado, 'PAGADO');
  // El viaje liquidado ya no se modifica
  assert.equal((await s.manif.put(`/api/viajes/${v1.body._id}`, { observaciones: 'x' })).status, 409);
  const pdf = await s.conta.get(`/api/gestion/liq-conductores/${L.numero}/pdf`);
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  // Factura al cliente, cobro y pago al conductor
  const f = await s.conta.post('/api/gestion/contabilidad/facturas', { cliente: s.cliente, desde: '2026-11-12', hasta: '2026-11-12', retefuentePct: 1 });
  assert.equal(f.status, 201, JSON.stringify(f.body));
  assert.equal(f.body.neto, f.body.total - f.body.retefuente);
  // Facturas por páginas desde la base, con búsqueda por número
  const fp = (await s.conta.get(`/api/gestion/contabilidad/facturas?pagina=1&limite=5&buscar=${f.body.numero}`)).body;
  assert.ok(fp.total >= 1 && fp.items.some((x) => x.numero === f.body.numero), JSON.stringify(fp).slice(0, 200));
  assert.equal((await s.conta.get('/api/gestion/contabilidad/facturas?pagina=1&limite=5&buscar=zzz-no-existe')).body.total, 0);
  assert.ok(Array.isArray((await s.conta.get('/api/gestion/contabilidad/facturas')).body), 'sin página, la lista de siempre');
  assert.equal((await s.conta.post('/api/gestion/contabilidad/cobros', { factura: f.body.numero })).status, 200);
  // Sin el manifiesto cumplido en el RNDC no se paga; cumplido, sí
  assert.equal((await s.conta.post('/api/gestion/contabilidad/pagos', { liquidacion: L.numero })).status, 422);
  await mongoose.connection.collection('viajes').updateOne({ _id: new mongoose.Types.ObjectId(String(v1.body._id)) }, { $set: { estado: 'cumplido' } });
  assert.equal((await s.conta.post('/api/gestion/contabilidad/pagos', { liquidacion: L.numero })).status, 200);
  assert.equal((await s.conta.get('/api/gestion/contabilidad/informes/cxp')).body.filas.length, 0, 'liquidación pagada');
  // Partida doble: activos = pasivos + patrimonio + resultado
  const b = (await s.conta.get('/api/gestion/contabilidad/informes/balance?hasta=2026-12-31')).body.datos;
  assert.equal(b.totalActivos, b.totalPasivos + b.totalPatrimonio + b.resultadoEjercicio);
  const diario = (await s.conta.get('/api/gestion/contabilidad/asientos?desde=2026-01-01&hasta=2026-12-31')).body;
  for (const a of diario) assert.equal(a.lineas.reduce((x, l) => x + l.debito, 0), a.lineas.reduce((x, l) => x + l.credito, 0), `asiento ${a.numero} cuadra`);
  // Cuenta inexistente: se rechaza
  assert.equal((await s.conta.post('/api/gestion/contabilidad/asientos', { fecha: '2026-11-20', debito: '9999', credito: '1110', valor: 10, concepto: 'Prueba' })).status, 400);
  assert.equal((await s.manif.post('/api/gestion/prestamos', {})).status, 403);
});

test('Gestión: relaciones, soporte interno MC/RC y remesas Dulces', async () => {
  const pago = (await s.conta.get('/api/gestion/relaciones/pago-conductores?desde=2026-11-01&hasta=2026-11-30')).body;
  assert.ok(pago.filas.some(x => x.cedula === '12345678'));
  for (const k of ['anticipo', 'retefuente', 'fopat', 'prestamos', 'saldo']) assert.equal(typeof pago.totales[k], 'number', k);
  assert.equal(pago.totales.saldo, pago.filas.reduce((a, x) => a + x.saldo, 0));
  const fx = pago.filas.find(x => x.cedula === '12345678');
  assert.ok(fx.retefuente > 0, 'retefuente del conductor');
  assert.ok(fx.saldo <= fx.flete + fx.auxiliar - fx.anticipo - fx.retefuente - fx.fopat - fx.prestamos + 1, 'saldo con los descuentos');
  assert.equal((await s.conta.get('/api/gestion/relaciones/pago-conductores?desde=2026-11-01&hasta=2026-11-30&formato=pdf')).status, 200);
  const deUna = (await s.conta.get(`/api/gestion/relaciones/pago-conductores?desde=2026-11-01&hasta=2026-11-30&cliente=${s.cliente}`)).body;
  assert.ok(deUna.totales.viajes > 0 && deUna.totales.viajes <= pago.totales.viajes, 'por empresa');
  const sinViajesCli = (await s.conta.get(`/api/gestion/relaciones/pago-conductores?desde=2026-11-01&hasta=2026-11-30&cliente=${'0'.repeat(24)}`)).body;
  assert.equal(sinViajesCli.totales.viajes, 0, "empresa sin viajes");
  // PDF/Excel: formato de la relación de cobro, viaje por viaje con Flete, Retefuente, Anticipo y Saldo
  const bin = (res, cb) => { const d = []; res.on('data', x => d.push(x)); res.on('end', () => cb(null, Buffer.concat(d))); };
  const xp = await s.conta.get(`/api/gestion/relaciones/pago-conductores?desde=2026-11-01&hasta=2026-11-30&cliente=${s.cliente}&formato=xlsx`).buffer(true).parse(bin);
  assert.equal(xp.status, 200);
  const ExcelP = (await import('exceljs')).default; const wbp = new ExcelP.Workbook(); await wbp.xlsx.load(xp.body);
  const fp = []; wbp.worksheets[0].eachRow(f => fp.push(f.values.slice(1).map(v => (v && typeof v === 'object' && 'result' in v ? v.result : v))));
  const cabP = fp.find(f => f[0] === 'N°');
  for (const c of ['Flete', 'Retefuente', 'Anticipo', 'Saldo']) assert.ok(cabP.includes(c), c);
  assert.ok(!cabP.includes('Tarifa'), 'sin la columna Tarifa del cobro');
  const totP = fp.find(f => f[0] === 'TOTAL GENERAL');
  assert.equal(totP.at(-1), deUna.totales.saldo, 'el total del saldo cuadra con la pantalla');
  assert.equal((await s.conta.get(`/api/gestion/relaciones/pago-conductores?desde=2026-11-01&hasta=2026-11-30&cliente=${s.cliente}&formato=pdf`)).status, 200);
  const ve = (await s.conta.get(`/api/gestion/relaciones/viajes?agrupar=placa&cliente=${s.cliente}&desde=2026-10-01&hasta=2026-11-30`)).body;
  const orden = ve.filas.map(x => `${x.placa}|${new Date(x.fecha).toISOString()}`);
  assert.deepEqual(orden, [...orden].sort(), 'por placa y fecha');
  assert.equal(ve.grupos.reduce((a, g) => a + g.totales.viajes, 0), ve.filas.length);
  for (const ag of ['general', 'empresa']) assert.equal((await s.conta.get(`/api/gestion/relaciones/viajes?agrupar=${ag}&formato=pdf`)).status, 200);
  assert.equal((await s.conta.get('/api/gestion/relaciones/viajes?agrupar=empresa&formato=xlsx')).status, 200);
  const inf = (await s.conta.get('/api/gestion/relaciones/informe?desde=2026-10-01&hasta=2026-11-30')).body;
  assert.equal(inf.totales.utilidad, inf.filas.reduce((a, x) => a + x.utilidad, 0));
  // Cobrado contra pagado, viaje por viaje: cuadra por fila, por empresa y en el total
  const cp = (await s.conta.get('/api/gestion/relaciones/cobrado-pagado?desde=2026-10-01&hasta=2026-11-30')).body;
  assert.equal(cp.filas.length, inf.totales.viajes); assert.ok(cp.filas.length > 0);
  for (const x of cp.filas) assert.equal(x.queda, x.fleteCobrado - x.fletePagado + x.auxiliarCobrado - x.auxiliarPagado - x.retefuente - x.fopat);
  assert.equal(cp.pct, cp.totales.cobrado ? cp.totales.queda / cp.totales.cobrado : null);
  assert.equal(cp.totales.queda, cp.grupos.reduce((a, g) => a + g.totales.queda, 0));
  for (const f of ['pdf', 'xlsx']) assert.equal((await s.conta.get(`/api/gestion/relaciones/cobrado-pagado?desde=2026-10-01&hasta=2026-11-30&formato=${f}`)).status, 200);
  // Registro masivo: salta domingos y festivos (lunes 16-nov-2026 es festivo)
  const base = { cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Pasto urbano', placa: 'ABC123', conductor: s.conductor, desde: '2026-11-14', hasta: '2026-11-18', incluirSabados: false };
  const pv = (await s.manif.post('/api/gestion/relaciones/masivo/previa', base)).body;
  assert.deepEqual(pv.dias.map(x => x.motivo.split(':')[0]), ['sábado excluido', 'domingo', 'festivo', '', '']);
  const ms = await s.manif.post('/api/gestion/relaciones/masivo', base);
  assert.equal(ms.status, 201, JSON.stringify(ms.body));
  assert.equal(ms.body.creados.length, 2);
  assert.equal((await s.manif.post('/api/gestion/relaciones/masivo/previa', base)).body.dias.filter(x => x.registrar).length, 0, 'ya tienen viaje');
  assert.equal((await s.conta.get('/api/gestion/relaciones/pago-conductores?formato=xlsx')).status, 200);
  // Soporte interno de un viaje que no va al RNDC
  const v = await s.manif.post('/api/viajes', { fecha: '2026-11-13', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Pasto urbano', placa: 'ABC123', conductor: s.conductor, requiereManifiesto: false });
  const si = await s.manif.post(`/api/gestion/soportes/viajes/${v.body._id}`);
  assert.equal(si.status, 200, JSON.stringify(si.body));
  assert.match(si.body.mc, /^MC1\d{5}$/);
  assert.equal(si.body.rc, si.body.mc.replace('MC', 'RC'));
  assert.match(si.body.codigo, /^[0-9A-F]{16}$/);
  const otra = (await s.manif.post(`/api/gestion/soportes/viajes/${v.body._id}`)).body;
  assert.equal(otra.mc, si.body.mc, 'el número no cambia');
  const pdf = await s.manif.get(`/api/gestion/soportes/viajes/${v.body._id}/pdf`);
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  // Cumplir, anular el cumplido, anular y generar uno nuevo; el QR del anulado ya no es válido
  const vid = v.body._id;
  const enEstado = async (estado) => (await s.manif.get(`/api/viajes?soporte=1&soporteEstado=${estado}&limite=200`)).body.viajes.some(x => x._id === vid);
  assert.ok(await enEstado('vigente'));
  // Con el soporte vigente no se modifica nada por ningún camino: viaje, varios a la vez, relación, fecha ni seguro
  const bloq = await s.adminA.put(`/api/viajes/${vid}`, { tarifa: 1 });
  assert.equal(bloq.status, 409); assert.match(bloq.body.error, new RegExp(`soporte interno ${si.body.mc} vigente`));
  const mas = (await s.adminA.post('/api/viajes/masivo', { ids: [vid], accion: 'observaciones', valores: { modo: 'reemplazar', texto: 'x' }, simular: false })).body;
  assert.equal(mas.aplicados.length, 0); assert.match(mas.omitidos[0].motivo, /soporte interno/);
  assert.equal((await s.adminA.put(`/api/gestion/relaciones-cobro/viaje/${vid}`, { planilla: 'P1' })).status, 409);
  const masAux = (await s.adminA.post('/api/viajes/masivo', { ids: [vid], accion: 'auxiliar', valores: { dias: 1 }, simular: false })).body;
  assert.equal(masAux.aplicados.length, 1, JSON.stringify(masAux));
  assert.equal((await s.adminA.put(`/api/gestion/relaciones-cobro/viaje/${vid}`, { conAuxiliar: false, diasAuxiliar: 0 })).status, 200, 'los días de auxiliar sí');
  assert.match((await s.adminA.get(`/api/gestion/relaciones-cobro/viaje/${vid}`)).body.viaje.bloqueo, /soporte interno/);
  assert.equal((await s.adminA.put(`/api/gestion/relaciones-cobro/viaje/${vid}/fecha`, { fecha: '2026-11-12' })).status, 409);
  assert.equal((await s.adminA.put(`/api/rndc/viajes/${vid}/datos`, { observaciones: 'x' })).status, 409);
  assert.equal((await s.adminA.post(`/api/viajes/${vid}/seguro`, { marcado: false })).status, 409);
  // Si un dato cambiara por fuera de la edición, el PDF sale con los datos nuevos y el anterior se conserva
  const { soporteExpedido } = await import('../src/services/documentos/expedidos.js');
  const { versiones } = await import('../src/services/documentos/guardados.js');
  const emp = await M.Empresa.findById(s.empresaA).lean();
  const antesEd = await soporteExpedido(emp, vid);
  assert.equal((await soporteExpedido(emp, vid)).version, antesEd.version, 'sin cambios se entrega el mismo archivo');
  const vAntes = await M.Viaje.findOne({ empresa: s.empresaA, _id: vid }).lean();
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: vid }, { $set: { flete: vAntes.flete + 12345 } });
  const trasEd = await soporteExpedido(emp, vid);
  assert.equal(trasEd.nuevo, true, 'se genera con los datos editados');
  assert.equal(trasEd.nombre, antesEd.nombre, 'mismo número');
  assert.ok(!trasEd.buffer.equals(antesEd.buffer));
  assert.equal((await versiones(s.empresaA, 'soporte', vid)).length, 2, 'la versión anterior se conserva');
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: vid }, { $set: { flete: vAntes.flete } });
  const cu = await s.manif.post(`/api/gestion/soportes/viajes/${vid}/cumplir`, { llegada: '2026-11-14', cantidad: 800, observaciones: 'Entregado' });
  assert.equal(cu.status, 200, JSON.stringify(cu.body));
  assert.equal(cu.body.estado, 'cumplido');
  assert.ok(await enEstado('cumplido'));
  assert.equal((await s.manif.post(`/api/gestion/soportes/viajes/${vid}/cumplir`, {})).status, 409, 'no se cumple dos veces');
  assert.equal((await s.manif.post(`/api/gestion/soportes/viajes/${vid}/anular`, { motivo: 'x' })).status, 400, 'el motivo es obligatorio');
  assert.equal((await s.manif.post(`/api/gestion/soportes/viajes/${vid}/anular`, { motivo: 'Se cumplió por error', soloCumplido: true })).body.estado, '');
  assert.ok(await enEstado('vigente'));
  const an = await s.manif.post(`/api/gestion/soportes/viajes/${vid}/anular`, { motivo: 'Placa equivocada' });
  assert.equal(an.body.estado, 'anulado');
  assert.equal((await s.manif.post(`/api/gestion/soportes/viajes/${vid}/cumplir`, {})).status, 409, 'anulado no se cumple');
  const verAnulado = (await api().get(`/api/publico/soportes/${si.body.codigo}`)).body;
  assert.equal(verAnulado.valido, false); assert.match(verAnulado.motivo, /anulado/);
  // Anulado: ya se puede editar; el PDF anulado conserva los datos que tenía y el nuevo soporte sale con los corregidos
  const pdfAnulado = await soporteExpedido(emp, vid);
  assert.equal(pdfAnulado.nuevo, false, 'el anulado se guardó al anular');
  const edit = await s.adminA.put(`/api/viajes/${vid}`, { flete: vAntes.flete + 5000 });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.ok((await soporteExpedido(emp, vid)).buffer.equals(pdfAnulado.buffer), 'el anulado no cambia');
  const nuevo = (await s.manif.post(`/api/gestion/soportes/viajes/${vid}`, { reemplazar: true })).body;
  assert.equal((await s.adminA.put(`/api/viajes/${vid}`, { flete: vAntes.flete })).status, 409, 'con el nuevo vigente se bloquea otra vez');
  assert.notEqual(nuevo.mc, si.body.mc, 'se numera un soporte nuevo');
  assert.equal(nuevo.estado, '');
  const verViejo = (await api().get(`/api/publico/soportes/${si.body.codigo}`)).body;
  assert.equal(verViejo.valido, false); assert.match(verViejo.motivo, new RegExp(`reemplazado por el ${nuevo.mc}`));
  assert.equal((await api().get(`/api/publico/soportes/${nuevo.codigo}`)).body.valido, true);
  // Remesas: importar la base y generar las remesas
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('BASE');
  ws.addRow(['VPL', 'FECHA', 'ZONA', 'PESO', 'MANIFIESTO', 'CONDUCTOR', 'PLACA', 'REMESA', 'COSTO']);
  ws.addRow([5501, new Date('2026-11-10'), 'Ipiales', 1200, 'M1', 'PEDRO PEREZ', 'ABC123', 'RD-1', 450000]);
  ws.addRow([5502, new Date('2026-11-10'), 'Tuquerres', 900, 'M2', 'PEDRO PEREZ GOMEZ', 'ABC123', 'RD-2', 380000]);
  const token = await login('manif@a.test');
  // Fase 12: la base es de un cliente y las remesas salen del consecutivo de la empresa
  const imp = await api().post(`/api/gestion/remesas/importar?cliente=${s.cliente}`).set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/octet-stream').send(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(imp.status, 200, JSON.stringify(imp.body));
  assert.equal(imp.body.nuevos, 2);
  const pendientes = (await s.manif.get(`/api/gestion/remesas?cliente=${s.cliente}&estado=pendientes`)).body;
  assert.equal(pendientes.length, 2);
  assert.notEqual(pendientes[0].remesa, pendientes[1].remesa, 'cada viaje con su número');
  const rp = await s.manif.post('/api/gestion/remesas/pdf', { ids: pendientes.map(x => x._id) });
  assert.equal(rp.headers['content-type'], 'application/pdf');
  assert.equal((await s.manif.get(`/api/gestion/remesas?cliente=${s.cliente}&estado=pendientes`)).body.length, 0, 'quedan marcadas como impresas');
  assert.equal((await s.manif.get('/api/gestion/remesas/formato')).status, 200, 'el formato se consulta (sin choque de campos en MongoDB)');
});

test('Gestión: cierre de mes bloquea registrar y modificar ese mes', async () => {
  assert.equal((await s.conta.post('/api/gestion/cierres', { mes: '2026-09' })).status, 403, 'solo el administrador cierra');
  const r1 = await s.adminA.post('/api/gestion/cierres', { mes: '2026-09' });
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  const v = await s.manif.post('/api/viajes', { fecha: '2026-09-15', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  assert.equal(v.status, 409);
  assert.match(v.body.error, /cerrado/);
  assert.equal((await s.conta.post('/api/gestion/contabilidad/asientos', { fecha: '2026-09-20', debito: '5195', credito: '1110', valor: 1000, concepto: 'Prueba' })).status, 409);
  assert.equal((await s.adminA.post('/api/gestion/cierres', { mes: '2099-01' })).status, 409, 'no se cierra un mes futuro');
  assert.equal((await s.adminA.post('/api/gestion/cierres/2026-09/reabrir')).status, 200);
  assert.equal((await s.manif.post('/api/viajes', { fecha: '2026-09-15', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor })).status, 201);
});

test('Rastreo Sur Track: habilitar, traer vehículos sin duplicar, activar, ver en vivo, recorrido y finalizar', async () => {
  const adm = s.adminA;
  assert.equal((await adm.get('/api/rastreo/estado')).body.habilitado, false);
  assert.equal((await adm.post('/api/rastreo/viajes/' + '0'.repeat(24) + '/activar')).status, 403, 'sin habilitar no se activa');
  assert.equal((await adm.put('/api/rastreo/configuracion', { surTrack: true, velocidadMaxima: 80, minutosSinSenal: 10 })).status, 200);
  assert.equal((await adm.get('/api/rastreo/estado')).body.habilitado, true);
  // Vehículos: ABC123 ya existe (se vincula), XYZ987 se crea; el de sin placa se omite
  const plan = (await adm.get('/api/rastreo/vehiculos/plan')).body;
  assert.deepEqual(plan.items.map(x => `${x.placa}:${x.vehiculo}`).sort(), ['ABC123:vincular', 'XYZ987:crear']);
  assert.equal(plan.sinPlaca.length, 1);
  const sinc = (await adm.post('/api/rastreo/vehiculos/sincronizar')).body;
  assert.equal(sinc.vehiculosCreados, 1); assert.equal(sinc.vehiculosVinculados, 1);
  const otra = (await adm.post('/api/rastreo/vehiculos/sincronizar')).body;
  assert.deepEqual(otra, { vehiculosCreados: 0, vehiculosVinculados: 0, conductoresCreados: 0 }, 'la segunda vez no duplica');
  const ana = await M.Tercero.findOne({ empresa: (await M.Empresa.findOne({ nit: '900111222' }))._id, numId: '55667788' }).lean();
  assert.equal(ana.nombres, 'ANA'); assert.equal(ana.apellido1, 'RUIZ');
  // Registrar un viaje con «Rastrear este viaje»
  const nuevo = (placa, rastrear) => adm.post('/api/viajes', { fecha: '2026-11-20', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Pasto urbano',
    placa, conductor: s.conductor, requiereManifiesto: false, rastrear });
  const v = await nuevo('ABC123', true);
  assert.equal(v.status, 201, JSON.stringify(v.body));
  assert.equal(v.body.errorRastreo, '');
  assert.equal(v.body.rastreo.activo, true); assert.equal(v.body.rastreo.estado, 'esperando');
  assert.match(v.body.rastreo.codigoExterno, /^V-\d+$/, 'el conductor no ve marcas de la plataforma');
  await adm.post(`/api/rastreo/viajes/${v.body._id}/activar`);
  assert.equal(surTrack.viajes.size, 1, 'activar dos veces no duplica');
  let vivo = (await adm.get('/api/rastreo/en-vivo')).body;
  assert.equal(vivo.viajes[0].estado, 'esperando');
  const ext = v.body.rastreo.externoId;
  surTrack.viajes.get(ext).estado = 'aceptado';
  surTrack.activos = [{ viajeId: ext, lat: 1.21, lng: -77.28, velocidad: 25, rumbo: 90, hora: new Date().toISOString() },
    { viajeId: 'f'.repeat(24), codigo: 'N-1', chofer: 'Otro', lat: 1, lng: -77, velocidad: 0, hora: new Date().toISOString() }];
  const { limpiarCache } = await import('../src/services/rastreo/surtrack.js');
  limpiarCache();
  vivo = (await adm.get('/api/rastreo/en-vivo')).body;
  assert.equal(vivo.viajes[0].estado, 'en_ruta');
  assert.equal(vivo.viajes[0].ultima.velocidad, 90, 'm/s → km/h');
  assert.ok(vivo.viajes[0].alertas.some(a => a.startsWith('Exceso de velocidad')));
  assert.equal(vivo.externos.length, 1, 'rastreo de Cooespatrans sin enlazar');
  assert.equal((await s.adminB.get('/api/rastreo/en-vivo')).status, 403, 'otra empresa no lo ve');
  const rec = (await adm.get(`/api/rastreo/viajes/${v.body._id}/recorrido`)).body;
  assert.equal(rec.puntos.length, 2); assert.ok(rec.resumen.km > 1 && rec.resumen.km < 1.2, String(rec.resumen.km));
  // Enlazar un viaje propio con un rastreo que viene de Cooespatrans
  const v2 = await nuevo('XYZ987', false);
  surTrack.viajes.set('f'.repeat(24), { viajeId: 'f'.repeat(24), codigo: 'N-1', estado: 'aceptado' });
  const enl = await adm.post(`/api/rastreo/viajes/${v2.body._id}/enlazar`, { externoId: 'f'.repeat(24) });
  assert.equal(enl.status, 200, JSON.stringify(enl.body)); assert.equal(enl.body.origen, 'cooespatrans');
  assert.equal((await adm.post(`/api/rastreo/viajes/${v.body._id}/enlazar`, { externoId: 'f'.repeat(24) })).status, 409);
  // Finalizar: lo creado aquí se cierra en Sur Track; lo enlazado no se toca allá
  assert.equal((await adm.post(`/api/rastreo/viajes/${v.body._id}/finalizar`)).body.estado, 'finalizado');
  assert.equal(surTrack.viajes.get(ext).estado, 'completado');
  await adm.post(`/api/rastreo/viajes/${v2.body._id}/finalizar`);
  assert.equal(surTrack.viajes.get('f'.repeat(24)).estado, 'aceptado');
  // Placa que no está en Sur Track: el viaje se registra igual y se avisa
  const v3 = await nuevo('QWE111', true);
  assert.equal(v3.status, 201); assert.match(v3.body.errorRastreo, /no están registrados en Sur Track/);
  assert.equal(v3.body.rastreo?.activo || false, false);
});

test('Rastreo: modalidad solo destino (ruta sugerida) y con clientes (Excel, entregas), historial y recorrido guardado', async () => {
  const adm = s.adminA;
  const nuevo = (placa) => adm.post('/api/viajes', { fecha: '2026-11-21', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Ipiales', placa,
    conductor: s.conductor, requiereManifiesto: false });
  // Solo destino: sin coordenadas se buscan por el nombre; la ruta sugerida sale de la posición actual al destino
  const v1 = (await nuevo('ABC123')).body;
  const a1 = await adm.post(`/api/rastreo/viajes/${v1._id}/activar`, { modalidad: 'destino', destino: { nombre: 'Ipiales' } });
  assert.equal(a1.status, 200, JSON.stringify(a1.body));
  assert.equal(a1.body.modalidad, 'destino'); assert.equal(a1.body.destino.lat, 0.83);
  assert.equal(a1.body.eventos[0].tipo, 'activado');
  const ext1 = a1.body.externoId;
  surTrack.viajes.get(ext1).estado = 'aceptado';
  surTrack.activos = [{ viajeId: ext1, lat: 1.21, lng: -77.28, velocidad: 10, rumbo: 0, hora: new Date().toISOString() }];
  const { limpiarCache } = await import('../src/services/rastreo/surtrack.js');
  limpiarCache();
  const vivo = (await adm.get('/api/rastreo/en-vivo')).body.viajes.find(x => x._id === v1._id);
  assert.equal(vivo.modalidad, 'destino'); assert.equal(vivo.puntoDestino.nombre, 'Ipiales'); assert.equal(vivo.destino, 'Ipiales');
  // Exceso de velocidad que llegó tarde (sin señal): se avisa y queda una sola vez en el registro de seguimiento
  surTrack.activos = [{ viajeId: ext1, lat: 1.21, lng: -77.28, velocidad: 8, velocidadMaxReciente: 26.4, rumbo: 0, hora: new Date().toISOString() }];
  limpiarCache();
  const conExceso = (await adm.get('/api/rastreo/en-vivo')).body.viajes.find(x => x._id === v1._id);
  assert.ok(conExceso.alertas.includes('Exceso de velocidad: 95 km/h'), JSON.stringify(conExceso.alertas));
  limpiarCache(); await adm.get('/api/rastreo/en-vivo');
  const evs = (await adm.get(`/api/rastreo/viajes/${v1._id}/recorrido`)).body.eventos.filter(e => e.tipo === 'exceso');
  assert.equal(evs.length, 1, 'el exceso se registra una vez'); assert.match(evs[0].detalle, /95 km\/h \(límite 80/);
  surTrack.activos = [{ viajeId: ext1, lat: 1.21, lng: -77.28, velocidad: 10, rumbo: 0, hora: new Date().toISOString() }];
  limpiarCache();
  const r1 = (await adm.get(`/api/rastreo/viajes/${v1._id}/recorrido`)).body;
  assert.equal(r1.ruta.length, 3, 'ruta sugerida al destino'); assert.ok(r1.eventos.some(e => e.tipo === 'inicio'));
  // Con clientes: plantilla, importar Excel, activar y ver las entregas del conductor
  const pl = await adm.get('/api/rastreo/clientes/plantilla').buffer(true).parse((res, cb) => { const d = []; res.on('data', c => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
  assert.equal(pl.status, 200);
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('C');
  ws.addRow(['Cliente', 'Dirección', 'Ciudad', 'Teléfono', 'Factura', 'Valor']);
  ws.addRow(['Tienda Uno', 'Calle 1 # 2-3', 'Pasto', '3001112233', 'F-1', '150.000']);
  ws.addRow(['Tienda Dos', 'Cra 4 # 5-6', 'Pasto', '', 'F-2', 80000]);
  ws.addRow(['', '', '', '', '', '']);
  const imp = await adm.post('/api/rastreo/clientes/importar').set('Content-Type', 'application/octet-stream').send(Buffer.from(await wb.xlsx.writeBuffer()));
  assert.equal(imp.status, 200, JSON.stringify(imp.body));
  assert.equal(imp.body.clientes.length, 2); assert.equal(imp.body.clientes[0].valor, 150000); assert.equal(imp.body.clientes[0].factura, 'F-1');
  const v2 = (await nuevo('XYZ987')).body;
  assert.equal((await adm.post(`/api/rastreo/viajes/${v2._id}/activar`, { modalidad: 'clientes', clientes: [] })).status, 400, 'sin clientes no');
  const a2 = await adm.post(`/api/rastreo/viajes/${v2._id}/activar`, { modalidad: 'clientes', clientes: imp.body.clientes });
  assert.equal(a2.status, 200, JSON.stringify(a2.body));
  assert.equal(a2.body.clientes.length, 2); assert.ok(a2.body.clientes.every(c => c.externoId), 'vinculados con Sur Track');
  assert.equal(a2.body.destino?.nombre || '', '', 'con clientes no se guarda destino');
  const st2 = surTrack.viajes.get(a2.body.externoId);
  assert.equal(st2.clientesSt.length, 2, 'los clientes llegan a Sur Track');
  // Clientes con solo la dirección: se ubican solos en el mapa (sin pedir coordenadas); a Cooespatrans no se le manda nada nuevo
  assert.ok(a2.body.clientes.every(c => c.lat === 0.83 && c.ubicacion === 'direccion'), JSON.stringify(a2.body.clientes));
  assert.ok(st2.clientesSt.every(c => c.lat === undefined), 'Cooespatrans recibe lo mismo de antes');
  // Agregar un cliente antes de que el conductor acepte (reemplaza, no duplica)
  const p2 = await adm.put(`/api/rastreo/viajes/${v2._id}/paradas`, { modalidad: 'clientes', clientes: [...imp.body.clientes, { nombre: 'Tienda Tres', direccion: 'Cl 9' }] });
  assert.equal(p2.status, 200); assert.equal(st2.clientesSt.length, 3); assert.equal(p2.body.clientes.length, 3);
  // El conductor acepta y entrega a la Tienda Uno
  st2.estado = 'aceptado';
  st2.clientesSt[0].estadoEntrega = 'completa'; st2.clientesSt[0].valorRecibido = 150000;
  st2.clientesSt[0].entrega = { lugar: { lat: 1.2151, lng: -77.2802, aproximada: false }, observacion: 'Recibió el administrador', fotos: ['https://x/f1.jpg'], conductor: 'Pedro' };
  limpiarCache();
  const r2 = (await adm.get(`/api/rastreo/viajes/${v2._id}/recorrido`)).body;
  assert.equal(r2.clientes.find(c => c.nombre === 'Tienda Uno').estadoEntrega, 'completa');
  assert.ok(r2.eventos.some(e => e.tipo === 'entrega' && e.detalle.startsWith('Tienda Uno')));
  const ent = r2.clientes.find(c => c.nombre === 'Tienda Uno').entrega;
  assert.equal(ent.lat, 1.2151); assert.equal(ent.observacion, 'Recibió el administrador'); assert.deepEqual(ent.fotos, ['https://x/f1.jpg']);
  assert.equal((await adm.put(`/api/rastreo/viajes/${v2._id}/paradas`, { modalidad: 'clientes', clientes: [{ nombre: 'X' }] })).status, 409, 'aceptado: ya no se cambian');
  // Terminar: el recorrido queda guardado en Translogística y el historial lo muestra con su resumen
  await adm.post(`/api/rastreo/viajes/${v2._id}/finalizar`);
  const h = (await adm.get('/api/rastreo/historial?desde=2020-01-01')).body;
  const fila = h.items.find(x => x._id === v2._id);
  assert.equal(fila.activo, false); assert.equal(fila.modalidad, 'clientes'); assert.equal(fila.clientes, 3); assert.equal(fila.entregados, 1);
  assert.ok(fila.km > 1);
  surTrack.viajes.clear();   // aunque Sur Track ya no tenga el viaje, el historial conserva el recorrido
  const g = (await adm.get(`/api/rastreo/viajes/${v2._id}/recorrido`)).body;
  assert.equal(g.puntos.length, 2); assert.ok(g.eventos.some(e => e.tipo === 'finalizado'));
  assert.equal((await adm.get('/api/rastreo/historial')).body.items.some(x => x._id === v1._id), false, 'el historial no muestra rastreos en curso');
  assert.equal((await adm.get('/api/rastreo/historial?placa=xyz-987')).body.items.every(x => x.placa === 'XYZ987'), true);
  assert.ok(((await s.adminB.get('/api/rastreo/historial')).body.items || []).every(x => x._id !== v2._id), 'otra empresa no ve el historial');
  // Checklist del conductor: se ve con la firma y se descarga en PDF
  const ckv = (await adm.get(`/api/rastreo/viajes/${v1._id}/checklist`)).body;
  assert.equal(ckv.checklist.vigente, true); assert.ok(ckv.checklist.firma.imagenBase64);
  const pdf = await adm.get(`/api/rastreo/viajes/${v1._id}/checklist/pdf`).buffer(true).parse((res, cb) => { const d = []; res.on('data', c => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
  assert.equal(pdf.status, 200); assert.equal(pdf.headers['content-type'], 'application/pdf'); assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
  await adm.post(`/api/rastreo/viajes/${v1._id}/finalizar`);
});

test('App nueva: invitar al conductor, viaje al servidor nuevo, fotos privadas y No apto autorizado por el administrador', async () => {
  const adm = s.adminA;
  const { limpiarCache } = await import('../src/services/rastreo/surtrack.js');
  assert.equal((await adm.get('/api/rastreo/estado')).body.appConductores, true);
  const empA = (await M.Empresa.findOne({ nit: '900111222' }))._id;   // usuario sin permiso para editar maestros ni para autorizar
  await M.Usuario.create({ nombre: 'Reportero App', email: 'reportero.app@a.test', rol: 'reportero', empresa: empA, passwordHash: await bcrypt.hash(CLAVE, 10) });
  const rep = con(await login('reportero.app@a.test'));
  const cuenta = () => adm.get(`/api/rastreo/conductores/${s.conductor}/app`);
  assert.equal((await cuenta()).body.estado, 'sin_cuenta');
  // Invitar: solo quien edita maestros; el código se muestra una vez y no queda en la auditoría
  assert.equal((await rep.post(`/api/rastreo/conductores/${s.conductor}/app/invitar`, { correo: 'pedro@conductor.test' })).status, 403);
  assert.equal((await adm.post(`/api/rastreo/conductores/${s.conductor}/app/invitar`, { correo: 'no-es-correo' })).status, 400);
  const inv = await adm.post(`/api/rastreo/conductores/${s.conductor}/app/invitar`, { correo: 'pedro@conductor.test' });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  assert.equal(inv.body.codigo, 'K7P2QX9M');
  assert.equal(appSt.ultimaInvitacion.cedula, '12345678'); assert.match(appSt.ultimaInvitacion.nombre, /Pedro/i);
  const aud = await M.Auditoria.findOne({ accion: 'invitar_conductor_app' }).lean();
  assert.ok(aud && !JSON.stringify(aud).includes('K7P2QX9M'), 'el código no se guarda');
  assert.equal((await cuenta()).body.estado, 'invitado');
  const nuevo = () => adm.post('/api/viajes', { fecha: '2026-11-22', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Ipiales', placa: 'ABC123',
    conductor: s.conductor, requiereManifiesto: false });
  // Invitado que no ha activado: el viaje sigue yendo a la app anterior (Cooespatrans)
  const v1 = (await nuevo()).body;
  const a1 = await adm.post(`/api/rastreo/viajes/${v1._id}/activar`, { modalidad: 'destino', destino: { nombre: 'Ipiales', lat: 0.83, lng: -77.64 } });
  assert.equal(a1.status, 200, JSON.stringify(a1.body)); assert.equal(a1.body.servidor, '');
  assert.ok(surTrack.viajes.has(a1.body.externoId));
  await adm.post(`/api/rastreo/viajes/${v1._id}/finalizar`);
  // Con la cuenta activada, el viaje va al servidor nuevo
  appSt.cuentas.get('12345678').estado = 'activo';
  assert.equal((await cuenta()).body.estado, 'activo');
  const v2 = (await nuevo()).body;
  const a2 = await adm.post(`/api/rastreo/viajes/${v2._id}/activar`, { modalidad: 'clientes', clientes: [{ nombre: 'Tienda Uno', valor: 50000 }] });
  assert.equal(a2.status, 200, JSON.stringify(a2.body)); assert.equal(a2.body.servidor, 'app');
  assert.ok(appSt.viajes.has(a2.body.externoId)); assert.ok(!surTrack.viajes.has(a2.body.externoId));
  // Documentos del viaje: el soporte interno llega a la app al activar; anulado, se quita
  const esperar = async (cond) => { for (let i = 0; i < 100 && !cond(); i++) await new Promise(r => setTimeout(r, 30)); return cond(); };
  const doc = () => appSt.documentos.get(`${a2.body.externoId}:soporte`);
  assert.ok(await esperar(() => !!doc()), 'el soporte interno llega a la app');
  assert.match(doc().numero, /^MC\d+$/); assert.ok(doc().tamano > 1000);
  assert.ok(!appSt.documentos.has(`${a2.body.externoId}:manifiesto`), 'sin manifiesto del RNDC no se manda manifiesto');
  assert.ok(!surTrack.documentos, 'la app anterior no recibe documentos');
  const anu = await adm.post(`/api/gestion/soportes/viajes/${v2._id}/anular`, { motivo: 'Error en la placa' });
  assert.equal(anu.status, 200, JSON.stringify(anu.body));
  assert.ok(await esperar(() => !doc()), 'anulado, deja de verse en la app');
  // En vivo junta los dos servidores
  appSt.viajes.get(a2.body.externoId).estado = 'aceptado';
  appSt.activos = [{ viajeId: a2.body.externoId, lat: 1.2, lng: -77.3, velocidad: 10, rumbo: 0, hora: new Date().toISOString() }];
  limpiarCache();
  const vivo = (await adm.get('/api/rastreo/en-vivo')).body;
  assert.equal(vivo.viajes.find(x => x._id === v2._id).estado, 'en_ruta');
  // Si el servidor nuevo no responde, el otro sigue funcionando y el viaje queda con su último estado
  const clave = appSt.clave; appSt.clave = 'otra'; limpiarCache();
  const caido = await adm.get('/api/rastreo/en-vivo');
  assert.equal(caido.status, 200); assert.equal(caido.body.viajes.find(x => x._id === v2._id).estado, 'en_ruta');
  appSt.clave = clave; limpiarCache();
  // Entrega con foto privada: la web la ve por una ruta propia, solo la empresa del viaje
  appSt.viajes.get(a2.body.externoId).clientes[0].entrega = { observacion: 'Recibió', fotos: [`/api/integracion/fotos/${'a'.repeat(24)}`], conductor: 'Pedro' };
  const rec = (await adm.get(`/api/rastreo/viajes/${v2._id}/recorrido`)).body;
  assert.deepEqual(rec.clientes[0].entrega.fotos, [`/api/rastreo/fotos/${'a'.repeat(24)}`]);
  const foto = await adm.get(`/api/rastreo/fotos/${'a'.repeat(24)}`);
  assert.equal(foto.status, 200); assert.equal(foto.headers['content-type'], 'image/jpeg'); assert.equal(foto.body.length, FOTO.length);
  assert.ok([403, 404].includes((await s.adminB.get(`/api/rastreo/fotos/${'a'.repeat(24)}`)).status), 'otra empresa no la ve');
  assert.equal((await adm.get(`/api/rastreo/fotos/${'b'.repeat(24)}`)).status, 404, 'solo fotos de sus viajes');
  assert.equal((await adm.get('/api/rastreo/fotos/..%2Fsecreto')).status, 400);
  // Preoperacional No apto: se ve con Bien/Mal/N/A, sale en PDF y solo el administrador autoriza la salida, con motivo
  const ck = (await adm.get(`/api/rastreo/viajes/${v2._id}/checklist`)).body;
  assert.equal(ck.servidor, 'app'); assert.equal(ck.checklist.resultado, 'no_apto');
  const pdf = await adm.get(`/api/rastreo/viajes/${v2._id}/checklist/pdf`);
  assert.equal(pdf.status, 200); assert.equal(pdf.headers['content-type'], 'application/pdf');
  assert.equal((await rep.post(`/api/rastreo/viajes/${v2._id}/checklist/autorizar`, { motivo: 'Se cambia la direccional en ruta' })).status, 403);
  assert.equal((await adm.post(`/api/rastreo/viajes/${v2._id}/checklist/autorizar`, { motivo: 'corto' })).status, 400);
  const aut = await adm.post(`/api/rastreo/viajes/${v2._id}/checklist/autorizar`, { motivo: 'Se cambia la direccional en ruta' });
  assert.equal(aut.status, 200, JSON.stringify(aut.body));
  assert.equal(aut.body.checklist.autorizacion.motivo, 'Se cambia la direccional en ruta'); assert.ok(appSt.autorizado.por.length >= 3);
  // Pago a conductores: al invitar se envían sus liquidaciones del último año; luego cada una al crearla y al pagarla
  const { LiquidacionConductor } = M;
  const previa = await LiquidacionConductor.findOne({ empresa: empA, cedula: '12345678' }).sort({ fecha: 1 }).lean();
  assert.ok(previa && appSt.pagos.has(previa.numero), 'la liquidación anterior llegó al invitar');
  assert.ok(appSt.pagos.get(previa.numero).pdf > 500, 'con su PDF');
  assert.equal(appSt.pagos.get(previa.numero).cedula, '12345678');
  await M.Usuario.create({ nombre: 'Conta App', email: 'conta.app@a.test', rol: 'contabilidad', empresa: empA, passwordHash: await bcrypt.hash(CLAVE, 10) });
  const conta = con(await login('conta.app@a.test'));
  const lq = await conta.post('/api/gestion/liq-conductores', { viajes: [v1._id], desde: '2026-11-22', hasta: '2026-11-22' });
  assert.equal(lq.status, 201, JSON.stringify(lq.body));
  const num = lq.body.liquidacion.numero;
  assert.ok(appSt.pagos.has(num)); assert.equal(appSt.pagos.get(num).estado, 'VIGENTE'); assert.equal(appSt.pagos.get(num).pagado, 0);
  assert.equal(appSt.pagos.get(num).lineas.length, 1); assert.ok(appSt.pagos.get(num).pdf > 500);
  // Si la app no responde, la oficina sigue trabajando y se reenvía con el siguiente envío del conductor
  appSt.clave = 'caida';
  assert.equal((await conta.post('/api/gestion/contabilidad/pagos', { liquidacion: num, valor: 100000 })).status, 200);
  appSt.clave = clave;
  assert.equal(appSt.pagos.get(num).pagado, 0, 'no llegó mientras estaba caída');
  const pend = await LiquidacionConductor.findOne({ empresa: empA, numero: num }).lean();
  assert.ok(pend.updatedAt > pend.appEnviada, 'queda pendiente');
  assert.equal((await conta.post('/api/gestion/contabilidad/pagos', { liquidacion: num })).status, 200);
  assert.equal(appSt.pagos.get(num).pagado, appSt.pagos.get(num).neto, 'pagada completa');
  // Liquidación de un conductor sin cuenta en la app: no se envía
  const antes = appSt.pagos.size;
  appSt.cuentas.delete('12345678');
  const lq2 = await conta.post('/api/gestion/liq-conductores', { viajes: [v2._id], desde: '2026-11-22', hasta: '2026-11-22' });
  assert.equal(lq2.status, 201, JSON.stringify(lq2.body));
  assert.equal(appSt.pagos.size, antes);
  appSt.cuentas.set('12345678', { estado: 'activo', email: 'pedro@conductor.test' });
  // Planillas de seguridad social (solo conductores con la app): la oficina consulta y decide
  appSt.empresaPlanillas = String(empA);
  appSt.planillas = [{ id: 'e'.repeat(24), nombre: 'PEDRO PÉREZ GÓMEZ', cedula: '12345678', estado: 'pendiente', cantidadVersiones: 0 }];
  const lp = await adm.get('/api/sst/planillas?periodo=2026-12&estado=pendiente');
  assert.equal(lp.status, 200, JSON.stringify(lp.body));
  assert.equal(lp.body.items.length, 1);
  // Por páginas: la página y su total, con los indicadores del mes completo
  const lpp = (await adm.get('/api/sst/planillas?periodo=2026-12&estado=pendiente&pagina=1&limite=5')).body;
  assert.deepEqual([lpp.items.length, lpp.total, 'indicadores' in lpp], [1, 1, true]);
  assert.equal((await adm.get('/api/sst/planillas?periodo=2026-12&estado=pendiente&pagina=1&limite=5&buscar=zzz')).body.total, 0);
  assert.deepEqual([appSt.ultimaConsulta.periodo, appSt.ultimaConsulta.estado, appSt.ultimaConsulta.empresaId], ['2026-12', 'pendiente', String(empA)]);
  await M.Usuario.create({ nombre: 'Consulta App', email: 'consulta.app@a.test', rol: 'consulta', empresa: empA, passwordHash: await bcrypt.hash(CLAVE, 10) });
  const consulta = con(await login('consulta.app@a.test'));
  assert.equal((await consulta.get('/api/sst/planillas')).status, 200, 'consulta ve planillas');
  assert.equal((await consulta.post(`/api/sst/planillas/${'e'.repeat(24)}/excluir`, { motivo: 'Vacaciones del mes' })).status, 403, 'consulta no decide');
  assert.equal((await rep.get('/api/sst/planillas')).status, 403, 'reportero no ve SG-SST');
  const ex = await adm.post(`/api/sst/planillas/${'e'.repeat(24)}/excluir`, { motivo: 'Vacaciones del mes' });
  assert.equal(ex.status, 200, JSON.stringify(ex.body));
  assert.equal(appSt.ultimaDecision.accion, 'excluir'); assert.equal(appSt.ultimaDecision.empresaId, String(empA)); assert.ok(appSt.ultimaDecision.por);
  const ct = await adm.post(`/api/sst/planillas/${'e'.repeat(24)}/carga-tardia`, { motivo: 'Estuvo incapacitado', hasta: '2026-12-09' });
  assert.equal(ct.status, 200); assert.equal(appSt.ultimaDecision.hasta, '2026-12-09T23:59:59-05:00', 'hasta el final del día en Colombia');
  const pdfPl = await adm.get(`/api/sst/planillas/${'e'.repeat(24)}/archivo`);
  assert.equal(pdfPl.status, 200); assert.equal(pdfPl.headers['content-type'], 'application/pdf');
  assert.ok(await M.Auditoria.exists({ accion: 'ver_planilla' }), 'ver el PDF queda en la auditoría');
  assert.ok(await M.Auditoria.exists({ accion: 'excluir_planilla' }));
  assert.equal((await adm.get('/api/sst/planillas/no-es-id')).status, 400);
  const xl = await adm.get('/api/sst/planillas/exportar?periodo=2026-12');
  assert.equal(xl.status, 200); assert.match(xl.headers['content-type'], /spreadsheetml/);
  assert.equal((await s.adminB.get('/api/sst/planillas')).status, 403, 'empresa sin la app de conductores');
  // Avisos a conductores: solo el administrador; se audita cada envío
  const lav = await adm.get('/api/avisos-conductores');
  assert.equal(lav.status, 200, JSON.stringify(lav.body)); assert.equal(lav.body.empresaId, String(empA));
  assert.equal((await consulta.get('/api/avisos-conductores')).status, 403, 'consulta no maneja avisos');
  assert.equal((await rep.get('/api/avisos-conductores')).status, 403);
  const env = await adm.post('/api/avisos-conductores', { titulo: 'Reunión', texto: 'El sábado a las 8', destino: { modo: 'todos' }, accion: 'enviar' });
  assert.equal(env.status, 201, JSON.stringify(env.body));
  assert.equal(appSt.ultimoAviso.empresaId, String(empA)); assert.ok(appSt.ultimoAviso.por); assert.ok(appSt.ultimoAviso.claveIdempotencia.length >= 8);
  assert.ok(await M.Auditoria.exists({ accion: 'enviar_aviso_conductores' }));
  const prog = await adm.post('/api/avisos-conductores', { titulo: 'Taller', texto: 'Mantenimiento', destino: { modo: 'todos' }, accion: 'programar', programadaPara: '2026-12-24T08:30' });
  assert.equal(prog.status, 201); assert.equal(appSt.ultimoAviso.programadaPara, '2026-12-24T08:30:00-05:00', 'la hora se toma de Colombia');
  assert.equal((await adm.put('/api/avisos-conductores/automaticos/pago', { activa: false })).status, 200);
  assert.equal(appSt.ultimoAviso.activa, false);
  assert.equal((await adm.put('/api/avisos-conductores/automaticos/otra-cosa', { activa: false })).status, 400);
  assert.equal((await s.adminB.get('/api/avisos-conductores')).status, 403, 'empresa sin la app de conductores');
  // Versión de la app: solo el superadministrador
  assert.equal((await adm.get('/api/admin/app-version')).status, 403, 'el administrador de empresa no la cambia');
  const ver = await s.sa.put('/api/admin/app-version', { minimo: 27, ultimaCodigo: 28, ultimaNombre: '3.0.1', tipo: 'recomendada', novedades: ['Avisos'] });
  assert.equal(ver.status, 200, JSON.stringify(ver.body));
  assert.equal(appSt.version.por.length > 1, true); assert.equal(appSt.version.ultimaCodigo, 28);
  assert.equal((await s.sa.get('/api/admin/app-version')).body.ultimaNombre, '3.0.1');
  assert.ok(await M.Auditoria.exists({ accion: 'configurar_version_app' }));
  // Finalizar cierra en el servidor nuevo; quitar acceso deja al conductor sin cuenta en esta empresa
  await adm.post(`/api/rastreo/viajes/${v2._id}/finalizar`);
  assert.equal(appSt.viajes.get(a2.body.externoId).estado, 'completado');
  assert.equal((await adm.post(`/api/rastreo/conductores/${s.conductor}/app/desvincular`)).body.estado, 'sin_cuenta');
  assert.equal((await cuenta()).body.estado, 'sin_cuenta');
});

test('Cambios en vivo: un cambio de una empresa llega por el canal SSE solo a esa empresa', async () => {
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const escuchar = async (token) => {
    const ctrl = new AbortController();
    const r = await fetch(`${base}/api/eventos`, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal });
    const lector = r.body.getReader(); const dec = new TextDecoder(); const recibidos = [];
    (async () => { try { for (;;) { const { value, done } = await lector.read(); if (done) break; recibidos.push(dec.decode(value)); } } catch { /* cerrado */ } })();
    return { r, recibidos, cerrar: () => ctrl.abort() };
  };
  const tokA = await login('admina@prueba.test');
  const a = await escuchar(tokA);
  assert.equal(a.r.status, 200); assert.match(a.r.headers.get('content-type'), /text\/event-stream/);
  assert.equal((await fetch(`${base}/api/eventos`)).status, 401, 'sin sesión no hay canal');
  await new Promise(r => setTimeout(r, 100));
  await api().post('/api/maestros/terceros').set('Authorization', `Bearer ${tokA}`).set('X-Cliente-Id', 'pestana-1')
    .send({ tipoId: 'C', numId: '70707070', nombres: 'EN VIVO', apellido1: 'PRUEBA', direccion: 'CALLE 3', codMunicipio: '52001000', roles: ['titular'] });
  await new Promise(r => setTimeout(r, 200));
  const texto = a.recibidos.join('');
  assert.match(texto, /event: cambio/);
  const evento = JSON.parse(texto.split('data: ').pop().split('\n')[0]);
  assert.equal(evento.recurso, 'maestros'); assert.equal(evento.metodo, 'POST'); assert.equal(evento.origen, 'pestana-1');
  // Una consulta (GET) o un error no generan aviso
  const antes = a.recibidos.length;
  await api().get('/api/maestros/terceros').set('Authorization', `Bearer ${tokA}`);
  await api().post('/api/maestros/terceros').set('Authorization', `Bearer ${tokA}`).send({});
  await new Promise(r => setTimeout(r, 200));
  assert.equal(a.recibidos.slice(antes).join('').includes('event: cambio'), false);
  a.cerrar();
  srv.close();
});

test('Logo de la empresa: solo el administrador lo cambia, la vista previa no guarda y el soporte interno lo usa', async () => {
  // PNG de 1×1 píxel
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  assert.equal((await s.manif.put('/api/gestion/empresa/logo', { imagen: png })).status, 403, 'solo quien gestiona la configuración');
  assert.equal((await s.adminA.put('/api/gestion/empresa/logo', { imagen: 'data:image/gif;base64,AAAA' })).status, 400, 'solo PNG o JPG');
  const previa = await s.adminA.post('/api/gestion/soportes/vista-previa', { imagen: png });
  assert.equal(previa.status, 200);
  assert.match(previa.headers['content-type'], /pdf/);
  assert.equal((await s.adminA.get('/api/gestion/empresa/logo')).body.logo, '', 'la vista previa no guarda el logo');
  assert.equal((await s.adminA.put('/api/gestion/empresa/logo', { imagen: png })).status, 200);
  assert.equal((await s.manif.get('/api/gestion/empresa/logo')).body.logo, png);
  // Posición: se guarda dentro de los límites (no sale del encabezado)
  assert.equal((await s.adminA.put('/api/gestion/empresa/logo', { ajuste: { dx: 999, dy: 10, escala: 0.1 } })).status, 200);
  assert.deepEqual((await s.adminA.get('/api/gestion/empresa/logo')).body.ajuste, { dx: 150, dy: 10, escala: 0.5 });
  assert.equal((await s.adminA.del('/api/gestion/empresa/logo')).status, 200);
  assert.equal((await s.adminA.get('/api/gestion/empresa/logo')).body.logo, '');
});

test('Seguros: el encabezado del soporte de los viajes con seguro se configura y cada soporte con seguro sale con él', async () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const { soporteInterno } = await import('../src/services/gestion/soporteInterno.js');
  const empresa = await M.Empresa.findById(s.empresaA).lean();
  // Sin configurar: valores por defecto
  const ini = (await s.adminA.get('/api/gestion/empresa/pdf-seguro')).body;
  assert.equal(ini.config.configurado, false);
  assert.equal(ini.config.titulo, 'SOPORTE INTERNO DE CARGA');
  assert.equal((await s.manif.put('/api/gestion/empresa/pdf-seguro', { titulo: 'X' })).status, 403, 'solo quien gestiona la configuración');
  assert.equal((await s.adminA.put('/api/gestion/empresa/pdf-seguro', { avisoSuperior: '1\n2\n3\n4\n5\n6\n7\n8' })).status, 400, 'el aviso cabe en 7 líneas');
  const cfg = { logos: 'ministerio', titulo: 'SEGURO DE CARGA', empresa: 'EMPRESA DEL SEGURO', nit: '123', direccion: '', telefono: '', ciudad: 'IPIALES',
    etiquetaFecha: 'FECHA', etiquetaNumero: 'Seguro', etiquetaCodigo: 'Clave', avisoSuperior: 'Línea uno\nLínea dos', notaInferior: 'Nota al pie' };
  // La vista previa no guarda
  const previa = await s.adminA.post('/api/gestion/seguros/vista-previa', { ...cfg, logos: 'propio', logo: png });
  assert.equal(previa.status, 200); assert.match(previa.headers['content-type'], /pdf/);
  assert.equal((await s.adminA.get('/api/gestion/empresa/pdf-seguro')).body.config.configurado, false);
  assert.equal((await s.adminA.put('/api/gestion/empresa/pdf-seguro', cfg)).status, 200);
  const g = (await s.adminA.get('/api/gestion/empresa/pdf-seguro')).body;
  assert.equal(g.config.configurado, true); assert.equal(g.config.titulo, 'SEGURO DE CARGA'); assert.equal(g.config.avisoSuperior, 'Línea uno\nLínea dos');
  // Viaje con seguro: el soporte sale con el encabezado configurado; sin seguro, igual que siempre
  const nuevo = async () => (await s.manif.post('/api/viajes', { fecha: '2026-11-20', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Pasto urbano', placa: 'ABC123', conductor: s.conductor, requiereManifiesto: false })).body._id;
  const conSeguro = await nuevo(); const sinSeguro = await nuevo();
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: conSeguro }, { $set: { 'seguro.marcado': true, 'seguro.fecha': new Date() } });
  const d = await soporteInterno(empresa, conSeguro);
  assert.equal(d.encabezado.titulo, 'SEGURO DE CARGA');
  assert.equal(d.encabezado.logosMinisterio, true);
  assert.equal(d.empresa, 'EMPRESA DEL SEGURO'); assert.equal(d.empNit, '123'); assert.equal(d.empCiudad, 'IPIALES');
  assert.equal(d.empDir, empresa.direccion || '', 'vacío = el dato de la empresa');
  assert.equal((await soporteInterno(empresa, sinSeguro)).encabezado, undefined);
  const pdf = await s.manif.get(`/api/gestion/soportes/viajes/${conSeguro}/pdf`);
  assert.equal(pdf.status, 200); assert.match(pdf.headers['content-type'], /pdf/);
  // Logo propio: se guarda aparte del logo del soporte interno y se puede quitar
  assert.equal((await s.adminA.put('/api/gestion/empresa/pdf-seguro', { ...cfg, logos: 'propio', logo: png })).status, 200);
  assert.equal((await s.adminA.get('/api/gestion/empresa/pdf-seguro')).body.logoPropio, png);
  assert.equal((await soporteInterno(empresa, conSeguro)).logoEmpresa, png);
  assert.equal((await s.adminA.put('/api/gestion/empresa/pdf-seguro', { ...cfg, logos: 'propio', logo: '' })).status, 200);
  assert.equal((await s.adminA.get('/api/gestion/empresa/pdf-seguro')).body.logoPropio, '');
  await M.Empresa.updateOne({ _id: s.empresaA }, { $unset: { pdfSeguro: 1 } });
  await M.Viaje.deleteMany({ empresa: s.empresaA, _id: { $in: [conSeguro, sinSeguro] } });
});

test('Remesas desde una relación: sin Excel, VPL a mano (o después), sin duplicar y con el consecutivo', async () => {
  const nuevo = async (fecha) => (await s.manif.post('/api/viajes', { fecha, cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Pasto urbano', placa: 'ABC123', conductor: s.conductor, requiereManifiesto: false })).body._id;
  const ids = [await nuevo('2027-03-02'), await nuevo('2027-03-03'), await nuevo('2027-03-04')];
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: ids[0] }, { $set: { pesoKg: 1500 } });
  await M.Viaje.updateOne({ empresa: s.empresaA, _id: ids[1] }, { $set: { pesoKg: 100000 } });
  const rel = await s.adminA.post('/api/gestion/relaciones-cobro', { cliente: s.cliente, desde: '2027-03-01', hasta: '2027-03-15' });
  assert.equal(rel.status, 201, JSON.stringify(rel.body));
  try {
    // Relaciones del cliente
    const rels = (await s.manif.get(`/api/gestion/remesas/relaciones?cliente=${s.cliente}`)).body;
    const r0 = rels.find(x => x.numero === rel.body.numero);
    assert.equal(r0.viajes, 3); assert.equal(r0.conRemesa, 0);
    // Vista previa: datos del viaje, cédula del registro, peso raro avisado
    const pv = (await s.manif.get(`/api/gestion/remesas/relaciones/${rel.body._id}`)).body;
    assert.equal(pv.filas.length, 3); assert.equal(pv.resumen.nuevos, 3);
    const f0 = pv.filas.find(x => x.viaje === ids[0]);
    assert.equal(f0.peso, 1500); assert.ok(f0.cedula, 'la cédula sale del registro del conductor'); assert.equal(f0.zona, 'PASTO URBANO');
    assert.ok(pv.filas.find(x => x.viaje === ids[1]).pesoRaro);
    assert.ok(pv.avisos.some(a => /100\.000 kg/.test(a.texto)), JSON.stringify(pv.avisos));
    // VPL inválido o repetido: no genera nada
    assert.equal((await s.manif.post(`/api/gestion/remesas/relaciones/${rel.body._id}/generar`, { filas: [{ viaje: ids[0], vpl: 'ABC' }] })).status, 400);
    assert.equal((await s.manif.post(`/api/gestion/remesas/relaciones/${rel.body._id}/generar`, { filas: [{ viaje: ids[0], vpl: '777001' }, { viaje: ids[1], vpl: '777001' }] })).status, 400);
    assert.equal(await M.RemesaDulces.countDocuments({ empresa: s.empresaA, viaje: { $in: ids } }), 0);
    // Genera: uno con VPL, otro sin VPL y con el peso corregido; el tercero no se elige
    const g = await s.manif.post(`/api/gestion/remesas/relaciones/${rel.body._id}/generar`, { filas: [{ viaje: ids[0], vpl: '777001' }, { viaje: ids[1], vpl: '', peso: 1000 }] });
    assert.equal(g.status, 200, JSON.stringify(g.body));
    assert.equal(g.body.nuevos, 2); assert.equal(g.body.sinVpl, 1);
    const [a, b] = await Promise.all(ids.slice(0, 2).map(v => M.RemesaDulces.findOne({ empresa: s.empresaA, viaje: v }).lean()));
    assert.equal(a.vpl, '777001'); assert.equal(a.sinVpl, false); assert.equal(a.relacion, rel.body.numero); assert.equal(String(a.cliente), String(s.cliente));
    assert.equal(b.sinVpl, true); assert.equal(b.peso, 1000);
    assert.equal(Number(b.remesa), Number(a.remesa) + 1, 'consecutivo seguido');
    // No se duplican: la segunda vez esos viajes salen «existe» y no se generan
    const pv2 = (await s.manif.get(`/api/gestion/remesas/relaciones/${rel.body._id}`)).body;
    assert.equal(pv2.resumen.existen, 2);
    assert.equal((await s.manif.post(`/api/gestion/remesas/relaciones/${rel.body._id}/generar`, { filas: [{ viaje: ids[0] }, { viaje: ids[2], vpl: '777001' }] })).status, 400, 'el VPL ya está en la base');
    const g2 = await s.manif.post(`/api/gestion/remesas/relaciones/${rel.body._id}/generar`, { filas: [{ viaje: ids[0] }, { viaje: ids[2] }] });
    assert.equal(g2.body.nuevos, 1);
    assert.equal(await M.RemesaDulces.countDocuments({ empresa: s.empresaA, viaje: { $in: ids } }), 3);
    // El Excel del cliente completa el VPL de las que salieron sin él: por número de remesa, o por placa y día si es una sola
    const RD = await import('../src/services/gestion/remesasDulces.js');
    const c0 = await M.RemesaDulces.findOne({ empresa: s.empresaA, viaje: ids[2] }).lean();
    assert.equal(c0.sinVpl, true);
    const porDia = await RD.completables(s.empresaA, s.cliente, [{ vpl: '777003', placa: 'ABC123', fecha: new Date('2027-03-04T00:00:00Z'), remesa: '' }]);
    assert.equal(String(porDia.get('777003')?._id), String(c0._id), 'misma placa y día');
    const porNum = await RD.completables(s.empresaA, s.cliente, [{ vpl: '777004', placa: 'ZZZ999', fecha: new Date('2027-01-01T00:00:00Z'), remesa: c0.remesa }]);
    assert.equal(String(porNum.get('777004')?._id), String(c0._id), 'mismo número de remesa');
    const dudosa = await RD.completables(s.empresaA, s.cliente, [{ vpl: '1', placa: 'ABC123', fecha: new Date('2027-03-04T00:00:00Z'), remesa: '' }, { vpl: '2', placa: 'ABC123', fecha: new Date('2027-03-04T00:00:00Z'), remesa: '' }]);
    assert.equal(dudosa.size, 0, 'dos filas para la misma placa y día: no se adivina');
    // Cargar el Excel del cliente: completa la remesa sin VPL y no crea otra para un viaje que ya tiene remesa
    {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('BASE');
      ws.addRow(['VPL', 'FECHA', 'ZONA', 'PESO', 'MANIFIESTO', 'CONDUCTOR', 'PLACA', 'REMESA', 'COSTO']);
      ws.addRow([888001, new Date('2027-03-04T00:00:00Z'), 'Pasto', 800, '', 'PEDRO PEREZ', 'ABC123', '', 100000]);
      ws.addRow([888002, new Date('2027-03-02T00:00:00Z'), 'Pasto', 800, '', 'PEDRO PEREZ', 'ABC123', '', 100000]);
      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      const token = await login('manif@a.test');
      const subir = (ruta) => api().post(ruta).set('Authorization', `Bearer ${token}`).set('Content-Type', 'application/octet-stream').send(buf);
      const pv = (await subir(`/api/gestion/remesas/previa?cliente=${s.cliente}`)).body;
      const f1 = pv.filas.find(x => x.vpl === '888001'); const f2 = pv.filas.find(x => x.vpl === '888002');
      assert.equal(f1.estado, 'completar', JSON.stringify(f1)); assert.equal(f1.completa.remesa, c0.remesa);
      assert.equal(f2.estado, 'conflicto', JSON.stringify(f2)); assert.match(f2.conflicto, /ya tiene remesa/);
      const antes = await M.RemesaDulces.countDocuments({ empresa: s.empresaA });
      const imp = (await subir(`/api/gestion/remesas/importar?cliente=${s.cliente}`)).body;
      assert.equal(imp.completadas, 1, JSON.stringify(imp)); assert.equal(imp.nuevos, 0);
      assert.equal(await M.RemesaDulces.countDocuments({ empresa: s.empresaA }), antes, 'no se duplica ninguna remesa');
      const c1 = await M.RemesaDulces.findOne({ empresa: s.empresaA, _id: c0._id }).lean();
      assert.equal(c1.vpl, '888001'); assert.equal(c1.sinVpl, false); assert.equal(c1.remesa, c0.remesa, 'conserva su número');
      // El mismo Excel otra vez: nada nuevo
      const otra = (await subir(`/api/gestion/remesas/importar?cliente=${s.cliente}`)).body;
      assert.equal(otra.nuevos, 0); assert.equal(otra.completadas, 0);
      assert.equal(await M.RemesaDulces.countDocuments({ empresa: s.empresaA }), antes);
    }
    // El VPL se escribe después en «Editar», sin repetir uno que ya existe
    assert.equal((await s.manif.put(`/api/gestion/remesas/${b._id}`, { vpl: '777001' })).status, 409);
    assert.equal((await s.manif.put(`/api/gestion/remesas/${b._id}`, { vpl: '777002' })).status, 200);
    const b2 = await M.RemesaDulces.findOne({ empresa: s.empresaA, _id: b._id }).lean();
    assert.equal(b2.vpl, '777002'); assert.equal(b2.sinVpl, false);
    // El PDF sale
    const pdf = await s.manif.post('/api/gestion/remesas/pdf', { ids: [String(a._id), String(b._id)], porHoja: 2, linea: true, marcar: false });
    assert.equal(pdf.status, 200); assert.match(pdf.headers['content-type'], /pdf/);
    // «Excel con remesas»: la relación con el N° de remesa y el VPL de cada viaje (el Excel normal no cambia)
    const binario = (res, cb) => { const d = []; res.on('data', x => d.push(x)); res.on('end', () => cb(null, Buffer.concat(d))); };
    const xr = await s.manif.get(`/api/gestion/relaciones-cobro/${rel.body._id}/archivo-remesas`).buffer(true).parse(binario);
    assert.equal(xr.status, 200); assert.equal(xr.headers['x-viajes-con-remesa'], '3');
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xr.body);
    const filas = []; wb.worksheets[0].eachRow(f => filas.push(f.values.slice(1).map(v => (v && typeof v === 'object' && 'result' in v ? v.result : v))));
    const cab = filas.find(f => f.includes('Remesa'));
    assert.ok(cab, 'tiene la columna Remesa'); assert.equal(cab[4], 'Planilla / VPL'); assert.equal(cab[5], 'Remesa');
    const deA = filas.find(f => String(f[5]) === String(a.remesa)); const deB = filas.find(f => String(f[5]) === String(b.remesa));
    assert.equal(String(deA[4]), '777001'); assert.equal(String(deB[4]), '777002');
    const tot = filas.find(f => f[0] === 'TOTAL GENERAL DE LA RELACIÓN'); assert.ok(tot[11] > 0, 'el total sigue en su columna');
    const normal = await s.manif.get(`/api/gestion/relaciones-cobro/${rel.body._id}/archivo?formato=xlsx`).buffer(true).parse(binario);
    const wb2 = new ExcelJS.Workbook(); await wb2.xlsx.load(normal.body);
    let tieneRemesa = false; wb2.worksheets[0].eachRow(f => { if (f.values.includes('Remesa')) tieneRemesa = true; });
    assert.equal(tieneRemesa, false, 'el Excel enviado al cliente queda igual');
  } finally {
    await M.RemesaDulces.deleteMany({ empresa: s.empresaA, viaje: { $in: ids } });
    await M.RelacionCliente.deleteOne({ empresa: s.empresaA, _id: rel.body._id });
    await M.Viaje.deleteMany({ empresa: s.empresaA, _id: { $in: ids } });
  }
});


test('RNDC: contraseña guardada cifrada (solo el administrador, comprobada en el RNDC, nunca se devuelve)', async () => {
  const G = '__clave_rndc_guardada__';
  assert.equal((await s.manif.get('/api/rndc/clave-guardada')).body.guardada, false);
  // Sin guardar, el marcador no sirve
  assert.equal((await s.manif.post('/api/rndc/consultar', { clave: G, que: 'manifiesto', filtros: { NUMMANIFIESTOCARGA: 'M500' } })).status, 400);
  // Solo el administrador la guarda, confirmando su contraseña de la plataforma; se comprueba en el RNDC
  assert.equal((await s.manif.post('/api/rndc/clave-guardada', { clave: CLAVE_RNDC, miClave: CLAVE })).status, 403);
  assert.equal((await s.adminA.post('/api/rndc/clave-guardada', { clave: CLAVE_RNDC, miClave: 'otra-clave' })).status, 400);
  const mala = await s.adminA.post('/api/rndc/clave-guardada', { clave: 'clave-incorrecta', miClave: CLAVE });
  assert.equal(mala.status, 400); assert.match(mala.body.error, /no aceptó esa contraseña/);
  const ok = await s.adminA.post('/api/rndc/clave-guardada', { clave: CLAVE_RNDC, miClave: CLAVE });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.guardada, true);
  assert.ok(!JSON.stringify(ok.body).includes(CLAVE_RNDC), 'la contraseña nunca se devuelve');
  // Con la contraseña registrada, los demás roles no pueden escribir otra a mano (solo el administrador)
  assert.equal((await s.manif.post('/api/rndc/consultar', { clave: CLAVE_RNDC, que: 'manifiesto', filtros: { NUMMANIFIESTOCARGA: 'M500' } })).status, 403);
  assert.equal((await s.adminA.post('/api/rndc/consultar', { clave: CLAVE_RNDC, que: 'manifiesto', filtros: { NUMMANIFIESTOCARGA: 'M500' } })).status, 200);
  // En la base solo está cifrada (y ligada a la empresa)
  const sec = await M.SecretoRndc.findOne({ empresa: s.empresaA }).select('+datos +sal +iv +tag +kid').lean();
  assert.ok(sec.datos && !Buffer.from(sec.datos, 'base64').toString('utf8').includes(CLAVE_RNDC));
  assert.equal(sec.sal.length, 44); assert.equal(sec.iv.length, 16);
  // Se usa sola con el marcador
  const q = await s.manif.post('/api/rndc/consultar', { clave: G, que: 'manifiesto', filtros: { NUMMANIFIESTOCARGA: 'M500' } });
  assert.equal(q.status, 200, JSON.stringify(q.body));
  assert.equal(q.body.documentos.length, 1);
  assert.equal((await s.manif.get('/api/rndc/clave-guardada')).body.usos, 1);
  // Un envío normal (su respuesta trae el XML con <password>*****</password>) no la invalida
  const vg = await s.manif.post('/api/viajes', { fecha: '2026-10-12', cliente: s.cliente, tarifaRef: s.tarifa, destino: 'Tumaco', placa: 'ABC123', conductor: s.conductor });
  const dg = await s.manif.post(`/api/rndc/viajes/${vg.body._id}/despachar`, { clave: G });
  assert.ok(vg.body._id, JSON.stringify(vg.body));
  assert.equal(dg.status, 200, JSON.stringify(dg.body));
  assert.equal((await s.manif.get(`/api/rndc/transacciones?viaje=${vg.body._id}`)).status, 200);
  await new Promise(r => setTimeout(r, 100));
  assert.equal((await s.manif.get('/api/rndc/clave-guardada')).body.guardada, true, 'sigue guardada');
  // Si el RNDC la rechaza (p. ej. la cambiaron en el Ministerio), queda inválida y se deja de usar
  const { guardar } = await import('../src/services/rndc/claveGuardada.js');
  await guardar(s.empresaA, 'USUARIOWS@1', 'clave-incorrecta', { _id: null, nombre: 'prueba' });
  const rech = await s.manif.post('/api/rndc/consultar', { clave: G, que: 'manifiesto', filtros: { NUMMANIFIESTOCARGA: 'M500' } });
  assert.ok(rech.status !== 200 || rech.body.ok === false, JSON.stringify(rech.body));
  await new Promise(r => setTimeout(r, 100));
  const est = (await s.manif.get('/api/rndc/clave-guardada')).body;
  assert.equal(est.guardada, false); assert.equal(est.invalida, true);
  assert.equal((await s.manif.post('/api/rndc/consultar', { clave: G, que: 'manifiesto', filtros: { NUMMANIFIESTOCARGA: 'M500' } })).status, 400, 'no insiste');
  // Quitarla
  assert.equal((await s.adminA.del('/api/rndc/clave-guardada')).body.invalida, false);
  assert.ok((await s.adminA.get('/api/reportes/auditoria?accion=guardar_clave_rndc')).body.length >= 1);
});

test('Sesión en cookie HttpOnly: no queda en el navegador y protege contra CSRF', async () => {
  const r = await api().post('/api/auth/login').send({ email: 'admina@prueba.test', password: CLAVE });
  assert.equal(r.status, 200);
  const cookie = (r.headers['set-cookie'] || []).find(c => c.startsWith('tls_sesion='));
  assert.ok(cookie, 'el servidor entrega la cookie de sesión');
  assert.match(cookie, /HttpOnly/i); assert.match(cookie, /SameSite=Strict/i); assert.match(cookie, /Path=\/api/i);
  const par = cookie.split(';')[0];
  // Con la cookie se consulta; lo que modifica datos exige la cabecera de la interfaz
  assert.equal((await api().get('/api/auth/yo').set('Cookie', par)).status, 200);
  assert.equal((await api().post('/api/auth/salir').set('Cookie', par)).status, 403, 'sin X-Cliente-Id no se acepta (CSRF)');
  const salir = await api().post('/api/auth/salir').set('Cookie', par).set('X-Cliente-Id', 'pestana-prueba');
  assert.equal(salir.status, 200);
  assert.ok((salir.headers['set-cookie'] || []).some(c => /^tls_sesion=;/.test(c)), 'al salir se borra la cookie');
  assert.equal((await api().get('/api/auth/yo').set('Cookie', par)).status, 401, 'la sesión cerrada ya no sirve');
  s.adminA = con(await login('admina@prueba.test'));
});
