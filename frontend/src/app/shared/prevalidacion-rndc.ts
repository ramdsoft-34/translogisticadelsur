import { Component, computed, input, output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Icono } from './icono';

export interface AvisoPrevio { codigo: string; texto: string; solucion?: string; rol?: string; confirmar?: boolean }
export interface PersonaPrevia { rol: string; estado: 'enviado' | 'sin_enviar' | 'incompleto' | 'no_registrado' | 'falta'; referencia: string; id?: string; tipoId?: string; numId?: string }
export interface PlacaPrevia {
  rol: string; placa: string; vigente: boolean; sinRespuesta: boolean;
  rna: { consultadoEn: string; encontrado: boolean; estadoMatricula: string; configuracion?: string; pbv?: number | null; soatVence?: string | null; rtmVence?: string | null } | null;
}
export interface Prevalidacion {
  descargue: string; placas: PlacaPrevia[]; personas: PersonaPrevia[]; bloqueos: AvisoPrevio[]; avisos: AvisoPrevio[];
  papelesConfirmados?: boolean; omisionesConfirmadas?: boolean; confirmado?: { por: string; fecha: string; texto: string } | null;
  omisiones: boolean; papeles?: { codigo: string; vence: string }[]; pendiente: boolean; sinRespuesta: boolean; pbvCompletado?: number | null;
}
type Nivel = 'ok' | 'alerta' | 'error' | 'nada';
interface Dato { nombre: string; valor: string; nivel: Nivel }

const ESTADOS: Record<string, string> = { enviado: 'En el RNDC', sin_enviar: 'Sin confirmar', incompleto: 'Incompleto', no_registrado: 'No está creado', falta: 'Falta' };
// Las fechas del RNA vienen sin hora: se muestran por su día, sin pasarlas a la hora local
export const diaCorto = (f?: string | null) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : 'Sin dato');

