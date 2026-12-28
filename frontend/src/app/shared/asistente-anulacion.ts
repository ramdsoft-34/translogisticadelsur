import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, mensajeError } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { Viaje } from '../core/modelos';
import { RndcClave } from '../core/rndc-clave.service';
import { Icono } from './icono';
import { Modal } from './modal';

export type Camino = 'reversar' | 'manifiesto' | 'todo';
export interface PasoAnulacion { documento: string; proceso: number; nombre: string; numero: string; estado: 'pendiente' | 'yaEstaba' | 'hecho' | 'fallo'; radicado: string; mensaje: string }
export interface EstadoAnulacion {
  numero: number; manifiesto: string; remesa: string; factura: string; bloqueo: string; avisos: string[];
  caminos: Record<Camino, PasoAnulacion[]>; tope: { mes: string; expedidos: number; porcentaje: number } | null;
}
interface ResultadoAnulacion { ok: boolean; pausa: boolean; pasos: PasoAnulacion[]; mensaje: string; estado: string }
export const TEXTO_TOPE = 'Tope de manifiestos anulados al mes (2026): 30 % hasta 499 expedidos, 20 % de 500 a 2.000 y 10 % con más de 2.000. Los reemplazos no cuentan.';

/** Une lo ya hecho con la respuesta del nuevo intento, en el mismo orden. */
export function unirPasos(previos: PasoAnulacion[], nuevos: PasoAnulacion[]): PasoAnulacion[] {
  const n = new Map(nuevos.map(p => [p.documento, p]));
  return [...previos.map(p => n.get(p.documento) ?? p), ...nuevos.filter(p => !previos.some(x => x.documento === p.documento))];
}

