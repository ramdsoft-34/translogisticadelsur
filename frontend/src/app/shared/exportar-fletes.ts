import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { Modal } from './modal';
import { Icono } from './icono';

// Las mismas claves de GET /maestros/tarifas/excel
const COLUMNAS: [string, string][] = [['cliente', 'Cliente'], ['destino', 'Destino'], ['municipio', 'Municipio'], ['sede', 'Se descarga en'], ['direccion', 'Dirección'],
  ['cobro', 'Tipo de cobro'], ['tarifa', 'Tarifa cliente'], ['flete', 'Flete conductor'], ['anticipo', 'Anticipo'], ['auxCobro', 'Auxiliar (cobro)'],
  ['auxPago', 'Auxiliar (pago)'], ['estado', 'Estado']];
const plano = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const idCli = (t: any) => t.cliente?._id || t.cliente;

// Exportar los fletes a Excel escogiendo clientes, destinos y columnas (al abrir viene todo marcado).
// Uso: <app-exportar-fletes #exp [clientes]="…" [tarifas]="…" /> … exp.abrir() o exp.abrir(cliente)
@Component({
  selector: 'app-exportar-fletes',
  imports: [FormsModule, Modal, Icono],
  template: `
    <app-modal titulo="Exportar fletes a Excel" [abierto]="abierto()" (cerrar)="abierto.set(false)" [ancho]="true">
      <fieldset class="bloque">
        <legend>Clientes ({{ elegidos().size }} de {{ clientes().length }})</legend>
        <div class="marcar">
          <input type="search" placeholder="Buscar cliente" aria-label="Buscar cliente" [ngModel]="q()" (ngModelChange)="q.set($event)" />
          <button type="button" class="pequeno" (click)="todosClientes(true)">Todos</button>
          <button type="button" class="pequeno" (click)="todosClientes(false)">Ninguno</button>
        </div>
        <div class="opciones lista">
          @for (c of visibles(); track c._id) {
            <label class="casilla"><input type="checkbox" [checked]="elegidos().has(c._id)" (change)="alternar(elegidos, c._id)" /><span>{{ c.nombre }}</span></label>
          } @empty { <span class="sutil">Ningún cliente con ese nombre</span> }
        </div>
      </fieldset>

      <fieldset class="bloque">
        <legend>Destinos</legend>
        <div class="filtros">
          <div class="campo"><label for="ef-dest">Nombre del destino</label><input id="ef-dest" type="search" maxlength="60" placeholder="Todos" [ngModel]="destino()" (ngModelChange)="destino.set($event || '')" /></div>
          <div class="campo"><label for="ef-est">Estado</label><select id="ef-est" [ngModel]="estado()" (ngModelChange)="estado.set($event)">
            <option value="">Activos e inactivos</option><option value="1">Solo activos</option><option value="0">Solo inactivos</option></select></div>
        </div>
      </fieldset>

      <fieldset class="bloque">
        <legend>Columnas del Excel ({{ columnas().size }} de {{ COLUMNAS.length }})</legend>
        <div class="marcar">
          <button type="button" class="pequeno" (click)="columnas.set(todasColumnas())">Todas</button>
          <button type="button" class="pequeno" (click)="columnas.set(vacio())">Ninguna</button>
        </div>
        <div class="opciones">
          @for (c of COLUMNAS; track c[0]) {
            <label class="casilla"><input type="checkbox" [checked]="columnas().has(c[0])" (change)="alternar(columnas, c[0])" /><span>{{ c[1] }}</span></label>
          }
        </div>
      </fieldset>

      <p class="resumen" aria-live="polite">{{ resumen() }}</p>

      <ng-container pie>
        <button type="button" class="texto" (click)="abierto.set(false)">Cancelar</button>
        <button type="button" class="primario" (click)="exportar()" [disabled]="ocupado() || !valido()"><app-icono nombre="descargar" [tam]="16" />Descargar Excel</button>
      </ng-container>
    </app-modal>`,
  styles: [`
    .bloque { border: 0; background: none; padding: 0; margin: 0 0 18px; min-width: 0; }
    legend { font-weight: 650; font-size: 13px; color: var(--gris-6); margin-bottom: 8px; text-transform: uppercase; letter-spacing: .04em; background: none; padding: 0; margin-left: 0; border-radius: 0; }
    .marcar { display: flex; gap: 8px; align-items: center; margin-bottom: 8px; }
    .marcar input { flex: 1; min-width: 0; }
    .opciones { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px 14px; }
    .opciones.lista { max-height: 190px; overflow-y: auto; padding: 10px 12px; border: 1.5px solid var(--gris-2); border-radius: 12px; }
    .casilla { min-width: 0; } .casilla input { flex: none; } .casilla span { overflow-wrap: anywhere; }
    .filtros { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .resumen { margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--gris-1); font-size: 13px; color: var(--gris-7); }
    @media (max-width: 560px) { .filtros { grid-template-columns: 1fr; } .opciones { grid-template-columns: 1fr 1fr; } }
  `],
})
export class ExportarFletes {
  private api = inject(Api);
  private avisos = inject(Avisos);
  readonly clientes = input<any[]>([]);
  readonly tarifas = input<any[]>([]);
  readonly COLUMNAS = COLUMNAS;
  readonly abierto = signal(false);
  readonly ocupado = signal(false);
  readonly q = signal('');
  readonly destino = signal('');
  readonly estado = signal('');
  readonly elegidos = signal(new Set<string>());
  readonly columnas = signal(new Set<string>());
  readonly todasColumnas = () => new Set(COLUMNAS.map(c => c[0]));
  readonly vacio = () => new Set<string>();
  readonly visibles = computed(() => this.clientes().filter(c => plano(c.nombre).includes(plano(this.q()))));
  readonly cantidad = computed(() => this.tarifas().filter(t => this.elegidos().has(idCli(t)) && plano(t.destino).includes(plano(this.destino()))
    && (!this.estado() || (t.activo !== false) === (this.estado() === '1'))).length);
  readonly valido = computed(() => this.cantidad() > 0 && this.columnas().size > 0);
  readonly resumen = computed(() => !this.elegidos().size ? 'Escoja al menos un cliente.' : !this.columnas().size ? 'Escoja al menos una columna.'
    : !this.cantidad() ? 'Ningún destino cumple los filtros.' : `Se exportan ${this.cantidad()} destino(s) con ${this.columnas().size} columna(s).`);

