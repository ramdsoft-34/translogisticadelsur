import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Api } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { Icono } from './icono';
import { comprimir } from './logo-empresa';

type Logos = 'ministerio' | 'soporte' | 'propio' | 'nombre';
interface Config {
  logos: Logos; titulo: string; empresa: string; nit: string; direccion: string; telefono: string; ciudad: string;
  etiquetaFecha: string; etiquetaNumero: string; etiquetaCodigo: string; avisoSuperior: string; notaInferior: string;
  logoAjuste: { dx: number; dy: number; escala: number };
}
const MAX_AVISO = 7; const MAX_NOTA = 3;
const lineas = (s: string) => (s || '').split('\n').filter(l => l.trim()).length;

// Encabezado del soporte interno de los viajes marcados como «seguro»: todo editable, con vista previa.
// Cada soporte interno de un viaje con seguro sale con este diseño.
@Component({
  selector: 'app-pdf-seguro',
  imports: [FormsModule, Icono],
  template: `
    @if (c(); as c) {
      <div class="seg-cfg">
        <form class="tarjeta lado" (ngSubmit)="guardar()" (input)="cambio()" (change)="cambio()">
          <h2>Soporte de los viajes con seguro</h2>
          <p class="sutil">Cuando un viaje está marcado como <strong>seguro</strong> y se le hace soporte interno, el PDF sale con este encabezado.
            Los demás soportes internos no cambian.</p>
          @if (!configurado()) { <div class="mensaje info">Aún no lo ha configurado: se usan los valores de la vista previa. Ajústelos y guarde.</div> }

          <fieldset><legend>Logos (arriba a la izquierda)</legend>
            <div class="opciones">
              @for (o of opcionesLogo; track o.v) {
                <label class="opcion" [class.activa]="c.logos === o.v"><input type="radio" name="logos" [value]="o.v" [(ngModel)]="c.logos" />
                  <span><strong>{{ o.t }}</strong><small>{{ o.d }}</small></span></label>
              }
            </div>
            @if (c.logos === 'soporte' && !logoSoporte()) { <small class="aviso-campo">No hay logo del soporte interno: saldrá el nombre de la empresa. Súbalo en la pestaña «Soporte interno».</small> }
            @if (c.logos === 'propio') {
              <div class="logo-propio">
                <div class="muestra" [class.vacia]="!logoVisible()">
                  @if (logoVisible(); as l) { <img [src]="l" alt="Logo para los soportes con seguro" /> } @else { <span>Sin logo: saldrá el nombre de la empresa</span> }
                </div>
                <div class="acciones">
                  <label class="boton pequeno"><app-icono nombre="descargar" [tam]="15" />{{ logoVisible() ? 'Cambiar imagen' : 'Subir imagen' }}
                    <input type="file" accept="image/png,image/jpeg" (change)="elegirLogo($event)" hidden /></label>
                  @if (logoVisible()) { <button type="button" class="pequeno" (click)="quitarLogo()">Quitar</button> }
                </div>
                @if (logoVisible()) {
                  <div class="control"><label for="sg-x">Horizontal</label><input id="sg-x" type="range" min="-15" max="150" step="1" name="dx" [(ngModel)]="c.logoAjuste.dx" /></div>
                  <div class="control"><label for="sg-y">Vertical</label><input id="sg-y" type="range" min="-15" max="45" step="1" name="dy" [(ngModel)]="c.logoAjuste.dy" /></div>
                  <div class="control"><label for="sg-t">Tamaño</label><input id="sg-t" type="range" min="0.5" max="1.8" step="0.05" name="esc" [(ngModel)]="c.logoAjuste.escala" /></div>
                }
              </div>
            }
          </fieldset>

          <fieldset><legend>Título y datos de la empresa</legend>
            <div class="formulario">
              <div class="campo ancho"><label for="sg-tit">Título del documento</label><input id="sg-tit" name="titulo" maxlength="60" [(ngModel)]="c.titulo" /></div>
              <div class="campo ancho"><label for="sg-emp">Nombre de la empresa</label><input id="sg-emp" name="empresa" maxlength="90" [(ngModel)]="c.empresa" [placeholder]="emp().empresa" /></div>
              <div class="campo"><label for="sg-nit">NIT</label><input id="sg-nit" name="nit" maxlength="30" [(ngModel)]="c.nit" [placeholder]="emp().nit" /></div>
              <div class="campo"><label for="sg-tel">Teléfono</label><input id="sg-tel" name="telefono" maxlength="60" [(ngModel)]="c.telefono" [placeholder]="emp().telefono" /></div>
              <div class="campo ancho"><label for="sg-dir">Dirección</label><input id="sg-dir" name="direccion" maxlength="90" [(ngModel)]="c.direccion" [placeholder]="emp().direccion" /></div>
              <div class="campo"><label for="sg-ciu">Ciudad</label><input id="sg-ciu" name="ciudad" maxlength="40" [(ngModel)]="c.ciudad" [placeholder]="emp().ciudad" /></div>
            </div>
            <small class="sutil">Vacío = el dato de la empresa (el que se ve en gris).</small>
          </fieldset>

          <fieldset><legend>Etiquetas</legend>
            <div class="formulario">
              <div class="campo"><label for="sg-ef">Recuadro de la fecha</label><input id="sg-ef" name="etiquetaFecha" maxlength="30" [(ngModel)]="c.etiquetaFecha" /></div>
              <div class="campo"><label for="sg-en">Antes del número</label><input id="sg-en" name="etiquetaNumero" maxlength="14" [(ngModel)]="c.etiquetaNumero" placeholder="Soporte" /></div>
              <div class="campo"><label for="sg-ec">Antes del código</label><input id="sg-ec" name="etiquetaCodigo" maxlength="14" [(ngModel)]="c.etiquetaCodigo" placeholder="Código" /></div>
            </div>
          </fieldset>

          <fieldset><legend>Avisos</legend>
            <div class="campo"><label for="sg-av">Aviso de arriba a la derecha <span class="cuenta" [class.mal]="lineasAviso() > MAX_AVISO">{{ lineasAviso() }}/{{ MAX_AVISO }} líneas</span></label>
              <textarea id="sg-av" name="avisoSuperior" rows="5" maxlength="800" [(ngModel)]="c.avisoSuperior"></textarea></div>
            <div class="campo"><label for="sg-ni">Nota del pie <span class="cuenta" [class.mal]="lineasNota() > MAX_NOTA">{{ lineasNota() }}/{{ MAX_NOTA }} líneas</span></label>
              <textarea id="sg-ni" name="notaInferior" rows="3" maxlength="800" [(ngModel)]="c.notaInferior"></textarea></div>
            <small class="sutil">Cada renglón es una línea del PDF. Si una línea es muy larga se corta con «…»: mírelo en la vista previa.</small>
          </fieldset>

          <div class="pie">
            @if (sinGuardar()) { <span class="chip alerta">Cambios sin guardar</span> }
            <button type="button" (click)="restablecer()">Valores por defecto</button>
            <button type="submit" class="primario" [disabled]="trabajando() || lineasAviso() > MAX_AVISO || lineasNota() > MAX_NOTA"><app-icono nombre="check" [tam]="16" />Guardar</button>
          </div>
        </form>

        <section class="tarjeta previa">
          <div class="cab"><h2>Vista previa</h2>
            <button type="button" class="pequeno" (click)="actualizarPrevia()" [disabled]="cargandoPrevia()"><app-icono nombre="reloj" [tam]="15" />Actualizar</button></div>
          @if (previa(); as p) { <iframe [src]="p" title="Vista previa del soporte con seguro"></iframe> } @else { <span class="esqueleto alto"></span> }
          <small class="sutil">Datos de ejemplo. Se actualiza sola al cambiar algo, sin guardar.</small>
        </section>
      </div>
    } @else { <span class="esqueleto alto"></span> }`,
  styles: [`
    .seg-cfg { display: grid; grid-template-columns: minmax(320px, 460px) 1fr; gap: 16px; align-items: start; }
    .tarjeta + .tarjeta { margin-top: 0; }
    .lado h2 { margin-bottom: 4px; }
    fieldset { margin-top: 14px; }
    .opciones { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .opcion { display: flex; gap: 8px; align-items: flex-start; padding: 10px; border: 1px solid var(--gris-2); border-radius: var(--radio); cursor: pointer; }
    .opcion.activa { border-color: var(--primario-borde); box-shadow: 0 0 0 1px var(--primario-borde); }
    .opcion input { margin-top: 3px; } .opcion span { display: flex; flex-direction: column; gap: 2px; } .opcion small { color: var(--gris-5); font-size: 12px; }
    .aviso-campo { display: block; margin-top: 8px; color: var(--ambar-texto); }
    .logo-propio { margin-top: 10px; display: flex; flex-direction: column; gap: 8px; }
    .muestra { display: grid; place-items: center; height: 110px; border: 1px dashed var(--gris-3); border-radius: var(--radio-l); background: #fff; padding: 10px; }
    .muestra img { max-width: 100%; max-height: 90px; object-fit: contain; }
    .muestra.vacia span { color: var(--gris-5); font-size: 13px; }
    label.boton { cursor: pointer; }
    .control { display: grid; grid-template-columns: 80px 1fr; gap: 8px; align-items: center; }
    .control label { font-size: 13px; font-weight: 600; color: var(--gris-6); }
    .control input[type=range] { min-height: 0; padding: 0; border: 0; accent-color: var(--primario-borde); box-shadow: none; }
    .campo.ancho { grid-column: 1 / -1; }
    textarea { font-family: inherit; resize: vertical; }
    .cuenta { float: right; font-weight: 400; color: var(--gris-5); font-size: 12px; } .cuenta.mal { color: var(--rojo, #c62828); font-weight: 700; }
    .pie { display: flex; gap: 8px; justify-content: flex-end; align-items: center; flex-wrap: wrap; margin-top: 16px; }
    .pie .chip { margin-right: auto; }
    .cab { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 10px; } .cab h2 { margin: 0; }
    .previa { position: sticky; top: 12px; }
    iframe { width: 100%; height: 70vh; min-height: 420px; border: 1px solid var(--gris-2); border-radius: var(--radio); background: var(--gris-1); }
    .esqueleto.alto { display: block; height: 420px; }
    @media (max-width: 980px) { .seg-cfg { grid-template-columns: 1fr; } .previa { position: static; } }
    @media (max-width: 520px) { .opciones { grid-template-columns: 1fr; } }
  `],
})
export class PdfSeguro {
  private api = inject(Api);
  private avisos = inject(Avisos);
  private sanitizer = inject(DomSanitizer);
  readonly MAX_AVISO = MAX_AVISO; readonly MAX_NOTA = MAX_NOTA;
  readonly opcionesLogo: { v: Logos; t: string; d: string }[] = [
    { v: 'ministerio', t: 'Del Ministerio', d: 'Transporte y Supertransporte, como el manifiesto' },
    { v: 'soporte', t: 'Del soporte interno', d: 'El mismo logo de los soportes internos' },
    { v: 'propio', t: 'Uno propio', d: 'Un logo solo para los seguros' },
    { v: 'nombre', t: 'Sin logo', d: 'Solo el nombre de la empresa' },
  ];
  readonly c = signal<Config | null>(null);
  readonly emp = signal({ empresa: '', nit: '', direccion: '', telefono: '', ciudad: '' });
  readonly configurado = signal(false);
  readonly logoSoporte = signal('');
  readonly logoGuardado = signal('');
  readonly logoNuevo = signal<string | null>(null);     // null = sin cambio; '' = quitar
  readonly logoVisible = computed(() => (this.logoNuevo() ?? this.logoGuardado()));
  readonly sinGuardar = signal(false);
  readonly trabajando = signal(false);
  readonly previa = signal<SafeResourceUrl | null>(null);
  readonly cargandoPrevia = signal(false);
  readonly version = signal(0);   // fuerza recalcular las líneas al escribir
  readonly lineasAviso = computed(() => (this.version(), lineas(this.c()?.avisoSuperior || '')));
  readonly lineasNota = computed(() => (this.version(), lineas(this.c()?.notaInferior || '')));
  private porDefecto: Partial<Config> = {};
  private urlPrevia = '';
  private temporizador: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.cargar();
    inject(DestroyRef).onDestroy(() => { clearTimeout(this.temporizador); if (this.urlPrevia) URL.revokeObjectURL(this.urlPrevia); });
  }

  private async cargar() {
    try {
      const r = await this.api.get<any>('/gestion/empresa/pdf-seguro');
      this.porDefecto = r.porDefecto || {};
      this.emp.set(r.empresa);
      this.configurado.set(!!r.config.configurado);
      this.logoSoporte.set(r.logoSoporte || ''); this.logoGuardado.set(r.logoPropio || ''); this.logoNuevo.set(null);
      this.c.set({ ...r.config, logoAjuste: { ...r.config.logoAjuste } });
      this.sinGuardar.set(false);
      this.actualizarPrevia();
    } catch (e) { this.avisos.error(e); }
  }

  cambio() {
    this.sinGuardar.set(true);
    this.version.update(v => v + 1);
    clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.actualizarPrevia(), 500);
  }

  private cuerpo() {
    const c = this.c()!;
    const a = c.logoAjuste;
    return { ...c, logoAjuste: { dx: Number(a.dx), dy: Number(a.dy), escala: Number(a.escala) }, ...(this.logoNuevo() !== null ? { logo: this.logoNuevo() } : {}) };
  }

  async actualizarPrevia() {
    if (!this.c() || this.lineasAviso() > MAX_AVISO || this.lineasNota() > MAX_NOTA) return;
    this.cargandoPrevia.set(true);
    try {
      const blob = await this.api.archivoPost('/gestion/seguros/vista-previa', this.cuerpo());
      if (this.urlPrevia) URL.revokeObjectURL(this.urlPrevia);
      this.urlPrevia = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      this.previa.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.urlPrevia + '#toolbar=0&navpanes=0&view=Fit'));
    } catch (e) { this.avisos.error(e); } finally { this.cargandoPrevia.set(false); }
  }

  async elegirLogo(e: Event) {
    const archivo = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!archivo) return;
    if (!/^image\/(png|jpeg)$/.test(archivo.type)) { this.avisos.mostrar('El logo debe ser PNG o JPG', 'error'); return; }
    try {
      const img = await new Promise<HTMLImageElement>((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = mal; i.src = URL.createObjectURL(archivo); });
      this.logoNuevo.set(comprimir(img, archivo.type === 'image/png'));
      URL.revokeObjectURL(img.src);
      this.cambio();
    } catch { this.avisos.mostrar('No se pudo leer la imagen', 'error'); }
  }
  quitarLogo() { this.logoNuevo.set(''); this.cambio(); }

  restablecer() {
    const d = this.porDefecto;
    this.c.update(c => c && ({ ...c, ...d, logoAjuste: { dx: 0, dy: 0, escala: 1 } } as Config));
    this.cambio();
  }

  async guardar() {
    this.trabajando.set(true);
    try {
      await this.api.put('/gestion/empresa/pdf-seguro', this.cuerpo());
      if (this.logoNuevo() !== null) { this.logoGuardado.set(this.logoNuevo()!); this.logoNuevo.set(null); }
      this.configurado.set(true); this.sinGuardar.set(false);
      this.avisos.ok('Guardado: los soportes de los viajes con seguro ya salen con este diseño');
    } catch (e) { this.avisos.error(e); } finally { this.trabajando.set(false); }
  }
}
