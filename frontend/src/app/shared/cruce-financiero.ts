import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { Api } from '../core/api.service';
import { Auth } from '../core/auth.service';
import { Avisos } from '../core/avisos.service';
import { P } from '../core/modelos';
import { RndcClave } from '../core/rndc-clave.service';
import { FORMATOS } from './formato';
import { Icono } from './icono';
import { Modal } from './modal';

export interface DiferenciaRndc { clave: string; nombre: string; diferencia: number }
export interface FilaCruce { clave: string; nombre: string; manifiesto: number | null; cumplido: number | null; liquidacion: number | null; diferencia: number; difiere: boolean; nota: string }
export interface Cruce {
  viaje: string; numero: number; placa: string; destino: string; manifiesto: string; estado: string; sinCumplir: string; cumplido: boolean;
  leidoManifiesto: boolean; leidoCumplido: boolean; liquidacion: { numero: string; fecha: string; pagada: boolean } | null;
  filas: FilaCruce[]; diferencias: DiferenciaRndc[];
}
export const pesosCo = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('es-CO')}`;
/** Texto corto de las diferencias, para el aviso de la fila. La diferencia es pago − RNDC. */
export const textoDiferencias = (d: DiferenciaRndc[]) => d.map(x => `${x.nombre}: ${x.diferencia > 0 ? '+' : ''}${pesosCo(x.diferencia)}`).join(' · ');

// Panel «$»: compara los valores del manifiesto, del cumplido y del pago al conductor. Solo informa: no cambia la liquidación.
@Component({
  selector: 'app-cruce-financiero',
  imports: [Modal, Icono, ...FORMATOS],
  template: `
    <app-modal [titulo]="'Cruce de valores' + (cruce() ? ' · ' + cruce()!.manifiesto : '')" [abierto]="!!viaje()" (cerrar)="cerrar.emit()" [ancho]="true">
      @if (cruce(); as c) {
        <section class="resumen" [class]="nivel()" role="status">
          <span class="sello" aria-hidden="true"><app-icono [nombre]="nivel() === 'ok' ? 'check' : nivel() === 'nada' ? 'reloj' : 'alerta'" [tam]="18" /></span>
          <div><strong>{{ titulo() }}</strong><small>Viaje {{ c.numero }} · {{ c.placa }} · {{ c.destino }}</small></div>
          <span class="chip" [class.ok]="c.liquidacion?.pagada">{{ c.liquidacion ? c.liquidacion.numero + (c.liquidacion.pagada ? ' · pagada' : ' · por pagar') : 'Sin liquidar' }}</span>
        </section>
        @if (c.sinCumplir) { <p class="aviso">En el RNDC: {{ c.sinCumplir }}. Su saldo no se puede pagar todavía.</p> }
        <div class="tabla-caja"><table class="tabla-movil">
          <thead><tr><th>Concepto</th><th class="num">Manifiesto</th><th class="num">Cumplido</th><th class="num">{{ c.liquidacion ? 'Liquidación' : 'Pago calculado' }}</th><th class="num">Diferencia</th></tr></thead>
          <tbody>
            @for (f of c.filas; track f.clave) {
              <tr [class.difiere]="f.difiere" [class.total]="f.clave === 'saldo'">
                <td data-etiqueta="Concepto"><strong>{{ f.nombre }}</strong>@if (f.nota) { <small>{{ f.nota }}</small> }</td>
                <td data-etiqueta="Manifiesto" class="num">{{ valor(f.manifiesto) }}</td><td data-etiqueta="Cumplido" class="num">{{ valor(f.cumplido) }}</td>
                <td data-etiqueta="Pago" class="num">{{ valor(f.liquidacion) }}</td>
                <td data-etiqueta="Diferencia" class="num">@if (f.difiere) { <span class="dif">{{ f.diferencia > 0 ? '+' : '' }}{{ valor(f.diferencia) }}</span> } @else { <span class="sutil">—</span> }</td></tr>
            }
          </tbody></table></div>
        <p class="sutil pie">La diferencia es lo que se paga menos lo reportado en el RNDC. No incluye el auxiliar ni los préstamos, que no van en el manifiesto. Este panel solo informa: no cambia la liquidación.</p>
      } @else if (cargando()) { <span class="esqueleto" style="height:220px"></span> }
      @if (puedeLeer) { <button pie type="button" (click)="leer()" [disabled]="leyendo() || !cruce()"><app-icono nombre="buscar" [tam]="15" />{{ leyendo() ? 'Leyendo del RNDC…' : 'Leer del RNDC' }}</button> }
      <button pie type="button" class="primario" (click)="cerrar.emit()">Cerrar</button>
    </app-modal>`,
  styles: [`
    .resumen { --tono: var(--gris-4); display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; padding: 14px 16px; margin-bottom: 14px; border: 1px solid var(--gris-2); border-left: 4px solid var(--tono);
      border-radius: var(--radio); background: var(--gris-0); }
    .resumen.ok { --tono: var(--verde); } .resumen.alerta { --tono: var(--ambar); }
    .resumen > div { flex: 1 1 220px; display: flex; flex-direction: column; } .resumen strong { font-size: 15.5px; } .resumen small { color: var(--gris-5); font-size: 12.5px; }
    .sello { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 10px; color: var(--tono); background: color-mix(in srgb, var(--tono) 14%, transparent); }
    .aviso { margin: 0 0 14px; padding: 10px 12px; border-radius: var(--radio-s); background: var(--ambar-claro); color: var(--ambar-texto); font-size: 13.5px; }
    td small { display: block; font-size: 12px; color: var(--gris-5); font-weight: 400; } td.num { font-variant-numeric: tabular-nums; }
    .difiere td { background: var(--ambar-claro); } .difiere td small { color: var(--ambar-texto); } .dif { font-weight: 750; color: var(--ambar-texto); }
    .total td { border-top: 2px solid var(--gris-3); font-weight: 700; } .pie { margin: 12px 2px 0; font-size: 12.5px; max-width: 78ch; }
  `],
})
export class CruceFinanciero {
  readonly viaje = input<string | null>(null);
  readonly cerrar = output<void>();
  readonly leido = output<void>();                    // se leyeron valores nuevos: la lista se vuelve a cargar
  private api = inject(Api);
  private avisos = inject(Avisos);
  private clave = inject(RndcClave);
  readonly puedeLeer = inject(Auth).tiene(P.RNDC_OPERAR, P.RNDC_CONSULTAR);
  readonly cruce = signal<Cruce | null>(null);
  readonly cargando = signal(false);
  readonly leyendo = signal(false);
  readonly valor = (n: number | null) => (n === null ? '—' : pesosCo(n));
  // Falta leer algo del RNDC: no se puede decir que todo coincide
  readonly incompleto = computed(() => { const c = this.cruce(); return !!c && (!c.leidoManifiesto || (c.cumplido && !c.leidoCumplido)); });
  readonly nivel = computed(() => (this.cruce()?.diferencias.length ? 'alerta' : this.incompleto() ? 'nada' : 'ok'));
  readonly titulo = computed(() => {
    const c = this.cruce(); if (!c) return '';
    if (c.diferencias.length) return c.diferencias.length === 1 ? `No coincide: ${c.diferencias[0].nombre.toLowerCase()}` : `${c.diferencias.length} valores no coinciden`;
    if (!c.leidoManifiesto) return 'Falta leer los valores del RNDC';
    return this.incompleto() ? 'El manifiesto coincide; falta leer el cumplido' : 'Todos los valores coinciden';
  });

  constructor() { effect(() => { const v = this.viaje(); this.cruce.set(null); if (v) this.cargar(v); }); }

  async cargar(v: string) {
    this.cargando.set(true);
    try { const c = await this.api.get<Cruce>(`/viajes/${v}/cruce`); if (this.viaje() === v) this.cruce.set(c); }
    catch (e) { this.avisos.error(e); if (this.viaje() === v) this.cerrar.emit(); } finally { this.cargando.set(false); }
  }
  async leer() {
    const v = this.viaje(); if (!v) return;
    const clave = await this.clave.obtener(); if (!clave) return;
    this.leyendo.set(true);
    try {
      const { leidos } = await this.api.post<{ leidos: string[] }>(`/rndc/viajes/${v}/valores`, { clave });
      if (!leidos.length) this.avisos.mostrar('El RNDC no devolvió valores para este manifiesto', 'error');
      if (this.viaje() === v) await this.cargar(v);
      if (leidos.length) this.leido.emit();
    } catch (e) { this.avisos.error(e); } finally { this.leyendo.set(false); }
  }
}
