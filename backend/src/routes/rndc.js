// Integración con el RNDC (Registro Nacional de Despachos de Carga).
import { Router } from 'express';
import { paginacion, pagina, listarPagina } from '../utils/paginacion.js';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import mongoose from 'mongoose';
import { Empresa, Tercero, Vehiculo, Viaje, TransaccionRndc, Usuario, proximo, Contador, Cliente, Tarifa } from '../models/index.js';
import { autenticar, permitir, soloEmpresa, deEmpresa, ErrorHttp } from '../middleware/auth.js';
import { P, tienePermiso } from '../config/permisos.js';
import { auditar, cambios } from '../services/auditoria.js';
import * as op from '../services/rndc/operaciones.js';
import * as cat from '../services/rndc/catalogos.js';
import { env } from '../config/env.js';
import { parseFecha, escaparRegex } from '../utils/texto.js';
import { titularDePlaca, corregirCliente } from './viajes.js';
import { asegurarMesAbierto } from '../services/gestion/cierre.js';
import { asegurarSoporte } from '../services/gestion/soporteInterno.js';
import { exigirSinDocumento, soporteVigente } from '../services/gestion/bloqueoDocumento.js';
import * as masiva from '../services/rndc/actualizacionVehiculos.js';
import { programarEnvios, enviarPendientes } from '../services/correo.js';
import { prepararEnvio as prepararWhatsapp } from '../services/whatsappBusiness.js';
import { estadoLimitador } from '../services/rndc/limitador.js';
import { guardarConfirmacion, validarViaje } from '../services/rndc/rna.js';
import { verificarViaje, verificarConsecutivos, verificacionVigente } from '../services/rndc/verificacion.js';
import * as claveRndc from '../services/rndc/claveGuardada.js';
import * as anulacion from '../services/rndc/anulacion.js';
import { corregirRemesa, datosCorreccion } from '../services/rndc/correccionRemesa.js';
import * as sinc from '../services/rndc/sincronizacion.js';
import { leerValores } from '../services/rndc/valoresRndc.js';
import { alertasCumplido } from '../services/alertasRndc.js';
import * as facturasRemesa from '../services/rndc/facturasRemesa.js';
import { libroExcel } from '../services/reportes/comun.js';
import { verificarTotp } from '../services/totp.js';
import { descifrar } from '../utils/cifrado.js';
import { revisarViaje, revisarViajes } from '../services/rndc/revision.js';
import { disponibilidad as disponibilidadIa } from '../services/rndc/ia.js';
import { esAplicable } from '../services/rndc/conocimiento.js';
import { TIPOS_MANIFIESTO } from '../services/rndc/documentos.js';
import { nombreCompleto } from '../utils/nombres.js';
import { registrarUso } from '../services/usoMaestros.js';

const r = Router();
r.use(autenticar, soloEmpresa);

// ── Contraseña del RNDC guardada ──
// La interfaz envía el marcador CLAVE_GUARDADA en lugar de la contraseña: aquí se cambia por la guardada
// (descifrada solo en memoria). Si el RNDC la rechaza, queda marcada como inválida y se deja de usar.
const RECHAZO_CLAVE = /usuario o (la )?contrase|contrase[ñn]a (no |inv|incorrect)|password (no |inv|incorrect)|autentic|usuario (no |inv)/i;
// Solo los mensajes de error y de respuesta del RNDC (no el resto: p. ej. el XML enviado lleva <password>*****</password>)
function mensajesDeError(cuerpo, salida = [], hondo = 0) {
  if (!cuerpo || typeof cuerpo !== 'object' || hondo > 6 || salida.length > 200) return salida;
  for (const [k, v] of Object.entries(cuerpo)) {
    if (typeof v === 'string' && /^(error|mensaje|motivo)$/i.test(k)) salida.push(v);
    else if (v && typeof v === 'object' && !/^(solicitud|respuesta|xml)$/i.test(k)) mensajesDeError(v, salida, hondo + 1);
  }
  return salida;
}
r.use(async (req, res, next) => {
  if (req.path === '/clave-guardada') return next();
  // Con la contraseña registrada en la empresa, solo el administrador puede escribir otra a mano
  if (typeof req.body?.clave === 'string' && req.body.clave !== claveRndc.CLAVE_GUARDADA) {
    if (!tienePermiso(req.usuario.rol, P.CONFIG_GESTIONAR) && await claveRndc.registrada(req.empresaId)) {
      return next(new ErrorHttp(403, 'Se usa la contraseña del RNDC registrada por la empresa: no se escribe a mano'));
    }
    return next();
  }
  if (req.body?.clave !== claveRndc.CLAVE_GUARDADA) return next();
  try {
    if (![P.RNDC_OPERAR, P.RNDC_CONSULTAR, P.CONFIG_GESTIONAR].some(p => tienePermiso(req.usuario.rol, p))) throw new ErrorHttp(403, 'Sin permiso');
    const e = await Empresa.findById(req.empresaId).select('rndc.usuario').lean();
    req.body.clave = await claveRndc.usar(req.empresaId, e?.rndc?.usuario);
    req.usoClaveGuardada = true;
    const json = res.json.bind(res);
    res.json = (cuerpo) => {
      if (mensajesDeError(cuerpo).some(m => RECHAZO_CLAVE.test(m))) {
        claveRndc.invalidar(req.empresaId).then(x => x.modifiedCount && auditar(req, 'clave_rndc_rechazada')).catch(() => {});
      }
      return json(cuerpo);
    };
    next();
  } catch (e) { next(e); }
});

r.get('/clave-guardada', permitir(P.RNDC_OPERAR, P.RNDC_CONSULTAR, P.CONFIG_GESTIONAR), async (req, res) => res.json(await claveRndc.estado(req.empresaId)));

// Guardar exige la contraseña de la plataforma del administrador (y su doble factor) y se comprueba en el RNDC
const limiteClave = rateLimit({ windowMs: 15 * 60 * 1000, limit: 6, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => String(req.usuario?._id || 'anonimo'), message: { error: 'Demasiados intentos. Espere unos minutos.' } });
r.post('/clave-guardada', permitir(P.CONFIG_GESTIONAR), limiteClave, async (req, res) => {
  const d = z.object({ clave, miClave: z.string().min(1, 'Escriba su contraseña de la plataforma').max(100), codigo: z.string().trim().max(10).optional().default('') }).parse(req.body);
  if (d.clave === claveRndc.CLAVE_GUARDADA) throw new ErrorHttp(400, 'Escriba la contraseña del RNDC');
  const u = await Usuario.findById(req.usuario._id).select('+passwordHash +totp.secreto +totp.ultimoPaso');
  if (!u || !(await bcrypt.compare(d.miClave, u.passwordHash))) {
    await auditar(req, 'guardar_clave_rndc', { resultado: 'denegado', detalle: { motivo: 'contraseña de la plataforma incorrecta' } });
    throw new ErrorHttp(400, 'Su contraseña de la plataforma no es correcta');
  }
  if (u.totp?.activo) {
    const paso = verificarTotp(descifrar(u.totp.secreto), d.codigo, { ultimoPaso: u.totp.ultimoPaso || 0 });
    if (!paso) throw new ErrorHttp(400, 'El código de doble factor no es correcto');
    u.totp.ultimoPaso = paso; await u.save();
  }
  const empresa = await Empresa.findById(req.empresaId).select('rndc.usuario').lean();
  if (!empresa?.rndc?.usuario) throw new ErrorHttp(400, 'Configure primero el usuario del web service del RNDC');
  if (!claveRndc.disponible()) throw new ErrorHttp(503, 'El servidor no tiene configurada la llave para guardar la contraseña del RNDC');
  // Comprobación en el RNDC con una consulta inofensiva (una placa que no existe)
  const q = await op.consultar(req.empresaId, d.clave, req.usuario._id, { que: 'vehiculo', filtros: { NUMPLACA: 'ZZZ999' } });
  if (!q.ok && RECHAZO_CLAVE.test(q.mensaje || '')) throw new ErrorHttp(400, `El RNDC no aceptó esa contraseña: ${q.mensaje}`);
  if (!q.ok && /conexi|tiempo|timeout|ECONN|ENOTFOUND/i.test(q.mensaje || '')) throw new ErrorHttp(502, `No se pudo comprobar la contraseña en el RNDC: ${q.mensaje}`);
  await claveRndc.guardar(req.empresaId, empresa.rndc.usuario, d.clave, req.usuario);
  await auditar(req, 'guardar_clave_rndc', { detalle: { usuarioRndc: empresa.rndc.usuario } });
  res.json(await claveRndc.estado(req.empresaId));
});
r.delete('/clave-guardada', permitir(P.CONFIG_GESTIONAR), async (req, res) => {
  await claveRndc.quitar(req.empresaId);
  await auditar(req, 'quitar_clave_rndc');
  res.json(await claveRndc.estado(req.empresaId));
});

const operar = permitir(P.RNDC_OPERAR);
const clave = z.string().min(1, 'Escriba la contraseña del RNDC').max(100);
const t = (max) => z.string().trim().max(max).optional().default('');
const divipola = z.string().trim().regex(/^(\d{8})?$/, 'DIVIPOLA de 8 dígitos').optional().default('');
const consecutivo = z.string().trim().toUpperCase()
  .regex(/^[A-Z0-9]{1,15}$/, 'Solo letras y números (máximo 15)')
  .regex(/\d$/, 'Debe terminar en número para poder continuar la numeración');

