import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Api } from '../core/api.service';
import { Auth } from '../core/auth.service';
import { Avisos } from '../core/avisos.service';
import { RndcClave } from '../core/rndc-clave.service';
import { P } from '../core/modelos';
import { Icono } from './icono';
import { Confirmar } from './confirmar';
import { Paginador } from './paginador';
import { PaginaLocal } from './pagina-local';
import { FORMATOS } from './formato';

type Clase = 'cumplido' | 'anulado' | 'parcial' | 'pendiente' | 'repetido';
interface Fila { viaje: string; numero: number; fecha: string; placa: string; manifiesto: string; remesa: string; clase: Clase;
  radicadoManifiesto: string; radicadoRemesa: string; cumplidoEn: string | null; dias: number }
interface Carga { estado: 'consultando' | 'informe' | 'guardando' | 'guardada' | 'detenida' | 'error'; mensaje: string; desde: string; hasta: string; abiertos: number;
  hechos: number; total: number; filas: Fila[]; guardado?: { cumplidos: number; parciales: number; anulados: number; omitidos: number };
  resumen: null | { cumplidos: number; parciales: number; anulados: number; pendientes: number; repetidos: number; pendientesMas30: number } }
interface Estado { activa: boolean; ultima: string | null; proximo: string | null; error: string; abiertos: number; claveGuardada: boolean; enCurso: boolean;
  ultimoResultado: null | { cumplidos: number; parciales: number; anulados?: number; pendientes: number };
  cargaInicial: null | { fecha: string; usuario: string; cumplidos: number; parciales: number; anulados?: number }; carga: Carga | null }

const TEXTO: Record<Clase, [string, string]> = {
  cumplido: ['Cumplido en el RNDC', 'ok'], anulado: ['Anulado en el RNDC', 'error'], parcial: ['Solo la remesa', 'alerta'], pendiente: ['Vigente, sin cumplir', ''], repetido: ['Número repetido', 'error'],
};

