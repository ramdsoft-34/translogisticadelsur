// Carnets de conductores. Todo el módulo maneja fotos y datos personales: solo entra quien puede editar conductores.
// El diseño lo cambia únicamente quien administra la configuración de la empresa.
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { autenticar, permitir, soloEmpresa } from '../middleware/auth.js';
import { P } from '../config/permisos.js';
import { auditar } from '../services/auditoria.js';
import * as C from '../services/carnets/carnets.js';

const r = Router();
r.use(autenticar, soloEmpresa);
const operar = permitir(P.MAESTROS_EDITAR);
const configurar = permitir(P.CONFIG_GESTIONAR);
const id = z.string().regex(/^[a-f0-9]{24}$/i, 'Identificador inválido');
const ids = (max) => z.object({ conductores: z.array(id).min(1, 'Elija al menos un conductor').max(max, `Elija hasta ${max} conductores a la vez`) });
// Dibujar cuesta procesador: un límite por usuario evita que uno solo frene la plataforma
const limite = (n) => rateLimit({ windowMs: 60_000, limit: process.env.NODE_ENV === 'test' ? 100000 : n, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: (req) => `carnets:${req.usuario._id}`,
  message: { error: 'Demasiadas solicitudes seguidas: espere un momento' } });
const enviar = (res, a, descargar) => res.type(a.tipo).set('Content-Disposition', `${descargar ? 'attachment' : 'inline'}; filename="${a.nombre}"`).send(a.datos);

// ── Diseño ──
r.get('/diseno', configurar, async (req, res) => res.json(await C.verDiseno(req.empresaId)));
r.get('/diseno/muestras', configurar, limite(20), async (req, res) => res.json(await C.muestras(req.empresaId)));
r.post('/diseno/previa', configurar, limite(120), async (req, res) => res.json(await C.previa(req.empresaId, req.body)));
r.post('/diseno/colores', configurar, limite(60), async (req, res) => res.json(await C.coloresLogo(req.empresaId, req.body)));
r.put('/diseno', configurar, limite(20), async (req, res) => {
  const s = await C.guardarDiseno(req.empresaId, req.body, req.usuario);
  await auditar(req, 'diseno_carnet', { detalle: { plantilla: req.body.diseno.plantilla, colores: req.body.diseno.colores, letra: req.body.diseno.letra, carnetsPorActualizar: s.porActualizar } });
  res.json(s);
});

// ── Conductores ──
r.get('/', operar, async (req, res) => res.json(await C.listar(req.empresaId, req.query)));
r.post('/sincronizar', operar, limite(30), async (req, res) => res.json({ nuevos: await C.sincronizar(req.empresaId).catch(() => 0) }));
r.post('/generar', operar, limite(30), async (req, res) => {
  const { conductores } = ids(C.MAX_LOTE).parse(req.body);
  const s = await C.generar(req.empresaId, conductores, req.usuario);
  await auditar(req, 'generar_carnets', { entidad: conductores.length === 1 ? 'Tercero' : '', entidadId: conductores.length === 1 ? conductores[0] : '', detalle: { cantidad: conductores.length } });
  res.status(s.trabajo ? 202 : 200).json(s);
});
// Empresa (cliente) para la que trabaja cada conductor
r.get('/clientes', operar, async (req, res) => res.json(await C.listarClientes(req.empresaId)));
r.post('/cliente', operar, limite(30), async (req, res) => {
  const { conductores, cliente } = ids(C.MAX_LOTE).extend({ cliente: C.clientesSchema }).parse(req.body);
  const s = await C.asignarCliente(req.empresaId, conductores, cliente, req.usuario);
  await auditar(req, 'empresa_conductor_carnet', { entidad: cliente && cliente !== 'sugerido' ? 'Cliente' : '', entidadId: cliente === 'sugerido' ? '' : cliente, detalle: { cantidad: conductores.length, ...s } });
  res.json(s);
});
// Vigencia propia para los elegidos; la de toda la empresa la cambia quien administra la configuración
r.post('/vigencia', operar, limite(30), async (req, res) => {
  const { conductores, vigencia } = ids(C.MAX_LOTE).extend({ vigencia: C.vigenciaSchema }).parse(req.body);
  const s = await C.cambiarVigencia(req.empresaId, conductores, vigencia, req.usuario);
  await auditar(req, 'vigencia_carnets', { entidad: conductores.length === 1 ? 'Tercero' : '', entidadId: conductores.length === 1 ? conductores[0] : '', detalle: { cantidad: conductores.length, vigencia } });
  res.status(s.trabajo ? 202 : 200).json(s);
});
r.post('/vigencia/general', configurar, limite(10), async (req, res) => {
  const { vigencia, respetar } = z.object({ vigencia: C.vigenciaGeneralSchema, respetar: z.boolean().default(true) }).parse(req.body);
  const s = await C.cambiarVigenciaGeneral(req.empresaId, vigencia, respetar, req.usuario);
  await auditar(req, 'vigencia_general_carnets', { detalle: { vigencia, respetar, carnets: s.trabajo.total } });
  res.status(202).json(s);
});
r.post('/solicitar', operar, limite(20), async (req, res) => {
  const { conductores } = ids(C.MAX_LOTE).parse(req.body);
  const s = await C.solicitar(req.empresaId, conductores, req.usuario);
  await auditar(req, 'pedir_datos_carnet', { detalle: { cantidad: conductores.length, ...s } });
  res.json(s);
});
// ── Solicitudes: pedir un dato al conductor y decidir si puede cambiar los suyos ──
r.get('/solicitudes', operar, async (req, res) => res.json(await C.listarSolicitudes(req.empresaId, req.query)));
r.get('/solicitudes/campos', operar, (req, res) => res.json(C.camposSolicitud()));
r.post('/solicitudes', operar, limite(20), async (req, res) => {
  const { conductores } = ids(C.MAX_LOTE).parse(req.body); const d = C.solicitudSchema.parse(req.body);
  const s = await C.pedirDatos(req.empresaId, conductores, d, req.usuario);
  await auditar(req, 'pedir_datos_carnet', { entidad: conductores.length === 1 ? 'Tercero' : '', entidadId: conductores.length === 1 ? conductores[0] : '', detalle: { cantidad: conductores.length, campos: d.campos, pregunta: d.pregunta, ...s } });
  res.json(s);
});
r.post('/solicitudes/:id/decidir', operar, async (req, res) => {
  const s = await C.decidirSolicitud(req.empresaId, id.parse(req.params.id), req.body, req.usuario);
  await auditar(req, 'decidir_cambio_carnet', { entidad: 'Tercero', entidadId: s.conductor, detalle: { aprobar: req.body.aprobar, campos: s.campos } });
  res.json(s);
});
r.post('/solicitudes/:id/cancelar', operar, async (req, res) => {
  const s = await C.cancelarSolicitud(req.empresaId, id.parse(req.params.id), req.usuario);
  await auditar(req, 'cerrar_solicitud_carnet', { entidad: 'Tercero', entidadId: s.conductor });
  res.json(s);
});
r.post('/solicitudes/:id/recordar', operar, limite(30), async (req, res) => res.json(await C.recordarSolicitud(req.empresaId, id.parse(req.params.id))));