// «R0045» → { prefijo: 'R00', numero: 45 }: los ceros a la izquierda quedan en el prefijo
// para conservar el formato; el número que sigue se incrementa.
export function partirConsecutivo(texto) {
  const m = String(texto).match(/^(.*?)(0*)([1-9]\d*|0)$/);
  return { prefijo: `${m[1]}${m[2]}`, numero: Number(m[3]) };
}

// ── Catálogos y estado ──────────────────────────────────────────────────────
r.get('/catalogos', (_req, res) => {
  res.json({
    procesos: cat.PROCESOS, tiposId: cat.TIPOS_ID, naturaleza: cat.NATURALEZA_CARGA,
    tipoCumplidoRemesa: cat.TIPO_CUMPLIDO_REMESA, motivoSuspensionRemesa: cat.MOTIVO_SUSPENSION_REMESA,
    tipoCumplidoManifiesto: cat.TIPO_CUMPLIDO_MANIFIESTO, motivoAnulacionRemesa: cat.MOTIVO_ANULACION_REMESA,
    motivoAnulacionManifiesto: cat.MOTIVO_ANULACION_MANIFIESTO, motivosReemplazo: cat.MOTIVOS_REEMPLAZO,
    motivoSuspensionManifiesto: cat.MOTIVO_SUSPENSION_MANIFIESTO, consecuenciaSuspension: cat.CONSECUENCIA_SUSPENSION,
    motivoValorAdicional: cat.MOTIVO_VALOR_ADICIONAL, motivoDescuento: cat.MOTIVO_DESCUENTO,
    motivoAnulacionCumplido: cat.MOTIVO_ANULACION_CUMPLIDO, responsablePago: cat.RESPONSABLE_PAGO,
    consultas: op.TIPOS_CONSULTA,
  });
});

// ── Configuración RNDC de la empresa ────────────────────────────────────────
const configSchema = z.object({
  ambiente: z.enum(['SIMULADO', 'PRUEBAS', 'PRODUCCION']).optional(),
  usuario: t(60), razonSocial: t(120), prefijoRemesa: t(8), prefijoManifiesto: t(8), codOrigen: divipola,
  marcaReemplazoRemesa: z.string().trim().toUpperCase().regex(/^([A-Z0-9.\-]{1,3})?$/, 'marca de reemplazo inválida').optional(),
  marcaReemplazoManifiesto: z.string().trim().toUpperCase().regex(/^([A-Z0-9.\-]{1,3})?$/, 'marca de reemplazo inválida').optional(),
  poliza: z.object({ numero: t(20), vence: z.union([z.string(), z.null()]).optional().transform(v => (v ? parseFecha(v) : null)),
    aseguradoraNit: t(11), dueno: z.enum(['E', 'G', 'N']).optional().default('E') }).optional(),
  mercancia: z.object({ codigo: t(6), descripcion: t(60) }).optional(),
  naturalezaCarga: t(1), tipoEmpaque: t(2), unidadMedida: t(1), operacion: t(1),
  retefuentePct: z.coerce.number().min(0).max(10).optional(), reteIca: z.coerce.number().min(0).max(100).optional(),
  responsablePagoCargue: z.enum(['E', 'R', 'D']).optional(), responsablePagoDescargue: z.enum(['E', 'R', 'D']).optional(),
  horaCitaCargue: z.string().regex(/^\d{1,2}:\d{2}$/).optional(), horaCitaDescargue: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
  horasPactoCargue: z.coerce.number().int().min(0).max(999).optional(), horasPactoDescargue: z.coerce.number().int().min(0).max(999).optional(),
  aceptacionElectronica: z.boolean().optional(),
  pagoSaldo: z.enum(['fin_de_mes', 'dias']).optional(), diasPagoSaldo: z.coerce.number().int().min(0).max(120).optional(),
  codMunicipioPagoSaldo: divipola, nitMonitoreoFlota: t(11), aplicarFopat: z.boolean().optional(),
  extras: z.array(z.object({ proceso: z.coerce.number().int(), variable: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{3,40}$/), valor: t(200) })).max(40).optional(),
  // Próximos consecutivos (solo para continuar una numeración existente; no se pueden bajar)
  siguienteRemesa: z.coerce.number().int().min(1).optional(),
  siguienteManifiesto: z.coerce.number().int().min(1).optional(),
  // Consecutivo completo con letras y números; debe terminar en número
  consecutivoRemesa: consecutivo.optional(),
  consecutivoManifiesto: consecutivo.optional(),
  // Por qué se cambia el consecutivo: queda en la auditoría
  motivoConsecutivo: z.string().trim().min(10, 'escriba el motivo del cambio de consecutivo (mínimo 10 caracteres)').max(300).optional(),
});

// Semáforo de manifiestos sin cumplir (límite del 20 % del RNDC): solo lee los viajes de la empresa
r.get('/alertas', permitir(P.RNDC_OPERAR, P.RNDC_CONSULTAR), async (req, res) => {
  const [cumplidos, facturas] = await Promise.all([alertasCumplido(req.empresaId), facturasRemesa.resumen(req.empresaId)]);
  res.json({ ...cumplidos, facturas });
});
// Remesas cumplidas sin factura en el RNDC (MAN025). «Actualizar» consulta en segundo plano: la página pregunta por el avance en /alertas
r.post('/facturas-remesa/actualizar', permitir(P.RNDC_OPERAR, P.RNDC_CONSULTAR), async (req, res) => { res.status(202).json(await facturasRemesa.pedirActualizacion(req.empresaId)); });
r.get('/facturas-remesa', permitir(P.RNDC_OPERAR, P.RNDC_CONSULTAR), async (req, res) => {
  const { formato, solo } = z.object({ formato: z.enum(['json', 'xlsx']).default('json'), solo: z.enum(['todas', 'vencidas']).default('todas') }).parse(req.query);
  const [filas, propias] = await Promise.all([facturasRemesa.pendientes(req.empresaId, { solo }), facturasRemesa.contarPropias(req.empresaId)]);
  if (formato === 'json') return res.json({ filas, propias });
  const dia = (f) => (f ? new Date(new Date(f).toISOString().slice(0, 10)) : '');
  const buf = await libroExcel({ empresa: await Empresa.findById(req.empresaId).select('nombre').lean(), titulo: 'Remesas sin factura en el RNDC',
    subtitulo: `${filas.length} remesa(s) ${solo === 'vencidas' ? 'vencidas ' : ''}según el RNDC · atraso en días hábiles después de los ${facturasRemesa.PLAZO} de plazo${propias ? ` · no incluye ${propias} de la propia empresa` : ''}`,
    columnas: [{ titulo: 'Remesa', ancho: 18 }, { titulo: 'Radicado del cumplido', ancho: 22 }, { titulo: 'Cliente', ancho: 38 }, { titulo: 'Fecha de entrega', ancho: 17, formato: 'dd/mm/yyyy' },
      { titulo: 'Días hábiles de atraso', ancho: 16 }, { titulo: 'Estado', ancho: 16 }],
    filas: filas.map(f => [f.remesa, f.radicado, f.cliente, dia(f.entrega), f.atraso, facturasRemesa.NOMBRE_ESTADO[f.estado]]) });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="remesas_sin_factura.xlsx"');
  res.send(buf);
});

r.get('/config', permitir(P.CONFIG_GESTIONAR, P.RNDC_OPERAR), async (req, res) => {
  const e = await Empresa.findById(req.empresaId).select('nombre nit dv rndc').lean();
  const [sr, sm] = [await proximo(req.empresaId, 'remesa'), await proximo(req.empresaId, 'manifiesto')];
  res.json({
    ...e.rndc,
    siguienteRemesa: sr,
    siguienteManifiesto: sm,
    consecutivoRemesa: `${e.rndc?.prefijoRemesa || ''}${sr}`,
    consecutivoManifiesto: `${e.rndc?.prefijoManifiesto || ''}${sm}`,
    ambientesHabilitados: { SIMULADO: true, PRUEBAS: env.rndc.permitirPruebas, PRODUCCION: env.rndc.permitirProduccion },
    endpoints: cat.ENDPOINTS,
  });
});

// ¿El número que eligió el administrador está libre en el RNDC? Con la contraseña guardada se consulta de una vez;
// sin ella queda sin verificar aquí, y se confirma igual antes de usarlo al expedir.
async function verificarNumeroLibre(req, empresa, clave, numero) {
  let contrasena;
  try { contrasena = await claveRndc.usar(req.empresaId, empresa.rndc?.usuario); } catch { return 'sin_verificar'; }
  if (!contrasena) return 'sin_verificar';
  let existe;
  try { existe = await op.existeEnRndc({ _id: req.empresaId }, contrasena, req.usuario._id, clave, numero); } catch { return 'sin_verificar'; }
  if (existe) throw new ErrorHttp(400, `El número ${numero} ya está radicado en el RNDC: escriba uno que esté libre`);
  return 'libre';
}

