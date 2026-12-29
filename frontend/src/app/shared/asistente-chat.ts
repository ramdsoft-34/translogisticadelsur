import { Component, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AsistenteService } from '../core/asistente.service';
import { AccionAsistente } from '../core/asistente-conversacion';
import { EntradaAsistente } from '../core/data/asistente-conocimiento';
import { Auth } from '../core/auth.service';
import { Avisos } from '../core/avisos.service';
import { Confirmar } from './confirmar';
import { Icono } from './icono';
import { AsistenteTarjeta } from './asistente-tarjeta';
import { VisorPdf } from './visor-pdf';

const rutaDe = (url: string) => url.split(/[?#]/)[0];

// Asistente de la plataforma: botón abajo a la derecha y panel con la conversación.
// Contesta Gemini desde el servidor o, si no está disponible, el motor local (core/asistente.service.ts).
@Component({
  selector: 'app-asistente-chat',
  imports: [Icono, Confirmar, AsistenteTarjeta, VisorPdf],
  template: `
    @if (srv.abierto()) {
      <section class="panel" role="dialog" aria-label="Asistente de la plataforma">
        <header>
          <span class="sello"><app-icono nombre="asistente" [tam]="20" /></span>
          <span class="quien"><strong>Asistente</strong><small>Tu compañero de Translogística del Sur</small></span>
          @if (srv.mensajes().length) {
            <button type="button" class="ico" title="Limpiar conversación" aria-label="Limpiar conversación" confirmar="Clic otra vez para limpiar" (confirmado)="limpiar()"><app-icono nombre="borrador" [tam]="17" /></button>
          }
          <button type="button" class="ico" (click)="cerrar()" title="Cerrar" aria-label="Cerrar el asistente"><app-icono nombre="x" [tam]="18" /></button>
        </header>

        <div class="charla" #charla role="log" aria-live="polite" aria-label="Conversación" tabindex="0">
          <div class="bienvenida">
            <strong>{{ saludo() }}</strong>
            <p>Pídeme un manifiesto, busca una placa o un conductor, o pregúntame cómo se hace algo.</p>
          </div>
          @if (srv.cargando()) { <p class="aviso">Cargando tu conversación…</p> }
          @if (srv.errorHistorial()) { <p class="aviso">No se pudo cargar la conversación anterior. <button type="button" class="enlace" (click)="srv.abrir()">Reintentar</button></p> }

          @for (m of srv.mensajes(); track m.clave; let ultimo = $last) {
            <article [class.ultimo]="ultimo">
              <p class="suya">{{ m.pregunta }}</p>
              <div class="respuesta">
                @if (m.entrada; as e) {
                  @if (m.intro) { <p class="texto intro">{{ m.intro }}</p> }
                  <h3>{{ e.titulo }}</h3>
                  <p class="donde"><app-icono nombre="ubicacion" [tam]="15" /><span>{{ e.ubicacion }}</span></p>
                  <ol>@for (p of e.pasos; track $index) { <li>{{ p }}</li> }</ol>
                  @if (e.nota) { <p class="nota">{{ e.nota }}</p> }
                  <button type="button" class="primario ir" (click)="ir(e)">{{ e.textoBoton }}<app-icono nombre="chevron" [tam]="15" /></button>
                } @else { <p class="texto" [class.esperando]="m.esperando">{{ m.respuesta }}</p> }
                @if (m.areas?.length) {
                  <div class="mas">
                    @if (srv.puedeVivo()) { <button type="button" class="opcion area" (click)="srv.verOperacion()"><app-icono nombre="grafica" [tam]="18" /><span>¿Cómo vamos hoy?<small>Cupo del RNDC, manifiestos vencidos y remesas sin factura</small></span></button> }
                    @for (a of m.areas; track a.tema) { <button type="button" class="opcion area" (click)="srv.elegirArea(a)"><app-icono [nombre]="a.icono" [tam]="18" /><span>{{ a.titulo }}<small>{{ a.ejemplos }}</small></span></button> }
                  </div>
                }
                @for (t of m.tarjetas; track $index) { <app-asistente-tarjeta [t]="t" (ir)="irRuta($event)" (verPdf)="visor.ver($event.url, $event.nombre)" /> }
                @if (m.boton; as b) { <button type="button" class="primario ir" (click)="irRuta(b.ruta)">{{ b.texto }}<app-icono nombre="chevron" [tam]="15" /></button> }
                @if (ultimo && m.sugerencias?.length) {
                  <div class="mas">@for (s of m.sugerencias; track s) { <button type="button" class="opcion" (click)="srv.preguntar(s)">{{ s }}</button> }</div>
                }
                @if (m.acciones?.length) {
                  <div class="mas">@for (x of m.acciones; track x.texto; let primera = $first) {
                    <button type="button" [class]="primera ? 'primario accion' : 'accion'" (click)="actuar(x)">{{ x.texto }}<app-icono [nombre]="x.descarga ? 'descargar' : 'chevron'" [class.va]="!x.descarga" [tam]="15" /></button> }</div>
                }
                @if (m.relacionadas.length) {
                  <div class="mas">
                    @if (m.entrada) { <small>También te puede servir</small> }
                    @for (r of m.relacionadas; track r.id) { <button type="button" class="opcion" (click)="srv.elegir(r)">{{ r.titulo }}</button> }
                  </div>
                }
                @if (m.sinGuardar) { <small class="sin-guardar">Este mensaje no quedó en tu historial.</small> }
              </div>
            </article>
          }

          @if (!srv.mensajes().length && !srv.cargando()) {
            <div class="consultas">@for (c of srv.consultas(); track c) { <button type="button" class="opcion" (click)="srv.preguntar(c)"><app-icono nombre="buscar" [tam]="16" />{{ c }}</button> }</div>
            <div class="sugeridas">
              @for (e of sugeridas(); track e.id) { <button type="button" class="opcion" (click)="srv.elegir(e)">{{ e.sugerida }}</button> }
            </div>
          }
        </div>

        <form (submit)="enviar($event)">
          <input #entrada type="text" [value]="texto()" (input)="texto.set($any($event.target).value)" maxlength="300" autocomplete="off" enterkeyhint="send"
            placeholder="Ej.: dame el manifiesto del viaje 2806" aria-label="Escribe tu pregunta" />
          <button type="submit" class="primario" [disabled]="!texto().trim()" aria-label="Preguntar"><app-icono nombre="enviar" [tam]="17" /></button>
        </form>
        <p class="pie">La conversación queda guardada en tu cuenta. No escribas contraseñas.</p>
      </section>
    }
    <app-visor-pdf #visor />
    <button #boton type="button" class="flotante" [class.oculto]="srv.abierto()" (click)="srv.abrir()" aria-label="Abrir el asistente" title="Pregúntale al asistente">
      <app-icono nombre="asistente" [tam]="24" /><span>Ayuda</span></button>`,
  styles: [`
    .flotante { position: fixed; right: 22px; bottom: 20px; z-index: var(--z-cabecera); height: 48px; min-height: 48px; padding: 0 18px 0 14px; gap: 9px; border-radius: 999px; border: 2px solid var(--primario);
      background: var(--tinta); color: #fff; font-weight: 700; font-size: 14.5px; box-shadow: var(--sombra-2); transition: transform var(--transicion), background var(--transicion); }
    .flotante app-icono { color: var(--primario); }
    .flotante:hover:not(:disabled) { background: var(--tinta-3); border-color: var(--primario); transform: translateY(-2px); }
    .flotante.oculto { visibility: hidden; }

    .panel { position: fixed; right: 22px; bottom: 20px; z-index: calc(var(--z-cabecera) + 10); width: 440px; height: min(700px, calc(100dvh - 40px)); display: flex; flex-direction: column;
      background: var(--gris-0); border: 1px solid var(--gris-2); border-radius: 18px; box-shadow: var(--sombra-menu); overflow: hidden; transform-origin: bottom right; animation: salir .2s cubic-bezier(.2, .8, .2, 1); }
    @keyframes salir { from { opacity: 0; transform: translateY(14px) scale(.97); } to { opacity: 1; transform: none; } }

    header { display: flex; align-items: center; gap: 11px; padding: 13px 12px 13px 14px; background: var(--tinta); color: #fff; border-bottom: 3px solid var(--primario); }
    .sello { flex: none; display: grid; place-items: center; width: 38px; height: 38px; border-radius: 11px; background: var(--primario); color: var(--sobre-primario); }
    .quien { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
    .quien strong { font-size: 15.5px; } .quien small { font-size: 12.5px; color: var(--tinta-tenue); }
    .ico { flex: none; width: 38px; height: 38px; min-height: 0; padding: 0; border: 0; border-radius: 10px; background: transparent; color: var(--tinta-texto); box-shadow: none; }
    .ico:hover:not(:disabled) { background: var(--tinta-3); }
    .ico.confirmando::after { left: auto; right: 0; transform: translateY(-50%); }

    .charla { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: 16px 14px 20px; background: var(--fondo); display: flex; flex-direction: column; gap: 14px; }
    .charla:focus-visible { box-shadow: inset var(--anillo); outline: none; }
    .bienvenida strong { font-size: 17px; letter-spacing: -.012em; } .bienvenida p { margin: 2px 0 0; color: var(--gris-5); font-size: 14px; }
    .aviso { margin: 0; font-size: 13px; color: var(--gris-5); }
    .enlace { display: inline; min-height: 0; padding: 0; border: 0; background: none; box-shadow: none; color: var(--primario-texto); font: inherit; font-weight: 650; text-decoration: underline; }

    article { display: flex; flex-direction: column; gap: 8px; }
    article.ultimo .respuesta { animation: llegar .22s ease-out; }
    @keyframes llegar { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
    .suya { align-self: flex-end; max-width: 85%; margin: 0; padding: 9px 13px; border-radius: 14px 14px 4px 14px; background: var(--tinta-3); color: #fff; font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; }
    .respuesta { align-self: stretch; margin-right: 14px; padding: 13px 14px 14px; border-radius: 4px 14px 14px 14px; background: var(--gris-0); border: 1px solid var(--gris-2); }
    .respuesta h3 { margin: 0 0 7px; font-size: 15px; line-height: 1.3; }
    .texto { margin: 0; font-size: 14px; white-space: pre-line; }
    .donde { display: flex; gap: 7px; margin: 0 0 11px; padding: 8px 10px; border-radius: 9px; background: var(--primario-claro); color: var(--primario-texto); font-size: 13px; font-weight: 600; line-height: 1.4; }
    .donde app-icono { flex: none; margin-top: 1px; }
    ol { list-style: none; counter-reset: paso; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    li { counter-increment: paso; position: relative; padding-left: 31px; font-size: 14px; line-height: 1.45; }
    li::before { content: counter(paso); position: absolute; left: 0; top: 0; display: grid; place-items: center; width: 21px; height: 21px; border-radius: 7px; background: var(--tinta-3); color: #fff; font-size: 12px; font-weight: 750; }
    .nota { margin: 11px 0 0; padding-top: 10px; border-top: 1px solid var(--gris-15); font-size: 13px; line-height: 1.45; color: var(--gris-5); }
    .ir { margin-top: 13px; width: 100%; } .ir app-icono { transform: rotate(-90deg); }
    .mas { margin-top: 12px; display: flex; flex-direction: column; gap: 6px; } .mas small { font-size: 12.5px; font-weight: 600; color: var(--gris-5); }
    .opcion { justify-content: flex-start; width: 100%; min-height: 40px; padding: 8px 12px; text-align: left; white-space: normal; line-height: 1.35; font-size: 14px; font-weight: 600; background: var(--gris-0); }
    .opcion:hover:not(:disabled) { border-color: var(--primario-borde); background: var(--primario-claro); }
    .intro { margin-bottom: 9px; }
    .esperando { color: var(--gris-5); animation: latir 1.3s ease-in-out infinite; }
    @keyframes latir { 50% { opacity: .5; } }
    .area { gap: 11px; align-items: center; } .area app-icono { flex: none; color: var(--primario-texto); }
    .area span { min-width: 0; display: flex; flex-direction: column; gap: 1px; } .area small { font-size: 12.5px; font-weight: 500; line-height: 1.35; color: var(--gris-5); }
    .accion { width: 100%; min-height: 42px; white-space: normal; line-height: 1.3; } .accion app-icono { flex: none; } .accion .va { transform: rotate(-90deg); }
    .sugeridas, .consultas { display: flex; flex-direction: column; gap: 7px; }
    .consultas .opcion { gap: 9px; border-left: 4px solid var(--primario); } .consultas app-icono { flex: none; color: var(--primario-texto); }
    .sin-guardar { display: block; margin-top: 9px; font-size: 12px; color: var(--ambar-texto); }

    form { display: flex; gap: 8px; padding: 11px 12px 6px; border-top: 1px solid var(--gris-2); }
    form input { flex: 1; min-width: 0; min-height: 44px; font-size: 15px; } form button { flex: none; width: 46px; min-height: 44px; padding: 0; }
    .pie { margin: 0; padding: 0 14px 10px; font-size: 12px; color: var(--gris-5); }

    @media (max-width: 640px) {
      .flotante { right: 14px; bottom: 14px; }
      .panel { right: 0; left: 0; bottom: 0; width: auto; height: min(88dvh, 720px); border-radius: 18px 18px 0 0; border-width: 1px 0 0; }
      form input { font-size: 16px; }   /* menos de 16 px hace zoom en el iPhone */
      .ico { width: 44px; height: 44px; }
    }
    @media (prefers-reduced-motion: reduce) { .panel, article.ultimo .respuesta, .esperando { animation: none; } .flotante { transition: none; } }
    @media print { :host { display: none; } }
  `],
})
export class AsistenteChatComponent {
  readonly srv = inject(AsistenteService);
  private router = inject(Router);
  private avisos = inject(Avisos);
  private usuario = inject(Auth).usuario;
  private charla = viewChild<ElementRef<HTMLElement>>('charla');
  private entrada = viewChild<ElementRef<HTMLInputElement>>('entrada');
  private boton = viewChild.required<ElementRef<HTMLButtonElement>>('boton');
  readonly texto = signal('');
  private ruta = signal(rutaDe(this.router.url));
  readonly sugeridas = computed(() => this.srv.sugeridas(this.ruta()));
  readonly saludo = computed(() => { const n = (this.usuario()?.nombre || '').trim().split(/\s+/)[0]; return n ? `Hola, ${n}` : 'Hola'; });

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe(e => { if (e instanceof NavigationEnd) this.ruta.set(rutaDe(e.urlAfterRedirects)); });
    // Al abrir: el cursor en la pregunta y la conversación al final
    effect(() => { if (this.srv.abierto()) untracked(() => setTimeout(() => { this.entrada()?.nativeElement.focus(); this.alFinal(); })); });
    effect(() => { const l = this.srv.mensajes(); if (l.length) untracked(() => setTimeout(() => this.alFinal())); });
  }

  // Deja a la vista la última pregunta con el comienzo de su respuesta (no el final de los pasos)
  private alFinal() {
    const caja = this.charla()?.nativeElement; const a = caja?.querySelector<HTMLElement>('article.ultimo');
    if (caja && a) caja.scrollTop = a.offsetTop - caja.offsetTop - 12;
  }

  enviar(e: Event) { e.preventDefault(); void this.srv.preguntar(this.texto()); this.texto.set(''); }

  ir(e: EntradaAsistente) {
    this.router.navigate([e.routerLink], { queryParams: e.queryParams });
    if (matchMedia('(max-width: 640px)').matches) this.srv.cerrar();   // en el celular el panel taparía la página
  }

  // Página sugerida por Gemini: el servidor ya comprobó que existe y que su rol puede abrirla
  irRuta(ruta: string) {
    if (!/^\/[a-z0-9]/.test(ruta)) return;
    this.router.navigateByUrl(ruta);
    if (ruta.includes('mostrar=') || matchMedia('(max-width: 640px)').matches) this.srv.cerrar();
  }
  // Números del momento: abre la lista ya filtrada. El panel se cierra porque la taparía; la conversación sigue ahí
  actuar(x: AccionAsistente) {
    if (x.descarga) { this.srv.descargarSinFactura().catch(e => this.avisos.error(e)); return; }
    this.router.navigate([x.ruta], { queryParams: { mostrar: x.ver } }); this.srv.cerrar();
  }

  cerrar() { this.srv.cerrar(); setTimeout(() => this.boton().nativeElement.focus()); }
  async limpiar() { try { await this.srv.limpiar(); this.entrada()?.nativeElement.focus(); } catch (e) { this.avisos.error(e); } }

  @HostListener('keydown.escape', ['$event'])
  alEscapar(e: Event) { if (this.srv.abierto()) { e.stopPropagation(); this.cerrar(); } }
}
