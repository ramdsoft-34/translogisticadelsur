// Operaciones de negocio con el RNDC: despachar (remesa + manifiesto),
// cumplir, anular, registrar maestros y consultar. Cada envío queda en
// TransaccionRndc. La clave del usuario web service se recibe en cada
// operación y nunca se guarda.
import { auditar } from '../auditoria.js';
import { elegirSedeMunicipio } from '../gestion/sedeMunicipio.js';
import { Empresa, Viaje, Vehiculo, Tercero, Municipio, Tarifa, TransaccionRndc, Contador, proximo, pob } from '../../models/index.js';
import { lineaLiquidacion, respaldosAuxiliar } from '../calculos.js';
import { buscadorMunicipios } from '../importacion/excel.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { enviar, registrarTransaccion } from './cliente.js';
import { xmlRegistro, xmlConsulta, bloqueRemesas, interpretarRegistro, interpretarConsulta, validarVariables, ocultarClave } from './xml.js';
import {
  contextoViaje, variablesRemesa, variablesManifiesto, variablesCumplidoRemesa, variablesCumplidoManifiesto,
  variablesAnulacion, variablesTercero, variablesVehiculo, huella, idCliente, destinoIgualOrigen, PROBLEMA_DESTINO, valoresManifiesto, textoAuxiliar, destinoDistintoTarifa,
} from './documentos.js';
import { TIPOS_ID_CONDUCTOR, MOTIVOS_REEMPLAZO } from './catalogos.js';
import { revisarRemesa, revisarManifiesto } from './validarCumplido.js';
import { propuestaViaje } from './tiemposCumplido.js';
import { txt, hoyColombia, normalizar, escaparRegex, soloDigitos } from '../../utils/texto.js';
import { nombreCompleto } from '../../utils/nombres.js';
import { alCambiarTercero } from '../sincronizarMaestros.js';
import { registrarUso } from '../usoMaestros.js';
import { mensajeClaro } from './conocimiento.js';
import { prevalidacion, validarAntesDeExpedir } from './rna.js';

const BLOQUEO_MS = 3 * 60 * 1000;
const PROBLEMA_CANTIDAD = 'Cantidad cargada: escriba el peso de la carga en kg (el RNDC no acepta cero ni vacío)';

export async function empresaConRndc(empresaId) {
  const empresa = await Empresa.findById(empresaId).lean();
  if (!empresa) throw new ErrorHttp(404, 'Empresa no encontrada');
  return empresa;
}

function credenciales(empresa, clave) {
  const usuario = txt(empresa.rndc?.usuario);
  if (empresa.rndc?.ambiente !== 'SIMULADO' && !usuario) {
    throw new ErrorHttp(400, 'Configure el usuario del web service del RNDC (Configuración > RNDC)');
  }
  if (!txt(clave)) throw new ErrorHttp(400, 'Escriba la contraseña del usuario RNDC');
  return { usuario: usuario || 'SIMULADO', clave };
}

// Variables (NOMBRE → valor) del último envío aceptado de un proceso del viaje
export async function variablesEnviadas(empresaId, viajeId, proceso) {
  const t = await TransaccionRndc.findOne({ empresa: empresaId, viaje: viajeId, tipo: 1, proceso, ok: true }).sort({ createdAt: -1 }).lean();
  return variablesDeSolicitud(t?.solicitud);
}
// Variables (NOMBRE → valor) del XML de una solicitud guardada
export function variablesDeSolicitud(xml) {
  const cuerpo = xml?.match(/<variables>([\s\S]*?)<\/variables>/i)?.[1];
  if (!cuerpo) return null;
  const des = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return Object.fromEntries([...cuerpo.matchAll(/<([A-Z0-9_]+)>([^<]*)<\/\1>/g)].map(m => [m[1], des(m[2])]));
}

export async function cargarViaje(empresaId, viajeId) {
  const v = await Viaje.findOne({ empresa: empresaId, _id: viajeId })
    .populate(['cliente', 'conductor', 'titular', 'tarifaRef'].map(x => pob(empresaId, x))).lean();
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  const vehiculo = await Vehiculo.findOne({ empresa: empresaId, placa: v.placa }).lean();
  // Auxiliares registrados en el viaje: el mismo valor pagado que muestra el reporte de viajes
  if (v.conAuxiliar) {
    const tarifas = await Tarifa.find({ empresa: empresaId, cliente: v.cliente?._id }).lean();
    const { totalAuxiliarPagado } = lineaLiquidacion(v, v.tarifaRef, { respaldo: respaldosAuxiliar(tarifas).get(String(v.cliente?._id)) });
    v.textoAuxiliar = textoAuxiliar(Number(v.diasAuxiliar) > 0 ? Number(v.diasAuxiliar) : (Number(v.cantidad) || 1), totalAuxiliarPagado);
  }
  // Remesa ya aceptada: mandan el remitente y el destinatario que se le enviaron al RNDC
  const R = v.remesa?.estado === 'aceptado' ? await variablesEnviadas(empresaId, v._id, 3) : null;
  // Remitente: la sede del cliente en el municipio de origen del viaje. Un viaje de Túquerres a Cujacal carga en la
  // sede de Túquerres aunque la sede remitente de la ficha sea la bodega de Cujacal; sin sede en ese municipio,
  // queda la de la ficha.
  // Remitente elegido en el viaje (otra sede del cliente u otra empresa): manda sobre el origen.
  if (v.cliente) {
    const tipoId = v.cliente.tipoId || 'N'; const numId = idCliente(v.cliente);
    const origen = txt(v.codOrigen);
    const elegido = R?.NUMIDREMITENTE ? { tipoId: R.CODTIPOIDREMITENTE || 'N', numId: R.NUMIDREMITENTE, sede: txt(R.CODSEDEREMITENTE) }
      : v.remitente?.numId ? { tipoId: v.remitente.tipoId || 'N', numId: soloDigitos(v.remitente.numId), sede: txt(v.remitente.sede) } : null;
    if (elegido) {
      // El mismo cliente en otra sede: también es la sede del propietario (como al elegirla por el origen)
      if (elegido.numId === numId) { if (elegido.sede) v.cliente.sedeRemitente = elegido.sede; }
      else v.remitenteRndc = elegido;
    } else if (/^\d{8}$/.test(origen)) {
      const fija = txt(v.cliente.sedeRemitente)
        ? await Tercero.findOne({ empresa: empresaId, tipoId, numId, 'sede.codigo': txt(v.cliente.sedeRemitente) }).select('codMunicipio').lean() : null;
      if (txt(fija?.codMunicipio).slice(0, 5) !== origen.slice(0, 5)) {
        const sedes = await Tercero.find({ empresa: empresaId, tipoId, numId, codMunicipio: new RegExp(`^${origen.slice(0, 5)}`) })
          .select('tipoId numId sede codMunicipio').lean();
        const s = elegirSedeMunicipio(sedes, origen);
        if (s) { v.sedeRemitenteFicha = txt(v.cliente.sedeRemitente); v.cliente.sedeRemitente = txt(s.sede.codigo); }
      }
    }
  }
  // Sin destinatario en el viaje ni en la tarifa: la sede del cliente en el municipio de destino
  if (!v.destinatario?.numId && !v.tarifaRef?.destinatario?.numId && v.cliente) {
    const codDestino = v.codDestino || v.tarifaRef?.codMunicipio;
    if (codDestino) {
      // La sede en ese municipio exacto; si no, en un centro poblado del mismo municipio (ej. El Plateado en Argelia)
      const sedes = await Tercero.find({ empresa: empresaId, tipoId: v.cliente.tipoId || 'N', numId: idCliente(v.cliente), codMunicipio: new RegExp(`^${codDestino.slice(0, 5)}`) })
        .select('tipoId numId sede codMunicipio').lean();
      const s = elegirSedeMunicipio(sedes, codDestino, v.remitenteRndc ? '' : v.cliente.sedeRemitente);
      if (s) v.destinatarioAuto = { tipoId: s.tipoId, numId: s.numId, sede: s.sede.codigo, nombreSede: s.sede.nombre || '' };
    }
  }
  // Municipio de la sede del remitente: será el origen del manifiesto
  if (v.remitenteRndc) {
    const sedeRem = txt(v.remitenteRndc.sede) ? await Tercero.findOne({ empresa: empresaId, tipoId: v.remitenteRndc.tipoId, numId: v.remitenteRndc.numId, 'sede.codigo': txt(v.remitenteRndc.sede) })
      .select('codMunicipio sede nombres apellido1 apellido2').lean() : null;
    if (sedeRem?.codMunicipio) v.codOrigenSede = sedeRem.codMunicipio;
    v.remitenteRndc.registrado = !!sedeRem;
  } else if (v.cliente && txt(v.cliente.sedeRemitente)) {
    const sedeRem = await Tercero.findOne({ empresa: empresaId, tipoId: v.cliente.tipoId || 'N', numId: idCliente(v.cliente), 'sede.codigo': txt(v.cliente.sedeRemitente) })
      .select('codMunicipio').lean();
    if (sedeRem?.codMunicipio) v.codOrigenSede = sedeRem.codMunicipio;
  }
  // Municipio de la sede del destinatario: será el destino del manifiesto
  let dest = v.destinatario?.numId ? v.destinatario : v.tarifaRef?.destinatario?.numId ? v.tarifaRef.destinatario : v.destinatarioAuto;
  // Con la remesa aceptada manda el destinatario que se le envió al RNDC (el manifiesto debe ir a ese municipio)
  if (R?.NUMIDDESTINATARIO) {
    dest = { tipoId: R.CODTIPOIDDESTINATARIO, numId: R.NUMIDDESTINATARIO, sede: R.CODSEDEDESTINATARIO };
    v.destinatarioRemesa = dest;
  }
  if (dest?.numId && txt(dest.sede)) {
    const sede = await Tercero.findOne({ empresa: empresaId, tipoId: dest.tipoId || 'N', numId: dest.numId, 'sede.codigo': txt(dest.sede) })
      .select('codMunicipio sede').lean();
    if (sede?.codMunicipio) { v.codDestinoSede = sede.codMunicipio; v.nombreSedeDestino = sede.sede?.nombre || ''; }
    // Sede guardada con el municipio pero con nombre de un centro poblado de ese municipio
    // (ej. sede «EL PLATEADO» en Argelia → 19050006): se sugiere ese centro poblado
    if (sede?.codMunicipio?.endsWith('000') && txt(sede.sede?.nombre)) {
      const cp = await Municipio.findOne({ codigo: new RegExp(`^${sede.codMunicipio.slice(0, 5)}`), nombre: new RegExp(`^${escaparRegex(normalizar(sede.sede.nombre))} \\(`) })
        .select('codigo nombre departamento').lean();
      if (cp) v.destinoSugerido = { codigo: cp.codigo, nombre: `${cp.nombre} (${cp.departamento})` };
    }
  }
  return { v, vehiculo };
}

// Bloqueo optimista: evita que dos personas envíen el mismo viaje a la vez.
// Manifiesto y remesa en la app del conductor: se actualizan después de despachar, cumplir o anular.
// Import dinámico: los reportes PDF importan este archivo.
export function documentosAlaApp(empresaId, viajeId) {
  import('../rastreo/documentosApp.js').then((m) => m.avisarDocumentosApp(empresaId, viajeId)).catch(() => {});
}

// Filtro: el viaje no se está enviando al RNDC en este momento
export const sinEnvioEnCurso = () => ({ $or: [{ enviandoRndc: null }, { enviandoRndc: { $lt: new Date(Date.now() - BLOQUEO_MS) } }] });
async function bloquear(empresaId, viajeId) {
  const ahora = new Date();
  const ok = await Viaje.findOneAndUpdate(
    { empresa: empresaId, _id: viajeId, $or: [{ enviandoRndc: null }, { enviandoRndc: { $lt: new Date(ahora - BLOQUEO_MS) } }] },
    { $set: { enviandoRndc: ahora } });
  if (!ok) throw new ErrorHttp(409, 'Este viaje se está enviando al RNDC en este momento');
}
const desbloquear = (empresaId, viajeId) => Viaje.updateOne({ empresa: empresaId, _id: viajeId }, { $set: { enviandoRndc: null } });

