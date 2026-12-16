// Sesiones de oficina en la app Sur Track: quedan abiertas hasta que la persona cierra sesión.
// La app guarda un token de renovación (cifrado en el celular) que cambia en cada uso; aquí solo queda su huella.
// Se cierran solas únicamente por seguridad: clave cambiada o restablecida, cuenta desactivada, rol o doble factor
// cambiados (tokenVersion), o un token de renovación viejo usado por otro.
import crypto from 'node:crypto';
import { SesionApp, Usuario, Empresa } from '../models/index.js';
import { ErrorHttp, firmarTokenApp } from '../middleware/auth.js';

const huella = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const aleatorio = () => crypto.randomBytes(32).toString('base64url');

export async function abrir(usuario, dispositivo) {
  // Una sola sesión viva por celular
  await SesionApp.updateMany({ usuario: usuario._id, 'dispositivo.id': dispositivo.id, revocada: false }, { $set: { revocada: true, motivo: 'nuevo_ingreso' } });
  const renovacion = aleatorio();
  const s = await SesionApp.create({ usuario: usuario._id, dispositivo, tokenVersion: usuario.tokenVersion, renovacionHash: huella(renovacion), ultimoUso: new Date() });
  return { token: firmarTokenApp(usuario, s), renovacion };
}

const vencida = () => Object.assign(new ErrorHttp(401, 'Su sesión venció. Ingrese de nuevo.'), { codigo: 'sesion_vencida' });

export async function renovar(renovacion) {
  const h = huella(renovacion); const nueva = aleatorio();
  const cambio = { $set: { renovacionHash: huella(nueva), anteriorHash: h, confirmada: false, ultimoUso: new Date() }, $inc: { generacion: 1 } };
  const s = await SesionApp.findOneAndUpdate({ renovacionHash: h, revocada: false }, cambio, { returnDocument: 'after' })
    // Se cortó la señal y la app no recibió los tokens nuevos: repite con el que tiene
    || await SesionApp.findOneAndUpdate({ anteriorHash: h, confirmada: false, revocada: false }, cambio, { returnDocument: 'after' });
  if (!s) {
    // Un token ya reemplazado cuyos nuevos ya se usaron: alguien lo copió
    await SesionApp.updateOne({ anteriorHash: h, revocada: false }, { $set: { revocada: true, motivo: 'reuso_de_token' } });
    throw vencida();
  }
  const u = await Usuario.findById(s.usuario).lean();
  if (!u || !u.activo || u.tokenVersion !== s.tokenVersion) {
    await SesionApp.updateOne({ _id: s._id }, { $set: { revocada: true, motivo: 'cuenta' } });
    throw vencida();
  }
  if (u.rol !== 'superadmin' && !(await Empresa.findById(u.empresa).select('activa').lean())?.activa) throw new ErrorHttp(403, 'La empresa está inactiva');
  return { token: firmarTokenApp(u, s), renovacion: nueva };
}

export const cerrar = (usuarioId, id, motivo) =>
  SesionApp.updateOne({ _id: id, usuario: usuarioId, revocada: false }, { $set: { revocada: true, motivo } });

export async function abiertas(usuario) {
  const l = await SesionApp.find({ usuario: usuario._id, revocada: false, tokenVersion: usuario.tokenVersion }).sort({ ultimoUso: -1 }).limit(20).lean();
  return l.map((s) => ({ id: s._id, modelo: s.dispositivo?.modelo || 'Celular', android: s.dispositivo?.android || '', desde: s.createdAt, ultimoUso: s.ultimoUso }));
}
