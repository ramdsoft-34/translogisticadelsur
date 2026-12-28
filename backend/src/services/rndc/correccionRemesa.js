// Corregir una remesa ya expedida (proceso 38) sin anularla.
//
// Fuente: guía de monitoreo de flota del Ministerio (19/11/2025, num. 7.2). Solo se puede cambiar la cita de cargue, la cita de
// descargue y la sede de descargue dentro del mismo municipio. Cantidad, peso, unidad, naturaleza, sede de cargue u otro municipio
// no están permitidos: hay que anular y expedir de nuevo. El generador queda por fuera (la guía lo trae con los códigos 4 y 5).
//
// El viaje solo cambia cuando el RNDC acepta. Ningún envío real todavía: ver docs/RNDC.md.
import { Tercero, Viaje } from '../../models/index.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { auditar } from '../auditoria.js';
import { txt } from '../../utils/texto.js';
import { nombreCompleto } from '../../utils/nombres.js';
import { bloquear, cargarViaje, credenciales, desbloquear, documentosAlaApp, empresaConRndc, registrar, RESPUESTA_DUDOSA, variablesEnviadas } from './operaciones.js';
import { validarVariables } from './xml.js';
import { CAMBIO_REMESA, MOTIVO_CAMBIO_CITA } from './catalogos.js';
import { facturasDe } from './facturasRemesa.js';
import { pedir, RechazoClave, SinRespuesta } from './sincronizacion.js';
import { deFechaHora } from './tiemposCumplido.js';

const HORA = 3600000;
const ESPERA_CONSULTA_MS = 30000;
// Variable de la remesa que guarda cada cita
const CITA = { citaCargue: ['FECHACITAPACTADACARGUE', 'HORACITAPACTADACARGUE'], citaDescargue: ['FECHACITAPACTADADESCARGUE', 'HORACITAPACTADADESCARGUEREMESA'] };
const NOMBRE = { citaCargue: 'cita de cargue', citaDescargue: 'cita de descargue', sedeDescargue: 'sede de descargue' };

// dd/mm/aaaa (también d/m/aaaa o aaaa/mm/dd) → aaaa-mm-dd
export function diaIso(v) {
  const m = /^(\d{1,4})[/-](\d{1,2})[/-](\d{1,4})/.exec(txt(v)); if (!m) return '';
  const [a, d] = m[1].length === 4 ? [m[1], m[3]] : [m[3], m[1]];
  return `${a}-${m[2].padStart(2, '0')}-${d.padStart(2, '0')}`;
}
const horaDe = (v) => { const m = /^(\d{1,2}):(\d{2})/.exec(txt(v)); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''; };
const ddmm = (iso) => iso.split('-').reverse().join('/');
const cita = (vars, cual) => ({ fecha: diaIso(vars?.[CITA[cual][0]]), hora: horaDe(vars?.[CITA[cual][1]]) });
const textoCita = (c) => (c?.fecha ? `${ddmm(c.fecha)} ${c.hora}` : 'sin dato');

/** Problemas de una cita nueva según la guía del Ministerio (regla pura). */
export function problemasCita(cambio, nueva, { cargue, descargue } = {}, ahora = new Date()) {
  const f = deFechaHora(nueva?.fecha, nueva?.hora);
  if (!f) return ['Escriba la fecha y la hora de la nueva cita'];
  const p = [];
  if (f - ahora <= HORA) p.push('La nueva cita debe quedar a más de 1 hora de este momento');
  if (cambio === 'citaDescargue' && f - ahora > 24 * HORA) p.push('El RNDC solo deja mover la cita de descargue a las próximas 24 horas');
  const actual = cambio === 'citaCargue' ? cargue : descargue; const otra = cambio === 'citaCargue' ? descargue : cargue;
  if (actual?.fecha === nueva.fecha && actual?.hora === nueva.hora) p.push('Es la misma cita que ya tiene la remesa');
  const o = deFechaHora(otra?.fecha, otra?.hora);
  if (o && cambio === 'citaCargue' && f >= o) p.push(`La cita de cargue debe ser antes de la de descargue (${textoCita(otra)})`);
  if (o && cambio === 'citaDescargue' && f <= o) p.push(`La cita de descargue debe ser después de la de cargue (${textoCita(otra)})`);
  return p;
}

