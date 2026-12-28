// Validación preventiva antes de expedir: estado de la placa en el RNA (proceso 48, tipo 6) y que el propietario y el
// tenedor del vehículo existan. Comprobado en el RNDC real el 28/12/2026:
//  - Solo responde en el servidor general (rndcws); el de consultas (plc) contesta RNDC33.
//  - Placa normal: ESTADOMATRICULA «.». Placa con omisiones en la matrícula inicial (el rechazo MAN078): «IRREGULAR»,
//    con FECHABLOQUEO (aaaammdd) y FECHADESBLOQUEO en «.».
//  - Placa que no existe: también responde ESTADOMATRICULA «.», pero sin clase, marca ni servicio.
//  - A veces contesta sin ningún registro para una placa que sí existe: eso es «sin respuesta», no «no existe».
import { Vehiculo, Tercero, Viaje } from '../../models/index.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { txt, hoyColombia } from '../../utils/texto.js';
import { contextoViaje, variablesRemesa } from './documentos.js';
import { cargarViaje, conAjustes, consultar, empresaConRndc, errorDeClave, faltantesMaestro, fechaRndc, comoTitular, nombreDe, variablesEnviadas } from './operaciones.js';

export const HORAS_VIGENCIA_RNA = 12;
export const DIAS_AVISO_VENCE = 15;
export const ESPERA_RNA_MS = 12000;       // es una ayuda antes de enviar: no se espera más por el RNDC
const DIA = 86400000;

