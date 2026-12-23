import { Turno } from '../core/turno';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { EnVivo } from '../core/en-vivo.service';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api.service';
import { Auth } from '../core/auth.service';
import { Avisos } from '../core/avisos.service';
import { P } from '../core/modelos';
import { Icono } from '../shared/icono';
import { MenuAcciones } from '../shared/menu-acciones';
import { Modal } from '../shared/modal';
import { FORMATOS } from '../shared/formato';
import { Confirmar } from '../shared/confirmar';
import { BuscarTercero } from '../shared/buscar-tercero';
import { VisorPdf } from '../shared/visor-pdf';
import { ExportarViajes, rangoPeriodo } from '../shared/exportar-viajes';
import { leerArchivos } from '../shared/adjuntos';
import { AutorizacionAdmin } from '../core/autorizacion.service';
import { RelacionGenerar } from '../shared/relacion-generar';
import { RelacionesGeneradas } from '../shared/relaciones-generadas';

type Periodo = 'hoy' | 'semana' | 'quincena' | 'mes' | 'otro';
type PeriodoM = 'semana' | 'quincena' | 'mes';
// Como rangoPeriodo, pero la semana va hasta el domingo: aquí se registran todos los días del periodo
const periodoCompleto = (p: PeriodoM, dia = new Date()) => {
  const r = rangoPeriodo(p, dia)!;
  if (p === 'semana') { const d = new Date(`${r.desde}T12:00:00`); d.setDate(d.getDate() + 6); r.hasta = rangoPeriodo('hoy', d)!.hasta; }
  return r;
};
const hoy = () => rangoPeriodo('hoy')!.desde;

