import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, mensajeError } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { Viaje } from '../core/modelos';
import { RndcClave } from '../core/rndc-clave.service';
import { Icono } from './icono';
import { Modal } from './modal';

export type Cambio = 'citaCargue' | 'citaDescargue' | 'sedeDescargue' | 'otro';
interface Cita { fecha: string; hora: string }
interface Sede { id: string; numId: string; sede: string; nombre: string; nombreSede: string; direccion: string; actual: boolean }
export interface DatosCorreccion {
  numero: number; remesa: string; manifiesto: string; citaCargue: Cita; citaDescargue: Cita; sedes: Sede[]; motivos: Record<string, string>;
  historial: { fecha: string; cambio: Cambio; antes: string; despues: string; radicado: string }[];
}
const NOMBRES: Record<Cambio, string> = { citaCargue: 'Cita de cargue', citaDescargue: 'Cita de descargue', sedeDescargue: 'Sede de descargue', otro: 'Otro dato' };

/** Primer problema de la nueva cita, para avisar mientras se escribe. El servidor la vuelve a revisar contra el RNDC. */
export function problemaCita(cambio: Cambio, fecha: string, hora: string, ahora = Date.now()): string {
  const f = new Date(`${fecha}T${hora}:00-05:00`).getTime();
  if (!fecha || !hora || Number.isNaN(f)) return '';
  if (f - ahora <= 3600e3) return 'La nueva cita debe quedar a más de 1 hora de este momento.';
  if (cambio === 'citaDescargue' && f - ahora > 24 * 3600e3) return 'El RNDC solo deja mover la cita de descargue a las próximas 24 horas.';
  return '';
}