async function viajeCorregible(empresaId, viajeId) {
  const { v } = await cargarViaje(empresaId, viajeId);
  if (v.estado !== 'manifestado' || v.manifiesto?.estado !== 'aceptado' || v.remesa?.estado !== 'aceptado') throw new ErrorHttp(409, 'Solo se corrige una remesa vigente que esté en un manifiesto vigente');
  if (v.cumplidoRemesa?.estado === 'aceptado' || v.cumplidoManifiesto?.estado === 'aceptado') throw new ErrorHttp(409, 'La remesa ya está cumplida: reverse primero el cumplido');
  const factura = (await facturasDe(empresaId, [v.remesa.numero])).get(v.remesa.numero);
  if (factura?.estado === 'con') throw new ErrorHttp(409, `La remesa ya tiene registrada la factura ${factura.numero} en el RNDC: no se puede corregir`);
  return v;
}

// Destinatario actual y las sedes a las que se puede cambiar: las del mismo municipio exacto
async function sedes(empresaId, v, codigo) {
  const mun = txt(codigo); if (!/^\d{8}$/.test(mun)) return [];
  const actual = v.destinatarioRemesa || v.destinatario || {};
  const lista = await Tercero.find({ empresa: empresaId, codMunicipio: mun, activo: { $ne: false }, 'sede.codigo': { $nin: ['', null] } })
    .select('tipoId numId nombres apellido1 apellido2 sede direccion').limit(400).lean();
  return lista.map(t => ({ id: String(t._id), tipoId: t.tipoId, numId: t.numId, sede: t.sede.codigo, nombre: nombreCompleto(t), nombreSede: t.sede.nombre || '', direccion: t.direccion || '',
    actual: t.numId === txt(actual.numId) && txt(t.sede.codigo) === txt(actual.sede) }))
    .sort((a, b) => (b.numId === txt(actual.numId)) - (a.numId === txt(actual.numId)) || a.nombre.localeCompare(b.nombre, 'es') || a.sede.localeCompare(b.sede, 'es', { numeric: true }));
}

// Para abrir la ventana: lo que tiene hoy la remesa. No consulta ni envía nada.
export async function datosCorreccion(empresaId, viajeId) {
  const v = await viajeCorregible(empresaId, viajeId);
  const R = await variablesEnviadas(empresaId, v._id, 3);
  return { viaje: v._id, numero: v.numero, remesa: v.remesa.numero, manifiesto: v.manifiesto.numero, citaCargue: cita(R, 'citaCargue'), citaDescargue: cita(R, 'citaDescargue'),
    sedes: await sedes(empresaId, v, v.codDestinoSede), motivos: MOTIVO_CAMBIO_CITA,
    historial: (v.correccionesRemesa || []).filter(c => c.remesa === v.remesa.numero).map(({ fecha, cambio, antes, despues, radicado }) => ({ fecha, cambio, antes, despues, radicado })).reverse() };
}

// Lo que el RNDC tiene ahora de esa remesa
async function leerRemesa(empresaId, clave, usuarioId, v) {
  const docs = await pedir(empresaId, clave, usuarioId, { que: 'citasRemesa', filtros: { CONSECUTIVOREMESA: v.remesa.numero }, viaje: v._id, confirmar: true, esperaMs: ESPERA_CONSULTA_MS });
  const d = docs.find(x => txt(x.consecutivoremesa) === v.remesa.numero);
  return d ? Object.fromEntries(Object.entries(d).map(([k, x]) => [k.toUpperCase(), x])) : null;
}