// Relaciones (como la hoja de la plantilla): viajes de una empresa y placa en el periodo, copiar o eliminar,
// registro masivo de un vehículo para varios días, relación en Excel/PDF, pago a conductores e informe de utilidad.
@Component({
  selector: 'app-relaciones',
  imports: [MenuAcciones, FormsModule, RouterLink, Icono, Modal, Confirmar, BuscarTercero, VisorPdf, ExportarViajes, RelacionGenerar, RelacionesGeneradas, ...FORMATOS],
  template: `
    <div class="pagina-cab">
      <div><h1>Relaciones</h1>
        <p class="sutil">Viajes por placa o conductor, registro masivo, la relación de cobro de cada empresa y su historial.</p></div>
      <div class="acciones">
        <app-menu-acciones texto="Informes">
          <button (click)="exportador().abrir({ cliente: f.cliente })"><app-icono nombre="descargar" [tam]="16" />Relación en Excel o PDF<small>Viajes por empresa o por placa</small></button>
          <button (click)="cobradoPagado('pdf')"><app-icono nombre="ojo" [tam]="16" />Cobrado contra pagado<small>Viaje por viaje, menos retefuente y FOPAT (PDF)</small></button>
          <button (click)="cobradoPagado('xlsx')"><app-icono nombre="descargar" [tam]="16" />Cobrado contra pagado en Excel</button>
          <button (click)="informe('pdf')"><app-icono nombre="ojo" [tam]="16" />Informe de utilidad<small>Ver en pantalla (PDF)</small></button>
          <button (click)="informe('xlsx')"><app-icono nombre="descargar" [tam]="16" />Informe de utilidad en Excel</button>
          <button (click)="abrirCorreo()"><app-icono nombre="enviar" [tam]="16" />Enviar relación por correo<small>A los destinatarios de relaciones de la empresa</small></button>
          <hr />
          <a routerLink="/pago-conductores"><app-icono nombre="dinero" [tam]="16" />Ir a Pago a conductores</a>
        </app-menu-acciones>
      </div>
    </div>
    <app-visor-pdf />
    <app-exportar-viajes [clientes]="clientes()" />

    <!-- Fase 11: pestañas del módulo -->
    <nav class="pestanas" role="tablist" aria-label="Relaciones">
      <button type="button" role="tab" [class.activa]="pestana() === 'placa'" (click)="pestana.set('placa')">Programación por placa</button>
      @if (puedeRegistrar) { <button type="button" role="tab" (click)="abrirMasivo()">Registro masivo</button> }
      <button type="button" role="tab" [class.activa]="pestana() === 'generar'" (click)="pestana.set('generar')">Generar relación</button>
      <button type="button" role="tab" [class.activa]="pestana() === 'generadas'" (click)="pestana.set('generadas')">Relaciones generadas</button>
    </nav>
    @if (pestana() === 'generar') { <app-relacion-generar [clientes]="clientesActivos()" (guardada)="pestana.set('generadas')" /> }
    @if (pestana() === 'generadas') { <app-relaciones-generadas [clientes]="clientes()" (generar)="pestana.set('generar')" /> }

    @if (pestana() === 'placa') {
    <section class="barra" aria-label="Filtros">
      <div class="campo"><label for="rl-cli">Empresa</label>
        <select id="rl-cli" [(ngModel)]="f.cliente" (change)="cargar()"><option value="">Todas</option>
          @for (c of clientes(); track c._id) { <option [value]="c._id">{{ c.nombre }}</option> }</select></div>
      <div class="campo"><label for="rl-placa">Placa o conductor</label>
        <input id="rl-placa" list="rl-placas" placeholder="Todas" maxlength="60" [(ngModel)]="f.placa" (change)="cargar()" (keyup.enter)="cargar()" />
        <datalist id="rl-placas">@for (p of sugerencias(); track p) { <option [value]="p"></option> }</datalist></div>
      <div class="campo"><span class="etiqueta">Periodo</span><div class="segmentos">
        @for (o of PERIODOS; track o.v) { <button type="button" [class.activo]="periodo() === o.v" (click)="elegirPeriodo(o.v)">{{ o.t }}</button> }</div></div>
      <div class="campo"><label for="rl-d">Desde</label><input id="rl-d" type="date" [(ngModel)]="f.desde" (change)="periodo.set('otro'); cargar()" /></div>
      <div class="campo"><label for="rl-h">Hasta</label><input id="rl-h" type="date" [(ngModel)]="f.hasta" (change)="periodo.set('otro'); cargar()" /></div>
      @if (f.cliente || f.placa) { <div class="campo"><span class="etiqueta">&nbsp;</span><button type="button" class="texto" (click)="finalizar()" title="Limpiar empresa y placa para seguir con otra">Finalizar placa</button></div> }
    </section>

    @if (datos(); as d) {
      <div class="cifras">
        <div><span>Viajes</span><strong>{{ d.totales.viajes }}</strong></div>
        <div><span>Cobrado a la empresa</span><strong>{{ d.totales.tarifa | pesos }}</strong></div>
        <div><span>Flete conductores</span><strong>{{ d.totales.flete | pesos }}</strong></div>
        <div><span>Utilidad</span><strong [class.negativo]="utilidad() < 0">{{ utilidad() | pesos }}</strong></div>
      </div>

      <div class="tabla-caja">
        <table class="tabla-movil">
          <thead><tr><th>N°</th><th>Fecha</th><th>Empresa</th><th>Placa</th><th>Conductor</th><th>Destino</th><th>Planilla</th><th>Cómo llegó</th><th>Reportado</th>
            <th class="num">Tarifa</th><th class="num">Flete</th><th>Fact.</th><th></th></tr></thead>
          <tbody>
            @for (x of d.filas; track x._id) {
              <tr>
                <td data-etiqueta="N°" class="sutil">{{ x.numero }}</td>
                <td data-etiqueta="Fecha"><app-fecha-hora [fecha]="x.fecha" calendario [hora]="x.reportado || null" accion="Viaje registrado" /></td>
                <td data-etiqueta="Empresa">{{ x.cliente }}</td>
                <td data-etiqueta="Placa"><span class="placa">{{ x.placa }}</span></td>
                <td data-etiqueta="Conductor">{{ x.conductor }}</td>
                <td data-etiqueta="Destino">{{ x.destino }}</td>
                <td data-etiqueta="Planilla">{{ x.planilla || '—' }}</td>
                <td data-etiqueta="Cómo llegó"><span class="chip sin-punto" [class.info]="x.origen === 'RNDC'">{{ x.origen }}</span>@if (x.manifiesto) { <small class="d-bloque sutil">{{ x.manifiesto }}</small> }</td>
                <td data-etiqueta="Reportado"><app-fecha-hora [fecha]="x.reportado" accion="Reportado en la plataforma" />@if (tarde(x)) { <small class="d-bloque tarde">{{ tarde(x) }} días después</small> }</td>
                <td data-etiqueta="Tarifa" class="num">{{ x.tarifa | pesos }}</td>
                <td data-etiqueta="Flete" class="num">{{ x.flete | pesos }}</td>
                <td data-etiqueta="Facturado">@if (x.facturado) { <span class="chip ok">Sí</span> } @else { <span class="chip sin-punto">No</span> }</td>
                <td class="acciones-fila">
                  @if (puedeRegistrar) {
                    @if (copiando() === x._id) {
                      <span class="copiar"><input type="date" [(ngModel)]="fechaCopia" [attr.aria-label]="'Fecha para la copia del viaje ' + x.numero" />
                        <button type="button" class="primario" (click)="copiar(x)">Copiar</button><button type="button" class="texto" (click)="copiando.set('')">Cancelar</button></span>
                    } @else {
                      <button type="button" class="texto" (click)="empezarCopia(x)" title="Copiar este viaje a otra fecha">Copiar</button>
                      @if (x.estado === 'registrado' && !x.facturado) {
                        <button type="button" class="texto peligro" confirmar="Clic otra vez para eliminar" (confirmado)="eliminar(x)">Eliminar</button>
                      }
                    }
                  }
                </td>
              </tr>
            } @empty { <tr><td colspan="13" class="vacio">No hay viajes con estos filtros</td></tr> }
          </tbody>
        </table>
      </div>
    }
    }

    <!-- Relación por correo -->
    <app-modal titulo="Enviar relación por correo" [abierto]="!!correo()" (cerrar)="correo.set(null)">
      @if (correo(); as c) {
        <form id="form-rel-correo" class="formulario" style="grid-template-columns:1fr" (ngSubmit)="enviarCorreo()">
          <div class="campo"><label for="rc-cli">Empresa</label>
            <select id="rc-cli" name="cli" [(ngModel)]="c.cliente" (change)="destinatariosDe(c)" required><option value="">Seleccione…</option>
              @for (x of clientes(); track x._id) { <option [value]="x._id">{{ x.nombre }}</option> }</select></div>
          <p class="sutil">Periodo: {{ f.desde | dia }} al {{ f.hasta | dia }}. Va la relación en PDF y Excel (sin los viajes «[NO FACTURAR]»).</p>
          <div class="campo"><label for="rc-para">Para</label><input id="rc-para" name="para" [(ngModel)]="c.para" placeholder="correo@empresa.com, otro@empresa.com" required />
            <small>Por defecto, los destinatarios de relaciones de la empresa (Configuración → Correo).</small></div>
          <div class="campo"><label for="rc-cc">Copia</label><input id="rc-cc" name="cc" [(ngModel)]="c.cc" /></div>
          <div class="campo"><label for="rc-adj">Adjuntar archivos (opcional)</label><input id="rc-adj" type="file" multiple (change)="leerAdjuntos($event, c)" />
            @if (c.adjuntos.length) { <small>{{ c.adjuntos.length }} archivo(s): {{ nombresAdjuntos(c) }}</small> }</div>
        </form>
      }
      <ng-container pie><button type="button" (click)="correo.set(null)">Cancelar</button>
        <button class="primario" type="submit" form="form-rel-correo" [disabled]="ocupado() || !correo()?.cliente || !correo()?.para">Enviar</button></ng-container>
    </app-modal>

    <!-- Registro masivo -->
    <app-modal titulo="Registro masivo de viajes" [abierto]="masivoAbierto()" (cerrar)="masivoAbierto.set(false)" [ancho]="true">
      <p class="sutil" style="margin-top:0">Registra un viaje por cada día hábil del rango para el mismo vehículo. Salta domingos, festivos de Colombia,
        los sábados si lo indica y los días en que la placa ya tiene viaje.</p>
      <div class="rejilla">
        <div class="campo"><label for="m-cli">Empresa</label>
          <select id="m-cli" [(ngModel)]="m.cliente" (change)="m.tarifaRef = ''; m.destino = ''; mCliente.set(m.cliente); previa.set(null)"><option value="">Seleccione…</option>
            @for (c of clientesActivos(); track c._id) { <option [value]="c._id">{{ c.nombre }}</option> }</select></div>
        <div class="campo"><label for="m-dest">Destino</label>
          <select id="m-dest" [(ngModel)]="m.tarifaRef" (change)="elegirDestino()" [disabled]="!m.cliente"><option value="">Seleccione…</option>
            @for (t of tarifasCliente(); track t._id) { <option [value]="t._id">{{ t.destino }}</option> }</select></div>
        <app-buscar-tercero etiqueta="Conductor" rol="conductor" [conPlacas]="true" [(valor)]="m.conductor" (elegido)="elegirConductor($event)" placeholder="Nombre, apellido o cédula" />
        <div class="campo"><label for="m-placa">Placa</label>
          <input id="m-placa" maxlength="7" [(ngModel)]="m.placa" (ngModelChange)="m.placa = ($event || '').toUpperCase(); previa.set(null)" list="m-placas" />
          <datalist id="m-placas">@for (p of placasConductor(); track p) { <option [value]="p"></option> }</datalist></div>
        <div class="campo periodo-m"><span class="etiqueta" id="m-per">Periodo a registrar</span>
          <div class="linea"><div class="segmentos" role="group" aria-labelledby="m-per">
            @for (o of PERIODOS_M; track o.v) { <button type="button" [class.activo]="mPeriodo() === o.v" [attr.aria-pressed]="mPeriodo() === o.v" (click)="elegirPeriodoM(o.v)">{{ o.t }}</button> }</div>
            @if (mPeriodo() !== 'otro') { <div class="mover">
              <button type="button" (click)="moverPeriodoM(-1)" aria-label="Periodo anterior" title="Anterior">‹</button>
              <strong aria-live="polite">{{ textoPeriodoM() }}</strong>
              <button type="button" (click)="moverPeriodoM(1)" aria-label="Periodo siguiente" title="Siguiente">›</button></div> }</div></div>
        <div class="campo"><label for="m-d">Desde</label><input id="m-d" type="date" [(ngModel)]="m.desde" (change)="mPeriodo.set('otro'); previa.set(null)" /></div>
        <div class="campo"><label for="m-h">Hasta</label><input id="m-h" type="date" [(ngModel)]="m.hasta" (change)="mPeriodo.set('otro'); previa.set(null)" /></div>
        <div class="campo"><label for="m-cant">Cantidad por día</label><input id="m-cant" type="number" min="0" [(ngModel)]="m.cantidad" /></div>
        <div class="campo"><label for="m-pl">N° de planilla</label><input id="m-pl" maxlength="30" placeholder="Opcional" [(ngModel)]="m.planilla" /></div>
        <div class="campo"><span class="etiqueta">Opciones</span>
          <label class="casilla"><input type="checkbox" [(ngModel)]="m.incluirSabados" (change)="previa.set(null)" />Incluir sábados</label>
          <label class="casilla"><input type="checkbox" [(ngModel)]="m.conAuxiliar" />Lleva auxiliar</label>
          <label class="casilla"><input type="checkbox" [(ngModel)]="m.requiereManifiesto" />Requiere manifiesto RNDC</label></div>
        @if (m.conAuxiliar) { <div class="campo"><label for="m-da">Días de auxiliar</label><input id="m-da" type="number" min="1" max="5" step="1" placeholder="1 a 5" [(ngModel)]="m.diasAuxiliar" /></div> }
      </div>

      @if (previa(); as pv) {
        <h3 class="sub">Días del rango · {{ elegidos().size }} por registrar</h3>
        <!-- Fase 11: los días en filas; cada fila con su destino -->
        <div class="acciones-dias">
          <button type="button" class="pequeno" (click)="marcarHabiles()">Marcar hábiles</button>
          <button type="button" class="pequeno" (click)="desmarcarTodo()">Desmarcar todo</button>
          <span class="crece"></span>
          <label class="todos">Destino para todos los marcados
            <select [(ngModel)]="destinoMarcados" (change)="destinoATodos()"><option value="">—</option>
              @for (t of tarifasCliente(); track t._id) { <option [value]="t._id">{{ t.destino }}</option> }</select></label>
        </div>
        <div class="tabla-caja tabla-dias"><table>
          <thead><tr><th class="ck"></th><th>Fecha</th><th>Día</th><th>Destino</th><th>Novedad</th></tr></thead>
          <tbody>
            @for (x of pv.dias; track x.fecha) {
              <tr [class.elegido]="elegidos().has(x.fecha)" [class.omitido]="!elegidos().has(x.fecha)">
                <td class="ck"><input type="checkbox" [checked]="elegidos().has(x.fecha)" [disabled]="x.motivo === 'ya tiene viaje'" (change)="alternarDia(x.fecha)"
                  [attr.aria-label]="'Registrar el ' + x.fecha" /></td>
                <td><strong>{{ x.fecha | dia }}</strong></td>
                <td class="cap">{{ x.dia }}</td>
                <td>@if (elegidos().has(x.fecha)) {
                    <select class="destino-fila" [class.cambiado]="destinosDia()[x.fecha]" [ngModel]="destinosDia()[x.fecha] || m.tarifaRef" (ngModelChange)="destinoFila(x.fecha, $event)"
                      [attr.aria-label]="'Destino del ' + x.fecha">
                      @for (t of tarifasCliente(); track t._id) { <option [value]="t._id">{{ t.destino }}</option> }</select>
                  } @else { <span class="sutil">—</span> }</td>
                <td>@if (x.motivo) { <span class="chip sin-punto" [class.alerta]="x.motivo.startsWith('festivo')">{{ x.motivo }}</span> }
                  @else if (!elegidos().has(x.fecha)) { <span class="sutil">Quitado a mano</span> }</td>
              </tr>
            }
          </tbody>
        </table></div>
      }

      <ng-container pie>
        <button type="button" class="texto" (click)="masivoAbierto.set(false)">Cancelar</button>
        <button type="button" (click)="verDias()" [disabled]="!masivoValido() || ocupado()">Ver días</button>
        <button type="button" class="primario" (click)="registrarMasivo()" [disabled]="!previa() || !elegidos().size || ocupado()">
          Registrar {{ elegidos().size }} viaje(s)</button>
      </ng-container>
    </app-modal>`,
  styles: [`
    .acciones { display: flex; flex-wrap: wrap; gap: 8px; }
    .tarde { color: var(--ambar-texto, #b45309); font-size: 11.5px; }
    .destino-dia { margin-left: auto; font-size: 12px; color: var(--gris-6); } .destino-dia.cambiado { color: var(--ambar-texto, #b45309); font-weight: 700; }
    .dia button.marcado { background: var(--primario-suave, #fff4d6); }
    .otro-destino { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; margin-top: 12px; } .otro-destino .campo { min-width: 260px; }
    .cifras { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1px; background: var(--gris-2); border: 1px solid var(--gris-2);
      border-radius: var(--radio); overflow: hidden; margin: 14px 0; }
    .cifras > div { background: var(--gris-0); padding: 12px 16px; display: flex; flex-direction: column; gap: 2px; }
    .cifras span { font-size: 12.5px; color: var(--gris-5); } .cifras strong { font-size: 20px; font-variant-numeric: tabular-nums; }
    .negativo { color: var(--rojo, #c62828); }
    .acciones-fila { white-space: nowrap; text-align: right; }
    .copiar { display: inline-flex; gap: 6px; align-items: center; } .copiar input { width: 150px; }
    .rejilla { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
    .periodo-m { grid-column: 1 / -1; } .periodo-m .linea { display: flex; gap: 8px 16px; align-items: center; flex-wrap: wrap; }
    .mover { display: flex; gap: 8px; align-items: center; } .mover strong { min-width: 170px; text-align: center; font-size: 14px; } .mover button { min-width: 40px; padding: 0 10px; font-size: 18px; }
    .sub { font-size: 14px; margin: 18px 0 8px; }
    .acciones-dias { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 4px 0 8px; } .acciones-dias .crece { flex: 1; }
    .acciones-dias .todos { display: flex; gap: 8px; align-items: center; font-size: 13px; font-weight: 600; } .acciones-dias select { min-width: 200px; }
    .tabla-dias table { width: 100%; border-collapse: collapse; } .tabla-dias th, .tabla-dias td { padding: 6px 10px; border-bottom: 1px solid var(--gris-15, #f0f1f3); text-align: left; }
    .tabla-dias th { font-size: 12px; color: var(--gris-5); } .tabla-dias .ck { width: 36px; } .tabla-dias .cap { text-transform: capitalize; }
    .tabla-dias tr.elegido td { background: var(--primario-claro, #fffaeb); } .tabla-dias tr.omitido td { color: var(--gris-5); }
    .destino-fila { min-width: 220px; padding: 3px 8px; min-height: 0; height: 32px; } .tabla-dias td { padding-top: 4px; padding-bottom: 4px; } .destino-fila.cambiado { border-color: var(--primario-borde); font-weight: 700; }
    .dias { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 6px; }
    .dia { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 10px; border: 1px solid var(--gris-2); border-radius: 10px; cursor: pointer; }
    .dia.elegido { border-color: var(--primario-borde); background: var(--primario-claro); }
    .dia.omitido:not(.elegido) { opacity: .7; background: var(--gris-1); }
    .dia .fecha { display: flex; flex-direction: column; line-height: 1.15; } .dia small { color: var(--gris-5); text-transform: capitalize; }
    @media (max-width: 700px) { .cifras { grid-template-columns: 1fr 1fr; } }
  `],
})
export class Relaciones {
  private api = inject(Api);
  private avisos = inject(Avisos);
  readonly puedeRegistrar = inject(Auth).tiene(P.VIAJES_REGISTRAR);
  readonly exportador = viewChild.required(ExportarViajes);
  private visor = viewChild.required(VisorPdf);