// Anula en el orden que exige el RNDC (29 → 28 → 32 → 9). Primero consulta qué está vigente; no envía nada hasta confirmar.
@Component({
  selector: 'app-asistente-anulacion',
  imports: [Modal, Icono, FormsModule],
  template: `
    <app-modal [titulo]="viaje() ? 'Anular en el RNDC · viaje ' + viaje()!.numero : ''" [abierto]="!!viaje()" (cerrar)="cerrar.emit()">
      @if (cargando()) {
        <p class="consulta" role="status"><app-icono nombre="buscar" [tam]="17" />Consultando en el RNDC qué está vigente. No se anula nada todavía.</p>
        <span class="esqueleto" style="height:190px"></span>
      } @else if (error() && !pasos().length) {
        <div class="mensaje error" role="alert">{{ error() }}</div>
      } @else if (estado(); as e) {
        @if (e.bloqueo) {
          <section class="bloqueo" role="alert"><span class="sello"><app-icono nombre="candado" [tam]="20" /></span><div><strong>Tiene factura electrónica: no se puede anular</strong><p>{{ e.bloqueo }}</p></div></section>
        } @else {
          @if (!iniciado()) {
            <h3 id="an-que">¿Qué necesita hacer?</h3>
            <div class="caminos" role="radiogroup" aria-labelledby="an-que">
              @for (c of opciones(); track c.id) {
                <label class="camino" [class.elegido]="camino() === c.id"><input type="radio" name="camino" [value]="c.id" [ngModel]="camino()" (ngModelChange)="camino.set($event)" />
                  <span><strong>{{ c.titulo }}</strong><small>{{ c.texto }}</small></span></label>
              }
            </div>
          }
          <ol class="pasos" aria-label="Pasos en el RNDC">
            @for (p of lista(); track p.documento; let i = $index) {
              <li [class]="p.estado" [class.enviando]="enviando() && p.estado === 'pendiente'">
                <span class="punto" aria-hidden="true">@switch (p.estado) { @case ('hecho') { <app-icono nombre="check" [tam]="15" /> } @case ('yaEstaba') { <app-icono nombre="check" [tam]="15" /> } @case ('fallo') { <app-icono nombre="x" [tam]="15" /> } @default { {{ i + 1 }} } }</span>
                <div><strong>{{ p.nombre }} {{ p.numero }}</strong><small>{{ detalle(p) }}</small></div>
                <span class="proceso">Proceso {{ p.proceso }}</span>
              </li>
            }
          </ol>
          @if (mensaje()) { <div class="mensaje" [class.error]="!terminado()" [class.ok]="terminado()" role="status">{{ mensaje() }}</div> }
          @if (!iniciado()) {
            @for (a of e.avisos; track a) { <div class="mensaje alerta">{{ a }}</div> }
            <div class="formulario motivos">
              @if (necesita('cumplido')) {
                <div class="campo"><label for="an-mc">Motivo del cumplido</label><select id="an-mc" [(ngModel)]="motivoCumplido"><option value="">Seleccione…</option>
                  @for (m of causales('motivoAnulacionCumplido'); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select></div>
              }
              @if (necesita('manifiesto')) {
                <div class="campo"><label for="an-mm">Motivo del manifiesto</label><select id="an-mm" [(ngModel)]="motivoManifiesto"><option value="">Seleccione…</option>
                  @for (m of causales('motivoAnulacionManifiesto'); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select>
                  @if (catalogos()?.motivosReemplazo?.includes(motivoManifiesto())) { <small>Es un reemplazo: no cuenta en el tope y el nuevo manifiesto llevará el número {{ e.manifiesto }}.</small> }</div>
              }
              @if (necesita('remesa')) {
                <div class="campo"><label for="an-mr">Motivo de la remesa</label><select id="an-mr" [(ngModel)]="motivoRemesa"><option value="">Seleccione…</option>
                  @for (m of causales('motivoAnulacionRemesa'); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select></div>
              }
              <div class="campo completo"><label for="an-ob">Explique por qué se anula</label><textarea id="an-ob" rows="2" maxlength="200" [(ngModel)]="observaciones"></textarea><small>Queda en el RNDC y en la auditoría.</small></div>
            </div>
            <div class="mensaje alerta">La anulación queda registrada en el RNDC y no se puede deshacer.
              @if (necesita('manifiesto') && e.tope; as t) { En {{ t.mes }} hay {{ t.expedidos }} {{ t.expedidos === 1 ? 'manifiesto' : 'manifiestos' }} en la plataforma: puede anular hasta el {{ t.porcentaje }} %, sin contar reemplazos. }</div>
          }
        }
      }
      <ng-container pie>
        <button type="button" (click)="cerrar.emit()">{{ iniciado() ? 'Cerrar' : 'Cancelar' }}</button>
        @if ((error() || mensaje()) && !terminado() && !enviando()) { <button type="button" (click)="consultar()"><app-icono nombre="buscar" [tam]="15" />Consultar de nuevo</button> }
        @if (estado() && !estado()!.bloqueo && !terminado() && lista().length) {
          <button type="button" class="peligro" (click)="ejecutar()" [disabled]="enviando() || !listo()">{{ enviando() ? 'Anulando en el RNDC…' : iniciado() ? 'Continuar desde aquí' : camino() === 'reversar' ? 'Reversar el cumplido' : 'Anular ' + lista().length + (lista().length === 1 ? ' documento' : ' documentos') }}</button>
        }
      </ng-container>
    </app-modal>`,
  styles: [`
    .consulta { display: flex; align-items: center; gap: 9px; margin: 0 0 14px; color: var(--gris-6); }
    .bloqueo { display: flex; gap: 14px; padding: 18px; border: 1px solid var(--rojo-borde); border-left: 4px solid var(--rojo); border-radius: var(--radio); background: var(--rojo-claro); color: var(--rojo-texto); }
    .bloqueo strong { font-size: 16px; } .bloqueo p { margin: 6px 0 0; line-height: 1.5; } .bloqueo .sello { flex: none; }
    .caminos { margin: 0 0 18px; display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px; }
    h3 { margin: 0 0 10px; font-size: 15.5px; }
    .camino { display: flex; gap: 11px; align-items: flex-start; padding: 14px 15px; border: 1px solid var(--gris-3); border-radius: var(--radio); background: var(--gris-0); cursor: pointer; transition: border-color var(--transicion), background var(--transicion); }
    .camino:hover { border-color: var(--primario-borde); } .camino:focus-within { box-shadow: var(--anillo); }
    .camino.elegido { border-color: var(--primario-borde); background: var(--primario-claro); }
    .camino input { margin-top: 3px; width: 17px; height: 17px; min-height: 0; flex: none; accent-color: var(--primario-borde); }
    .camino strong, .camino small { display: block; } .camino small { margin-top: 4px; color: var(--gris-6); font-size: 13px; line-height: 1.45; }
    .pasos { list-style: none; margin: 0 0 18px; padding: 6px 18px; border: 1px solid var(--gris-2); border-radius: var(--radio); background: var(--gris-0); }
    .pasos li { --tono: var(--gris-5); position: relative; display: flex; align-items: center; gap: 13px; padding: 12px 0; }
    .pasos li:not(:last-child)::after { content: ''; position: absolute; left: 14px; top: calc(50% + 15px); height: calc(100% - 30px); width: 2px; background: var(--gris-2); }
    .pasos li > div { flex: 1; min-width: 0; } .pasos strong, .pasos small { display: block; overflow-wrap: anywhere; } .pasos small { color: var(--gris-5); font-size: 12.5px; }
    .pasos .hecho, .pasos .yaEstaba { --tono: var(--verde); } .pasos .fallo { --tono: var(--rojo); } .pasos .fallo small { color: var(--rojo-texto); }
    .punto { display: grid; place-items: center; flex: none; width: 30px; height: 30px; border-radius: 50%; border: 2px solid var(--tono); color: var(--tono); background: var(--gris-0); font-weight: 750; font-size: 13px; }
    .hecho .punto, .yaEstaba .punto { background: var(--verde-claro); } .fallo .punto { background: var(--rojo-claro); }
    .enviando .punto { animation: pulso 1.2s ease-in-out infinite; } @keyframes pulso { 50% { opacity: .35; } }
    .proceso { flex: none; font-size: 12px; font-weight: 650; color: var(--gris-5); padding: 3px 9px; border-radius: 6px; background: var(--gris-15); }
    .motivos { margin-bottom: 14px; } .completo { grid-column: 1 / -1; } .mensaje { margin-bottom: 14px; }
    @media (max-width: 640px) { .pasos { padding: 4px 13px; } .proceso { display: none; } }
    @media (prefers-reduced-motion: reduce) { .enviando .punto { animation: none; } }
  `],
})
export class AsistenteAnulacion {
  readonly viaje = input<Viaje | null>(null);
  readonly catalogos = input<any>(null);
  readonly cerrar = output<void>();
  readonly cambio = output<void>();                   // algo cambió en el RNDC: la lista se vuelve a cargar
  private api = inject(Api);
  private avisos = inject(Avisos);
  private clave = inject(RndcClave);
  readonly estado = signal<EstadoAnulacion | null>(null);
  readonly cargando = signal(false);
  readonly enviando = signal(false);
  readonly error = signal('');
  readonly camino = signal<Camino>('reversar');
  readonly pasos = signal<PasoAnulacion[]>([]);       // resultado del envío
  readonly mensaje = signal('');
  readonly terminado = signal(false);
  readonly motivoCumplido = signal('');
  readonly motivoManifiesto = signal('');
  readonly motivoRemesa = signal('');
  readonly observaciones = signal('');