r.put('/config', permitir(P.CONFIG_GESTIONAR), async (req, res) => {
  const { siguienteRemesa, siguienteManifiesto, consecutivoRemesa, consecutivoManifiesto, motivoConsecutivo, ...d } = configSchema.partial().parse(req.body);
  if (d.operacion === 'U') throw new ErrorHttp(400, 'El tipo por defecto no puede ser «Viaje municipal o urbano»: deje «General» y la plataforma lo cambia sola cuando el origen y el destino son el mismo municipio');
  // Un consecutivo ya en uso solo cambia con una razón escrita por el administrador
  const pedirMotivo = async (claveC, cambia) => {
    if (cambia && !motivoConsecutivo && await proximo(req.empresaId, claveC) > 1) {
      throw new ErrorHttp(400, `Para cambiar el consecutivo de ${claveC} escriba el motivo: el cambio queda en la auditoría`);
    }
  };
  // El consecutivo completo define el prefijo y el próximo número
  const empresaAntes = await Empresa.findById(req.empresaId).select('rndc').lean();
  const nuevos = {};
  const bajados = [];
  const verificacion = {};
  for (const [claveC, texto, campoPrefijo] of [['remesa', consecutivoRemesa, 'prefijoRemesa'], ['manifiesto', consecutivoManifiesto, 'prefijoManifiesto']]) {
    if (!texto) continue;
    const nuevo = partirConsecutivo(texto);
    const actual = partirConsecutivo(`${empresaAntes.rndc?.[campoPrefijo] || ''}${await proximo(req.empresaId, claveC)}`);
    // Se puede bajar (p. ej. para corregir un número mal escrito) si ese número no está usado;
    // al expedir, la plataforma salta los que ya tengan documento.
    const usado = await op.numeroUsado(req.empresaId, claveC, `${nuevo.prefijo}${nuevo.numero}`);
    if (usado) throw new ErrorHttp(400, `El consecutivo ${nuevo.prefijo}${nuevo.numero} ya se usó en el viaje N° ${usado.numero}: escriba uno que no se haya expedido`);
    await pedirMotivo(claveC, nuevo.prefijo !== actual.prefijo || nuevo.numero !== actual.numero);
    if (nuevo.prefijo === actual.prefijo && nuevo.numero < actual.numero) bajados.push(`${claveC}: ${actual.prefijo}${actual.numero} → ${nuevo.prefijo}${nuevo.numero}`);
    // El número nuevo se verifica en el RNDC: si está radicado no se acepta; si está libre, la numeración sigue desde él
    if (nuevo.prefijo !== actual.prefijo || nuevo.numero !== actual.numero) {
      verificacion[claveC] = await verificarNumeroLibre(req, empresaAntes, claveC, `${nuevo.prefijo}${nuevo.numero}`);
    }
    d[campoPrefijo] = nuevo.prefijo;
    nuevos[claveC] = nuevo.numero;
  }
  if (d.ambiente === 'PRODUCCION' && !env.rndc.permitirProduccion) {
    throw new ErrorHttp(400, 'Este servidor no tiene habilitado el ambiente de producción del RNDC (RNDC_PERMITIR_PRODUCCION)');
  }
  if (d.ambiente === 'PRUEBAS' && !env.rndc.permitirPruebas) throw new ErrorHttp(400, 'Este servidor no tiene habilitado el ambiente de pruebas del RNDC');
  const set = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined).map(([k, v]) => [`rndc.${k}`, v]));
  if (Object.keys(set).length) await Empresa.updateOne({ _id: req.empresaId }, { $set: set }, { runValidators: true });
  for (const [claveC, n] of Object.entries(nuevos)) await Contador.updateOne({ empresa: req.empresaId, clave: claveC }, { $set: { valor: n - 1 } }, { upsert: true });
  for (const [claveC, n] of [['remesa', siguienteRemesa], ['manifiesto', siguienteManifiesto]]) {
    if (!n || nuevos[claveC]) continue;
    const actual = await proximo(req.empresaId, claveC);
    if (n < actual) throw new ErrorHttp(400, `El próximo consecutivo de ${claveC} no puede ser menor que ${actual}`);
    await pedirMotivo(claveC, n !== actual);
    await Contador.updateOne({ empresa: req.empresaId, clave: claveC }, { $set: { valor: n - 1 } }, { upsert: true });
  }
  await auditar(req, 'editar_config_rndc', { entidad: 'Empresa', entidadId: req.empresaId,
    detalle: { ...d, siguienteRemesa, siguienteManifiesto, consecutivoRemesa, consecutivoManifiesto, motivoConsecutivo, verificacion, ...(bajados.length ? { consecutivoBajado: bajados } : {}) } });
  res.json({ ok: true, verificacion });
});

// ── Viajes ──────────────────────────────────────────────────────────────────
r.get('/viajes/:id/vista-previa', operar, async (req, res) => {
  res.json(await op.vistaPrevia(req.empresaId, req.params.id));
});

// ── Revisión antes de enviar («Por enviar») y corrección guiada después de un rechazo ──
// Reglas + historial de la empresa + IA solo para rechazos desconocidos. No envía ni cambia nada.
const idsRevision = z.object({ viajes: z.array(z.string().refine(v => mongoose.isValidObjectId(v), 'identificador inválido')).min(1).max(60) });
r.post('/revision', operar, async (req, res) => {
  const { viajes } = idsRevision.parse(req.body);
  res.json({ resultados: await revisarViajes(req.empresaId, [...new Set(viajes)]), ia: disponibilidadIa() });
});
r.get('/viajes/:id/revision', operar, async (req, res) => {
  res.json({ ...(await revisarViaje(req.empresaId, req.params.id)), iaServicio: disponibilidadIa() });
});
const correccionRevision = z.object({
  documento: z.enum(['remesa', 'manifiesto']),
  variable: z.string().regex(/^[A-Z0-9]{2,40}$/),
  valor: z.string().trim().min(1).max(20),
});
const VALOR_CORRECCION = {
  CODOPERACIONTRANSPORTE: (x) => Object.keys(TIPOS_MANIFIESTO).includes(x),
  CODMUNICIPIODESTINOMANIFIESTO: (x) => /^\d{8}$/.test(x),
};
r.post('/viajes/:id/aplicar-correccion', operar, async (req, res) => {
  const d = correccionRevision.parse(req.body);
  if (!esAplicable(d.documento, d.variable)) throw new ErrorHttp(400, 'Esa corrección no se aplica con un clic: corríjala en «Expedir»');
  if (!(VALOR_CORRECCION[d.variable] || ((x) => /^[A-Za-z0-9-]{1,6}$/.test(x)))(d.valor)) throw new ErrorHttp(400, 'Valor no válido para esa corrección');
  const v = await Viaje.findOne(deEmpresa(req, { _id: req.params.id }));
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  if (!['registrado', 'remesa'].includes(v.estado)) throw new ErrorHttp(409, `El viaje ya está ${v.estado}`);
  if (v[d.documento]?.estado === 'aceptado') throw new ErrorHttp(409, `La ${d.documento} ya fue aceptada: no se puede cambiar`);
  if (d.documento === 'manifiesto' && d.variable === 'CODOPERACIONTRANSPORTE') await op.exigirTipoPosible(req.empresaId, v._id, { ...(v.ajustesRndc?.manifiesto || {}), [d.variable]: d.valor });
  const antes = { codDestinoManifiesto: v.codDestinoManifiesto, ajustes: v.ajustesRndc?.[d.documento] || {} };
  if (d.variable === 'CODMUNICIPIODESTINOMANIFIESTO') v.codDestinoManifiesto = d.valor;
  else v.set(`ajustesRndc.${d.documento}`, { ...(v.ajustesRndc?.[d.documento] || {}), [d.variable]: d.valor });
  v.actualizadoPor = req.usuario._id;
  await v.save();
  await auditar(req, 'aplicar_correccion_rndc', { entidad: 'Viaje', entidadId: v._id, detalle: { numero: v.numero, documento: d.documento, variable: d.variable, valor: d.valor, antes } });
  res.json(await revisarViaje(req.empresaId, v._id));
});

