import { Injectable, computed, inject, signal } from '@angular/core';
import MiniSearch from 'minisearch';
import { Api } from './api.service';
import { Auth } from './auth.service';
import { CONOCIMIENTO, EntradaAsistente } from './data/asistente-conocimiento';
import { TemaAsistente } from './data/asistente-temas';
import { AccionAsistente, AlertasRndc, Charla, FRASES, PERMISOS_VIVO, Vivo, areas, charlaDe, quitarSaludo, respuestaViva, saludoPara, temaPorId, temasDe, vivoDe } from './asistente-conversacion';
import { P } from './modelos';
import { TarjetaAccion, TarjetaAsistente } from './asistente-tarjetas';

export interface AreaAsistente { titulo: string; tema: string; icono: string; ejemplos: string }

export interface MensajeAsistente {
  clave: string;
  pregunta: string;
  respuesta: string;                    // la misma respuesta en texto (lo que se guarda)
  entrada: EntradaAsistente | null;     // null: saludo, sin resultado, o una entrada que ya no existe o no le corresponde
  relacionadas: EntradaAsistente[];
  intro?: string;                       // frase con la que empieza una guía
  areas?: AreaAsistente[];              // «¿qué puedes hacer?»
  acciones?: AccionAsistente[];         // botones de los números del momento
  esperando?: boolean;
  boton?: { ruta: string; texto: string };   // página que sugiere Gemini (el servidor la valida)
  sugerencias?: string[];
  tarjetas?: TarjetaAsistente[];             // resultados reales, PDF y confirmaciones
  sinGuardar?: boolean;
}
// `guardar`: texto para el historial si es distinto; `marca`: identifica un tema para volver a ofrecer sus opciones
type Respuesta = Partial<Omit<MensajeAsistente, 'clave' | 'pregunta'>> & { respuesta: string; guardar?: string; marca?: string };

interface RespuestaIa { ia: boolean; guardado?: boolean; respuesta: string; rutaSugerida?: string; textoBoton?: string; sugerencias?: string[]; tarjetas?: TarjetaAsistente[] }

// ── Motor local: corre en el navegador. Responde lo inmediato (saludos, menú, números) y todo lo demás cuando Gemini no está disponible ──
const VACIAS = new Set(('a al algo ante aqui asi como con cual cuales cuando de del desde donde el ella ellos en entre era es esa ese eso esta estan estas este esto '
  + 'estos ha hacer haga hago han hasta hay la las le les lo los me mi mis muy nos o para pero por porque puedo puede que quien quiero necesito quisiera se ser si '
  + 'sobre son su sus tal te tengo tiene toca un una uno unos unas ver y ya yo favor ayuda ayudeme ayudame explique expliqueme digame saber ok').split(' '));
// Palabras del día a día → la que usa la plataforma
const EQUIVALE: Record<string, string> = { chofer: 'conductor', choferes: 'conductor', motorista: 'conductor', carro: 'vehiculo', carros: 'vehiculo', camion: 'vehiculo', camiones: 'vehiculo',
  mula: 'vehiculo', tractomula: 'vehiculo', furgon: 'vehiculo', turbo: 'vehiculo', tractocamion: 'vehiculo', camionero: 'conductor', camioneros: 'conductor', trailer: 'remolque',
  papel: 'documento', papeles: 'documento', tecnicomecanica: 'tecnomecanica', rtm: 'tecnomecanica', pase: 'licencia', devolver: 'anular', devolucion: 'anular', reversar: 'anular', billete: 'dinero', cel: 'celular', matricula: 'placa', clave: 'contrasena', password: 'contrasena', plata: 'dinero', sueldo: 'nomina', sueldos: 'nomina',
  mail: 'correo', email: 'correo', wasap: 'whatsapp', watsap: 'whatsapp', wpp: 'whatsapp', gps: 'rastreo', ministerio: 'rndc', antiguo: 'viejo', antiguos: 'viejo', nit: 'cedula',
  carne: 'carnet', carnes: 'carnet', borrar: 'eliminar', quitar: 'eliminar', agregar: 'crear', anadir: 'crear', adicionar: 'crear', arreglar: 'corregir', modificar: 'editar', mandar: 'enviar', bajar: 'descargar' };

