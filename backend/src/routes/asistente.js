// Asistente de ayuda: guarda y devuelve la conversación de cada usuario.
// POST /mensaje sin respuesta: contesta Gemini (services/asistenteIa.js) con memoria y datos de la empresa. Si no está disponible devuelve
// { ia: false }, la página contesta con su motor local y guarda esa respuesta con el mismo POST.
// Los mensajes van en la auditoría y nada se borra: «Limpiar conversación» deja una marca y el historial muestra
// solo lo que sigue después de ella. Empresa y usuario salen siempre de la sesión, nunca de la petición.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Auditoria } from '../models/index.js';
import { autenticar, ErrorHttp } from '../middleware/auth.js';
import { auditar, CHAT } from '../services/auditoria.js';
import * as ia from '../services/asistenteIa.js';

const r = Router();
r.use(autenticar);

const MAXIMO = 60;
const MEMORIA = 6; const SESION_MS = 6 * 3600000;   // lo que recuerda: los últimos mensajes de las últimas 6 horas
// Por usuario y no por IP: en la oficina todos comparten la misma
const limite = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => String(req.usuario._id), message: { error: 'Vas muy rápido: espera un momento y vuelve a preguntar.' } });
const mio = (req, accion) => ({ empresa: req.empresaId || null, usuario: req.usuario._id, accion });

// Mensajes propios después de la última limpieza, del más antiguo al más reciente
async function conversacion(req, limite, desde) {
  const marca = await Auditoria.findOne(mio(req, CHAT.LIMPIAR)).sort({ seq: -1 }).select('seq').lean();
  const lista = await Auditoria.find({ ...mio(req, CHAT.MENSAJE), ...(marca ? { seq: { $gt: marca.seq } } : {}), ...(desde ? { createdAt: { $gte: desde } } : {}) })
    .sort({ seq: -1 }).limit(limite).select('detalle createdAt').lean();
  return lista.reverse();
}
r.get('/historial', async (req, res) => {
  res.json((await conversacion(req, MAXIMO)).map((a) => ({ id: a._id, fecha: a.createdAt, pregunta: a.detalle?.pregunta || '', respuesta: a.detalle?.respuesta || '',
    entradaId: a.detalle?.entradaId || '', ruta: a.detalle?.ruta || '',
    ...(a.detalle?.boton ? { boton: a.detalle.boton } : {}), ...(a.detalle?.sugerencias?.length ? { sugerencias: a.detalle.sugerencias } : {}) })));
});

const mensaje = z.object({
  pregunta: z.string().trim().min(1).max(300),
  respuesta: z.string().trim().min(1).max(2000),
  entradaId: z.string().regex(/^[a-z0-9-]{0,60}$/).default(''),
  // Solo páginas de la plataforma, nunca una dirección externa
  ruta: z.string().max(120).regex(/^(\/[a-z0-9-]+)*$/).default(''),
});
r.post('/mensaje', limite, async (req, res) => {
  if (req.body?.respuesta === undefined) {
    const { pregunta } = mensaje.pick({ pregunta: true }).parse(req.body);
    if (!ia.disponible()) return res.json({ ia: false });
    const memoria = (await conversacion(req, MEMORIA, new Date(Date.now() - SESION_MS))).map((a) => ({ pregunta: a.detalle?.pregunta || '', respuesta: a.detalle?.respuesta || '' }));
    const x = await ia.responder({ empresa: req.empresaId, rol: req.usuario.rol, pregunta, memoria });
    if (!x) return res.json({ ia: false });
    const boton = x.rutaSugerida ? { ruta: x.rutaSugerida, texto: x.textoBoton } : undefined;
    const g = await auditar(req, CHAT.MENSAJE, { entidad: 'Asistente', detalle: { pregunta, respuesta: x.respuesta, entradaId: '', ruta: x.rutaSugerida?.split('?')[0] || '', motor: 'gemini', boton, sugerencias: x.sugerencias } });
    return res.json({ ia: true, guardado: !!g, ...x });
  }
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
