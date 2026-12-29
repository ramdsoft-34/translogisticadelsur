// Lo que el asistente muestra además del texto: resultados reales, documentos y confirmaciones. Lo arma el servidor
// (backend/src/services/asistenteHerramientas.js y asistenteAcciones.js) con los permisos y la empresa de la sesión.
export type Tono = '' | 'ok' | 'info' | 'alerta' | 'error';
export interface PdfAsistente { tipo?: string; texto: string; url: string; nombre: string }
interface DocRndc { numero: string; radicado: string; estado: string }
export interface FilaViaje { id: string; numero: number; fecha: string; estado: string; tono: Tono; nota: string; soporte: boolean; mc: string; manifiesto: DocRndc | null; remesa: DocRndc | null; placa: string; conductor: string; cliente: string; destino: string;
  flete: number; anticipo: number; whatsapp: [string, Tono] | null; whatsappCliente: [string, Tono] | null; correo: [string, Tono] | null; gps: boolean; pdfs: PdfAsistente[] }
export interface TarjetaViajes { tipo: 'viajes' | 'documentos'; titulo: string; total: number; filas: FilaViaje[] }
interface Vence { fecha: string; tono: Tono; texto: string }
export interface TarjetaVehiculo { tipo: 'vehiculo'; titulo: string; placa: string; registrado: boolean; activo: boolean; configuracion: string; propietario: { nombre: string; documento: string } | null; tenedor: { nombre: string; documento: string } | null; soat: Vence | null; rtm: Vence | null;
  gps: { viaje: number; destino: string; activo: boolean; estado: string; alertas: string[]; lat?: number; lng?: number; velocidad?: number; hora?: string; faltanKm?: number } | null; viaje: FilaViaje | null; viajeAbierto: boolean }
export interface TarjetaPersonas { tipo: 'personas'; titulo: string; total: number; filas: { nombre: string; tipoId: string; documento: string; activo: boolean; roles: string[]; celular: string; whatsapp: boolean; licencia: (Partial<Vence> & { categoria: string }) | null; falta: string[];
  viajes: { numero: number; fecha: string; destino: string; placa: string; estado: string; tono: Tono }[] }[] }
export interface TarjetaResumen { tipo: 'resumen'; titulo: string; cifras: { texto: string; valor: number | string; nota?: string; dinero?: number; tono: Tono; ruta?: string }[] }
export type EstadoAccion = 'pendiente' | 'ejecutando' | 'lista' | 'error' | 'cancelada' | 'vencida' | 'imposible';
export interface TarjetaAccion { tipo: 'accion'; id: string; accion: 'expedir' | 'reenviar' | 'aprobar'; titulo: string; texto: string; estado: EstadoAccion; vence?: string; listos?: number;
  filas: { id: string; numero: number; placa: string; conductor: string; cliente: string; destino: string; flete: number; anticipo: number; impide: string; avisos: { titulo: string; detalle: string }[]; documento?: string; envios?: string }[];
  resultado?: { texto: string; filas: { id: string; numero: number; ok: boolean; texto: string; radicado?: string; pdf?: PdfAsistente }[] } | null }
export type TarjetaAsistente = TarjetaViajes | TarjetaVehiculo | TarjetaPersonas | TarjetaResumen | TarjetaAccion;
