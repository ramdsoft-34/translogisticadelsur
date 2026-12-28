// Anulaciones en el RNDC: un documento suelto, varios viajes a la vez y la anulación guiada en el orden oficial.
//
// Orden (Resolución 20263040016075 de 2026, num. 6.1): 29 cumplido del manifiesto → 28 cumplido de la remesa → 32 manifiesto → 9 remesa.
//
// Reglas de la anulación guiada:
//  - Antes de enviar nada se consulta el estado real en el RNDC. Sin respuesta no se anula nada.
//  - Con factura electrónica registrada no se anula: primero se anula la factura (proceso 96).
//  - Solo se envían los pasos que hacen falta. Cada paso aceptado se guarda de una vez; si uno falla, se detiene ahí.
//  - Continuar es volver a llamarla: se consulta otra vez y se sigue con lo que falte.
//  - Un documento que el RNDC deja de devolver al consultarlo por su número está anulado (comprobado en el RNDC real el 28/12/2026).
import { FacturaRemesaRndc, LiquidacionConductor, Viaje } from '../../models/index.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { auditar } from '../auditoria.js';
import { txt } from '../../utils/texto.js';
import { bloquear, cargarViaje, credenciales, desbloquear, documentosAlaApp, empresaConRndc, registrar, RESPUESTA_DUDOSA } from './operaciones.js';
import { variablesAnulacion } from './documentos.js';
import { validarVariables } from './xml.js';
import { MOTIVOS_REEMPLAZO, topeAnulaciones } from './catalogos.js';
import { momentoRndc, pedir, RechazoClave, SinRespuesta } from './sincronizacion.js';
import { numeroFactura } from './facturasRemesa.js';

const DIA = 86400000;
const COLOMBIA = 5 * 3600000;
const ESPERA_CONSULTA_MS = 30000;
const LIMITE_MS = 25000;                          // no se empieza otro paso después de esto: el servidor web corta la petición a los 120 s
const LECTURA_MAX_MS = 60000;                     // si solo leer el estado tarda más, no se empieza a anular
const PLAZO_DIAS = { cumplidoManifiesto: 90, cumplidoRemesa: 60 };   // manual v3.0: ACM060 y ACR060

// Respuesta del RNDC cuando lo que se quiere anular ya está anulado, o ya no hay cumplido que anular (ACR070, ACM070)
export const YA_ANULADO = /ANR010|ANM031|AC[RM]0[37]0|ya (se encuentra|fue|estaba) anulad/i;

// Lo que se consulta de cada documento, en el orden en que se anulan
const DOCS = {
  cumplidoManifiesto: { proceso: 29, de: 'manifiesto', que: 'cumplidoManifiesto', nombre: 'Cumplido del manifiesto' },
  cumplidoRemesa: { proceso: 28, de: 'remesa', que: 'facturaRemesa', nombre: 'Cumplido de la remesa' },   // la misma consulta trae la factura
  manifiesto: { proceso: 32, de: 'manifiesto', que: 'manifiesto', anulacion: 'anulacionManifiesto', nombre: 'Manifiesto' },
  remesa: { proceso: 9, de: 'remesa', que: 'remesa', anulacion: 'anulacionRemesa', nombre: 'Remesa' },
};
const NUMERO = { manifiesto: ['NUMMANIFIESTOCARGA', 'nummanifiestocarga'], remesa: ['CONSECUTIVOREMESA', 'consecutivoremesa'] };
export const CAMINOS = {
  reversar: ['cumplidoManifiesto', 'cumplidoRemesa'],
  manifiesto: ['cumplidoManifiesto', 'cumplidoRemesa', 'manifiesto'],
  todo: ['cumplidoManifiesto', 'cumplidoRemesa', 'manifiesto', 'remesa'],
};
export const motivoDe = (doc, d) => (DOCS[doc].de === doc ? (doc === 'manifiesto' ? d.motivoManifiesto : d.motivoRemesa) : d.motivoCumplido);