  readonly iniciado = computed(() => this.pasos().length > 0);
  readonly lista = computed(() => (this.iniciado() ? this.pasos() : this.estado()?.caminos[this.camino()] ?? []));
  readonly opciones = computed(() => {
    const c = this.estado()?.caminos; if (!c) return [];
    const o: { id: Camino; titulo: string; texto: string }[] = [];
    if (c.reversar.length) o.push({ id: 'reversar', titulo: 'Reversar solo el cumplido', texto: 'Para corregir el cumplido. El manifiesto y la remesa siguen vigentes y el viaje vuelve a Manifestados.' });
    if (c.manifiesto.some(p => p.documento === 'manifiesto')) o.push({ id: 'manifiesto', titulo: 'Anular hasta el manifiesto', texto: 'Para cambiar conductor, vehículo o titular. La remesa sigue vigente y se expide otro manifiesto.' });
    if (c.todo.some(p => p.documento === 'remesa')) o.push({ id: 'todo', titulo: 'Anular todo', texto: 'Para cambiar cantidad, peso, producto o municipio. Se anulan todos los documentos y se expiden de nuevo.' });
    return o;
  });
  readonly listo = computed(() => this.observaciones().trim().length >= 3 && (!this.necesita('cumplido') || !!this.motivoCumplido())
    && (!this.necesita('manifiesto') || !!this.motivoManifiesto()) && (!this.necesita('remesa') || !!this.motivoRemesa()));