// Envía un registro (tipo 1) y lo deja en el log.
async function registrar(empresa, cred, proceso, variables, meta, anexos = '') {
  const xml = xmlRegistro({ usuario: cred.usuario, clave: cred.clave, proceso, variables, anexos });
  const m = { ...meta, empresa: empresa._id, ambiente: empresa.rndc?.ambiente || 'SIMULADO', tipo: 1, proceso };
  const resp = await enviar(xml, m);
  const resultado = resp.conectado ? interpretarRegistro(resp.texto)
    : { ok: false, radicado: '', qr: '', mensaje: `No hubo conexión con el RNDC: ${resp.texto}` };
  await registrarTransaccion(m, xml, resp, resultado);
  return resultado;
}

// Revisiones de la plataforma antes de enviar (además del diccionario oficial).
// Destino del manifiesto frente al destino del viaje (su tarifa). Otro departamento no se deja expedir (el manifiesto
// saldría a un lugar que no es el del viaje); otro municipio del mismo departamento solo se avisa (zonas como «Alto Putumayo»).
async function revisarDestino(v, ctx) {
  const x = destinoDistintoTarifa(v, ctx);
  if (!x) return { problema: '', aviso: '' };
  const nombres = new Map((await Municipio.find({ codigo: { $in: [x.tarifa, x.destino] } }).select('codigo nombre departamento').lean())
    .map(m => [m.codigo, `${m.nombre} (${m.departamento || ''})`]));
  const dest = nombres.get(x.destino) || x.destino; const tar = nombres.get(x.tarifa) || x.tarifa;
  const texto = `Destino: el manifiesto iría a ${dest}, pero el viaje es a «${txt(v.destino)}» (${tar}). El destino del manifiesto es el municipio de la sede del destinatario: elija la sede de ${tar} o corrija el municipio de la tarifa`;
  return x.otroDepartamento ? { problema: texto, aviso: '' } : { problema: '', aviso: texto };
}

function avisosViaje(v, vehiculo) {
  const avisos = [];
  const hoy = hoyColombia();
  if (!vehiculo) avisos.push(`La placa ${v.placa} no está en el maestro de vehículos`);
  if (vehiculo?.soat?.vence && new Date(vehiculo.soat.vence) < hoy) avisos.push('El SOAT del vehículo está vencido');
  const lic = v.conductor?.licencia;
  if (!lic?.numero) avisos.push('El conductor no tiene licencia registrada');
  else if (lic.vence && new Date(lic.vence) < hoy) avisos.push('La licencia del conductor está vencida');
  if (v.conductor && !TIPOS_ID_CONDUCTOR.includes(v.conductor.tipoId)) avisos.push('El conductor debe tener C, E o U como tipo de identificación');
  if (!(Number(v.flete) > 0)) avisos.push('El flete está en cero');
  return avisos;
}

// ── Datos de maestros que exige el RNDC ─────────────────────────────────────
// Variable del RNDC → [campo del formulario, etiqueta para el usuario].
const CAMPOS_TERCERO = {
  NOMIDTERCERO: ['nombres', 'Nombres o razón social'], PRIMERAPELLIDOIDTERCERO: ['apellido1', 'Primer apellido'],
  CODSEDETERCERO: ['sede.codigo', 'Código de sede'], NOMSEDETERCERO: ['sede.nombre', 'Nombre de sede'],
  NUMTELEFONOCONTACTO: ['telefono', 'Teléfono fijo'], NUMCELULARPERSONA: ['celular', 'Celular'],
  NOMENCLATURADIRECCION: ['direccion', 'Dirección'], CODMUNICIPIORNDC: ['codMunicipio', 'Municipio'],
  CODCATEGORIALICENCIACONDUCCION: ['licencia.categoria', 'Categoría de la licencia'], NUMLICENCIACONDUCCION: ['licencia.numero', 'Número de licencia'],
  FECHAVENCIMIENTOLICENCIA: ['licencia.vence', 'Vencimiento de la licencia'],
};
const CAMPOS_VEHICULO = {
  CODCONFIGURACIONUNIDADCARGA: ['configuracion', 'Código de configuración'], CODMARCAVEHICULOCARGA: ['marca', 'Código de marca'],
  CODLINEAVEHICULOCARGA: ['linea', 'Código de línea'], NUMEJES: ['ejes', 'Ejes'], ANOFABRICACIONVEHICULOCARGA: ['modelo', 'Modelo (año)'],
  CODCOLORVEHICULOCARGA: ['color', 'Código de color'], PESOVEHICULOVACIO: ['pesoVacio', 'Peso vacío'], CAPACIDADUNIDADCARGA: ['capacidad', 'Capacidad'],
  CODTIPOCARROCERIA: ['carroceria', 'Código de carrocería'], CODTIPOCOMBUSTIBLE: ['combustible', 'Código de combustible'],
  NUMSEGUROSOAT: ['soat.numero', 'N° póliza SOAT'], FECHAVENCIMIENTOSOAT: ['soat.vence', 'Vencimiento del SOAT'],
  NUMNITASEGURADORASOAT: ['soat.aseguradoraNit', 'NIT aseguradora SOAT'],
  CODTIPOIDPROPIETARIO: ['propietario.tipoId', 'Tipo de documento del propietario'], NUMIDPROPIETARIO: ['propietario.numId', 'Documento del propietario'],
  CODTIPOIDTENEDOR: ['tenedor.tipoId', 'Tipo de documento del tenedor'], NUMIDTENEDOR: ['tenedor.numId', 'Documento del tenedor'],
};

// Datos que la empresa debe escribir: del tercero solo dirección y municipio; del vehículo, solo el peso vacío.
// Lo demás lo trae el RNDC (consulta oficial) y, si no lo tiene, es opcional: lo vacío no se envía en el XML.
export const OBLIGATORIOS_MAESTRO = {
  11: ['NUMNITEMPRESATRANSPORTE', 'CODTIPOIDTERCERO', 'NUMIDTERCERO', 'NOMENCLATURADIRECCION', 'CODMUNICIPIORNDC'],
  12: ['NUMNITEMPRESATRANSPORTE', 'NUMPLACA', 'PESOVEHICULOVACIO'],
};

// Problemas según el diccionario oficial (tamaño y formato de lo que se envía), exigiendo solo los obligatorios de arriba.
export function problemasMaestro(proceso, variables, doc) {
  const obligatorios = OBLIGATORIOS_MAESTRO[proceso];
  let problemas = validarVariables(proceso, variables);
  if (obligatorios) problemas = problemas.filter(p => !/: es obligatorio$/.test(p) || obligatorios.includes(p.split(':')[0]));
  return [...new Set(problemas)];
}

// Campos que faltan para registrar el tercero/vehículo en el RNDC, con su etiqueta.
export function faltantesMaestro(empresa, tipo, doc) {
  const esTercero = tipo === 'tercero';
  const vars = esTercero ? variablesTercero(empresa, doc) : variablesVehiculo(empresa, doc);
  const mapa = esTercero ? CAMPOS_TERCERO : CAMPOS_VEHICULO;
  const valores = new Map(vars.map(([n, v]) => [n, txt(v)]));
  return problemasMaestro(esTercero ? 11 : 12, vars, doc).map(p => {
    const variable = p.split(':')[0];
    const [campo, nombre] = mapa[variable] || ['', variable];
    const problema = p.slice(variable.length + 1).trim();
    // Si el dato está pero mal escrito, se dice qué tiene de malo (no «falta»)
    const largo = /^máximo (\d+) caracteres$/.exec(problema);
    const detalle = problema === 'es obligatorio' ? ''
      : largo ? `tiene ${valores.get(variable)?.length} caracteres y el RNDC admite máximo ${largo[1]}`
      : problema === 'debe ser numérico' ? 'debe llevar solo números' : problema;
    return { variable, campo, etiqueta: detalle ? `${nombre} (${detalle})` : nombre, problema, mal: !!detalle };
  });
}

// Como titular (sin conducir este viaje) no se exige licencia: si está incompleta no se envía.
export function comoTitular(doc) {
  if (!doc || (txt(doc.licencia?.numero) && txt(doc.licencia?.categoria) && doc.licencia?.vence)) return doc;
  return { ...doc, licencia: {}, roles: (doc.roles || []).filter(r => r !== 'conductor') };
}

export const nombreDe = (t) => nombreCompleto(t);
function estadoMaestro(empresa, tipo, rol, doc) {
  if (!doc) return null;
  const importado = doc.rndc?.estado === 'enviado' && /^Importado/i.test(doc.rndc?.mensaje || '');
  return { tipo, rol, id: doc._id, referencia: tipo === 'vehiculo' ? doc.placa : `${nombreDe(doc)} (${doc.tipoId} ${doc.numId})`,
    estado: importado ? 'importado' : (doc.rndc?.estado || 'sin_enviar'), mensaje: doc.rndc?.mensaje || '', faltantes: faltantesMaestro(empresa, tipo, doc) };
}

// Vista previa de lo que se enviaría (sin clave y sin consumir consecutivos), con el
// estado de los documentos, la última respuesta real del RNDC y los maestros del viaje.
// Variables que no se corrigen a mano: empresa, numeración y enlace remesa-manifiesto
export const NO_AJUSTABLES = ['NUMNITEMPRESATRANSPORTE', 'CONSECUTIVOREMESA', 'NUMMANIFIESTOCARGA', 'REMESA', 'REMESASMAN'];
export function conAjustes(variables, ajustes) {
  if (!ajustes || typeof ajustes !== 'object') return variables;
  return variables.map(([k, val]) => [k, !NO_AJUSTABLES.includes(k) && typeof ajustes[k] === 'string' ? ajustes[k] : val]);
}
const varsRemesa = (empresa, v, ctx, num) => conAjustes(variablesRemesa(empresa, v, ctx, num), v.ajustesRndc?.remesa);
const varsManifiesto = (empresa, v, ctx, num) => conAjustes(variablesManifiesto(empresa, v, ctx, num), v.ajustesRndc?.manifiesto);

// Nombre legible de los códigos de sede y municipio que van en la remesa y el manifiesto
async function descripciones(empresaId, vars) {
  const m = new Map(vars);
  const out = {};
  for (const [sede, id] of [['CODSEDEREMITENTE', 'NUMIDREMITENTE'], ['CODSEDEDESTINATARIO', 'NUMIDDESTINATARIO'], ['CODSEDEPROPIETARIO', 'NUMIDPROPIETARIO']]) {
    if (!m.get(sede) || !m.get(id)) continue;
    const t = await Tercero.findOne({ empresa: empresaId, numId: m.get(id), 'sede.codigo': m.get(sede) }).select('sede codMunicipio nombres apellido1 razonSocial').lean();
    if (t) out[sede] = [t.sede?.nombre, t.codMunicipio].filter(Boolean).join(' · ');
  }
  for (const [k, val] of vars) {
    if (/^CODMUNICIPIO/.test(k) && val) { const mu = await Municipio.findOne({ codigo: val }).select('nombre departamento').lean(); if (mu) out[k] = `${mu.nombre} (${mu.departamento || ''})`; }
    if (/^NUMID(REMITENTE|DESTINATARIO|PROPIETARIO|TITULARMANIFIESTO|CONDUCTOR)$/.test(k) && val) {
      const t = await Tercero.findOne({ empresa: empresaId, numId: val }).select('nombres apellido1 apellido2 razonSocial').lean();
      if (t) out[k] = t.razonSocial || nombreCompleto(t);
    }
  }
  return out;
}