// Resumen de la validación previa a expedir: placa en el RNA, SOAT, técnico-mecánica, conductor, propietario y tenedor.
@Component({
  selector: 'app-prevalidacion-rndc',
  imports: [Icono, NgTemplateOutlet],
  template: `
    @let x = pre();
    <section class="previa" [class]="nivel()" aria-label="Validación antes de expedir">
      <header>
        <span class="sello" aria-hidden="true"><app-icono [nombre]="nivel() === 'ok' ? 'check' : nivel() === 'nada' ? 'escudo' : 'alerta'" [tam]="16" /></span>
        <div class="titulo"><strong>{{ titulo() }}</strong><small>{{ consultado() }}</small></div>
        <button type="button" class="pequeno" (click)="reconsultar.emit()" [disabled]="consultando() || ocupado()">
          <app-icono nombre="reloj" [tam]="14" />{{ consultando() ? 'Consultando…' : 'Reconsultar RNA ahora' }}</button>
      </header>
      <dl>
        @for (d of datos(); track d.nombre) { <div [class]="d.nivel"><dt>{{ d.nombre }}</dt><dd>{{ d.valor }}</dd></div> }
      </dl>
      @if (x.bloqueos.length) {
        <ul class="bloqueos" role="alert">
          @for (b of x.bloqueos; track $index) {
            <li><span><strong>{{ b.texto }}</strong> {{ b.solucion }}</span>
              @if (persona(b); as p) { <ng-container [ngTemplateOutlet]="accion" [ngTemplateOutletContext]="{ $implicit: p }" /> }</li>
          }
        </ul>
      }
      @if (porConfirmar().length) {
        <div class="papeles" role="alert">
          <strong class="cab"><app-icono nombre="alerta" [tam]="16" />Revise los papeles del vehículo</strong>
          @for (b of porConfirmar(); track b.codigo) { <p><strong>{{ b.texto }}</strong></p> }
          <p>{{ porConfirmar()[0].solucion }}</p>
          @if (!x.bloqueos.length) {
            <label class="confirmo"><input type="checkbox" [checked]="papelesOk()" (change)="confirmarPapeles.emit($any($event.target).checked)" [disabled]="ocupado()" />
              <span>Confirmo que el vehículo tiene SOAT y técnico-mecánica vigentes en el RUNT</span></label>
            @if (papelesOk() && x.papelesConfirmados && x.confirmado; as c) { <p class="quien">Lo confirmó {{ c.por || 'un usuario' }} el {{ cuando(c.fecha) }}</p> }
          }
        </div>
      }
      @if (avisos().length) {
        <ul class="avisos">
          @for (b of avisos(); track $index) {
            <li><span><strong>{{ b.texto }}</strong> {{ b.solucion }}</span>
              @if (persona(b); as p) { <ng-container [ngTemplateOutlet]="accion" [ngTemplateOutletContext]="{ $implicit: p }" /> }</li>
          }
        </ul>
      }
      @if (x.omisiones && !x.bloqueos.length) {
        <label class="confirmo"><input type="checkbox" [checked]="omisionesOk()" (change)="confirmarOmisiones.emit($any($event.target).checked)" [disabled]="ocupado()" />
          <span>Confirmo que esta placa ya se autorizó en el RNDC</span></label>
      }
      @if (x.pbvCompletado) { <p class="nota">Se completó el PBV del vehículo con el del RNA: {{ x.pbvCompletado.toLocaleString('es-CO') }} kg.</p> }
    </section>
    <ng-template #accion let-p>
      @if (p.estado === 'falta') { <button type="button" class="pequeno" (click)="traerVehiculo.emit()" [disabled]="ocupado()">Traer el vehículo del RNDC</button> }
      @else if (p.estado === 'sin_enviar') { <button type="button" class="pequeno" (click)="registrar.emit(p)" [disabled]="ocupado()">Registrar en el RNDC</button>
        <button type="button" class="pequeno" (click)="traer.emit(p)" [disabled]="ocupado()">Traer del RNDC</button> }
      @else { <button type="button" class="pequeno" (click)="traer.emit(p)" [disabled]="ocupado()">Traer del RNDC</button> }
    </ng-template>`,
  styles: [`
    .previa { --tono: var(--gris-4); border: 1px solid var(--gris-2); border-left: 4px solid var(--tono); border-radius: var(--radio); background: var(--gris-0); padding: 12px 14px; margin-bottom: 14px; }
    .previa.ok { --tono: var(--verde); } .previa.alerta { --tono: var(--ambar); } .previa.error { --tono: var(--rojo); }
    header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; }
    .sello { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; color: var(--tono); background: color-mix(in srgb, var(--tono) 14%, transparent); }
    .titulo { flex: 1 1 200px; display: flex; flex-direction: column; font-size: 14px; } .titulo small { color: var(--gris-5); font-size: 12px; }
    dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(118px, 1fr)); gap: 8px; margin: 10px 0 0; }
    dl div { background: var(--gris-1); border-radius: var(--radio-s); padding: 6px 10px; min-width: 0; }
    dt { font-size: 11.5px; color: var(--gris-5); } dd { margin: 1px 0 0; font-size: 13px; font-weight: 650; overflow-wrap: anywhere; }
    dl .ok dd { color: var(--verde-texto); } dl .alerta { background: var(--ambar-claro); } dl .alerta dd { color: var(--ambar-texto); }
    dl .error { background: var(--rojo-claro); } dl .error dd { color: var(--rojo-texto); } dl .nada dd { color: var(--gris-5); font-weight: 500; }
    ul { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 8px 10px; border-radius: var(--radio-s); font-size: 13px; } li > span { flex: 1 1 260px; }
    .bloqueos li { background: var(--rojo-claro); color: var(--rojo-texto); } .avisos li { background: var(--ambar-claro); color: var(--ambar-texto); }
    .papeles { margin-top: 10px; padding: 12px 14px; border: 2px solid var(--ambar); border-radius: var(--radio-s); background: var(--ambar-claro); color: var(--ambar-texto); font-size: 13.5px; }
    .papeles .cab { display: flex; align-items: center; gap: 8px; font-size: 14.5px; } .papeles p { margin: 6px 0 0; }
    .confirmo { display: flex; align-items: center; gap: 10px; min-height: 44px; margin-top: 6px; font-size: 13.5px; font-weight: 600; cursor: pointer; } .confirmo input { width: 18px; height: 18px; flex: none; }
    .nota { margin: 8px 0 0; font-size: 12.5px; color: var(--gris-5); }
  `],
})
export class PrevalidacionRndc {
  readonly pre = input.required<Prevalidacion>();
  readonly consultando = input(false);
  readonly ocupado = input(false);
  readonly omisionesOk = input(false);
  readonly papelesOk = input(false);
  readonly reconsultar = output<void>();
  // No llamarla «confirmar»: ese nombre activa la directiva del doble clic (confirmar.ts), que anula las casillas
  readonly confirmarOmisiones = output<boolean>();
  readonly confirmarPapeles = output<boolean>();
  readonly traerVehiculo = output<void>();
  readonly traer = output<PersonaPrevia>();
  readonly registrar = output<PersonaPrevia>();