  constructor() {
    effect(() => { const v = this.viaje(); untracked(() => {
      for (const s of [this.motivoCumplido, this.motivoManifiesto, this.motivoRemesa, this.observaciones]) s.set('');
      // Cada viaje empieza en la opción que menos anula
      this.camino.set('reversar'); this.estado.set(null); this.limpiar(); if (v) this.consultar();
    }); });
  }
  private limpiar() { this.pasos.set([]); this.mensaje.set(''); this.error.set(''); this.terminado.set(false); }

  /** ¿Ese documento todavía hay que enviarlo en el camino elegido? */
  necesita(doc: 'cumplido' | 'manifiesto' | 'remesa') { return this.lista().some(p => (p.estado === 'pendiente' || p.estado === 'fallo') && (doc === 'cumplido' ? p.documento.startsWith('cumplido') : p.documento === doc)); }
  causales(k: string) { return Object.entries<string>(this.catalogos()?.[k] ?? {}); }
  detalle(p: PasoAnulacion) {
    if (p.estado === 'fallo') return p.mensaje;
    if (p.estado === 'yaEstaba') return p.mensaje || 'Ya no está vigente en el RNDC: no se envía';
    if (p.estado === 'hecho') return p.radicado ? `Anulado · radicado ${p.radicado}` : p.mensaje || 'Anulado';
    return this.enviando() ? 'Enviando…' : this.iniciado() ? 'Sin enviar' : 'Vigente en el RNDC: se va a anular';
  }

  async consultar() {
    const v = this.viaje(); if (!v) return;
    this.limpiar(); this.cargando.set(true);
    try {
      const clave = await this.clave.obtener();
      if (!clave) { if (this.viaje() === v) this.cerrar.emit(); return; }
      const e = await this.api.post<EstadoAnulacion>(`/rndc/viajes/${v._id}/anulacion/estado`, { clave });
      if (this.viaje() !== v) return;
      this.estado.set(e);
      const o = this.opciones();
      if (!o.some(x => x.id === this.camino())) this.camino.set(o[0]?.id ?? 'todo');
      if (!o.length) this.error.set('En el RNDC no queda ningún documento vigente de este viaje.');
    } catch (e) { if (this.viaje() === v) { this.estado.set(null); this.error.set(await mensajeError(e)); } } finally { if (this.viaje() === v || !this.viaje()) this.cargando.set(false); }
  }

  async ejecutar() {
    const v = this.viaje(); if (!v || this.enviando() || !this.listo()) return;
    const clave = await this.clave.obtener(); if (!clave) return;
    const previos = this.lista();
    this.enviando.set(true); this.mensaje.set('');
    try {
      const r = await this.api.post<ResultadoAnulacion>(`/rndc/viajes/${v._id}/anulacion`, { clave, camino: this.camino(), motivoCumplido: this.motivoCumplido(),
        motivoManifiesto: this.motivoManifiesto(), motivoRemesa: this.motivoRemesa(), observaciones: this.observaciones().trim() });
      if (this.viaje() === v) {
        this.pasos.set(unirPasos(previos, r.pasos)); this.terminado.set(r.ok);
        this.mensaje.set(r.ok ? (this.camino() === 'reversar' ? 'Cumplido reversado. El viaje está otra vez en Manifestados.' : this.camino() === 'manifiesto' ? 'Manifiesto anulado. El viaje está en Anulados, listo para expedir otro.' : 'Todo quedó anulado. El viaje está en Anulados, listo para expedir de nuevo.')
          : r.pausa ? r.mensaje : `Se detuvo aquí. Lo anterior quedó guardado. ${r.mensaje}`);
      } else if (!r.ok) this.avisos.mostrar(r.mensaje, 'error');
    } catch (e) {
      // El servidor pudo alcanzar a enviar algo: se muestra el error y se pide consultar de nuevo
      if (this.viaje() === v) this.mensaje.set(await mensajeError(e)); else this.avisos.error(e);
    } finally { this.enviando.set(false); this.cambio.emit(); }
  }
}
