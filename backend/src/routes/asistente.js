// Asistente de ayuda: guarda y devuelve la conversación de cada usuario.
// Las respuestas se arman en el navegador con la guía de la plataforma (no se consulta ningún servicio externo).
// Los mensajes van en la auditoría y nada se borra: «Limpiar conversación» deja una marca y el historial muestra
// solo lo que sigue después de ella. Empresa y usuario salen siempre de la sesión, nunca de la petición.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Auditoria } from '../models/index.js';
import { autenticar, ErrorHttp } from '../middleware/auth.js';
import { auditar, CHAT } from '../services/auditoria.js';

const r = Router();
r.use(autenticar);

const MAXIMO = 60;
// Por usuario y no por IP: en la oficina todos comparten la misma
const limite = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => String(req.usuario._id), message: { error: 'Va muy rápido: espere un momento y vuelva a preguntar.' } });
const mio = (req, accion) => ({ empresa: req.empresaId || null, usuario: req.usuario._id, accion });

r.get('/historial', async (req, res) => {
  const marca = await Auditoria.findOne(mio(req, CHAT.LIMPIAR)).sort({ seq: -1 }).select('seq').lean();
  const lista = await Auditoria.find({ ...mio(req, CHAT.MENSAJE), ...(marca ? { seq: { $gt: marca.seq } } : {}) })
    .sort({ seq: -1 }).limit(MAXIMO).select('detalle createdAt').lean();
  res.json(lista.reverse().map((a) => ({ id: a._id, fecha: a.createdAt, pregunta: a.detalle?.pregunta || '', respuesta: a.detalle?.respuesta || '',
    entradaId: a.detalle?.entradaId || '', ruta: a.detalle?.ruta || '' })));
});

const mensaje = z.object({
  pregunta: z.string().trim().min(1).max(300),
  respuesta: z.string().trim().min(1).max(2000),
  entradaId: z.string().regex(/^[a-z0-9-]{0,60}$/).default(''),
  // Solo páginas de la plataforma, nunca una dirección externa
  ruta: z.string().max(120).regex(/^(\/[a-z0-9-]+)*$/).default(''),
});
r.post('/mensaje', limite, async (req, res) => {
  const detalle = mensaje.parse(req.body);
  const a = await auditar(req, CHAT.MENSAJE, { entidad: 'Asistente', detalle });
  if (!a) throw new ErrorHttp(503, 'No se pudo guardar el mensaje');
  res.status(201).json({ id: a._id, fecha: a.createdAt, ...detalle });
});

r.post('/limpiar', limite, async (req, res) => {
  if (!await auditar(req, CHAT.LIMPIAR, { entidad: 'Asistente' })) throw new ErrorHttp(503, 'No se pudo limpiar la conversación');
  res.json({ ok: true });
});

export default r;