const textoFactura = (remesa, factura) => `La remesa ${remesa} tiene registrada la factura electrónica ${factura} en el RNDC. Anule primero la factura en el portal del RNDC (Reversar → Anular factura electrónica, proceso 96) y vuelva a intentarlo.`;

// Cómo queda el viaje cuando un documento deja de estar vigente en el RNDC
function cambios(v, doc, { motivo = '', mensaje }) {
  const ahora = new Date();
  const set = { [`${doc}.estado`]: 'anulado', [`${doc}.anuladoEn`]: ahora, [`${doc}.mensaje`]: mensaje };
  if (DOCS[doc].de === doc) set[`anuladoBase.${doc}`] = v[doc].numero;
  else {
    set[`cumplidoAnulado.${DOCS[doc].de}`] = { radicado: txt(v[doc]?.radicado), fecha: ahora };
    set.consultaCumplido = { fecha: ahora, resultado: doc === 'cumplidoManifiesto' && v.cumplidoRemesa?.estado === 'aceptado' ? 'parcial' : 'pendiente', alerta: '' };
  }
  if (doc === 'manifiesto') { set.estado = 'remesa'; if (MOTIVOS_REEMPLAZO.includes(motivo)) set.manifiestoReemplazado = v.manifiesto.numero; }
  if (doc === 'remesa') set.estado = 'registrado';
  if (doc === 'cumplidoManifiesto') set.estado = 'manifestado';
  return set;
}
async function guardar(empresaId, v, doc, datos) {
  await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: cambios(v, doc, datos) });
  // Sin cumplido, la remesa deja de contar en el control de facturas hasta que se vuelva a cumplir
  if (doc === 'cumplidoRemesa') await FacturaRemesaRndc.updateOne({ empresa: empresaId, remesa: v.remesa.numero }, { $set: { vigente: false } });
}

// Consultas de este módulo: al servidor general (el de consultas puede ir atrasado) y con errores claros
async function preguntar(empresaId, clave, usuarioId, v, doc, que = DOCS[doc].que) {
  const { de } = DOCS[doc]; const numero = txt(v[de]?.numero);
  if (!numero) return null;
  const [filtro, campo] = NUMERO[de];
  const docs = await pedir(empresaId, clave, usuarioId, { que, filtros: { [filtro]: numero }, viaje: v._id, confirmar: true, esperaMs: ESPERA_CONSULTA_MS });
  return docs.filter(d => txt(d[campo]) === numero && txt(d.estado).toUpperCase() !== 'AN').sort((a, b) => Number(b.ingresoid) - Number(a.ingresoid))[0] || null;
}
const traducir = (e, que) => {
  if (e instanceof RechazoClave) return new ErrorHttp(400, e.message);
  if (e instanceof SinRespuesta) return new ErrorHttp(502, `${que}: ${e.message}`);
  return e;
};