  // Fase 11: pestañas del módulo
  readonly pestana = signal<'placa' | 'generar' | 'generadas'>('placa');
  readonly sugerencias = computed(() => [...new Set<string>([...(this.datos()?.filas || []).map((x: any) => x.placa), ...(this.datos()?.filas || []).map((x: any) => x.conductor)].filter(Boolean))].sort());
  tarde(x: any) { const d = Math.floor((new Date(x.reportado).getTime() - new Date(x.fecha).getTime()) / 864e5); return x.reportado && d > 3 ? d : 0; }
  readonly PERIODOS: { v: Periodo; t: string }[] = [{ v: 'hoy', t: 'Hoy' }, { v: 'semana', t: 'Semana' }, { v: 'quincena', t: 'Quincena' }, { v: 'mes', t: 'Mes' }];
  readonly periodo = signal<Periodo>('quincena');
  f = { cliente: '', placa: '', ...rangoPeriodo('quincena')! };

  readonly clientes = signal<any[]>([]);
  readonly clientesActivos = computed(() => this.clientes().filter(c => c.activo !== false));
  readonly tarifas = signal<any[]>([]);
  readonly datos = signal<any>(null);
  readonly placas = computed(() => [...new Set<string>((this.datos()?.filas || []).map((x: any) => x.placa))].sort());
  readonly utilidad = computed(() => (this.datos()?.filas || []).reduce((a: number, x: any) => a + (x.utilidad || 0), 0));
  readonly copiando = signal('');
  fechaCopia = hoy();

