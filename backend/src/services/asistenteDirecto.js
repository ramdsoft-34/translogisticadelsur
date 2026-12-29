// Consultas claras que se resuelven sin modelo: «quiero el manifiesto de … del 28 de diciembre», «viaje 2806», «¿dónde está TMV435?».
// Responde cuando Gemini no está disponible, y cubre el caso en que el modelo contestó sin consultar algo que era evidente.
// Solo actúa con señales fuertes (placa, documento, viaje, persona, fecha o estado). Si no las hay devuelve null.
import { fmtFechaIso, hoyColombia, quitarTildes, sumarDias, MESES } from '../utils/texto.js';
import { correr } from './asistenteHerramientas.js';

const plano = (s) => quitarTildes(String(s || '')).toLowerCase().replace(/[¿?¡!«»",;]/g, ' ').replace(/\s+/g, ' ').trim();
const iso = (d) => fmtFechaIso(d);
const EXPLICAR = /^(y |oye |hola )*(como |de que manera |que (es|significa|pasos)|para que |por ?que )|\b(como (se |puedo |hago|le hago)|pasos para)\b/;

/** Fechas dichas como habla la gente: hoy, ayer, 28 de diciembre, 28/12, esta semana, este mes. */
export function fechasDe(texto, hoy = hoyColombia()) {
  const t = plano(texto); const dia = (d) => ({ desde: iso(d), hasta: iso(d) });
  const exacta = (d, m, a) => {
    let f = new Date(Date.UTC(a || hoy.getUTCFullYear(), m, d)); if (f.getUTCDate() !== d) return null;
    if (!a && f - hoy > 60 * 86400000) f = new Date(Date.UTC(hoy.getUTCFullYear() - 1, m, d));   // en enero, «28 de diciembre» es el anterior
    return dia(f);
  };
  let m = new RegExp(`\\b(\\d{1,2}) (?:de )?(${MESES.join('|')})(?: (?:de |del )?(\\d{4}))?\\b`).exec(t);
  if (m) return exacta(+m[1], MESES.indexOf(m[2]), +m[3]);
  m = /\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b/.exec(t); if (m && +m[2] <= 12 && +m[2] > 0) return exacta(+m[1], +m[2] - 1, +m[3]);
  if (/\b(anteayer|antier)\b/.test(t)) return dia(sumarDias(hoy, -2));
  if (/\bayer\b/.test(t)) return dia(sumarDias(hoy, -1));
  if (/\b(hoy|ahorita)\b/.test(t)) return dia(hoy);
  if (/\besta semana\b/.test(t)) return { desde: iso(sumarDias(hoy, -((hoy.getUTCDay() + 6) % 7))), hasta: iso(hoy) };
  if (/\beste mes\b/.test(t)) return { desde: iso(new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1))), hasta: iso(hoy) };
  return null;
}