export async function vistaPrevia(empresaId, viajeId) {
  const empresa = await empresaConRndc(empresaId);
  const { v, vehiculo } = await cargarViaje(empresaId, viajeId);
  const ctx = contextoViaje(empresa, v, vehiculo);
  const revDestino = await revisarDestino(v, ctx);
  const baseR = baseReemplazo(v, 'remesa'); const baseM = baseReemplazo(v, 'manifiesto');
  const manual = { remesa: baseR ? manualDeReemplazo(baseR, v.numerosManuales?.remesa) : txt(v.numerosManuales?.remesa),
    manifiesto: baseM ? manualDeReemplazo(baseM, v.numerosManuales?.manifiesto) : txt(v.numerosManuales?.manifiesto) };
  const numR = manual.remesa || (baseR ? await numeroDeReemplazo(empresa, 'remesa', baseR, v._id) : v.remesa?.numero || 'el siguiente disponible en el RNDC');
  const parM = v.manifiesto?.estado === 'aceptado' ? '' : numeroParejo(empresa, v.remesa?.estado === 'aceptado' ? v.remesa.numero : '');
  const numM = manual.manifiesto || (baseM ? await numeroDeReemplazo(empresa, 'manifiesto', baseM, v._id)
    : parM || v.manifiesto?.numero || (v.remesa?.estado === 'aceptado' ? 'el siguiente disponible en el RNDC' : 'el mismo número de la remesa'));
  const baseRemesa = variablesRemesa(empresa, v, ctx, numR);
  const baseManifiesto = variablesManifiesto(empresa, v, ctx, numM);
  const remesa = conAjustes(baseRemesa, v.ajustesRndc?.remesa);
  const manifiesto = conAjustes(baseManifiesto, v.ajustesRndc?.manifiesto);
  const remolque = v.remolque ? await Vehiculo.findOne({ empresa: empresaId, placa: v.remolque }).lean() : null;
  // Solo expedición (3 remesa, 4 manifiesto): un rechazo de una anulación no explica por qué no salió el documento
  const ultimo = await TransaccionRndc.findOne({ empresa: empresaId, viaje: v._id, tipo: 1, ok: false, proceso: { $in: [3, 4] } }).sort({ createdAt: -1 }).lean();
  const remesaAceptada = v.remesa?.estado === 'aceptado';
  return {
    ambiente: empresa.rndc?.ambiente,
    estado: v.estado, requiereManifiesto: v.requiereManifiesto !== false,
    documentos: { remesa: v.remesa || {}, manifiesto: v.manifiesto || {} },
    // Números con los que saldrá el reemplazo de lo anulado
    reemplazo: { remesa: baseR && !manual.remesa ? numR : '', manifiesto: baseM && !manual.manifiesto ? numM : '' },
    // Números con los que se enviará (escritos a mano o automáticos)
    numeros: { remesa: numR, manifiesto: numM, manualRemesa: manual.remesa, manualManifiesto: manual.manifiesto },
    remesaAceptada,
    // Respuesta textual del RNDC en el último rechazo (para corregir y reenviar)
    ultimoError: ultimo && !(v.manifiesto?.estado === 'aceptado')
      ? { proceso: ultimo.proceso, mensaje: mensajeClaro(ultimo.mensaje), fecha: ultimo.createdAt, referencia: ultimo.referencia } : null,
    avisos: [...avisosViaje(v, vehiculo), ...(revDestino.aviso ? [revDestino.aviso] : []),
      ...(v.remitenteRndc && !v.remitenteRndc.registrado && v.remesa?.estado !== 'aceptado' ? [`El remitente ${v.remitenteRndc.numId} sede ${v.remitenteRndc.sede || '(sin sede)'} no está en la plataforma: verifíquelo o traiga sus sedes del RNDC antes de enviar`] : [])],
    // Quién carga (remitente) y en qué municipio: el origen del manifiesto
    remitente: { tipoId: ctx.REM_TIPO, numId: ctx.REM_ID, sede: ctx.REM_SEDE, origen: v.remitenteRndc ? 'otro' : 'cliente', municipio: v.codOrigenSede || '' },
    maestros: [
      vehiculo ? estadoMaestro(empresa, 'vehiculo', 'Vehículo', vehiculo) : { tipo: 'vehiculo', rol: 'Vehículo', referencia: v.placa, estado: 'no_existe', faltantes: [] },
      v.remolque ? (remolque ? estadoMaestro(empresa, 'vehiculo', 'Remolque', remolque) : { tipo: 'vehiculo', rol: 'Remolque', referencia: v.remolque, estado: 'no_existe', faltantes: [] }) : null,
      estadoMaestro(empresa, 'tercero', 'Conductor', v.conductor),
      v.titular && String(v.titular._id) !== String(v.conductor?._id) ? { ...estadoMaestro(empresa, 'tercero', 'Titular', comoTitular(v.titular)), comoTitular: true } : null,
    ].filter(Boolean),
    destinatario: {
      tipoId: v.destinatarioRemesa?.tipoId || ctx.DEST_TIPO, numId: v.destinatarioRemesa?.numId || ctx.DEST_ID, sede: v.destinatarioRemesa ? v.destinatarioRemesa.sede : ctx.DEST_SEDE,
      origen: v.destinatarioRemesa ? 'remesa' : v.destinatario?.numId ? 'viaje' : v.tarifaRef?.destinatario?.numId ? 'tarifa' : v.destinatarioAuto ? 'municipio' : 'cliente',
      nombreSede: v.nombreSedeDestino || v.destinatarioAuto?.nombreSede || '',
      municipio: v.codDestinoSede || '',
    },
    // Destino del viaje y su municipio, para resolver el destinatario (REM019) en la misma ventana
    destinoViaje: await (async () => {
      const codigo = v.codDestino || v.tarifaRef?.codMunicipio || '';
      const m = codigo ? await Municipio.findOne({ codigo }).select('nombre departamento').lean() : null;
      return { codigo, nombre: m ? `${m.nombre} (${m.departamento || ''})` : '' };
    })(),
    cliente: v.cliente ? { tipoId: v.cliente.tipoId || 'N', numId: idCliente(v.cliente), nombre: v.cliente.nombre, sedeRemitente: txt(v.cliente.sedeRemitente) } : null,
    // Verificación de vehículo y personas contra el RNDC (vigente unos días)
    verificadoRndc: v.verificadoRndc || null,
    verificacionVigente: !!v.verificadoRndc && Date.now() - new Date(v.verificadoRndc).getTime() < 7 * 86400000,
    destinoSugerido: v.destinoSugerido && v.destinoSugerido.codigo !== ctx.COD_DESTINO ? v.destinoSugerido : null,
    destinoManifiestoFijo: v.codDestinoManifiesto || '',
    destinoManifiesto: await (async () => {
      const m = ctx.COD_DESTINO ? await Municipio.findOne({ codigo: ctx.COD_DESTINO }).select('nombre departamento').lean() : null;
      return m ? `${ctx.COD_DESTINO} · ${m.nombre} (${m.departamento})` : ctx.COD_DESTINO;
    })(),
    origenManifiesto: ctx.COD_ORIGEN,
    valores: valoresManifiesto(empresa, v, vehiculo),
    // Sedes registradas del cliente, para elegir quién recibe si no hay sede en el municipio de destino
    sedesCliente: v.cliente ? (await Tercero.find({ empresa: empresaId, tipoId: v.cliente.tipoId || 'N', numId: idCliente(v.cliente) })
      .select('tipoId numId sede codMunicipio').limit(400).lean())
      .map(x => ({ tipoId: x.tipoId, numId: x.numId, sede: x.sede?.codigo || '', nombre: x.sede?.nombre || '', codMunicipio: x.codMunicipio || '' }))
      // Un registro sin código de sede no sirve como remitente ni destinatario en el RNDC: no se ofrece
      .filter(x => x.sede)
      .sort((a, b2) => (Number(a.sede) || 0) - (Number(b2.sede) || 0)) : [],
    // Placa en el RNA, propietario y tenedor, con lo ya guardado (la consulta va aparte: POST /viajes/:id/rna)
    prevalidacion: v.manifiesto?.estado === 'aceptado' ? null : await prevalidacion(empresa, v, vehiculo),
    noAjustables: NO_AJUSTABLES,
    descripciones: await descripciones(empresaId, [...remesa, ...manifiesto]),
    remesa: { variables: remesa, base: baseRemesa, ajustes: v.ajustesRndc?.remesa || {}, problemas: remesaAceptada ? [] : [
      ...validarVariables(3, remesa.map(([n, x]) => [n, n === 'CONSECUTIVOREMESA' ? 'X' : x])),
      ...(destinoIgualOrigen(ctx) ? [PROBLEMA_DESTINO] : []),
      ...(!(Number(v.pesoKg) > 0) ? [PROBLEMA_CANTIDAD] : []),
      ...(revDestino.problema ? [revDestino.problema] : []),
    ] },
    manifiesto: { variables: manifiesto, base: baseManifiesto, ajustes: v.ajustesRndc?.manifiesto || {}, problemas: [
      ...validarVariables(4, manifiesto.map(([n, x]) => [n, n === 'NUMMANIFIESTOCARGA' ? 'X' : x])),
      ...(v.manifiesto?.estado !== 'aceptado' && revDestino.problema ? [revDestino.problema] : []),
    ] },
  };
}

// Número que ya tiene algún viaje (aceptado, anulado o rechazado, o escrito a mano para el
// próximo envío): el RNDC no admite repetirlo. `excepto` deja fuera al viaje que se edita.
// También cuenta como usado si un viaje lleva su reemplazo (M10063716. o R10063715A): el original se anuló y el RNDC
// no deja volver a radicar ese número, aunque al consultarlo ya no aparece (los anulados no salen en la consulta).
export async function numeroUsado(empresaId, clave, numero, excepto = null) {
  const campo = clave === 'remesa' ? 'remesa.numero' : 'manifiesto.numero';
  const reemplazo = { $regex: `^${escaparRegex(String(numero))}\\D+$` };
  const f = { empresa: empresaId, ...(excepto ? { _id: { $ne: excepto } } : {}),
    $or: [{ [campo]: numero }, { [`numerosManuales.${clave}`]: numero }, { [`anuladoBase.${clave}`]: numero }, ...(clave === 'manifiesto' ? [{ manifiestoReemplazado: numero }] : []),
      ...(/\d$/.test(String(numero)) ? [{ [campo]: reemplazo }] : [])] };
  return Viaje.findOne(f).select('numero').lean();
}

// Reemplazo de un documento anulado: conserva el número original con una marca que pone el sistema (no se configura):
// - manifiesto: un punto más por cada anulación (M100 → M100. → M100.. → M100...);
// - remesa: R100 → R100A → R100a → R100Aa → R100Aaa… El RNDC distingue mayúscula de minúscula (R10062885A anulada, R10062885a aceptada).
export function numeroReemplazo(clave, anulado) {
  const n = txt(anulado);
  if (clave === 'manifiesto') return `${n}.`;
  if (/\dA$/.test(n)) return `${n.slice(0, -1)}a`;
  if (/\da$/.test(n)) return `${n.slice(0, -1)}Aa`;
  return `${n}${/[A-Za-z]$/.test(n) ? 'a' : 'A'}`;
}
// Las letras de la serie van en mayúscula; la marca del final se respeta como se escribió (R100a no es R100A)
export const normalizarNumero = (n) => txt(n).replace(/^\D*\d+/, x => x.toUpperCase());
// Número escrito a mano para un reemplazo: sirve si es el anulado con otra marca (R100A → R100a). Cualquier otro (p. ej. uno
// que quedó escrito antes de anular) no cuenta y sigue la marca automática.
export const manualDeReemplazo = (base, numero) => {
  const raiz = /^\D*\d+/.exec(base)?.[0]; const n = txt(numero);
  return raiz && n !== base && n.startsWith(raiz) && /^\D+$/.test(n.slice(raiz.length)) ? n : '';
};
// Número anulado del que sale el reemplazo: el documento anulado o, si ya se intentó el reemplazo y no fue aceptado, el guardado
export const baseReemplazo = (v, clave) => {
  const doc = v[clave] || {};
  if (doc.estado === 'anulado') return txt(doc.numero);
  return doc.estado === 'aceptado' ? '' : txt(v.anuladoBase?.[clave]);
};
async function numeroDeReemplazo(empresa, clave, anulado, viajeId = null) {
  let numero = numeroReemplazo(clave, anulado);
  for (let i = 0; i < 20 && (await numeroUsado(empresa._id, clave, numero, viajeId)); i += 1) numero = numeroReemplazo(clave, numero);
  return numero;
}
// ¿Ese número ya se anuló en el RNDC (p. ej. en el portal)? No se puede volver a radicar, y la consulta normal no lo muestra
async function anuladoEnRndc(empresa, claveRndc, usuarioId, clave, numero) {
  const [que, filtro, campo] = clave === 'remesa' ? ['anulacionRemesa', 'CONSECUTIVOREMESA', 'consecutivoremesa'] : ['anulacionManifiesto', 'NUMMANIFIESTOCARGA', 'nummanifiestocarga'];
  const q = await consultar(empresa._id, claveRndc, usuarioId, { que, filtros: { [filtro]: numero }, confirmar: true });
  return (q.documentos || []).some(d => txt(d[campo]) === numero);   // sin respuesta se sigue: el RNDC valida al radicar
}

// Número del manifiesto parejo con su remesa: mismos dígitos, prefijo del manifiesto (R10063118 → M10063118).
// Vacío si la remesa no sigue la numeración de la empresa (p. ej. un reemplazo R10063110A).
export function numeroParejo(empresa, numRemesa) {
  const m = txt(numRemesa).match(/^(.*?)(\d+)$/);
  if (!m || m[1] !== prefijoDe(empresa, 'remesa')) return '';
  return `${prefijoDe(empresa, 'manifiesto')}${m[2]}`;
}