export const sinTildes = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Raíz aproximada: «anular», «anulo», «anulado» y «anulación» son la misma
const raiz = (p: string) => {
  const r = p.replace(/(aciones|acion|iciones|icion|andolos|andolas|ando|iendo|arlos|arlas|arlo|arla|erlos|erlo|irlos|irlo|ados|adas|ado|ada|idos|idas|ido|ida|ar|er|ir|es|os|as|a|o|e|s)$/, '');
  return r.length >= 4 ? r : p;
};
const termino = (t: string) => {
  const p = sinTildes(t);
  if (VACIAS.has(p) || (p.length < 2 && !/\d/.test(p))) return null;
  return raiz(EQUIVALE[p] || p);
};
const palabras = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const indice = new MiniSearch<EntradaAsistente>({
  fields: ['titulo', 'preguntas', 'modulo', 'ubicacion', 'pasos'],
  extractField: (d, campo) => { const v = (d as any)[campo]; return Array.isArray(v) ? v.join(' ') : v; },
  tokenize: palabras,
  processTerm: termino,
});
indice.addAll(CONOCIMIENTO);
const porId = new Map(CONOCIMIENTO.map(e => [e.id, e]));

export interface Hallazgo { entrada: EntradaAsistente; puntos: number }

/** Entradas que responden la pregunta, de la más a la menos parecida (sin mirar permisos). */
export function buscarEntradas(pregunta: string): Hallazgo[] {
  const pedidas = new Set(palabras(pregunta).map(termino).filter(Boolean));
  if (!pedidas.size) return [];
  const frase = sinTildes(pregunta);
  return indice.search(pregunta, {
    fuzzy: t => (t.length > 4 ? 0.2 : false), prefix: t => t.length > 3,
    boost: { preguntas: 3, titulo: 3, modulo: 0.5, ubicacion: 0.4, pasos: 0.4 },
  }).map(r => {
    const entrada = porId.get(r['id'])!;
    const cubre = new Set(r.queryTerms).size / pedidas.size;   // cuánto de la pregunta reconoce
    const exacta = entrada.preguntas.some(p => frase.includes(sinTildes(p))) ? 1.6 : 1;
    // Con solo la mitad reconocida, que sea por una palabra igual y no por una parecida
    const segura = cubre > 0.5 || (cubre === 0.5 && r.terms.some(t => pedidas.has(t)));
    return { entrada, puntos: r.score * cubre * exacta, segura };
  }).filter(h => h.segura).sort((a, b) => b.puntos - a.puntos);
}

/** La respuesta en texto corrido (se guarda en el historial). */
export const enTexto = (e: EntradaAsistente) => `${e.titulo}\n${e.ubicacion}\n${e.pasos.map((p, i) => `${i + 1}. ${p}`).join('\n')}${e.nota ? `\n${e.nota}` : ''}`;

@Injectable({ providedIn: 'root' })
export class AsistenteService {
  private api = inject(Api);
  private auth = inject(Auth);

  readonly abierto = signal(false);
  readonly mensajes = signal<MensajeAsistente[]>([]);
  readonly cargando = signal(false);
  readonly errorHistorial = signal(false);
  private cargado = false;
  private n = 0;

  puede(e: EntradaAsistente) { return !e.permisoRequerido.length || this.auth.tiene(...e.permisoRequerido); }
  readonly disponibles = computed(() => { this.auth.usuario(); return CONOCIMIENTO.filter(e => this.puede(e)); });

  /** Cuatro preguntas para empezar: primero las de la página donde está el usuario. */
  sugeridas(ruta: string): EntradaAsistente[] {
    const conPregunta = this.disponibles().filter(e => e.sugerida);
    const aqui = conPregunta.filter(e => e.routerLink === ruta).slice(0, 2);
    return [...aqui, ...conPregunta.filter(e => !aqui.includes(e))].slice(0, 4);
  }

