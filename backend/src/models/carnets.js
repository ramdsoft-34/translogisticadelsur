// Carnets de conductores: un diseño por empresa y un carnet por conductor.
// Los datos de la persona viven en Terceros y en SG-SST; aquí solo va lo que no existe allá (RH, foto y lo del carnet).
import mongoose from 'mongoose';
import { tenantPlugin } from './tenantPlugin.js';

const { Schema } = mongoose;
const modelo = (n, s) => mongoose.models[n] || mongoose.model(n, s);
const str = (o = {}) => ({ type: String, trim: true, default: '', ...o });
const fecha = { type: Date, default: null };

// tipo '' = sin definir (en el carnet: usa la de la empresa). 'meses' cuenta desde la expedición; 'fecha' es un último día fijo.
const vigencia = { tipo: str({ enum: ['', 'meses', 'fecha'] }), meses: { type: Number, default: null }, hasta: fecha };

const disenoSchema = new Schema({
  diseno: { type: Schema.Types.Mixed, default: null },            // ver disenoSchema en services/carnets/motor.js
  logo: { type: String, default: '', select: false },             // logo solo para el carnet; vacío = el de la empresa
  vigencia,                                                       // la de toda la empresa; sin definir = los meses del diseño
  version: { type: Number, default: 1 },                          // sube con cada cambio: los carnets viejos se redibujan
  consecutivo: { type: Number, default: 0 },
  enviosHasta: fecha,                                             // último envío traído de la app
  actualizadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true, minimize: false });
disenoSchema.plugin(tenantPlugin);

const carnetSchema = new Schema({
  tercero: { type: Schema.Types.ObjectId, ref: 'Tercero', required: true },
  cliente: { type: Schema.Types.ObjectId, ref: 'Cliente', default: null },   // la empresa para la que trabaja este conductor
  numero: str(),                                                  // se asigna al generar y no cambia
  token: str(),                                                   // código del QR: aleatorio, no dice nada de la persona
  rh: str(),
  // Solo si la persona no tiene perfil de SG-SST (si lo tiene, estos datos se leen y se guardan allá)
  eps: str(), arl: str(), cargo: str(), emergencia: { nombre: str(), parentesco: str(), telefono: str() },
  foto: { archivo: str(), fecha, origen: str(), por: str() },
  autorizoEn: fecha,                                              // el conductor autorizó el uso de su foto y sus datos en la app
  expedido: fecha, vence: fecha, generadoPor: str(),
  vigencia,                                                       // solo si este conductor tiene una distinta a la de la empresa
  impreso: { type: Schema.Types.Mixed, default: null },           // datos con los que se hizo el carnet
  huella: str(), version: { type: Number, default: 0 }, disenoVersion: { type: Number, default: 0 },
  anulado: { en: fecha, por: str(), motivo: str() },
  app: { solicitadoEn: fecha, version: { type: Number, default: 0 }, entregadoEn: fecha },
  // Lo que el conductor envió distinto a lo que ya hay en su registro: lo decide la oficina
  propuesta: { licenciaCategoria: str(), licenciaVence: fecha, telefono: str(), en: fecha },
  recibidoEn: fecha, ultimoEnvio: str(),
  historial: [{ _id: false, en: Date, por: String, que: String, detalle: Schema.Types.Mixed }],
}, { timestamps: true, minimize: false });
carnetSchema.plugin(tenantPlugin);
carnetSchema.index({ empresa: 1, tercero: 1 }, { unique: true });
carnetSchema.index({ empresa: 1, numero: 1 }, { unique: true, partialFilterExpression: { numero: { $gt: '' } } });
carnetSchema.index({ token: 1 }, { unique: true, partialFilterExpression: { token: { $gt: '' } } });

// Con el carnet hecho, el conductor solo cambia lo que aquí se le abre. No se borra: queda quién pidió, quién aprobó y qué cambió.
// pendiente: el conductor pidió y la oficina no ha decidido · abierta: el conductor puede enviar · las demás ya están cerradas
const solicitudSchema = new Schema({
  tercero: { type: Schema.Types.ObjectId, ref: 'Tercero', required: true },
  origen: str({ enum: ['oficina', 'conductor'] }),
  estado: str({ enum: ['pendiente', 'abierta', 'respondida', 'rechazada', 'cancelada', 'reemplazada'] }),
  campos: { type: [String], default: [] },                        // claves de los datos, y 'foto'
  pregunta: str(), mensaje: str(),                                // lo que escribe la oficina
  motivo: str(), envio: str(),                                    // lo que escribe el conductor y su envío en la app
  por: str(), decidioPor: str(), decididoEn: fecha, respuestaOficina: str(),
  respondidaEn: fecha, respuesta: str(), cambios: { type: Schema.Types.Mixed, default: null }, avisadoEn: fecha,
}, { timestamps: true, minimize: false });
solicitudSchema.plugin(tenantPlugin);
solicitudSchema.index({ empresa: 1, estado: 1, createdAt: -1 });
solicitudSchema.index({ empresa: 1, tercero: 1, createdAt: -1 });
solicitudSchema.index({ empresa: 1, envio: 1 }, { unique: true, partialFilterExpression: { envio: { $gt: '' } } });

export const SolicitudCarnet = modelo('SolicitudCarnet', solicitudSchema);
export const DisenoCarnet = modelo('DisenoCarnet', disenoSchema);
export const CarnetConductor = modelo('CarnetConductor', carnetSchema);