// ── Un documento ────────────────────────────────────────────────────────────
async function anularDocumento({ empresa, cred, clave, empresaId, viajeId, usuarioId }, datos) {
  const { v } = await cargarViaje(empresaId, viajeId);
  const doc = datos.documento;
  const requisitos = {
    remesa: [v.remesa?.estado === 'aceptado', 'La remesa no está aceptada'],
    manifiesto: [v.manifiesto?.estado === 'aceptado', 'El manifiesto no está aceptado'],
    cumplidoRemesa: [v.cumplidoRemesa?.estado === 'aceptado', 'El cumplido de la remesa no está aceptado'],
    cumplidoManifiesto: [v.cumplidoManifiesto?.estado === 'aceptado', 'El cumplido del manifiesto no está aceptado'],
  };
  if (!requisitos[doc]) throw new ErrorHttp(400, 'Documento inválido');
  if (!requisitos[doc][0]) throw new ErrorHttp(409, requisitos[doc][1]);
  // Orden que exige el RNDC
  const cumplido = (d) => v[d]?.estado === 'aceptado';
  if (doc !== 'cumplidoManifiesto' && cumplido('cumplidoManifiesto')) throw new ErrorHttp(409, 'El manifiesto ya está cumplido; anule primero el cumplido del manifiesto');
  if (['manifiesto', 'remesa'].includes(doc) && cumplido('cumplidoRemesa')) throw new ErrorHttp(409, 'La remesa ya está cumplida; anule primero el cumplido de la remesa');
  if (doc === 'remesa' && v.manifiesto?.estado === 'aceptado') throw new ErrorHttp(409, 'Primero anule el manifiesto que contiene esta remesa');
  const a = variablesAnulacion(empresa, v, doc, datos);
  const problemas = validarVariables(a.proceso, a.variables);
  if (problemas.length) throw new ErrorHttp(422, 'Faltan datos para la anulación', problemas);
  const res = await registrar(empresa, cred, a.proceso, a.variables, { usuario: usuarioId, viaje: v._id, referencia: `Viaje ${v.numero}` });
  if (res.ok) {
    await guardar(empresaId, v, doc, { motivo: datos.motivo, mensaje: `Anulado (radicado ${res.radicado})` });
    return { ok: true, radicado: res.radicado, mensaje: '' };
  }
  // «ya se encuentra anulada» (p. ej. ANR010): se anuló por fuera de la plataforma; se registra igual que una anulación propia
  if (YA_ANULADO.test(res.mensaje || '')) {
    const ingreso = /DUPLICADO\s*:\s*(\d+)/i.exec(res.mensaje)?.[1] || '';
    await guardar(empresaId, v, doc, { motivo: datos.motivo, mensaje: `Ya estaba anulado en el RNDC${ingreso ? ` (radicado ${ingreso})` : ''}` });
    return { ok: true, yaAnulado: true, radicado: ingreso, mensaje: `El RNDC ya tenía anulado este documento (${DOCS[doc].nombre.toLowerCase()} ${v[DOCS[doc].de].numero}); quedó anulado también en la plataforma` };
  }
  // Se cortó la conexión o respondió con un error interno: la anulación pudo quedar. Se confirma con una consulta
  if (RESPUESTA_DUDOSA.test(res.mensaje || '')) {
    let sigue;
    try { sigue = await preguntar(empresaId, clave, usuarioId, v, doc); } catch (e) {
      return { ok: false, porConfirmar: true, radicado: '', mensaje: `${res.mensaje} — No se pudo confirmar si la anulación quedó en el RNDC (${e.message}). Vuelva a abrir la anulación en unos minutos: se consulta de nuevo antes de enviar nada.` };
    }
    if (!sigue) {
      await guardar(empresaId, v, doc, { motivo: datos.motivo, mensaje: 'Anulado: el RNDC no envió el radicado, pero se confirmó por consulta' });
      return { ok: true, radicado: '', mensaje: 'El RNDC respondió con error, pero la anulación sí quedó (confirmada por consulta)' };
    }
  }
  return { ok: false, radicado: '', mensaje: res.mensaje };
}

// La factura bloquea la anulación de los cumplidos. Se lee en el momento; para lo demás basta la última lectura guardada
async function exigirSinFactura(empresaId, clave, usuarioId, v, enVivo) {
  let factura = '';
  if (enVivo) {
    try { factura = numeroFactura((await preguntar(empresaId, clave, usuarioId, v, 'cumplidoRemesa'))?.facturaelectronica); }
    catch (e) { throw traducir(e, 'No se anuló nada: no se pudo confirmar en el RNDC si la remesa tiene factura'); }
  } else if (v.remesa?.numero) factura = (await FacturaRemesaRndc.findOne({ empresa: empresaId, remesa: v.remesa.numero, vigente: true, sinFactura: false }).select('factura').lean())?.factura || '';
  if (factura) throw new ErrorHttp(409, textoFactura(v.remesa.numero, factura));
}