const dato = (v) => { const t = txt(v); return /^\.*$/.test(t) ? '' : t; };       // el RNDC escribe «.» cuando no hay dato
const num = (v) => { const n = Number(dato(v).replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };
const fechaDe = (v) => {
  const t = dato(v); const m = /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : fechaRndc(t);
};
const dia = (d) => { const t = new Date(d).toISOString(); return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`; };

// Respuesta del proceso 48 → lo que se guarda en el vehículo
export function datosRna(d) {
  return {
    consultadoEn: new Date(), encontrado: !!(dato(d.clase) || dato(d.servicio) || dato(d.modalidad)),
    estadoMatricula: dato(d.estadomatricula).toUpperCase(), fechaBloqueo: fechaDe(d.fechabloqueo), fechaDesbloqueo: fechaDe(d.fechadesbloqueo),
    configuracion: dato(d.codconfiguracion), pbv: num(d.pbv), soatVence: fechaDe(d.fechavence_soat), rtmVence: fechaDe(d.fechavence_rtm),
    clase: dato(d.clase), servicio: dato(d.servicio), modalidad: dato(d.modalidad), ejes: num(d.numero_ejes),
    capacidad: num(d.capacidad_carga), fechaMatricula: fechaDe(d.fecha_matricula),
  };
}
export const rnaVigente = (rna) => !!rna?.consultadoEn && Date.now() - new Date(rna.consultadoEn).getTime() < HORAS_VIGENCIA_RNA * 3600000;

// Reglas de una placa. `descargue`: fecha pactada del descargue (la que compara el RNDC en MAN071 y MAN072).
// Un dato vencido (más de 12 horas) nunca bloquea: hay que volver a consultarlo. `ultimoDato` lo evalúa igual, solo para mostrarlo.
export function evaluarPlaca({ placa, rna, vehiculo = null, descargue, remolque = false, ultimoDato = false }) {
  const bloqueos = []; const avisos = []; let omisiones = false;
  const quien = `${remolque ? 'Remolque' : 'Placa'} ${placa}`;
  if (!rnaVigente(rna) && !(ultimoDato && rna?.consultadoEn)) return { bloqueos, avisos, omisiones };
  const grave = (codigo, texto, solucion) => (remolque ? avisos : bloqueos).push({ codigo, texto: `${quien}: ${texto}`, solucion });
  const avisar = (codigo, texto, solucion = '') => avisos.push({ codigo, texto: `${quien}: ${texto}`, solucion });
  // SOAT y técnico-mecánica: el RNDC puede tardar días en ver una renovación hecha en el RUNT. No bloquean, pero la persona
  // confirma que están vigentes antes de enviar (queda en la auditoría)
  const confirmar = (codigo, vence, texto) => avisos.push({ codigo, texto: `${quien}: ${texto}`, vence, confirmar: true,
    solucion: 'El RNDC puede tardar días en mostrar una renovación: compruébela en el RUNT y confírmela al expedir.' });
  if (!rna.encontrado) {
    grave('no_existe', 'no aparece en el Registro Nacional Automotor.', 'Revise que la placa esté bien escrita. Si es correcta, el propietario debe aclararla en el RUNT.');
    return { bloqueos, avisos, omisiones };
  }
  const estado = txt(rna.estadoMatricula);
  if (/CANCEL|INMOVILI|CHATARR|HURT|PERDIDA|PÉRDIDA|DESTRU|DESINTEGR/i.test(estado)) {
    grave('matricula', `la matrícula está en estado «${estado}» y el RNDC no la acepta (MAN077).`, 'Use otro vehículo o pida la corrección en el RUNT.');
  } else if ((/IRREGULAR/i.test(estado) || rna.fechaBloqueo) && !rna.fechaDesbloqueo) {
    omisiones = !remolque;
    avisar('omisiones', `tiene omisiones en la matrícula inicial${rna.fechaBloqueo ? ` desde el ${dia(rna.fechaBloqueo)}` : ''}. El RNDC rechaza el manifiesto (MAN078) mientras no se autorice.`,
      'Autorícela en el portal del RNDC, en «Autorizar vehículos», o aclárela con Reposición Vehicular del Ministerio.');
  } else if (estado && !/^(ACTIV|NORMAL|IRREGULAR)/i.test(estado)) avisar('estado', `la matrícula aparece en estado «${estado}».`, 'Confirme el estado en el RUNT antes de enviar.');
  // «Público» puede llegar con la tilde dañada
  if (rna.servicio && !/^P.{0,3}BLICO/i.test(rna.servicio)) avisar('servicio', `aparece de servicio ${rna.servicio.toLowerCase()}, no público: el RNDC puede rechazarla (MAN076).`, 'Confirme en el RUNT que es de servicio público de carga.');
  if (rna.modalidad && !/CARGA/i.test(rna.modalidad)) {
    if (/MIXT/i.test(rna.modalidad)) avisar('modalidad', 'es de modalidad mixta, no solo de carga.', 'Confirme que el RNDC la acepta para carga.');
    else avisar('modalidad', `aparece de modalidad ${rna.modalidad.toLowerCase()}, no de carga: el RNDC puede rechazarla.`, 'Confirme en el RUNT que es de servicio público de carga.');
  }
  if (!remolque) {
    const limite = new Date(descargue);
    const revisar = (codigo, nombre, vence, sin) => {
      if (!vence) { if (sin) avisar(codigo, `el RUNT no muestra la fecha del ${nombre}.`, 'Confírmela en el RUNT.'); return; }
      const f = new Date(vence);
      if (f < limite) return f;
      if (f.getTime() - limite.getTime() <= DIAS_AVISO_VENCE * DIA) avisar(codigo, `${nombre} vence el ${dia(f)}, cerca de la fecha de descargue.`);
      return undefined;
    };
    const soat = revisar('soat', 'SOAT', rna.soatVence, true);
    if (soat) {
      // El RNDC mira dos fechas: la del RUNT y la del vehículo registrado (MAN072: «ninguna de las dos fechas sirve»)
      const registrado = vehiculo?.rndc?.estado === 'enviado' && vehiculo.soat?.vence && new Date(vehiculo.soat.vence) >= limite;
      if (registrado) avisar('soat', `en el RUNT el SOAT vence el ${dia(soat)}, pero el vehículo tiene registrado uno hasta el ${dia(vehiculo.soat.vence)}.`, 'Si la póliza es nueva, el RUNT puede tardar unas 2 horas en mostrarla.');
      else confirmar('soat', soat, `según el RNA el SOAT vence el ${dia(soat)}, antes del descargue (${dia(limite)}).`);
    }
    const nuevo = rna.fechaMatricula && new Date(rna.fechaMatricula) > new Date(Date.UTC(limite.getUTCFullYear() - 2, limite.getUTCMonth(), limite.getUTCDate()));
    const rtm = revisar('rtm', 'revisión técnico-mecánica', rna.rtmVence, false);
    if (!nuevo && !rna.rtmVence) avisar('rtm', 'el RUNT no muestra la revisión técnico-mecánica.', 'Confírmela en el RUNT.');
    if (rtm && !nuevo) confirmar('rtm', rtm, `según el RNA la revisión técnico-mecánica vence el ${dia(rtm)}, antes del descargue (${dia(limite)}).`);
  }
  if (vehiculo && rna.configuracion && txt(vehiculo.configuracion) && txt(vehiculo.configuracion) !== rna.configuracion) {
    avisar('configuracion', `la configuración es ${rna.configuracion} en el RNA y ${vehiculo.configuracion} en la plataforma.`, 'Corríjala en Vehículos si el RNDC la rechaza (MAN075).');
  }
  if (vehiculo && rna.pbv && Number(vehiculo.pbv) > 0 && Number(vehiculo.pbv) !== rna.pbv) {
    avisar('pbv', `el PBV es ${rna.pbv} kg en el RNA y ${vehiculo.pbv} kg en la plataforma.`, 'Del PBV depende la retención FOPAT: corríjalo en Vehículos.');
  }
  return { bloqueos, avisos, omisiones };
}

// SOAT y técnico-mecánica que no alcanzan hasta el descargue según la última consulta guardada, aunque ya sea vieja.
// Es para la lista «Por enviar»; al abrir el viaje se consulta de nuevo.
export function vencidosUltimoDato({ rna, ...x }, hoy = hoyColombia()) {
  return evaluarPlaca({ ...x, rna, ultimoDato: true }).avisos.filter(b => b.confirmar)
    .map(b => ({ ...b, vencido: b.vence < new Date(hoy), consultadoEn: rna.consultadoEn }));
}

// Lo que la persona confirmó y guardó en el viaje: solo vale para la misma placa y las mismas fechas vencidas del RNA
function confirmacionDe(v, vencidos, omisiones) {
  const c = v.confirmacionRna?.placa === v.placa ? v.confirmacionRna : null;
  const papeles = !!c && vencidos.length > 0 && vencidos.every(x => c.papeles?.some(y => y.codigo === x.codigo && +new Date(y.vence) === +new Date(x.vence)));
  const autorizada = omisiones && !!c?.omisiones;
  return { papelesConfirmados: papeles, omisionesConfirmadas: autorizada,
    confirmado: papeles || autorizada ? { por: c.usuarioNombre || '', fecha: c.fecha, texto: papeles ? 'Confirmado RUNT' : 'Autorización confirmada' } : null };
}
// «Guardar cambios» con las casillas. `pre`: validación del viaje ya guardado. Una casilla que no se vio (undefined) no se toca.
// Devuelve lo que quedó para la auditoría, o null si no cambió nada.
export async function guardarConfirmacion(empresaId, v, pre, { papeles, omisiones }, usuario) {
  const antes = v.confirmacionRna?.placa === v.placa ? v.confirmacionRna : null;
  const plano = (l) => (l || []).map(x => ({ codigo: x.codigo, vence: new Date(x.vence).toISOString() }));
  const previo = { papeles: plano(antes?.papeles), omisiones: !!antes?.omisiones };
  const nuevo = { papeles: papeles === undefined ? previo.papeles : papeles ? plano(pre.vencidos) : [],
    omisiones: omisiones === undefined ? previo.omisiones : omisiones && pre.conOmisiones };
  if (JSON.stringify(previo) === JSON.stringify(nuevo)) return null;
  const queda = nuevo.papeles.length || nuevo.omisiones;
  await Viaje.updateOne({ empresa: empresaId, _id: v._id, placa: v.placa }, queda
    ? { $set: { confirmacionRna: { placa: v.placa, ...nuevo, usuario: usuario._id, usuarioNombre: usuario.nombre || '', fecha: new Date() } } } : { $unset: { confirmacionRna: 1 } });
  return { placa: v.placa, ...nuevo };
}

// Propietario y tenedor. El manifiesto no los lleva: solo son obligatorios para registrar el vehículo en el RNDC.
export function evaluarDuenos({ placa, vehiculo, personas }) {
  const bloqueos = []; const avisos = [];
  if (!vehiculo) return { bloqueos, avisos };
  const enRndc = vehiculo.rndc?.estado === 'enviado' || !!vehiculo.rndc?.verificadoEn;
  for (const p of personas.filter(x => ['Propietario', 'Tenedor'].includes(x.rol) && x.estado !== 'enviado')) {
    const que = { falta: 'no está registrado en el vehículo', no_registrado: `(${p.referencia}) no está creado en Conductores y terceros`,
      incompleto: `(${p.referencia}) tiene datos incompletos: ${(p.faltantes || []).map(f => f.etiqueta).join(', ')}` }[p.estado] || `(${p.referencia}) no está confirmado en el RNDC`;
    // «sin_enviar»: está completo y solo falta confirmarlo; no es un dato que falte, así que avisa y no bloquea
    const completo = p.estado === 'sin_enviar';
    (enRndc || completo ? avisos : bloqueos).push({ codigo: p.rol.toLowerCase(), rol: p.rol, texto: `${p.rol} de la placa ${placa} ${que}.`,
      solucion: enRndc ? 'El vehículo ya está en el RNDC, así que puede continuar.'
        : completo ? 'Sus datos están completos: regístrelo en el RNDC antes de registrar el vehículo.' : 'El vehículo todavía debe registrarse en el RNDC y sin este dato lo rechaza.' });
  }
  return { bloqueos, avisos };
}

function persona(empresa, rol, doc, id) {
  if (!doc) return { rol, estado: id?.numId ? 'no_registrado' : 'falta', referencia: id?.numId ? `${id.tipoId} ${id.numId}` : '', tipoId: id?.tipoId || '', numId: id?.numId || '' };
  const faltantes = faltantesMaestro(empresa, 'tercero', rol === 'Conductor' ? doc : comoTitular(doc));
  return { rol, id: doc._id, referencia: `${nombreDe(doc)} (${doc.tipoId} ${doc.numId})`, tipoId: doc.tipoId, numId: doc.numId,
    estado: doc.rndc?.estado === 'enviado' ? 'enviado' : faltantes.length ? 'incompleto' : 'sin_enviar', faltantes };
}
const idDe = (x) => ({ tipoId: txt(x?.tipoId), numId: txt(x?.numId) });

// Resumen con lo que ya está guardado: no consulta el RNDC. `consultadas`: respuestas recién traídas (placa → rna).
export async function prevalidacion(empresa, v, vehiculo, { consultadas = new Map(), sinRespuesta = [] } = {}) {
  const enviadas = v.remesa?.estado === 'aceptado' ? await variablesEnviadas(empresa._id, v._id, 3) : null;
  const vars = enviadas || Object.fromEntries(conAjustes(variablesRemesa(empresa, v, contextoViaje(empresa, v, vehiculo), ''), v.ajustesRndc?.remesa));
  const descargue = fechaRndc(vars.FECHACITAPACTADADESCARGUE) || hoyColombia();
  const remolque = v.remolque ? await Vehiculo.findOne({ empresa: empresa._id, placa: v.remolque }).lean() : null;
  const duenos = [['Propietario', idDe(vehiculo?.propietario)], ['Tenedor', idDe(vehiculo?.tenedor)]];
  const docs = await Tercero.find({ empresa: empresa._id, numId: { $in: duenos.map(([, x]) => x.numId).filter(Boolean) } }).lean();
  const buscar = (x) => { const suyos = docs.filter(d => d.numId === x.numId && d.tipoId === x.tipoId); return suyos.find(d => d.rndc?.estado === 'enviado') || suyos[0]; };
  const personas = [
    persona(empresa, 'Conductor', v.conductor),
    ...(v.titular && String(v.titular._id) !== String(v.conductor?._id) ? [persona(empresa, 'Titular', v.titular)] : []),
    ...(vehiculo ? duenos.map(([rol, x]) => persona(empresa, rol, x.numId ? buscar(x) : null, x)) : []),
  ];
  const placas = [{ rol: 'Vehículo', placa: v.placa, doc: vehiculo }, ...(v.remolque ? [{ rol: 'Remolque', placa: v.remolque, doc: remolque }] : [])].map(x => {
    const rna = consultadas.get(x.placa) || x.doc?.rna || null;
    const vigente = rnaVigente(rna);
    return { ...x, rna: rna?.consultadoEn ? rna : null, vigente, sinRespuesta: !vigente && sinRespuesta.includes(x.placa) };
  });
  const bloqueos = []; const avisos = []; let omisiones = false;
  for (const x of placas) {
    const r = evaluarPlaca({ placa: x.placa, rna: x.rna, vehiculo: x.doc, descargue, remolque: x.rol === 'Remolque' });
    bloqueos.push(...r.bloqueos); avisos.push(...r.avisos); omisiones ||= r.omisiones;
    if (x.sinRespuesta) avisos.push({ codigo: 'sin_respuesta', texto: `El RNDC no respondió la consulta de la placa ${x.placa}.`, solucion: 'Puede reconsultar o continuar sin esta validación.' });
  }
  const d = evaluarDuenos({ placa: v.placa, vehiculo, personas });
  bloqueos.push(...d.bloqueos); avisos.push(...d.avisos);
  const ultimo = { placa: v.placa, rna: placas[0].rna, vehiculo, descargue };
  const vencidos = vencidosUltimoDato(ultimo); const conOmisiones = evaluarPlaca({ ...ultimo, ultimoDato: true }).omisiones;
  return { descargue, placas: placas.map(({ doc, ...x }) => x), personas, bloqueos, avisos, omisiones, vencidos, conOmisiones, ...confirmacionDe(v, vencidos, conOmisiones),
    // Lo que la persona debe confirmar para poder enviar
    papeles: avisos.filter(a => a.confirmar).map(a => ({ codigo: a.codigo, vence: a.vence })),
    pendiente: placas.some(x => !x.vigente), sinRespuesta: placas.some(x => x.sinRespuesta) };
}

// Consulta una placa en el RNA (o usa la respuesta de las últimas 12 horas) y la guarda en el vehículo.
export async function consultarRna(empresaId, clave, usuarioId, placa, { forzar = false, viaje = null } = {}) {
  const doc = await Vehiculo.findOne({ empresa: empresaId, placa }).select('rna pbv').lean();
  if (!forzar && rnaVigente(doc?.rna)) return { rna: doc.rna, reciente: true };
  let r;
  try { r = await consultar(empresaId, clave, usuarioId, { que: 'rna', filtros: { PLACA: placa }, viaje, esperaMs: ESPERA_RNA_MS }); }
  catch (e) { if (e instanceof ErrorHttp) throw e; r = { ok: false, mensaje: e.message }; }
  const d = (r.documentos || []).find(x => txt(x.placa).toUpperCase() === placa);
  if (!r.ok || !d) return { rna: null, clave: !r.ok && errorDeClave(r.mensaje), mensaje: r.mensaje || 'El RNDC respondió sin datos' };
  const rna = datosRna(d);
  // El PBV vacío se completa con el del RNA: de él depende la retención FOPAT (MAN275 y MAN273). Uno ya escrito no se toca.
  const pbv = doc && rna.encontrado && rna.pbv && !(Number(doc.pbv) > 0) ? rna.pbv : null;
  if (doc) await Vehiculo.updateOne({ empresa: empresaId, _id: doc._id }, { $set: { rna, ...(pbv ? { pbv } : {}) } }, { timestamps: !!pbv });
  return { rna, pbv };
}

// Placa y remolque de un viaje ya cargado. Nunca lanza por lentitud o caída del RNDC: queda como «sin respuesta».
export async function validarAntesDeExpedir(empresa, v, vehiculo, clave, usuarioId, { forzar = false, consultarRndc = true } = {}) {
  const consultadas = new Map(); const sinRespuesta = []; let pbvCompletado = null; let errorClave = '';
  for (const placa of [v.placa, v.remolque].filter(Boolean)) {
    if (!consultarRndc || errorClave) { sinRespuesta.push(placa); continue; }
    const r = await consultarRna(empresa._id, clave, usuarioId, placa, { forzar, viaje: v._id });
    if (r.clave) errorClave = r.mensaje;
    if (!r.rna) { sinRespuesta.push(placa); continue; }
    consultadas.set(placa, r.rna);
    if (r.pbv && placa === v.placa) { pbvCompletado = r.pbv; if (vehiculo) vehiculo.pbv = r.pbv; }
  }
  return { ...await prevalidacion(empresa, v, vehiculo, { consultadas, sinRespuesta }), pbvCompletado, errorClave };
}

// Botón «Reconsultar RNA ahora» y consulta al abrir la ventana de expedir
export async function validarViaje(empresaId, viajeId, clave, usuarioId, { forzar = false } = {}) {
  const empresa = await empresaConRndc(empresaId);
  const { v, vehiculo } = await cargarViaje(empresaId, viajeId);
  const r = await validarAntesDeExpedir(empresa, v, vehiculo, clave, usuarioId, { forzar });
  if (r.errorClave) throw new ErrorHttp(400, `El RNDC no aceptó el usuario o la contraseña: ${r.errorClave}`);
  return r;
}
