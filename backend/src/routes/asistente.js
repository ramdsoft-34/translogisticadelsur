// Asistente de ayuda: guarda y devuelve la conversación de cada usuario.
// POST /mensaje sin respuesta: contesta Gemini (services/asistenteIa.js) con memoria y datos de la empresa. Si no está disponible devuelve
// { ia: false }, la página contesta con su motor local y guarda esa respuesta con el mismo POST.
// Los mensajes van en la auditoría y nada se borra: «Limpiar conversación» deja una marca y el historial muestra
// solo lo que sigue después de ella. Empresa y usuario salen siempre de la sesión, nunca de la petición.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { AccionAsistente, Auditoria } from '../models/index.js';
import { autenticar, permitir, soloEmpresa, ErrorHttp } from '../middleware/auth.js';
import { auditar, CHAT } from '../services/auditoria.js';
import * as ia from '../services/asistenteIa.js';
import * as acciones from '../services/asistenteAcciones.js';
import { puedeVerTarjeta } from '../services/asistenteHerramientas.js';
import { P } from '../config/permisos.js';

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
// Tarjetas guardadas: solo las que el rol todavía puede ver, y las de confirmación con su estado de este momento (no el de cuando se propusieron)
async function tarjetasDe(req, lista) {
  const ids = lista.flatMap((a) => a.detalle?.tarjetas || []).filter((t) => t.tipo === 'accion' && t.id).map((t) => t.id);
  const vivas = new Map(ids.length ? (await AccionAsistente.find({ empresa: req.empresaId, usuario: req.usuario._id, _id: { $in: ids } }).lean()).map((x) => [String(x._id), acciones.deAccion(x)]) : []);
  return new Map(lista.map((a) => [a, (a.detalle?.tarjetas || []).filter((t) => puedeVerTarjeta(req.usuario.rol, t)).map((t) => vivas.get(t.id) || t)]));
}
r.get('/historial', async (req, res) => {
  const lista = await conversacion(req, MAXIMO); const ver = await tarjetasDe(req, lista);
  res.json(lista.map((a) => ({ id: a._id, fecha: a.createdAt, pregunta: a.detalle?.pregunta || '', respuesta: a.detalle?.respuesta || '',
    entradaId: a.detalle?.entradaId || '', ruta: a.detalle?.ruta || '',
    ...(a.detalle?.boton ? { boton: a.detalle.boton } : {}), ...(a.detalle?.sugerencias?.length ? { sugerencias: a.detalle.sugerencias } : {}), ...(ver.get(a)?.length ? { tarjetas: ver.get(a) } : {}) })));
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
    // `tarjetas`: la página sabe mostrar resultados y confirmaciones. La app SurTrack lo envía desde la 3.10.0; las versiones anteriores reciben solo texto
    const { pregunta, tarjetas } = mensaje.pick({ pregunta: true }).extend({ tarjetas: z.boolean().default(false) }).parse(req.body);
    const lista = await conversacion(req, MEMORIA, new Date(Date.now() - SESION_MS)); const ver = await tarjetasDe(req, lista);
    const memoria = lista.map((a) => ({ pregunta: a.detalle?.pregunta || '', respuesta: a.detalle?.respuesta || '', tarjetas: ver.get(a) }));
    const x = await ia.responder({ empresa: req.empresaId, rol: req.usuario.rol, usuario: req.usuario._id, pregunta, memoria, tarjetas });
    if (!x) return res.json({ ia: false });
    const { motor, hallo, tarjetas: salen = [], ...cuerpo } = x;
    const boton = x.rutaSugerida ? { ruta: x.rutaSugerida, texto: x.textoBoton } : undefined;
    const g = await auditar(req, CHAT.MENSAJE, { entidad: 'Asistente', detalle: { pregunta, respuesta: x.respuesta, entradaId: '', ruta: x.rutaSugerida?.split('?')[0] || '', motor, boton, sugerencias: x.sugerencias, ...(salen.length ? { tarjetas: salen } : {}) } });
    return res.json({ ia: true, guardado: !!g, ...cuerpo, ...(salen.length ? { tarjetas: salen } : {}) });
  }
  const detalle = mensaje.parse(req.body);
  const a = await auditar(req, CHAT.MENSAJE, { entidad: 'Asistente', detalle });
  if (!a) throw new ErrorHttp(503, 'No se pudo guardar el mensaje');
  res.status(201).json({ id: a._id, fecha: a.createdAt, ...detalle });
});

// ── Envíos propuestos por el asistente ──
// Solo la persona a la que se le propuso, en su empresa y con permiso para enviar. Confirmar responde de una vez y la página consulta el avance.
const enviar = [soloEmpresa, permitir(P.RNDC_OPERAR), limite];
r.get('/accion/:id', soloEmpresa, permitir(P.RNDC_OPERAR), async (req, res) => { res.json(await acciones.consultar(req, req.params.id)); });
r.post('/accion/:id/confirmar', ...enviar, async (req, res) => { res.json(await acciones.confirmar(req, req.params.id)); });
r.post('/accion/:id/cancelar', ...enviar, async (req, res) => { res.json(await acciones.cancelar(req, req.params.id)); });

r.post('/limpiar', limite, async (req, res) => {
  if (!await auditar(req, CHAT.LIMPIAR, { entidad: 'Asistente' })) throw new ErrorHttp(503, 'No se pudo limpiar la conversación');
  res.json({ ok: true });
});

export default r;