// Corrige la remesa sin anularla (proceso 38): solo las citas y la sede de descargue del mismo municipio.
@Component({
  selector: 'app-corregir-remesa',
  imports: [Modal, Icono, FormsModule, DatePipe],
  template: `
    <app-modal [titulo]="'Corregir remesa' + (viaje() ? ' ' + viaje()!.remesa.numero : '')" [abierto]="!!viaje()" (cerrar)="cerrar.emit()">
      @if (datos(); as d) {
        <p class="intro">Viaje {{ d.numero }}, manifiesto {{ d.manifiesto }}. Se corrige en el RNDC sin anular ni cambiar números.</p>
        <h3 id="co-que">¿Qué va a corregir?</h3>
        <div class="cambios" role="radiogroup" aria-labelledby="co-que">
          @for (o of opciones(); track o.id) {
            <label class="cambio" [class.elegido]="cambio() === o.id"><input type="radio" name="cambio" [value]="o.id" [ngModel]="cambio()" (ngModelChange)="elegir($event)" />
              <span><strong><app-icono [nombre]="o.icono" [tam]="16" />{{ o.titulo }}</strong><small>{{ o.actual }}</small></span></label>
          }
        </div>
        @switch (cambio()) {
          @case ('otro') {
            <section class="guia" role="note"><h3>El RNDC no deja corregir ese dato</h3>
              <ul><li><strong>Llegó menos (o más) carga de la reportada:</strong> no hay que corregir la remesa. Escriba la cantidad entregada al cumplir el viaje.</li>
                <li><strong>La cantidad, el peso, el producto, la sede de cargue o el municipio quedaron mal:</strong> hay que anular el manifiesto y la remesa y expedirlos de nuevo.</li></ul>
              <button type="button" class="peligro" (click)="anular.emit(viaje()!)">Abrir el asistente de anulación</button></section>
          }
          @case ('sedeDescargue') {
            @if (sedesNuevas().length) {
              <div class="campo"><label for="co-sede">Nueva sede de descargue</label><select id="co-sede" [(ngModel)]="sede"><option value="">Seleccione…</option>
                @for (s of sedesNuevas(); track s.id) { <option [value]="s.id">{{ s.nombre }} · sede {{ s.sede }}{{ s.nombreSede ? ' ' + s.nombreSede : '' }}{{ s.direccion ? ' · ' + s.direccion : '' }}</option> }</select>
                <small>Solo salen las sedes registradas en el mismo municipio. Para otro municipio hay que anular la remesa.</small></div>
            } @else { <div class="mensaje alerta">No hay otra sede registrada en ese municipio. Regístrela primero en Conductores y terceros y envíela al RNDC.</div> }
          }
          @default {
            <div class="formulario cita">
              <div class="campo"><label for="co-fecha">Nueva fecha</label><input id="co-fecha" type="date" [(ngModel)]="fecha" /></div>
              <div class="campo"><label for="co-hora">Nueva hora</label><input id="co-hora" type="time" [(ngModel)]="hora" /></div>
              <div class="campo motivo"><label for="co-motivo">¿Quién incumplió la cita?</label><select id="co-motivo" [(ngModel)]="motivo"><option value="">Seleccione…</option>
                @for (m of motivos(); track m[0]) { <option [value]="m[0]">{{ m[1] }}</option> }</select>
                @if (motivo()) { <small>{{ motivo() === '1' ? 'Los tiempos se siguen contando desde la cita original.' : 'Los tiempos se cuentan desde la nueva cita.' }}</small> }</div>
            </div>
            @if (problema()) { <div class="mensaje alerta" role="status">{{ problema() }}</div> }
          }
        }
        @if (error()) { <div class="mensaje error" role="alert">{{ error() }}</div> }
        @if (d.historial.length) {
          <section class="historial"><h3>Correcciones anteriores</h3><ul>@for (h of d.historial; track h.fecha) {
            <li><strong>{{ nombres[h.cambio] }}</strong><span>{{ h.antes }} → {{ h.despues }}</span><small>{{ h.fecha | date: 'dd/MM/yyyy h:mm a' }}{{ h.radicado ? ' · radicado ' + h.radicado : '' }}</small></li> }</ul></section>
        }
      } @else if (error()) { <div class="mensaje error" role="alert">{{ error() }}</div>
      } @else { <span class="esqueleto" style="height:220px"></span> }
      <ng-container pie>
        <button type="button" (click)="cerrar.emit()">Cancelar</button>
        @if (datos() && cambio() !== 'otro') { <button type="button" class="primario" (click)="enviar()" [disabled]="enviando() || !listo()"><app-icono nombre="enviar" [tam]="15" />{{ enviando() ? 'Enviando al RNDC…' : 'Corregir en el RNDC' }}</button> }
      </ng-container>
    </app-modal>`,
  styles: [`
    .intro { margin: 0 0 16px; color: var(--gris-6); } h3 { margin: 0 0 10px; font-size: 15.5px; }
    .cambios { margin: 0 0 18px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; } @media (max-width: 640px) { .cambios { grid-template-columns: 1fr; } }
    .cambio { display: flex; gap: 11px; padding: 14px 15px; border: 1px solid var(--gris-3); border-radius: var(--radio); background: var(--gris-0); cursor: pointer; transition: border-color var(--transicion), background var(--transicion); }
    .cambio:hover { border-color: var(--primario-borde); } .cambio:focus-within { box-shadow: var(--anillo); } .cambio.elegido { border-color: var(--primario-borde); background: var(--primario-claro); }
    .cambio input { margin-top: 2px; width: 17px; height: 17px; min-height: 0; flex: none; accent-color: var(--primario-borde); }
    .cambio strong { display: flex; align-items: center; gap: 7px; } .cambio small { display: block; margin-top: 4px; font-size: 13px; color: var(--gris-6); }
    .cita { margin-bottom: 14px; } .motivo { grid-column: 1 / -1; } .mensaje { margin-bottom: 14px; }
    .guia { padding: 18px; border: 1px solid var(--ambar-borde); border-left: 4px solid var(--ambar); border-radius: var(--radio); background: var(--ambar-claro); color: var(--ambar-texto); }
    .guia ul { margin: 0 0 16px; padding-left: 18px; line-height: 1.5; } .guia li + li { margin-top: 8px; }
    .historial { margin-top: 22px; padding-top: 16px; border-top: 1px solid var(--gris-2); } .historial ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .historial li { display: grid; gap: 2px; overflow-wrap: anywhere; } .historial small { color: var(--gris-5); }
  `],
})
export class CorregirRemesa {
  readonly viaje = input<Viaje | null>(null);
  readonly cerrar = output<void>();
  readonly cambiado = output<void>();
  readonly anular = output<Viaje>();                  // el dato no se puede corregir: abre el asistente de anulación
  private api = inject(Api);
  private avisos = inject(Avisos);
  private clave = inject(RndcClave);
  readonly nombres = NOMBRES;
  readonly datos = signal<DatosCorreccion | null>(null);
  readonly error = signal('');
  readonly enviando = signal(false);
  readonly cambio = signal<Cambio>('citaCargue');
  readonly fecha = signal('');
  readonly hora = signal('');
  readonly motivo = signal('');
  readonly sede = signal('');