  async abrir() {
    this.abierto.set(true);
    if (this.cargado || this.cargando()) return;
    this.cargando.set(true); this.errorHistorial.set(false);
    try {
      const lista = await this.api.get<any[]>('/asistente/historial');
      const previos = lista.map((m): MensajeAsistente => {
        const e = porId.get(m.entradaId) || null; const base = { clave: m.id, pregunta: m.pregunta, respuesta: m.respuesta, entrada: null, relacionadas: [], boton: m.boton, sugerencias: m.sugerencias, tarjetas: m.tarjetas };
        const primera = m.respuesta.split('\n')[0];
        if (e) return this.puede(e) ? { ...base, entrada: e, intro: primera.endsWith(':') ? primera : undefined } : base;
        // Las opciones de un tema o de «¿qué puedes hacer?» se arman de nuevo con los permisos de hoy
        const t = String(m.entradaId || '').startsWith('tema-') ? temaPorId(m.entradaId.slice(5)) : null;
        if (t) return { ...base, relacionadas: this.guiasDe(t) };
        return m.entradaId === 'capacidades' ? { ...base, respuesta: primera, areas: this.areasDisponibles() } : base;
      });
      this.mensajes.update(actuales => [...previos, ...actuales]);   // lo que se preguntó mientras cargaba queda al final
      this.cargado = true;
    } catch { this.errorHistorial.set(true); } finally { this.cargando.set(false); }
  }
  cerrar() { this.abierto.set(false); }

  async preguntar(texto: string): Promise<void> {
    const pregunta = texto.replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!pregunta) return;
    const { saludo, resto } = quitarSaludo(pregunta);
    const nombre = this.nombre();
    const antes = saludo && resto ? `${saludoPara(saludo, nombre, new Date().getHours())} ` : '';   // «hola, ¿cómo anulo…?»: saluda y responde
    const charla = charlaDe(resto, saludo);
    // «Sí», «no» o «no me sirvió» dependen de lo que se venía hablando: los entiende mejor Gemini
    if (charla && !['afirma', 'niega', 'noSirvio'].includes(charla)) return this.conversar(pregunta, charla, saludo);
    const vivo = vivoDe(resto);
    if (vivo) return this.consultar(pregunta, vivo, antes);   // cifras exactas, sin pasar por el modelo

