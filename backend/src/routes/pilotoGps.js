// Piloto de monitoreo GPS del RNDC (procesos 60, 46 y 68). Todo responde el simulador: aquí no hay ningún envío real.
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { autenticar, permitir, soloEmpresa, ErrorHttp } from '../middleware/auth.js';
import { P } from '../config/permisos.js';
import { auditar } from '../services/auditoria.js';
import * as piloto from '../services/rndc/pilotoGps.js';

const r = Router();
r.use(autenticar, soloEmpresa, permitir(P.RNDC_OPERAR));
const id = (v) => { if (!mongoose.isValidObjectId(v)) throw new ErrorHttp(400, 'Identificador inválido'); return v; };
const punto = z.coerce.number().int().min(1).max(2);
const cuando = z.object({ fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'fecha inválida'), hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hora inválida') });

r.get('/', async (req, res) => res.json(await piloto.listar(req.empresaId)));
r.get('/viajes/:id', async (req, res) => res.json(await piloto.detalle(req.empresaId, id(req.params.id))));

r.put('/viajes/:id/ubicacion', async (req, res) => {
  // Límites de Colombia: evita latitud y longitud cambiadas
  const d = z.object({ punto, lat: z.number().min(-4.5).max(16), lng: z.number().min(-82).max(-66), radio: z.number().int().min(50).max(2000).default(250) }).parse(req.body);
  const x = await piloto.guardarUbicacion(req.empresaId, id(req.params.id), req.usuario._id, d);
  await auditar(req, 'piloto_gps_ubicacion', { entidad: 'Viaje', entidadId: req.params.id, detalle: { ...x, despues: { lat: d.lat, lng: d.lng, radio: d.radio } } });
  res.json(await piloto.detalle(req.empresaId, req.params.id));
});
r.post('/viajes/:id/registro', async (req, res) => {
  const d = z.object({ punto, llegada: cuando, salida: cuando.nullable().default(null), sinSalida: z.boolean().default(false) }).parse(req.body);
  const x = await piloto.probarRegistro(req.empresaId, id(req.params.id), req.usuario._id, d);
  await auditar(req, 'piloto_gps_registro', { entidad: 'Viaje', entidadId: req.params.id, detalle: { simulado: true, ...d, ...x } });
  res.json(x);
});
r.post('/viajes/:id/novedad', async (req, res) => {
  const d = z.object({ novedad: z.coerce.number().int().min(1).max(6), punto: punto.nullable().default(null) }).parse(req.body);
  const x = await piloto.probarNovedad(req.empresaId, id(req.params.id), req.usuario._id, d);
  await auditar(req, 'piloto_gps_novedad', { entidad: 'Viaje', entidadId: req.params.id, detalle: { simulado: true, ...d, ...x } });
  res.json(x);
});
r.post('/viajes/:id/registros/:envio/anular', async (req, res) => {
  const { motivo } = z.object({ motivo: z.string().trim().min(5, 'explique por qué').max(200) }).parse(req.body);
  const x = await piloto.anularRegistro(req.empresaId, id(req.params.id), id(req.params.envio), motivo);
  await auditar(req, 'piloto_gps_anular', { entidad: 'Viaje', entidadId: req.params.id, detalle: { simulado: true, motivo, ...x } });
  res.json(x);
});

export default r;