  // Cambios de otros usuarios: la pantalla se actualiza sola
  private enVivo = inject(EnVivo).al(['viajes', 'gestion', 'maestros', 'rndc'], () => this.cargar());

  constructor() { this.iniciar(); }

  private async iniciar() {
    try {
      const [c, t] = await Promise.all([this.api.get<any[]>('/maestros/clientes'), this.api.get<any[]>('/maestros/tarifas')]);
      this.clientes.set(c); this.tarifas.set(t);
    } catch (e) { this.avisos.error(e); }
    this.cargar();
  }

  private turno = new Turno();
  // «Placa o conductor»: una placa (ABC123) busca por placa; lo demás, por el nombre del conductor
  private filtros() {
    const b = String(this.f.placa || '').trim(); const esPlaca = /^[A-Za-z]{3}[\s-]?\d{2,3}[A-Za-z]?$/.test(b) || /^[A-Za-z0-9]{5,6}$/.test(b) && /\d/.test(b);
    return { ...this.f, placa: esPlaca ? b.toUpperCase() : '', conductor: esPlaca ? '' : b };
  }
  async cargar() {
    const vigente = this.turno.tomar();
    try {
      const d = await this.api.get('/gestion/relaciones/viajes', { agrupar: 'empresa', ...this.filtros() });
      if (vigente()) this.datos.set(d as any);
    } catch (e) { if (vigente()) this.avisos.error(e); }
  }

