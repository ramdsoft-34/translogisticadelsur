// Solicitudes del carnet: la oficina le pide un dato al conductor, o decide si le deja cambiar los suyos.
import { Component, OnDestroy, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { EnVivo } from '../core/en-vivo.service';
import { Confirmar } from './confirmar';
import { FechaHoraPipe } from './formato';
import { Icono } from './icono';
import { ListaServidor, conPausa } from './lista-servidor';
import { Modal } from './modal';
import { Paginador } from './paginador';

export interface Solicitud {
  id: string; conductor: string; nombre: string; cedula: string; origen: 'oficina' | 'conductor'; estado: string; campos: string[]; nombres: string[]; pregunta: string; mensaje: string; motivo: string;
  en: string; por: string; decidioPor: string; decididoEn: string | null; respuestaOficina: string; respondidaEn: string | null; respuesta: string; avisadoEn: string | null;
  cambios: { dato: string; antes: string; despues: string }[];
}
interface Lista { items: Solicitud[]; total: number; resumen: { resolver: number; esperando: number; respondidas: number } }
export const ESTADO_SOLICITUD: Record<string, [string, string]> = {
  pendiente: ['Por resolver', 'alerta'], abierta: ['Esperando al conductor', 'info'], respondida: ['Respondida', 'ok'], rechazada: ['No aprobada', 'error'], cancelada: ['Cerrada', 'info'],
};
const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Elegir qué datos pedir, con una pregunta libre y un mensaje. El conductor recibe una notificación. */
@Component({
  selector: 'app-pedir-datos-carnet',
  imports: [FormsModule, Modal, Icono],
  template: `
    <app-modal [titulo]="titulo()" [abierto]="conductores().length > 0" (cerrar)="cerrar.emit()">
      @if (conductores().length) {
        <form id="formPedir" class="pedir" (ngSubmit)="enviar()">
          @if (permiteFaltantes()) {
            <div class="opciones" role="radiogroup" aria-label="Qué pedir">
              <label class="opcion"><input type="radio" name="pm" value="falta" [(ngModel)]="modo" /><span><strong>Lo que le falte a cada uno para el carnet</strong><small>A quien ya tiene todo no se le pide nada.</small></span></label>
              <label class="opcion"><input type="radio" name="pm" value="elegir" [(ngModel)]="modo" /><span><strong>Datos que yo elija</strong><small>Sirve también para actualizar un dato que cambió.</small></span></label>
            </div>
          }
          @if (modo === 'elegir' || !permiteFaltantes()) {
            <fieldset><legend>¿Qué datos necesita?</legend>
              <div class="campos">@for (c of campos(); track c.k) { <label class="casilla"><input type="checkbox" [checked]="elegidos().has(c.k)" (change)="marcar(c.k)" />{{ nombre(c.nombre) }}</label> }</div></fieldset>
            <div class="campo"><label for="pd-pre">Otra cosa que quiera preguntarle (opcional)</label>
              <input id="pd-pre" name="pre" maxlength="200" [(ngModel)]="pregunta" placeholder="Ej.: ¿Cuál es su talla de camisa?" /></div>
            <div class="campo"><label for="pd-men">Mensaje para el conductor (opcional)</label>
              <input id="pd-men" name="men" maxlength="300" [(ngModel)]="mensaje" placeholder="Ej.: Lo necesitamos antes del viernes" /></div>
          }
          <div class="mensaje info">Le llega una notificación en SurTrack. Con el carnet ya hecho, el conductor solo puede cambiar lo que usted le pida aquí, y una sola vez.</div>
        </form>
      }
      <div pie class="acciones"><button type="button" (click)="cerrar.emit()">Cancelar</button>
        <button type="submit" form="formPedir" class="primario" [disabled]="ocupado() || (usaElegir() && !elegidos().size && !pregunta.trim())"><app-icono nombre="enviar" [tam]="16" />{{ ocupado() ? 'Enviando…' : 'Enviar solicitud' }}</button></div>
    </app-modal>`,
  styles: [`
    .pedir { display: grid; gap: 20px; } .opciones { display: grid; gap: 12px; }
    .opcion { display: flex; gap: 12px; align-items: flex-start; cursor: pointer; } .opcion input { margin: 3px 0 0; flex: none; } .opcion small { display: block; color: var(--gris-5); font-weight: 500; margin-top: 2px; }
    fieldset { border: 0; background: none; box-shadow: none; padding: 0; margin: 0; min-width: 0; } legend { font-weight: 700; font-size: 13px; margin: 0 0 10px; padding: 0; background: none; color: inherit; letter-spacing: 0; text-transform: none; }
    .campos { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px 16px; }
  `],
})
export class PedirDatosCarnet {
  private api = inject(Api); private avisos = inject(Avisos);
  readonly conductores = input<string[]>([]);
  readonly para = input('');                       // nombre, si es uno solo
  readonly permiteFaltantes = input(false);
  readonly inicial = input<{ campos: string[]; mensaje: string } | null>(null);
  readonly cerrar = output<void>(); readonly hecho = output<void>();
  readonly campos = signal<{ k: string; nombre: string }[]>([]); readonly elegidos = signal<Set<string>>(new Set()); readonly ocupado = signal(false);
  modo: 'falta' | 'elegir' = 'falta'; pregunta = ''; mensaje = '';
  readonly nombre = mayuscula;

  constructor() {
    effect(() => { if (!this.conductores().length) return; const i = this.inicial(); untracked(() => { this.modo = 'falta'; this.pregunta = ''; this.mensaje = i?.mensaje || ''; this.elegidos.set(new Set(i?.campos || [])); this.traer(); }); });
  }
  titulo() { const n = this.conductores().length; return `Pedir información a ${n === 1 ? this.para() || '1 conductor' : `${n} conductores`}`; }
  usaElegir() { return this.modo === 'elegir' || !this.permiteFaltantes(); }
  private async traer() { if (this.campos().length) return; try { this.campos.set(await this.api.get('/carnets/solicitudes/campos')); } catch (e) { this.avisos.error(e); } }
  marcar(k: string) { this.elegidos.update((s) => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n; }); }
  async enviar() {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      const r = this.usaElegir()
        ? await this.api.post<any>('/carnets/solicitudes', { conductores: this.conductores(), campos: [...this.elegidos()], pregunta: this.pregunta, mensaje: this.mensaje })
        : await this.api.post<any>('/carnets/solicitar', { conductores: this.conductores() });
      const l = [r.pedidos && `Solicitud enviada a ${r.pedidos === 1 ? '1 conductor' : `${r.pedidos} conductores`}`, r.recientes && `${r.recientes} ya ${r.recientes === 1 ? 'la tenía' : 'la tenían'}`, r.sinApp && `${r.sinApp} sin la app`, r.completos && `${r.completos} ya ${r.completos === 1 ? 'está completo' : 'están completos'}`].filter(Boolean);
      this.avisos.mostrar(`${l.join('. ')}.`, r.pedidos ? 'ok' : 'info', 7000);
      this.hecho.emit();
    } catch (e) { this.avisos.error(e); } finally { this.ocupado.set(false); }
  }
}

