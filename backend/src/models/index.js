// Modelos de datos. Todo lo operativo pertenece a una empresa (tenantPlugin).
// Solo Empresa, Municipio (catálogo oficial DIVIPOLA), el SuperAdmin y la
// auditoría de acciones globales existen sin empresa.
import mongoose from 'mongoose';
import { tenantPlugin } from './tenantPlugin.js';
import { ROLES } from '../config/permisos.js';
import { nombreCompleto } from '../utils/nombres.js';

const { Schema } = mongoose;
const modelo = (n, s) => mongoose.models[n] || mongoose.model(n, s);
const str = (extra = {}) => ({ type: String, trim: true, default: '', ...extra });
const fecha = { type: Date, default: null };
const idTercero = () => ({ tipoId: str({ uppercase: true }), numId: str() });
// Años cumplidos a hoy (null sin fecha)
export function edad(nacimiento, hoy = new Date()) {
  if (!nacimiento) return null;
  const n = new Date(nacimiento);
  let a = hoy.getUTCFullYear() - n.getUTCFullYear();
  if (hoy.getUTCMonth() < n.getUTCMonth() || (hoy.getUTCMonth() === n.getUTCMonth() && hoy.getUTCDate() < n.getUTCDate())) a -= 1;
  return a;
}

// Estado de sincronización de un maestro (tercero o vehículo) con el RNDC.
// `hash` es la huella de los datos enviados: si no cambian, no se reenvían
// (el manual indica registrar solo cuando hay cambios; si no, responde DUPLICADO).
const sincronizacion = new Schema({
  hash: str(), radicado: str(), fecha,
  verificadoEn: fecha,                    // última vez que se trajeron sus datos del RNDC
  consultadoEn: fecha,                    // última consulta de la actualización masiva (aunque el RNDC no lo tenga): permite seguir donde quedó
  estado: { type: String, enum: ['sin_enviar', 'enviado', 'error'], default: 'sin_enviar' },
  mensaje: str(),
}, { _id: false });

// ── Empresa (transportadora usuaria de la plataforma) ──────────────────────
const empresaSchema = new Schema({
  nombre: str({ required: true }),
  nit: str({ required: true }),          // sin dígito de verificación
  dv: str(),
  direccion: str(), telefono: str(), ciudad: str(), correo: str({ lowercase: true }),
  // Logo propio (data URL PNG/JPEG) para el soporte interno; no se carga salvo que se pida (+logo)
  logo: { type: String, default: '', select: false },
  // Logo de la empresa (encabezado de la remesa de los clientes); «logo» es el del soporte interno
  logoEmpresa: { type: String, default: '', select: false },
  // Posición y tamaño del logo en el soporte interno (desplazamiento en puntos y escala), con límites
  logoAjuste: { dx: { type: Number, default: 0 }, dy: { type: Number, default: 0 }, escala: { type: Number, default: 1 } },
  // Encabezado del soporte interno de los viajes con seguro (Configuración → Seguros); vacío = valores por defecto
  pdfSeguro: {
    configurado: { type: Boolean, default: false },
    logos: { type: String, enum: ['ministerio', 'soporte', 'propio', 'nombre'], default: 'soporte' },
    logo: { type: String, default: '', select: false },     // logo propio para seguros (data URL)
    logoAjuste: { dx: { type: Number, default: 0 }, dy: { type: Number, default: 0 }, escala: { type: Number, default: 1 } },
    titulo: str(), empresa: str(), nit: str(), direccion: str(), telefono: str(), ciudad: str(),
    etiquetaFecha: str(), etiquetaNumero: str(), etiquetaCodigo: str(), avisoSuperior: str(), notaInferior: str(),
  },
  activa: { type: Boolean, default: true },
  rndc: {
    ambiente: { type: String, enum: ['SIMULADO', 'PRUEBAS', 'PRODUCCION'], default: 'SIMULADO' },
    usuario: str(),                       // usuario web service asignado por el Ministerio
    razonSocial: str(),                   // nombre de la empresa tal como está registrada en el RNDC (encabezado del manifiesto)
    prefijoRemesa: str(), prefijoManifiesto: str(),
    // Sin uso desde el 26/12/2026: la marca del reemplazo la pone el sistema (numeroReemplazo en services/rndc/operaciones.js)
    marcaReemplazoRemesa: str({ default: 'A' }), marcaReemplazoManifiesto: str({ default: '.' }),
    codOrigen: str(),                     // DIVIPOLA (8 dígitos) del origen habitual
    poliza: { numero: str(), vence: fecha, aseguradoraNit: str(), dueno: str({ default: 'E' }) },
    mercancia: { codigo: str(), descripcion: str() },
    naturalezaCarga: str({ default: '1' }), tipoEmpaque: str({ default: '0' }), unidadMedida: str({ default: '1' }),
    operacion: str({ default: 'G' }),
    retefuentePct: { type: Number, default: 1 },
    reteIca: { type: Number, default: 0 },
    responsablePagoCargue: str({ default: 'E' }), responsablePagoDescargue: str({ default: 'E' }),
    horaCitaCargue: str({ default: '08:00' }), horaCitaDescargue: str({ default: '18:00' }),
    horasPactoCargue: { type: Number, default: 1 }, horasPactoDescargue: { type: Number, default: 1 },
    aceptacionElectronica: { type: Boolean, default: false },
    pagoSaldo: { type: String, enum: ['fin_de_mes', 'dias'], default: 'fin_de_mes' },
    diasPagoSaldo: { type: Number, default: 15 },
    codMunicipioPagoSaldo: str(),
    nitMonitoreoFlota: str(),
    aplicarFopat: { type: Boolean, default: false },  // RETENCIONFOPAT 0,1 % si el PBV supera 10.500 kg
    // Variables adicionales por proceso que exija el RNDC a esta empresa
    // (ej. RETENCIONFUENTEMANIFIESTO, TIPOCONSOLIDADA). Admiten marcadores {..}.
    extras: { type: [{ proceso: Number, variable: String, valor: String, _id: false }], default: [] },
    // Sincronización de cumplidos hechos en el portal del RNDC (services/rndc/sincronizacion.js)
    sincronizacion: {
      activa: { type: Boolean, default: false },   // la enciende el administrador de cada empresa
      alDia: fecha,                                // hasta cuándo se han traído los cumplidos del RNDC
      proximo: fecha, ultima: fecha, error: str(),
      ultimoResultado: { cumplidos: Number, parciales: Number, anulados: Number, pendientes: Number },
      cargaInicial: { fecha, usuario: str(), cumplidos: Number, parciales: Number, anulados: Number },
    },
    // Lectura diaria de las remesas sin factura (services/rndc/facturasRemesa.js)
    facturas: { proximo: fecha, ultima: fecha, error: str() },
  },
  // Cuenta de correo para enviar documentos (la contraseña se guarda cifrada con AES-256-GCM)
  // Meses cerrados (aaaa-mm): no se registran ni modifican viajes, liquidaciones ni asientos de esos meses
  // Rastreo GPS con la app Sur Track (por ahora a través del servidor de Cooespatrans)
  rastreo: {
    surTrack: { type: Boolean, default: false },
    velocidadMaxima: { type: Number, default: 80 },     // km/h: por encima se marca alerta
    minutosSinSenal: { type: Number, default: 10 },     // sin posición nueva por más tiempo → «Sin señal»
  },
  cierres: { type: [{ mes: String, fecha: Date, usuario: { type: Schema.Types.ObjectId, ref: 'Usuario' }, resumen: Object, archivos: [String], _id: false }], default: [] },
  // Reglas de negocio configurables sin programar (liquidación, avisos y pesos)
  reglas: {
    retefuenteConductorPct: { type: Number, default: 1 },      // % del flete
    fopatPct: { type: Number, default: 0.1 },                   // % del flete
    pbvFopat: { type: Number, default: 10500 },                 // kg: el FOPAT aplica si el PBV supera este valor
    ciudadesSinFopat: { type: [String], default: ['Pasto'] },
    // RN-05: si el anticipo es mayor o igual al flete en estos destinos, el anticipo reconocido es 0
    ciudadesAnticipoCero: { type: [String], default: ['Pasto', 'Mayorista', 'Popayán'] },
    diasAvisoDocumentos: { type: Number, default: 10 },
    retefuenteFacturaPct: { type: Number, default: 1 },
    siglasLiquidacion: str({ default: 'LC', uppercase: true }),  // cuando la liquidación mezcla empresas o la empresa no tiene siglas
    // Peso por la capacidad escrita en el destino (1.0 → 800 kg…)
    pesosPorTamano: { type: [{ tamano: String, kg: Number, _id: false }],
      default: () => [{ tamano: '1.0', kg: 800 }, { tamano: '3.0', kg: 1500 }, { tamano: '5.0', kg: 2500 }, { tamano: '6.0', kg: 5000 }] },
  },
  // WhatsApp Business (Cloud API de Meta): por defecto sale del número de Translogística;
  // la empresa puede registrar su propia cuenta y número. Los secretos van cifrados.
  whatsapp: {
    activo: { type: Boolean, default: false },
    modo: { type: String, enum: ['plataforma', 'propia'], default: 'plataforma' },
    phoneNumberId: str(), wabaId: str(),
    plantilla: str({ default: 'manifiesto_conductor' }), idioma: str({ default: 'es' }),
    // Plantilla del manifiesto al cliente (vacía = no se envía a los clientes: se activa cuando Meta la aprueba)
    plantillaCliente: str(),
    tokenCifrado: { type: String, default: '', select: false },
    appSecretCifrado: { type: String, default: '', select: false },
    webhookToken: { type: String, default: '', select: false },
  },
  // Parámetros contables (Contabilidad → Parámetros). modeloIngresos:
  //   'bruto'    → todo lo facturado es ingreso propio (4135) y el flete del conductor es costo (6155);
  //   'terceros' → ingresos recibidos para terceros (art. 102-2 E.T.): flete y auxiliar del conductor van al
  //                pasivo 2815 y solo la diferencia (comisión, 4145) es ingreso propio.
  contabilidad: {
    modeloIngresos: { type: String, enum: ['bruto', 'terceros'], default: 'bruto' },
    tipoSociedad: { type: String, enum: ['SAS', 'LTDA', 'SA', 'COOPERATIVA', 'OTRA'], default: 'SAS' },
    // Compras y retenciones (fase 2). El transporte de carga está excluido de IVA: por defecto el IVA de las
    // compras es mayor valor del gasto; si la empresa es responsable de IVA se lleva como descontable (240810).
    uvt: { type: Number, default: 52374 },
    ivaDescontable: { type: Boolean, default: false },
    agenteReteIva: { type: Boolean, default: false },
    reteIvaPct: { type: Number, default: 15 },
    gmf: { type: Boolean, default: true },          // 4 x 1000 en los egresos por bancos
    retenciones: { type: Schema.Types.Mixed, default: () => ({}) },   // { concepto: { pct, baseUvt } } que reemplazan la tabla base
    // Tributario (fase 3): ICA del municipio y calendario de vencimientos que lleva la contadora
    icaTarifaPorMil: { type: Number, default: 0 }, avisosTablerosPct: { type: Number, default: 15 }, sobretasaBomberilPct: { type: Number, default: 0 },
    vencimientos: { type: [{ obligacion: String, periodo: String, fecha: Date, _id: false }], default: [] },
    // Nómina (fase 4): salario mínimo y auxilio de transporte del año, y exoneración de aportes (art. 114-1 E.T.)
    smmlv: { type: Number, default: 1750905 }, auxilioTransporte: { type: Number, default: 249095 }, exoneradaAportes: { type: Boolean, default: true },
    prefijoDocumentoSoporte: str({ default: 'DS' }),
    // Fase 5: envío automático al RNDC (proceso 86) de las facturas electrónicas validadas por la DIAN. Lo activa el administrador.
    rndcFeAutomatico: { type: Boolean, default: false },
  },
  smtp: {
    activo: { type: Boolean, default: false },
    host: str(), puerto: { type: Number, default: 587 },
    seguridad: { type: String, enum: ['starttls', 'tls'], default: 'starttls' },   // 587 STARTTLS | 465 TLS directo
    usuario: str(), claveCifrada: { type: String, default: '', select: false },
    remitenteNombre: str(), remitenteCorreo: str({ lowercase: true }), responderA: str({ lowercase: true }),
    // Minutos sin manifiestos nuevos de un cliente antes de enviarle todos juntos en un solo correo
    agruparMinutos: { type: Number, default: 15 },
    unirPdf: { type: Boolean, default: false },   // los manifiestos de un correo van en un solo PDF
  },
  // Fase 12: encabezado de la remesa de los clientes (formato de la cooperativa) y su consecutivo
  remesaFormato: {
    logo: { type: String, default: '', select: false },      // vacío = el logo de la empresa
    nombre1: str(), nombre2: str(), nit: str(), lema: str(), resolucion: str({ maxlength: 300 }),
    siguiente: { type: Number, default: 1 },                  // próximo N° de remesa (consecutivo único de la empresa)
    porHoja: { type: Number, enum: [1, 2], default: 2 }, linea: { type: Boolean, default: true },
    ajusteLogo: { dx: { type: Number, default: 0 }, dy: { type: Number, default: 0 }, escala: { type: Number, default: 1 } },
  },
}, { timestamps: true });
empresaSchema.index({ nit: 1 }, { unique: true });