// Corrección de los datos del viaje antes de enviarlo (o después de un rechazo).
// Solo los campos que van en la remesa y el manifiesto; los de la remesa se bloquean
// cuando ya fue aceptada, y los valores (flete/anticipo) exigen permiso para editarlos.
const oid = z.string().refine(v => mongoose.isValidObjectId(v), 'identificador inválido');
const datosExpedicion = z.object({
  fecha: z.string().optional().transform(v => (v ? parseFecha(v) : undefined)),
  codOrigen: divipola.optional(), codDestino: divipola.optional(), codDestinoManifiesto: divipola.optional(),
  placa: z.string().trim().toUpperCase().transform(v => v.replace(/[\s-]/g, '')).pipe(z.string().regex(/^[A-Z0-9]{5,6}$/, 'placa inválida')).optional(),
  remolque: z.string().trim().toUpperCase().transform(v => v.replace(/[\s-]/g, '')).pipe(z.string().regex(/^([A-Z0-9]{5,6})?$/, 'remolque inválido')).optional(),
  conductor: oid.optional(), titular: oid.nullable().optional(),
  // Cliente y destino se corrigen mientras no haya remesa ni manifiesto vigentes
  cliente: oid.optional(), tarifaRef: oid.nullable().optional(),
  pesoKg: z.coerce.number().min(0).optional(),
  destinatario: z.object({ tipoId: t(1), numId: t(15), sede: t(6) }).optional(),
  remitente: z.object({ tipoId: t(1), numId: t(15), sede: t(6) }).optional(),
  flete: z.coerce.number().min(0).optional(), anticipo: z.coerce.number().min(0).optional(),
  observaciones: t(500).optional(),
  requiereManifiesto: z.boolean().optional(),
  // Casillas de la validación previa; la placa evita guardar lo confirmado para otro vehículo
  confirmaciones: z.object({ placa: t(6), papeles: z.boolean().optional(), omisiones: z.boolean().optional() }).optional(),
  // Correcciones a mano del formulario del RNDC (variable → valor)
  ajustes: z.object({ remesa: z.record(z.string(), z.string().trim().max(250)).optional(), manifiesto: z.record(z.string(), z.string().trim().max(250)).optional() }).optional(),
  // Número escrito a mano (vacío = automático); letras, números, punto o guion
  numeroRemesa: z.string().trim().transform(op.normalizarNumero).pipe(z.string().regex(/^([A-Za-z0-9.-]{1,15})?$/, 'número de remesa inválido')).optional(),
  numeroManifiesto: z.string().trim().transform(op.normalizarNumero).pipe(z.string().regex(/^([A-Za-z0-9.-]{1,15})?$/, 'número de manifiesto inválido')).optional(),
});
const CAMPOS_REMESA = ['fecha', 'pesoKg', 'destinatario', 'remitente'];

r.put('/viajes/:id/datos', operar, async (req, res) => {
  const { confirmaciones, ...datos } = datosExpedicion.parse(req.body);
  const d = Object.fromEntries(Object.entries(datos).filter(([, v]) => v !== undefined));
  const v = await Viaje.findOne(deEmpresa(req, { _id: req.params.id }));
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  if (!['registrado', 'remesa'].includes(v.estado)) throw new ErrorHttp(409, `El viaje ya está ${v.estado}: corrija con una anulación o un reemplazo`);
  if (soporteVigente(v)) exigirSinDocumento(v);
  if (v.estado === 'remesa') {
    const bloqueados = CAMPOS_REMESA.filter(k => k in d && JSON.stringify(d[k]) !== JSON.stringify(v[k]?.toObject?.() ?? v[k]));
    if (bloqueados.length) throw new ErrorHttp(409, `La remesa ${v.remesa.numero} ya fue aceptada; no se puede cambiar: ${bloqueados.join(', ')}. Anule la remesa si debe corregirlos.`);
    if (d.requiereManifiesto === false) throw new ErrorHttp(409, 'El viaje ya tiene remesa aceptada en el RNDC');
  }
  if (('flete' in d || 'anticipo' in d) && !tienePermiso(req.usuario.rol, P.VIAJES_EDITAR_TODOS)) {
    throw new ErrorHttp(403, 'Su rol no puede cambiar el flete ni el anticipo');
  }
  if (('flete' in d || 'anticipo' in d) && v.liquidacion) throw new ErrorHttp(409, 'El viaje ya está en una liquidación de fletes: no se cambian sus valores');
  const cambiaCliente = !!d.cliente && d.cliente !== String(v.cliente);
  if (cambiaCliente || (d.tarifaRef !== undefined && String(d.tarifaRef || '') !== String(v.tarifaRef || ''))) {
    if (!tienePermiso(req.usuario.rol, P.VIAJES_EDITAR_TODOS)) throw new ErrorHttp(403, 'Su rol no puede cambiar el cliente ni el destino del viaje');
    if (v.remesa?.estado === 'aceptado' || v.manifiesto?.estado === 'aceptado') throw new ErrorHttp(409, 'Anule primero el manifiesto y la remesa para cambiar el cliente o el destino');
    if (v.liquidacion || v.liquidacionConductor) throw new ErrorHttp(409, 'El viaje ya está liquidado: anule la liquidación para cambiar el cliente o el destino');
    await asegurarMesAbierto(req.empresaId, v.fecha);
    if (cambiaCliente && !(await Cliente.exists(deEmpresa(req, { _id: d.cliente })))) throw new ErrorHttp(400, 'El cliente indicado no pertenece a su empresa');
    if (d.tarifaRef) {
      const t = await Tarifa.findOne(deEmpresa(req, { _id: d.tarifaRef, cliente: d.cliente || v.cliente })).select('destino codMunicipio tarifaCliente').lean();
      if (!t) throw new ErrorHttp(400, 'El destino indicado no es de ese cliente');
      d.destino = t.destino; d.tarifa = t.tarifaCliente;
      if (t.codMunicipio) d.codDestino = t.codMunicipio;
    }
  }
  for (const k of ['conductor', 'titular']) {
    if (d[k] && !(await Tercero.exists(deEmpresa(req, { _id: d[k] })))) throw new ErrorHttp(400, `El ${k} indicado no pertenece a su empresa`);
  }
  // Números a mano: solo para documentos aún no aceptados y que ningún otro viaje tenga
  for (const [clave, campo] of [['remesa', 'numeroRemesa'], ['manifiesto', 'numeroManifiesto']]) {
    if (!(campo in d)) continue;
    const numero = d[campo];
    delete d[campo];
    if (numero === (v.numerosManuales?.[clave] || '')) continue;
    const base = numero && op.baseReemplazo(v, clave);
    if (base && !op.manualDeReemplazo(base, numero)) {
      throw new ErrorHttp(400, `Para reemplazar ${base} escriba el mismo número con otra marca al final (p. ej. ${op.numeroReemplazo(clave, base)}) o deje el campo vacío: el sistema la pone solo`);
    }
    if (numero && v[clave]?.estado === 'aceptado') throw new ErrorHttp(409, `La ${clave} ya fue aceptada con el número ${v[clave].numero}`);
    if (numero) {
      const usado = await op.numeroUsado(req.empresaId, clave, numero, v._id);
      if (usado) throw new ErrorHttp(400, `El número ${numero} ya lo tiene el viaje N° ${usado.numero}`);
    }
    d[`numerosManuales.${clave}`] = numero;
  }
  if (d.ajustes) {
    const limpio = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => /^[A-Z0-9]{2,40}$/.test(k) && !op.NO_AJUSTABLES.includes(k)));
    if (d.ajustes.remesa) {
      const nuevo = limpio(d.ajustes.remesa);
      if (v.remesa?.estado === 'aceptado' && JSON.stringify(nuevo) !== JSON.stringify(v.ajustesRndc?.remesa || {})) throw new ErrorHttp(409, 'La remesa ya fue aceptada: sus datos no se pueden cambiar');
      d['ajustesRndc.remesa'] = nuevo;
    }
    if (d.ajustes.manifiesto) {
      const man = limpio(d.ajustes.manifiesto);
      // Placa, remolque, conductor y titular corregidos en el formulario pasan al viaje mismo:
      // así el viaje, la lista, la FOPAT y el PDF quedan con el vehículo y las personas que van al RNDC.
      if (man.NUMPLACA) { d.placa = String(man.NUMPLACA).toUpperCase().replace(/[\s-]/g, ''); delete man.NUMPLACA; }
      if ('NUMPLACAREMOLQUE' in man) { d.remolque = String(man.NUMPLACAREMOLQUE).toUpperCase().replace(/[\s-]/g, ''); delete man.NUMPLACAREMOLQUE; }
      for (const [campo, rol] of [['NUMIDCONDUCTOR', 'conductor'], ['NUMIDTITULARMANIFIESTO', 'titular']]) {
        if (!man[campo]) continue;
        const t = await Tercero.findOne(deEmpresa(req, { tipoId: { $ne: 'N' }, numId: String(man[campo]).trim() })).select('_id').lean();
        if (!t) throw new ErrorHttp(400, `El documento ${man[campo]} (${rol}) no está registrado en Conductores y terceros: créelo o tráigalo del RNDC primero`);
        d[rol] = String(t._id);
        delete man[campo];
        delete man[campo === 'NUMIDCONDUCTOR' ? 'CODIDCONDUCTOR' : 'CODIDTITULARMANIFIESTO'];
      }
      // Si en el mismo guardado cambia la ruta, el tipo se revisa en la vista previa y al enviar
      if (!['cliente', 'tarifaRef', 'destinatario', 'remitente', 'codOrigen', 'codDestino', 'codDestinoManifiesto'].some(k => k in d && JSON.stringify(d[k]) !== JSON.stringify(v[k]?.toObject?.() ?? v[k]))) {
        await op.exigirTipoPosible(req.empresaId, v._id, man);
      }
      d['ajustesRndc.manifiesto'] = man;
    }
    delete d.ajustes;
  }
  const antes = v.toObject();
  corregirCliente(v, d);
  if (d.conductor) {
    const c = await Tercero.findOne(deEmpresa(req, { _id: d.conductor })).select('nombres apellido1 apellido2').lean();
    d.conductorNombre = nombreCompleto(c);
  }
  // Al cambiar la placa, el titular vuelve a tomarse del vehículo (o el conductor)
  if (d.placa && d.placa !== v.placa && d.titular === undefined) d.titular = await titularDePlaca(req.empresaId, d.placa);
  v.set({ ...d, actualizadoPor: req.usuario._id });
  await v.save();
  if (d.requiereManifiesto === false) await asegurarSoporte(req.empresaId, v._id);
  await registrarUso(req.empresaId, v, { req, origen: `Manifiesto del viaje N° ${v.numero}` });
  await auditar(req, 'editar_viaje_rndc', { entidad: 'Viaje', entidadId: v._id, detalle: { numero: v.numero, cambios: cambios(antes, v.toObject(), Object.keys(d)) } });
  let previa = await op.vistaPrevia(req.empresaId, v._id);
  if (confirmaciones?.placa === v.placa && previa.prevalidacion) {
    const guardada = await guardarConfirmacion(req.empresaId, v.toObject(), previa.prevalidacion, confirmaciones, req.usuario);
    if (guardada) {
      await auditar(req, 'rndc_confirmar_papeles', { entidad: 'Viaje', entidadId: v._id, detalle: { numero: v.numero, ...guardada } });
      previa = await op.vistaPrevia(req.empresaId, v._id);
    }
  }
  res.json(previa);
});

