import { Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import * as L from 'leaflet';
import { Api } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { Confirmar } from './confirmar';
import { FORMATOS } from './formato';
import { Icono } from './icono';

export interface Momento { fecha: string; hora: string }
interface Lugar { lat: number; lng: number; radio: number }
export interface PuntoPiloto {
  codigo: 1 | 2; nombre: string; sede: { numId: string; sede: string; nombre: string; nombreSede: string; direccion: string }; cita: string | null; ubicacion: Lugar | null; masCerca: number | null;
  detectado: { llegada: Momento; salida: Momento | null; minutos: number; dentro: boolean; avisos: string[]; frenteACita: number | null; vencido: boolean } | null;
  noAparecio: { ahora: boolean; desde: string | null }; registro: any;
}
export interface DetallePiloto {
  viaje: { _id: string; numero: number; placa: string; conductor: string; cliente: string; destino: string; manifiesto: string; radicado: string };
  urbano: boolean; activo: boolean; recorrido: { lat: number; lng: number; hora: string }[]; paradas: { lat: number; lng: number; desde: string; hasta: string; minutos: number }[];
  destino: { lat: number; lng: number; nombre: string } | null; puntos: PuntoPiloto[]; novedades: Record<string, string>; envios: any[];
}
const COLOR: Record<number, string> = { 1: '#dca300', 2: '#12804a' };
const vacio = (): Momento => ({ fecha: '', hora: '' });
const ms = (m: Momento) => (m.fecha && m.hora ? new Date(`${m.fecha}T${m.hora}:00-05:00`).getTime() : NaN);

/** Primer problema de las horas que se van a confirmar ('' = están bien). El servidor las vuelve a revisar. */
export function problemaHoras(llegada: Momento, salida: Momento, sinSalida: boolean, ahora = Date.now()): string {
  const a = ms(llegada); const b = ms(salida);
  if (Number.isNaN(a)) return 'Falta la hora de llegada.';
  if (a > ahora) return 'La llegada no puede ser futura.';
  if (sinSalida) return ahora - a < 72 * 3600e3 ? '«Sigue en el sitio» solo se reporta después de 72 horas.' : '';
  if (Number.isNaN(b)) return 'Falta la hora de salida.';
  if (b > ahora) return 'La salida no puede ser futura.';
  return b <= a ? 'La salida debe ser después de la llegada.' : '';
}
export function duracionTexto(min: number): string { const m = Math.abs(Math.round(min)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; }

// Piloto del monitoreo GPS (procesos 60 y 46): revisar la llegada y la salida que vio Sur Track y probarlas en el simulador.
@Component({
  selector: 'app-piloto-gps',
  imports: [FormsModule, Icono, Confirmar, ...FORMATOS],
  template: `
    <div class="aviso-piloto" role="note"><span class="sello">Simulador</span>
      <p><strong>Es una prueba: nada de esta pestaña llega al RNDC.</strong> Revise las horas que detectó el GPS y confírmelas para ver qué respondería. El envío real se activa cuando estén el certificado técnico y el usuario de monitoreo.</p></div>
    <div class="piloto">
      <aside class="tarjeta lista">
        <div class="campo"><label for="pg-q">Buscar viaje</label><input id="pg-q" type="search" [ngModel]="q()" (ngModelChange)="q.set($event)" placeholder="Placa, manifiesto o destino" /></div>
        @if (cargando()) { <span class="esqueleto" style="height:64px"></span><span class="esqueleto" style="height:64px"></span> }
        <ul>
          @for (v of visibles(); track v._id) {
            <li><button type="button" class="viaje" [class.elegido]="d()?.viaje?._id === v._id" [attr.aria-pressed]="d()?.viaje?._id === v._id" (click)="abrir(v._id)">
              <span class="cab"><strong>{{ v.placa }}</strong><small>N° {{ v.numero }} · {{ v.fecha | dia }}</small></span>
              <span class="dest">{{ v.destino }}</span>
              <span class="marcas">@if (v.urbano) { <span class="chip sin-punto">Urbano, no aplica</span> } @else {
                <span class="paso" [class.hecho]="probado(v, 1)">Cargue</span><span class="paso" [class.hecho]="probado(v, 2)">Descargue</span> }
                @if (v.rastreando) { <span class="chip ok">En ruta</span> }</span>
            </button></li>
          } @empty { @if (!cargando()) { <li class="vacio"><strong>{{ q() ? 'Ningún viaje coincide' : 'No hay viajes para probar' }}</strong>{{ q() ? '' : 'Salen los viajes con manifiesto aceptado y rastreo de Sur Track de los últimos 15 días. Active el rastreo del viaje desde Viajes.' }}</li> } }
        </ul>
      </aside>

      <section class="detalle">
        @if (d(); as x) {
          <header class="titulo"><div><h2>{{ x.viaje.placa }} · {{ x.viaje.destino }}</h2>
            <p class="sutil">Manifiesto {{ x.viaje.manifiesto }}, radicado {{ x.viaje.radicado }}. {{ x.viaje.conductor }}</p></div>
            <button type="button" class="pequeno" (click)="abrir(x.viaje._id)" [disabled]="ocupado()"><app-icono nombre="reloj" [tam]="15" />Actualizar</button></header>
          @if (x.urbano) { <div class="mensaje info">Este manifiesto es municipal o urbano: no lleva monitoreo de llegada y salida.</div> }
          @if (!x.recorrido.length) { <div class="mensaje alerta">Sur Track no tiene recorrido de este viaje todavía.</div> }
          @if (ubicando(); as u) {
            <div class="ubicando" role="status"><span><strong>Ubique la sede de {{ nombre(u).toLowerCase() }}:</strong> toque el mapa o una de las paradas moradas. {{ lugar() ? 'Puede arrastrar el marcador.' : '' }}</span>
              <label>Radio <select [ngModel]="radio()" (ngModelChange)="cambiarRadio($event)" aria-label="Radio en metros"><option [ngValue]="100">100 m</option><option [ngValue]="250">250 m</option><option [ngValue]="500">500 m</option><option [ngValue]="1000">1 km</option></select></label>
              <button type="button" class="pequeno primario" [disabled]="!lugar() || ocupado()" (click)="guardarLugar()">Guardar ubicación</button>
              <button type="button" class="pequeno" (click)="ubicar(null)">Cancelar</button></div>
          }
          <div #mapa class="mapa" [class.marcando]="ubicando()" role="application" aria-label="Recorrido del vehículo y sedes de cargue y descargue"></div>

          @if (!x.urbano) {
            <div class="puntos">
              @for (p of x.puntos; track p.codigo) {
                <article class="punto" [style.--c]="color(p.codigo)">
                  <header><span class="num">{{ p.codigo }}</span><div><h3>{{ p.nombre }}</h3><small>{{ p.sede.nombre || 'Sede sin identificar' }}{{ p.sede.nombreSede ? ' · ' + p.sede.nombreSede : '' }}</small></div>
                    @if (p.registro) { <span class="chip ok">Probado</span> }</header>
                  <p class="cita"><app-icono nombre="calendario" [tam]="15" />{{ p.cita ? 'Cita: ' + (p.cita | fechaHora) : 'La remesa no tiene cita guardada' }}</p>
                  @if (p.registro; as r) {
                    <dl><div><dt>Llegada</dt><dd>{{ r.variables.FECHALLEGADA }} {{ r.variables.HORALLEGADA }}</dd></div>
                      <div><dt>Salida</dt><dd>{{ r.variables.SINSALIDA ? 'Sigue en el sitio' : r.variables.FECHASALIDA + ' ' + r.variables.HORASALIDA }}</dd></div></dl>
                    <p class="nota">Aceptado por el simulador{{ r.corregido ? ', con horas corregidas a mano' : ', con las horas del GPS' }}.</p>
                    <button type="button" class="pequeno" confirmar="¿Repetir? Otro clic" (confirmado)="repetir(r)" [disabled]="ocupado()">Anular y repetir la prueba</button>
                  } @else if (!p.ubicacion) {
                    <p class="nota">Falta decir dónde queda esta sede. Se hace una sola vez y sirve para los próximos viajes.</p>
                    <button type="button" class="primario" (click)="ubicar(p.codigo)" [disabled]="ocupado()"><app-icono nombre="ubicacion" [tam]="16" />Ubicar en el mapa</button>
                  } @else {
                    @if (p.detectado; as g) {
                      <p class="gps"><strong>{{ g.dentro ? 'En el sitio' : 'Estuvo' }} {{ duracion(g.minutos) }}</strong>@if (g.frenteACita !== null) { <span>{{ g.frenteACita > 0 ? 'Llegó ' + duracion(g.frenteACita) + ' después de la cita' : g.frenteACita < 0 ? 'Llegó ' + duracion(g.frenteACita) + ' antes de la cita' : 'Llegó a la hora de la cita' }}</span> }</p>
                      @for (a of g.avisos; track a) { <p class="ojo"><app-icono nombre="alerta" [tam]="14" />{{ a }}</p> }
                      @if (g.vencido) { <p class="ojo"><app-icono nombre="alerta" [tam]="14" />Pasaron más de 72 horas desde la llegada: el RNDC ya no recibiría este registro.</p> }
                    } @else { <p class="ojo"><app-icono nombre="alerta" [tam]="14" />{{ sinVisita(p) }} Revise la ubicación o escriba las horas.</p> }
                    @let f = horas()[p.codigo];
                    <fieldset><legend>Llegada</legend><input type="date" aria-label="Fecha de llegada" [ngModel]="f.llegada.fecha" (ngModelChange)="poner(p.codigo, 'llegada', 'fecha', $event)" /><input type="time" aria-label="Hora de llegada" [ngModel]="f.llegada.hora" (ngModelChange)="poner(p.codigo, 'llegada', 'hora', $event)" /></fieldset>
                    @if (!f.sinSalida) { <fieldset><legend>Salida</legend><input type="date" aria-label="Fecha de salida" [ngModel]="f.salida.fecha" (ngModelChange)="poner(p.codigo, 'salida', 'fecha', $event)" /><input type="time" aria-label="Hora de salida" [ngModel]="f.salida.hora" (ngModelChange)="poner(p.codigo, 'salida', 'hora', $event)" /></fieldset> }
                    <label class="casilla"><input type="checkbox" [ngModel]="f.sinSalida" (ngModelChange)="sinSalida(p.codigo, $event)" />Sigue en el sitio después de 72 horas</label>
                    @if (problema(p.codigo); as t) { <p class="nota">{{ t }}</p> }
                    @if (respuesta()[p.codigo]; as t) { <div class="mensaje error" role="alert">{{ t }}</div> }
                    <div class="acciones"><button type="button" class="primario" confirmar="¿Horas correctas? Otro clic" (confirmado)="probar(p.codigo)" [disabled]="!!problema(p.codigo) || ocupado()">Confirmar y probar</button>
                      <button type="button" (click)="ubicar(p.codigo)" [disabled]="ocupado()">Mover sede</button></div>
                  }
                </article>
              }
            </div>

            <details class="tarjeta novedad"><summary>Reportar una novedad (cuando no hay llegada ni salida)</summary>
              <div class="formulario">
                <div class="campo"><label for="pg-n">Novedad</label><select id="pg-n" [ngModel]="novedad()" (ngModelChange)="novedad.set($event)"><option value="">Seleccione…</option>@for (n of novedades(); track n[0]) { <option [value]="n[0]">{{ n[1] }}</option> }</select></div>
                @if (novedad() === '1' || novedad() === '6') { <div class="campo"><label for="pg-np">Punto</label><select id="pg-np" [ngModel]="puntoNovedad()" (ngModelChange)="puntoNovedad.set($event)"><option value="1">Cargue</option><option value="2">Descargue</option></select>
                  @if (novedad() === '1') { <small>Solo se recibe entre 24 y 25 horas después de la cita{{ desdeNovedad() ? ': desde ' + (desdeNovedad() | fechaHora) : '' }}.</small> }</div> }
              </div>
              <button type="button" confirmar="¿Probar esta novedad? Otro clic" (confirmado)="probarNovedad()" [disabled]="!novedad() || ocupado()">Probar novedad</button>
            </details>
          }
          @if (x.envios.length) {
            <section class="tarjeta"><h3>Pruebas de este viaje</h3><ul class="pruebas">
              @for (e of x.envios; track e._id) { <li><span class="chip" [class.ok]="e.ok && !e.anulado" [class.error]="!e.ok">{{ e.anulado ? 'Anulada' : e.ok ? 'Aceptada' : 'Rechazada' }}</span>
                <span><strong>{{ e.proceso === 60 ? 'Llegada y salida · ' + nombre(e.punto) : 'Novedad · ' + (x.novedades[e.variables.CODNOVEDAD] || '') }}</strong><small>{{ e.createdAt | fechaHora }}{{ e.mensaje ? ' · ' + e.mensaje : '' }}</small></span></li> }
            </ul></section>
          }
        } @else if (abriendo()) { <span class="esqueleto" style="height:420px"></span> }
        @else { <div class="tarjeta vacio"><strong>Elija un viaje de la lista</strong>Verá su recorrido, la hora de llegada y de salida de cada sede y qué respondería el RNDC.</div> }
      </section>
    </div>
  `,
  styles: [`
    .aviso-piloto { display: flex; gap: 14px; align-items: center; background: var(--tinta); color: var(--tinta-texto); border-radius: var(--radio-l); padding: 14px 18px; margin-bottom: 14px; border-left: 5px solid var(--amarillo); }
    .aviso-piloto p { margin: 0; font-size: 13.5px; line-height: 1.5; max-width: 95ch; } .sello { flex: none; background: var(--amarillo); color: #0d1117; font-weight: 800; font-size: 12px; border-radius: 999px; padding: 5px 12px; }
    .piloto { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 14px; align-items: start; }
    .lista { padding: 14px; display: grid; gap: 10px; } .lista ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; max-height: 68vh; overflow-y: auto; } .lista .vacio { padding: 24px 8px; font-size: 13px; }
    .viaje { justify-content: start; width: 100%; height: auto; display: grid; gap: 4px; text-align: left; justify-items: start; padding: 10px 12px; white-space: normal; font-weight: 500; }
    .viaje.elegido { background: var(--primario-claro); border-color: var(--primario-borde); box-shadow: inset 4px 0 0 var(--primario-borde); }
    .cab { display: flex; gap: 8px; align-items: baseline; } .cab small { color: var(--gris-5); } .dest { font-size: 13px; } .marcas { display: flex; gap: 6px; flex-wrap: wrap; }
    .paso { font-size: 11.5px; padding: 2px 8px; border-radius: 999px; border: 1px dashed var(--gris-3); color: var(--gris-5); } .paso.hecho { border: 1px solid var(--verde-borde); background: var(--verde-claro); color: var(--verde-texto); font-weight: 700; }
    .detalle { display: grid; gap: 14px; min-width: 0; } .titulo { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; } .titulo h2 { margin: 0; } .titulo p { margin: 4px 0 0; }
    .mapa { height: 380px; border-radius: var(--radio-l); border: 1px solid var(--gris-2); z-index: 0; } .mapa.marcando { cursor: crosshair; box-shadow: 0 0 0 3px var(--primario); }
    .ubicando { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; background: var(--primario-claro); border: 1px solid var(--primario-borde); border-radius: var(--radio); padding: 10px 14px; font-size: 13.5px; color: var(--gris-8); } .ubicando > span { flex: 1 1 260px; } .ubicando select { width: auto; min-height: 34px; }
    .puntos { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
    .punto { background: var(--gris-0); border: 1px solid var(--gris-2); border-top: 5px solid var(--c); border-radius: var(--radio-l); padding: 16px; display: grid; gap: 10px; align-content: start; } .punto p { margin: 0; }
    .punto header { display: flex; gap: 10px; align-items: center; } .punto header div { flex: 1; min-width: 0; } .punto h3 { margin: 0; } .punto header small { color: var(--gris-5); }
    .num { width: 34px; height: 34px; flex: none; display: grid; place-items: center; border-radius: 50%; background: var(--c); color: #0d1117; font-weight: 800; } .punto:last-child .num { color: #fff; }
    .cita, .ojo { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; } .cita { color: var(--gris-6); } .ojo { color: var(--ambar-texto); } .nota { font-size: 13px; color: var(--gris-5); }
    .gps { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; background: var(--gris-1); border-radius: var(--radio); padding: 10px 12px; font-size: 13px; } .gps strong { font-size: 16px; }
    fieldset { border: 0; margin: 0; padding: 0; display: grid; grid-template-columns: 1.3fr 1fr; gap: 8px; } legend { font-size: 13px; font-weight: 600; padding: 0 0 5px; margin: 0; background: none; color: inherit; text-transform: none; letter-spacing: 0; border-radius: 0; } fieldset input { min-width: 0; }
    dl { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 0; } dl div { background: var(--verde-claro); border-radius: var(--radio); padding: 8px 12px; } dt { font-size: 12px; color: var(--verde-texto); } dd { margin: 0; font-weight: 700; font-variant-numeric: tabular-nums; }
    .acciones { display: flex; gap: 8px; flex-wrap: wrap; } .novedad summary { cursor: pointer; font-weight: 650; } .novedad .formulario { margin: 14px 0 12px; }
    .pruebas { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 8px; } .pruebas li { display: flex; gap: 10px; align-items: flex-start; font-size: 13px; } .pruebas small { display: block; color: var(--gris-5); }
    @media (max-width: 960px) { .piloto { grid-template-columns: minmax(0, 1fr); } .lista ul { max-height: 260px; } .mapa { height: 320px; } .aviso-piloto { flex-direction: column; align-items: flex-start; } }
  `],
})
export class PilotoGps implements OnDestroy {
  private api = inject(Api); private avisos = inject(Avisos);
  readonly viajes = signal<any[]>([]); readonly cargando = signal(false); readonly abriendo = signal(false); readonly ocupado = signal(false);
  readonly q = signal(''); readonly d = signal<DetallePiloto | null>(null);
  readonly horas = signal<Record<number, { llegada: Momento; salida: Momento; sinSalida: boolean }>>({});
  readonly respuesta = signal<Record<number, string>>({});
  readonly ubicando = signal<1 | 2 | null>(null); readonly lugar = signal<{ lat: number; lng: number } | null>(null); readonly radio = signal(250);
  readonly novedad = signal(''); readonly puntoNovedad = signal('1');
  readonly novedades = computed(() => Object.entries(this.d()?.novedades || {}));
  readonly desdeNovedad = computed(() => this.d()?.puntos.find(p => String(p.codigo) === this.puntoNovedad())?.noAparecio.desde || null);
  readonly visibles = computed(() => { const t = this.q().toLowerCase().trim(); return this.viajes().filter(v => !t || `${v.placa} ${v.manifiesto} ${v.destino} ${v.numero} ${v.conductor}`.toLowerCase().includes(t)); });
  readonly duracion = duracionTexto;
  private caja = viewChild<ElementRef<HTMLDivElement>>('mapa'); private mapa: L.Map | null = null; private marcador: L.Marker | null = null; private circulo: L.Circle | null = null;
  private turno = 0;

  constructor() { this.cargar(); }
  ngOnDestroy() { this.turno++; this.mapa?.remove(); }
  nombre(c: number) { return c === 1 ? 'Cargue' : 'Descargue'; }
  color(c: number) { return COLOR[c]; }
  distancia(m: number) { return m >= 1000 ? `${(m / 1000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} km` : `${m} m`; }
  sinVisita(p: PuntoPiloto) {
    const tras = p.codigo === 2 ? ' después del cargue' : '';
    if (p.masCerca === null) return 'No hay recorrido para buscar la llegada.';
    return p.ubicacion && p.masCerca <= p.ubicacion.radio ? `El vehículo pasó por esta sede, pero el GPS no vio que se quedara 5 minutos${tras}.` : `El GPS no lo vio en esta sede: lo más cerca que pasó fue a ${this.distancia(p.masCerca)}.`;
  }
  probado(v: any, punto: number) { return v.probados.some((p: any) => p.proceso === 60 && p.punto === punto); }

  async cargar() {
    this.cargando.set(true);
    try { this.viajes.set((await this.api.get<any>('/rndc/piloto-gps')).viajes); } catch (e) { this.avisos.error(e); } finally { this.cargando.set(false); }
  }
  async abrir(id: string) {
    const t = ++this.turno; this.abriendo.set(true);
    if (this.d()?.viaje._id !== id) { this.mapa?.remove(); this.mapa = null; this.d.set(null); this.novedad.set(''); }
    try { const x = await this.api.get<DetallePiloto>(`/rndc/piloto-gps/viajes/${id}`); if (t === this.turno) this.recibir(x); }
    catch (e) { if (t === this.turno) this.avisos.error(e); } finally { if (t === this.turno) this.abriendo.set(false); }
  }
  private recibir(x: DetallePiloto) {
    this.horas.set(Object.fromEntries(x.puntos.map(p => [p.codigo, { llegada: { ...(p.detectado?.llegada || vacio()) }, salida: { ...(p.detectado?.salida || vacio()) }, sinSalida: false }])));
    this.respuesta.set({}); this.d.set(x); this.ubicar(null);
  }
  poner(c: number, cual: 'llegada' | 'salida', campo: 'fecha' | 'hora', valor: string) { this.horas.update(h => ({ ...h, [c]: { ...h[c], [cual]: { ...h[c][cual], [campo]: valor } } })); }
  sinSalida(c: number, si: boolean) { this.horas.update(h => ({ ...h, [c]: { ...h[c], sinSalida: si } })); }
  problema(c: number) { const h = this.horas()[c]; return h ? problemaHoras(h.llegada, h.salida, h.sinSalida) : ''; }

  // ── Envíos al simulador ──
  private async enviar(ruta: string, cuerpo: any, bien: string): Promise<any> {
    const x = this.d(); if (!x || this.ocupado()) return null;
    this.ocupado.set(true);
    try {
      const r = await this.api.post<any>(`/rndc/piloto-gps/viajes/${x.viaje._id}/${ruta}`, cuerpo);
      if (r.ok) this.avisos.ok(bien);
      const antes = this.horas();
      await this.abrir(x.viaje._id); this.cargar();
      if (!r.ok) this.horas.set(antes);
      return r;
    } catch (e) { this.avisos.error(e); return null; } finally { this.ocupado.set(false); }
  }
  async probar(c: number) {
    const h = this.horas()[c];
    const r = await this.enviar('registro', { punto: c, llegada: h.llegada, salida: h.sinSalida ? null : h.salida, sinSalida: h.sinSalida }, `${this.nombre(c)}: el simulador lo aceptó`);
    if (r && !r.ok) this.respuesta.update(x => ({ ...x, [c]: r.mensaje }));
  }
  async probarNovedad() {
    const n = Number(this.novedad());
    const r = await this.enviar('novedad', { novedad: n, punto: [1, 6].includes(n) ? Number(this.puntoNovedad()) : null }, 'El simulador aceptó la novedad');
    if (r?.ok) this.novedad.set(''); else if (r) this.avisos.mostrar(r.mensaje, 'error');
  }
  async repetir(e: any) {
    const r = await this.enviar(`registros/${e._id}/anular`, { motivo: 'Repetir la prueba' }, 'Prueba anulada: ya puede repetirla');
    if (r && !r.ok) this.avisos.mostrar(r.mensaje, 'error');
  }

  // ── Ubicación de la sede y mapa ──
  ubicar(c: 1 | 2 | null) {
    const p = this.d()?.puntos.find(y => y.codigo === c); const u = p?.ubicacion;
    this.ubicando.set(c); this.radio.set(u?.radio || 250); this.lugar.set(u ? { lat: u.lat, lng: u.lng } : null);
    setTimeout(() => { this.pintar(!c); if (c) this.caja()?.nativeElement.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); }, 0);
  }
  cambiarRadio(r: number) { this.radio.set(r); this.circulo?.setRadius(r); }
  marcar(lat: number, lng: number) { if (!this.ubicando()) return; this.lugar.set({ lat, lng }); this.dibujarLugar(); }
  async guardarLugar() {
    const x = this.d(); const u = this.lugar(); const c = this.ubicando(); if (!x || !u || !c) return;
    this.ocupado.set(true);
    try { this.recibir(await this.api.put<DetallePiloto>(`/rndc/piloto-gps/viajes/${x.viaje._id}/ubicacion`, { punto: c, ...u, radio: this.radio() })); this.avisos.ok('Ubicación guardada: se buscó la llegada y la salida'); }
    catch (e) { this.avisos.error(e); } finally { this.ocupado.set(false); }
  }
  private capas: L.LayerGroup | null = null;
  private pintar(encuadrar: boolean) {
    const el = this.caja()?.nativeElement; const x = this.d(); if (!el || !x) return;
    if (!this.mapa) {
      this.mapa = L.map(el).setView([1.2136, -77.2811], 9);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap', className: 'mapa-suave' }).addTo(this.mapa);
      this.mapa.on('click', (e: L.LeafletMouseEvent) => this.marcar(e.latlng.lat, e.latlng.lng));
    }
    this.capas?.remove(); this.marcador = null; this.circulo = null;
    const g = this.capas = L.layerGroup().addTo(this.mapa); const limites: L.LatLngTuple[] = [];
    if (x.recorrido.length > 1) { const pts = x.recorrido.map(p => [p.lat, p.lng] as L.LatLngTuple); L.polyline(pts, { color: '#e0ad00', weight: 5, opacity: .9 }).addTo(g); limites.push(...pts); }
    for (const p of x.paradas) {
      L.circleMarker([p.lat, p.lng], { radius: 9, color: '#fff', weight: 2, fillColor: '#7c3aed', fillOpacity: 1 }).bindTooltip(`Parada de ${duracionTexto(p.minutos)}`)
        .on('click', (e) => { L.DomEvent.stopPropagation(e); this.marcar(p.lat, p.lng); }).addTo(g);
    }
    for (const p of x.puntos) {
      if (!p.ubicacion || p.codigo === this.ubicando()) continue;
      const u = p.ubicacion; L.circle([u.lat, u.lng], { radius: u.radio, color: COLOR[p.codigo], weight: 2, fillOpacity: .12 }).addTo(g);
      L.marker([u.lat, u.lng], { icon: this.pin(p.codigo), title: p.nombre }).addTo(g); limites.push([u.lat, u.lng]);
    }
    if (this.lugar() && this.ubicando()) this.dibujarLugar();
    if (encuadrar && limites.length) this.mapa.fitBounds(L.latLngBounds(limites), { padding: [40, 40], maxZoom: 15 });
  }
  private pin(c: number) { return L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15], html: `<div style="width:30px;height:30px;border-radius:50%;background:${COLOR[c]};color:${c === 1 ? '#0d1117' : '#fff'};border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.45);display:grid;place-items:center;font:800 13px system-ui">${c}</div>` }); }
  private dibujarLugar() {
    const u = this.lugar(); const c = this.ubicando(); if (!u || !c || !this.capas) return;
    if (!this.marcador) {
      this.circulo = L.circle([u.lat, u.lng], { radius: this.radio(), color: COLOR[c], weight: 2, fillOpacity: .15, interactive: false }).addTo(this.capas);
      this.marcador = L.marker([u.lat, u.lng], { icon: this.pin(c), draggable: true, title: this.nombre(c) }).addTo(this.capas);
      this.marcador.on('drag', () => { const p = this.marcador!.getLatLng(); this.circulo!.setLatLng(p); });
      this.marcador.on('dragend', () => { const p = this.marcador!.getLatLng(); this.lugar.set({ lat: p.lat, lng: p.lng }); });
    } else { this.marcador.setLatLng([u.lat, u.lng]); this.circulo!.setLatLng([u.lat, u.lng]); }
  }
}
