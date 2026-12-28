// Valores en dinero que quedaron en el RNDC para cada manifiesto: los de su expedición (proceso 4) y los de su cumplido
// (proceso 6: demoras, adicionales, descuentos, sobreanticipo y FOPAT final). Sirven para cruzarlos con el pago al conductor
// (services/gestion/cruceFinanciero.js). Solo consulta: nunca registra nada en el RNDC.
//
// Campos comprobados en el RNDC real el 28/12/2026. Se leen una vez por documento y se guardan en `viaje.valoresRndc`:
// la verificación automática (cada 4 horas) completa los que falten y «Leer del RNDC» trae los de un solo viaje.
import { Viaje } from '../../models/index.js';
import { ErrorHttp } from '../../middleware/auth.js';
import { conPrioridadBaja } from './limitador.js';
import { pedir, pedirConReintentos, RechazoClave, SinRespuesta } from './sincronizacion.js';

const DIA = 86400000; const COLOMBIA = 5 * 3600000;
const DIAS_TRAMO = 30; const MAX_INTENTOS = 3;
const txt = (v) => String(v ?? '').trim();
const n = (v) => Math.round(Number(txt(v).replace(',', '.')) || 0);
const dia = (f) => new Date(new Date(f).getTime() - COLOMBIA).toISOString().slice(0, 10);
const sumar = (iso, d) => new Date(Date.parse(iso) + d * DIA).toISOString().slice(0, 10);

const DOCS = {
  manifiesto: { que: 'valoresManifiesto', de: (v) => v.manifiesto, leer: (d) => ({ flete: n(d.valorfletepactadoviaje), anticipo: n(d.valoranticipomanifiesto),
    retefuente: n(d.retencionfuentemanifiesto), ica: n(d.retencionicamanifiestocarga), fopat: n(d.retencionfopat) }) },
  cumplido: { que: 'valoresCumplido', de: (v) => (v.estado === 'cumplido' ? v.cumplidoManifiesto : null), leer: (d) => ({ adicionalCargue: n(d.valoradicionalhorascargue),
    adicionalDescargue: n(d.valoradicionalhorasdescargue), adicionalFlete: n(d.valoradicionalflete), descuento: n(d.valordescuentoflete), sobreanticipo: n(d.valorsobreanticipo),
    fopat: n(d.retencionfopat), motivoAdicional: txt(d.motivovaloradicional), motivoDescuento: txt(d.motivovalordescuentomanifiesto) }) },
};

/** Valores guardados que corresponden al documento actual del viaje (si se reexpidió o se volvió a cumplir, los anteriores no sirven). */
export function valoresVigentes(v, cual) {
  const g = v.valoresRndc?.[cual]; const d = DOCS[cual].de(v);
  return g && d?.estado === 'aceptado' && g.numero === txt(v.manifiesto?.numero) && g.radicado === txt(d.radicado) ? g : null;
}
// El documento de ese número y radicado; si el radicado no aparece, el último registrado
function elegir(docs, numero, radicado) {
  const suyos = docs.filter(d => txt(d.nummanifiestocarga) === numero && txt(d.estado).toUpperCase() !== 'AN').sort((a, b) => Number(b.ingresoid) - Number(a.ingresoid));
  return suyos.find(d => txt(d.ingresoid) === radicado) || suyos[0] || null;
}
const armar = (cual, v, d) => ({ numero: txt(v.manifiesto.numero), radicado: txt(DOCS[cual].de(v).radicado), leidoEn: new Date(), ...DOCS[cual].leer(d) });
const CAMPOS = 'estado manifiesto cumplidoManifiesto valoresRndc';

function falta(v, cual, ahora) {
  const d = DOCS[cual].de(v);
  if (d?.estado !== 'aceptado' || !txt(v.manifiesto?.numero) || !d.fecha || valoresVigentes(v, cual)) return false;
  const i = v.valoresRndc?.intentos?.[cual];
  return !i || i.radicado !== txt(d.radicado) || (i.veces < MAX_INTENTOS && ahora - new Date(i.fecha) > DIA);
}