// Verificación contra el RNDC antes de enviar (vehículo, personas y sedes).
// Son varias consultas seguidas al RNDC; cuando el RNDC está lento pueden pasar de los 2 minutos que el servidor web
// espera una respuesta (eso daba «504»). Por eso corre en segundo plano: si termina en unos segundos responde de una
// vez; si no, responde «en curso» y la pantalla pregunta por el resultado hasta que esté listo.
const verificaciones = new Map();   // `${empresa}|${viaje}` → { id, estado, resultado, error, status, inicio }
const esperaDirectaMs = () => { const n = Number(process.env.RNDC_VERIFICAR_ESPERA_MS); return Number.isFinite(n) && n >= 0 ? n : 20000; };
const RETENER_MS = 10 * 60 * 1000;
function verificacionPublica(t) {
  if (t.estado === 'en_curso') return { enCurso: true, trabajo: t.id, desde: t.inicio };
  return t.resultado;
}
// `tarea` devuelve el resultado; responde de una vez si termina pronto, o 202 con el trabajo para consultar el avance
async function verificarEnSegundoPlano(req, res, k, tarea) {
  let t = verificaciones.get(k);
  // Una verificación del mismo viaje que sigue corriendo no se duplica (el RNDC no se consulta dos veces)
  if (!t || t.estado !== 'en_curso') {
    t = { id: new mongoose.Types.ObjectId().toString(), estado: 'en_curso', inicio: new Date(), resultado: null, error: null, status: 0 };
    verificaciones.set(k, t);
    const usoGuardada = !!req.usoClaveGuardada;
    t.promesa = (async () => {
      try {
        t.resultado = await tarea(t);
        t.estado = 'listo';
        // Contraseña guardada rechazada por el RNDC: se deja de usar (la respuesta puede llegar después, por la consulta del avance)
        if (usoGuardada && mensajesDeError(t.resultado).some(m => RECHAZO_CLAVE.test(m))) claveRndc.invalidar(req.empresaId).catch(() => {});
      } catch (e) {
        t.estado = 'error'; t.status = e.status || 500; t.error = e.status ? e.message : 'No se pudo completar la verificación con el RNDC';
        if (usoGuardada && RECHAZO_CLAVE.test(e.message || '')) claveRndc.invalidar(req.empresaId).catch(() => {});
        if (!e.status) console.error('Verificación RNDC', req.params.id, e.message);
      } finally {
        setTimeout(() => { if (verificaciones.get(k) === t) verificaciones.delete(k); }, RETENER_MS).unref?.();
      }
    })();
  }
  // Si termina pronto se responde de una vez, como siempre
  await Promise.race([t.promesa, new Promise(r2 => setTimeout(r2, esperaDirectaMs()))]);
  if (t.estado === 'error') throw new ErrorHttp(t.status, t.error);
  res.status(t.estado === 'en_curso' ? 202 : 200).json(verificacionPublica(t));
}
// Avance de una verificación que quedó corriendo en segundo plano
const avanceVerificacion = (sufijo = '') => (req, res) => {
  const t = verificaciones.get(`${req.empresaId}|${req.params.id}${sufijo}`);
  if (!t || t.id !== req.params.trabajo) throw new ErrorHttp(404, 'La verificación ya no está disponible: vuelva a verificar');
  if (t.estado === 'error') throw new ErrorHttp(t.status, t.error);
  res.status(t.estado === 'en_curso' ? 202 : 200).json(verificacionPublica(t));
};
r.post('/viajes/:id/verificar', operar, async (req, res) => {
  const d = z.object({ clave, forzar: z.boolean().optional() }).parse(req.body);
  if (!mongoose.isValidObjectId(req.params.id)) throw new ErrorHttp(400, 'Identificador inválido');
  await verificarEnSegundoPlano(req, res, `${req.empresaId}|${req.params.id}`, async (t) => {
    const r1 = await verificarViaje(req.empresaId, req.params.id, d.clave, req.usuario._id, { forzar: !!d.forzar });
    await auditar(req, 'rndc_verificar_viaje', { entidad: 'Viaje', entidadId: req.params.id,
      detalle: { resultados: r1.resultados.map(x => ({ rol: x.rol, estado: x.estado })), segundos: Math.round((Date.now() - t.inicio) / 1000) } });
    return { ...r1, previa: await op.vistaPrevia(req.empresaId, req.params.id) };
  });
});
r.get('/viajes/:id/verificar/:trabajo', operar, avanceVerificacion());

// Validación previa: estado de la placa en el RNA (proceso 48), propietario y tenedor. Solo consulta.
r.post('/viajes/:id/rna', operar, async (req, res) => {
  const d = z.object({ clave, forzar: z.boolean().optional() }).parse(req.body);
  if (!mongoose.isValidObjectId(req.params.id)) throw new ErrorHttp(400, 'Identificador inválido');
  const x = await validarViaje(req.empresaId, req.params.id, d.clave, req.usuario._id, { forzar: !!d.forzar });
  if (d.forzar || x.pbvCompletado) await auditar(req, 'rndc_consultar_rna', { entidad: 'Viaje', entidadId: req.params.id,
    detalle: { placas: x.placas.map(p => ({ placa: p.placa, estado: p.rna?.estadoMatricula || '', sinRespuesta: p.sinRespuesta })), bloqueos: x.bloqueos.map(b => b.codigo), pbvCompletado: x.pbvCompletado } });
  res.json(x);
});

// ── Cumplidos hechos en el portal del RNDC (solo consulta los procesos 5 y 6; no registra nada en el Ministerio) ──
r.post('/viajes/:id/verificar-cumplido', operar, async (req, res) => {
  const d = z.object({ clave }).parse(req.body);
  if (!mongoose.isValidObjectId(req.params.id)) throw new ErrorHttp(400, 'Identificador inválido');
  await verificarEnSegundoPlano(req, res, `${req.empresaId}|${req.params.id}|cumplido`,
    () => sinc.verificarCumplido(req.empresaId, req.params.id, d.clave, req.usuario._id, req));
});
r.get('/viajes/:id/verificar-cumplido/:trabajo', operar, avanceVerificacion('|cumplido'));

// Panel «$»: lee del RNDC los valores del manifiesto y del cumplido de un viaje (solo consulta)
r.post('/viajes/:id/valores', permitir(P.RNDC_OPERAR, P.RNDC_CONSULTAR), async (req, res) => {
  const d = z.object({ clave }).parse(req.body);
  if (!mongoose.isValidObjectId(req.params.id)) throw new ErrorHttp(400, 'Identificador inválido');
  res.json(await leerValores(req.empresaId, req.params.id, d.clave, req.usuario._id));
});

const configurar = permitir(P.CONFIG_GESTIONAR);
r.get('/sincronizacion', configurar, async (req, res) => { res.json(await sinc.estadoSincronizacion(req.empresaId)); });
r.put('/sincronizacion', configurar, async (req, res) => {
  const { activa } = z.object({ activa: z.boolean() }).parse(req.body);
  await sinc.activar(req.empresaId, activa);
  await auditar(req, 'rndc_sincronizacion', { entidad: 'Empresa', entidadId: req.empresaId, detalle: { activa } });
  res.json(await sinc.estadoSincronizacion(req.empresaId));
});
// Primera carga: consulta y muestra el informe; guardar es un paso aparte
r.post('/sincronizacion/carga', configurar, async (req, res) => {
  const d = z.object({ clave }).parse(req.body);
  const { vista } = await sinc.iniciarCarga(req.empresaId, d.clave, req.usuario);
  res.status(202).json(vista);
});
r.post('/sincronizacion/carga/detener', configurar, (req, res) => { res.json(sinc.detenerCarga(req.empresaId)); });
r.post('/sincronizacion/carga/guardar', configurar, async (req, res) => {
  z.object({ confirmar: z.literal(true) }).parse(req.body);
  const { vista } = await sinc.aplicarCarga(req.empresaId, req.usuario);
  res.status(202).json(vista);
});

