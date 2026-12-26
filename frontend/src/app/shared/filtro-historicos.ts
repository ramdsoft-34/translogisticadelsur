import { Component, inject, input, model, output, signal } from '@angular/core';
import { Api } from '../core/api.service';
import { Avisos } from '../core/avisos.service';

export type EstadoMaestro = 'activos' | 'inactivos';

// Activos | Históricos, con cuántos hay en cada uno. Lo usan Conductores y terceros, y Vehículos.
// Los históricos no se borran: solo dejan de salir en la lista del día a día.
@Component({
  selector: 'app-filtro-historicos',
  template: `
    <div class="segmentos" role="group" aria-label="Activos o históricos">
      <button type="button" [class.activo]="estado() === 'activos'" [attr.aria-pressed]="estado() === 'activos'" (click)="elegir('activos')"
        title="Con movimientos recientes">Activos<span class="n">{{ numero(conteo()?.activos) }}</span></button>
      <button type="button" [class.activo]="estado() === 'inactivos'" [attr.aria-pressed]="estado() === 'inactivos'" (click)="elegir('inactivos')"
        title="Sin movimientos recientes. Se conservan y vuelven a activos al usarlos">Históricos<span class="n">{{ numero(conteo()?.historicos) }}</span></button>
    </div>`,
  styles: [`
    .segmentos button { min-height: 36px; gap: 8px; }
    .n { font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; padding: 1px 7px; border-radius: 999px; background: var(--gris-2); color: var(--gris-6); }
    .activo .n { background: var(--primario); color: var(--sobre-primario); }
  `],
})
export class FiltroHistoricos {
  private api = inject(Api);
  private avisos = inject(Avisos);
  readonly tipo = input.required<'terceros' | 'vehiculos'>();
  readonly estado = model<EstadoMaestro>('activos');
  readonly cambio = output<void>();
  readonly conteo = signal<{ activos: number; historicos: number } | null>(null);
  private turno = 0;

  numero(n: number | undefined) { return n === undefined ? '…' : n.toLocaleString('es-CO'); }
  elegir(e: EstadoMaestro) { if (this.estado() === e) return; this.estado.set(e); this.cambio.emit(); }

  /** Vuelve a contar (con el rol o la clase que muestra la lista). */
  async contar(filtro: Record<string, string> = {}) {
    const t = ++this.turno;
    try { const c = await this.api.get<any>(`/maestros/${this.tipo()}/conteo`, filtro); if (t === this.turno) this.conteo.set(c); } catch { /* el número es informativo */ }
  }

  /** Activa un registro o lo pasa a históricos. Devuelve true si se guardó. */
  async cambiar(id: string, activo: boolean, nombre: string): Promise<boolean> {
    try {
      const r = await this.api.patch<any>(`/maestros/${this.tipo()}/${id}/estado`, { activo });
      const con = (r.vinculados || []).map((v: any) => v.nombre);
      this.avisos.ok(activo ? `${nombre} vuelve a activos${con.length ? `, junto con ${con.join(', ')}` : ''}` : `${nombre} pasó a históricos`);
      return true;
    } catch (e) { this.avisos.error(e); return false; }
  }
}