/** La oficina aprueba (todo o solo una parte) o dice por qué no. */
@Component({
  selector: 'app-decidir-cambio-carnet',
  imports: [FormsModule, Modal, FechaHoraPipe],
  template: `
    <app-modal titulo="Cambio que pide el conductor" [abierto]="!!solicitud()" (cerrar)="cerrar.emit()">
      @if (solicitud(); as s) {
        <form id="formDecidir" class="decidir" (ngSubmit)="decidir(true)">
          <p class="quien"><strong>{{ nombre() || s.nombre }}</strong> lo pidió el {{ s.en | fechaHora }}</p>
          <blockquote>{{ s.motivo }}</blockquote>
          <fieldset><legend>Marque lo que le deja cambiar</legend>
            @for (k of s.campos; track k; let i = $index) { <label class="casilla"><input type="checkbox" [checked]="elegidos().has(k)" (change)="marcar(k)" />{{ mayus(s.nombres[i]) }}</label> }</fieldset>
          <div class="campo"><label for="dc-res">Mensaje para el conductor (obligatorio si no lo aprueba)</label><input id="dc-res" name="res" maxlength="300" [(ngModel)]="respuesta" placeholder="Ej.: Traiga el certificado de la EPS a la oficina" /></div>
          <div class="mensaje info">Si lo aprueba, podrá cambiar solo lo marcado y una sola vez. Cuando lo envíe, regenere el carnet para que muestre el dato nuevo.</div>
        </form>
      }
      <div pie class="acciones"><button type="button" (click)="cerrar.emit()">Cancelar</button>
        <button type="button" (click)="decidir(false)" [disabled]="ocupado() || respuesta.trim().length < 5" [title]="respuesta.trim().length < 5 ? 'Escriba el mensaje con el motivo' : ''">No aprobar</button>
        <button type="submit" form="formDecidir" class="primario" [disabled]="ocupado() || !elegidos().size">{{ ocupado() ? 'Un momento…' : 'Aprobar' }}</button></div>
    </app-modal>`,
  styles: [`.decidir { display: grid; gap: 18px; } .quien { margin: 0; } blockquote { margin: 0; padding: 14px 16px; background: var(--gris-0); border: 1px solid var(--gris-2); border-radius: var(--radio-l); overflow-wrap: anywhere; }
    fieldset { border: 0; background: none; box-shadow: none; padding: 0; margin: 0; display: grid; gap: 8px; } legend { font-weight: 700; font-size: 13px; margin: 0 0 8px; padding: 0; background: none; color: inherit; letter-spacing: 0; text-transform: none; }`],
})
export class DecidirCambioCarnet {
  private api = inject(Api); private avisos = inject(Avisos);
  readonly solicitud = input<Solicitud | null>(null); readonly nombre = input('');
  readonly cerrar = output<void>(); readonly hecho = output<void>();
  readonly elegidos = signal<Set<string>>(new Set()); readonly ocupado = signal(false); respuesta = ''; readonly mayus = mayuscula;
  constructor() { effect(() => { const s = this.solicitud(); untracked(() => { this.respuesta = ''; this.elegidos.set(new Set(s?.campos || [])); }); }); }
  marcar(k: string) { this.elegidos.update((s) => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n; }); }
  async decidir(aprobar: boolean) {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    try {
      const r = await this.api.post<any>(`/carnets/solicitudes/${this.solicitud()!.id}/decidir`, { aprobar, respuesta: this.respuesta, ...(aprobar ? { campos: [...this.elegidos()] } : {}) });
      this.avisos.mostrar(`${aprobar ? 'Cambio aprobado' : 'Cambio no aprobado'}. ${r.avisado ? 'Ya se le avisó al conductor.' : 'El aviso le llega cuando vuelva la conexión con SurTrack.'}`, 'ok', 6000);
      this.hecho.emit();
    } catch (e) { this.avisos.error(e); } finally { this.ocupado.set(false); }
  }
}