// Anulación de un documento, o del manifiesto y la remesa («ambos»)
export async function anular(empresaId, viajeId, clave, usuarioId, datos) {
  const empresa = await empresaConRndc(empresaId);
  const c = { empresa, cred: credenciales(empresa, clave), clave, empresaId, viajeId, usuarioId };
  await bloquear(empresaId, viajeId);
  try {
    const v = await Viaje.findOne({ empresa: empresaId, _id: viajeId }).lean();
    if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
    await exigirSinFactura(empresaId, clave, usuarioId, v, /^cumplido/.test(datos.documento) && v[datos.documento]?.estado === 'aceptado');
    if (datos.documento !== 'ambos') return await anularDocumento(c, datos);
    const manifiesto = await anularDocumento(c, { ...datos, documento: 'manifiesto' });
    if (!manifiesto.ok) return { ...manifiesto, mensaje: `Manifiesto: ${manifiesto.mensaje}` };
    const remesa = await anularDocumento(c, { ...datos, documento: 'remesa', motivo: datos.motivoRemesa });
    return { ok: remesa.ok, radicado: [manifiesto.radicado, remesa.radicado].filter(Boolean).join(' y '), manifiesto, remesa,
      mensaje: remesa.ok ? '' : `El manifiesto quedó anulado, pero el RNDC rechazó la anulación de la remesa: ${remesa.mensaje}. Anúlela desde «Anulados».` };
  } finally {
    await desbloquear(empresaId, viajeId);
    documentosAlaApp(empresaId, viajeId);
  }
}

// ── Anulación guiada ────────────────────────────────────────────────────────
// Estado real de los cuatro documentos en el RNDC (null = no vigente) y los que la plataforma tiene vigentes pero el RNDC ya no
async function leerRndc(empresaId, clave, usuarioId, v) {
  const real = {};
  try {
    // Una tras otra: si la contraseña está mala, no se intenta varias veces
    for (const doc of Object.keys(DOCS)) real[doc] = await preguntar(empresaId, clave, usuarioId, v, doc);
    // Un manifiesto o una remesa que no aparece solo se da por anulado con su anulación a la vista
    for (const doc of ['manifiesto', 'remesa']) {
      const local = v[doc]?.estado === 'aceptado';
      if (local && !real[doc] && !(await preguntar(empresaId, clave, usuarioId, v, doc, DOCS[doc].anulacion))) {
        throw new ErrorHttp(409, `El RNDC no devuelve ${doc === 'manifiesto' ? 'el manifiesto' : 'la remesa'} ${v[doc].numero} ni su anulación. Revíselo en el portal del RNDC antes de anular.`);
      }
      if (!local && real[doc]) throw new ErrorHttp(409, `En el RNDC sigue vigente ${doc === 'manifiesto' ? 'el manifiesto' : 'la remesa'} ${v[doc].numero}, pero aquí no figura como aceptado. Revise el viaje antes de anular.`);
    }
  } catch (e) { throw traducir(e, 'No se anuló nada: no se pudo consultar el estado en el RNDC'); }
  return real;
}
// 'pendiente' = hay que enviarlo · 'yaEstaba' = el RNDC ya no lo tiene y aquí sí. Lo que no aplica no sale.
const pasosDe = (v, real, camino) => CAMINOS[camino].filter(doc => real[doc] || v[doc]?.estado === 'aceptado')
  .map(doc => ({ documento: doc, proceso: DOCS[doc].proceso, nombre: DOCS[doc].nombre, numero: v[DOCS[doc].de].numero, estado: real[doc] ? 'pendiente' : 'yaEstaba', radicado: '', mensaje: '' }));

async function viajeAnulable(empresaId, viajeId) {
  const v = await Viaje.findOne({ empresa: empresaId, _id: viajeId }).lean();
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  if (!['manifestado', 'cumplido', 'remesa'].includes(v.estado)) throw new ErrorHttp(409, 'El viaje no tiene documentos vigentes en el RNDC');
  return v;
}

/** El titular acepta o rechaza el cumplido hasta el final del día siguiente al que se radicó (hora de Colombia); después queda aceptado solo. */
export function cierreAceptacion(radicado) {
  if (!radicado) return null;
  const c = new Date(new Date(radicado).getTime() - COLOMBIA);
  return new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth(), c.getUTCDate() + 2) + COLOMBIA);
}
const diaTexto = (f) => new Date(f).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' });