// Cumplidos y anulaciones hechos en el portal del RNDC: interruptor de la verificación automática y primera carga con informe previo.
// Solo consulta el RNDC. En los viajes no se guarda nada hasta confirmar el informe.
@Component({
  selector: 'app-sincronizar-cumplidos',
  imports: [Icono, Confirmar, Paginador, ...FORMATOS],
  template: `
    <section class="tarjeta" aria-labelledby="sc-titulo">
      <div class="cab"><div><h2 id="sc-titulo">Cumplidos y anulados en el portal del RNDC</h2>
        <p class="sutil">Trae lo que se cumplió o se anuló por fuera de la plataforma y lo pasa solo a las pestañas «Cumplidos» y «Anulados» de Manifiestos. Solo consulta: no envía ni anula nada en el RNDC.</p></div></div>
      @if (e(); as x) {
        <div class="tablero" [class.activa]="x.activa">
          <label class="casilla"><input type="checkbox" [checked]="x.activa" [disabled]="trabajando()" (change)="cambiar($any($event.target))" />
            <span><strong>Verificar automáticamente</strong><small>Cada 4 horas; a las 2:00 a. m. repasa la última semana.</small></span></label>
          <dl>
            <div><dt>Manifiestos abiertos</dt><dd>{{ x.abiertos | miles }}</dd></div>
            <div><dt>Última verificación</dt><dd class="texto">{{ x.ultima ? (x.ultima | fechaHora) : 'Todavía no' }}</dd></div>
            @if (x.activa && x.proximo) { <div><dt>Próxima</dt><dd class="texto">{{ x.proximo | fechaHora }}</dd></div> }
            @if (x.ultimoResultado; as u) { <div><dt>En la última</dt><dd class="texto">{{ u.cumplidos }} cumplido(s), {{ u.anulados || 0 }} anulado(s), {{ u.parciales }} parcial(es)</dd></div> }
          </dl>
        </div>
        @if (x.error) { <div class="mensaje error" role="alert">La última verificación no terminó: {{ x.error }}</div> }
        @if (!x.claveGuardada) { <div class="mensaje alerta">Guarde la contraseña del RNDC en «Conexión» para poder verificar.</div> }

        <div class="carga">
          <div class="fila-carga">
            <div><h3>Primera carga</h3>
              <p class="sutil">@if (x.cargaInicial; as i) { Hecha el {{ i.fecha | fechaHora }} por {{ i.usuario }}: {{ i.cumplidos }} cumplido(s), {{ i.anulados || 0 }} anulado(s) y {{ i.parciales }} parcial(es). }
                @else { Revisa todos los manifiestos abiertos, desde el más antiguo, y muestra un informe antes de guardar. }</p></div>
            @if (x.carga?.estado === 'consultando') { <button type="button" (click)="detener()">Detener</button> }
            @else { <button type="button" [class.primario]="!x.cargaInicial && x.carga?.estado !== 'informe'" (click)="consultar()" [disabled]="trabajando() || x.enCurso || !x.abiertos">
              <app-icono nombre="buscar" [tam]="16" />{{ x.cargaInicial || x.carga?.estado === 'informe' ? 'Consultar de nuevo' : 'Consultar y ver informe' }}</button> }
          </div>
          @if (x.carga; as c) {
            @if (c.estado === 'consultando' || c.estado === 'guardando') {
              <div class="barra" role="progressbar" [attr.aria-valuenow]="porcentaje()" aria-valuemin="0" aria-valuemax="100"><span [style.transform]="'scaleX(' + porcentaje() / 100 + ')'"></span></div>
              <p class="sutil" aria-live="polite">{{ c.estado === 'guardando' ? 'Guardando ' + c.hechos + ' de ' + c.total : (c.mensaje || 'Consultando el RNDC…') }} · Puede salir de esta página: sigue en el servidor.</p>
            } @else { <div class="mensaje" [class.ok]="c.estado === 'guardada'" [class.info]="c.estado === 'informe' || c.estado === 'detenida'" [class.error]="c.estado === 'error'" role="status">{{ c.mensaje }}</div> }
            @if (c.resumen; as r) {
              <div class="cifras">
                @for (k of clases; track k) {
                  <button type="button" class="cifra" [class]="'cifra ' + k" [attr.aria-pressed]="filtro() === k" (click)="filtro.set(filtro() === k ? '' : k)">
                    <strong>{{ cantidad(r, k) | miles }}</strong><span>{{ texto(k)[0] }}</span>
                    @if (k === 'pendiente' && r.pendientesMas30) { <small>{{ r.pendientesMas30 | miles }} con más de 30 días</small> }
                    @if (k === 'repetido') { <small>No se cambian: revíselos a mano</small> }</button>
                }
              </div>
              <div class="tabla-caja"><table>
                <thead><tr><th>Viaje</th><th>Fecha</th><th>Placa</th><th>Manifiesto</th><th>Remesa</th><th>En el RNDC</th><th>Radicado</th><th>Fecha en el RNDC</th><th class="num">Días</th></tr></thead>
                <tbody>@for (f of pag.items(); track f.viaje) {
                  <tr><td>{{ f.numero }}</td><td><app-fecha-hora [fecha]="f.fecha" calendario [hora]="null" /></td><td><strong>{{ f.placa }}</strong></td><td>{{ f.manifiesto }}</td><td>{{ f.remesa }}</td>
                    <td><span class="chip" [class]="texto(f.clase)[1]">{{ texto(f.clase)[0] }}</span></td><td>{{ f.radicadoManifiesto || f.radicadoRemesa }}</td>
                    <td><app-fecha-hora [fecha]="f.cumplidoEn" [accion]="texto(f.clase)[0]" /></td><td class="num">{{ f.dias }}</td></tr>
                } @empty { <tr><td colspan="9" class="vacio">Ninguno en este grupo</td></tr> }</tbody></table>
                <app-paginador [total]="pag.total()" [pagina]="pag.pagina()" [porPagina]="pag.porPagina()" unidad="manifiestos" (cambio)="pag.ir($event)" /></div>
              @if (c.estado === 'informe' && r.cumplidos + r.parciales + r.anulados) {
                <div class="acciones guardar"><span class="sutil">Al guardar, {{ r.cumplidos }} viaje(s) pasan a «Cumplidos», {{ r.anulados }} a «Anulados» y {{ r.parciales }} quedan con la remesa cumplida. Lo demás sigue igual.</span>
                  <button type="button" class="primario" confirmar="Clic otra vez para guardar" (confirmado)="guardar()" [disabled]="trabajando()"><app-icono nombre="check" [tam]="16" />Guardar en la plataforma</button></div>
              }
            }
          }
        </div>
      } @else { <span class="esqueleto"></span> }
    </section>`,
  styles: [`
    :host { display: block; margin-top: 16px; }
    .cab p { margin: 4px 0 14px; max-width: 78ch; }
    .tablero { display: flex; flex-wrap: wrap; gap: 14px 28px; align-items: center; justify-content: space-between; padding: 14px 16px; border-radius: var(--radio-l);
      background: var(--gris-1); border: 1px solid var(--gris-2); }
    .tablero.activa { background: var(--primario-claro); border-color: var(--primario-borde); }
    .casilla span { display: flex; flex-direction: column; } .casilla small { color: var(--gris-5); font-weight: 400; }
    dl { display: flex; flex-wrap: wrap; gap: 10px 26px; margin: 0; } dt { font-size: 12.5px; color: var(--gris-5); }
    dd { margin: 0; font-size: 20px; font-weight: 750; font-variant-numeric: tabular-nums; } dd.texto { font-size: 14px; font-weight: 600; line-height: 1.7; }
    .mensaje { margin-top: 12px; }
    .carga { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--gris-2); }
    .fila-carga { display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; align-items: center; } h3 { margin: 0; font-size: 16px; } .fila-carga p { margin: 2px 0 0; }
    .barra { height: 10px; margin: 14px 0 6px; border-radius: 999px; background: var(--gris-15); overflow: hidden; }
    .barra span { display: block; height: 100%; background: var(--primario); transform-origin: left; transition: transform .4s ease; }
    .cifras { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin: 14px 0; }
    .cifra { display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-start; gap: 2px; padding: 12px 14px; text-align: left; white-space: normal; border-radius: var(--radio-l); }
    .cifra strong { font-size: 26px; line-height: 1.1; font-variant-numeric: tabular-nums; } .cifra small { color: var(--gris-5); font-weight: 400; }
    .cifra.cumplido strong { color: var(--verde); } .cifra.parcial strong { color: var(--ambar); } .cifra.repetido strong, .cifra.anulado strong { color: var(--rojo); }
    .cifra[aria-pressed=true] { border-color: var(--primario-borde); background: var(--primario-claro); }
    .guardar { margin-top: 14px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
    @media (prefers-reduced-motion: reduce) { .barra span { transition: none; } }
  `],
})
export class SincronizarCumplidos {
  private api = inject(Api);
  private auth = inject(Auth);
  private avisos = inject(Avisos);
  private clave = inject(RndcClave);
  readonly clases: Clase[] = ['cumplido', 'anulado', 'parcial', 'pendiente', 'repetido'];
  readonly e = signal<Estado | null>(null);
  readonly trabajando = signal(false);
  readonly filtro = signal<Clase | ''>('');
  readonly pag = new PaginaLocal<Fila>(() => (this.e()?.carga?.filas || []).filter(f => !this.filtro() || f.clase === this.filtro()), { reiniciarCon: () => this.filtro() });
  readonly porcentaje = computed(() => { const c = this.e()?.carga; return c?.total ? Math.round((c.hechos / c.total) * 100) : 0; });
  private reloj: ReturnType<typeof setTimeout> | undefined;
  private viva = true;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.viva = false; clearTimeout(this.reloj); });
    if (this.auth.tiene(P.CONFIG_GESTIONAR)) this.traer();
  }
  texto(k: Clase) { return TEXTO[k]; }
  cantidad(r: NonNullable<Carga['resumen']>, k: Clase) { return { cumplido: r.cumplidos, anulado: r.anulados, parcial: r.parciales, pendiente: r.pendientes, repetido: r.repetidos }[k]; }

  // Mientras consulta o guarda se pide el avance cada 2 segundos
  private async traer() {
    clearTimeout(this.reloj);
    try { this.e.set(await this.api.get<Estado>('/rndc/sincronizacion')); } catch (x) { this.avisos.error(x); return; }
    if (this.viva && ['consultando', 'guardando'].includes(this.e()?.carga?.estado || '')) this.reloj = setTimeout(() => this.traer(), 2000);
  }
  private async hacer(fn: () => Promise<unknown>) {
    this.trabajando.set(true);
    try { await fn(); } catch (x) { this.avisos.error(x); } finally { this.trabajando.set(false); await this.traer(); }
  }
  async cambiar(casilla: HTMLInputElement) {
    const activa = casilla.checked;
    await this.hacer(async () => {
      await this.api.put('/rndc/sincronizacion', { activa });
      this.avisos.ok(activa ? 'Verificación automática activada: la primera empieza en unos minutos' : 'Verificación automática apagada');
    });
    casilla.checked = !!this.e()?.activa;
  }
  async consultar() {
    const clave = await this.clave.obtener();
    if (!clave) return;
    this.filtro.set('');
    await this.hacer(() => this.api.post('/rndc/sincronizacion/carga', { clave }));
  }
  detener() { return this.hacer(() => this.api.post('/rndc/sincronizacion/carga/detener', {})); }
  guardar() { return this.hacer(() => this.api.post('/rndc/sincronizacion/carga/guardar', { confirmar: true })); }
}