// ── Usuario ─────────────────────────────────────────────────────────────────
const usuarioSchema = new Schema({
  nombre: str({ required: true }),
  email: str({ required: true, lowercase: true }),
  passwordHash: { type: String, required: true, select: false },
  rol: { type: String, enum: Object.keys(ROLES), required: true },
  empresa: { type: Schema.Types.ObjectId, ref: 'Empresa', default: null, index: true },
  activo: { type: Boolean, default: true },
  tokenVersion: { type: Number, default: 0 },        // sube por seguridad: cierra todo (web y app)
  versionWeb: { type: Number, default: 0 },          // sube al salir de la web: la app del celular sigue abierta
  intentosFallidos: { type: Number, default: 0 },
  bloqueadoHasta: fecha,
  ultimoAcceso: fecha,
  debeCambiarClave: { type: Boolean, default: false },
  // Doble factor (TOTP, app autenticadora) — secreto cifrado con AES-256-GCM
  totp: { activo: { type: Boolean, default: false }, secreto: { type: String, default: '', select: false }, pendiente: { type: String, default: '', select: false },
    ultimoPaso: { type: Number, default: 0, select: false } },
}, { timestamps: true });
usuarioSchema.index({ email: 1 }, { unique: true });
// Un único SuperAdmin y un único Administrador por empresa (lo garantiza la base de datos).
usuarioSchema.index({ rol: 1 }, { unique: true, name: 'un_superadmin', partialFilterExpression: { rol: 'superadmin' } });
usuarioSchema.index({ empresa: 1, rol: 1 }, { unique: true, name: 'un_admin_por_empresa', partialFilterExpression: { rol: 'admin' } });
usuarioSchema.pre('validate', function () {
  if (this.rol === 'superadmin' && this.empresa) this.invalidate('empresa', 'El SuperAdmin no pertenece a una empresa');
  if (this.rol !== 'superadmin' && !this.empresa) this.invalidate('empresa', 'El usuario debe pertenecer a una empresa');
});

// Sesión de la app Sur Track (oficina), una por celular. Es de la persona, no de la empresa (igual que Usuario).
const sesionAppSchema = new Schema({
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true, index: true },
  dispositivo: { id: str(), modelo: str(), android: str(), appVersion: str() },
  tokenVersion: { type: Number, default: 0 },
  renovacionHash: { type: String, required: true, unique: true },
  anteriorHash: { type: String, index: true },
  generacion: { type: Number, default: 0 },
  confirmada: { type: Boolean, default: true },      // la app ya usó los últimos tokens entregados
  revocada: { type: Boolean, default: false },
  motivo: str(),
  ultimoUso: fecha,
}, { timestamps: true });

// ── Municipios DIVIPOLA (catálogo oficial, global) ─────────────────────────
const municipioSchema = new Schema({
  codigo: str({ required: true }),       // 8 dígitos (código RNDC)
  nombre: str({ required: true }),
  departamento: str(),
  busqueda: str(),                       // nombre normalizado para buscar
});
municipioSchema.index({ codigo: 1 }, { unique: true });
municipioSchema.index({ busqueda: 1 });

// ── Cliente (generador de carga / remitente) ────────────────────────────────
const clienteSchema = new Schema({
  nombre: str({ required: true }),
  tipoId: str({ default: 'N', uppercase: true }),
  nit: str(), dv: str(), razonSocial: str(),
  sedeRemitente: str(),
  correos: { type: [String], default: [] },
  whatsapp: str(),                       // número para el reporte de vehículos (opcional)
  // Números de WhatsApp que reciben los manifiestos aceptados (además del conductor). Solo los activos reciben.
  whatsappManifiestos: {
    type: [new Schema({ nombre: str({ maxlength: 60 }), numero: str({ maxlength: 12 }), activo: { type: Boolean, default: true } }, { _id: false })],
    default: [],
  },
  siglas: str({ uppercase: true, maxlength: 6 }),   // numeración de las liquidaciones de conductores (COR-0001)
  // RN-15: cómo se factura el auxiliar a este cliente
  //   registrado: lo registrado en el viaje · sin: nunca se cobra · incluido: va dentro de la tarifa
  //   sin_anticipo: se cobra un valor fijo por viaje sin anticipo
  politicaAuxiliar: { type: String, enum: ['registrado', 'sin', 'incluido', 'sin_anticipo'], default: 'registrado' },
  valorAuxiliarSinAnticipo: { type: Number, default: 30000, min: 0 },
  // Sus viajes se pueden marcar como «seguro»: el manifiesto se anula al día siguiente antes de las 9:00 a. m.
  seguros: { type: Boolean, default: false },
  // Cargues del día que reporta el jefe de bodega por un enlace de WhatsApp (urbanos y correrías)
  bodega: {
    activa: { type: Boolean, default: false },
    jefes: { type: [{ _id: false, nombre: str({ maxlength: 80 }), cedula: str({ maxlength: 15 }), celular: str({ maxlength: 15 }) }], default: [] },
    envioAutomatico: { type: Boolean, default: false },
    hora: str({ default: '06:30', maxlength: 5 }),                 // HH:MM, hora de Colombia
    dias: { type: [Number], default: [1, 2, 3, 4, 5, 6] },          // 0 domingo … 6 sábado
    manifiestoUrbanos: { type: Boolean, default: false },          // valor inicial al revisar (se puede cambiar por viaje)
    manifiestoCorrerias: { type: Boolean, default: true },
    auxiliarPagado: { type: Boolean, default: true },
    fijadas: { type: [String], default: [] },                      // placas que salen siempre en el formulario
    quitadas: { type: [String], default: [] },                     // placas que no salen aunque carguen seguido
    // Pestaña en la que sale cada placa en el formulario (si no se elige: la de sus viajes; si nunca ha cargado, las dos)
    tiposPlaca: { type: [{ _id: false, placa: str({ uppercase: true, maxlength: 8 }), tipo: { type: String, enum: ['urbano', 'correria', 'ambos'] } }], default: [] },
  },
  activo: { type: Boolean, default: true },
  // Envío de documentos por correo cuando el RNDC acepta remesa y manifiesto
  envios: {
    activo: { type: Boolean, default: false },
    destinatarios: { type: [String], default: [] },
    cc: { type: [String], default: [] },
    documentos: {
      manifiesto: { type: Boolean, default: true },      // PDF del manifiesto adjunto
      salida: { type: Boolean, default: false },         // correo de autorización de salida
    },
    salida: { asunto: str(), cuerpo: str({ maxlength: 3000 }) },
  },
  // Correos de relaciones de viajes (aparte de los de manifiestos)
  enviosRelaciones: { destinatarios: { type: [String], default: [] }, cc: { type: [String], default: [] },
    // Fase 11: asunto y mensaje propios de la empresa (vacío = la plantilla general), con datos como {empresa} y {periodo}
    plantilla: { asunto: str({ maxlength: 200 }), cuerpo: str({ maxlength: 3000 }) } },
  // Fase 11: contactos de la empresa para mandarles la relación por WhatsApp
  contactosWhatsapp: { type: [{ _id: false, nombre: str(), cargo: str(), celular: str() }], default: [] },
  // Fase 12: datos fijos de la remesa de este cliente (todos editables) y su logo (data URL; no se carga salvo que se pida)
  remesaFormato: {
    logo: { type: String, default: '', select: false },
    remitente: str(), ciudadOrigen: str(), direccion: str(), sector: str(), destinatario: str(),
    cantidad: str(), clase: str(), contenido: str(),
    ajusteLogo: { dx: { type: Number, default: 0 }, dy: { type: Number, default: 0 }, escala: { type: Number, default: 1 } },
  },
}, { timestamps: true });
clienteSchema.plugin(tenantPlugin);
clienteSchema.index({ empresa: 1, nombre: 1 }, { unique: true, collation: { locale: 'es', strength: 1 } });