// Último consecutivo radicado en el RNDC frente al siguiente de la plataforma
r.post('/consecutivos/verificar', permitir(P.CONFIG_GESTIONAR), async (req, res) => {
  const d = z.object({ clave, dias: z.coerce.number().int().min(1).max(60).optional() }).parse(req.body);
  res.json(await verificarConsecutivos(req.empresaId, d.clave, req.usuario._id, { dias: d.dias || 20 }));
});

r.post('/viajes/:id/despachar', operar, async (req, res) => {
  const { clave: c, ...opciones } = z.object({ clave, confirmaOmisiones: z.boolean().optional(), confirmaPapeles: z.boolean().optional(), sinRna: z.boolean().optional() }).parse(req.body);
  const resultado = await op.despachar(req.empresaId, req.params.id, c, req.usuario._id, opciones);
  // Queda quién expidió sin la respuesta del RNA, confirmó los papeles vigentes en el RUNT o confirmó que una placa con omisiones ya estaba autorizada
  await auditar(req, 'rndc_despachar', { entidad: 'Viaje', entidadId: req.params.id,
    detalle: { ...resumen(resultado), ...(resultado.sinRna ? { sinRespuestaRna: true } : {}), ...(resultado.omisionesConfirmadas ? { omisionesConfirmadas: true } : {}),
      ...(resultado.papelesConfirmados ? { papelesConfirmados: resultado.papelesConfirmados } : {}) } });
  enviarCorreosSiAceptado(req, req.params.id, resultado);
  res.json(resultado);
});

// Despacho de varios viajes seguidos (como el envío por lote de la plantilla).
r.post('/despachar-lote', operar, async (req, res) => {
  const { clave: c, viajes } = z.object({ clave, viajes: z.array(z.string()).min(1).max(50) }).parse(req.body);
  const resultados = [];
  for (const id of viajes) {
    try {
      // Antes de enviar se verifica contra el RNDC lo que no se haya verificado en los últimos días
      const v0 = await Viaje.findOne(deEmpresa(req, { _id: id })).select('verificadoRndc').lean();
      if (v0 && !verificacionVigente(v0)) {
        const ver = await verificarViaje(req.empresaId, id, c, req.usuario._id);
        if (ver.bloqueantes.length) { resultados.push({ viaje: id, error: 'Verificación con el RNDC', detalles: ver.bloqueantes }); continue; }
      }
      const r1 = await op.despachar(req.empresaId, id, c, req.usuario._id);
      resultados.push({ viaje: id, ...r1 });
    } catch (e) {
      resultados.push({ viaje: id, error: e.message, detalles: e.detalles });
      if (e.status === 403) break;     // ambiente bloqueado: no tiene sentido seguir
    }
  }
  await auditar(req, 'rndc_despachar_lote', { detalle: { viajes: viajes.length, sinRespuestaRna: resultados.filter(x => x.sinRna).map(x => x.viaje),
    confirmados: resultados.filter(x => x.papelesConfirmados || x.omisionesConfirmadas).map(x => x.viaje) } });
  // Correos del lote: quedan por aprobar en «Manifestados» (un solo correo por cliente al aprobarlos)
  const aceptados = resultados.filter(x => x.manifiesto?.estado === 'aceptado').map(x => x.viaje);
  (async () => {
    for (const id of aceptados) {
      await programarEnvios(req.empresaId, id, { origen: 'automatico', usuario: req.usuario._id }).catch(() => {});
      await prepararWhatsapp(req.empresaId, id, { usuario: req.usuario._id }).catch(() => {});
    }
  })().catch(e => console.error('Correos del lote:', e.message));
  res.json(resultados);
});

const fechaHora = z.object({ fecha: z.string().optional().transform(v => (v ? parseFecha(v) : null)), hora: z.string().regex(/^(\d{1,2}:\d{2})?$/).optional().default('') }).optional();
const cumplidoSchema = z.object({
  clave,
  remesa: z.object({
    tipo: z.enum(['C', 'S']).default('C'), motivoSuspension: t(1),
    cantidadCargada: z.coerce.number().min(0).optional(), cantidadEntregada: z.coerce.number().min(0).optional(),
    llegadaCargue: fechaHora, entradaCargue: fechaHora, salidaCargue: fechaHora,
    llegada: fechaHora, entrada: fechaHora, salida: fechaHora, observaciones: t(200),
  }).optional().default({}),
  manifiesto: z.object({
    tipo: z.enum(['C', 'S']).default('C'), motivoSuspension: t(2), consecuencia: t(1),
    fechaEntregaDocumentos: z.string().optional().transform(v => (v ? parseFecha(v) : null)),
    adicionalCargue: z.coerce.number().min(0).optional(), adicionalDescargue: z.coerce.number().min(0).optional(),
    adicionalFlete: z.coerce.number().min(0).optional(), motivoAdicional: t(1),
    descuento: z.coerce.number().min(0).optional(), motivoDescuento: t(1),
    sobreanticipo: z.coerce.number().min(0).optional(), observaciones: t(200),
  }).optional().default({}),
});

r.get('/viajes/:id/propuesta-cumplido', operar, async (req, res) => {
  const { flete, ...p } = await op.propuestaCumplido(req.empresaId, req.params.id);
  res.json({ ...p, ...(tienePermiso(req.usuario.rol, P.VIAJES_EDITAR_TODOS) ? { flete } : {}) });
});
r.post('/viajes/:id/cumplir', operar, async (req, res) => {
  const d = cumplidoSchema.parse(req.body);
  const resultado = await op.cumplir(req.empresaId, req.params.id, d.clave, req.usuario._id, d);
  await auditar(req, 'rndc_cumplir', { entidad: 'Viaje', entidadId: req.params.id, detalle: resumen(resultado) });
  res.json(resultado);
});

const anulacionSchema = z.object({
  clave, documento: z.enum(['remesa', 'manifiesto', 'ambos', 'cumplidoRemesa', 'cumplidoManifiesto']),
  motivo: z.string().trim().length(1), motivoRemesa: z.string().trim().max(1).optional().default(''),
  observaciones: z.string().trim().min(3, 'explique el motivo').max(200),
  manifiestoNuevo: t(15),
});
function validarMotivos(d) {
  const validos = { remesa: cat.MOTIVO_ANULACION_REMESA, manifiesto: cat.MOTIVO_ANULACION_MANIFIESTO, ambos: cat.MOTIVO_ANULACION_MANIFIESTO,
    cumplidoRemesa: cat.MOTIVO_ANULACION_CUMPLIDO, cumplidoManifiesto: cat.MOTIVO_ANULACION_CUMPLIDO }[d.documento];
  if (!validos[d.motivo]) throw new ErrorHttp(400, 'Motivo de anulación no válido');
  if (d.documento === 'ambos' && !cat.MOTIVO_ANULACION_REMESA[d.motivoRemesa]) throw new ErrorHttp(400, 'Elija el motivo de anulación de la remesa');
}
const claveRechazada = (m) => /contrase|clave|password|autentic|usuario (no |inv|o |y )/i.test(m || '');
const listaLote = z.array(z.string().refine(x => mongoose.isValidObjectId(x), 'viaje inválido')).min(1).max(50);

// ── Cumplido y anulación de varios viajes (uno tras otro, al ritmo del limitador del RNDC) ──
r.post('/cumplir-lote', operar, async (req, res) => {
  const d = cumplidoSchema.extend({ viajes: listaLote, usarFechaViaje: z.boolean().optional().default(true) }).parse(req.body);
  const resultados = [];
  for (const id of d.viajes) {
    const v = await Viaje.findOne(deEmpresa(req, { _id: id })).select('numero fecha').lean();
    if (!v) { resultados.push({ viaje: id, ok: false, mensaje: 'Viaje no encontrado' }); continue; }
    // Cada viaje entrega su propia cantidad cargada; las fechas de descargue, la del viaje (si se pide)
    const remesa = { ...d.remesa };
    delete remesa.cantidadEntregada; delete remesa.cantidadCargada;
    if (d.usarFechaViaje) for (const k of ['llegadaCargue', 'entradaCargue', 'salidaCargue', 'llegada', 'entrada', 'salida']) if (remesa[k]?.hora) remesa[k] = { ...(remesa[k] || {}), fecha: v.fecha };
    try {
      const r1 = await op.cumplir(req.empresaId, id, d.clave, req.usuario._id, { ...d, remesa });
      const ok = r1.cumplidoManifiesto?.estado === 'aceptado';
      const mensaje = ok ? '' : (r1.cumplidoManifiesto?.mensaje || r1.cumplidoRemesa?.mensaje || 'El RNDC rechazó el cumplido');
      resultados.push({ viaje: id, numero: v.numero, ok, mensaje });
      await auditar(req, 'rndc_cumplir', { entidad: 'Viaje', entidadId: id, detalle: { lote: true, ...resumen(r1) } });
      if (!ok && claveRechazada(mensaje)) break;
    } catch (e) { resultados.push({ viaje: id, numero: v.numero, ok: false, mensaje: e.detalles?.length ? e.detalles.join('. ') : e.message }); }
  }
  res.json(resultados);
});

