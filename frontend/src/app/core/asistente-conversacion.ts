import { P } from './modelos';
import { AREAS, TEMAS, TemaAsistente } from './data/asistente-temas';

// Lo que el asistente entiende antes de buscar en la guía: saludos, «¿qué puedes hacer?», temas sin acción («manifiesto») y
// preguntas por los números del momento. Todo son reglas propias que corren en el navegador; no se consulta ningún servicio externo.

export type Charla = 'saludo' | 'gracias' | 'chao' | 'capacidades' | 'identidad' | 'noSirvio' | 'afirma' | 'niega';
export type Vivo = 'general' | 'cupo' | 'vencidos' | 'sinFactura';
export const PERMISOS_VIVO: string[] = [P.RNDC_OPERAR, P.RNDC_CONSULTAR];   // los mismos de /rndc/alertas en el servidor

/** Sin tildes, signos ni letras repetidas («holaaa» → «hola»). */
export const normal = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/(\p{L})\1{2,}/gu, '$1').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const SALUDO = /^(hola+|holi|ola|ola buenas|hey|saludos|muy buen[oa]s (dias|tardes|noches)|buen([oa]s?)? (dias?|tardes?|noches?)|buenas|buenos)(?= |$)/;
// Solo cuentan como saludo si no hay nada más: «cómo está el cupo» es una pregunta
const CORTESIA = /^((que tal|que mas|que hubo|quiubo|como (estas?|te va|le va|vas|andas|amaneciste|amanecio|has estado)|todo bien|asistente|amig[oa]|compa(nero|nera)?|y|tu|hoy|por ahi)( |$))+$/;

/** Separa el saludo de lo que pide: «hola, cómo anulo un manifiesto» → saludó y pregunta por la anulación. */
export function quitarSaludo(pregunta: string) {
  let resto = normal(pregunta); let saludo = '';
  for (let m = SALUDO.exec(resto); m; m = SALUDO.exec(resto)) { if (saludo.length < m[0].length) saludo = m[0]; resto = resto.slice(m[0].length).trim(); }
  if (CORTESIA.test(resto)) { saludo ||= resto; resto = ''; }
  return { saludo, resto };
}

const CHAO = /^(ok |listo |bueno |gracias |muchas gracias )*(chao+|chau|adios|bye|hasta (luego|manana|pronto|la proxima)|nos vemos|feliz (dia|tarde|noche|fin de semana)|que descanses?|me voy|eso es todo|eso era todo)( .{0,20})?$/;
const GRACIAS = /^((muchas|muchisimas|mil|ok|okey|okay|vale|listo|lista|perfecto|gracias|super|excelente|genial|bueno|bien|muy|amable|entendido|entendi|dale|de una|claro|chevere|bacano|que|me sirvio|me quedo claro|por la ayuda|por todo|muchas gracias|a ti|a usted|asi es)( |$))+$/;
const NEGAR = /^(no|nada|nada mas|no gracias|no nada|no nada mas|por ahora no|ninguna?|ninguno de esos)( gracias)?$/;
const AFIRMAR = /^(si|si por favor|claro que si|por favor|sip|aja)$/;
const NO_SIRVIO = /^(no (me )?(sirve|sirvio|sirven|ayuda|ayudo|funciona|funciono|entiendo|entendi|era eso|es eso|es lo que busco)( nada| eso| bien)?|eso no( es| era)?|sigo sin entender|no me quedo claro|otra cosa)$/;
const IDENTIDAD = /^(y )?(quien eres|quien es usted|como te llamas|cual es tu nombre|(tu )?eres (un |una )?(robot|bot|humano|persona|ia|inteligencia artificial|maquina)( real| de verdad)?|con quien hablo|hablo con (un |una )?(robot|persona|humano)|eres real)$/;
const CAPACIDADES = [
  /^(el |las? |ver (el |las )?)?(menu|opciones|temas|ayuda|help|comandos|funciones|inicio)( principal| por favor)?$/, /^(necesito|quiero|dame|me das|una?|requiero|solicito)( una?| un poco de| de tu| tu)* (ayuda|mano|favor|consulta|pregunta|duda)( por favor)?$/,
  /^(ayudame|ayudeme|me ayudas?|me puedes? ayudar|puedes? ayudarme|tengo una (duda|pregunta|consulta)|tengo un problema|tengo dudas)( por favor| con algo| en algo)?$/,
  /^(y )?(tu )?que (mas )?(puedes|puede|sabes|sabe|haces|hace|ofreces|temas|cosas|opciones)( (hacer|responder|ayudarme|tu|usted|manejas|conoces|sabes|sabes hacer|puedes hacer|puedes responder|hay|tienes|me puedes ayudar|haces))*( por mi| aqui| hoy)?$/,
  /^(y )?(en|con) que (cosas )?(me )?(puedes?|podrias?|ayudas?|sirves?)( (ayudar|ayudarme|hacer|tu|usted))*( hoy| aqui)?$/, /^(y )?(como|para que) (me )?(funcionas?|sirves?|te uso|puedes? ayudar(me)?|ayudas|trabajas)( esto| tu| usted)?$/,
  /^que (te )?(puedo|se puede) (preguntar|preguntarte|hacer|consultar|pedir|pedirte)( aqui| contigo)?$/, /^(como )?(funciona|sirve) (esto|el asistente|este chat|la ayuda)$/];