// ── Destino / tarifa de un cliente ──────────────────────────────────────────
const tarifaSchema = new Schema({
  cliente: { type: Schema.Types.ObjectId, ref: 'Cliente', required: true },
  destino: str({ required: true }),
  codMunicipio: str(),                   // DIVIPOLA del destino
  tipoCobro: { type: String, enum: ['viaje', 'unidad'], default: 'viaje' },
  tarifaCliente: { type: Number, default: 0, min: 0 },
  tarifaAuxiliar: { type: Number, default: 0, min: 0 },
  fleteConductor: { type: Number, default: 0, min: 0 },
  auxiliarPagado: { type: Number, default: 0, min: 0 },
  anticipoHabitual: { type: Number, default: 0, min: 0 },
  pesoKg: { type: Number, default: 0, min: 0 },
  operacion: str(),                      // vacío = la de la empresa (ej. U = urbano)
  destinatario: { tipoId: str({ uppercase: true }), numId: str(), sede: str() },
  // Fase 11: grupo de la relación de cobro (p. ej. Viajeros o TAT). Vacío = sin grupo.
  grupoRelacion: str({ maxlength: 30 }),
  activo: { type: Boolean, default: true },
}, { timestamps: true });
tarifaSchema.plugin(tenantPlugin);
tarifaSchema.index({ empresa: 1, cliente: 1, destino: 1 }, { unique: true, collation: { locale: 'es', strength: 1 } });

// ── Tercero (conductores, propietarios, tenedores, titulares, destinatarios) ─
const terceroSchema = new Schema({
  tipoId: str({ required: true, uppercase: true }),   // C N P E T U
  numId: str({ required: true }),
  nombres: str(),                                     // o razón social (lo trae el RNDC; puede quedar vacío)
  apellido1: str(), apellido2: str(),
  sede: { codigo: str(), nombre: str() },
  telefono: str(), celular: str(), direccion: str(), codMunicipio: str(),
  whatsappAutorizado: { type: Boolean, default: false },   // autorizó recibir sus manifiestos por WhatsApp
  // Último celular al que WhatsApp no pudo entregar (Meta 131026): no se le insiste hasta corregirlo o reintentarlo a propósito
  whatsappFallo: { telefono: str(), codigo: Number, en: fecha },
  correo: str({ lowercase: true }),
  licencia: { categoria: str(), numero: str(), vence: fecha },
  fechaNacimiento: fecha,
  // Placas que maneja el conductor; la principal se propone al registrar viajes
  placas: { type: [String], default: [] }, placaPrincipal: str({ uppercase: true }),
  banco: { entidad: str(), tipoCuenta: str(), cuenta: str() },
  roles: { type: [String], default: [] },
  // activo: false = histórico (se conserva y se puede buscar, pero no sale en las listas). ultimoUso: último viaje,
  // manifiesto o remesa donde apareció (services/usoMaestros.js); null = sin movimientos registrados
  activo: { type: Boolean, default: true }, ultimoUso: fecha,
  // Registro repetido que se unió a otro (queda archivado: no sale en listas, pero lo radicado lo sigue encontrando)
  unidoA: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null }, unidoEn: fecha,
  rndc: { type: sincronizacion, default: () => ({}) },
}, { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } });
terceroSchema.plugin(tenantPlugin);
terceroSchema.index({ empresa: 1, tipoId: 1, numId: 1, 'sede.codigo': 1 }, { unique: true });
// Índices de listas según la regla ESR de MongoDB (igualdad → orden → rango) y con el mismo orden que usa la consulta,
// para que la página salga del índice sin ordenar en memoria.
terceroSchema.index({ empresa: 1, nombres: 1, apellido1: 1, _id: 1 });
// Activos / históricos, en el orden de la lista (primero los activos)
terceroSchema.index({ empresa: 1, activo: -1, nombres: 1, apellido1: 1, _id: 1 });
terceroSchema.index({ empresa: 1, ultimoUso: -1 });
// Una persona (cédula, pasaporte…) no se repite en la empresa; con NIT sí, una por sede
terceroSchema.pre('save', async function () {
  if (this.tipoId === 'N' || (!this.isNew && !this.isModified('numId') && !this.isModified('tipoId'))) return;
  const otro = await this.constructor.findOne({ empresa: this.empresa, tipoId: { $ne: 'N' }, numId: this.numId, _id: { $ne: this._id } }).select('_id').lean();
  if (otro) { const e = new Error(`Ya existe una persona con el documento ${this.numId}`); e.status = 409; throw e; }
});
terceroSchema.virtual('nombreCompleto').get(function () {
  return nombreCompleto(this);
});
terceroSchema.virtual('edad').get(function () { return edad(this.fechaNacimiento); });

// ── Vehículo / remolque ─────────────────────────────────────────────────────
const vehiculoSchema = new Schema({
  placa: str({ required: true, uppercase: true }),
  clase: { type: String, enum: ['vehiculo', 'remolque'], default: 'vehiculo' },
  configuracion: str(),                               // código RNDC de configuración
  configuracionNombre: str(),                         // ej. 2, 3, 2S2, 3S3 (va en el QR del manifiesto)
  marcaNombre: str(), aseguradoraSoat: str(),
  marca: str(), linea: str(), ejes: { type: Number, default: null },
  modelo: { type: Number, default: null }, color: str(), carroceria: str(), combustible: str(),
  pesoVacio: { type: Number, default: null }, capacidad: { type: Number, default: null },
  pbv: { type: Number, default: null }, unidadMedida: str({ default: '1' }),
  // true si el RNDC exige la retención FOPAT para este vehículo (se aprende del rechazo MAN275)
  aplicaFopat: { type: Boolean, default: null },
  soat: { numero: str(), vence: fecha, aseguradoraNit: str() },
  // Última respuesta del RNA (proceso 48 del RNDC): sirve 12 horas para validar antes de expedir (services/rndc/rna.js)
  rna: { type: new Schema({ consultadoEn: fecha, encontrado: { type: Boolean, default: false }, estadoMatricula: str(), fechaBloqueo: fecha, fechaDesbloqueo: fecha,
    configuracion: str(), pbv: Number, soatVence: fecha, rtmVence: fecha, clase: str(), servicio: str(), modalidad: str(), ejes: Number, capacidad: Number,
    fechaMatricula: fecha }, { _id: false }), default: undefined },
  venceTecnomecanica: fecha,
  propietario: idTercero(), tenedor: idTercero(),
  conductorHabitual: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null },
  titularHabitual: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null },
  activo: { type: Boolean, default: true }, ultimoUso: fecha,   // igual que en Tercero
  rndc: { type: sincronizacion, default: () => ({}) },
  surTrack: { choferId: str(), vinculado: fecha },   // conductor de Sur Track que usa este vehículo
}, { timestamps: true });
vehiculoSchema.plugin(tenantPlugin);
vehiculoSchema.index({ empresa: 1, placa: 1 }, { unique: true });
vehiculoSchema.index({ empresa: 1, activo: -1, placa: 1 });
vehiculoSchema.index({ empresa: 1, ultimoUso: -1 });

// ── Viaje (bitácora + documentos RNDC del viaje) ────────────────────────────
const documentoRndc = new Schema({
  numero: str(), radicado: str(), qr: str(), qrObs: str(), fecha,
  estado: { type: String, enum: ['', 'aceptado', 'rechazado', 'anulado'], default: '' },
  anuladoEn: fecha,                     // momento exacto de la anulación (se muestra como hora en las listas)
  mensaje: str(),
  origen: { type: String, enum: ['', 'plataforma', 'portal'], default: '' },   // cumplidos: enviado desde aquí o hecho en el portal del RNDC
}, { _id: false });
const nuevoDoc = () => ({});