r.post('/anular-lote', operar, async (req, res) => {
  const d = anulacionSchema.extend({ viajes: listaLote }).parse(req.body);
  validarMotivos(d);
  const resultados = [];
  for (const id of d.viajes) {
    const v = await Viaje.findOne(deEmpresa(req, { _id: id })).select('numero').lean();
    if (!v) { resultados.push({ viaje: id, ok: false, mensaje: 'Viaje no encontrado' }); continue; }
    try {
      const r1 = await anulacion.anular(req.empresaId, id, d.clave, req.usuario._id, d);
      resultados.push({ viaje: id, numero: v.numero, ok: r1.ok, radicado: r1.radicado, mensaje: r1.mensaje || '' });
      await auditar(req, 'rndc_anular', { entidad: 'Viaje', entidadId: id, detalle: { lote: true, documento: d.documento, motivo: d.motivo, ok: r1.ok } });
      if (!r1.ok && claveRechazada(r1.mensaje)) break;
    } catch (e) { resultados.push({ viaje: id, numero: v.numero, ok: false, mensaje: e.message }); }
  }
  res.json(resultados);
});

r.post('/viajes/:id/anular', operar, async (req, res) => {
  const d = anulacionSchema.parse(req.body);
  validarMotivos(d);
  const resultado = await anulacion.anular(req.empresaId, req.params.id, d.clave, req.usuario._id, d);
  await auditar(req, 'rndc_anular', { entidad: 'Viaje', entidadId: req.params.id, detalle: { documento: d.documento, motivo: d.motivo, ok: resultado.ok } });
  res.json(resultado);
});

// ── Anulación guiada: primero se lee el estado real y después se envía, en el orden del RNDC, solo lo que haga falta ──
r.post('/viajes/:id/anulacion/estado', operar, async (req, res) => {
  const d = z.object({ clave }).parse(req.body);
  res.json(await anulacion.estadoAnulacion(req.empresaId, req.params.id, d.clave, req.usuario._id));
});
const motivoDe = (catalogo) => z.string().trim().refine(x => !x || catalogo[x], 'motivo de anulación no válido').optional().default('');
r.post('/viajes/:id/anulacion', operar, async (req, res) => {
  const d = z.object({ clave, camino: z.enum(Object.keys(anulacion.CAMINOS)), motivoCumplido: motivoDe(cat.MOTIVO_ANULACION_CUMPLIDO), motivoManifiesto: motivoDe(cat.MOTIVO_ANULACION_MANIFIESTO),
    motivoRemesa: motivoDe(cat.MOTIVO_ANULACION_REMESA), observaciones: z.string().trim().min(3, 'explique el motivo').max(200) }).parse(req.body);
  res.json(await anulacion.anularGuiado(req.empresaId, req.params.id, d.clave, req.usuario._id, d, req));
});

// ── Corregir la remesa sin anularla (proceso 38) ──
r.get('/viajes/:id/correccion-remesa', operar, async (req, res) => { res.json(await datosCorreccion(req.empresaId, req.params.id)); });
r.post('/viajes/:id/correccion-remesa', operar, async (req, res) => {
  const d = z.object({ clave, cambio: z.enum(Object.keys(cat.CAMBIO_REMESA)), motivo: z.string().optional().default(''), fecha: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'fecha inválida').optional().default(''),
    hora: z.string().regex(/^(\d{1,2}:\d{2})?$/, 'hora inválida').optional().default(''), sede: z.string().optional().default('') }).parse(req.body);
  res.json(await corregirRemesa(req.empresaId, req.params.id, d.clave, req.usuario._id, d, req));
});

// Correos a los destinatarios del cliente: solo cuando el RNDC aceptó el manifiesto
// (que exige la remesa aceptada). Se hace en segundo plano para no demorar la respuesta.
function enviarCorreosSiAceptado(req, viajeId, resultado) {
  if (resultado?.manifiesto?.estado !== 'aceptado') return;
  programarEnvios(req.empresaId, viajeId, { origen: 'automatico', usuario: req.usuario._id })
    .catch(e => console.error('No se pudieron programar los correos del viaje', String(viajeId), e.message));
  prepararWhatsapp(req.empresaId, viajeId, { usuario: req.usuario._id })
    .catch(e => console.error('No se pudo preparar el WhatsApp del viaje', String(viajeId), e.message));
}

function resumen(resultado) {
  return Object.fromEntries(Object.entries(resultado).filter(([, v]) => v).map(([k, v]) => [k, { numero: v.numero, estado: v.estado, radicado: v.radicado }]));
}

// ── Maestros ────────────────────────────────────────────────────────────────
r.post('/terceros/:id/enviar', operar, async (req, res) => {
  const { clave: c, forzar, titular } = z.object({ clave, forzar: z.boolean().optional(), titular: z.boolean().optional() }).parse(req.body);
  const doc = await Tercero.findOne(deEmpresa(req, { _id: req.params.id })).lean();
  if (!doc) throw new ErrorHttp(404, 'Tercero no encontrado');
  // Como titular de un viaje se registra sin licencia si la tiene incompleta
  const resultado = await op.registrarMaestro(req.empresaId, c, req.usuario._id, Tercero, titular ? op.comoTitular(doc) : doc, forzar);
  await auditar(req, 'rndc_tercero', { entidad: 'Tercero', entidadId: doc._id, detalle: { ok: resultado.ok, sinCambios: resultado.sinCambios } });
  res.json(resultado);
});

r.post('/vehiculos/:id/enviar', operar, async (req, res) => {
  const { clave: c, forzar } = z.object({ clave, forzar: z.boolean().optional() }).parse(req.body);
  const doc = await Vehiculo.findOne(deEmpresa(req, { _id: req.params.id })).lean();
  if (!doc) throw new ErrorHttp(404, 'Vehículo no encontrado');
  const resultado = await op.registrarMaestro(req.empresaId, c, req.usuario._id, Vehiculo, doc, forzar);
  await auditar(req, 'rndc_vehiculo', { entidad: 'Vehiculo', entidadId: doc._id, detalle: { ok: resultado.ok, sinCambios: resultado.sinCambios } });
  res.json(resultado);
});

// ── Actualizar vehículos registrados con la información del RNDC ───────────
// Individual (una placa), todos o por lotes de 30. Las consultas van de una en una.
const actualizarVeh = [permitir(P.MAESTROS_EDITAR), permitir(P.RNDC_CONSULTAR, P.RNDC_OPERAR)];
const placaSchema = z.string().trim().toUpperCase().transform(v => v.replace(/[\s-]/g, '')).pipe(z.string().regex(/^[A-Z0-9]{5,6}$/, 'placa inválida'));

r.post('/vehiculos/actualizar', ...actualizarVeh, async (req, res) => {
  const d = z.object({ clave, placa: placaSchema }).parse(req.body);
  const r1 = await op.actualizarVehiculo(req.empresaId, d.clave, req.usuario._id, d.placa);
  const { conexion, ...resultado } = r1;
  await auditar(req, 'actualizar_vehiculo_rndc', { entidad: 'Vehiculo', entidadId: r1.id || '', detalle: { placa: d.placa, estado: r1.estado, campos: r1.campos } });
  res.json(resultado);
});

r.get('/vehiculos/actualizacion', ...actualizarVeh, (req, res) => {
  res.json({ proceso: masiva.estadoProceso(req.empresaId), tamLote: masiva.TAM_LOTE, limitador: estadoLimitador() });
});
r.post('/vehiculos/actualizacion', ...actualizarVeh, async (req, res) => {
  const d = z.object({ clave, modo: z.enum(['todos', 'lotes']), solo: z.enum(['pendientes', 'todos']).default('pendientes') }).parse(req.body);
  res.status(202).json(await masiva.iniciar({ empresaId: req.empresaId, usuario: req.usuario, clave: d.clave, modo: d.modo, solo: d.solo }));
});
r.post('/vehiculos/actualizacion/continuar', ...actualizarVeh, (req, res) => {
  const d = z.object({ clave: z.string().max(100).optional() }).parse(req.body);
  res.json(masiva.continuar(req.empresaId, d.clave));
});
r.post('/vehiculos/actualizacion/detener', ...actualizarVeh, (req, res) => {
  res.json(masiva.detener(req.empresaId));
});

// ── Actualización de terceros (conductores, titulares, clientes) desde el RNDC ──
const docTercero = z.object({ tipoId: z.string().trim().toUpperCase().regex(/^[A-Z]$/, 'tipo de documento inválido'),
  numId: z.string().trim().regex(/^[0-9A-Za-z]{3,20}$/, 'documento inválido') });