// Número escrito a mano: el consecutivo solo avanza si es justo el siguiente. Más adelante no se acepta (ver numeroParaEnviar)
// y uno anterior llena un hueco sin mover la numeración.
async function avanzarConsecutivo(empresa, clave, numero) {
  const m = String(numero).match(patronSerie(prefijoDe(empresa, clave)));
  if (m) await Contador.updateOne({ empresa: empresa._id, clave, valor: Number(m[1]) - 1 }, { $set: { valor: Number(m[1]) } });
}

// ── Numeración ──────────────────────────────────────────────────────────────
// Las asignaciones de una misma empresa se hacen en fila (sin choques).
const NUMERACION = { remesa: { que: 'remesa', campo: 'consecutivoremesa', filtro: 'CONSECUTIVOREMESA' },
  manifiesto: { que: 'manifiesto', campo: 'nummanifiestocarga', filtro: 'NUMMANIFIESTOCARGA' } };
const filas = new Map();
export const sinDatosRndc = (m) => /no (se )?encontr|no exist|no hay|sin registros|no tiene|no se hallaron|0 registros/i.test(m || '');
// «Usuario: 7112» viene en todas las respuestas del RNDC: no indica por sí solo un error de clave
export const errorDeClave = (m) => /contrase|clave|password|autentic|usuario (no |inv|o |y )/i.test(m || '');
const prefijoDe = (empresa, clave) => (clave === 'remesa' ? empresa.rndc?.prefijoRemesa : empresa.rndc?.prefijoManifiesto) || '';

function enFila(k, fn) {
  const previo = filas.get(k) || Promise.resolve();
  const p = previo.then(fn, fn);
  filas.set(k, p.catch(() => {}));
  return p;
}

// ¿Ya existe ese número en el RNDC para la empresa?
// El RNDC a veces responde con un error interno («Paso3 Expidiendo…») o se corta la conexión, pero el
// documento sí queda radicado. En esos casos se consulta y, si existe, se toma como aceptado con su radicado.
// Respuestas con las que el documento pudo quedar radicado igual: se confirma con una consulta. Incluye los errores
// internos del servidor del RNDC (SOAP Fault, p. ej. «No active document»), que a veces llegan después de radicar.
export const RESPUESTA_DUDOSA = /Paso\d+ Expidiendo|No hubo conexión|No active document|faultstring|SOAP-ENV:Fault/i;
async function confirmarSiQuedo(empresa, claveRndc, usuarioId, clave, numero, res) {
  if (res.ok || !RESPUESTA_DUDOSA.test(res.mensaje || '')) return res;
  try {
    const n = NUMERACION[clave];
    const q = await consultar(empresa._id, claveRndc, usuarioId, { que: n.que, filtros: { [n.filtro]: numero }, confirmar: true });
    const d = (q.documentos || [])[0];
    if (q.ok && d) return { ok: true, radicado: txt(d.ingresoid), qr: '', qrObs: '',
      mensaje: `El RNDC respondió «${txt(res.mensaje)}», pero el documento sí quedó radicado (confirmado por consulta)` };
  } catch { /* si no se puede confirmar queda como rechazado */ }
  return res;
}

// Manifiesto que el RNDC ya tiene para este viaje: el parejo de la remesa (R10063689 → M10063689) o el del último
// intento, con la misma placa. Si no se puede consultar, se sigue como antes (se envía).
async function manifiestoYaRadicado(empresa, claveRndc, usuarioId, v, numR) {
  const candidatos = [...new Set([numeroParejo(empresa, numR), txt(v.manifiesto?.numero)].filter(Boolean))];
  for (const numero of candidatos) {
    try {
      const q = await consultar(empresa._id, claveRndc, usuarioId, { que: 'manifiesto', filtros: { NUMMANIFIESTOCARGA: numero }, confirmar: true });
      const d = (q.documentos || [])[0];
      if (q.ok && d && txt(d.numplaca).toUpperCase() === txt(v.placa).toUpperCase()) {
        const otro = await Viaje.findOne({ empresa: empresa._id, _id: { $ne: v._id }, 'manifiesto.numero': numero, 'manifiesto.estado': 'aceptado' }).select('_id').lean();
        if (otro) continue;
        return { numero, radicado: txt(d.ingresoid), qr: '', qrObs: '', fecha: new Date(), estado: 'aceptado',
          mensaje: `El RNDC ya tenía radicado el manifiesto ${numero} de este viaje (respondió con error en un envío anterior): se tomó ese, sin enviar otro` };
      }
    } catch { /* sin consulta se sigue con el envío normal */ }
  }
  return null;
}

export async function existeEnRndc(empresa, claveRndc, usuarioId, clave, numero) {
  const n = NUMERACION[clave];
  const q = await consultar(empresa._id, claveRndc, usuarioId, { que: n.que, filtros: { [n.filtro]: numero }, confirmar: true });
  if (!q.ok && errorDeClave(q.mensaje)) throw new ErrorHttp(400, `El RNDC no aceptó el usuario o la contraseña: ${q.mensaje}`);
  if (!q.ok && !sinDatosRndc(q.mensaje)) throw new ErrorHttp(502, `No se pudo verificar en el RNDC si el número ${numero} está libre: ${q.mensaje}`);
  return (q.documentos || []).length > 0;
}

// Serie de la empresa: prefijo + la cantidad de dígitos habitual. Un número escrito con un dígito de más o de menos
// (p. ej. R100632601 en la serie R10063260) no es de la serie: no cuenta como «el último» ni mueve la numeración.
export function digitosSerie(numeros) {
  const cuenta = new Map();
  for (const n of numeros) { const l = String(n).length; cuenta.set(l, (cuenta.get(l) || 0) + 1); }
  let mejor = null;
  for (const [l, c] of cuenta) if (!mejor || c > mejor[1] || (c === mejor[1] && l < mejor[0])) mejor = [l, c];
  return mejor ? mejor[0] : null;
}
export function ultimoDeLaSerie(numeros) {
  const d = digitosSerie(numeros);
  const l = numeros.filter(n => String(n).length === d);
  return l.length ? Math.max(...l) : null;
}
const patronSerie = (prefijo) => new RegExp(`^${prefijo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`);
// Números de la serie que la plataforma radicó en el RNDC (aceptados o anulados después): el RNDC no devuelve los anulados en
// su listado, pero cuentan como radicados (no se pueden repetir)
async function radicadosEnPlataforma(empresa, clave) {
  const patron = patronSerie(prefijoDe(empresa, clave));
  const l = await Viaje.find({ empresa: empresa._id, [`${clave}.radicado`]: { $gt: '' } }).select(`${clave}.numero`).sort({ _id: -1 }).limit(500).lean();
  return l.map(v => txt(v[clave]?.numero).match(patron)?.[1]).filter(Boolean).map(Number);
}

// Último número de la serie de la empresa radicado en el RNDC: el mayor del listado del RNDC (últimos 30 días) y de los
// radicados por la plataforma (incluidos los anulados). Si el RNDC no responde el listado, no se adivina: se avisa.
async function ultimoEnRndc(empresa, claveRndc, usuarioId, clave) {
  const n = NUMERACION[clave];
  const hoy = hoyColombia();
  const iso = (d) => d.toISOString().slice(0, 10);
  const r = await consultar(empresa._id, claveRndc, usuarioId, { que: n.que, desde: iso(new Date(hoy.getTime() - 30 * 86400000)), hasta: iso(new Date(hoy.getTime() + 86400000)) });
  if (!r.ok && errorDeClave(r.mensaje)) throw new ErrorHttp(400, `El RNDC no aceptó el usuario o la contraseña: ${r.mensaje}`);
  if (!r.ok && !sinDatosRndc(r.mensaje)) throw new ErrorHttp(502, `No se pudo consultar en el RNDC el último número de ${clave} radicado: ${r.mensaje}. Intente de nuevo.`);
  const patron = patronSerie(prefijoDe(empresa, clave));
  const numeros = (r.documentos || []).map(d => txt(d[n.campo]).match(patron)?.[1]).filter(Boolean).map(Number);
  return ultimoDeLaSerie([...numeros, ...(await radicadosEnPlataforma(empresa, clave))]);
}

// Siguiente número de la empresa. La numeración oficial es el consecutivo guardado: cada documento nuevo toma el siguiente
// y el RNDC solo confirma que esté libre. Un número mayor en el RNDC o en la plataforma (anulado, importado o de otro origen)
// nunca adelanta la numeración. Si el siguiente ya está usado no se salta solo: se detiene, queda en la auditoría y el
// administrador autoriza con un motivo el número desde el que se sigue. Solo la primera vez, sin consecutivo guardado,
// se parte del último radicado.
export function numeroDesdeRndc(empresa, claveRndc, usuarioId, clave) {
  const k = `${empresa._id}|${clave}`;
  return enFila(k, async () => {
    const prefijo = prefijoDe(empresa, clave);
    const guardado = (await Contador.findOne({ empresa: empresa._id, clave }).lean())?.valor;
    const primero = (guardado || (await ultimoEnRndc(empresa, claveRndc, usuarioId, clave)) || 0) + 1;
    const dondeEsta = async (numero) => {
      const v = await numeroUsado(empresa._id, clave, numero);
      if (v) return `en el viaje N° ${v.numero}`;
      return (await existeEnRndc(empresa, claveRndc, usuarioId, clave, numero)) ? 'radicado en el RNDC' : '';
    };
    const numero = `${prefijo}${primero}`;
    const donde = await dondeEsta(numero);
    if (!donde) {
      await Contador.updateOne({ empresa: empresa._id, clave }, { $set: { valor: primero } }, { upsert: true });
      return numero;
    }
    let libre = '';
    for (let n = primero + 1; n < primero + 60 && !libre; n += 1) if (!(await dondeEsta(`${prefijo}${n}`))) libre = `${prefijo}${n}`;
    await auditar(null, 'consecutivo_detenido', { empresa: empresa._id, usuario: usuarioId, entidad: 'Consecutivo', entidadId: clave, resultado: 'denegado',
      detalle: { numero, donde, siguienteLibre: libre } });
    throw new ErrorHttp(409, `El siguiente número de ${clave}, ${numero}, ya está usado (${donde}). No se saltó ningún número. `
      + `Para seguir, el administrador debe autorizarlo en Configuración → RNDC con un motivo${libre ? `; el siguiente libre es ${libre}` : ''}.`);
  });
}

// Número con el que sale un documento, siempre confirmado libre en el RNDC:
// - reemplazo de uno anulado: el mismo número con la marca que sigue (ver numeroReemplazo), o la que se escribió a mano;
// - escrito a mano: se usa si está libre (si no, se avisa);
// - manifiesto: el mismo número de su remesa con el prefijo del manifiesto (R10063118 → M10063118);
// - reintento de uno rechazado: el mismo número si sigue libre; si no (p. ej. DUPLICADO), el siguiente del RNDC;
// - nuevo: el siguiente disponible en el RNDC.
async function numeroParaEnviar(empresa, claveRndc, usuarioId, clave, v, numRemesa = '') {
  const doc = v[clave] || {};
  // Viaje con el documento anulado: el nuevo siempre lleva el número anulado + la marca, aunque un intento anterior haya sido rechazado
  const base = baseReemplazo(v, clave);
  if (base) {
    const escrito = manualDeReemplazo(base, v.numerosManuales?.[clave]);
    let numero = escrito && !(await numeroUsado(empresa._id, clave, escrito, v._id)) ? escrito : await numeroDeReemplazo(empresa, clave, base, v._id);
    for (let i = 0; i < 10 && ((await existeEnRndc(empresa, claveRndc, usuarioId, clave, numero)) || (await anuladoEnRndc(empresa, claveRndc, usuarioId, clave, numero))); i += 1) numero = numeroReemplazo(clave, numero);
    return numero;
  }
  const manual = txt(v.numerosManuales?.[clave]);
  if (manual) {
    const m = manual.match(patronSerie(prefijoDe(empresa, clave)));
    const d = m ? digitosSerie(await radicadosEnPlataforma(empresa, clave)) : null;
    if (m && d && String(Number(m[1])).length !== d) {
      throw new ErrorHttp(409, `El número ${manual} tiene ${String(Number(m[1])).length} dígitos y los de la empresa en el RNDC tienen ${d}. Revíselo o deje el campo vacío para usar el siguiente del RNDC.`);
    }
    const siguiente = await proximo(empresa._id, clave);
    if (m && siguiente > 1 && Number(m[1]) > siguiente) {
      throw new ErrorHttp(409, `El número ${manual} se salta la numeración: el siguiente es ${prefijoDe(empresa, clave)}${siguiente}. Deje el campo vacío, o pida al administrador que apruebe el salto en Configuración → RNDC indicando el motivo.`);
    }
    if (await existeEnRndc(empresa, claveRndc, usuarioId, clave, manual)) throw new ErrorHttp(409, `El número ${manual} ya está radicado en el RNDC: escriba otro o deje el campo vacío para usar el siguiente disponible`);
    return manual;
  }
  const par = clave === 'manifiesto' ? numeroParejo(empresa, numRemesa) : '';
  if (par && !(await numeroUsado(empresa._id, clave, par, v._id)) && !(await existeEnRndc(empresa, claveRndc, usuarioId, clave, par))) {
    await Contador.updateOne({ empresa: empresa._id, clave }, { $max: { valor: Number(par.slice(prefijoDe(empresa, clave).length)) } }, { upsert: true });
    return par;
  }
  if (doc.numero && doc.estado === 'rechazado' && !/DUPLICADO|REM030|ya fu[eé] radicad/i.test(doc.mensaje || '')
    && !(await existeEnRndc(empresa, claveRndc, usuarioId, clave, doc.numero))) return doc.numero;
  return numeroDesdeRndc(empresa, claveRndc, usuarioId, clave);
}

