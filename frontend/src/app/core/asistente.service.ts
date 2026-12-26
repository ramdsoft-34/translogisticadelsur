import { Injectable, computed, inject, signal } from '@angular/core';
import MiniSearch from 'minisearch';
import { Api } from './api.service';
import { Auth } from './auth.service';
import { CONOCIMIENTO, EntradaAsistente } from './data/asistente-conocimiento';

export interface MensajeAsistente {
  clave: string;
  pregunta: string;
  respuesta: string;                    // la misma respuesta en texto (lo que se guarda)
  entrada: EntradaAsistente | null;     // null: saludo, sin resultado, o una entrada que ya no existe o no le corresponde
  relacionadas: EntradaAsistente[];
  sinGuardar?: boolean;
}

// ── Búsqueda local: todo pasa en el navegador, sin servicios externos ──
const VACIAS = new Set(('a al algo ante aqui asi como con cual cuales cuando de del desde donde el ella ellos en entre era es esa ese eso esta estan estas este esto '
  + 'estos ha hacer haga hago han hasta hay la las le les lo los me mi mis muy nos o para pero por porque puedo puede que quien quiero necesito quisiera se ser si '
  + 'sobre son su sus tal te tengo tiene toca un una uno unos unas ver y ya yo favor ayuda ayudeme ayudame explique expliqueme digame saber ok').split(' '));
// Palabras del día a día → la que usa la plataforma
const EQUIVALE: Record<string, string> = { chofer: 'conductor', choferes: 'conductor', motorista: 'conductor', carro: 'vehiculo', carros: 'vehiculo', camion: 'vehiculo', camiones: 'vehiculo',
  mula: 'vehiculo', tractomula: 'vehiculo', furgon: 'vehiculo', turbo: 'vehiculo', matricula: 'placa', clave: 'contrasena', password: 'contrasena', plata: 'dinero', sueldo: 'nomina', sueldos: 'nomina',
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

const SALUDO = /^(hola|buen[oa]s?( d[ií]as| tardes| noches)?|qu[eé] tal|saludos)[\s!.,]*$/i;
const GRACIAS = /^(muchas |mil )?(gracias|listo|perfecto|ok|vale|bueno)[\s!.,]*(gracias)?[\s!.,]*$/i;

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
        const e = porId.get(m.entradaId) || null;
        return { clave: m.id, pregunta: m.pregunta, respuesta: m.respuesta, entrada: e && this.puede(e) ? e : null, relacionadas: [] };
      });
      this.mensajes.update(actuales => [...previos, ...actuales]);   // lo que se preguntó mientras cargaba queda al final
      this.cargado = true;
    } catch { this.errorHistorial.set(true); } finally { this.cargando.set(false); }
  }
  cerrar() { this.abierto.set(false); }

  preguntar(texto: string) {
    const pregunta = texto.replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!pregunta) return;
    if (SALUDO.test(pregunta)) return this.responder(pregunta, null, '¡Hola! Cuénteme qué necesita hacer y le digo dónde está y cómo se hace.');
    if (GRACIAS.test(pregunta)) return this.responder(pregunta, null, 'Con gusto. Aquí estoy si necesita algo más.');
    const todos = buscarEntradas(pregunta);
    const suyos = todos.filter(h => this.puede(h.entrada));
    // Lo que pide existe, pero no lo maneja su rol: se le dice, sin mostrarle los pasos
    if (todos.length && !this.puede(todos[0].entrada) && todos[0].puntos > (suyos[0]?.puntos ?? 0) * 1.5) {
      return this.responder(pregunta, null, `«${todos[0].entrada.titulo}» no está entre los permisos de su usuario. Pídaselo al administrador de su empresa.`,
        suyos.filter(h => h.puntos > todos[0].puntos * 0.35).slice(0, 2).map(h => h.entrada));
    }
    if (!suyos.length) {
      return this.responder(pregunta, null, 'No encontré esa respuesta. Pruebe con otras palabras, por ejemplo «anular manifiesto» o «crear conductor», o elija una de estas:', this.sugeridas('').slice(0, 3));
    }
    const [mejor, ...otros] = suyos;
    this.responder(pregunta, mejor.entrada, enTexto(mejor.entrada), otros.filter(h => h.puntos > mejor.puntos * 0.35).slice(0, 3).map(h => h.entrada));
  }

  /** Elegir una sugerencia o una respuesta relacionada: responde directo, sin buscar. */
  elegir(e: EntradaAsistente) { if (this.puede(e)) this.responder(e.sugerida || e.titulo, e, enTexto(e)); }

  private responder(pregunta: string, entrada: EntradaAsistente | null, respuesta: string, relacionadas: EntradaAsistente[] = []) {
    const clave = `local-${++this.n}`;
    this.mensajes.update(l => [...l, { clave, pregunta, respuesta, entrada, relacionadas }]);
    void this.api.post('/asistente/mensaje', { pregunta, respuesta, entradaId: entrada?.id || '', ruta: entrada?.routerLink || '' })
      .catch(() => this.mensajes.update(l => l.map(m => (m.clave === clave ? { ...m, sinGuardar: true } : m))));
  }

  /** Empieza de nuevo. El servidor anota desde cuándo; no borra ningún registro. */
  async limpiar() {
    await this.api.post('/asistente/limpiar');
    this.mensajes.set([]); this.cargado = true; this.errorHistorial.set(false);
  }
}