  elegirPeriodo(p: Periodo) { this.periodo.set(p); this.f = { ...this.f, ...rangoPeriodo(p)! }; this.cargar(); }
  finalizar() { this.f = { ...this.f, cliente: '', placa: '' }; this.cargar(); }

  empezarCopia(x: any) {
    const d = new Date(x.fecha); d.setUTCDate(d.getUTCDate() + 1);
    this.fechaCopia = d.toISOString().slice(0, 10);
    this.copiando.set(x._id);
  }
  async copiar(x: any) {
    try {
      const r = await this.api.post<any>(`/gestion/relaciones/copiar/${x._id}`, { fecha: this.fechaCopia });
      this.avisos.ok(`Viaje N° ${x.numero} copiado como N° ${r.numero}`);
      this.copiando.set(''); this.cargar();
    } catch (e) { this.avisos.error(e); }
  }
  async eliminar(x: any) {
    try { await this.api.delete(`/viajes/${x._id}`); this.avisos.ok(`Viaje N° ${x.numero} eliminado`); this.cargar(); }
    catch (e) { this.avisos.error(e); }
  }

  // Viaje por viaje con los filtros de la pantalla: lo cobrado menos lo pagado, la retefuente y el FOPAT
  cobradoPagado(formato: 'pdf' | 'xlsx') {
    const p = { ...this.filtros(), formato };
    if (formato === 'pdf') this.visor().ver('/gestion/relaciones/cobrado-pagado', 'Cobrado contra pagado', { ...p, ver: '1' });
    else this.api.descargar('/gestion/relaciones/cobrado-pagado', p, 'cobrado_contra_pagado.xlsx').catch(e => this.avisos.error(e));
  }
  informe(formato: 'pdf' | 'xlsx') {
    const p = { desde: this.f.desde, hasta: this.f.hasta, cliente: this.f.cliente, formato };
    if (formato === 'pdf') this.visor().ver('/gestion/relaciones/informe', 'Informe de utilidad por empresa', { ...p, ver: '1' });
    else this.api.descargar('/gestion/relaciones/informe', p, 'informe_utilidad.xlsx').catch(e => this.avisos.error(e));
  }