export function charlaDe(resto: string, saludo: string): Charla | null {
  if (!resto) return saludo ? 'saludo' : null;
  if (CHAO.test(resto)) return 'chao';
  if (IDENTIDAD.test(resto)) return 'identidad';
  if (CAPACIDADES.some(r => r.test(resto))) return 'capacidades';
  if (NO_SIRVIO.test(resto)) return 'noSirvio';
  if (NEGAR.test(resto)) return 'niega';
  if (AFIRMAR.test(resto)) return 'afirma';
  if (GRACIAS.test(resto)) return 'gracias';
  return null;
}

// ── Números del momento ──
// «¿Cómo cumplo un manifiesto vencido?» pide la guía, no la cuenta
const PIDE_PASOS = /\b(como|donde|para) (?!(va|van|vamos|voy|vas|esta|estan|estamos|anda|andan|andamos|sigue|siguen)\b)|^(cumplir|anular|expedir|enviar|corregir|registrar|facturar|hacer|crear|exportar|descargar)\b/;
const GENERAL = /^(y |oye |dime |muestrame )*(como (vamos|estamos|andamos|voy|va todo|va eso|va (la |mi |el |nuestra )?(operacion|dia|cosa|empresa|trabajo|rndc)|van las cosas|esta (la |mi )?(operacion|empresa|rndc))|(el |un |dame (el |un )?)?(resumen|estado|informe)( (general|rapido|actual))?( (de|del) (hoy|dia|rndc|la operacion|mi operacion))?|(que |hay |tengo )*(alertas|pendientes?)( (hay|tengo))?( (del rndc|de hoy))?|que (tengo|hay|tenemos) (pendiente|por hacer|para hoy))( (hoy|ahora|en el rndc|con el rndc|en este momento))*$/;

// Una fecha, un número o «por enviar»: lo busca el servidor entre los viajes reales
const ES_CONSULTA = /\b(por|sin|de|falta|faltan) (enviar|expedir|aprobar)\b|\b(ayer|anteayer|antier|placa|conductor|soportes?)\b|\d{4,}|\b\d{1,2} de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b|\b(del?|para|este|esta) (hoy|semana|mes)\b/;
export function vivoDe(resto: string): Vivo | null {
  if (!resto || PIDE_PASOS.test(resto)) return null;
  if (GENERAL.test(resto)) return 'general';
  if (ES_CONSULTA.test(resto)) return null;   // pide unos viajes concretos, no la cuenta general
  if (/\bcupos?\b/.test(resto) && !/credito|vehiculo|tarjeta/.test(resto) || /\b(regla|limite|barra) del (20|veinte)\b|semaforo|porcentaje (del )?rndc/.test(resto)) return 'cupo';
  if (/\bman ?0?25\b/.test(resto) || (/\b(remesas?|manifiestos?|viajes?|cumplid[oa]s?)\b/.test(resto) && /\b(sin |faltan? (la |por )?|pendientes? (de|por) )(factura|facturas|facturar)\b/.test(resto))) return 'sinFactura';
  if (/\bmanifiestos?\b/.test(resto) && /\b(vencid\w*|atrasad\w*|pendientes?|por vencer(se)?|sin cumplir|por cumplir|se me vencen?|se vencen?)\b/.test(resto)
    && !/soat|licencia|mecanica|papeles|documento|factura|tuve|rechaz/.test(resto)) return 'vencidos';
  return null;
}