/** Tope mensual de anulaciones que le aplica a un manifiesto, con los manifiestos de ese mes que hay en la plataforma. */
export async function topeDelMes(empresaId, fecha) {
  if (!fecha) return null;
  const c = new Date(new Date(fecha).getTime() - COLOMBIA);
  const inicio = new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth(), 1) + COLOMBIA); const fin = new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth() + 1, 1) + COLOMBIA);
  const expedidos = await Viaje.countDocuments({ empresa: empresaId, 'manifiesto.fecha': { $gte: inicio, $lt: fin }, 'manifiesto.estado': { $in: ['aceptado', 'anulado'] } });
  return { mes: c.toLocaleDateString('es-CO', { month: 'long', timeZone: 'UTC' }), expedidos, porcentaje: topeAnulaciones(expedidos) };
}

// Primer paso del asistente: qué hay vigente en el RNDC y qué se haría en cada camino. No envía ni guarda nada.
export async function estadoAnulacion(empresaId, viajeId, clave, usuarioId) {
  const v = await viajeAnulable(empresaId, viajeId);
  const real = await leerRndc(empresaId, clave, usuarioId, v);
  const factura = numeroFactura(real.cumplidoRemesa?.facturaelectronica);
  const avisos = [];
  // Solo avisa: la norma no deja anular un cumplido aceptado por el titular, pero no se ha visto que el RNDC lo rechace siempre
  const cumplidoEn = momentoRndc(real.cumplidoManifiesto?.fechaing); const cierre = cierreAceptacion(cumplidoEn);
  if (cierre && Date.now() >= cierre.getTime()) {
    avisos.push(`El cumplido del manifiesto se registró el ${diaTexto(cumplidoEn)}. El plazo del titular para aceptarlo o rechazarlo cerró al final del ${diaTexto(cierre.getTime() - 1)}, así que el RNDC lo da por aceptado y puede no dejar anularlo (Resolución 20263040016075 de 2026). Puede intentarlo: si lo rechaza, no se anula nada más.`);
  }
  for (const [doc, dias] of Object.entries(PLAZO_DIAS)) {
    const f = momentoRndc(real[doc]?.fechaing);
    if (f && Date.now() - f.getTime() > dias * DIA) avisos.push(`${DOCS[doc].nombre}: se registró hace más de ${dias} días y el RNDC puede rechazar su anulación.`);
  }
  if (v.liquidacionConductor) {
    const l = await LiquidacionConductor.findOne({ empresa: empresaId, _id: v.liquidacionConductor, estado: 'VIGENTE' }).select('numero pagado').lean();
    if (l) avisos.push(`El viaje está en la liquidación del conductor ${l.numero}${l.pagado > 0 ? ', que ya tiene pagos' : ''}. La anulación no cambia esa liquidación.`);
  }
  return { viaje: v._id, numero: v.numero, manifiesto: v.manifiesto?.numero || '', remesa: v.remesa?.numero || '', factura, bloqueo: factura ? textoFactura(v.remesa.numero, factura) : '', avisos,
    caminos: Object.fromEntries(Object.keys(CAMINOS).map(k => [k, pasosDe(v, real, k)])), tope: real.manifiesto ? await topeDelMes(empresaId, v.manifiesto?.fecha) : null };
}