  abrir(cliente?: any) {
    this.q.set(''); this.destino.set(''); this.estado.set('');
    this.elegidos.set(new Set(cliente ? [cliente._id] : this.clientes().map(c => c._id)));
    this.columnas.set(this.todasColumnas());
    this.abierto.set(true);
  }
  alternar(s: typeof this.elegidos, v: string) { s.update(a => { const n = new Set(a); if (!n.delete(v)) n.add(v); return n; }); }
  // «Todos» y «Ninguno» actúan sobre los clientes que muestra la búsqueda
  todosClientes(si: boolean) { this.elegidos.update(a => { const n = new Set(a); for (const c of this.visibles()) si ? n.add(c._id) : n.delete(c._id); return n; }); }

  async exportar() {
    this.ocupado.set(true);
    const todos = this.clientes().every(c => this.elegidos().has(c._id));
    try {
      await this.api.descargar('/maestros/tarifas/excel', { clientes: todos ? '' : [...this.elegidos()].join(','), columnas: COLUMNAS.map(c => c[0]).filter(c => this.columnas().has(c)).join(','),
        destino: this.destino().trim(), activos: this.estado() }, 'fletes.xlsx');
      this.abierto.set(false);
    } catch (e) { this.avisos.error(e); }
    finally { this.ocupado.set(false); }
  }
}