// ── Temas amplios ──
// Palabras que no dicen qué acción quiere. «hacer», «ver» o «dónde» sí la dicen y por eso no están
const RELLENO = new Set(('a al algo ante aqui con cual cuales de del el ella en entre es esa ese eso esta este esto estos estas ha hay la las le les lo los me mi mis muy nos o para pero por porque puedo puede '
  + 'que quiero necesito quisiera se ser si sobre son su sus te tengo tiene tienes un una uno unos unas y ya yo favor ayuda ayudame ayudeme ayudas informacion info duda dudas pregunta preguntas consulta problema problemas '
  + 'inconveniente lio tema temas cosa cosas saber hablar hablame hablemos dime digame cuentame explicame expliqueme explica va pasa paso con tu usted oye mira error errores raro mal todo gestion modulo parte').split(' '));

function distancia(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  let fila = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const nueva = [i];
    for (let j = 1; j <= b.length; j += 1) nueva[j] = Math.min(nueva[j - 1] + 1, fila[j] + 1, fila[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    fila = nueva;
  }
  return fila[b.length];
}
const palabraDeTema = new Map(TEMAS.flatMap(t => t.palabras.map(p => [normal(p), t] as const)));
function temaDePalabra(p: string): TemaAsistente | null {
  const igual = palabraDeTema.get(p) || palabraDeTema.get(p.replace(/s$/, '')) || palabraDeTema.get(p.replace(/es$/, ''));
  if (igual) return igual;
  // Errores de tecleo: «manifesto», «remeza», «veiculo»
  if (p.length >= 6) for (const [clave, t] of palabraDeTema) if (clave.length >= 6 && distancia(p, clave) <= 1) return t;
  return null;
}

/** Temas que nombra y si el mensaje no dice nada más (entonces falta preguntar qué quiere hacer). */
export function temasDe(resto: string): { temas: TemaAsistente[]; soloTema: boolean } {
  const frase = palabraDeTema.get(resto);
  if (frase) return { temas: [frase], soloTema: true };
  const temas = new Set<TemaAsistente>(); let otras = 0;
  for (const p of resto.split(' ').filter(Boolean)) {
    const t = temaDePalabra(p);
    if (t) temas.add(t); else if (!RELLENO.has(p)) otras += 1;
  }
  return { temas: [...temas], soloTema: temas.size === 1 && !otras };
}
export const temaPorId = (id: string) => TEMAS.find(t => t.id === id) || null;
export const areas = AREAS;

// ── Frases: varias por situación; el servicio las va rotando para no repetir la misma ──
const HORA = (h: number) => (h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches');
/** Devuelve el saludo que le dieron; si fue un «hola», según la hora. */
export function saludoPara(saludo: string, nombre: string, hora: number) {
  const s = /dia/.test(saludo) ? 'Buenos días' : /tarde/.test(saludo) ? 'Buenas tardes' : /noche/.test(saludo) ? 'Buenas noches' : /^hola|^ola|^holi/.test(saludo) ? 'Hola' : HORA(hora);
  return `¡${s}${nombre ? `, ${nombre}` : ''}!`;
}
const conNombre = (n: string) => (n ? `, ${n}` : '');
export const FRASES = {
  saludo: [
    (n: string, s: string) => `${s} Qué bueno verte por aquí. Cuéntame, ¿qué necesitas hacer hoy?`,
    (n: string, s: string) => `${s} Aquí estoy para darte una mano. ¿En qué andas hoy?`,
    (n: string, s: string) => `${s} ¿Cómo va ese día? Dime qué necesitas y lo vamos resolviendo.`,
    (n: string, s: string) => `${s} Listo para ayudarte. ¿Por dónde empezamos: viajes, manifiestos, vehículos o pagos?`,
  ],
  gracias: [
    (n: string) => `¡Con mucho gusto${conNombre(n)}! Si te sale otra duda, me escribes.`,
    () => '¡Para eso estoy! ¿Te ayudo con algo más?',
    (n: string) => `¡Listo${conNombre(n)}! Me alegra que te sirva. Aquí sigo por si necesitas otra cosa.`,
    () => '¡De una! Cualquier cosa que necesites de la plataforma, me dices.',
  ],
  chao: [
    (n: string) => `¡Chao${conNombre(n)}! Que te rinda el día.`,
    (n: string) => `¡Hasta luego${conNombre(n)}! Cuando me necesites, aquí me encuentras.`,
    () => '¡Nos vemos! Que todo salga bien con esos viajes.',
  ],
  niega: [() => 'Listo, sin problema. Aquí quedo por si necesitas algo.', (n: string) => `Vale${conNombre(n)}. Me escribes cuando quieras.`, () => 'Perfecto, quedo pendiente por si te sale algo más.'],
  afirma: [() => '¡Dale! Cuéntame qué necesitas hacer y te digo cómo.', () => 'Listo, dime con qué te ayudo.', () => '¡Claro! ¿Qué necesitas hacer exactamente?'],
  noSirvio: [
    () => 'Uy, qué pena que no fuera eso. Cuéntame con otras palabras qué necesitas, o mira si es algo de esto:',
    () => 'Entiendo, busquemos por otro lado. ¿Será algo de esto? Si no, dime qué estás tratando de hacer:',
    () => 'Gracias por decírmelo. Dime en qué pantalla estás o qué quieres lograr, o elige una de estas:',
  ],
  capacidades: [
    (n: string) => `¡Claro${conNombre(n)}! Soy tu asistente de Translogística del Sur y conozco paso a paso los procesos de la plataforma. También busco viajes, placas y conductores, te doy los PDF y te preparo envíos para que los confirmes. Con esto te puedo ayudar hoy; toca un área o escríbeme lo que necesitas:`,
    (n: string) => `Con gusto te cuento${conNombre(n)}. Soy el asistente de Translogística del Sur: me dices qué necesitas y te explico cómo se hace, o te busco el viaje, el manifiesto o la placa. Estas son las áreas en las que te puedo guiar:`,
    () => 'Soy tu asistente de Translogística del Sur. Me sé el paso a paso de la plataforma, consulto tus viajes y documentos, y te acompaño en lo que manejas tú. ¿Por dónde quieres empezar?',
  ],
  identidad: [
    (n: string) => `Soy el asistente de Translogística del Sur${conNombre(n)}: un programa de la plataforma, no una persona, pero me sé el paso a paso de lo que haces aquí. Mira en qué te puedo ayudar:`,
  ],
  tema: [
    (t: string) => `¡Con gusto! Sobre ${t}, ¿qué necesitas hacer exactamente?`,
    (t: string) => `¡Claro! Hablemos de ${t}. ¿Cuál de estas cosas necesitas?`,
    (t: string) => `Te ayudo con ${t}. Dime cuál de estas es, o cuéntame un poco más:`,
    (t: string) => `¡Listo! En ${t} te puedo guiar con todo esto. ¿Qué buscas?`,
  ],
  pasos: [
    () => '¡Claro! Para hacer eso sigue estos pasos:',
    () => 'Te explico rápido cómo hacerlo:',
    () => '¡Con gusto! Es así:',
    () => 'Listo, vamos paso a paso:',
    () => '¡De una! Esto es lo que hay que hacer:',
  ],
  fuera: [
    () => 'Mmm, eso sí se me escapa porque solo manejo temas de la plataforma, pero dime si buscas algo sobre viajes, manifiestos, vehículos o pagos y lo vemos de una.',
    (n: string) => `Ahí sí te quedo debiendo${conNombre(n)}: solo conozco lo de la plataforma. Si es algo de viajes, manifiestos, vehículos o pagos, cuéntame y lo miramos.`,
    () => 'Esa no me la sé, porque lo mío es la plataforma. ¿Te ayudo con algo de estas? También puedes contármelo con otras palabras:',
  ],
  revisando: [() => 'Dame un segundo, estoy mirando los números…', () => 'Ya te reviso cómo está eso…', () => 'Déjame consultarlo…'],
};

// ── Respuesta con los números del RNDC ──
type Nivel = 'verde' | 'amarillo' | 'rojo';
export interface AlertasRndc {
  expedidos: number; pendientes: number; vencidos: number; porVencer: number; porcentaje: number; cupo: number; limite: number; nivel: Nivel; dias: number; plazo: number;
  facturas?: { cumplidas: number; sinFactura: number; vencidas: number; porVencer: number; porcentaje: number; cupo: number; limite: number; nivel: Nivel; dias: number; plazo: number; propias?: number; consultado: string | null; error?: string };
}
export interface AccionAsistente { texto: string; ruta?: string; ver?: 'cupo' | 'vencidos' | 'porVencer' | 'sinFactura'; descarga?: boolean }

const num = (n: number) => n.toLocaleString('es-CO');
const n_ = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`;
const PEOR: Nivel[] = ['rojo', 'amarillo', 'verde'];
export const momento = (f: string | Date) => new Date(f).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });

/** Texto y botones con los números reales. `opera`: puede abrir Manifiestos; si no, solo descarga la lista de facturas. */
export function respuestaViva(cual: Vivo, a: AlertasRndc, nombre: string, opera: boolean, ahora = new Date()) {
  const f = a.facturas?.consultado ? a.facturas : null; const l: string[] = []; const acciones: AccionAsistente[] = [];
  const n = conNombre(nombre);
  const cupo = () => `Manifiestos sin cumplir a tiempo: ${num(a.porcentaje)} % de un máximo de ${a.limite} % (${num(a.vencidos)} de ${n_(a.cupo, 'cupo', 'cupos')}, con ${n_(a.expedidos, 'manifiesto expedido', 'manifiestos expedidos')} en ${a.dias} días).`;
  const plazo = () => (a.vencidos
    ? `Tienes ${n_(a.vencidos, 'manifiesto vencido', 'manifiestos vencidos')}, con más de ${a.plazo} días hábiles sin cumplir${a.porVencer ? `, y ${n_(a.porVencer, 'está', 'están')} por vencer` : ''}. En total hay ${num(a.pendientes)} sin cumplir.`
    : `No tienes manifiestos vencidos${a.porVencer ? `, pero ${n_(a.porVencer, 'vence', 'vencen')} en los próximos días` : ''}. ${a.pendientes ? `En total hay ${num(a.pendientes)} sin cumplir.` : 'Todo está cumplido.'}`);
  const facturas = () => (!f ? 'Las facturas de las remesas todavía no se han consultado en el RNDC.' : !f.sinFactura ? 'No hay remesas pendientes de factura.'
    : `Hay ${n_(f.sinFactura, 'remesa', 'remesas')} sin factura en el RNDC: ${n_(f.vencidas, 'ya está vencida', 'ya están vencidas')} y ${n_(f.porVencer, 'vence', 'vencen')} pronto. Eso da cerca del ${num(f.porcentaje)} % de un máximo de ${f.limite} % (MAN025).`);
  const nivel = PEOR.find(x => (cual !== 'sinFactura' && a.nivel === x) || (cual !== 'vencidos' && f?.nivel === x)) || 'verde';
  const cierre = nivel === 'rojo' ? 'Conviene resolverlo hoy, porque el RNDC puede frenar la expedición de manifiestos.' : nivel === 'amarillo' ? 'Vale la pena ponerse al día antes de llegar al límite.' : '';

  if (cual === 'vencidos') l.push(a.vencidos ? `Ya revisé${n}.` : `¡Buenas noticias${n}!`, plazo());
  else if (cual === 'sinFactura') l.push(`Ya revisé${n}.`, facturas());
  else {
    l.push(nivel === 'verde' ? `¡Vamos bien${n}! Así está el RNDC en este momento:` : nivel === 'amarillo' ? `Ojo${n}, vamos en precaución con el RNDC:` : `Atención${n}: hay riesgo de bloqueo en el RNDC.`);
    l.push(`• ${cual === 'cupo' ? cupo() : plazo()}`, `• ${facturas()}`);
  }
  if (cierre) l.push(cierre);
  if (cual !== 'vencidos' && f?.propias) l.push(`No cuento ${n_(f.propias, 'remesa propia', 'remesas propias')} de la empresa, que no ${f.propias === 1 ? 'lleva' : 'llevan'} factura.`);
  l.push(`Consultado el ${momento(ahora)}${cual !== 'vencidos' && f ? `; las facturas, con lo leído del RNDC el ${momento(f.consultado!)}` : ''}`);

  if (opera) {
    if (cual === 'cupo' || cual === 'general') acciones.push({ texto: 'Abrir el Cupo RNDC', ver: 'cupo' });
    if (cual !== 'sinFactura' && a.vencidos) acciones.push({ texto: `Ver los vencidos (${num(a.vencidos)})`, ver: 'vencidos' });
    if (cual !== 'sinFactura' && a.porVencer) acciones.push({ texto: `Ver los que están por vencer (${num(a.porVencer)})`, ver: 'porVencer' });
    if (cual !== 'vencidos' && f?.sinFactura) acciones.push({ texto: `Ver las remesas sin factura (${num(f.sinFactura)})`, ver: 'sinFactura' });
    for (const x of acciones) x.ruta = '/manifiestos';
  } else if (cual !== 'vencidos' && f?.sinFactura) acciones.push({ texto: `Descargar las remesas sin factura (${num(f.sinFactura)})`, descarga: true });
  return { texto: l.join('\n'), acciones };
}