/** Completa los valores que falten, por tramos de fechas (dos consultas por mes de atraso; ninguna si está al día). */
export async function completarValores(empresa, clave, { ahora = new Date() } = {}) {
  const r = { manifiesto: 0, cumplido: 0, consultas: 0 };
  const lista = await Viaje.find({ empresa, 'manifiesto.estado': 'aceptado', estado: { $in: ['manifestado', 'cumplido'] } }).select(CAMPOS).lean();
  for (const cual of Object.keys(DOCS)) {
    let quedan = lista.filter(v => falta(v, cual, ahora)).sort((a, b) => new Date(DOCS[cual].de(a).fecha) - new Date(DOCS[cual].de(b).fecha));
    while (quedan.length) {
      // Un día de margen a cada lado: la fecha guardada puede ser la del envío y no la del radicado. El RNDC no incluye el día final.
      const primero = dia(DOCS[cual].de(quedan[0]).fecha); const hasta = sumar(primero, DIAS_TRAMO);
      const grupo = quedan.filter(v => dia(DOCS[cual].de(v).fecha) < hasta); quedan = quedan.filter(v => !grupo.includes(v));
      const docs = await conPrioridadBaja(() => pedirConReintentos(empresa, clave, null, { que: DOCS[cual].que, desde: sumar(primero, -1), hasta: sumar(hasta, 1) }));
      r.consultas += 1;
      const porNumero = new Map();
      for (const d of docs) { const k = txt(d.nummanifiestocarga); porNumero.set(k, [...(porNumero.get(k) || []), d]); }
      const cambios = grupo.map((v) => {
        const num = txt(v.manifiesto.numero); const rad = txt(DOCS[cual].de(v).radicado); const d = elegir(porNumero.get(num) || [], num, rad);
        const previo = v.valoresRndc?.intentos?.[cual];
        if (d) r[cual] += 1;
        return { updateOne: { filter: { empresa: v.empresa || empresa, _id: v._id, 'manifiesto.numero': v.manifiesto.numero },
          update: { $set: d ? { [`valoresRndc.${cual}`]: armar(cual, v, d) } : { [`valoresRndc.intentos.${cual}`]: { radicado: rad, veces: previo?.radicado === rad ? previo.veces + 1 : 1, fecha: ahora } } }, timestamps: false } };
      });
      await Viaje.bulkWrite(cambios, { ordered: false });
    }
  }
  return r;
}

/** Botón «Leer del RNDC»: los valores de un solo viaje. */
export async function leerValores(empresa, viajeId, clave, usuario) {
  const v = await Viaje.findOne({ empresa, _id: viajeId }).select(CAMPOS).lean();
  if (!v) throw new ErrorHttp(404, 'Viaje no encontrado');
  if (v.manifiesto?.estado !== 'aceptado') throw new ErrorHttp(409, 'El viaje no tiene un manifiesto aceptado');
  const set = {}; const num = txt(v.manifiesto.numero);
  try {
    for (const cual of Object.keys(DOCS)) {
      const doc = DOCS[cual].de(v); if (doc?.estado !== 'aceptado') continue;
      const d = elegir(await pedir(empresa, clave, usuario, { que: DOCS[cual].que, filtros: { NUMMANIFIESTOCARGA: num }, viaje: v._id }), num, txt(doc.radicado));
      if (d) set[`valoresRndc.${cual}`] = armar(cual, v, d);
    }
  } catch (e) {
    if (e instanceof RechazoClave) throw new ErrorHttp(400, e.message);
    if (e instanceof SinRespuesta) throw new ErrorHttp(502, `No se pudieron leer los valores: ${e.message}`);
    throw e;
  }
  if (Object.keys(set).length) await Viaje.updateOne({ empresa, _id: v._id, 'manifiesto.numero': v.manifiesto.numero }, { $set: set }, { timestamps: false });
  return { leidos: Object.keys(set).map(k => k.split('.')[1]) };
}