  readonly avisos = computed(() => this.pre().avisos.filter((a) => !a.confirmar));
  readonly porConfirmar = computed(() => this.pre().avisos.filter((a) => a.confirmar));
  readonly nivel = computed<Nivel>(() => { const x = this.pre(); return x.bloqueos.length ? 'error' : x.avisos.length ? 'alerta' : x.pendiente ? 'nada' : 'ok'; });
  readonly titulo = computed(() => {
    const x = this.pre();
    if (x.bloqueos.length) return 'No se puede expedir todavía';
    if (x.sinRespuesta) return 'El RNDC no respondió la validación';
    if (this.consultando() && x.pendiente) return 'Consultando la placa en el RNA…';
    if (x.pendiente) return 'Placa sin consultar en el RNA';
    if (this.porConfirmar().length && !this.papelesOk()) return 'Confirme los papeles del vehículo para enviar';
    return x.avisos.length ? 'Se puede expedir, con avisos' : 'Todo listo para expedir';
  });
  readonly consultado = computed(() => {
    const f = this.pre().placas[0]?.rna?.consultadoEn;
    if (!f) return 'La placa se consulta antes de enviar.';
    const t = new Date(f).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    return this.pre().placas[0].vigente ? `Consultado el ${t}` : `Última consulta el ${t}: se repite antes de enviar`;
  });
  readonly datos = computed<Dato[]>(() => {
    const x = this.pre();
    const con = (codigos: string[], placa: string): Nivel => { const es = (a: AvisoPrevio) => codigos.includes(a.codigo) && a.texto.includes(placa);
      return x.bloqueos.some(es) ? 'error' : x.avisos.some(es) ? 'alerta' : 'ok'; };
    const salida: Dato[] = [];
    for (const p of x.placas) {
      const r = p.vigente ? p.rna : null; const n = (c: string[]): Nivel => (r?.encontrado ? con(c, p.placa) : 'nada');
      const matricula = !r ? 'Sin consultar' : !r.encontrado ? 'No aparece' : !r.estadoMatricula || /^(ACTIV|NORMAL)/.test(r.estadoMatricula) ? 'Normal' : r.estadoMatricula;
      salida.push({ nombre: `${p.rol === 'Remolque' ? 'Remolque' : 'Matrícula'} ${p.placa}`, valor: matricula,
        nivel: r ? con(['no_existe', 'matricula', 'omisiones', 'estado', 'servicio', 'modalidad'], p.placa) : 'nada' });
      if (p.rol === 'Remolque') continue;
      salida.push({ nombre: 'Configuración', valor: r?.encontrado ? [r.configuracion, r.pbv ? `${r.pbv.toLocaleString('es-CO')} kg` : ''].filter(Boolean).join(' · ') || 'Sin dato' : '—', nivel: n(['configuracion', 'pbv']) });
      salida.push({ nombre: 'SOAT vence', valor: r?.encontrado ? diaCorto(r.soatVence) : '—', nivel: n(['soat']) });
      salida.push({ nombre: 'Técnico-mecánica', valor: r?.encontrado ? diaCorto(r.rtmVence) : '—', nivel: n(['rtm']) });
    }
    for (const p of x.personas) salida.push({ nombre: p.rol, valor: ESTADOS[p.estado] || p.estado,
      nivel: p.estado === 'enviado' ? 'ok' : x.bloqueos.some((b) => b.rol === p.rol) ? 'error' : 'alerta' });
    return salida;
  });
  cuando(f: string) { return new Date(f).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); }
  persona(a: AvisoPrevio) { return a.rol ? this.pre().personas.find((p) => p.rol === a.rol) : undefined; }
}
