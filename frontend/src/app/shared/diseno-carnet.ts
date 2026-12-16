import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, mensajeError } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { Icono } from './icono';
import { conPausa } from './lista-servidor';

interface Plantilla { id: string; nombre: string; idea: string; vertical: boolean; colores: { k: string; nombre: string; valor: string }[]; max: { frente: number; reverso: number }; textos: string[]; opciones: string[]; base: any }
interface Datos { diseno: any; guardado: boolean; logoPropio: string; logoEmpresa: string; catalogo: { plantillas: Plantilla[]; campos: { id: string; nombre: string; sale: string }[]; letras: string[] }; coloresLogo: string[]; empresa: string; conCarnet: number }

const TEXTOS: Record<string, [string, number]> = { titulo: ['Título del carnet', 40], frase: ['Frase del reverso', 40], ayudaQr: ['Texto junto al código QR', 60] };

// Personalización de carnets: cada empresa elige su plantilla y la ajusta viendo el resultado real, dibujado por el mismo
// motor que hace el carnet. Lo que se guarda aquí es lo que sale en la web, en el PDF y en la app.
@Component({
  selector: 'app-diseno-carnet',
  imports: [FormsModule, RouterLink, Icono],
  template: `
    @if (datos(); as x) {
      @if (d(); as c) {
      <div class="barra-guardar" [class.pendiente]="cambio()">
        <span>{{ x.empresa }}: plantilla <strong>{{ plantilla().nombre }}</strong>@if (cambio()) { · <strong>Hay cambios sin guardar</strong> } @else if (!x.guardado) { · Todavía no ha guardado su diseño }</span>
        <span class="acciones">
          @if (cambio() && x.guardado) { <button type="button" (click)="descartar()" [disabled]="guardando()">Descartar</button> }
          <button type="button" class="primario" (click)="guardar()" [disabled]="guardando() || (!cambio() && x.guardado) || !!problema()">{{ guardando() ? 'Guardando…' : 'Guardar diseño' }}</button></span>
      </div>
      <div class="editor">
        <div class="opciones">
          <section class="tarjeta">
            <h2>Plantilla</h2>
            <div class="plantillas" role="radiogroup" aria-label="Plantilla">
              @for (p of x.catalogo.plantillas; track p.id) {
                <button type="button" role="radio" class="plantilla" [attr.aria-checked]="c.plantilla === p.id" [class.activa]="c.plantilla === p.id" (click)="usar(p)">
                  <span class="muestra">@if (muestras()[p.id]; as m) { <img [src]="'data:image/jpeg;base64,' + m.frente" [alt]="'Plantilla ' + p.nombre" /> } @else { <span class="esqueleto"></span> }</span>
                  <strong>{{ p.nombre }}</strong><small>{{ p.idea }}</small>
                </button>
              }
            </div>
          </section>

          <section class="tarjeta">
            <h2>Colores</h2>
            <div class="colores">
              @for (k of plantilla().colores; track k.k) {
                <label class="color"><input type="color" [ngModel]="c.colores[k.k]" (ngModelChange)="poner('colores', k.k, $event)" /><span>{{ k.nombre }}<small>{{ c.colores[k.k] }}</small></span></label>
              }
            </div>
            <div class="acciones">
              @if (x.coloresLogo.length) { <button type="button" (click)="coloresDelLogo()">Usar los colores del logo</button> }
              <button type="button" class="texto" (click)="coloresOriginales()">Volver a los originales</button>
            </div>
            <div class="campo letra"><label for="dl">Tipo de letra</label>
              <select id="dl" [ngModel]="c.letra" (ngModelChange)="poner('', 'letra', $event)">@for (l of x.catalogo.letras; track l) { <option [value]="l">{{ l }}</option> }</select></div>
          </section>

          <section class="tarjeta">
            <h2>Logo</h2>
            <div class="logo-fila">
              <span class="logo-caja">@if (logoVisible()) { <img [src]="logoVisible()" alt="Logo del carnet" /> } @else { <small>Sin logo: sale el nombre de la empresa</small> }</span>
              <div><p class="sutil">{{ logo() ? 'Logo solo para el carnet.' : 'Se usa el logo de la empresa.' }}</p>
                <div class="acciones"><label class="boton"><app-icono nombre="subir" [tam]="16" />Usar otro logo<input type="file" accept="image/png,image/jpeg" (change)="elegirLogo($event)" hidden /></label>
                  @if (logo()) { <button type="button" class="texto" (click)="logo.set(''); tocar()">Usar el de la empresa</button> }</div></div>
            </div>
            <div class="formulario">
              <div class="campo"><label for="de">Cómo se ve</label><select id="de" [ngModel]="c.logo.estilo" (ngModelChange)="poner('logo', 'estilo', $event)"><option value="auto">Automático, según el fondo</option><option value="color">A color</option><option value="blanco">En blanco</option><option value="placa">Sobre una placa blanca</option></select></div>
              @if (tiene('posLogo') || tiene('posLogoLados')) {
                <div class="campo"><label for="dp">Ubicación</label><select id="dp" [ngModel]="c.logo.posicion" (ngModelChange)="poner('logo', 'posicion', $event)"><option value="izq">Izquierda</option>@if (tiene('posLogo')) { <option value="centro">Centro</option> }<option value="der">Derecha</option></select></div>
              }
              <div class="campo"><label for="dt">Tamaño</label><input id="dt" type="range" min="0.6" max="1.2" step="0.05" [ngModel]="c.logo.tam" (ngModelChange)="poner('logo', 'tam', +$event)" /></div>
            </div>
          </section>

          <section class="tarjeta">
            <h2>Datos que muestra</h2>
            <p class="sutil">Ponga cada dato adelante, atrás o en los dos lados, y ordénelos con las flechas. Entre más datos, más pequeña sale la letra.</p>
            @for (cara of caras; track cara.id) {
              <h3>{{ cara.nombre }} <small>{{ c[cara.id].length }} de {{ plantilla().max[cara.id] }}</small></h3>
              <ul class="lista">
                @for (k of c[cara.id]; track k; let i = $index; let ult = $last) {
                  <li><span>{{ nombreCampo(k) }}@if (opcional(k); as o) { <small>Si no lo tiene en {{ o }}, no sale</small> }</span>
                    <button type="button" class="texto pasar" (click)="pasar(cara.id, k)" [disabled]="!cabe(otra(cara.id), k)" [attr.aria-label]="'Pasar ' + nombreCampo(k) + (cara.id === 'frente' ? ' atrás' : ' adelante')">{{ cara.id === 'frente' ? 'Pasar atrás' : 'Pasar adelante' }}</button>
                    <button type="button" class="icono" (click)="mover(cara.id, i, -1)" [disabled]="i === 0" [attr.aria-label]="'Subir ' + nombreCampo(k)">↑</button>
                    <button type="button" class="icono" (click)="mover(cara.id, i, 1)" [disabled]="ult" [attr.aria-label]="'Bajar ' + nombreCampo(k)">↓</button>
                    <button type="button" class="icono" (click)="quitar(cara.id, k)" [attr.aria-label]="'Quitar ' + nombreCampo(k)"><app-icono nombre="x" [tam]="14" /></button></li>
                } @empty { <li class="sutil">Ningún dato</li> }
              </ul>
              @if (c[cara.id].length < plantilla().max[cara.id]) {
                <select class="agregar" [attr.aria-label]="'Agregar dato al ' + cara.nombre.toLowerCase()" #lista (change)="agregar(cara.id, lista.value); lista.value = ''">
                  <option value="">Agregar un dato…</option>@for (f of disponibles(cara.id); track f.id) { <option [value]="f.id">{{ f.nombre }}</option> }</select>
              }
            }
          </section>

          <section class="tarjeta">
            <h2>Otros detalles</h2>
            <div class="formulario">
              @if (tiene('ladoFoto')) { <div class="campo"><label for="df">Foto al lado</label><select id="df" [ngModel]="c.foto.lado" (ngModelChange)="poner('foto', 'lado', $event)"><option value="izq">Izquierdo</option><option value="der">Derecho</option></select></div> }
              @if (tiene('formaFoto')) { <div class="campo"><label for="dff">Forma de la foto</label><select id="dff" [ngModel]="c.foto.forma" (ngModelChange)="poner('foto', 'forma', $event)"><option value="redonda">Redonda</option><option value="cuadrada">Rectangular</option></select></div> }
              @if (tiene('alineacion')) { <div class="campo"><label for="da">Nombre</label><select id="da" [ngModel]="c.alineacion" (ngModelChange)="poner('', 'alineacion', $event)"><option value="izq">A la izquierda</option><option value="centro">Centrado</option></select></div> }
              @for (t of plantilla().textos; track t) { <div class="campo ancho"><label [for]="'t-' + t">{{ textos[t][0] }}</label><input [id]="'t-' + t" [maxlength]="textos[t][1]" [ngModel]="c.textos[t]" (ngModelChange)="poner('textos', t, $event)" /></div> }
              <div class="campo ancho"><label for="tm">Mensaje del reverso</label><textarea id="tm" rows="3" maxlength="220" [ngModel]="c.textos.mensaje" (ngModelChange)="poner('textos', 'mensaje', $event)"></textarea><small>{{ ayudaMensaje }}</small></div>
              <label class="casilla"><input type="checkbox" [ngModel]="c.foto.blancoNegro" (ngModelChange)="poner('foto', 'blancoNegro', $event)" />Foto en blanco y negro</label>
              <label class="casilla"><input type="checkbox" [ngModel]="c.qr" (ngModelChange)="poner('', 'qr', $event)" />Código QR para validar el carnet</label>
            </div>
            <p class="sutil">La vigencia se cambia en <a routerLink="/carnets">Carnets de conductores</a>, para toda la empresa o por conductor.</p>
          </section>
        </div>

        <aside class="previa" aria-label="Vista previa">
          <div class="previa-cab"><h2>Vista previa</h2><span class="sutil" aria-live="polite">{{ dibujando() ? 'Actualizando…' : 'Con datos de ejemplo' }}</span></div>
          @if (problema()) { <div class="mensaje error">{{ problema() }}</div> }
          @if (previa(); as p) {
            <div class="caras" [class.horizontal]="!plantilla().vertical" [class.gris]="dibujando()">
              <figure><img [src]="'data:image/jpeg;base64,' + p.frente" alt="Frente del carnet" /><figcaption>Frente</figcaption></figure>
              <figure><img [src]="'data:image/jpeg;base64,' + p.reverso" alt="Reverso del carnet" /><figcaption>Reverso</figcaption></figure>
            </div>
          } @else if (!problema()) { <span class="esqueleto alto"></span> }
          @if (x.conCarnet) { <p class="sutil">Al guardar, {{ x.conCarnet === 1 ? 'el carnet que ya hay se actualiza' : 'los ' + x.conCarnet + ' carnets que ya hay se actualizan' }} con este diseño, también en la app.</p> }
        </aside>
      </div>
      }
    } @else if (fallo()) { <div class="mensaje error">{{ fallo() }} <button type="button" class="texto" (click)="cargar()">Reintentar</button></div> }
    @else { <span class="esqueleto alto"></span> }`,
  styles: [`
    .barra-guardar { position: sticky; top: 0; z-index: 6; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 10px 14px; margin-bottom: 14px; background: var(--gris-0); border: 1px solid var(--gris-2); border-radius: var(--radio-l); font-size: 14px; }
    .barra-guardar.pendiente { border-color: var(--primario-borde); }
    .editor { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 440px); gap: 18px; align-items: start; }
    h2 { margin: 0 0 12px; } h3 { margin: 16px 0 6px; font-size: 14px; } h3 small { color: var(--gris-5); font-weight: 500; }
    .plantillas { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
    .plantilla { display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 2px; padding: 10px; text-align: left; white-space: normal; border-radius: 14px; min-height: 0; }
    .plantilla small { color: var(--gris-5); font-weight: 500; font-size: 12px; line-height: 1.35; }
    .plantilla.activa { border-color: var(--primario-borde); box-shadow: 0 0 0 2px var(--primario-borde); background: var(--primario-claro); }
    .muestra { display: grid; place-items: center; height: 150px; margin-bottom: 8px; } .muestra img { max-width: 100%; max-height: 150px; border-radius: 7px; display: block; } .muestra .esqueleto { width: 70%; height: 130px; }
    .colores { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 12px; }
    .color { display: flex; align-items: center; gap: 10px; font-size: 13.5px; font-weight: 600; cursor: pointer; } .color small { display: block; font-weight: 500; color: var(--gris-5); }
    .color input { width: 46px; height: 40px; min-height: 0; padding: 3px; border-radius: 10px; cursor: pointer; flex: none; }
    .letra { max-width: 280px; margin-top: 14px; }
    .logo-fila { display: flex; gap: 16px; align-items: center; margin-bottom: 14px; flex-wrap: wrap; } .logo-fila p { margin: 0 0 8px; }
    .logo-caja { width: 170px; height: 92px; display: grid; place-items: center; background: #fff; border: 1px solid var(--gris-2); border-radius: 12px; padding: 8px; text-align: center; color: #667; } .logo-caja img { max-width: 100%; max-height: 74px; }
    label.boton { cursor: pointer; }
    .lista { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; } .lista li { display: flex; align-items: center; gap: 4px; padding: 4px 4px 4px 12px; background: var(--gris-1); border-radius: 10px; font-size: 14px; } .lista li span { flex: 1; min-width: 0; } .lista li small { display: block; font-size: 12px; color: var(--gris-5); } .pasar { min-height: 0; padding: 4px 8px; font-size: 13px; white-space: nowrap; } .lista li.sutil { padding: 9px 12px; }
    button.icono { min-height: 0; width: 32px; height: 32px; padding: 0; border-radius: 8px; box-shadow: none; background: transparent; border-color: transparent; } button.icono:hover:not(:disabled) { background: var(--gris-0); }
    .agregar { margin-top: 6px; max-width: 280px; } .casilla { align-self: end; }
    .previa { position: sticky; top: 72px; background: var(--gris-0); border: 1px solid var(--gris-2); border-radius: var(--radio-l); padding: 18px; }
    .previa-cab { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; } .previa p { margin: 12px 0 0; font-size: 13px; }
    .caras { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; transition: opacity .15s; } .caras.horizontal { grid-template-columns: 1fr; } .caras.gris { opacity: .6; }
    figure { margin: 0; } figure img { width: 100%; display: block; border-radius: 12px; border: 1px solid var(--gris-2); } figcaption { font-size: 12px; color: var(--gris-5); margin-top: 4px; }
    .esqueleto.alto { height: 320px; } input[type=range] { padding: 0; accent-color: var(--primario-borde); }
    @media (max-width: 1150px) { .plantillas { grid-template-columns: 1fr 1fr; } }
    @media (max-width: 900px) { .editor { grid-template-columns: 1fr; } .previa { position: static; order: -1; } }
  `],
})
export class DisenoCarnet implements OnDestroy {
  private api = inject(Api); private avisos = inject(Avisos);
  readonly textos = TEXTOS; readonly caras: { id: 'frente' | 'reverso'; nombre: string }[] = [{ id: 'frente', nombre: 'Frente' }, { id: 'reverso', nombre: 'Reverso' }];
  readonly ayudaMensaje = 'Escriba {empresa} y {telefono} donde quiera que salgan.';
  readonly datos = signal<Datos | null>(null); readonly d = signal<any>(null); readonly logo = signal(''); readonly muestras = signal<Record<string, { diseno: any; frente: string }>>({});
  readonly previa = signal<{ frente: string; reverso: string } | null>(null); readonly problema = signal(''); readonly fallo = signal(''); readonly dibujando = signal(false); readonly guardando = signal(false);
  private original = signal(''); private turno = 0; private porPlantilla: Record<string, any> = {};
  readonly cambio = computed(() => !!this.d() && JSON.stringify([this.d(), this.logo()]) !== this.original());
  readonly plantilla = computed(() => this.datos()!.catalogo.plantillas.find(p => p.id === this.d().plantilla)!);
  readonly logoVisible = computed(() => this.logo() || this.datos()?.logoEmpresa || '');
  private dibujar = conPausa(() => this.pintar(), 300);

