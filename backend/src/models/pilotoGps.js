// Piloto de monitoreo GPS del RNDC (procesos 60 y 46). Todo lo de aquí es de prueba: nada se ha enviado al RNDC.
import mongoose from 'mongoose';
import { tenantPlugin } from './tenantPlugin.js';

const { Schema } = mongoose;
const modelo = (n, s) => mongoose.models[n] || mongoose.model(n, s);
const str = (extra = {}) => ({ type: String, trim: true, default: '', ...extra });
const usuario = { type: Schema.Types.ObjectId, ref: 'Usuario', default: null };

// Envíos de prueba de cada viaje. No se borran: anular solo los marca
const pilotoGpsSchema = new Schema({
  viaje: { type: Schema.Types.ObjectId, ref: 'Viaje', required: true },
  proceso: { type: Number, enum: [46, 60], required: true },
  punto: { type: Number, default: null },                 // 1 cargue, 2 descargue
  manifiesto: str(), radicadoManifiesto: str(),
  variables: Schema.Types.Mixed,
  detectado: Schema.Types.Mixed,                          // lo que propuso el GPS, para comparar con lo confirmado
  corregido: { type: Boolean, default: false },           // la persona cambió la hora detectada
  ok: Boolean, radicado: str(), mensaje: str(),
  anulado: { type: Boolean, default: false }, anuladoEn: Date, anuladoMotivo: str(),
  usuario,
}, { timestamps: true });
pilotoGpsSchema.plugin(tenantPlugin);
pilotoGpsSchema.index({ empresa: 1, viaje: 1, createdAt: -1 });
export const PilotoGps = modelo('PilotoGps', pilotoGpsSchema);

// Punto en el mapa de cada sede (remitente o destinatario), confirmado por una persona. Sirve para todos los viajes a esa sede
const ubicacionSedeSchema = new Schema({
  tipoId: str(), numId: str({ required: true }), sede: str(),
  lat: { type: Number, required: true }, lng: { type: Number, required: true },
  radio: { type: Number, default: 250 },                  // metros
  usuario,
}, { timestamps: true });
ubicacionSedeSchema.plugin(tenantPlugin);
ubicacionSedeSchema.index({ empresa: 1, tipoId: 1, numId: 1, sede: 1 }, { unique: true });
export const UbicacionSede = modelo('UbicacionSede', ubicacionSedeSchema);