r.post('/terceros/actualizar', ...actualizarVeh, async (req, res) => {
  const d = z.object({ clave }).merge(docTercero).parse(req.body);
  const r1 = await op.actualizarTercero(req.empresaId, d.clave, req.usuario._id, d);
  const { conexion, ...resultado } = r1;
  await auditar(req, 'actualizar_tercero_rndc', { entidad: 'Tercero', detalle: { documento: `${d.tipoId} ${d.numId}`, estado: r1.estado, campos: r1.campos } });
  res.json(resultado);
});
r.get('/terceros/actualizacion', ...actualizarVeh, (req, res) => {
  res.json({ proceso: masiva.estadoProceso(req.empresaId, 'terceros'), tamLote: masiva.TAM_LOTE, limitador: estadoLimitador() });
});
r.post('/terceros/actualizacion', ...actualizarVeh, async (req, res) => {
  const d = z.object({ clave, modo: z.enum(['todos', 'lotes']), solo: z.enum(['pendientes', 'todos']).default('pendientes') }).parse(req.body);
  res.status(202).json(await masiva.iniciar({ empresaId: req.empresaId, usuario: req.usuario, clave: d.clave, modo: d.modo, tipo: 'terceros', solo: d.solo }));
});
r.post('/terceros/actualizacion/continuar', ...actualizarVeh, (req, res) => {
  const d = z.object({ clave: z.string().max(100).optional() }).parse(req.body);
  res.json(masiva.continuar(req.empresaId, d.clave, 'terceros'));
});
r.post('/terceros/actualizacion/detener', ...actualizarVeh, (req, res) => {
  res.json(masiva.detener(req.empresaId, 'terceros'));
});

// ── Verificar antes de crear (evita duplicados y trae los datos del RNDC) ───
// Sin contraseña solo revisa la base de la empresa; con contraseña consulta el RNDC.
function exigirConsulta(req, c) {
  if (c && !tienePermiso(req.usuario.rol, P.RNDC_CONSULTAR) && !tienePermiso(req.usuario.rol, P.RNDC_OPERAR)) {
    throw new ErrorHttp(403, 'Su rol no puede consultar el RNDC');
  }
}
r.post('/verificar/vehiculo', permitir(P.MAESTROS_EDITAR), async (req, res) => {
  const d = z.object({ placa: z.string().trim().toUpperCase().transform(v => v.replace(/[\s-]/g, '')).pipe(z.string().regex(/^[A-Z0-9]{5,6}$/, 'placa inválida')),
    clave: z.string().max(100).optional() }).parse(req.body);
  exigirConsulta(req, d.clave);
  const r1 = await op.verificarVehiculo(req.empresaId, req.usuario._id, d);
  if (r1.origen === 'rndc') await auditar(req, 'importar_rndc', { entidad: 'Vehiculo', entidadId: r1.registro._id, detalle: { placa: d.placa } });
  res.json(r1);
});
r.post('/verificar/tercero', permitir(P.MAESTROS_EDITAR), async (req, res) => {
  const d = z.object({ tipoId: z.enum(Object.keys(cat.TIPOS_ID)), numId: z.string().trim().regex(/^\d{5,15}$/, 'documento inválido'),
    clave: z.string().max(100).optional(),
    roles: z.array(z.enum(['conductor', 'propietario', 'tenedor', 'titular', 'remitente', 'destinatario'])).optional().default([]) }).parse(req.body);
  exigirConsulta(req, d.clave);
  const r1 = await op.verificarTercero(req.empresaId, req.usuario._id, d);
  if (r1.origen === 'rndc') await auditar(req, 'importar_rndc', { entidad: 'Tercero', entidadId: r1.registro._id, detalle: { numId: d.numId } });
  res.json(r1);
});

// Campos que le faltan a un vehículo o tercero para registrarse en el RNDC.
r.get('/faltantes/:tipo/:id', permitir(P.MAESTROS_VER), async (req, res) => {
  const tipo = req.params.tipo === 'vehiculo' ? 'vehiculo' : 'tercero';
  if (!mongoose.isValidObjectId(req.params.id)) throw new ErrorHttp(400, 'Identificador inválido');
  const doc = await (tipo === 'vehiculo' ? Vehiculo : Tercero).findOne(deEmpresa(req, { _id: req.params.id })).lean();
  if (!doc) throw new ErrorHttp(404, 'No encontrado');
  const empresa = await Empresa.findById(req.empresaId).lean();
  res.json({ faltantes: op.faltantesMaestro(empresa, tipo, doc), rndc: doc.rndc || {} });
});

// ── Consultas ───────────────────────────────────────────────────────────────
r.post('/consultar', permitir(P.RNDC_CONSULTAR), async (req, res) => {
  const d = z.object({
    clave, que: z.enum(op.TIPOS_CONSULTA),
    filtros: z.record(z.string().max(30)).optional().default({}),
    desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }).parse(req.body);
  if (d.desde && d.hasta && d.desde > d.hasta) throw new ErrorHttp(400, 'La fecha inicial no puede ser posterior a la final');
  // El RNDC no incluye el día final del rango: se pide hasta el siguiente y se deja solo lo que el usuario buscó
  const hasta = d.desde && d.hasta ? new Date(Date.parse(d.hasta) + 86400000).toISOString().slice(0, 10) : d.hasta;
  const q = await op.consultar(req.empresaId, d.clave, req.usuario._id, { ...d, hasta });
  if (hasta !== d.hasta) q.documentos = (q.documentos || []).filter(x => { const f = op.fechaRndc(x.fechaing); return !f || f.toISOString().slice(0, 10) <= d.hasta; });
  res.json(q);
});

// ── Traer maestros desde el RNDC (consulta oficial → crea o actualiza) ─────
r.post('/importar/terceros', permitir(P.MAESTROS_EDITAR), permitir(P.RNDC_CONSULTAR, P.RNDC_OPERAR), async (req, res) => {
  const d = z.object({
    clave, roles: z.array(z.enum(['conductor', 'propietario', 'tenedor', 'titular', 'remitente', 'destinatario'])).optional().default([]),
    documentos: z.array(z.object({ tipoId: z.enum(Object.keys(cat.TIPOS_ID)), numId: z.string().trim().regex(/^\d{5,15}$/, 'documento inválido') })).min(1).max(30),
  }).parse(req.body);
  const resultados = [];
  for (const x of d.documentos) {
    const r1 = await op.traerTercero(req.empresaId, d.clave, req.usuario._id, { ...x, roles: d.roles });
    resultados.push({ ...x, ...r1 });
    if (!r1.ok && /contrase|clave|password|autentic|usuario (no |inv|o |y )/i.test(r1.mensaje || '')) break;
  }
  await auditar(req, 'importar_rndc', { entidad: 'Tercero', detalle: { solicitados: d.documentos.length, traidos: resultados.filter(x => x.ok).length } });
  res.json(resultados);
});

r.post('/importar/vehiculos', permitir(P.MAESTROS_EDITAR), permitir(P.RNDC_CONSULTAR, P.RNDC_OPERAR), async (req, res) => {
  const d = z.object({ clave, placas: z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{5,6}$/, 'placa inválida')).min(1).max(30) }).parse(req.body);
  const resultados = [];
  for (const placa of d.placas) {
    const r1 = await op.traerVehiculo(req.empresaId, d.clave, req.usuario._id, { placa });
    resultados.push({ placa, ...r1 });
    if (!r1.ok && /contrase|clave|password|autentic|usuario (no |inv|o |y )/i.test(r1.mensaje || '')) break;
  }
  await auditar(req, 'importar_rndc', { entidad: 'Vehiculo', detalle: { solicitados: d.placas.length, traidos: resultados.filter(x => x.ok).length } });
  res.json(resultados);
});

// ── Historial de transacciones ─────────────────────────────────────────────
r.get('/transacciones', permitir(P.RNDC_OPERAR, P.RNDC_CONSULTAR, P.AUDITORIA_VER), async (req, res) => {
  const f = deEmpresa(req);
  if (req.query.viaje && mongoose.isValidObjectId(req.query.viaje)) f.viaje = req.query.viaje;
  if (req.query.ok === '0') f.ok = false;
  if (req.query.ok === '1') f.ok = true;
  const p = paginacion(req.query, { porDefecto: 50, maximo: 200 });
  if (p.activa) {
    // Búsqueda en la base: referencia, mensaje, radicado, nombre del usuario o proceso (el navegador manda los
    // códigos de proceso cuyo nombre coincide con lo escrito)
    const texto = String(req.query.q || '').trim().slice(0, 60);
    if (texto) {
      const re = new RegExp(escaparRegex(texto), 'i');
      const usuarios = await Usuario.find({ empresa: req.empresaId, nombre: re }).select('_id').limit(50).lean();
      const procesos = String(req.query.procesos || '').split(',').filter(Boolean).map(Number).filter(Number.isInteger).slice(0, 30);
      f.$or = [{ referencia: re }, { mensaje: re }, { radicado: re },
        ...(usuarios.length ? [{ usuario: { $in: usuarios.map((u) => u._id) } }] : []), ...(procesos.length ? [{ proceso: { $in: procesos } }] : [])];
    }
    // La lista no lleva el XML enviado ni la respuesta (unos 5 KB por fila): solo lo que muestra la tabla
    const { items, total } = await listarPagina(TransaccionRndc, f, p, { orden: { createdAt: -1 }, select: '-solicitud -respuesta -url',
      populate: { path: 'usuario', select: 'nombre' } });
    return res.json(pagina(items, total, p));
  }
  const lista = await TransaccionRndc.find(f).sort({ createdAt: -1, _id: -1 }).limit(Math.min(Number(req.query.limite) || 100, 500))
    .select('-solicitud -respuesta -url').populate('usuario', 'nombre').lean();
  res.json(lista);
});

export default r;
