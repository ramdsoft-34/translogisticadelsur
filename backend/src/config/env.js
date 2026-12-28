// Configuración leída de variables de entorno, validada al arrancar.
import 'dotenv/config';

const entero = (v, def) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? def : Math.max(0, Number(v)));
const bool = (v, def = false) => (v === undefined || v === '' ? def : String(v).toLowerCase() === 'true');

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 4000,
  // En producción se escucha solo en 127.0.0.1: el acceso público entra por nginx (HTTPS).
  host: process.env.HOST || '0.0.0.0',
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/translogisticadelsur',
  jwtSecret: process.env.JWT_SECRET || '',
  jwtExpires: process.env.JWT_EXPIRES || '8h',
  // Dirección pública de la plataforma (enlace del QR de los soportes internos)
  urlPublica: (process.env.URL_PUBLICA || 'https://translogisticadelsur.com').replace(/\/$/, ''),
  // Números personales o de pruebas: nunca se guardan como teléfono de un conductor
  telefonosReservados: (process.env.TELEFONOS_RESERVADOS || '').split(',').map((s) => s.replace(/\D/g, '').slice(-10)).filter((s) => s.length === 10),
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:4200').split(',').map(s => s.trim()).filter(Boolean),
  // Puerta de integración del servidor de Cooespatrans (Sur Track); vacío = sin rastreo
  surTrack: {
    url: process.env.COOESPATRANS_INTEGRACION_URL || '',
    clave: process.env.COOESPATRANS_INTEGRACION_CLAVE || '',
    timeoutMs: Number(process.env.COOESPATRANS_INTEGRACION_TIMEOUT_MS) || 10000,
  },
  // Servidor propio de la app Sur Track nueva (conductores con cuenta activada); vacío = solo Cooespatrans
  surTrackApp: {
    url: process.env.SURTRACK_APP_INTEGRACION_URL || '',
    clave: process.env.SURTRACK_APP_INTEGRACION_CLAVE || '',
    timeoutMs: Number(process.env.SURTRACK_APP_INTEGRACION_TIMEOUT_MS) || 10000,
  },
  // Rutas sugeridas (OSRM del servidor) y búsqueda de direcciones (Nominatim de OpenStreetMap)
  mapas: {
    osrmUrl: process.env.OSRM_URL || 'http://127.0.0.1:5050',
    nominatimUrl: process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org',
  },
  rndc: {
    simuladorUrl: process.env.RNDC_SIMULADOR_URL || 'http://127.0.0.1:4010/soap/IBPMServices',
    permitirProduccion: bool(process.env.RNDC_PERMITIR_PRODUCCION, false),
    permitirPruebas: bool(process.env.RNDC_PERMITIR_PRUEBAS, true),
    timeoutMs: Number(process.env.RNDC_TIMEOUT_MS) || 90000,
    timeoutFondoMs: Number(process.env.RNDC_TIMEOUT_FONDO_MS) || 45000,   // trabajos de fondo (sincronización, masivas)
    // Protección del web service: peticiones simultáneas y pausa mínima entre peticiones (ms)
    maxConcurrentes: Math.max(1, Number(process.env.RNDC_MAX_CONCURRENTES) || 1),
    pausaMs: entero(process.env.RNDC_PAUSA_MS, 1000),
    // Pausa adicional entre placas en la actualización masiva de vehículos (ms)
    pausaMasivaMs: entero(process.env.RNDC_PAUSA_MASIVA_MS, 1500),
  },
  // Revisión de manifiestos con IA (solo para lo que las reglas no reconocen). Sin clave, la revisión usa solo reglas e historial.
  gemini: {
    clave: process.env.GEMINI_API_KEY || '',
    modelo: process.env.GEMINI_MODELO || 'gemini-4-hydrogen',
    url: (process.env.GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, ''),
    maxDia: entero(process.env.GEMINI_MAX_DIA, 150),
    pausaMs: entero(process.env.GEMINI_PAUSA_MS, 6000),
    timeoutMs: entero(process.env.GEMINI_TIMEOUT_MS, 90000),
  },
  // Asistente de ayuda con Gemini: usa la misma clave. Apagado (o sin clave) responde el motor local, sin costo.
  asistente: {
    activo: bool(process.env.ASISTENTE_GEMINI, false),
    modelo: process.env.ASISTENTE_MODELO || 'gemini-3.5-flash-lite',
    maxDia: entero(process.env.ASISTENTE_MAX_DIA, 400),
    timeoutMs: entero(process.env.ASISTENTE_TIMEOUT_MS, 12000),
  },
};

export function validarEnv() {
  if (!env.jwtSecret || env.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET debe tener al menos 32 caracteres (ver .env.example)');
  }
}