const viajeSchema = new Schema({
  numero: { type: Number, required: true },
  fecha: { type: Date, required: true },
  cliente: { type: Schema.Types.ObjectId, ref: 'Cliente', required: true },
  tarifaRef: { type: Schema.Types.ObjectId, ref: 'Tarifa', default: null },
  destino: str({ required: true }),
  codOrigen: str(), codDestino: str(),
  codDestinoManifiesto: str(),
  verificadoRndc: fecha,                // última verificación de vehículo y personas contra el RNDC antes de enviar          // fijado a mano cuando el RNDC tiene la sede del destinatario en otro lugar (MAN354)
  placa: str({ required: true, uppercase: true }),
  remolque: str({ uppercase: true }),
  conductor: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null },   // obligatorio al registrar (lo exige la API)
  conductorNombre: str(),                             // nombre tal como se registró (respaldo de viajes históricos)
  noDuplicado: { type: Boolean, default: false },     // revisado: es otro viaje aunque coincida en placa y día con otro
  titular: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null },  // vacío = el conductor
  // Remitente (dónde se carga): vacío = el cliente en su sede del municipio de origen o la de su ficha.
  // Puede ser otra sede del cliente u otra empresa; el cliente sigue como propietario de la carga.
  remitente: { tipoId: str({ uppercase: true }), numId: str(), sede: str() },
  destinatario: { tipoId: str({ uppercase: true }), numId: str(), sede: str() },
  pesoKg: { type: Number, default: 0, min: 0 },
  cantidad: { type: Number, default: 1, min: 0 },     // viajes o unidades (tarifa por unidad)
  conAuxiliar: { type: Boolean, default: false },
  diasAuxiliar: { type: Number, default: 0, min: 0 },   // cantidad de auxiliares o días de auxiliar (0 = uno por unidad)
  // Auxiliar ya pagado al conductor (se entrega el día del reporte): en su liquidación se muestra pero no se suma al saldo.
  // null = según la regla: reportado el mismo día → pagado; registrado después (relación de fletes) → pendiente
  auxiliarPagado: { type: Boolean, default: null },
  planilla: str(),                                      // N° de planilla del cliente (si aplica)
  tarifa: { type: Number, default: 0, min: 0 },
  flete: { type: Number, default: 0, min: 0 },
  anticipo: { type: Number, default: 0, min: 0 },
  // Valores escritos a mano desde la relación de cobro: reemplazan la tarifa y el auxiliar del destino (null = los del destino)
  cobroManual: { tarifa: { type: Number, default: null, min: 0 }, auxiliar: { type: Number, default: null, min: 0 } },
  observaciones: str({ maxlength: 500 }),
  // registrado → remesa (remesa aceptada) → manifestado → cumplido | anulado
  estado: { type: String, enum: ['registrado', 'remesa', 'manifestado', 'cumplido', 'anulado'], default: 'registrado' },
  remesa: { type: documentoRndc, default: nuevoDoc },
  manifiesto: { type: documentoRndc, default: nuevoDoc },
  cumplidoRemesa: { type: documentoRndc, default: nuevoDoc },
  cumplidoManifiesto: { type: documentoRndc, default: nuevoDoc },
  // Última vez que se consultó en el RNDC si el manifiesto ya está cumplido, y lo que respondió
  consultaCumplido: {
    fecha, resultado: { type: String, enum: ['', 'cumplido', 'parcial', 'pendiente', 'anulado'], default: '' },
    alerta: str(),                      // diferencia que debe revisar una persona (no cambia nada por sí sola)
  },
  // Último cumplido anulado de cada documento: la tarea automática no vuelve a anotar ese ni uno anterior (sincronizacion.js)
  cumplidoAnulado: { remesa: { radicado: str(), fecha }, manifiesto: { radicado: str(), fecha } },
  // Correcciones de la remesa aceptadas por el RNDC (proceso 38): «variables» manda sobre lo enviado al expedirla
  correccionesRemesa: { type: [{ _id: false, fecha: Date, remesa: String, cambio: String, motivo: String, antes: String, despues: String, radicado: String,
    variables: Schema.Types.Mixed, usuario: { type: Schema.Types.ObjectId, ref: 'Usuario' } }], default: undefined },
  // Valores en dinero leídos del RNDC para cruzarlos con el pago al conductor (services/rndc/valoresRndc.js)
  valoresRndc: { type: new Schema({
    manifiesto: { type: new Schema({ numero: str(), radicado: str(), leidoEn: fecha, flete: Number, anticipo: Number, retefuente: Number, ica: Number, fopat: Number }, { _id: false }), default: undefined },
    cumplido: { type: new Schema({ numero: str(), radicado: str(), leidoEn: fecha, adicionalCargue: Number, adicionalDescargue: Number, adicionalFlete: Number, descuento: Number, sobreanticipo: Number,
      fopat: Number, motivoAdicional: str(), motivoDescuento: str() }, { _id: false }), default: undefined },
    intentos: { type: Schema.Types.Mixed, default: undefined },
  }, { _id: false }), default: undefined },
  liquidacion: { type: Schema.Types.ObjectId, ref: 'Liquidacion', default: null },
  manifiestoReemplazado: str(),
  // Número anulado de cada documento: mientras el reemplazo no sea aceptado, se expide con ese número + la marca
  anuladoBase: { remesa: str(), manifiesto: str() },
  // Pago al conductor (liquidación del conductor) y soporte interno MC/RC para viajes sin RNDC
  liquidacionConductor: { type: Schema.Types.ObjectId, ref: 'LiquidacionConductor', default: null },
  facturaCont: { type: Schema.Types.ObjectId, ref: 'FacturaCont', default: null },   // factura contable que lo cobró
  // Licencia del conductor guardada con el viaje («categoría-número»; va en el reporte de WhatsApp), como en la plantilla
  licencia: str(),
  // Estado del soporte: '' vigente, 'cumplido' (entregado) o 'anulado'. Al reemplazar uno anulado el anterior queda en «anteriores».
  soporteInterno: {
    mc: str(), rc: str(), codigo: str(), fecha,
    estado: { type: String, enum: ['', 'cumplido', 'anulado'], default: '' },
    cumplido: { fecha, llegada: fecha, cantidad: { type: Number, default: null }, observaciones: str(), usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null } },
    anulado: { fecha, motivo: str(), usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null } },
    anteriores: { type: [{ _id: false, mc: String, rc: String, codigo: String, fecha: Date, anuladoEn: Date, motivo: String }], default: [] },
  },
  // Valores del formulario del RNDC corregidos a mano en la expedición (variable → valor); se aplican al enviar
  ajustesRndc: { remesa: { type: Schema.Types.Mixed, default: {} }, manifiesto: { type: Schema.Types.Mixed, default: {} } },
  // Casillas marcadas en «Expedir»: papeles vigentes en el RUNT y placa con omisiones ya autorizada. Valen para esa placa y esas
  // fechas del RNA (services/rndc/rna.js); al cambiar la placa se borran
  confirmacionRna: { type: new Schema({ placa: str(), papeles: { type: [{ _id: false, codigo: String, vence: Date }], default: [] }, omisiones: { type: Boolean, default: false },
    usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null }, usuarioNombre: str(), fecha }, { _id: false }), default: undefined },
  // Rastreo GPS con Sur Track: el viaje es la única fuente; el GPS lo envía la app del conductor
  rastreo: {
    activo: { type: Boolean, default: false },
    estado: { type: String, enum: ['', 'esperando', 'en_ruta', 'detenido', 'sin_senal', 'finalizado', 'error'], default: '' },
    origen: str(),                  // 'translogistica' (activado aquí) o 'cooespatrans' (enlazado desde allá)
    servidor: str(),                // 'app' (servidor de la app nueva) o '' (Cooespatrans, la app anterior)
    externoId: str(), codigoExterno: str(),
    activado: fecha, activadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
    finalizado: fecha, error: str(),
    ultima: { lat: Number, lng: Number, velocidad: Number, rumbo: Number, hora: Date },
    // Modalidad: solo destino (punto final y ruta sugerida) o con clientes (paradas que el conductor ve en Sur Track)
    modalidad: { type: String, enum: ['', 'destino', 'clientes'], default: '' },
    destino: { nombre: str(), lat: Number, lng: Number },
    clientes: { type: [{ _id: false, nombre: str(), direccion: str(), ciudad: str(), telefono: str(), documento: str(), factura: str(),
      valor: { type: Number, default: 0 }, lat: Number, lng: Number, externoId: str(),
      ubicacion: str(),   // cómo se ubicó: 'direccion' (búsqueda automática) o 'mapa' (punto marcado a mano)
      estadoEntrega: str({ default: 'pendiente' }), valorRecibido: { type: Number, default: 0 }, fechaEntrega: fecha,
      // Dónde y cómo se hizo la entrega (lo registra el conductor en Sur Track)
      entrega: { lat: Number, lng: Number, aproximada: Boolean, observacion: String, fotos: [String], conductor: String } }], default: [] },
    // Registro de seguimiento (historial de monitoreo) y resumen al terminar
    eventos: { type: [{ _id: false, fecha: Date, tipo: String, detalle: String }], default: [] },
    resumen: { km: Number, velocidadMaxima: Number, puntos: Number, inicio: Date, fin: Date, excesos: Number, limiteVelocidad: Number, paradas: Number, minutosParados: Number, minutosLentos: Number },
  },
  // Números escritos a mano para el próximo envío (p. ej. tras un DUPLICADO del RNDC)
  numerosManuales: { remesa: str(), manifiesto: str() },   // la marca del final puede ir en minúscula (R100a)
  // No todos los viajes generan remesa y manifiesto (p. ej. carga propia o urbana).
  requiereManifiesto: { type: Boolean, default: true },
  // Dónde se creó: en Viajes (bitácora) o directamente en Manifiestos RNDC
  origen: { type: String, enum: ['viajes', 'manifiesto'], default: 'viajes' },
  // Importado de la plantilla de Excel: sus documentos RNDC se gestionaron fuera de la
  // plataforma, por eso no aparece en «Por enviar» hasta que un usuario lo habilite.
  historico: { type: Boolean, default: false },
  registroMasivo: { type: Boolean, default: false },   // fase 11: creado con el registro masivo
  // Seguro (cliente con «seguros»): manifiesto normal que se anula al día siguiente antes de las 9:00 a. m.
  seguro: { marcado: { type: Boolean, default: false }, fecha, usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null } },
  reporteWhatsapp: { fecha, usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null } },                      // manifiesto anulado que reemplaza el nuevo
  enviandoRndc: fecha,                                // bloqueo para no enviar dos veces a la vez
  creadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
  actualizadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
viajeSchema.plugin(tenantPlugin);
viajeSchema.pre('save', function () { if (!this.isNew && this.isModified('placa')) this.confirmacionRna = undefined; });
viajeSchema.index({ empresa: 1, numero: 1 }, { unique: true });
viajeSchema.index({ empresa: 1, fecha: -1, numero: -1 });
viajeSchema.index({ empresa: 1, estado: 1, fecha: -1, numero: -1 });
viajeSchema.index({ empresa: 1, cliente: 1, fecha: -1, numero: -1 });
viajeSchema.index({ empresa: 1, 'manifiesto.numero': 1 });
viajeSchema.index({ empresa: 1, 'rastreo.activo': 1 });
viajeSchema.index({ empresa: 1, 'rastreo.activado': -1 });

// ── Recorrido GPS guardado al terminar el rastreo (el historial no depende de Sur Track) ──
const recorridoRastreoSchema = new Schema({
  viaje: { type: Schema.Types.ObjectId, ref: 'Viaje', required: true },
  puntos: { type: [[Number]], default: [] },          // [lat, lng, velocidad km/h, hora (ms)]
  ruta: { type: [[Number]], default: [] },            // ruta sugerida [lat, lng]
}, { timestamps: true });
recorridoRastreoSchema.plugin(tenantPlugin);
recorridoRastreoSchema.index({ empresa: 1, viaje: 1 }, { unique: true });