/** Qué está pidiendo, sin consultar nada todavía. `personas`: nombres de conductores reconocidos en el texto. */
export function entender(texto, personas = []) {
  const t = plano(texto); const a = {};
  let m = /\bviaje(?:s)? (?:n[°ºo.]* ?|numero |# ?)?(\d{1,6})\b/.exec(t); if (m) a.numero_viaje = +m[1];
  m = /\b((?:mc|rc|[mr])[- ]?\d{4,}[a-z]?)\b/.exec(t) || /\b(?:manifiesto|remesa|radicado|soporte)(?: interno)? (?:n[°ºo.]* ?|numero |# ?)?(\d{5,})\b/.exec(t); if (m) a.documento = m[1].replace(/[- ]/g, '').toUpperCase();
  m = /\b(?!rtm|man|gps|mc)([a-z]{3})[ -]?(\d{3}|\d{2}[a-z])\b/.exec(t); if (m) a.placa = (m[1] + m[2]).toUpperCase();
  if (personas[0]) a.conductor = personas[0].texto;
  const identifica = Object.keys(a).length > 0; const f = fechasDe(texto); if (f) Object.assign(a, f);
  const estado = /\bsoportes?\b/.test(t) && /\b(aprobar|aprobacion|aprueba|pendientes?|sin aprobar)\b/.test(t) ? 'soporte_por_aprobar' : /\b(sin|por|de|falta|faltan) (enviar|expedir)\b/.test(t) ? 'por_enviar'
    : /\banulad[oa]s?\b/.test(t) ? 'anulado' : /\bmanifestad[oa]s?\b/.test(t) ? 'manifestado' : /\bcumplid[oa]s\b/.test(t) ? 'cumplido' : /\bsoportes?( internos?)?\b/.test(t) ? 'soporte_interno' : '';
  const documento = /\bremesas?\b/.test(t) ? 'remesa' : /\bmanifiestos?\b/.test(t) ? 'manifiesto' : /\bsoportes?\b/.test(t) ? 'soporte' : '';
  const pdf = /\bpdf\b|\bdescarg|\bdocumentos?\b/.test(t) || (!!documento && /\b(quiero|necesito|da[md]\w*|dar\w*|pas[ae]\w*|mand[ae]\w*|envia\w*|muestr\w*|donde esta|en el chat|busca\w*)\b/.test(t));
  const nombraViajes = /\b(viajes?|manifiestos?|remesas?|soportes?)\b/.test(t);
  const ordena = !EXPLICAR.test(t);
  const accion = !ordena ? '' : /\breenvi\w*|\b(envia|manda)\w*\b.*\b(whatsapp|wasap|correo)\b/.test(t) ? 'reenviar' : (/\baprueb\w*/.test(t) || (/\baprobar\b/.test(t) && !/\b(que|cual(es)?|cuant[oa]s|hay|muestr\w*|por aprobar|de aprobar|sin aprobar)\b/.test(t))) && documento === 'soporte' ? 'aprobar'
    : /\b(expid\w*|expedir|envia\w*|manda\w*)\b.*\b(rndc|ministerio|viaje|manifiesto)\b/.test(t) && !pdfSolo(t) && (estado !== 'por_enviar' || a.numero_viaje) ? 'expedir' : '';   // «¿qué falta por enviar al RNDC?» pregunta, no ordena
  return { t, args: a, identifica, estado, documento, pdf, nombraViajes, ordena, accion, fecha: !!f, resumen: /\b(resumen|como va(mos)?)\b/.test(t) };
}
const pdfSolo = (t) => /\bpdf\b|\ben el chat\b|\benviame\b|\bmandame\b/.test(t);

const n = (x) => (x === 1 ? '1 viaje' : `${x} viajes`);
const NO_HAY = 'No encontré viajes con esos datos. Revisa el nombre, el número o la fecha y lo busco de nuevo.';
const NINGUNO = { por_enviar: 'No hay viajes por enviar al RNDC', soporte_por_aprobar: 'No hay soportes internos por aprobar' };
function decir(r, uno, varios) {
  if (r.sinPermiso) return `Tu usuario no tiene permiso para ${r.sinPermiso}. Pídeselo al administrador de tu empresa.`;
  if (r.falla) return '';
  if (r.aviso) return r.aviso;
  if (!r.tarjeta) return r.total === 0 ? (r.dato?.error || r.dato?.nota || NO_HAY) : r.dato?.error || '';
  return r.total === 1 ? uno(r) : varios(r);
}

/** `ultimas`: tarjetas de viajes que se mostraron en los últimos mensajes (la más reciente al final). */
export async function resolver({ c, pregunta, personas = [], anteriores = [], ultimas = [] }) {
  if (!c.empresa) return null;
  const e = entender(pregunta, personas);
  if (!e.ordena) return null;
  const listo = (r, respuesta) => (respuesta ? { respuesta, tarjetas: r.tarjeta ? [r.tarjeta] : [], sugerencias: [] } : null);
  const previo = ultimas.at(-1)?.filas?.[0]?.numero;

  if (e.accion && c.tarjetas) {
    const viaje = e.args.numero_viaje || (e.identifica ? 0 : previo);
    const plan = e.accion === 'aprobar' ? ['preparar_aprobacion', e.args.numero_viaje ? { viajes: [e.args.numero_viaje] } : {}]
      : !viaje ? null : e.accion === 'reenviar' ? ['preparar_reenvio', { viaje, canal: /\bcorreo\b/.test(e.t) ? 'correo' : 'whatsapp', para: /\bcliente\b/.test(e.t) ? 'cliente' : 'conductor' }] : ['preparar_envio_rndc', { viajes: [viaje] }];
    if (plan) {
      const r = await correr(...plan, c);
      return listo(r, r.tarjeta?.estado === 'imposible' ? 'Lo revisé y todavía no se puede enviar. Aquí está el motivo:' : decir(r, () => 'Lo revisé y está listo. Mira los datos y confirma: todavía no he enviado nada.', () => 'Los revisé. Mira los datos y confirma: todavía no he enviado nada.'));
    }
  }
  if (e.args.placa && !e.documento && (/\b(donde|ubicacion|gps|soat|tecnomecanica|rtm|propietario|tenedor|dueno|vehiculo|carro|camion)\b/.test(e.t) || !e.nombraViajes)) {
    const r = await correr('consultar_vehiculo_gps', { placa: e.args.placa }, c);
    return listo(r, r.total === 0 ? 'Esa placa no está registrada en la empresa ni tiene viajes.' : decir(r, () => `Esto es lo que tengo de ${e.args.placa}:`));
  }
  if (e.args.conductor && !e.nombraViajes && !e.fecha) {
    const r = await correr('buscar_tercero_conductor', { nombre: e.args.conductor }, c);
    return listo(r, decir(r, () => 'Aquí está su ficha:', (x) => `Encontré ${x.total} personas con ese nombre:`));
  }
  let args = { ...e.args }; let hay = e.identifica || (e.nombraViajes && (e.fecha || !!e.estado) && !/\b(vencid|cumplir|factura)/.test(e.t));
  // «¿Me lo puedes dar en el chat?»: se refiere a lo último que se venía hablando
  if (!hay && e.pdf && /\b(chat|pdf|da[md]\w*|dar\w*|pas\w*|descarg\w*)\b/.test(e.t)) {
    if (previo) { args = { numero_viaje: previo }; hay = true; }
    else for (const p of [...anteriores].reverse().slice(0, 3)) { const x = entender(p.pregunta, p.personas); if (x.identifica) { args = x.args; hay = true; break; } }
  }
  if (!hay) return null;
  const docs = e.estado !== 'por_enviar' && (e.pdf || (!!e.documento && !!e.args.documento));   // lo que falta por enviar todavía no tiene PDF
  if (e.estado && e.nombraViajes && !(e.estado === 'soporte_interno' && e.identifica)) args.estado = e.estado;
  const r = await correr(docs && !args.estado ? 'obtener_documentos_viaje' : 'buscar_operaciones', { ...args, ...(docs ? { tipo: e.documento || 'todos' } : {}) }, c);
  if (r.total === 0) return listo(r, !e.identifica && NINGUNO[args.estado] ? `${NINGUNO[args.estado]}${e.fecha ? ' en esa fecha' : ''}.` : NO_HAY);
  const con = (r.tarjeta?.filas || []).some((f) => f.pdfs.length);
  return listo(r, decir(r, (x) => (docs ? (con ? 'Aquí lo tienes:' : `Encontré el viaje ${x.tarjeta.filas[0].numero}, pero ese documento todavía no está expedido.`) : 'Lo encontré:'), (x) => `Encontré ${n(x.total)}${x.total > x.tarjeta.filas.length ? `. Estos son los ${x.tarjeta.filas.length} más recientes` : ''}:`));
}