r.post('/descargar', operar, limite(10), async (req, res) => {
  const { conductores, modo } = ids(100).extend({ modo: z.enum(['tarjeta', 'hoja']).default('tarjeta') }).parse(req.body);
  const a = await C.pdfVarios(req.empresaId, conductores, modo);
  await auditar(req, 'descargar_carnets', { detalle: { cantidad: a.n, modo } });
  enviar(res, { datos: a.datos, tipo: 'application/pdf', nombre: modo === 'hoja' ? 'Carnets-para-recortar.pdf' : 'Carnets.pdf' }, true);
});

const conductor = (req) => id.parse(req.params.id);
r.get('/:id', operar, async (req, res) => res.json(await C.detalle(req.empresaId, conductor(req))));
r.put('/:id', operar, async (req, res) => {
  const s = await C.guardarDatos(req.empresaId, conductor(req), req.body, req.usuario);
  if (s.cambio.length) await auditar(req, 'datos_carnet', { entidad: 'Tercero', entidadId: conductor(req), detalle: { campos: s.cambio } });
  res.json(s.detalle);
});
r.get('/:id/foto', operar, async (req, res) => res.type('image/jpeg').set('Cache-Control', 'private, no-store').send(await C.verFoto(req.empresaId, conductor(req))));
r.put('/:id/foto', operar, limite(30), express.raw({ type: ['image/*', 'application/octet-stream'], limit: '12mb' }), async (req, res) => {
  const s = await C.guardarFoto(req.empresaId, conductor(req), req.body, req.usuario);
  await auditar(req, 'foto_carnet', { entidad: 'Tercero', entidadId: conductor(req) });
  res.json(s);
});
r.get('/:id/archivo/:cual', operar, async (req, res) => {
  const cual = z.enum(['frente', 'reverso', 'pdf']).parse(req.params.cual);
  enviar(res, await C.archivo(req.empresaId, conductor(req), cual), req.query.descargar === '1');
});
r.post('/:id/propuesta', operar, async (req, res) => {
  const { aceptar } = z.object({ aceptar: z.boolean() }).parse(req.body);
  const s = await C.resolverPropuesta(req.empresaId, conductor(req), aceptar, req.usuario);
  await auditar(req, 'cambios_conductor_carnet', { entidad: 'Tercero', entidadId: conductor(req), detalle: { aceptar } });
  res.json(s);
});
r.post('/:id/anular', operar, async (req, res) => {
  const { motivo } = z.object({ motivo: z.string().trim().min(5, 'Escriba el motivo').max(300) }).parse(req.body);
  const s = await C.anular(req.empresaId, conductor(req), motivo, req.usuario);
  await auditar(req, 'anular_carnet', { entidad: 'Tercero', entidadId: conductor(req), detalle: { motivo } });
  res.json(s);
});
r.post('/:id/reactivar', operar, async (req, res) => {
  const s = await C.reactivar(req.empresaId, conductor(req), req.usuario);
  await auditar(req, 'reactivar_carnet', { entidad: 'Tercero', entidadId: conductor(req) });
  res.json(s);
});

export default r;