// ── Plantillas del reporte de WhatsApp ──────────────────────────────────────
// Texto con marcadores {conductor}, {placa}, {flete}… (ver services/whatsapp.js).
const plantillaWhatsappSchema = new Schema({
  nombre: str({ required: true, maxlength: 60 }),
  encabezado: str({ maxlength: 1000 }),       // una vez por mensaje (saludo, fecha, cliente)
  linea: str({ required: true, maxlength: 1000 }),  // una vez por viaje
  separador: { type: String, enum: ['blanco', 'linea', 'guiones'], default: 'blanco' },
  pie: str({ maxlength: 1000 }),              // al final del mensaje (totales, firma)
  predeterminada: { type: Boolean, default: false },
  creadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
plantillaWhatsappSchema.plugin(tenantPlugin);
plantillaWhatsappSchema.index({ empresa: 1, nombre: 1 }, { unique: true, collation: { locale: 'es', strength: 1 } });

// ── Envíos de documentos por correo (trazabilidad y reintentos) ─────────────
const envioCorreoSchema = new Schema({
  viaje: { type: Schema.Types.ObjectId, ref: 'Viaje', default: null },   // vacío en las relaciones (varios viajes)
  cliente: { type: Schema.Types.ObjectId, ref: 'Cliente', default: null },
  tipo: { type: String, enum: ['manifiesto', 'salida', 'relacion', 'manual'], required: true },
  adjuntos: { type: [String], default: [] },      // nombres de los archivos adjuntos (relaciones y envíos manuales)
  documento: str(),                         // n.° del manifiesto
  destinatarios: { type: [String], default: [] }, cc: { type: [String], default: [] },
  asunto: str(),
  // por_aprobar: creado al aceptarse el manifiesto; solo sale cuando alguien lo aprueba en «Manifestados»
  estado: { type: String, enum: ['por_aprobar', 'pendiente', 'enviando', 'enviado', 'error', 'descartado'], default: 'pendiente' },
  intentos: { type: Number, default: 0 },
  aprobadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null }, aprobadoEn: fecha,
  error: str(), idMensaje: str(), respuesta: str(),
  enviadoEn: fecha,
  // Error temporal del servidor de correo: queda «pendiente» y se reintenta solo a esta hora (ver services/erroresCorreo.js)
  reintentarEn: fecha,
  origen: { type: String, enum: ['automatico', 'manual'], default: 'automatico' },
  grupo: { type: Schema.Types.ObjectId, default: null },   // manifiestos que salieron en el mismo correo
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
envioCorreoSchema.plugin(tenantPlugin);
envioCorreoSchema.index({ empresa: 1, viaje: 1, createdAt: -1 });
envioCorreoSchema.index({ empresa: 1, estado: 1, createdAt: -1, _id: -1 });
envioCorreoSchema.index({ empresa: 1, createdAt: -1, _id: -1 });

// ── Cuenta de WhatsApp de Translogística, compartida por las empresas sin número propio (global) ──
const plataformaWhatsappSchema = new Schema({
  clave: { type: String, default: 'whatsapp', unique: true, immutable: true },
  activo: { type: Boolean, default: false },
  phoneNumberId: str(), wabaId: str(),
  plantilla: str({ default: 'manifiesto_conductor' }), idioma: str({ default: 'es' }),
  plantillaCliente: str(),                 // manifiesto al cliente (vacía = desactivado)
  tokenCifrado: { type: String, default: '', select: false },
  appSecretCifrado: { type: String, default: '', select: false },
  webhookToken: { type: String, default: '', select: false },
}, { timestamps: true });

// ── Manifiestos enviados al conductor por WhatsApp Business ─────────────────
const envioWhatsappSchema = new Schema({
  // Manifiesto y soporte van a un viaje; la solicitud al jefe de bodega va a un cliente (sin viaje)
  viaje: { type: Schema.Types.ObjectId, ref: 'Viaje', default: null, required: function requerido() { return this.tipo !== 'bodega'; } },
  conductor: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null },
  // soporte: interno MC/RC en viajes sin RNDC · bodega: enlace del día al jefe de bodega del cliente
  tipo: { type: String, enum: ['manifiesto', 'soporte', 'bodega'], default: 'manifiesto' },
  cliente: { type: Schema.Types.ObjectId, ref: 'Cliente', default: null },
  // A quién va el manifiesto: al conductor del viaje o a un número de WhatsApp del cliente («destinatario» y «telefono»)
  para: { type: String, enum: ['conductor', 'cliente'], default: 'conductor' },
  grupo: { type: Schema.Types.ObjectId, default: null },   // envíos al cliente aprobados en la misma tanda (cada uno es su mensaje con su PDF)
  reporteBodega: { type: Schema.Types.ObjectId, ref: 'ReporteBodega', default: null },
  destinatario: str(),                      // a quién (el jefe de bodega; el conductor va en «conductor»)
  documento: str(),                         // n.° del manifiesto (o MC del soporte interno)
  telefono: str(),
  cuenta: { type: String, enum: ['plataforma', 'propia'], default: 'plataforma' },   // de qué número salió (para el cobro)
  // por_aprobar: creado al aceptarse el manifiesto; solo sale cuando alguien lo aprueba
  estado: { type: String, enum: ['por_aprobar', 'pendiente', 'enviando', 'enviado', 'entregado', 'leido', 'error', 'descartado'], default: 'por_aprobar' },
  intentos: { type: Number, default: 0 },
  idMensaje: str(), error: str(),
  causa: str(),                             // código estable del error (ver services/erroresWhatsapp.js CAUSAS)
  // Cómo se corrigió desde la ventana de errores (para reconocer el problema y su solución la próxima vez)
  solucion: { accion: str(), detalle: str(), usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null }, en: fecha },
  aprobadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null }, aprobadoEn: fecha,
  enviadoEn: fecha, entregadoEn: fecha, leidoEn: fecha,
  origen: { type: String, enum: ['automatico', 'manual'], default: 'automatico' },
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
envioWhatsappSchema.plugin(tenantPlugin);
envioWhatsappSchema.index({ empresa: 1, viaje: 1, createdAt: -1 });
envioWhatsappSchema.index({ empresa: 1, idMensaje: 1 });
envioWhatsappSchema.index({ empresa: 1, updatedAt: -1, _id: -1 });
envioWhatsappSchema.index({ empresa: 1, enviadoEn: -1 });
envioWhatsappSchema.index({ empresa: 1, para: 1, cliente: 1, telefono: 1, estado: 1 });
envioWhatsappSchema.index({ empresa: 1, grupo: 1 }, { partialFilterExpression: { grupo: { $type: 'objectId' } } });

// ── Mensajes que la gente le escribe al número de WhatsApp (solo lectura en la plataforma) ──
const mensajeWhatsappSchema = new Schema({
  cuenta: { type: String, enum: ['plataforma', 'propia'], default: 'propia' },
  idMensaje: str(),                         // id de Meta (evita guardar dos veces el mismo aviso)
  de: str(), nombre: str(),                 // número (57…) y nombre del perfil de WhatsApp
  conductor: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null },
  tipo: str(), texto: str(),                // text, image, audio, document… (sin descargar archivos)
  fecha: { type: Date, default: Date.now },
}, { timestamps: true });
mensajeWhatsappSchema.plugin(tenantPlugin);
mensajeWhatsappSchema.index({ empresa: 1, fecha: -1, _id: -1 });
mensajeWhatsappSchema.index({ empresa: 1, idMensaje: 1 }, { unique: true, partialFilterExpression: { idMensaje: { $gt: '' } } });

// ── Liquidación de fletes (relación para facturar y pagar) ──────────────────
const liquidacionSchema = new Schema({
  numero: { type: Number, required: true },
  cliente: { type: Schema.Types.ObjectId, ref: 'Cliente', required: true },
  desde: { type: Date, required: true }, hasta: { type: Date, required: true },
  titulo: str(),
  viajes: [{ type: Schema.Types.ObjectId, ref: 'Viaje' }],
  lineas: { type: Array, default: [] },   // copia calculada al generar
  totales: { type: Object, default: {} },
  estado: { type: String, enum: ['borrador', 'facturada', 'anulada'], default: 'borrador' },
  creadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
liquidacionSchema.plugin(tenantPlugin);
liquidacionSchema.index({ empresa: 1, numero: 1 }, { unique: true });

// ── Transacciones con el RNDC (la clave nunca se guarda) ────────────────────
const transaccionSchema = new Schema({
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
  ambiente: str(), url: str(),
  tipo: Number, proceso: Number,
  referencia: str(),                     // ej. "Viaje 15" o "Placa ABC123"
  viaje: { type: Schema.Types.ObjectId, ref: 'Viaje', default: null },
  solicitud: str(),                      // XML con la clave oculta
  respuesta: str(),
  ok: { type: Boolean, default: false },
  radicado: str(), mensaje: str(),
  duracionMs: { type: Number, default: 0 },
}, { timestamps: true });
transaccionSchema.plugin(tenantPlugin);
transaccionSchema.index({ empresa: 1, createdAt: -1, _id: -1 });
transaccionSchema.index({ empresa: 1, viaje: 1, createdAt: -1 });

// ── Contadores atómicos por empresa (viajes, remesas, manifiestos…) ─────────
const contadorSchema = new Schema({ clave: str({ required: true }), valor: { type: Number, default: 0 } });
contadorSchema.plugin(tenantPlugin);
contadorSchema.index({ empresa: 1, clave: 1 }, { unique: true });

// ── Auditoría ───────────────────────────────────────────────────────────────
const auditoriaSchema = new Schema({
  empresa: { type: Schema.Types.ObjectId, ref: 'Empresa', default: null, index: true }, // null = acción global
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
  usuarioNombre: str(),
  accion: str({ required: true }),
  entidad: str(), entidadId: str(),
  detalle: { type: Object, default: {} },
  ip: str(),
  resultado: { type: String, enum: ['exito', 'fallo', 'denegado'], default: 'exito' },
  // Cadena de integridad (una por empresa y otra para las acciones globales):
  // hash = SHA-256(hash anterior + contenido). Alterar o borrar un registro rompe la cadena.
  cadena: str({ required: true }),
  seq: { type: Number, required: true },
  hashPrevio: str(),
  hash: str({ required: true }),
  // minimize: false conserva los objetos vacíos del detalle tal como se calculó el hash
}, { timestamps: { createdAt: true, updatedAt: false }, minimize: false });
auditoriaSchema.index({ empresa: 1, createdAt: -1, seq: -1 });
auditoriaSchema.index({ cadena: 1, seq: 1 }, { unique: true });
auditoriaSchema.index({ usuario: 1, accion: 1, seq: -1 });   // conversación de cada usuario con el asistente
// Registro de solo inserción: se bloquea cualquier modificación o borrado desde la aplicación.
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
  auditoriaSchema.pre(op, function () { throw new Error('La auditoría no se puede modificar ni borrar'); });
}
auditoriaSchema.pre('save', function () { if (!this.isNew) throw new Error('La auditoría no se puede modificar'); });

// ── Préstamos y descuentos a conductores (averías, faltantes…) ─────────────
// Plan de cuotas quincenales (día 15 y último día del mes) con interés mensual y cuota fija.
const cuotaSchema = new Schema({
  n: Number, fecha: Date, valor: Number, capital: Number, interes: Number, saldoCapital: Number,
  abonado: { type: Number, default: 0 }, fechaAbono: fecha, liquidacion: str(),
}, { _id: false });
const prestamoSchema = new Schema({
  numero: { type: String, required: true },            // PR-0001
  fecha: { type: Date, required: true },
  conductor: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null },
  cedula: str(), conductorNombre: str(), placa: str({ uppercase: true }),
  concepto: str(), capital: { type: Number, required: true, min: 0 },
  tasaMensual: { type: Number, default: 0, min: 0 },  // % mensual
  nCuotas: { type: Number, required: true, min: 1 }, valorCuota: Number, primeraCuota: Date,
  estado: { type: String, enum: ['VIGENTE', 'PAGADO', 'ANULADO'], default: 'VIGENTE' },
  observacion: str(),
  cuotas: { type: [cuotaSchema], default: [] },
  abonos: { type: [{ fecha: Date, valor: Number, interes: Number, origen: String, liquidacion: String, nota: String, _id: false }], default: [] },
  creadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
prestamoSchema.plugin(tenantPlugin);
prestamoSchema.index({ empresa: 1, numero: 1 }, { unique: true });
prestamoSchema.index({ empresa: 1, createdAt: -1, _id: -1 });

// ── Liquidación del conductor (pago por placa y periodo) ────────────────────
const liquidacionConductorSchema = new Schema({
  numero: { type: String, required: true },             // siglas del cliente: COR-0001 (LC-0001 si mezcla clientes)
  fecha: { type: Date, required: true },
  placa: str({ uppercase: true }), conductor: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null },
  conductorNombre: str(), cedula: str(),
  desde: Date, hasta: Date,
  viajes: [{ type: Schema.Types.ObjectId, ref: 'Viaje' }],
  lineas: { type: Array, default: [] },
  flete: Number, auxiliar: { type: Number, default: 0 }, anticipo: Number, anticipoReconocido: Number,
  auxiliarYaPagado: { type: Number, default: 0 },        // parte del auxiliar que ya se le había pagado (no suma al neto)
  retefuente: Number, fopat: Number, descuentoPrestamos: Number, interesPrestamos: Number, neto: Number,
  empresas: str(), agrupacion: { type: String, enum: ['conductor', 'placa_empresa'], default: 'conductor' },
  pagado: { type: Number, default: 0 },
  estado: { type: String, enum: ['VIGENTE', 'ANULADA'], default: 'VIGENTE' },
  // Última vez que se envió a la app Sur Track del conductor (si es anterior al último cambio, se reenvía)
  appEnviada: { type: Date, default: null },
  creadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
liquidacionConductorSchema.plugin(tenantPlugin);
liquidacionConductorSchema.index({ empresa: 1, numero: 1 }, { unique: true });
liquidacionConductorSchema.index({ empresa: 1, createdAt: -1, _id: -1 });

// ── Contabilidad simplificada (apoyo administrativo; un contador debe revisarla) ──
const cuentaSchema = new Schema({
  codigo: str({ required: true }), nombre: str({ required: true }),
  tipo: { type: String, enum: ['ACTIVO', 'PASIVO', 'PATRIMONIO', 'INGRESO', 'GASTO', 'COSTO'], required: true },
  naturaleza: { type: String, enum: ['D', 'C'], required: true },
}, { timestamps: true });
cuentaSchema.plugin(tenantPlugin);
cuentaSchema.index({ empresa: 1, codigo: 1 }, { unique: true });

const asientoSchema = new Schema({
  numero: { type: String, required: true },             // A-00001
  fecha: { type: Date, required: true },
  documento: str(), concepto: str(), origen: str(),     // FAC, COB, PAG, GAS, MAN, LIQ, PRE, ABO
  terceroDoc: str(), tercero: str(), centroCosto: str(),
  lineas: { type: [{ cuenta: String, nombre: String, debito: Number, credito: Number, _id: false }], default: [] },
  estado: { type: String, enum: ['ACTIVO', 'ANULADO'], default: 'ACTIVO' },
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
asientoSchema.plugin(tenantPlugin);
asientoSchema.index({ empresa: 1, numero: 1 }, { unique: true });
asientoSchema.index({ empresa: 1, fecha: 1 });

// ── Autorizaciones de administrador (viajes con documentos vencidos, CA-06) ──
const autorizacionSchema = new Schema({
  tipo: str({ default: 'documentos_vencidos' }),
  viaje: { type: Schema.Types.ObjectId, ref: 'Viaje', default: null }, viajeNumero: Number, placa: str(), conductorNombre: str(),
  vencidos: { type: [String], default: [] }, motivo: str({ required: true, maxlength: 300 }),
  admin: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true }, adminNombre: str(),
  solicitante: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null }, solicitanteNombre: str(),
}, { timestamps: true });
autorizacionSchema.plugin(tenantPlugin);
autorizacionSchema.index({ empresa: 1, createdAt: -1 });

const facturaContSchema = new Schema({
  numero: { type: String, required: true },             // FV-0001
  fecha: { type: Date, required: true },
  cliente: { type: Schema.Types.ObjectId, ref: 'Cliente', required: true },
  desde: Date, hasta: Date, viajes: { type: Number, default: 0 },
  total: Number, retefuentePct: Number, retefuente: Number, icaPct: Number, ica: Number, neto: Number,
  // Modelo de ingresos con el que se contabilizó y la división del total (ingresos para terceros)
  modeloIngresos: { type: String, enum: ['bruto', 'terceros'], default: 'bruto' },
  terceros: { type: Number, default: 0 }, propio: { type: Number, default: 0 },
  viajesIds: [{ type: Schema.Types.ObjectId, ref: 'Viaje' }],
  cobrado: { type: Number, default: 0 },
  estado: { type: String, enum: ['PENDIENTE', 'COBRADA', 'ANULADA'], default: 'PENDIENTE' },
  asiento: str(),
  observaciones: str(),   // p. ej. el número que tenía en la plantilla de Excel si se renumeró al importar
  // Factura electrónica de transporte (DIAN): número y CUFE que devuelve el proveedor tecnológico
  fe: { numero: str({ uppercase: true }), cufe: str({ lowercase: true }), tipoOperacion: str({ default: '12' }),
    // Registro en el RNDC (proceso 86) del AttachedDocument validado por la DIAN (fase 5). El XML va en XmlFacturaRndc.
    // estado: '' sin XML · PENDIENTE · ERROR_CONEXION (se reintenta) · ACEPTADA · RECHAZADA · ERROR (agotó los reintentos)
    rndc: { estado: str(), radicado: str(), mensaje: str(), intentos: { type: Number, default: 0 }, ultimoIntento: fecha,
      siguienteIntento: fecha, enviadaEn: fecha, enviando: fecha } },
  // Notas crédito y débito (fase 4): ajustan el saldo por cobrar (ajusteNeto = notas débito − notas crédito, en neto)
  notas: { type: [{ numero: String, tipo: { type: String, enum: ['CREDITO', 'DEBITO'] }, fecha: Date, valor: Number, neto: Number, motivo: String,
    asiento: String, cude: String, estado: { type: String, default: 'VIGENTE' }, _id: false }], default: [] },
  ajusteNeto: { type: Number, default: 0 },
}, { timestamps: true });
facturaContSchema.plugin(tenantPlugin);
facturaContSchema.index({ empresa: 1, numero: 1 }, { unique: true });
facturaContSchema.index({ empresa: 1, createdAt: -1, _id: -1 });

// ── Contabilidad fase 2: proveedores, compras (causación), egresos y conciliación bancaria ──
const proveedorContSchema = new Schema({
  tipoId: str({ default: 'N', uppercase: true }),      // N NIT · C cédula · E extranjería · P pasaporte
  nit: str({ required: true }), dv: str(), nombre: str({ required: true }),
  correo: str({ lowercase: true }), telefono: str(), whatsapp: str(), direccion: str(), ciudad: str(),
  // Datos fiscales: deciden las retenciones que se le practican al causar
  fiscal: {
    regimen: { type: String, enum: ['ordinario', 'simple', 'no_responsable_iva', 'especial'], default: 'ordinario' },
    responsableIva: { type: Boolean, default: true },
    declarante: { type: Boolean, default: true },
    autorretenedor: { type: Boolean, default: false },
    granContribuyente: { type: Boolean, default: false },
    ciiu: str(),
    reteIcaPorMil: { type: Number, default: 0, min: 0, max: 30 },
  },
  conceptoRetencion: str({ default: 'servicios' }),
  cuentaGasto: str({ default: '5195' }),
  banco: { entidad: str(), tipoCuenta: str(), cuenta: str() },
  activo: { type: Boolean, default: true },
}, { timestamps: true });
proveedorContSchema.plugin(tenantPlugin);
proveedorContSchema.index({ empresa: 1, nit: 1 }, { unique: true });

const compraContSchema = new Schema({
  numero: { type: String, required: true },             // CC-0001 (causación)
  fecha: { type: Date, required: true }, vence: fecha,
  proveedor: { type: Schema.Types.ObjectId, ref: 'ProveedorCont', required: true },
  proveedorNit: str(), proveedorNombre: str(),
  tipoDocumento: { type: String, enum: ['factura', 'documento_soporte', 'cuenta_cobro', 'otro'], default: 'factura' },
  documento: str(),                                     // número de la factura del proveedor
  cufe: str(),
  placa: str({ uppercase: true }),                      // vehículo al que se carga la compra (centro de costo, fase 6)
  lineas: { type: [{ cuenta: String, descripcion: String, base: Number, ivaPct: Number, iva: Number, _id: false }], default: [] },
  subtotal: Number, iva: Number, total: Number,
  conceptoRetencion: str(), retefuentePct: Number, retefuente: Number,
  reteIvaPct: Number, reteIva: Number, reteIcaPorMil: Number, reteIca: Number,
  neto: Number, pagado: { type: Number, default: 0 },
  estado: { type: String, enum: ['PENDIENTE', 'PAGADA', 'ANULADA'], default: 'PENDIENTE' },
  asiento: str(), observaciones: str(),
  xml: { type: String, default: '', select: false },    // XML de la factura electrónica, como soporte
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
compraContSchema.plugin(tenantPlugin);
compraContSchema.index({ empresa: 1, numero: 1 }, { unique: true });
compraContSchema.index({ empresa: 1, proveedor: 1, documento: 1 });

const egresoContSchema = new Schema({
  numero: { type: String, required: true },             // CE-0001 (comprobante de egreso)
  fecha: { type: Date, required: true },
  proveedor: { type: Schema.Types.ObjectId, ref: 'ProveedorCont', default: null },
  beneficiarioDoc: str(), beneficiario: str(),
  cuenta: str({ default: '1110' }), medio: str({ default: 'transferencia' }), referencia: str(),
  pagos: { type: [{ compra: String, documento: String, valor: Number, _id: false }], default: [] },
  otros: { type: [{ cuenta: String, descripcion: String, valor: Number, _id: false }], default: [] },
  total: Number, gmf: { type: Number, default: 0 }, concepto: str(),
  estado: { type: String, enum: ['ACTIVO', 'ANULADO'], default: 'ACTIVO' },
  asiento: str(),
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
egresoContSchema.plugin(tenantPlugin);
egresoContSchema.index({ empresa: 1, numero: 1 }, { unique: true });

const conciliacionSchema = new Schema({
  cuenta: str({ default: '1110' }), mes: str({ required: true }),     // aaaa-mm
  saldoExtracto: Number, saldoLibros: Number, diferencia: Number,
  extracto: { type: [{ fecha: Date, descripcion: String, valor: Number, asiento: String, _id: false }], default: [] },
  librosSinBanco: { type: [Schema.Types.Mixed], default: [] }, bancoSinLibros: { type: [Schema.Types.Mixed], default: [] },
  estado: { type: String, enum: ['BORRADOR', 'CERRADA'], default: 'BORRADOR' },
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
conciliacionSchema.plugin(tenantPlugin);
conciliacionSchema.index({ empresa: 1, cuenta: 1, mes: 1 }, { unique: true });

// ── Contabilidad fase 4: empleados y nómina, activos fijos ──────────────────
const empleadoSchema = new Schema({
  tipoId: str({ default: 'CC', uppercase: true }), numId: str({ required: true }),
  nombres: str({ required: true }), apellidos: str(), cargo: str(), correo: str({ lowercase: true }), telefono: str(),
  salario: { type: Number, required: true, min: 0 },
  tipoSalario: { type: String, enum: ['ordinario', 'integral'], default: 'ordinario' },
  tipoContrato: { type: String, enum: ['indefinido', 'fijo', 'obra', 'aprendiz'], default: 'indefinido' },
  fechaIngreso: { type: Date, required: true }, fechaRetiro: fecha,
  nivelRiesgoArl: { type: Number, enum: [1, 2, 3, 4, 5], default: 1 },
  eps: str(), afp: str(), caja: str(), cesantiasFondo: str(),
  banco: { entidad: str(), tipoCuenta: str(), cuenta: str() },
  conductor: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null },   // si el empleado también es conductor
  activo: { type: Boolean, default: true },
}, { timestamps: true });
empleadoSchema.plugin(tenantPlugin);
empleadoSchema.index({ empresa: 1, numId: 1 }, { unique: true });

const nominaSchema = new Schema({
  numero: { type: String, required: true },             // NOM-2026-10 o NOM-2026-10-Q1
  periodo: { type: String, required: true }, fecha: { type: Date, required: true },
  lineas: { type: [Schema.Types.Mixed], default: [] },  // cálculo por empleado (devengos, deducciones, aportes, provisiones)
  totales: { type: Schema.Types.Mixed, default: {} },
  estado: { type: String, enum: ['VIGENTE', 'PAGADA', 'ANULADA'], default: 'VIGENTE' },
  asiento: str(), asientoPago: str(), asientoAportes: str(),
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
}, { timestamps: true });
nominaSchema.plugin(tenantPlugin);
nominaSchema.index({ empresa: 1, numero: 1 }, { unique: true });

const activoFijoSchema = new Schema({
  codigo: { type: String, required: true }, nombre: str({ required: true }),
  cuenta: str({ default: '1540' }), placa: str({ uppercase: true }),
  fechaCompra: { type: Date, required: true }, costo: { type: Number, required: true, min: 0 },
  valorResidual: { type: Number, default: 0, min: 0 }, vidaUtilMeses: { type: Number, required: true, min: 1 },
  depreciacionAcumulada: { type: Number, default: 0 },
  depreciaciones: { type: [{ mes: String, valor: Number, asiento: String, _id: false }], default: [] },
  estado: { type: String, enum: ['ACTIVO', 'VENDIDO', 'BAJA'], default: 'ACTIVO' },
  baja: { fecha: Date, precio: Number, asiento: String, motivo: String },
  asientoCompra: str(),
}, { timestamps: true });
activoFijoSchema.plugin(tenantPlugin);
activoFijoSchema.index({ empresa: 1, codigo: 1 }, { unique: true });

// ── Fase 12: remesas de los clientes (base de viajes VPL del cliente y la remesa impresa con el formato de la cooperativa) ──
// vpl = número interno del cliente (p. ej. Dulces & Dulces) · remesa = consecutivo interno de la cooperativa
const remesaDulcesSchema = new Schema({
  cliente: { type: Schema.Types.ObjectId, ref: 'Cliente', default: null },
  vpl: str({ required: true }), fecha, zona: str(), peso: Number, manifiesto: str(),
  conductor: str(), cedula: str(), direccion: str(), placa: str({ uppercase: true }), remesa: str(), remesaNum: { type: Number, default: null }, costo: Number,
  grupo: str(),                          // tabla del Excel de donde salió (p. ej. ECOM)
  relacion: str(),                       // relación de cobro de donde se generó (p. ej. DD-2026-003), sin Excel
  sinVpl: { type: Boolean, default: false },   // generada sin VPL: «vpl» guarda una clave interna (V + N° del viaje) que no se imprime
  archivo: str(),                        // nombre del Excel con el que se cargó
  viaje: { type: Schema.Types.ObjectId, ref: 'Viaje', default: null },   // viaje de la bitácora que coincide (misma placa y día)
  impreso: fecha, impresoPor: str(), impresiones: { type: Number, default: 0 },
}, { timestamps: true });
remesaDulcesSchema.plugin(tenantPlugin);
remesaDulcesSchema.index({ empresa: 1, cliente: 1, vpl: 1 }, { unique: true });
remesaDulcesSchema.index({ empresa: 1, remesaNum: 1 });

// Remesas cumplidas según el RNDC y la factura electrónica que tienen registrada allí (control del MAN025)
const facturaRemesaSchema = new Schema({
  remesa: { type: String, required: true }, radicado: str(), estado: str(),
  cumplidoEn: fecha, entrega: fecha,
  factura: str(),                        // último número que mostró el RNDC (no se borra si luego deja de mostrarlo)
  sinFactura: { type: Boolean, default: true },
  vigente: { type: Boolean, default: true },   // false: el RNDC ya no devuelve ese cumplido
  clienteNombre: str(), clienteNit: str(), generadorConsultado: fecha,
  consultadoEn: fecha,
}, { timestamps: true });
facturaRemesaSchema.plugin(tenantPlugin);
facturaRemesaSchema.index({ empresa: 1, remesa: 1 }, { unique: true });
facturaRemesaSchema.index({ empresa: 1, vigente: 1, sinFactura: 1, entrega: 1 });
facturaRemesaSchema.index({ empresa: 1, vigente: 1, cumplidoEn: 1 });

export const Empresa = modelo('Empresa', empresaSchema);
export const FacturaRemesaRndc = modelo('FacturaRemesaRndc', facturaRemesaSchema);
export const Usuario = modelo('Usuario', usuarioSchema);
export const SesionApp = modelo('SesionApp', sesionAppSchema);
export const Municipio = modelo('Municipio', municipioSchema);
export const Cliente = modelo('Cliente', clienteSchema);
export const Tarifa = modelo('Tarifa', tarifaSchema);
export const Tercero = modelo('Tercero', terceroSchema);
export const Vehiculo = modelo('Vehiculo', vehiculoSchema);
export const Viaje = modelo('Viaje', viajeSchema);
export const Liquidacion = modelo('Liquidacion', liquidacionSchema);
export const TransaccionRndc = modelo('TransaccionRndc', transaccionSchema);
// Unión de registros repetidos (conductores y terceros): qué se conservó, qué se unió, sus datos antes y lo que se movió
const unionMaestroSchema = new Schema({
  tipo: { type: String, enum: ['tercero'], required: true },
  conservado: { type: Schema.Types.ObjectId, required: true }, unidos: { type: [Schema.Types.ObjectId], default: [] },
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
  antes: { type: Schema.Types.Mixed, default: null }, movidos: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true });
unionMaestroSchema.plugin(tenantPlugin);
export const UnionMaestro = modelo('UnionMaestro', unionMaestroSchema);
// Diagnóstico de la IA para un rechazo que las reglas no reconocen: uno por viaje y por huella de sus datos
// (si los datos cambian, se vuelve a consultar). Se borra solo a los 90 días.
const revisionIaSchema = new Schema({
  viaje: { type: Schema.Types.ObjectId, ref: 'Viaje', required: true },
  huella: str({ required: true }),
  estado: { type: String, enum: ['pendiente', 'listo', 'error'], default: 'pendiente' },
  modelo: str(), resultado: { type: Schema.Types.Mixed, default: null }, error: str(),
}, { timestamps: true });
revisionIaSchema.plugin(tenantPlugin);
revisionIaSchema.index({ empresa: 1, viaje: 1, huella: 1 }, { unique: true });
revisionIaSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 86400 });
export const RevisionIaRndc = modelo('RevisionIaRndc', revisionIaSchema);
export const Contador = modelo('Contador', contadorSchema);
export const Auditoria = modelo('Auditoria', auditoriaSchema);
export const PlantillaWhatsapp = modelo('PlantillaWhatsapp', plantillaWhatsappSchema);
export const EnvioCorreo = modelo('EnvioCorreo', envioCorreoSchema);
export const EnvioWhatsapp = modelo('EnvioWhatsapp', envioWhatsappSchema);
export const MensajeWhatsapp = modelo('MensajeWhatsapp', mensajeWhatsappSchema);

// ── Cargues del día reportados por el jefe de bodega del cliente (enlace por WhatsApp) ──
// Un documento por cliente y día. El enlace guarda solo su huella (y cifrado, para reenviar el mismo).
const itemBodegaSchema = new Schema({
  tipo: { type: String, enum: ['urbano', 'correria'], required: true },
  placa: str({ uppercase: true, maxlength: 8 }),
  conductor: { type: Schema.Types.ObjectId, ref: 'Tercero', default: null },    // el habitual que se le mostró
  conductorTexto: str({ maxlength: 80 }),                                        // «otro conductor» escrito por la bodega
  tarifaRef: { type: Schema.Types.ObjectId, ref: 'Tarifa', default: null },     // (ya no lo elige la bodega)
  destinoTexto: str({ maxlength: 80 }),                                          // destino escrito por el jefe de bodega
  planilla: str({ maxlength: 30 }),
  viajes: { type: Number, default: 1, min: 1, max: 5 },
  auxiliar: { type: Number, default: 0, min: 0, max: 5 },                        // cuántos auxiliares
  registrados: { type: [{ type: Schema.Types.ObjectId, ref: 'Viaje' }], default: [] },   // viajes ya creados desde este renglón
  quitados: { type: Number, default: 0, min: 0, max: 5 },                        // viajes que la transportadora quitó de la revisión
});
const reporteBodegaSchema = new Schema({
  cliente: { type: Schema.Types.ObjectId, ref: 'Cliente', required: true },
  fecha: { type: Date, required: true },                     // día del cargue (medianoche UTC del día en Colombia)
  tokenHash: { type: String, default: undefined, select: false },
  tokenCifrado: { type: String, default: '', select: false },
  vence: fecha,
  envio: {
    enviadoEn: fecha, automatico: { type: Boolean, default: false }, usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
    destinatarios: { type: [{ _id: false, nombre: String, celular: String, ok: Boolean, error: String, idMensaje: String }], default: [] },
  },
  jefe: { nombre: str(), cedula: str() },
  reportadoEn: fecha,
  items: { type: [itemBodegaSchema], default: [] },
  ingreso: { fallidos: { type: Number, default: 0 }, bloqueadoHasta: fecha },
}, { timestamps: true });
reporteBodegaSchema.plugin(tenantPlugin);
reporteBodegaSchema.index({ empresa: 1, cliente: 1, fecha: 1 }, { unique: true });
reporteBodegaSchema.index({ tokenHash: 1 }, { unique: true, partialFilterExpression: { tokenHash: { $type: 'string' } } });
export const ReporteBodega = modelo('ReporteBodega', reporteBodegaSchema);

// Copia de los viajes borrados al deshacer una importación (para recuperarlos si hiciera falta)
const respaldoViajesSchema = new Schema({
  motivo: str({ maxlength: 300 }), archivo: str({ maxlength: 200 }),
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null },
  viajes: { type: Array, default: [] },
}, { timestamps: true });
respaldoViajesSchema.plugin(tenantPlugin);
export const RespaldoViajes = modelo('RespaldoViajes', respaldoViajesSchema);
export const PlataformaWhatsapp = modelo('PlataformaWhatsapp', plataformaWhatsappSchema);
export const Prestamo = modelo('Prestamo', prestamoSchema);
export const LiquidacionConductor = modelo('LiquidacionConductor', liquidacionConductorSchema);
export const CuentaContable = modelo('CuentaContable', cuentaSchema);
export const Asiento = modelo('Asiento', asientoSchema);
export const FacturaCont = modelo('FacturaCont', facturaContSchema);
export const ProveedorCont = modelo('ProveedorCont', proveedorContSchema);
export const CompraCont = modelo('CompraCont', compraContSchema);
export const EgresoCont = modelo('EgresoCont', egresoContSchema);
export const ConciliacionCont = modelo('ConciliacionCont', conciliacionSchema);
export const Empleado = modelo('Empleado', empleadoSchema);
export const Nomina = modelo('Nomina', nominaSchema);
export const ActivoFijo = modelo('ActivoFijo', activoFijoSchema);
export const RemesaDulces = modelo('RemesaDulces', remesaDulcesSchema);
export const RecorridoRastreo = modelo('RecorridoRastreo', recorridoRastreoSchema);
export const Autorizacion = modelo('Autorizacion', autorizacionSchema);

// ── Contraseña del RNDC guardada (cifrada; ver services/rndc/claveGuardada.js) ──
// Una por empresa. Las partes del cifrado nunca se leen salvo al enviar al RNDC (select: false).
const oculto = { type: String, default: '', select: false };
const secretoRndcSchema = new Schema({
  empresa: { type: Schema.Types.ObjectId, ref: 'Empresa', required: true, unique: true },
  version: { type: Number, select: false }, kid: oculto, sal: oculto, iv: oculto, tag: oculto, datos: oculto,
  usuarioRndc: str(),
  guardadaEn: fecha, guardadaPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null }, guardadaPorNombre: str(),
  invalida: { type: Boolean, default: false }, invalidaEn: fecha,
  usos: { type: Number, default: 0 }, ultimoUso: fecha,
}, { timestamps: true });
secretoRndcSchema.plugin(tenantPlugin);
export const SecretoRndc = modelo('SecretoRndc', secretoRndcSchema);

// ── XML de la factura electrónica validada por la DIAN (AttachedDocument) para el RNDC (fase 5) ──
// Aparte de la factura para no cargarlo en los listados; el contenido solo se lee al enviarlo (select: false).
const xmlFacturaRndcSchema = new Schema({
  factura: { type: String, required: true },      // número interno (FV-0001)
  xml: { type: String, default: '', select: false },
  sha256: str(), bytes: { type: Number, default: 0 }, numeroFe: str(), cufe: str(),
  cargadoPor: { type: Schema.Types.ObjectId, ref: 'Usuario', default: null }, cargadoPorNombre: str(),
}, { timestamps: true });
xmlFacturaRndcSchema.plugin(tenantPlugin);
xmlFacturaRndcSchema.index({ empresa: 1, factura: 1 }, { unique: true });
export const XmlFacturaRndc = modelo('XmlFacturaRndc', xmlFacturaRndcSchema);

// ── Acciones propuestas por el asistente ──
// Quedan pendientes hasta que la persona pulsa «Confirmar» en la tarjeta: de un solo uso, de ese usuario y con vencimiento corto.
// Nunca se borran: son el registro de qué se propuso, quién lo confirmó y qué pasó.
const accionAsistenteSchema = new Schema({
  usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
  tipo: { type: String, enum: ['expedir', 'reenviar', 'aprobar'], required: true },
  viajes: [{ type: Schema.Types.ObjectId, ref: 'Viaje' }],
  huellas: { type: [String], default: [] },          // datos de cada viaje al proponerla: si cambian, se pide de nuevo
  canal: str(), para: str(),
  tarjeta: { type: Schema.Types.Mixed, default: {} },
  estado: { type: String, enum: ['pendiente', 'ejecutando', 'lista', 'error', 'cancelada'], default: 'pendiente' },
  resultado: { type: Schema.Types.Mixed, default: null },
  vence: { type: Date, required: true }, confirmadaEn: fecha, terminadaEn: fecha,
}, { timestamps: true });
accionAsistenteSchema.plugin(tenantPlugin);
accionAsistenteSchema.index({ empresa: 1, usuario: 1, createdAt: -1 });
export const AccionAsistente = modelo('AccionAsistente', accionAsistenteSchema);

// Siguiente valor de un contador de la empresa (atómico). `minimo` permite
// continuar una numeración existente (ej. último manifiesto expedido).
export async function siguiente(empresa, clave, minimo = 0) {
  if (minimo > 0) {
    // Si el contador ya es mayor, el upsert choca con el índice único y se ignora.
    await Contador.updateOne({ empresa, clave, valor: { $lt: minimo } }, { $set: { valor: minimo } }, { upsert: true })
      .catch(e => { if (e.code !== 11000) throw e; });
  }
  const c = await Contador.findOneAndUpdate({ empresa, clave }, { $inc: { valor: 1 } }, { new: true, upsert: true });
  return c.valor;
}

// Consulta el próximo valor sin consumirlo.
export async function proximo(empresa, clave) {
  const c = await Contador.findOne({ empresa, clave }).lean();
  return (c?.valor || 0) + 1;
}

// populate filtrado por empresa: el tenantPlugin rechaza consultas sin empresa,
// incluidas las que hace Mongoose para poblar referencias.
export const pob = (empresa, path, select) => ({ path, ...(select ? { select } : {}), match: { empresa } });
// Fase 11: relaciones de cobro (en su propio archivo)
export { RelacionCliente } from './relaciones.js';
// Piloto de monitoreo GPS del RNDC (solo simulador)
export { PilotoGps, UbicacionSede } from './pilotoGps.js';