/** La pestaña «Solicitudes»: lo que espera a la oficina, lo que espera al conductor y lo ya respondido. */
@Component({
  selector: 'app-solicitudes-carnet',
  imports: [FormsModule, Icono, Paginador, Confirmar, FechaHoraPipe, DecidirCambioCarnet],
  template: `
    <div class="barra">
      <div class="vistas" role="group" aria-label="Qué solicitudes ver">
        @for (v of vistas; track v[0]) { <button type="button" [class.activo]="vista() === v[0]" [attr.aria-pressed]="vista() === v[0]" (click)="ver(v[0])">{{ v[1] }}@if (cuenta(v[0]); as n) { <span class="num">{{ n }}</span> }</button> }
      </div>
      <div class="campo crece"><label class="oculto" for="sq">Buscar</label><input id="sq" type="search" placeholder="Nombre o cédula" [ngModel]="q()" (ngModelChange)="q.set($event); buscar()" autocomplete="off" /></div>
    </div>
    <div class="tabla-caja"><table>
      <thead><tr><th>Conductor</th><th>Datos</th><th>{{ vista() === 'respondidas' ? 'Qué cambió' : 'Detalle' }}</th><th>Estado</th><th></th></tr></thead>
      <tbody>
        @if (lista.cargando() && !lista.items().length) { @for (n of [1, 2, 3]; track n) { <tr><td colspan="5"><span class="esqueleto"></span></td></tr> } }
        @for (s of lista.items(); track s.id) {
          <tr>
            <td><button type="button" class="texto persona" (click)="abrir.emit(s.conductor)"><strong>{{ s.nombre }}</strong><small>C.C. {{ s.cedula }}</small></button></td>
            <td class="ancha">{{ mayus(s.nombres.join(', ')) }}@if (s.pregunta) { <small class="sub">«{{ s.pregunta }}»</small> }</td>
            <td class="ancha">
              @if (s.estado === 'respondida') {
                @for (c of s.cambios; track c.dato) { <div>{{ mayus(c.dato) }}: @if (c.antes) { <span class="sutil">{{ dia(c.antes) }} → </span> }<strong>{{ dia(c.despues) }}</strong></div> }
                @if (s.respuesta) { <div>Respuesta: <strong>{{ s.respuesta }}</strong></div> }
                @if (!s.cambios.length && !s.respuesta) { <span class="sutil">Envió los mismos datos que había</span> }
              } @else {
                @if (s.motivo) { <div>{{ s.motivo }}</div> } @if (s.mensaje) { <div>{{ s.mensaje }}</div> }
                @if (s.respuestaOficina) { <small class="sub">La oficina: {{ s.respuestaOficina }}</small> }
              }</td>
            <td><span class="chip {{ estados[s.estado]?.[1] }}">{{ estados[s.estado]?.[0] || s.estado }}</span>
              <small class="sub">{{ s.origen === 'oficina' ? 'Pidió ' + s.por : s.decidioPor ? 'Decidió ' + s.decidioPor : 'Lo pidió el conductor' }} · {{ (s.respondidaEn || s.decididoEn || s.en) | fechaHora }}</small></td>
            <td class="celda-acciones"><div class="acciones">
              @if (s.estado === 'pendiente') { <button type="button" class="pequeno primario" (click)="decidiendo.set(s)">Revisar</button> }
              @if (s.estado === 'abierta') {
                <button type="button" class="pequeno" (click)="recordar(s)" [disabled]="ocupado()">Recordarle</button>
                <button type="button" class="pequeno" confirmar="Clic otra vez para cerrarla" (confirmado)="cerrarla(s)" [disabled]="ocupado()">Cerrar</button> }
              @if (s.estado === 'respondida') { <button type="button" class="pequeno" (click)="abrir.emit(s.conductor)">Ver carnet</button> }
            </div></td>
          </tr>
        } @empty { @if (!lista.cargando()) { <tr><td colspan="5"><div class="vacio"><app-icono nombre="check" [tam]="22" /><strong>{{ q() ? 'Nadie con ese nombre o cédula' : vacios[vista()] }}</strong></div></td></tr> } }
      </tbody></table>
      <app-paginador [total]="lista.total()" [pagina]="lista.pagina()" [porPagina]="lista.porPagina()" [cargando]="lista.cambiando()" unidad="solicitudes" (cambio)="lista.ir($event)" />
    </div>
    <app-decidir-cambio-carnet [solicitud]="decidiendo()" (cerrar)="decidiendo.set(null)" (hecho)="decidiendo.set(null); lista.refrescar(); cambio.emit()" />`,
  styles: [`
    .barra { align-items: center; } .vistas { display: flex; flex-wrap: wrap; gap: 6px; } .vistas button.activo { border-color: var(--primario-borde); background: var(--primario-claro); }
    .num { margin-left: 4px; font-variant-numeric: tabular-nums; font-weight: 750; } .oculto { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .persona { display: grid; justify-items: start; gap: 0; text-align: left; min-height: 0; padding: 0; color: var(--gris-8); } .persona small, .sub { display: block; font-size: 12px; font-weight: 500; color: var(--gris-5); margin-top: 3px; }
    td { vertical-align: top; } .ancha { min-width: 180px; max-width: 340px; overflow-wrap: anywhere; white-space: normal; } .vacio { display: grid; justify-items: center; gap: 6px; }
  `],
})
export class SolicitudesCarnet implements OnDestroy {
  private api = inject(Api); private avisos = inject(Avisos);
  readonly abrir = output<string>(); readonly cambio = output<void>();
  readonly vistas: [string, string][] = [['resolver', 'Por resolver'], ['esperando', 'Esperando al conductor'], ['respondidas', 'Respondidas'], ['todas', 'Todas']];
  readonly vacios: Record<string, string> = { resolver: 'Nada por resolver: ningún conductor ha pedido cambios', esperando: 'Ningún conductor tiene solicitudes sin responder', respondidas: 'Todavía no hay solicitudes respondidas', todas: 'Todavía no hay solicitudes' };
  readonly estados = ESTADO_SOLICITUD; readonly mayus = mayuscula; readonly dia = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('/') : v;
  readonly vista = signal('resolver'); readonly q = signal(''); readonly resumen = signal<Lista['resumen'] | null>(null); readonly decidiendo = signal<Solicitud | null>(null); readonly ocupado = signal(false);
  readonly lista = new ListaServidor<Solicitud, Lista>({
    porPagina: 25,
    pedir: (p) => this.api.get<Lista>('/carnets/solicitudes', { vista: this.vista(), q: this.q().trim(), pagina: p.pagina, limite: p.limite }),
    alCargar: (r) => this.resumen.set(r.resumen), alError: (e) => this.avisos.error(e),
  });
  readonly buscar = conPausa(() => this.lista.recargar());
  constructor() { this.lista.recargar(); inject(EnVivo).al(['carnets'], () => { if (!this.ocupado()) this.lista.refrescar(); }); }
  ngOnDestroy() { this.buscar.cancelar(); }
  cuenta(v: string) { return v === 'resolver' || v === 'esperando' ? this.resumen()?.[v] || 0 : 0; }
  ver(v: string) { this.vista.set(v); this.lista.recargar(); }
  private async hacer(fn: () => Promise<unknown>, bien: string) { if (this.ocupado()) return; this.ocupado.set(true); try { await fn(); this.avisos.ok(bien); } catch (e) { this.avisos.error(e); } finally { this.ocupado.set(false); this.lista.refrescar(); this.cambio.emit(); } }
  recordar(s: Solicitud) { this.hacer(() => this.api.post(`/carnets/solicitudes/${s.id}/recordar`), 'Se le volvió a avisar al conductor'); }
  cerrarla(s: Solicitud) { this.hacer(() => this.api.post(`/carnets/solicitudes/${s.id}/cancelar`), 'Solicitud cerrada: el conductor ya no puede cambiar esos datos'); }
}