// datos: { cambio, motivo, fecha 'aaaa-mm-dd', hora 'HH:MM', sede (id del tercero) }
export async function corregirRemesa(empresaId, viajeId, clave, usuarioId, datos, req = null) {
  const empresa = await empresaConRndc(empresaId);
  const cred = credenciales(empresa, clave);
  const { cambio } = datos;
  if (!CAMBIO_REMESA[cambio]) throw new ErrorHttp(400, 'Corrección no válida');
  await bloquear(empresaId, viajeId);
  try {
    const v = await viajeCorregible(empresaId, viajeId);
    // Estado y valores reales: si no se pueden leer, no se envía nada
    let real;
    try { real = await leerRemesa(empresaId, clave, usuarioId, v); } catch (e) {
      if (e instanceof RechazoClave) throw new ErrorHttp(400, e.message);
      if (e instanceof SinRespuesta) throw new ErrorHttp(502, `No se corrigió nada: no se pudo consultar la remesa en el RNDC. ${e.message}`);
      throw e;
    }
    if (!real) throw new ErrorHttp(409, `El RNDC no devuelve la remesa ${v.remesa.numero}: revise con «Verificar en RNDC» si fue anulada`);
    if (txt(real.ESTADO) === 'CE') throw new ErrorHttp(409, `La remesa ${v.remesa.numero} ya está cumplida en el RNDC: no se puede corregir. Use «Verificar en RNDC» para actualizar el viaje`);

    const vars = [['NUMNITEMPRESATRANSPORTE', `${empresa.nit}${empresa.dv || ''}`], ['CONSECUTIVOREMESA', v.remesa.numero], ['CODIGOCAMBIO', CAMBIO_REMESA[cambio]]];
    let nuevas; let antes; let despues; let destinatario = null; let quedo;
    if (cambio === 'sedeDescargue') {
      const s = (await sedes(empresaId, v, v.codDestinoSede)).find(x => x.id === String(datos.sede));
      if (!s) throw new ErrorHttp(422, 'Elija una sede registrada en el mismo municipio de descargue. Para otro municipio hay que anular la remesa y expedirla de nuevo');
      if (s.numId === txt(real.NUMIDDESTINATARIO) && s.sede === txt(real.CODSEDEDESTINATARIO)) throw new ErrorHttp(422, 'Es la misma sede que ya tiene la remesa');
      vars.push(['CODTIPOIDDESTINATARIONUEVO', s.tipoId], ['NUMIDDESTINATARIONUEVO', s.numId], ['CODSEDEDESTINATARIONUEVO', s.sede]);
      nuevas = { CODTIPOIDDESTINATARIO: s.tipoId, NUMIDDESTINATARIO: s.numId, CODSEDEDESTINATARIO: s.sede };
      destinatario = { tipoId: s.tipoId, numId: s.numId, sede: s.sede };
      antes = `${txt(real.NUMIDDESTINATARIO)} sede ${txt(real.CODSEDEDESTINATARIO)}`; despues = `${s.nombre}, sede ${s.sede}${s.nombreSede ? ` ${s.nombreSede}` : ''}`;
      quedo = (d) => txt(d.NUMIDDESTINATARIO) === s.numId && txt(d.CODSEDEDESTINATARIO) === s.sede;
    } else {
      const nueva = { fecha: datos.fecha, hora: horaDe(datos.hora) };
      if (!MOTIVO_CAMBIO_CITA[datos.motivo]) throw new ErrorHttp(422, 'Elija quién incumplió la cita');
      const problemas = problemasCita(cambio, nueva, { cargue: cita(real, 'citaCargue'), descargue: cita(real, 'citaDescargue') });
      if (problemas.length) throw new ErrorHttp(422, `Revise la ${NOMBRE[cambio]}`, problemas);
      const lado = cambio === 'citaCargue' ? 'CARGUE' : 'DESCARGUE';
      vars.push(['MOTIVOCAMBIO', String(datos.motivo)], [`FECHACITAPACTADA${lado}NUEVO`, ddmm(nueva.fecha)], [`HORACITAPACTADA${lado}NUEVO`, nueva.hora]);
      nuevas = { [CITA[cambio][0]]: ddmm(nueva.fecha), [CITA[cambio][1]]: nueva.hora };
      antes = textoCita(cita(real, cambio)); despues = textoCita(nueva);
      quedo = (d) => textoCita(cita(d, cambio)) === despues;
    }
    const faltan = validarVariables(38, vars);
    if (faltan.length) throw new ErrorHttp(422, 'Faltan datos para la corrección', faltan);
    let res = await registrar(empresa, cred, 38, vars, { usuario: usuarioId, viaje: v._id, referencia: `Viaje ${v.numero}` });
    if (!res.ok && RESPUESTA_DUDOSA.test(res.mensaje || '')) {
      // Pudo quedar aunque respondiera con error: se confirma leyendo la remesa
      try {
        const d = await leerRemesa(empresaId, clave, usuarioId, v);
        if (d && quedo(d)) res = { ok: true, radicado: '', mensaje: 'El RNDC respondió con error, pero el cambio sí quedó (confirmado por consulta)' };
      } catch (e) { res = { ...res, mensaje: `${res.mensaje} — No se pudo confirmar si el cambio quedó (${e.message}). Vuelva a intentarlo: antes de enviar se consulta la remesa.` }; }
    }
    if (res.ok) {
      await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { ...(destinatario ? { $set: { destinatario } } : {}),
        $push: { correccionesRemesa: { fecha: new Date(), remesa: v.remesa.numero, cambio, motivo: destinatario ? '' : String(datos.motivo), antes, despues, radicado: res.radicado, variables: nuevas, usuario: usuarioId } } });
    }
    await auditar(req, 'rndc_corregir_remesa', { empresa: empresaId, usuario: usuarioId, entidad: 'Viaje', entidadId: v._id,
      detalle: { viaje: v.numero, remesa: v.remesa.numero, cambio, antes, despues, ok: res.ok, radicado: res.radicado } });
    return { ok: res.ok, radicado: res.radicado, mensaje: res.mensaje, cambio, antes, despues };
  } finally {
    await desbloquear(empresaId, viajeId);
    documentosAlaApp(empresaId, viajeId);
  }
}