// Expide la remesa (proceso 3) y luego el manifiesto (proceso 4) con esa remesa.
// Si la remesa ya fue aceptada, solo envía el manifiesto (reintento).
// Antes valida la placa en el RNA (12 h de vigencia). Lo que el RNDC rechazaría con seguridad no se envía; si el RNDC no
// responde esa consulta, se sigue. `confirmaOmisiones`: la persona confirma que la placa ya se autorizó en el RNDC.
// `sinRna`: la pantalla ya lo intentó, el RNDC no respondió y la persona decidió continuar.
export async function despachar(empresaId, viajeId, clave, usuarioId, { confirmaOmisiones = false, sinRna = false } = {}) {
  const empresa = await empresaConRndc(empresaId);
  const cred = credenciales(empresa, clave);
  await bloquear(empresaId, viajeId);
  try {
    const { v, vehiculo } = await cargarViaje(empresaId, viajeId);
    if (v.estado === 'anulado' || v.estado === 'cumplido') throw new ErrorHttp(409, `El viaje está ${v.estado}`);
    if (v.historico) throw new ErrorHttp(409, 'Viaje histórico importado del Excel: sus documentos se gestionaron fuera de la plataforma. Habilítelo en Viajes si debe enviarse.');
    if (v.requiereManifiesto === false) throw new ErrorHttp(409, 'Este viaje está marcado como «no requiere manifiesto». Cámbielo si debe expedirse.');
    if (v.manifiesto?.estado === 'aceptado') throw new ErrorHttp(409, 'El viaje ya tiene manifiesto aceptado');
    let ctx = contextoViaje(empresa, v, vehiculo);
    const resultado = { remesa: null, manifiesto: null };
    let pre = null;
    const exigirPrevalidacion = async () => {
      if (pre) return;
      pre = await validarAntesDeExpedir(empresa, v, vehiculo, clave, usuarioId, { consultarRndc: !sinRna });
      if (pre.pbvCompletado) ctx = contextoViaje(empresa, v, vehiculo);     // del PBV depende la FOPAT
      if (pre.sinRespuesta) resultado.sinRna = true;
      if (pre.omisiones && confirmaOmisiones) resultado.omisionesConfirmadas = true;
      if (pre.bloqueos.length) throw new ErrorHttp(422, 'El RNDC rechazaría este viaje', pre.bloqueos.map(b => `${b.texto} ${b.solucion}`.trim()));
      if (pre.omisiones && !confirmaOmisiones) {
        const o = pre.avisos.find(a => a.codigo === 'omisiones');
        throw new ErrorHttp(422, 'Confirme la autorización de la placa', [`${o.texto} ${o.solucion} Si ya está autorizada, confírmelo en la ventana de expedir del viaje.`]);
      }
    };
    const meta = { usuario: usuarioId, viaje: v._id, referencia: `Viaje ${v.numero}` };

    // 1. Remesa
    let numR = v.remesa?.numero;
    if (v.remesa?.estado !== 'aceptado') {
      // Se valida antes de tomar el consecutivo: un rechazo por datos no deja saltos en la numeración
      const problemas = validarVariables(3, varsRemesa(empresa, v, ctx, numR || 'X'));
      if (destinoIgualOrigen(ctx)) problemas.push(PROBLEMA_DESTINO);
      if (!(Number(v.pesoKg) > 0)) problemas.push(PROBLEMA_CANTIDAD);
      const rd = await revisarDestino(v, ctx);
      if (rd.problema) problemas.push(rd.problema);
      if (problemas.length) throw new ErrorHttp(422, 'Faltan datos para la remesa', problemas);
      await exigirPrevalidacion();
      numR = await numeroParaEnviar(empresa, clave, usuarioId, 'remesa', v);
      const vars = varsRemesa(empresa, v, ctx, numR);
      const res = await confirmarSiQuedo(empresa, clave, usuarioId, 'remesa', numR, await registrar(empresa, cred, 3, vars, meta));
      const doc = { numero: numR, radicado: res.radicado, fecha: new Date(), estado: res.ok ? 'aceptado' : 'rechazado', mensaje: res.mensaje, qr: '' };
      await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: { remesa: doc, ...(res.ok ? { estado: 'remesa', 'numerosManuales.remesa': '', 'anuladoBase.remesa': '' } : {}) } });
      if (res.ok && txt(v.numerosManuales?.remesa)) await avanzarConsecutivo(empresa, 'remesa', numR);
      resultado.remesa = doc;
      if (!res.ok) return resultado;
      await registrarUso(empresaId, v, { origen: `Remesa ${numR}` });
      ctx.REMESA = numR;
    }

    // 2. Manifiesto con la remesa.
    // Reintento de un manifiesto rechazado: si el RNDC ya lo radicó en un intento anterior (respondió con error pero
    // quedó, y por eso ahora la remesa «ya está asociada», MAN352), se toma ese manifiesto en vez de enviar otro.
    if (v.manifiesto?.estado === 'rechazado') {
      const radicado = await manifiestoYaRadicado(empresa, clave, usuarioId, v, numR);
      if (radicado) {
        await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: { manifiesto: radicado, estado: 'manifestado', 'numerosManuales.manifiesto': '', 'anuladoBase.manifiesto': '' } });
        await Contador.updateOne({ empresa: empresa._id, clave: 'manifiesto' }, { $max: { valor: Number(String(radicado.numero).slice(prefijoDe(empresa, 'manifiesto').length)) || 0 } }, { upsert: true });
        resultado.manifiesto = radicado;
        await registrarUso(empresaId, v, { origen: `Manifiesto ${radicado.numero}` });
        return resultado;
      }
    }
    await exigirPrevalidacion();
    // Si el anticipo registrado supera el neto a pagar, se guarda el neto.
    const val = valoresManifiesto(empresa, v, vehiculo);
    if (val.anticipoAjustado) {
      await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: { anticipo: val.anticipo } });
      v.anticipo = val.anticipo;
      resultado.ajustes = [`Anticipo ajustado de ${val.anticipoRegistrado} a ${val.anticipo} (neto a pagar)`];
    }
    // El destino se revisa antes de tomar el número del manifiesto (no deja saltos en la numeración)
    const rdM = await revisarDestino(v, ctx);
    if (rdM.problema) throw new ErrorHttp(422, 'Revise el destino del manifiesto', [rdM.problema]);
    const numM = await numeroParaEnviar(empresa, clave, usuarioId, 'manifiesto', v, numR);
    const vars = varsManifiesto(empresa, v, ctx, numM);
    const problemas = validarVariables(4, vars);
    if (problemas.length) {
      resultado.manifiesto = { numero: numM, estado: 'rechazado', mensaje: `Faltan datos: ${problemas.join('; ')}` };
      await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: { 'manifiesto.numero': numM, 'manifiesto.estado': 'rechazado', 'manifiesto.mensaje': resultado.manifiesto.mensaje } });
      return resultado;
    }
    const res = await confirmarSiQuedo(empresa, clave, usuarioId, 'manifiesto', numM, await registrar(empresa, cred, 4, vars, meta, bloqueRemesas([numR])));
    const doc = { numero: numM, radicado: res.radicado, qr: res.qr, qrObs: res.qrObs || '', fecha: new Date(), estado: res.ok ? 'aceptado' : 'rechazado', mensaje: res.mensaje };
    // MAN275 y MAN276: el RNDC exige la FOPAT. Si se envió en 0, se marca el vehículo para que el próximo envío la lleve
    const fopatEnviada = Number(new Map(vars).get('RETENCIONFOPAT')) || 0;
    if (!res.ok && /MAN27[56]/.test(res.mensaje || '') && !fopatEnviada && vehiculo) {
      await Vehiculo.updateOne({ empresa: empresaId, _id: vehiculo._id }, { $set: { aplicaFopat: true } });
      doc.mensaje = `${res.mensaje} — La plataforma ya marcó el vehículo ${v.placa} para aplicar FOPAT: presione «Corregir y reenviar».`;
    }
    await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: { manifiesto: doc, ...(res.ok ? { estado: 'manifestado', 'numerosManuales.manifiesto': '', 'anuladoBase.manifiesto': '' } : {}) } });
    if (res.ok && txt(v.numerosManuales?.manifiesto)) await avanzarConsecutivo(empresa, 'manifiesto', numM);
    if (res.ok) await registrarUso(empresaId, v, { origen: `Manifiesto ${numM}` });
    resultado.manifiesto = doc;
    return resultado;
  } finally {
    await desbloquear(empresaId, viajeId);
    documentosAlaApp(empresaId, viajeId);
  }
}

// Valores del manifiesto para el cumplido. Manda lo que se envió al expedirlo: si el RNDC lo aceptó con FOPAT, el cumplido
// también la lleva; si lo aceptó en 0, va en 0 (comprobado con 729 cumplidos reales el 26/12/2026).
async function valoresParaCumplir(empresa, v, vehiculo) {
  const valores = valoresManifiesto(empresa, v, vehiculo);
  const enviada = (await variablesEnviadas(empresa._id, v._id, 4))?.RETENCIONFOPAT;
  return enviada === undefined ? valores : { ...valores, fopatAplica: Number(enviada) > 0 };
}

// Lo que se propone en el formulario del cumplido: los seis tiempos (GPS, tarifa o citas) y los datos para la FOPAT.
// No envía ni guarda nada.
export async function propuestaCumplido(empresaId, viajeId) {
  const empresa = await empresaConRndc(empresaId);
  const { v, vehiculo } = await cargarViaje(empresaId, viajeId);
  const { llegadaCargue, entradaCargue, salidaCargue, llegada, entrada, salida, conGps, fuente } = await propuestaViaje(empresaId, viajeId);
  const { flete, fopatAplica } = await valoresParaCumplir(empresa, v, vehiculo);
  return { tiempos: { llegadaCargue, entradaCargue, salidaCargue, llegada, entrada, salida }, conGps, fuente, flete, fopatAplica };
}