  constructor() { this.cargar(); }
  ngOnDestroy() { this.dibujar.cancelar(); this.turno++; }
  async cargar() {
    this.fallo.set('');
    try { const r = await this.api.get<Datos>('/carnets/diseno'); this.datos.set(r); this.d.set(r.diseno); this.logo.set(r.logoPropio); this.fijar(); this.pintar(); this.traerMuestras(); }
    catch (e) { this.fallo.set(await mensajeError(e)); }
  }
  private fijar() { this.original.set(JSON.stringify([this.d(), this.logo()])); }
  private async traerMuestras() { try { this.muestras.set(await this.api.get('/carnets/diseno/muestras')); } catch { /* sin muestras igual se puede elegir */ } }
  private cuerpo() { return { diseno: this.d(), logo: this.logo() }; }
  private async pintar() {
    const n = ++this.turno; this.dibujando.set(true);
    try {
      const r = await this.api.post<any>('/carnets/diseno/previa', this.cuerpo()); if (n !== this.turno) return;
      this.previa.set(r); this.problema.set(''); this.datos.update(x => x && { ...x, coloresLogo: r.coloresLogo });
    } catch (e) { if (n === this.turno) this.problema.set(await mensajeError(e)); } finally { if (n === this.turno) this.dibujando.set(false); }
  }
  tocar() { this.dibujar(); }
  tiene(o: string) { return this.plantilla().opciones.includes(o); }
  nombreCampo(k: string) { return this.datos()!.catalogo.campos.find(c => c.id === k)?.nombre || k; }
  disponibles(cara: string) { const u: string[] = this.d()[cara]; return this.datos()!.catalogo.campos.filter(c => !u.includes(c.id)); }
  opcional(k: string) { return this.datos()!.catalogo.campos.find(c => c.id === k)?.sale || ''; }
  otra(cara: 'frente' | 'reverso'): 'frente' | 'reverso' { return cara === 'frente' ? 'reverso' : 'frente'; }
  cabe(cara: 'frente' | 'reverso', k: string) { const l: string[] = this.d()[cara]; return l.includes(k) || l.length < this.plantilla().max[cara]; }
  pasar(de: 'frente' | 'reverso', k: string) { const a = this.otra(de); this.d.update(d => ({ ...d, [de]: d[de].filter((x: string) => x !== k), [a]: d[a].includes(k) ? d[a] : [...d[a], k] })); this.tocar(); }
  poner(grupo: string, k: string, v: unknown) { this.d.update(d => (grupo ? { ...d, [grupo]: { ...d[grupo], [k]: v } } : { ...d, [k]: v })); this.tocar(); }
  // Al volver a una plantilla ya tocada se conserva lo que se había ajustado en ella
  usar(p: Plantilla) {
    const a = this.d(); if (a.plantilla === p.id) return; this.porPlantilla[a.plantilla] = a;
    const n = this.porPlantilla[p.id] || this.muestras()[p.id]?.diseno || p.base;
    this.d.set({ ...n, qr: a.qr, vigenciaMeses: a.vigenciaMeses, textos: { ...n.textos, mensaje: a.textos.mensaje } }); this.tocar();
  }
  coloresOriginales() { this.d.update(d => ({ ...d, colores: { ...this.plantilla().base.colores } })); this.tocar(); }
  async coloresDelLogo() {
    try { const r = await this.api.post<{ colores: any }>('/carnets/diseno/colores', this.cuerpo()); this.d.update(d => ({ ...d, colores: r.colores })); this.tocar(); } catch (e) { this.avisos.error(e); }
  }
  mover(cara: 'frente' | 'reverso', i: number, n: number) { const l = [...this.d()[cara]]; [l[i], l[i + n]] = [l[i + n], l[i]]; this.poner('', cara, l); }
  quitar(cara: 'frente' | 'reverso', k: string) { this.poner('', cara, this.d()[cara].filter((x: string) => x !== k)); }
  agregar(cara: 'frente' | 'reverso', k: string) { if (k) this.poner('', cara, [...this.d()[cara], k]); }
  elegirLogo(ev: Event) {
    const e = ev.target as HTMLInputElement; const a = e.files?.[0]; e.value = ''; if (!a) return;
    if (!/^image\/(png|jpe?g)$/.test(a.type)) { this.avisos.mostrar('El logo debe ser PNG o JPG', 'error'); return; }
    if (a.size > 650_000) { this.avisos.mostrar('El logo es muy pesado (máximo 650 KB)', 'error'); return; }
    const r = new FileReader(); r.onload = () => { this.logo.set(String(r.result)); this.tocar(); }; r.readAsDataURL(a);
  }
  descartar() { const [d, l] = JSON.parse(this.original()); this.d.set(d); this.logo.set(l); this.porPlantilla = {}; this.tocar(); }
  async guardar() {
    this.guardando.set(true);
    try {
      const r = await this.api.put<{ porActualizar: number }>('/carnets/diseno', this.cuerpo()); this.fijar(); this.datos.update(x => x && { ...x, guardado: true, logoPropio: this.logo() });
      this.avisos.ok(r.porActualizar ? `Diseño guardado. ${r.porActualizar === 1 ? "Se está actualizando 1 carnet" : "Se están actualizando " + r.porActualizar + " carnets"}.` : 'Diseño guardado'); this.traerMuestras();
    } catch (e) { this.avisos.error(e); } finally { this.guardando.set(false); }
  }
}
