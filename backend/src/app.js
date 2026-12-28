import whatsappBusiness from './routes/whatsappBusiness.js';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { manejarErrores, noEncontrado } from './middleware/errores.js';
import publico from './routes/publico.js';
import auth from './routes/auth.js';
import superadmin from './routes/superadmin.js';
import correo from './routes/correo.js';
import usuarios from './routes/usuarios.js';
import maestros from './routes/maestros.js';
import viajes from './routes/viajes.js';
import rndc from './routes/rndc.js';
import pilotoGps from './routes/pilotoGps.js';
import liquidaciones from './routes/liquidaciones.js';
import gestion from './routes/gestion.js';
import reportes from './routes/reportes.js';
import importaciones from './routes/importaciones.js';
import rastreo from './routes/rastreo.js';
import carnets from './routes/carnets.js';
import sst from './routes/sst.js';
import avisosConductores from './routes/avisosConductores.js';
import appVersion from './routes/appVersion.js';
import eventos from './routes/eventos.js';
import asistente from './routes/asistente.js';
import { avisarCambios } from './services/eventos.js';
import bodega, { publico as bodegaPublico } from './routes/bodega.js';

export function crearApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({
    // En desarrollo se acepta cualquier puerto local (ng serve puede cambiar de puerto).
    origin: (origin, cb) => cb(null, !origin || env.corsOrigins.includes(origin)
      || (env.nodeEnv !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))),
    exposedHeaders: ['Content-Disposition'],
    // La sesión va en una cookie: solo los orígenes permitidos pueden enviarla
    credentials: true,
  }));
  // Los correos con archivos adjuntos (también el de la relación de cobro) traen su propio límite (12 MB) en la ruta
  const json = express.json({ limit: '1mb' });
  // Los avisos de WhatsApp necesitan el cuerpo exacto para comprobar la firma de Meta
  app.use((req, res, next) => (/^\/api\/(correo\/(relaciones|manual)$|gestion\/relaciones-cobro\/[a-f0-9]{24}\/correo$|whatsapp\/webhook(\/|$))/.test(req.path) ? next() : json(req, res, next)));
  app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: process.env.NODE_ENV === 'test' ? 100000 : 600, standardHeaders: 'draft-7', legacyHeaders: false }));

  app.get('/api/salud', (_req, res) => res.json({ ok: true }));
  // Cambios en vivo: canal SSE y aviso de cada modificación a los usuarios de la empresa
  app.use('/api/eventos', eventos);
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use('/api', avisarCambios);
  app.use('/api/publico', publico);
  app.use('/api/b', bodegaPublico);
  app.use('/api/bodega', bodega);
  app.use('/api/auth', auth);
  app.use('/api/admin', superadmin);
  app.use('/api/usuarios', usuarios);
  app.use('/api/maestros', maestros);
  app.use('/api/viajes', viajes);
  app.use('/api/rndc/piloto-gps', pilotoGps);
  app.use('/api/rndc', rndc);
  app.use('/api/correo', correo);
  app.use('/api/whatsapp', whatsappBusiness);
  app.use('/api/liquidaciones', liquidaciones);
  app.use('/api/gestion', gestion);
  app.use('/api/reportes', reportes);
  app.use('/api/importaciones', importaciones);
  app.use('/api/rastreo', rastreo);
  app.use('/api/sst', sst);
  app.use('/api/carnets', carnets);
  app.use('/api/avisos-conductores', avisosConductores);
  app.use('/api/asistente', asistente);
  app.use('/api/admin/app-version', appVersion);

  app.use(noEncontrado);
  app.use(manejarErrores);
  return app;
}