// Cumplido de remesa (5) y luego de manifiesto (6).
export async function cumplir(empresaId, viajeId, clave, usuarioId, datos) {
  const empresa = await empresaConRndc(empresaId);
  const cred = credenciales(empresa, clave);
  await bloquear(empresaId, viajeId);
  try {
    const { v, vehiculo } = await cargarViaje(empresaId, viajeId);
    if (v.manifiesto?.estado !== 'aceptado') throw new ErrorHttp(409, 'El viaje no tiene un manifiesto aceptado para cumplir');
    // Ya cumplido (aquí o en el portal, detectado por la sincronización): no se envía otra vez
    if (v.cumplidoManifiesto?.estado === 'aceptado') throw new ErrorHttp(409, `El manifiesto ${v.manifiesto.numero} ya está cumplido en el RNDC (radicado ${v.cumplidoManifiesto.radicado || 'sin dato'})`);
    const meta = { usuario: usuarioId, viaje: v._id, referencia: `Viaje ${v.numero}` };
    const resultado = { cumplidoRemesa: null, cumplidoManifiesto: null };
    // Manifiesto suspendido: sus remesas deben seguir sin cumplir (CMA190), así que solo se cumple el manifiesto
    const suspendido = datos.manifiesto?.tipo === 'S';
    if (suspendido && v.cumplidoRemesa?.estado === 'aceptado') throw new ErrorHttp(409, 'La remesa ya está cumplida: el RNDC solo acepta suspender un manifiesto con sus remesas sin cumplir. Anule primero el cumplido de la remesa');
    // Se revisa todo antes de enviar nada: así no queda la remesa cumplida y el manifiesto rechazado
    const valores = await valoresParaCumplir(empresa, v, vehiculo);
    const expedicion = v.manifiesto.fecha;
    const antes = [...(suspendido || v.cumplidoRemesa?.estado === 'aceptado' ? [] : revisarRemesa(datos.remesa, { km: v.tarifaRef?.kmRuta ?? null })),
      ...revisarManifiesto(datos.manifiesto, { ...valores, expedicion })];
    if (antes.length) throw new ErrorHttp(422, 'Revise el cumplido antes de enviarlo', antes);

    if (!suspendido && v.cumplidoRemesa?.estado !== 'aceptado') {
      const vars = variablesCumplidoRemesa(empresa, v, datos.remesa || {});
      const problemas = validarVariables(5, vars);
      if (problemas.length) throw new ErrorHttp(422, 'Faltan datos para el cumplido de la remesa', problemas);
      const res = await registrar(empresa, cred, 5, vars, meta);
      const doc = { numero: v.remesa.numero, radicado: res.radicado, fecha: new Date(), estado: res.ok ? 'aceptado' : 'rechazado', mensaje: res.mensaje, qr: '', origen: res.ok ? 'plataforma' : '' };
      await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: { cumplidoRemesa: doc } });
      resultado.cumplidoRemesa = doc;
      if (!res.ok) return resultado;
    }
    const vars = variablesCumplidoManifiesto(empresa, v, datos.manifiesto || {}, valores);
    const problemas = validarVariables(6, vars);
    if (problemas.length) throw new ErrorHttp(422, 'Faltan datos para el cumplido del manifiesto', problemas);
    const res = await registrar(empresa, cred, 6, vars, meta);
    const doc = { numero: v.manifiesto.numero, radicado: res.radicado, fecha: new Date(), estado: res.ok ? 'aceptado' : 'rechazado', mensaje: res.mensaje, qr: '', origen: res.ok ? 'plataforma' : '' };
    await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: { cumplidoManifiesto: doc, ...(res.ok ? { estado: 'cumplido' } : {}) } });
    resultado.cumplidoManifiesto = doc;
    return resultado;
  } finally {
    await desbloquear(empresaId, viajeId);
    documentosAlaApp(empresaId, viajeId);
  }
}

// Anulación de un documento del viaje (procesos 9, 32, 28, 29).
// Con documento «ambos» anula el manifiesto y luego la remesa (el orden que exige el RNDC);
// la remesa lleva su propio motivo (motivoRemesa).
export async function anular(empresaId, viajeId, clave, usuarioId, datos) {
  const empresa = await empresaConRndc(empresaId);
  const cred = credenciales(empresa, clave);
  await bloquear(empresaId, viajeId);
  try {
    if (datos.documento !== 'ambos') return await anularDocumento(empresa, cred, empresaId, viajeId, usuarioId, datos);
    const manifiesto = await anularDocumento(empresa, cred, empresaId, viajeId, usuarioId, { ...datos, documento: 'manifiesto' });
    if (!manifiesto.ok) return { ...manifiesto, mensaje: `Manifiesto: ${manifiesto.mensaje}` };
    const remesa = await anularDocumento(empresa, cred, empresaId, viajeId, usuarioId, { ...datos, documento: 'remesa', motivo: datos.motivoRemesa });
    return { ok: remesa.ok, radicado: [manifiesto.radicado, remesa.radicado].filter(Boolean).join(' y '), manifiesto, remesa,
      mensaje: remesa.ok ? '' : `El manifiesto quedó anulado, pero el RNDC rechazó la anulación de la remesa: ${remesa.mensaje}. Anúlela desde «Anulados».` };
  } finally {
    await desbloquear(empresaId, viajeId);
    documentosAlaApp(empresaId, viajeId);
  }
}

async function anularDocumento(empresa, cred, empresaId, viajeId, usuarioId, datos) {
  {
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
    // Orden que exige el RNDC: no se anula una remesa ligada a un manifiesto vigente
    if (doc === 'remesa' && v.manifiesto?.estado === 'aceptado') throw new ErrorHttp(409, 'Primero anule el manifiesto que contiene esta remesa');
    if (doc === 'manifiesto' && v.cumplidoManifiesto?.estado === 'aceptado') throw new ErrorHttp(409, 'El manifiesto ya está cumplido; anule primero el cumplido');
    const a = variablesAnulacion(empresa, v, doc, datos);
    const problemas = validarVariables(a.proceso, a.variables);
    if (problemas.length) throw new ErrorHttp(422, 'Faltan datos para la anulación', problemas);
    const res = await registrar(empresa, cred, a.proceso, a.variables, { usuario: usuarioId, viaje: v._id, referencia: `Viaje ${v.numero}` });
    // «ya se encuentra anulada» (p. ej. ANR010): el RNDC confirma que el documento está anulado (se anuló por fuera
    // de la plataforma, p. ej. en el portal); se registra igual que una anulación propia
    const yaAnulado = !res.ok && YA_ANULADO.test(res.mensaje || '');
    if (res.ok || yaAnulado) {
      const ingreso = /DUPLICADO\s*:\s*(\d+)/i.exec(res.mensaje || '')?.[1] || '';
      const set = { [`${doc}.estado`]: 'anulado', [`${doc}.anuladoEn`]: new Date(), [`${doc}.mensaje`]: yaAnulado
        ? `Ya estaba anulado en el RNDC${ingreso ? ` (radicado ${ingreso})` : ''}` : `Anulado (radicado ${res.radicado})` };
      if (doc === 'remesa' || doc === 'manifiesto') set[`anuladoBase.${doc}`] = v[doc].numero;
      if (doc === 'manifiesto') {
        set.estado = 'remesa';
        if (MOTIVOS_REEMPLAZO.includes(datos.motivo)) set.manifiestoReemplazado = v.manifiesto.numero;
      }
      if (doc === 'remesa') set.estado = 'registrado';
      if (doc === 'cumplidoManifiesto') set.estado = 'manifestado';
      await Viaje.updateOne({ empresa: empresaId, _id: v._id }, { $set: set });
    }
    if (yaAnulado) return { ok: true, yaAnulado: true, radicado: /DUPLICADO\s*:\s*(\d+)/i.exec(res.mensaje)?.[1] || '',
      mensaje: `El RNDC ya tenía ${doc === 'manifiesto' ? 'este manifiesto' : 'esta remesa'} anulado; quedó anulado también en la plataforma` };
    return { ok: res.ok, radicado: res.radicado, mensaje: res.mensaje };
  }
}

// Respuesta del RNDC cuando el documento que se quiere anular ya está anulado
export const YA_ANULADO = /ANR010|ya se encuentra anulad/i;

// Registro de un tercero (11) o vehículo (12). Solo envía si hubo cambios.
export async function registrarMaestro(empresaId, clave, usuarioId, modelo, doc, forzar = false) {
  const empresa = await empresaConRndc(empresaId);
  const cred = credenciales(empresa, clave);
  const esTercero = modelo.modelName === 'Tercero';
  const proceso = esTercero ? 11 : 12;
  const vars = esTercero ? variablesTercero(empresa, doc) : variablesVehiculo(empresa, doc);
  const h = huella(vars);
  if (!forzar && doc.rndc?.estado === 'enviado' && doc.rndc?.hash === h) {
    return { ok: true, sinCambios: true, mensaje: 'Sin cambios desde el último envío; no se reenvía (el RNDC lo rechazaría como DUPLICADO)' };
  }
  const problemas = problemasMaestro(proceso, vars, doc);
  if (problemas.length) throw new ErrorHttp(422, `Faltan datos del ${esTercero ? 'tercero' : 'vehículo'}`, problemas);
  const referencia = esTercero ? `Tercero ${doc.tipoId} ${doc.numId}` : `Placa ${doc.placa}`;
  const res = await registrar(empresa, cred, proceso, vars, { usuario: usuarioId, referencia });
  // DUPLICADO significa que el RNDC ya tiene esos mismos datos.
  const duplicado = !res.ok && /DUPLICADO/i.test(res.mensaje);
  const rndc = (res.ok || duplicado)
    ? { hash: h, radicado: res.radicado, fecha: new Date(), estado: 'enviado', mensaje: duplicado ? 'El RNDC ya tenía estos datos' : '' }
    : { ...(doc.rndc || {}), fecha: new Date(), estado: 'error', mensaje: res.mensaje };
  await modelo.updateOne({ empresa: empresaId, _id: doc._id }, { $set: { rndc } });
  return { ok: res.ok || duplicado, radicado: res.radicado, mensaje: res.mensaje };
}