  private texto = (c: Cita) => (c.fecha ? `Hoy: ${c.fecha.split('-').reverse().join('/')} a las ${c.hora}` : 'Sin dato de la cita actual');
  readonly opciones = computed(() => {
    const d = this.datos()!; const s = d.sedes.find(x => x.actual);
    return [{ id: 'citaCargue' as Cambio, icono: 'calendario' as const, titulo: 'Cita de cargue', actual: this.texto(d.citaCargue) },
      { id: 'citaDescargue' as Cambio, icono: 'reloj' as const, titulo: 'Cita de descargue', actual: this.texto(d.citaDescargue) },
      { id: 'sedeDescargue' as Cambio, icono: 'ubicacion' as const, titulo: 'Sede de descargue', actual: s ? `Hoy: ${s.nombre}, sede ${s.sede}` : 'Dentro del mismo municipio' },
      { id: 'otro' as Cambio, icono: 'alerta' as const, titulo: 'Cantidad, peso u otro municipio', actual: 'Ver qué se debe hacer' }];
  });
  readonly sedesNuevas = computed(() => (this.datos()?.sedes ?? []).filter(s => !s.actual));
  readonly motivos = computed(() => Object.entries(this.datos()?.motivos ?? {}));
  readonly problema = computed(() => problemaCita(this.cambio(), this.fecha(), this.hora()));
  readonly listo = computed(() => (this.cambio() === 'sedeDescargue' ? !!this.sede() : !!this.fecha() && !!this.hora() && !!this.motivo() && !this.problema()));

  constructor() {
    effect(() => { const v = this.viaje(); untracked(() => { this.datos.set(null); this.error.set(''); this.elegir('citaCargue'); if (v) this.cargar(v); }); });
  }
  elegir(c: Cambio) { this.cambio.set(c); this.error.set(''); for (const s of [this.fecha, this.hora, this.motivo, this.sede]) s.set(''); }
  async cargar(v: Viaje) {
    try { const d = await this.api.get<DatosCorreccion>(`/rndc/viajes/${v._id}/correccion-remesa`); if (this.viaje() === v) this.datos.set(d); }
    catch (e) { if (this.viaje() === v) this.error.set(await mensajeError(e)); }
  }
  async enviar() {
    const v = this.viaje(); if (!v || this.enviando() || !this.listo()) return;
    const clave = await this.clave.obtener(); if (!clave) return;
    this.enviando.set(true); this.error.set('');
    try {
      const r = await this.api.post<{ ok: boolean; radicado: string; mensaje: string; despues: string }>(`/rndc/viajes/${v._id}/correccion-remesa`,
        { clave, cambio: this.cambio(), motivo: this.motivo(), fecha: this.fecha(), hora: this.hora(), sede: this.sede() });
      if (!r.ok) { this.error.set(`El RNDC no aceptó la corrección: ${r.mensaje}`); return; }
      this.avisos.ok(`${NOMBRES[this.cambio()]} corregida en el RNDC: ${r.despues}${r.radicado ? ` (radicado ${r.radicado})` : ''}`);
      this.cambiado.emit(); this.cerrar.emit();
    } catch (e) { this.error.set(await mensajeError(e)); } finally { this.enviando.set(false); }
  }
}
