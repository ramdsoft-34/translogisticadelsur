import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Api } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { AsistenteService } from '../core/asistente.service';
import { FilaViaje, PdfAsistente, TarjetaAccion, TarjetaAsistente, TarjetaPersonas, TarjetaResumen, TarjetaVehiculo, TarjetaViajes, Tono } from '../core/asistente-tarjetas';
import { Icono } from './icono';
import { PesosPipe } from './formato';

const CHIP: Record<Tono, string> = { '': 'chip', ok: 'chip ok', info: 'chip marca', alerta: 'chip alerta', error: 'chip error' };

// Tarjeta de resultados dentro del chat: viajes con sus PDF, vehículo, personas, resumen y la confirmación de un envío.
@Component({
  selector: 'app-asistente-tarjeta',
  imports: [Icono, PesosPipe, NgTemplateOutlet],
  template: `
    @switch (t().tipo) {
      @case ('viajes') { <ng-container [ngTemplateOutlet]="lista" [ngTemplateOutletContext]="{ $implicit: viajes() }" /> }
      @case ('documentos') { <ng-container [ngTemplateOutlet]="lista" [ngTemplateOutletContext]="{ $implicit: viajes() }" /> }
      @case ('vehiculo') {
        @let v = vehiculo();
        <section class="t">
          <header><span class="placa">{{ v.placa }}</span><span class="crece">@if (v.configuracion) { <small>Config. {{ v.configuracion }}</small> }</span>
            <span [class]="v.registrado ? (v.activo ? 'chip ok' : 'chip') : 'chip alerta'">{{ v.registrado ? (v.activo ? 'Activo' : 'Histórico') : 'Sin ficha' }}</span></header>
          @if (v.gps; as g) {
            <div class="gps" [class.vivo]="g.activo"><app-icono nombre="ubicacion" [tam]="19" /><div>
              <strong>{{ g.estado }}@if (g.activo && g.velocidad) { a {{ g.velocidad }} km/h }</strong>
              <small>@if (g.hora) { Última señal: {{ g.hora }}. } Viaje {{ g.viaje }} a {{ g.destino }}@if (g.faltanKm) {, a unos {{ g.faltanKm }} km en línea recta}.</small>
              @for (a of g.alertas; track a) { <small class="mal">{{ a }}</small> }
            </div></div>
            <div class="botones">
              @if (g.activo) { <button type="button" (click)="ir.emit('/monitoreo')"><app-icono nombre="camion" [tam]="16" />Ver en Monitoreo</button> }
              @if (g.lat) { <a class="boton" [href]="'https://www.google.com/maps?q=' + g.lat + ',' + g.lng" target="_blank" rel="noopener noreferrer"><app-icono nombre="ubicacion" [tam]="16" />Abrir el mapa</a> }
            </div>
          } @else { <p class="suave">Sin seguimiento por GPS.</p> }
          <dl>
            <div><dt>SOAT</dt><dd>@if (v.soat; as x) { <span [class]="chip(x.tono)">{{ x.texto }}</span> {{ x.fecha }} } @else { Sin fecha registrada }</dd></div>
            <div><dt>Técnico-mecánica</dt><dd>@if (v.rtm; as x) { <span [class]="chip(x.tono)">{{ x.texto }}</span> {{ x.fecha }} } @else { Sin fecha registrada }</dd></div>
            <div><dt>Propietario</dt><dd>{{ v.propietario?.nombre || v.propietario?.documento || 'Sin registrar' }}</dd></div>
            <div><dt>Tenedor</dt><dd>{{ v.tenedor?.nombre || v.tenedor?.documento || 'Sin registrar' }}</dd></div>
          </dl>
          @if (v.viaje; as f) { <p class="sub">{{ v.viajeAbierto ? 'Viaje en curso' : 'Último viaje' }}</p><ng-container [ngTemplateOutlet]="viaje" [ngTemplateOutletContext]="{ $implicit: f, abierto: true }" /> }
        </section>
      }
      @case ('personas') {
        @for (p of personas().filas; track p.documento) {
          <section class="t">
            <header><span class="crece"><strong>{{ p.nombre }}</strong><small>{{ p.tipoId }} {{ p.documento }}</small></span><span [class]="p.activo ? 'chip ok' : 'chip'">{{ p.activo ? 'Activo' : 'Histórico' }}</span></header>
            <dl>
              <div><dt>Celular</dt><dd>@if (p.celular) { <a [href]="'tel:' + p.celular">{{ p.celular }}</a> } @else { Sin registrar }</dd></div>
              @if (p.licencia; as l) { <div><dt>Licencia</dt><dd>{{ l.categoria }} @if (l.texto) { <span [class]="chip(l.tono || '')">{{ l.texto }}</span> {{ l.fecha }} }</dd></div> }
            </dl>
            @if (p.falta.length) { <p class="aviso"><app-icono nombre="alerta" [tam]="16" /><span>Falta: {{ p.falta.join(', ') }}.</span></p> }
            @if (p.viajes.length) { <p class="sub">Últimos viajes</p><ul class="mini">@for (x of p.viajes; track x.numero) { <li><button type="button" class="enlace" (click)="srv.preguntar('Viaje ' + x.numero)">N° {{ x.numero }}</button><span>{{ x.fecha }}</span><span>{{ x.placa }}</span><span class="crece">{{ x.destino }}</span><span [class]="chip(x.tono)">{{ x.estado }}</span></li> }</ul> }
          </section>
        }
        @if (personas().total > personas().filas.length) { <p class="suave">Hay {{ personas().total }} en total. Escribe el nombre completo o la cédula para afinar.</p> }
      }
      @case ('resumen') {
        <section class="cifras">
          @for (c of resumen().cifras; track c.texto) {
            <button type="button" [class]="'cifra ' + c.tono" [disabled]="!c.ruta" (click)="ir.emit(c.ruta!)"><strong>{{ c.valor }}</strong><span>{{ c.texto }}</span>@if (c.nota) { <small>{{ c.nota }}</small> }@if (c.dinero) { <small>{{ c.dinero | pesos }}</small> }</button>
          }
        </section>
      }
      @case ('accion') {
        @let a = accion();
        <section [class]="'t accion ' + a.estado">
          <header><span class="sello"><app-icono [nombre]="a.accion === 'expedir' ? 'documento' : 'enviar'" [tam]="18" /></span><span class="crece"><strong>{{ a.titulo }}</strong>@if (a.texto) { <small>{{ a.texto }}</small> }</span></header>
          @if (a.resultado; as r) {
            <p [class]="'final ' + (a.estado === 'lista' ? 'bien' : 'mal')" role="status"><app-icono [nombre]="a.estado === 'lista' ? 'check' : 'alerta'" [tam]="17" /><span>{{ r.texto }}</span></p>
            @for (f of r.filas; track f.id) {
              <div class="res"><strong>N° {{ f.numero }}</strong><span class="crece" [class.mal]="!f.ok">{{ f.texto }}@if (f.radicado) { <small>Radicado {{ f.radicado }}</small> }</span></div>
              @if (f.pdf; as p) { <div class="botones"><ng-container [ngTemplateOutlet]="pdf" [ngTemplateOutletContext]="{ $implicit: p }" /></div> }
            }
          } @else {
            @for (f of a.filas; track f.id) {
              <div class="envio" [class.no]="f.impide">
                <div class="linea"><strong>Viaje {{ f.numero }}</strong><span class="placa">{{ f.placa }}</span></div>
                <dl><div><dt>Conductor</dt><dd>{{ f.conductor || 'Sin conductor' }}</dd></div><div><dt>Destino</dt><dd>{{ f.destino }}</dd></div>
                  @if (a.accion === 'expedir') { <div><dt>Flete</dt><dd><b>{{ f.flete | pesos }}</b></dd></div><div><dt>Anticipo</dt><dd>{{ f.anticipo | pesos }}</dd></div> }
                  @if (f.documento) { <div><dt>Documento</dt><dd>{{ f.documento }}</dd></div> } @if (f.envios) { <div><dt>Sale por</dt><dd>{{ f.envios }}</dd></div> }</dl>
                @if (f.impide) { <p class="aviso mal"><app-icono nombre="x" [tam]="16" /><span>{{ a.filas.length > 1 ? 'No se incluye. ' : '' }}{{ f.impide }}</span></p> }
                @for (x of f.avisos; track $index) { <p class="aviso"><app-icono nombre="alerta" [tam]="16" /><span><b>{{ x.titulo }}.</b> {{ x.detalle }}</span></p> }
              </div>
            }
            @if (a.estado === 'pendiente') {
              <div class="decidir"><button type="button" class="primario" [disabled]="ocupado()" (click)="confirmar(a)"><app-icono nombre="enviar" [tam]="17" />Confirmar y enviar ahora</button>
                <button type="button" [disabled]="ocupado()" (click)="cancelar(a)">Cancelar</button></div>
            }
          }
          @switch (a.estado) {
            @case ('ejecutando') { <p class="marcha" role="status"><span class="giro" aria-hidden="true"></span>{{ a.accion === 'expedir' ? 'Enviando al RNDC. Puede tardar un par de minutos; puedes seguir trabajando.' : 'Enviando…' }}</p> }
            @case ('cancelada') { <p class="suave">Cancelado. No se envió nada.</p> }
            @case ('vencida') { <p class="suave">Esta confirmación venció y no se envió nada. Pídemelo de nuevo si todavía lo necesitas.</p> }
          }
          @if (a.accion !== 'reenviar' && (a.estado === 'imposible' || a.estado === 'error')) { <div class="botones"><button type="button" (click)="ir.emit('/manifiestos')"><app-icono nombre="documento" [tam]="16" />Abrir Manifiestos</button></div> }
        </section>
      }
    }

    <ng-template #lista let-l>
      @for (f of l.filas; track f.id) { <section class="t"><ng-container [ngTemplateOutlet]="viaje" [ngTemplateOutletContext]="{ $implicit: f, abierto: l.filas.length < 3 }" /></section> }
      @if (l.total > l.filas.length) { <p class="suave">Se muestran {{ l.filas.length }} de {{ l.total }}. Dime una placa, un cliente o una fecha para afinar.</p> }
    </ng-template>

    <ng-template #viaje let-f let-abierto="abierto">
      <details class="viaje" [open]="abierto">
        <summary><span class="crece"><strong>Viaje {{ f.numero }}</strong><small>{{ f.fecha }} · {{ f.placa }} · {{ f.destino }}</small></span><span [class]="chip(f.tono)">{{ f.estado }}</span><app-icono class="flecha" nombre="chevron" [tam]="15" /></summary>
        @if (f.nota) { <p class="aviso"><app-icono nombre="alerta" [tam]="16" /><span>{{ f.nota }}</span></p> }
        <dl>
          <div><dt>Conductor</dt><dd>{{ f.conductor || 'Sin conductor' }}</dd></div>
          <div><dt>Cliente</dt><dd>{{ f.cliente }}</dd></div>
          @if (f.manifiesto; as d) { <div><dt>Manifiesto</dt><dd><b>{{ d.numero }}</b>@if (d.radicado) { <small>Radicado {{ d.radicado }}</small> }</dd></div> }
          @if (f.remesa; as d) { <div><dt>Remesa</dt><dd><b>{{ d.numero }}</b>@if (d.radicado) { <small>Radicado {{ d.radicado }}</small> }</dd></div> }
          @if (f.soporte && f.mc) { <div><dt>Soporte</dt><dd><b>{{ f.mc }}</b></dd></div> }
          <div><dt>Flete</dt><dd>{{ f.flete | pesos }}</dd></div>
          <div><dt>Anticipo</dt><dd>{{ f.anticipo | pesos }}</dd></div>
          @if (f.whatsapp || f.whatsappCliente || f.correo) { <div class="todo"><dt>Envíos</dt><dd class="envios">
            @if (f.whatsapp; as e) { <span [class]="chip(e[1])">WhatsApp conductor: {{ e[0] }}</span> } @if (f.whatsappCliente; as e) { <span [class]="chip(e[1])">WhatsApp cliente: {{ e[0] }}</span> } @if (f.correo; as e) { <span [class]="chip(e[1])">Correo: {{ e[0] }}</span> }</dd></div> }
        </dl>
        @if (f.pdfs.length) { <div class="botones">@for (p of f.pdfs; track p.url) { <ng-container [ngTemplateOutlet]="pdf" [ngTemplateOutletContext]="{ $implicit: p }" /> }</div> }
        @else if (t().tipo === 'documentos') { <p class="suave">Ese documento todavía no está expedido.</p> }
      </details>
    </ng-template>

    <ng-template #pdf let-p>
      <span class="pdf"><button type="button" class="primario" [disabled]="bajando() === p.url" (click)="descargar(p)"><app-icono nombre="descargar" [tam]="16" />{{ bajando() === p.url ? 'Descargando…' : p.texto }}<small>PDF</small></button>
        <button type="button" class="ojo" (click)="verPdf.emit(p)" [attr.aria-label]="'Ver ' + p.texto + ' ' + p.nombre" title="Ver sin descargar"><app-icono nombre="ojo" [tam]="17" /></button></span>
    </ng-template>`,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 9px; margin-top: 11px; min-width: 0; }
    .t { border: 1px solid var(--gris-2); border-left: 4px solid var(--primario); border-radius: 12px; background: var(--gris-0); padding: 11px 12px; min-width: 0; }
    header, summary, .linea, .res { display: flex; align-items: center; gap: 9px; }
    .crece { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow-wrap: anywhere; }
    header strong, summary strong { font-size: 14.5px; line-height: 1.3; } small { font-size: 12.5px; color: var(--gris-5); line-height: 1.4; }
    .chip { flex: none; }
    .placa { flex: none; padding: 2px 8px; border-radius: 6px; border: 1.5px solid #20242c; background: #ffd23c; color: #14171d; font-weight: 800; font-size: 13px; letter-spacing: .06em; }
    summary { cursor: pointer; list-style: none; min-height: 40px; border-radius: 8px; } summary::-webkit-details-marker { display: none; } summary:focus-visible { outline: none; box-shadow: var(--anillo); }
    .flecha { flex: none; color: var(--gris-5); transition: transform var(--transicion); } details[open] .flecha { transform: rotate(180deg); }
    dl { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px; margin: 10px 0 0; } dl > div { min-width: 0; } .todo { grid-column: 1 / -1; }
    dt { font-size: 12px; color: var(--gris-5); font-weight: 600; } dd { margin: 1px 0 0; font-size: 13.5px; line-height: 1.4; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; } dd small { display: block; }
    .envios { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
    .botones { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 11px; } .botones > * { flex: 1 1 150px; } .botones button, .boton { min-height: 42px; }
    .boton { display: inline-flex; align-items: center; justify-content: center; gap: 7px; padding: 0 12px; border: 1px solid var(--gris-3); border-radius: var(--radio); color: var(--gris-8); font-size: 14px; font-weight: 600; text-decoration: none; } .boton:hover { border-color: var(--primario-borde); background: var(--primario-claro); }
    .pdf { display: flex; } .pdf .primario { flex: 1; border-radius: var(--radio) 0 0 var(--radio); } .pdf .primario small { color: inherit; opacity: .75; font-weight: 700; } .pdf .ojo { flex: none; width: 44px; padding: 0; border-left: 0; border-radius: 0 var(--radio) var(--radio) 0; }
    .gps { display: flex; gap: 9px; margin-top: 10px; padding: 9px 11px; border-radius: 10px; background: var(--gris-1); } .gps app-icono { flex: none; color: var(--primario-texto); } .gps div { display: flex; flex-direction: column; } .gps strong { font-size: 14px; } .gps.vivo { background: var(--primario-claro); }
    .sub { margin: 12px 0 4px; font-size: 12.5px; font-weight: 700; color: var(--gris-6); } .suave { margin: 9px 0 0; font-size: 13px; color: var(--gris-5); }
    .aviso { display: flex; gap: 8px; margin: 10px 0 0; padding: 8px 10px; border-radius: 9px; background: var(--ambar-claro); color: var(--ambar-texto); font-size: 13px; line-height: 1.45; } .aviso app-icono { flex: none; margin-top: 1px; } .aviso span { min-width: 0; overflow-wrap: anywhere; }
    .aviso.mal { background: var(--rojo-claro); color: var(--rojo-texto); } span.mal, small.mal { color: var(--rojo); }
    .mini { list-style: none; margin: 0; padding: 0; } .mini li { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 9px; padding: 7px 0; border-top: 1px solid var(--gris-15); font-size: 13px; } .mini .crece { flex: 1 1 80px; }
    .enlace { min-height: 28px; padding: 0; border: 0; background: none; box-shadow: none; color: var(--primario-texto); font-weight: 700; font-size: 13px; text-decoration: underline; }
    .cifras { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .cifra { flex-direction: column; align-items: flex-start; justify-content: flex-start; gap: 0; min-height: 84px; padding: 10px 12px; text-align: left; white-space: normal; border-radius: 12px; border: 1px solid var(--gris-2); border-left: 4px solid var(--gris-3); background: var(--gris-0); }
    .cifra strong { font-size: 23px; line-height: 1.15; font-variant-numeric: tabular-nums; } .cifra span { font-size: 13px; font-weight: 600; line-height: 1.3; } .cifra:disabled { opacity: 1; cursor: default; color: var(--gris-8); }
    .cifra.ok { border-left-color: var(--verde); } .cifra.alerta { border-left-color: var(--primario); } .cifra.error { border-left-color: var(--rojo); } .cifra.error strong { color: var(--rojo); }
    .accion { padding: 0; overflow: hidden; border: 1.5px solid var(--primario); } .accion > * { margin-left: 12px; margin-right: 12px; } .accion > :last-child { margin-bottom: 13px; }
    .accion header { margin: 0; padding: 11px 12px; background: var(--tinta); color: #fff; } .accion header small { color: var(--tinta-texto); } .sello { flex: none; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; background: var(--primario); color: var(--sobre-primario); }
    .accion.imposible, .accion.error { border-color: var(--rojo-borde); } .accion.lista { border-color: var(--verde-borde); } .accion.cancelada, .accion.vencida { border-color: var(--gris-3); }
    .envio { padding: 11px 0 0; } .envio + .envio { margin-top: 12px; border-top: 1px solid var(--gris-2); } .linea { justify-content: space-between; font-size: 14.5px; } .envio.no dl { opacity: .7; }
    .decidir { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; } .decidir button { width: 100%; min-height: 46px; } .decidir .primario { font-size: 15px; font-weight: 750; }
    .marcha { display: flex; align-items: center; gap: 10px; margin-top: 13px; font-size: 13.5px; line-height: 1.4; } .giro { flex: none; width: 18px; height: 18px; border: 3px solid var(--gris-2); border-top-color: var(--primario); border-radius: 50%; animation: girar .8s linear infinite; } @keyframes girar { to { transform: rotate(1turn); } }
    .final { display: flex; gap: 8px; margin-top: 12px; margin-bottom: 0; padding: 9px 11px; border-radius: 9px; font-size: 14px; font-weight: 650; line-height: 1.4; } .final app-icono { flex: none; margin-top: 1px; } .final.bien { background: var(--verde-claro); color: var(--verde-texto); } .final.mal { background: var(--rojo-claro); color: var(--rojo-texto); }
    .res { align-items: flex-start; margin-top: 10px; font-size: 13.5px; line-height: 1.45; }
    @media (prefers-reduced-motion: reduce) { .giro { animation-duration: 3s; } .flecha { transition: none; } }
  `],
})
export class AsistenteTarjeta {
  readonly t = input.required<TarjetaAsistente>();
  readonly ir = output<string>();
  readonly verPdf = output<PdfAsistente>();
  readonly srv = inject(AsistenteService);
  private api = inject(Api);
  private avisos = inject(Avisos);
  readonly bajando = signal(''); readonly ocupado = signal(false);
  private readonly ahora = signal(Date.now());

  readonly viajes = computed(() => this.t() as TarjetaViajes);
  readonly vehiculo = computed(() => this.t() as TarjetaVehiculo);
  readonly personas = computed(() => this.t() as TarjetaPersonas);
  readonly resumen = computed(() => this.t() as TarjetaResumen);
  // El estado más reciente de la acción; pasado su tiempo ya no se ofrece confirmar (el servidor tampoco la acepta)
  readonly accion = computed((): TarjetaAccion => {
    const base = this.t() as TarjetaAccion; const a = this.srv.acciones()[base.id] || base;
    return a.estado === 'pendiente' && a.vence && Date.parse(a.vence) <= this.ahora() ? { ...a, estado: 'vencida' } : a;
  });
  chip = (t: Tono) => CHIP[t] || 'chip';

  constructor() {
    effect(limpiar => {
      const t = this.t(); if (t.tipo !== 'accion' || !t.id) return;
      if (t.estado === 'ejecutando') this.srv.seguirAccion(t);   // se recargó la página mientras salía
      const falta = Date.parse(t.vence || '') - Date.now();
      if (t.estado === 'pendiente' && falta > 0) { const reloj = setTimeout(() => this.ahora.set(Date.now() + 1), falta); limpiar(() => clearTimeout(reloj)); }
    });
  }

  async descargar(p: PdfAsistente) {
    if (this.bajando()) return; this.bajando.set(p.url);
    try { await this.api.descargar(p.url, undefined, `${p.nombre}.pdf`); } catch (e) { this.avisos.error(e); } finally { this.bajando.set(''); }
  }
  confirmar(a: TarjetaAccion) { return this.decidir(() => this.srv.confirmarAccion(a)); }
  cancelar(a: TarjetaAccion) { return this.decidir(() => this.srv.cancelarAccion(a)); }
  private async decidir(hacer: () => Promise<void>) {
    if (this.ocupado()) return; this.ocupado.set(true);
    try { await hacer(); } catch (e) { this.avisos.error(e); } finally { this.ocupado.set(false); }
  }
}
export type { FilaViaje };