// Consultas permitidas (tipo 2 maestros / tipo 3 documentos).
const CONSULTAS = {
  // Manual 9.1 (tipo 2, proceso 11): los campos son los nombres de las variables del tercero;
  // MUNICIPIORNDC es el nombre que usa el ejemplo oficial de consulta.
  tercero:   { tipo: 2, proceso: 11, campos: ['NOMIDTERCERO', 'PRIMERAPELLIDOIDTERCERO', 'SEGUNDOAPELLIDOIDTERCERO', 'CODSEDETERCERO', 'NOMSEDETERCERO',
    'NUMTELEFONOCONTACTO', 'NUMCELULARPERSONA', 'NOMENCLATURADIRECCION', 'MUNICIPIORNDC', 'CODCATEGORIALICENCIACONDUCCION', 'NUMLICENCIACONDUCCION', 'FECHAVENCIMIENTOLICENCIA'] },
  // Manual 9.2 (tipo 3, proceso 12): historia de modificaciones del vehículo; se toma el último registro.
  vehiculo:  { tipo: 3, proceso: 12, campos: ['NUMPLACA', 'CODCONFIGURACIONUNIDADCARGA', 'CODMARCAVEHICULOCARGA', 'CODLINEAVEHICULOCARGA', 'NUMEJES',
    'ANOFABRICACIONVEHICULOCARGA', 'CODCOLORVEHICULOCARGA', 'PESOVEHICULOVACIO', 'CAPACIDADUNIDADCARGA', 'UNIDADMEDIDACAPACIDAD', 'CODTIPOCARROCERIA',
    'CODTIPOCOMBUSTIBLE', 'CODTIPOIDPROPIETARIO', 'NUMIDPROPIETARIO', 'CODTIPOIDTENEDOR', 'NUMIDTENEDOR', 'NUMSEGUROSOAT', 'FECHAVENCIMIENTOSOAT', 'NUMNITASEGURADORASOAT'] },
  remesa:    { tipo: 3, proceso: 3, campos: ['INGRESOID', 'FECHAING', 'CONSECUTIVOREMESA', 'CANTIDADCARGADA', 'NUMIDREMITENTE', 'NUMIDDESTINATARIO'] },
  manifiesto:{ tipo: 3, proceso: 4, campos: ['INGRESOID', 'FECHAING', 'NUMMANIFIESTOCARGA', 'FECHAEXPEDICIONMANIFIESTO', 'CODMUNICIPIOORIGENMANIFIESTO', 'CODMUNICIPIODESTINOMANIFIESTO', 'NUMIDTITULARMANIFIESTO', 'NUMPLACA', 'NUMIDCONDUCTOR', 'VALORFLETEPACTADOVIAJE'] },
  cumplidoRemesa:    { tipo: 3, proceso: 5, campos: ['INGRESOID', 'FECHAING', 'CONSECUTIVOREMESA', 'TIPOCUMPLIDOREMESA', 'CANTIDADCARGADA', 'CANTIDADENTREGADA'] },
  cumplidoManifiesto:{ tipo: 3, proceso: 6, campos: ['INGRESOID', 'FECHAING', 'NUMMANIFIESTOCARGA', 'TIPOCUMPLIDOMANIFIESTO', 'VALORADICIONALFLETE', 'VALORDESCUENTOFLETE'] },
  // Valores en dinero del manifiesto y de su cumplido (comprobado en el RNDC real el 28/12/2026). Los usa valoresRndc.js
  valoresManifiesto: { tipo: 3, proceso: 4, campos: ['INGRESOID', 'FECHAING', 'NUMMANIFIESTOCARGA', 'VALORFLETEPACTADOVIAJE', 'VALORANTICIPOMANIFIESTO', 'RETENCIONFUENTEMANIFIESTO', 'RETENCIONICAMANIFIESTOCARGA', 'RETENCIONFOPAT'] },
  valoresCumplido: { tipo: 3, proceso: 6, campos: ['INGRESOID', 'FECHAING', 'NUMMANIFIESTOCARGA', 'VALORADICIONALHORASCARGUE', 'VALORADICIONALHORASDESCARGUE', 'VALORADICIONALFLETE', 'VALORDESCUENTOFLETE',
    'VALORSOBREANTICIPO', 'RETENCIONFOPAT', 'MOTIVOVALORADICIONAL', 'MOTIVOVALORDESCUENTOMANIFIESTO', 'ESTADO'] },
  // Factura de cada remesa cumplida (comprobado en el RNDC real el 28/12/2026): «FV123» si ya está registrada; «.» o «NO» si no
  facturaRemesa: { tipo: 3, proceso: 5, campos: ['INGRESOID', 'FECHAING', 'CONSECUTIVOREMESA', 'FACTURAELECTRONICA', 'ESTADO', 'FECHASALIDADESCARGUE', 'FECHAENTRADADESCARGUE'] },
  generadorRemesa: { tipo: 3, proceso: 3, campos: ['INGRESOID', 'CONSECUTIVOREMESA', 'CODTIPOIDPROPIETARIO', 'NUMIDPROPIETARIO'] },
  // Maestro RNA por placa (tipo 6). No lleva el NIT de la empresa. Reglas en rna.js
  rna: { tipo: 6, proceso: 48, sinEmpresa: true, campos: ['PLACA', 'ESTADOMATRICULA', 'FECHABLOQUEO', 'FECHADESBLOQUEO', 'CODCONFIGURACION', 'PBV', 'FECHAVENCE_SOAT',
    'FECHAVENCE_RTM', 'CLASE', 'SERVICIO', 'MODALIDAD', 'NUMERO_EJES', 'CAPACIDAD_CARGA', 'FECHA_MATRICULA'] },
  // Anulaciones radicadas (comprobado en el RNDC real el 26/12/2026: responden por número y por rango de fechas)
  anulacionRemesa:    { tipo: 3, proceso: 9, campos: ['INGRESOID', 'FECHAING', 'CONSECUTIVOREMESA', 'MOTIVOANULACIONREMESA'] },
  anulacionManifiesto:{ tipo: 3, proceso: 32, campos: ['INGRESOID', 'FECHAING', 'NUMMANIFIESTOCARGA', 'MOTIVOANULACIONMANIFIESTO'] },
};
const FILTROS = {
  tercero: ['CODTIPOIDTERCERO', 'NUMIDTERCERO'], vehiculo: ['NUMPLACA'], remesa: ['CONSECUTIVOREMESA', 'INGRESOID'],
  manifiesto: ['NUMMANIFIESTOCARGA', 'INGRESOID', 'NUMPLACA'], cumplidoRemesa: ['CONSECUTIVOREMESA', 'INGRESOID'],
  cumplidoManifiesto: ['NUMMANIFIESTOCARGA', 'INGRESOID'], valoresManifiesto: ['NUMMANIFIESTOCARGA'], valoresCumplido: ['NUMMANIFIESTOCARGA'], facturaRemesa: ['CONSECUTIVOREMESA'], generadorRemesa: ['CONSECUTIVOREMESA'], rna: ['PLACA'],
  anulacionRemesa: ['CONSECUTIVOREMESA', 'INGRESOID'], anulacionManifiesto: ['NUMMANIFIESTOCARGA', 'INGRESOID'],
};
// Las usan solo el control de facturas (facturasRemesa.js), el cruce de valores (valoresRndc.js) y la validación previa (rna.js), no la pantalla de consultas
export const TIPOS_CONSULTA = Object.keys(CONSULTAS).filter(k => !['facturaRemesa', 'generadorRemesa', 'rna', 'valoresManifiesto', 'valoresCumplido'].includes(k));

// ── Traer maestros desde el RNDC ────────────────────────────────────────────
// Consulta el RNDC y crea o actualiza el tercero/vehículo de la empresa con esos
// datos. Queda marcado como sincronizado (no se reenvía lo que ya está en el RNDC).
// El RNDC responde las fechas como dd/mm/aaaa (a veces con la hora); también se acepta aaaa/mm/dd o aaaa-mm-dd.
export const fechaRndc = (v) => {
  const t = txt(v);
  let m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  m = t.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
};

// El RNDC devuelve todo el historial de registros de una placa y sin orden: el vigente es el de
// SOAT con vencimiento más lejano (ante empate, el que aparece después).
export function registroVigente(documentos) {
  let mejor = null; let fecha = -Infinity;
  for (const d of documentos || []) {
    const f = fechaRndc(d.fechavencimientosoat)?.getTime() ?? -Infinity;
    if (!mejor || f >= fecha) { mejor = d; fecha = f; }
  }
  return mejor;
}
const numero = (v) => (txt(v) === '' ? null : Number(txt(v).replace(',', '.')));

// Datos de contacto al traer un tercero del RNDC (consulta, verificación antes de expedir, actualización masiva):
//  - Un valor vacío del RNDC nunca borra el de la plataforma (teléfono, celular, dirección, municipio, nombre de sede).
//  - El celular registrado en la plataforma manda: es el que usa WhatsApp y el que la empresa mantiene al día.
//    El del RNDC solo completa uno vacío o que no es un celular válido.
// Antes se reemplazaba todo con lo del RNDC: un conductor sin celular en el RNDC quedaba con el celular vacío
// la siguiente vez que se expedía un manifiesto suyo (la verificación vuelve a consultar cada 7 días).
const celularValido = (v) => /^(57)?3\d{9}$/.test(String(v ?? '').replace(/\D/g, ''));
export function conservarContacto(datos, previo) {
  // El RNDC responde «0» cuando no tiene el dato: es un vacío, no un número
  for (const k of ['telefono', 'celular']) if (/^0*$/.test(String(datos[k] ?? '').replace(/\D/g, '')) && !/[1-9]/.test(String(datos[k] ?? ''))) datos[k] = '';
  for (const k of ['telefono', 'direccion', 'codMunicipio']) if (!txt(datos[k]) && txt(previo[k])) datos[k] = previo[k];
  if (datos.sede && !txt(datos.sede.nombre) && txt(previo.sede?.nombre)) datos.sede.nombre = previo.sede.nombre;
  // Un «0» guardado por versiones anteriores tampoco es un número: no se conserva (salía «0» en la lista)
  const previoCelular = /[1-9]/.test(String(previo.celular ?? '')) ? previo.celular : '';
  if (celularValido(previoCelular) || (!txt(datos.celular) && previoCelular)) datos.celular = previoCelular;
  if (!/[1-9]/.test(String(datos.telefono ?? ''))) datos.telefono = '';
  return datos;
}

// Licencia de un registro del RNDC. Sin número (vacío o «0») no hay licencia en ese registro.
export function licenciaRndc(d) {
  const numero = txt(d?.numlicenciaconduccion);
  if (!/[1-9A-Za-z]/.test(numero)) return null;
  const categoria = txt(d.codcategorialicenciaconduccion);
  return { categoria: /^0*$/.test(categoria) ? '' : categoria, numero, vence: fechaRndc(d.fechavencimientolicencia) };
}

// La licencia que debe quedar: la del RNDC, salvo que no traiga ninguna o venza antes que la guardada.
// Antes, un registro del RNDC sin licencia (o un registro antiguo de la misma cédula, que el RNDC devuelve
// junto con el actual) dejaba al conductor sin número, sin categoría y sin vencimiento.
export function licenciaQueQueda(previa, nueva) {
  const tienePrevia = !!txt(previa?.numero);
  if (!nueva) return tienePrevia ? null : undefined;           // null/undefined: no se toca la guardada
  const vPrev = previa?.vence ? new Date(previa.vence).getTime() : null;
  const vNueva = nueva.vence ? nueva.vence.getTime() : null;
  if (tienePrevia && vPrev && (!vNueva || vNueva < vPrev)) return null;
  return {
    categoria: nueva.categoria || (tienePrevia ? txt(previa.categoria) : ''),
    numero: nueva.numero,
    vence: nueva.vence || (tienePrevia && previa.vence ? new Date(previa.vence) : null),
  };
}

export async function traerTercero(empresaId, clave, usuarioId, { tipoId, numId, roles = [] }) {
  const r = await consultar(empresaId, clave, usuarioId, { que: 'tercero', filtros: { CODTIPOIDTERCERO: tipoId, NUMIDTERCERO: numId } });
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  if (!r.documentos.length) return { ok: false, mensaje: 'El RNDC no tiene registrado ese tercero para su empresa' };
  const empresa = await empresaConRndc(empresaId);
  const municipioDe = buscadorMunicipios(await Municipio.find().lean());
  const guardados = [];
  for (const d of r.documentos) {
    const datos = {
      tipoId, numId, nombres: txt(d.nomidtercero), apellido1: txt(d.primerapellidoidtercero), apellido2: txt(d.segundoapellidoidtercero),
      sede: { codigo: txt(d.codsedetercero), nombre: txt(d.nomsedetercero) },
      telefono: txt(d.numtelefonocontacto), celular: txt(d.numcelularpersona), direccion: txt(d.nomenclaturadireccion),
      codMunicipio: municipioDe(txt(d.municipiorndc || d.codmunicipiorndc)),
    };
    const licencia = tipoId === 'N' ? undefined : licenciaRndc(d);
    if (!datos.nombres) continue;
    // Las personas son únicas por documento (la sede solo distingue a las empresas con NIT).
    // El RNDC puede devolver para una cédula varios registros históricos (otro nombre, sede «» o «0») y la
    // plataforma puede tener ya más de uno: se actualiza el del mismo nombre y nunca se le pone una sede que
    // ya tiene otro registro con ese documento (chocaba con el índice único: error E11000 al verificar).
    let existente;
    if (tipoId === 'N') existente = await Tercero.findOne({ empresa: empresaId, tipoId, numId, 'sede.codigo': datos.sede.codigo });
    else {
      const candidatos = await Tercero.find({ empresa: empresaId, tipoId: { $ne: 'N' }, numId });
      const mismoNombre = (c) => normalizar(nombreCompleto(c)) === normalizar(nombreCompleto(datos));
      existente = candidatos.find(mismoNombre) || candidatos.find(c => txt(c.sede?.codigo) === datos.sede.codigo) || candidatos[0];
      const ocupada = (codigo) => candidatos.some(c => String(c._id) !== String(existente?._id) && c.tipoId === tipoId && txt(c.sede?.codigo) === codigo);
      if (ocupada(datos.sede.codigo)) datos.sede.codigo = existente ? txt(existente.sede?.codigo) : datos.sede.codigo;
    }
    const doc = existente || new Tercero({ empresa: empresaId, tipoId, numId, roles: [] });
    const previo = existente ? existente.toObject() : null;
    conservarContacto(datos, previo || {});
    // Licencia: el RNDC responde «0» o vacío cuando el registro no la tiene; eso nunca borra la guardada.
    // Una empresa (NIT) nunca es conductor.
    const queda = licencia === undefined ? undefined : licenciaQueQueda(previo?.licencia, licencia);
    if (queda) datos.licencia = queda;
    doc.set(datos);
    const conLicencia = !!txt(doc.licencia?.numero) && tipoId !== 'N';
    doc.roles = [...new Set([...(doc.roles || []), ...roles, ...(conLicencia ? ['conductor'] : [])])].filter(r => tipoId !== 'N' || r !== 'conductor');
    doc.rndc = { estado: 'enviado', fecha: new Date(), verificadoEn: new Date(), hash: huella(variablesTercero(empresa, doc.toObject())), radicado: '', mensaje: 'Datos traídos del RNDC' };
    await doc.save({ validateBeforeSave: true });
    await alCambiarTercero(empresaId, previo, doc.toObject());
    guardados.push({ id: doc._id, nuevo: !existente, nombre: nombreCompleto(datos), sede: datos.sede.codigo });
  }
  return { ok: true, guardados };
}