  // ── Relación por correo ──
  private autorizacion = inject(AutorizacionAdmin);
  readonly correo = signal<any>(null);
  abrirCorreo() { const c = { cliente: this.f.cliente, para: '', cc: '', adjuntos: [] as any[] }; this.destinatariosDe(c); this.correo.set(c); }
  destinatariosDe(c: any) {
    const cli = this.clientes().find(x => x._id === c.cliente);
    c.para = (cli?.enviosRelaciones?.destinatarios || []).join(', '); c.cc = (cli?.enviosRelaciones?.cc || []).join(', ');
  }
  nombresAdjuntos(c: any) { return c.adjuntos.map((a: any) => a.nombre).join(', '); }
  async leerAdjuntos(ev: Event, c: any) { c.adjuntos = await leerArchivos(ev, this.avisos); }
  async enviarCorreo() {
    const c = this.correo(); const lista = (t: string) => String(t || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
    this.ocupado.set(true);
    try {
      const r = await this.api.post<any>('/correo/relaciones', { cliente: c.cliente, desde: this.f.desde, hasta: this.f.hasta, destinatarios: lista(c.para), cc: lista(c.cc), adjuntos: c.adjuntos });
      if (r.estado === 'enviado') { this.avisos.ok('Relación enviada'); this.correo.set(null); } else this.avisos.mostrar(`No se envió: ${r.error}`, 'error');
    } catch (e) { this.avisos.error(e); } finally { this.ocupado.set(false); }
  }

  // ── Registro masivo ──
  readonly masivoAbierto = signal(false);
  readonly ocupado = signal(false);
  readonly previa = signal<{ placa: string; dias: any[] } | null>(null);
  readonly elegidos = signal(new Set<string>());
  readonly placasConductor = signal<string[]>([]);
  m: any = {};
  readonly tarifasCliente = computed(() => this.tarifas().filter(t => (t.cliente?._id || t.cliente) === this.mCliente() && t.activo !== false));
  readonly mCliente = signal('');

  // Periodo completo (semana de lunes a domingo, quincena o mes), y con ‹ › el anterior o el siguiente
  readonly PERIODOS_M: { v: PeriodoM; t: string }[] = [{ v: 'semana', t: 'Semana' }, { v: 'quincena', t: 'Quincena' }, { v: 'mes', t: 'Mes' }];
  readonly mPeriodo = signal<PeriodoM | 'otro'>('quincena');
  elegirPeriodoM(p: PeriodoM, dia = new Date()) { this.mPeriodo.set(p); Object.assign(this.m, periodoCompleto(p, dia)); this.previa.set(null); }
  moverPeriodoM(n: 1 | -1) {
    const p = this.mPeriodo(); if (p === 'otro') return;
    // El día antes de empezar o el día después de terminar cae en el periodo vecino
    const d = new Date(`${n < 0 ? this.m.desde : this.m.hasta}T12:00:00`); d.setDate(d.getDate() + n);
    this.elegirPeriodoM(p, d);
  }
  textoPeriodoM() {
    const a = new Date(`${this.m.desde}T12:00:00`); const b = new Date(`${this.m.hasta}T12:00:00`);
    const mes = (x: Date) => x.toLocaleDateString('es-CO', { month: 'long' });
    return `${a.getDate()}${a.getMonth() === b.getMonth() ? '' : ` de ${mes(a)}`} al ${b.getDate()} de ${mes(b)}`;
  }
  abrirMasivo() {
    this.m = { cliente: this.f.cliente, tarifaRef: '', destino: '', conductor: '', placa: this.f.placa.toUpperCase(), ...periodoCompleto('quincena'),
      cantidad: 1, planilla: '', incluirSabados: false, conAuxiliar: false, diasAuxiliar: null, requiereManifiesto: false };
    this.mPeriodo.set('quincena');
    this.destinosDia.set({}); this.marcadosDestino.set(new Set()); this.destinoMarcados = '';
    this.mCliente.set(this.m.cliente);
    this.previa.set(null); this.placasConductor.set([]);
    this.masivoAbierto.set(true);
  }
  elegirDestino() { this.m.destino = this.tarifasCliente().find(t => t._id === this.m.tarifaRef)?.destino || ''; }
  elegirConductor(t: any) {
    const placas: string[] = t?.placas || [];
    this.placasConductor.set(placas);
    if (placas.length && !this.m.placa) this.m.placa = placas[0];
    this.previa.set(null);
  }
  masivoValido() {
    return !!(this.m.cliente && this.m.destino && this.m.conductor && /^[A-Z0-9]{5,6}$/.test(this.m.placa || '') && this.m.desde && this.m.hasta && this.m.desde <= this.m.hasta);
  }
  private cuerpo() {
    const c: any = { ...this.m };
    if (!c.tarifaRef) delete c.tarifaRef;
    if (c.diasAuxiliar === null || c.diasAuxiliar === '') delete c.diasAuxiliar;
    return c;
  }
  async verDias() {
    this.ocupado.set(true);
    try {
      const pv = await this.api.post<any>('/gestion/relaciones/masivo/previa', this.cuerpo());
      this.previa.set(pv);
      this.elegidos.set(new Set(pv.dias.filter((x: any) => x.registrar).map((x: any) => x.fecha)));
    } catch (e) { this.avisos.error(e); }
    finally { this.ocupado.set(false); }
  }
  // Fase 11: otro destino para algunos días (como «Destino para los marcados» de la plantilla)
  readonly destinosDia = signal<Record<string, string>>({});
  readonly marcadosDestino = signal(new Set<string>());
  destinoMarcados = '';
  destinoDe(f: string) { const id = this.destinosDia()[f]; return id ? `✎ ${this.tarifasCliente().find(t => t._id === id)?.destino || ''}` : this.m.destino; }
  marcarDestino(f: string) { const s = new Set(this.marcadosDestino()); if (s.has(f)) s.delete(f); else s.add(f); this.marcadosDestino.set(s); }
  aplicarDestino() {
    const d = { ...this.destinosDia() };
    for (const f of this.marcadosDestino()) { if (this.destinoMarcados && this.destinoMarcados !== this.m.tarifaRef) d[f] = this.destinoMarcados; else delete d[f]; }
    this.destinosDia.set(d); this.marcadosDestino.set(new Set());
  }
  destinoFila(f: string, id: string) { const d = { ...this.destinosDia() }; if (id && id !== this.m.tarifaRef) d[f] = id; else delete d[f]; this.destinosDia.set(d); }
  destinoATodos() { if (!this.destinoMarcados) return; for (const f of this.elegidos()) this.destinoFila(f, this.destinoMarcados); setTimeout(() => (this.destinoMarcados = ''), 0); }
  desmarcarTodo() { this.elegidos.set(new Set()); }
  marcarHabiles() { this.elegidos.set(new Set((this.previa()?.dias || []).filter((x: any) => x.registrar).map((x: any) => x.fecha))); }
  alternarDia(f: string) {
    const s = new Set(this.elegidos());
    if (s.has(f)) s.delete(f); else s.add(f);
    this.elegidos.set(s);
  }
  async registrarMasivo() {
    this.ocupado.set(true);
    try {
      const dias = [...this.elegidos()];
      const destinos = Object.fromEntries(Object.entries(this.destinosDia()).filter(([f]) => dias.includes(f)));
      const cuerpo = { ...this.cuerpo(), dias, destinos };
      let r: any;
      try { r = await this.api.post<any>('/gestion/relaciones/masivo', cuerpo); }
      catch (e) {
        // Documentos vencidos: solo con la autorización del administrador
        const vencidos = AutorizacionAdmin.vencidosDe(e);
        if (!vencidos) throw e;
        const aut = await this.autorizacion.pedir(vencidos);
        if (!aut) return;
        r = await this.api.post<any>('/gestion/relaciones/masivo', { ...cuerpo, autorizacion: aut });
      }
      this.avisos.ok(`${r.creados.length} viaje(s) registrados: N° ${r.creados[0]}${r.creados.length > 1 ? ` a ${r.creados[r.creados.length - 1]}` : ''}`);
      this.masivoAbierto.set(false);
      this.f = { ...this.f, cliente: this.m.cliente, placa: this.m.placa };
      this.cargar();
    } catch (e) { this.avisos.error(e); }
    finally { this.ocupado.set(false); }
  }
}