    const clave = this.agregar(pregunta, { respuesta: 'Escribiendo…', esperando: true });
    const r = await this.api.post<RespuestaIa>('/asistente/mensaje', { pregunta, tarjetas: true }).catch(() => null);
    if (!this.mensajes().some(m => m.clave === clave)) return;   // limpió la conversación mientras tanto
    if (r?.ia) {
      return this.mensajes.update(l => l.map(m => (m.clave === clave ? { ...m, esperando: false, respuesta: r.respuesta, sugerencias: r.sugerencias, tarjetas: r.tarjetas, sinGuardar: r.guardado === false,
        boton: r.rutaSugerida ? { ruta: r.rutaSugerida, texto: r.textoBoton || 'Ir a la página' } : undefined } : m)));
    }
    this.destino = clave;
    try { if (charla) this.conversar(pregunta, charla, saludo); else this.responderLocal(pregunta, resto, antes); } finally { this.destino = ''; }
  }

  private responderLocal(pregunta: string, resto: string, antes: string): void {
    const nombre = this.nombre();
    const { temas, soloTema } = temasDe(resto);
    if (soloTema && this.aclarar(pregunta, temas[0], antes)) return;

    const todos = buscarEntradas(resto || pregunta);
    const suyos = todos.filter(h => this.puede(h.entrada));
    // Lo que pide existe, pero no lo maneja su rol: se le dice, sin mostrarle los pasos
    if (todos.length && !this.puede(todos[0].entrada) && todos[0].puntos > (suyos[0]?.puntos ?? 0) * 1.5) {
      return this.responder(pregunta, { respuesta: `${antes}Eso es «${todos[0].entrada.titulo}», y tu usuario no tiene ese permiso. Pídeselo al administrador de tu empresa y con gusto te guío.`,
        relacionadas: suyos.filter(h => h.puntos > todos[0].puntos * 0.35).slice(0, 2).map(h => h.entrada) });
    }
    if (suyos.length) {
      const [mejor, ...otros] = suyos;
      return this.explicar(pregunta, mejor.entrada, antes, otros.filter(h => h.puntos > mejor.puntos * 0.35).slice(0, 3).map(h => h.entrada));
    }
    // Nombró algo de la plataforma aunque no se entienda qué quiere hacer: se le pregunta
    if (temas.some(t => this.aclarar(pregunta, t, antes))) return;
    this.responder(pregunta, { respuesta: antes + this.frase('fuera')(nombre), relacionadas: this.sugeridas('').slice(0, 3) });
  }

  /** Elegir una sugerencia o una respuesta relacionada: responde directo, sin buscar. */
  elegir(e: EntradaAsistente) { if (this.puede(e)) this.explicar(e.sugerida || e.titulo, e); }
  elegirArea(a: AreaAsistente) { const t = temaPorId(a.tema); if (t) this.aclarar(a.titulo, t); }
  /** «¿Cómo vamos hoy?» desde un botón. */
  verOperacion() { void this.consultar('¿Cómo vamos hoy?', 'general'); }

  // ── Conversación ──
  readonly puedeVivo = computed(() => { this.auth.usuario(); return this.auth.tiene(...PERMISOS_VIVO); });
  private nombre() {
    const n = (this.auth.usuario()?.nombre || '').trim().split(/\s+/)[0] || '';
    return n && n === n.toUpperCase() ? n[0] + n.slice(1).toLowerCase() : n;
  }
  // La siguiente frase de cada situación: empieza en cualquiera y nunca sale la misma dos veces seguidas
  private turnos: Partial<Record<keyof typeof FRASES, number>> = {};
  private frase<K extends keyof typeof FRASES>(k: K): (...a: string[]) => string {
    const l = FRASES[k] as ((...a: string[]) => string)[];
    const i = this.turnos[k] === undefined ? Math.floor(Math.random() * l.length) : (this.turnos[k]! + 1) % l.length;
    this.turnos[k] = i;
    return l[i];
  }
  private guiasDe(t: TemaAsistente) { return t.guias.map(id => porId.get(id)).filter((e): e is EntradaAsistente => !!e && this.puede(e)); }
  /** Áreas en las que se le puede guiar, con ejemplos de lo que sí tiene permitido. */
  areasDisponibles(): AreaAsistente[] {
    return areas.map(a => ({ ...a, ejemplos: this.guiasDe(temaPorId(a.tema)!).slice(0, 3).map(e => e.titulo).join(' · ') })).filter(a => a.ejemplos);
  }

  private conversar(pregunta: string, charla: Charla, saludo: string) {
    const nombre = this.nombre();
    const respuesta = this.frase(charla)(nombre, saludoPara(saludo, nombre, new Date().getHours()));
    if (charla === 'capacidades' || charla === 'identidad') {
      const l = this.areasDisponibles();
      return this.responder(pregunta, { respuesta, areas: l, guardar: `${respuesta}\n${l.map(a => `• ${a.titulo}`).join('\n')}`, marca: 'capacidades' });
    }
    if (charla === 'noSirvio') {
      const ultimo = this.mensajes().filter(m => !m.esperando).at(-1);
      return this.responder(pregunta, { respuesta, relacionadas: ultimo?.relacionadas.length ? ultimo.relacionadas : this.sugeridas('').slice(0, 3) });
    }
    this.responder(pregunta, { respuesta });
  }

  // Tema sin acción: pregunta qué necesita y muestra todas sus guías. Devuelve false si no hay nada que ofrecer.
  private aclarar(pregunta: string, t: TemaAsistente, antes = ''): boolean {
    const guias = this.guiasDe(t);
    if (guias.length === 1) { this.explicar(pregunta, guias[0], antes); return true; }
    if (!guias.length) {
      this.responder(pregunta, { respuesta: `${antes}Sobre ${t.nombre} tu usuario no tiene permisos. Pídeselos al administrador de tu empresa; mientras tanto, te puedo ayudar con esto:`, relacionadas: this.sugeridas('').slice(0, 3) });
      return true;
    }
    this.responder(pregunta, { respuesta: antes + this.frase('tema')(t.nombre), relacionadas: guias, marca: `tema-${t.id}` });
    return true;
  }

  private explicar(pregunta: string, e: EntradaAsistente, antes = '', relacionadas: EntradaAsistente[] = []) {
    const intro = antes + this.frase('pasos')();
    this.responder(pregunta, { respuesta: `${intro}\n${enTexto(e)}`, intro, entrada: e, relacionadas });
  }

  // Números del momento: el mismo dato del «Cupo RNDC» de Manifiestos
  private async consultar(pregunta: string, cual: Vivo, antes = '') {
    if (!this.puedeVivo()) {
      return this.responder(pregunta, { respuesta: `${antes}Esos números son del RNDC y tu usuario no tiene permiso para verlos. Pídeselo al administrador de tu empresa. Mientras tanto, te puedo ayudar con esto:`, relacionadas: this.sugeridas('').slice(0, 3) });
    }
    const clave = this.agregar(pregunta, { respuesta: antes + this.frase('revisando')(), esperando: true });
    let r: Respuesta;
    try {
      const { texto, acciones } = respuestaViva(cual, await this.api.get<AlertasRndc>('/rndc/alertas'), this.nombre(), this.auth.tiene(P.RNDC_OPERAR));
      r = { respuesta: antes + texto, acciones };
    } catch {
      r = { respuesta: `${antes}Uy, en este momento no pude consultar los números. Inténtalo otra vez en un ratico.` };
    }
    if (!this.mensajes().some(m => m.clave === clave)) return;   // limpió la conversación mientras tanto
    this.mensajes.update(l => l.map(m => (m.clave === clave ? { ...m, ...r, esperando: false } : m)));
    this.guardar(clave, pregunta, r);
  }

  // ── Envíos que se confirman en la tarjeta ──
  // El envío sigue en el servidor aunque se cierre el chat: aquí solo se consulta cómo va
  readonly acciones = signal<Record<string, TarjetaAccion>>({});
  private siguiendo = new Set<string>();
  private anotar(a: TarjetaAccion) { this.acciones.update(x => ({ ...x, [a.id]: a })); }
  async confirmarAccion(a: TarjetaAccion) { const r = await this.api.post<TarjetaAccion>(`/asistente/accion/${a.id}/confirmar`); this.anotar(r); this.seguirAccion(r); }
  async cancelarAccion(a: TarjetaAccion) { this.anotar(await this.api.post<TarjetaAccion>(`/asistente/accion/${a.id}/cancelar`)); }
  seguirAccion(a: TarjetaAccion, cada = 2000) {
    if (a.estado !== 'ejecutando' || this.siguiendo.has(a.id)) return;
    this.siguiendo.add(a.id);
    const mirar = async () => {
      const r = await this.api.get<TarjetaAccion>(`/asistente/accion/${a.id}`).catch(() => null);   // sin red: se vuelve a intentar
      if (r) this.anotar(r);
      if (r && r.estado !== 'ejecutando') this.siguiendo.delete(a.id); else if (this.auth.usuario()) setTimeout(mirar, cada); else this.siguiendo.delete(a.id);
    };
    setTimeout(mirar, cada);
  }
  /** Consultas para empezar, según lo que puede ver. */
  readonly consultas = computed(() => { this.auth.usuario(); return [...(this.auth.tiene(P.RNDC_OPERAR) ? ['¿Qué manifiestos faltan por enviar?', '¿Qué soportes internos hay por aprobar?'] : []), ...(this.auth.tiene(P.VIAJES_VER) ? ['Muéstrame los viajes de hoy'] : [])]; });

  descargarSinFactura() { return this.api.descargar('/rndc/facturas-remesa', { formato: 'xlsx', solo: 'todas' }, 'remesas_sin_factura.xlsx'); }

  private destino = '';
  private agregar(pregunta: string, { guardar: _g, marca: _m, ...r }: Respuesta) {
    if (this.destino) {   // reemplaza el «Escribiendo…» de esa pregunta
      const d = this.destino; this.mensajes.update(l => l.map(m => (m.clave === d ? { ...m, esperando: false, ...r } : m)));
      return d;
    }
    const clave = `local-${++this.n}`;
    this.mensajes.update(l => [...l, { clave, pregunta, entrada: null, relacionadas: [], ...r }]);
    return clave;
  }
  private responder(pregunta: string, r: Respuesta) { this.guardar(this.agregar(pregunta, r), pregunta, r); }
  private guardar(clave: string, pregunta: string, r: Respuesta) {
    void this.api.post('/asistente/mensaje', { pregunta, respuesta: (r.guardar || r.respuesta).slice(0, 2000), entradaId: r.entrada?.id || r.marca || '', ruta: r.entrada?.routerLink || '' })
      .catch(() => this.mensajes.update(l => l.map(m => (m.clave === clave ? { ...m, sinGuardar: true } : m))));
  }

  /** Empieza de nuevo. El servidor anota desde cuándo; no borra ningún registro. */
  async limpiar() {
    await this.api.post('/asistente/limpiar');
    this.mensajes.set([]); this.cargado = true; this.errorHistorial.set(false);
  }
}