// Datos del vehículo según la respuesta del RNDC (último registro de su historia).
// No se reemplaza un SOAT por otro que vence antes (p. ej. una renovación registrada a mano que el RNDC aún no tiene)
function sinRetrocederSoat(doc, datos) {
  const actual = doc.soat?.vence ? new Date(doc.soat.vence).getTime() : null;
  const nuevo = datos.soat?.vence ? datos.soat.vence.getTime() : null;
  if (actual && nuevo && nuevo < actual) { const { soat, ...resto } = datos; return resto; }
  return datos;
}

function datosVehiculoRndc(d) {
  return {
    configuracion: txt(d.codconfiguracionunidadcarga), marca: txt(d.codmarcavehiculocarga), linea: txt(d.codlineavehiculocarga),
    ejes: numero(d.numejes), modelo: numero(d.anofabricacionvehiculocarga), color: txt(d.codcolorvehiculocarga),
    pesoVacio: numero(d.pesovehiculovacio), capacidad: numero(d.capacidadunidadcarga), unidadMedida: txt(d.unidadmedidacapacidad),
    carroceria: txt(d.codtipocarroceria), combustible: txt(d.codtipocombustible),
    propietario: { tipoId: txt(d.codtipoidpropietario), numId: txt(d.numidpropietario) },
    tenedor: { tipoId: txt(d.codtipoidtenedor), numId: txt(d.numidtenedor) },
    soat: { numero: txt(d.numsegurosoat), vence: fechaRndc(d.fechavencimientosoat), aseguradoraNit: txt(d.numnitaseguradorasoat) },
  };
}

// Aplica solo los campos que el RNDC devolvió con valor (nunca borra datos con vacíos).
// Devuelve los campos que realmente cambiaron.
const comparable = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? '' : String(v));
function aplicarDatos(doc, datos) {
  const cambiados = [];
  const poner = (ruta, v) => {
    if (v === '' || v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))) return;
    if (comparable(doc.get(ruta)) === comparable(v)) return;
    doc.set(ruta, v); cambiados.push(ruta);
  };
  for (const [k, v] of Object.entries(datos)) {
    if (v && typeof v === 'object' && !(v instanceof Date)) for (const [k2, v2] of Object.entries(v)) poner(`${k}.${k2}`, v2);
    else poner(k, v);
  }
  return cambiados;
}

function marcarSincronizado(empresa, doc) {
  doc.rndc = { estado: 'enviado', fecha: new Date(), verificadoEn: new Date(), hash: huella(variablesVehiculo(empresa, doc.toObject())), radicado: '', mensaje: 'Datos traídos del RNDC' };
}

export async function traerVehiculo(empresaId, clave, usuarioId, { placa }) {
  const r = await consultar(empresaId, clave, usuarioId, { que: 'vehiculo', filtros: { NUMPLACA: placa } });
  if (!r.ok) return { ok: false, mensaje: r.mensaje };
  const d = registroVigente(r.documentos);
  if (!d) return { ok: false, mensaje: 'El RNDC no tiene registrado ese vehículo para su empresa' };
  const empresa = await empresaConRndc(empresaId);
  const existente = await Vehiculo.findOne({ empresa: empresaId, placa });
  const doc = existente || new Vehiculo({ empresa: empresaId, placa });
  if (!existente && !txt(d.unidadmedidacapacidad)) doc.unidadMedida = '1';
  aplicarDatos(doc, sinRetrocederSoat(doc, datosVehiculoRndc(d)));
  marcarSincronizado(empresa, doc);
  await doc.save();
  return { ok: true, nuevo: !existente, id: doc._id, placa };
}

// Actualiza un vehículo YA registrado en la empresa con lo que tenga el RNDC.
// resultado.estado: actualizado | sin_cambios | no_encontrado (en el RNDC) | no_registrado (en la empresa) | error
// Actualiza un tercero (todas sus sedes) con lo que tiene el RNDC; queda confirmado («Datos traídos del RNDC»)
const COMPARAR_TERCERO = ['nombres', 'apellido1', 'apellido2', 'telefono', 'celular', 'direccion', 'codMunicipio', 'sede.nombre',
  'licencia.categoria', 'licencia.numero', 'licencia.vence'];
const valorDe = (o, k) => { const v = k.split('.').reduce((x, p) => x?.[p], o); return v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? ''); };
export async function actualizarTercero(empresaId, clave, usuarioId, { tipoId, numId, etiqueta }) {
  const ref = etiqueta || `${tipoId} ${numId}`;
  const antes = await Tercero.find({ empresa: empresaId, tipoId, numId }).lean();
  if (!antes.length) return { ref, estado: 'no_registrado', mensaje: 'No está registrado en su empresa' };
  const r = await traerTercero(empresaId, clave, usuarioId, { tipoId, numId });
  if (!r.ok) {
    const m = r.mensaje || 'El RNDC no respondió';
    const sinDatos = /no (se )?encontr|no existe|no hay|sin registros|no tiene/i.test(m);
    return { ref, estado: sinDatos ? 'no_encontrado' : 'error', mensaje: m, conexion: /No hubo conexión/.test(m) };
  }
  const campos = new Set();
  for (const g of r.guardados) {
    const previo = antes.find(x => String(x._id) === String(g.id));
    if (!previo) { campos.add('sede nueva'); continue; }
    const ahora = await Tercero.findOne({ empresa: empresaId, _id: g.id }).lean();
    for (const k of COMPARAR_TERCERO) if (valorDe(previo, k) !== valorDe(ahora, k)) campos.add(k);
  }
  const lista = [...campos];
  return { ref, estado: lista.length ? 'actualizado' : 'sin_cambios', campos: lista,
    mensaje: lista.length ? `Actualizado y confirmado: ${lista.join(', ')}` : 'Confirmado: ya coincidía con el RNDC' };
}
export async function actualizarVehiculo(empresaId, clave, usuarioId, placa) {
  const doc = await Vehiculo.findOne({ empresa: empresaId, placa });
  if (!doc) return { placa, estado: 'no_registrado', mensaje: 'La placa no está registrada en su empresa' };
  const r = await consultar(empresaId, clave, usuarioId, { que: 'vehiculo', filtros: { NUMPLACA: placa } });
  if (!r.ok) {
    const sinDatos = /no (se )?encontr|no existe|no hay|sin registros|no tiene/i.test(r.mensaje || '');
    return { placa, estado: sinDatos ? 'no_encontrado' : 'error', mensaje: r.mensaje || 'El RNDC no respondió', conexion: /No hubo conexión/.test(r.mensaje || '') };
  }
  const d = registroVigente(r.documentos);
  if (!d) return { placa, estado: 'no_encontrado', mensaje: 'El RNDC no tiene registrado ese vehículo para su empresa' };
  const empresa = await empresaConRndc(empresaId);
  const campos = aplicarDatos(doc, sinRetrocederSoat(doc, datosVehiculoRndc(d)));
  marcarSincronizado(empresa, doc);
  await doc.save();
  return { placa, id: doc._id, estado: campos.length ? 'actualizado' : 'sin_cambios', campos,
    mensaje: campos.length ? `Actualizado: ${campos.join(', ')}` : 'Ya coincidía con el RNDC' };
}

// Vuelve a aplicar a un vehículo una respuesta del RNDC ya guardada (sin consultar de nuevo).
// Sirve para corregir datos tomados de un registro antiguo del historial de la placa.
export async function reaplicarConsultaVehiculo(empresaId, placa, respuestaXml, { guardar = true } = {}) {
  const doc = await Vehiculo.findOne({ empresa: empresaId, placa });
  if (!doc) return { placa, estado: 'no_registrado' };
  const r = interpretarConsulta(respuestaXml);
  const d = r.ok ? registroVigente(r.documentos) : null;
  if (!d) return { placa, estado: 'sin_datos' };
  const antes = { soat: doc.soat?.vence ? doc.soat.vence.toISOString().slice(0, 10) : '', tenedor: doc.tenedor?.numId || '' };
  const campos = aplicarDatos(doc, sinRetrocederSoat(doc, datosVehiculoRndc(d)));
  if (campos.length && guardar) { marcarSincronizado(await empresaConRndc(empresaId), doc); await doc.save(); }
  return { placa, estado: campos.length ? 'actualizado' : 'sin_cambios', campos, antes,
    despues: { soat: doc.soat?.vence ? doc.soat.vence.toISOString().slice(0, 10) : '', tenedor: doc.tenedor?.numId || '' } };
}

// ── Verificar antes de crear un vehículo o tercero ───────────────────────────
// 1) Si ya existe en la empresa, se devuelve (no se duplica).
// 2) Si no, y hay contraseña, se consulta el RNDC: si lo tiene, se crea con esos datos
//    (queda sincronizado) y se indican solo los campos que faltan.
// 3) Si tampoco está en el RNDC, es nuevo: el usuario completa el registro.
export async function verificarVehiculo(empresaId, usuarioId, { placa, clave }) {
  const empresa = await empresaConRndc(empresaId);
  const local = await Vehiculo.findOne({ empresa: empresaId, placa }).lean();
  if (local) return { origen: 'local', registro: local, faltantes: faltantesMaestro(empresa, 'vehiculo', local) };
  if (!clave) return { origen: 'nuevo', consultado: false };
  const r = await traerVehiculo(empresaId, clave, usuarioId, { placa });
  if (!r.ok) return { origen: 'nuevo', consultado: true, mensaje: r.mensaje };
  const registro = await Vehiculo.findOne({ empresa: empresaId, _id: r.id }).lean();
  return { origen: 'rndc', registro, faltantes: faltantesMaestro(empresa, 'vehiculo', registro) };
}

export async function verificarTercero(empresaId, usuarioId, { tipoId, numId, clave, roles = [] }) {
  const empresa = await empresaConRndc(empresaId);
  const local = await Tercero.findOne({ empresa: empresaId, tipoId, numId }).lean();
  if (local) return { origen: 'local', registro: local, faltantes: faltantesMaestro(empresa, 'tercero', local) };
  if (!clave) return { origen: 'nuevo', consultado: false };
  const r = await traerTercero(empresaId, clave, usuarioId, { tipoId, numId, roles });
  if (!r.ok || !r.guardados?.length) return { origen: 'nuevo', consultado: true, mensaje: r.mensaje || 'El RNDC no devolvió datos de ese tercero' };
  const registro = await Tercero.findOne({ empresa: empresaId, _id: r.guardados[0].id }).lean();
  return { origen: 'rndc', registro, faltantes: faltantesMaestro(empresa, 'tercero', registro), sedes: r.guardados.length };
}

export async function consultar(empresaId, clave, usuarioId, { que, filtros = {}, desde, hasta, confirmar = false, viaje = null, esperaMs }) {
  const def = CONSULTAS[que];
  if (!def) throw new ErrorHttp(400, 'Consulta no disponible');
  const empresa = await empresaConRndc(empresaId);
  const cred = credenciales(empresa, clave);
  const f = def.sinEmpresa ? {} : { NUMNITEMPRESATRANSPORTE: `${empresa.nit}${empresa.dv || ''}` };
  // En los números se respeta la marca del final (R100A y R100a son documentos distintos)
  for (const k of FILTROS[que]) if (txt(filtros[k])) f[k] = /^(CONSECUTIVOREMESA|NUMMANIFIESTOCARGA)$/.test(k) ? normalizarNumero(filtros[k]) : txt(filtros[k]).toUpperCase();
  const rango = desde && hasta ? { desde: desde.replace(/-/g, '/'), hasta: hasta.replace(/-/g, '/') } : {};
  if (Object.keys(f).length < (def.sinEmpresa ? 1 : 2) && !rango.desde) throw new ErrorHttp(400, 'Indique un filtro o un rango de fechas');
  const xml = xmlConsulta({ usuario: cred.usuario, clave: cred.clave, tipo: def.tipo, proceso: def.proceso, campos: def.campos, filtros: f, ...rango });
  const meta = { empresa: empresa._id, usuario: usuarioId, ambiente: empresa.rndc?.ambiente, tipo: def.tipo, proceso: def.proceso, referencia: `Consulta ${que}`, viaje, confirmar, esperaMs };
  const resp = await enviar(xml, meta);
  const r = resp.conectado ? interpretarConsulta(resp.texto) : { ok: false, mensaje: `No hubo conexión con el RNDC: ${resp.texto}`, documentos: [] };
  await registrarTransaccion(meta, xml, resp, { ok: r.ok, mensaje: r.mensaje || `${r.documentos.length} resultado(s)` });
  return { ...r, conectado: resp.conectado, duracionMs: resp.duracionMs, ambiente: meta.ambiente, url: resp.url, solicitud: ocultarClave(xml) };
}