// datos: { camino, motivoCumplido, motivoManifiesto, motivoRemesa, observaciones }
export async function anularGuiado(empresaId, viajeId, clave, usuarioId, datos, req = null) {
  const inicio = Date.now();
  const empresa = await empresaConRndc(empresaId);
  const c = { empresa, cred: credenciales(empresa, clave), clave, empresaId, viajeId, usuarioId };
  await bloquear(empresaId, viajeId);
  try {
    const v = await viajeAnulable(empresaId, viajeId);
    const real = await leerRndc(empresaId, clave, usuarioId, v);
    const factura = numeroFactura(real.cumplidoRemesa?.facturaelectronica);
    if (factura) throw new ErrorHttp(409, textoFactura(v.remesa.numero, factura));
    const pasos = pasosDe(v, real, datos.camino);
    if (!pasos.length) throw new ErrorHttp(409, datos.camino === 'reversar' ? 'El viaje no tiene cumplidos vigentes en el RNDC' : 'El viaje no tiene documentos vigentes en el RNDC');
    const sinMotivo = pasos.filter(p => p.estado === 'pendiente' && !motivoDe(p.documento, datos));
    if (sinMotivo.length) throw new ErrorHttp(400, `Elija el motivo de anulación: ${sinMotivo.map(p => p.nombre.toLowerCase()).join(', ')}`);
    // Cumplidos que la plataforma no conocía (o de los que tenía otro radicado): primero se anotan como están en el RNDC
    const set = {};
    for (const doc of CAMINOS.reversar) {
      const d = real[doc];
      if (!d || (v[doc]?.estado === 'aceptado' && txt(v[doc].radicado) === txt(d.ingresoid))) continue;
      set[doc] = { numero: v[DOCS[doc].de].numero, radicado: txt(d.ingresoid), fecha: momentoRndc(d.fechaing), estado: 'aceptado', origen: 'portal', mensaje: 'Cumplido en el portal del RNDC, confirmado por consulta' };
    }
    if (set.cumplidoManifiesto) set.estado = 'cumplido';
    if (Object.keys(set).length) await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: set });

    let mensaje = ''; let pausa = false;
    if (Date.now() - inicio > LECTURA_MAX_MS) throw new ErrorHttp(502, 'No se anuló nada: el RNDC está respondiendo muy lento. Intente de nuevo en unos minutos');
    for (const [i, p] of pasos.entries()) {
      if (i && Date.now() - inicio > LIMITE_MS) { pausa = true; mensaje = 'El RNDC está respondiendo lento. Lo anulado hasta aquí quedó guardado: presione «Continuar» para seguir.'; break; }
      await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: { enviandoRndc: new Date() } }, { timestamps: false });   // renueva el bloqueo
      let r;
      if (p.estado === 'yaEstaba') {
        p.mensaje = 'Ya no estaba vigente en el RNDC';
        await guardar(empresaId, await Viaje.findOne({ empresa: empresaId, _id: v._id }).lean(), p.documento, { motivo: motivoDe(p.documento, datos), mensaje: `${p.mensaje} (anulado por fuera de la plataforma)` });
      } else {
        try { r = await anularDocumento(c, { documento: p.documento, motivo: motivoDe(p.documento, datos), observaciones: datos.observaciones }); }
        catch (e) { r = { ok: false, radicado: '', mensaje: e.detalles?.length ? `${e.message}: ${e.detalles.join('. ')}` : e.message }; }
        Object.assign(p, { estado: !r.ok ? 'fallo' : r.yaAnulado ? 'yaEstaba' : 'hecho', radicado: r.radicado, mensaje: r.mensaje, ...(r.porConfirmar ? { porConfirmar: true } : {}) });
      }
      await auditar(req, 'rndc_anular', { empresa: empresaId, usuario: usuarioId, entidad: 'Viaje', entidadId: v._id,
        detalle: { guiada: true, camino: datos.camino, documento: p.documento, proceso: p.proceso, numero: p.numero, motivo: motivoDe(p.documento, datos), observaciones: datos.observaciones, resultado: p.estado, radicado: p.radicado } });
      if (p.estado === 'fallo') { mensaje = `${p.nombre} ${p.numero}: ${p.mensaje}`; break; }
    }
    const f = await Viaje.findOne({ empresa: empresaId, _id: v._id }).select('estado').lean();
    return { ok: pasos.every(p => p.estado === 'hecho' || p.estado === 'yaEstaba'), pausa, pasos, mensaje, estado: f.estado };
  } finally {
    await desbloquear(empresaId, viajeId);
    documentosAlaApp(empresaId, viajeId);
  }
}
