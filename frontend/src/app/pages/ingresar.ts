import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Auth } from '../core/auth.service';
import { mensajeError } from '../core/api.service';
import { TemaService } from '../core/tema.service';
import { Icono } from '../shared/icono';
import { LogoVector } from '../shared/logo-vector';

type Paso = 'datos' | 'codigo';
const DOMINIO = '@translogisticadelsur.com';

// Inicio de sesión: a la izquierda la marca con la curva ámbar y a la derecha el formulario (en celular, la marca arriba).
// Todo el dibujo (logo, curva y fondo) es SVG y CSS: no carga imágenes.
// El código de la app autenticadora solo se pide si el servidor confirma que la cuenta lo usa.
// Sigue la apariencia del sistema (claro/oscuro) y, al salir, devuelve el tema que el usuario eligió en la plataforma.
@Component({
  selector: 'app-ingresar',
  imports: [FormsModule, Icono, LogoVector],
  template: `
    <main class="pantalla">
      <!-- Fondo en pantallas anchas: panel gris a la izquierda y curva vertical -->
      <svg class="fondo ancho" viewBox="0 0 511 265" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="in-panel" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" class="p1" /><stop offset=".5" class="p2" /><stop offset="1" class="p3" />
          </linearGradient>
          <linearGradient id="in-curva" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#ffd000" /><stop offset=".16" stop-color="#ffa800" /><stop offset=".55" stop-color="#ffc400" /><stop offset="1" stop-color="#ff9500" />
          </linearGradient>
          <linearGradient id="in-hilo" x1="0" y1="28" x2="0" y2="169" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="#ffc233" stop-opacity="0" /><stop offset=".4" stop-color="#ffc233" /><stop offset="1" stop-color="#ffc233" stop-opacity=".2" />
          </linearGradient>
          <clipPath id="in-corte"><path d="M0 0H213C228 22 234 48 234 76C234 112 229 145 226 166C221 197 207 234 187 265H0Z" /></clipPath>
        </defs>
        <path fill="url(#in-curva)" d="M205 0H242C248 32 244 62 237 102C232 128 229.500 150 227.500 168C221 198 216 234 220 265H180C198 234 212 197 217 166C221 145 226 112 226 76C226 48 220 22 205 0Z" />
        <path fill="url(#in-panel)" d="M0 0H213C228 22 234 48 234 76C234 112 229 145 226 166C221 197 207 234 187 265H0Z" />
        <g clip-path="url(#in-corte)">
          <path class="brillo" d="M0 112C70 62 120 22 152 0H96C62 24 30 48 0 66Z" />
          <path class="brillo" d="M0 128C80 70 150 26 240 4V14C160 34 80 84 0 142Z" />
          <path class="sombra" d="M0 236C90 232 160 218 240 176V265H0Z" />
          <path class="brillo" d="M0 252C80 246 150 236 220 204V212C160 240 90 254 0 262Z" />
        </g>
        <path class="hilo" d="M247 28C249 68 240 124 227.500 169" vector-effect="non-scaling-stroke" />
      </svg>

      <section class="marca">
        <!-- Celular: la misma curva, acostada bajo la marca -->
        <svg class="fondo angosto" viewBox="0 0 400 260" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="in-curva-h" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stop-color="#ff9500" /><stop offset=".55" stop-color="#ffc400" /><stop offset="1" stop-color="#ffb000" />
            </linearGradient>
          </defs>
          <path fill="url(#in-curva-h)" d="M400 200V244C350 254 300 248 250 239C170 230 70 226 0 250V180C80 210 170 220 250 226C300 230 352 226 400 200Z" />
          <path class="p-solido" d="M0 0H400V212C352 236 300 240 250 236C170 230 80 220 0 190Z" />
          <path class="brillo" d="M0 120C90 80 170 30 220 0H150C100 34 50 62 0 80Z" />
        </svg>
        <div class="marca-centro">
          <app-logo-vector />
          <i class="raya" aria-hidden="true"></i>
          <p>Conectando destinos,<br>moviendo soluciones</p>
        </div>
      </section>

      <section class="lado">
        <form class="caja" (ngSubmit)="ingresar()" novalidate>
          @if (paso() === 'datos') {
            <header>
              <h1>Iniciar Sesión</h1>
              <p class="sub">Accede a tu cuenta para continuar</p>
            </header>

            <label class="entrada" for="email" [class.mal]="campoMal() === 'email'">
              <app-icono nombre="correo" [tam]="22" />
              <input id="email" name="email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false"
                [(ngModel)]="email" (ngModelChange)="limpiar()" (keydown)="teclaCorreo($event)" placeholder="Correo electrónico"
                aria-label="Correo electrónico" [attr.aria-invalid]="campoMal() === 'email'" aria-describedby="aviso-ingreso" />
            </label>
            @if (sinDominio()) {
              <button type="button" class="chip" (click)="completar()">Completar con {{ dominio }}</button>
            }

            <label class="entrada" for="clave" [class.mal]="campoMal() === 'clave'">
              <app-icono nombre="candado" [tam]="22" />
              <input id="clave" name="clave" [type]="verClave() ? 'text' : 'password'" autocomplete="current-password" [(ngModel)]="clave"
                (ngModelChange)="limpiar()" (keydown)="revisarMayus($event)" (keyup)="revisarMayus($event)" placeholder="Contraseña"
                aria-label="Contraseña" [attr.aria-invalid]="campoMal() === 'clave'" aria-describedby="aviso-ingreso" />
              <button type="button" class="ver" (click)="verClave.set(!verClave())" [attr.aria-pressed]="verClave()"
                [attr.aria-label]="verClave() ? 'Ocultar contraseña' : 'Mostrar contraseña'">
                <app-icono [nombre]="verClave() ? 'ojo' : 'ojo-oculto'" [tam]="22" />
              </button>
            </label>
            @if (mayus()) { <div class="aviso" role="status">Bloq Mayús está activado</div> }
          } @else {
            <header>
              <h1>Código de verificación</h1>
              <p class="sub">Escribe los 6 números de tu app autenticadora. Cambian cada 30 segundos.</p>
            </header>
            <div class="codigo" [class.mal]="!!error()">
              <input id="codigo" name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" [ngModel]="codigo"
                (ngModelChange)="escribirCodigo($event)" aria-label="Código de 6 números" [attr.aria-invalid]="!!error()" aria-describedby="aviso-ingreso" />
              @for (d of casillas; track d) {
                <span class="casilla" [class.actual]="d === codigo.length" aria-hidden="true">{{ codigo[d] }}</span>
              }
            </div>
          }

          <div id="aviso-ingreso" class="error" role="alert" [hidden]="!error()">
            @if (error()) {
              <app-icono nombre="alerta" [tam]="17" />
              <span>{{ error() }}@if (rechazado()) { <small>¿Olvidaste la contraseña? El administrador de tu empresa puede restablecerla.</small> }</span>
            }
          </div>

          <button class="entrar" type="submit" [disabled]="cargando()">
            @if (cargando()) { <span class="giro" aria-hidden="true"></span>{{ paso() === 'codigo' ? 'Verificando…' : 'Ingresando…' }} }
            @else { <app-icono nombre="entrar" [tam]="22" />{{ paso() === 'codigo' ? 'Verificar' : 'Ingresar' }} }
          </button>
          @if (paso() === 'codigo') { <button type="button" class="volver" (click)="volver()">Volver a empezar</button> }

          <footer class="firma">
            <div aria-hidden="true"><app-icono nombre="escudo" [tam]="15" /></div>
            <span>Translogística del Sur</span>
          </footer>
        </form>
      </section>
    </main>`,
  styles: [`
    :host { display: block; --panel-1: #f8f8f9; --panel-2: #eeeef1; --panel-3: #dfe0e6; --brillo: rgba(255, 255, 255, .6); --sombra-panel: rgba(120, 124, 140, .07);
      --logo-texto: #1b2028; --ancho-caja: clamp(310px, 35vw, 580px); }
    :host-context([data-tema='oscuro']) { --panel-1: #1c222b; --panel-2: #171c24; --panel-3: #0f131a; --brillo: rgba(255, 255, 255, .028);
      --sombra-panel: rgba(0, 0, 0, .16); --logo-texto: #e6e9ee; }
    .pantalla { position: relative; min-height: 100dvh; display: grid; grid-template-columns: 45fr 55fr; background: var(--gris-0); color: var(--gris-8); overflow: hidden; isolation: isolate; }

    .fondo { position: absolute; inset: 0; width: 100%; height: 100%; z-index: -1; }
    .angosto { display: none; }
    .p1 { stop-color: var(--panel-1); } .p2 { stop-color: var(--panel-2); } .p3 { stop-color: var(--panel-3); }
    .p-solido { fill: var(--panel-2); }
    .brillo { fill: var(--brillo); }
    .sombra { fill: var(--sombra-panel); }
    .hilo { fill: none; stroke: url(#in-hilo); stroke-width: 1.5px; opacity: .75; }

    /* ── Marca ── */
    .marca { display: grid; place-items: center; min-width: 0; padding: 32px 14% 32px 8%; }
    .marca-centro { width: 100%; max-width: clamp(220px, 27vw, 470px); display: grid; justify-items: center; }
    app-logo-vector { width: 100%; }
    .raya { width: 24%; height: 2px; margin: clamp(16px, 2vw, 30px) 0 clamp(12px, 1.4vw, 22px); background: linear-gradient(90deg, transparent, #ffb800, transparent); }
    .marca p { margin: 0; white-space: nowrap; text-align: center; font-style: italic; font-weight: 500; font-size: clamp(14px, 1.25vw, 20px); line-height: 1.5; letter-spacing: .12em; color: var(--gris-6); }

    /* ── Formulario ── */
    .lado { display: grid; place-items: center; min-width: 0; padding: 32px 24px; }
    .caja { width: 100%; max-width: var(--ancho-caja); display: grid; gap: clamp(16px, 1.5vw, 24px); }
    header { display: grid; gap: 8px; margin-bottom: 12px; }
    h1 { margin: 0; font-size: clamp(30px, 3.5vw, 58px); line-height: 1.12; letter-spacing: -.03em; font-weight: 800; color: var(--gris-8); text-wrap: balance; }
    .sub { margin: 0; font-size: clamp(16px, 1.35vw, 21px); line-height: 1.5; color: var(--gris-5); }

    .entrada { display: flex; align-items: center; gap: 12px; min-width: 0; height: clamp(56px, 4.8vw, 74px); padding: 0 8px 0 18px; border: 1.5px solid var(--gris-2); border-radius: 12px;
      background: var(--campo); color: var(--gris-5); cursor: text; box-shadow: 0 1px 3px rgba(15, 23, 42, .05); transition: border-color var(--transicion), box-shadow var(--transicion); }
    .entrada:focus-within { border-color: var(--primario); box-shadow: var(--anillo); }
    .entrada.mal { border-color: var(--rojo); }
    .entrada app-icono { flex: none; }
    .entrada input { flex: 1; min-width: 0; min-height: 0; height: 100%; padding: 0; border: 0; border-radius: 0; background: transparent; box-shadow: none; font-size: clamp(16px, 1.3vw, 20px); color: var(--gris-8); }
    .entrada input:focus { box-shadow: none; outline: none; }
    .entrada input::placeholder { color: var(--gris-5); opacity: 1; }
    .entrada input:-webkit-autofill { -webkit-text-fill-color: var(--gris-8); box-shadow: 0 0 0 40px var(--campo) inset; }
    .ver { width: 42px; height: 42px; min-height: 0; padding: 0; display: grid; place-items: center; flex: none; border: 0; border-radius: 9px; background: transparent; box-shadow: none; color: var(--gris-5); }
    .ver:hover:not(:disabled) { background: var(--gris-15); color: var(--gris-8); }
    .chip { justify-self: start; min-height: 32px; margin-top: -6px; padding: 5px 12px; border-radius: 16px; font-size: 13px; background: var(--gris-15); border-color: var(--gris-2); box-shadow: none; white-space: normal; text-align: left; }

    .chip::before { display: none; }

    .aviso { padding: 8px 12px; border-radius: 8px; font-size: 13.5px; font-weight: 600; background: var(--primario-claro); color: var(--primario-texto); }
    .error { display: flex; gap: 10px; align-items: flex-start; padding: 11px 14px; border-radius: 10px; font-size: 14px; line-height: 1.45; background: var(--rojo-claro); color: var(--rojo-texto); }
    .error[hidden] { display: none; }
    .error app-icono { flex: none; margin-top: 1px; color: var(--rojo); }
    .error small { display: block; margin-top: 4px; font-size: 13px; }

    .entrar { width: 100%; min-height: clamp(56px, 4.8vw, 74px); justify-content: center; gap: 10px; border: 0; border-radius: 12px; font-size: clamp(17px, 1.4vw, 21px); font-weight: 700; color: #14171c;
      background: linear-gradient(180deg, #ffcf0a, #ffa600); box-shadow: 0 6px 16px -6px rgba(214, 138, 0, .55); transition: filter var(--transicion), transform var(--transicion); }
    .entrar:hover:not(:disabled) { background: linear-gradient(180deg, #ffcf0a, #ffa600); filter: brightness(1.05); }
    .entrar:active:not(:disabled) { transform: translateY(1px); }
    .entrar:disabled { opacity: .75; }
    .volver { justify-self: center; min-height: 0; padding: 6px 8px; border: 0; background: transparent; box-shadow: none; font-size: 14px; color: var(--gris-5); text-decoration: underline; text-underline-offset: 3px; }
    .volver:hover:not(:disabled) { background: transparent; color: var(--gris-8); }
    .giro { width: 17px; height: 17px; border-radius: 50%; border: 2.5px solid currentColor; border-right-color: transparent; animation: girar .7s linear infinite; }
    @keyframes girar { to { transform: rotate(360deg); } }

    /* Código: un solo campo (admite pegar y el autocompletado del sistema) pintado como seis casillas */
    .codigo { position: relative; display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; }
    .codigo input { position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; opacity: 0; cursor: text; font-size: 16px; z-index: 1; }
    .casilla { height: clamp(58px, 5vw, 78px); display: grid; place-items: center; font-size: 24px; font-weight: 700; border: 1.5px solid var(--gris-2); border-radius: 12px; background: var(--campo); }
    .codigo:focus-within .casilla.actual { border-color: var(--primario); box-shadow: var(--anillo); }
    .codigo.mal .casilla { border-color: var(--rojo); }

    .firma { display: grid; gap: 6px; justify-items: center; margin-top: 12px; font-size: clamp(13.5px, 1.05vw, 16px); color: var(--gris-6); }
    .firma div { width: 100%; display: flex; align-items: center; gap: 12px; color: var(--gris-5); }
    .firma div::before, .firma div::after { content: ''; flex: 1; height: 1px; background: var(--gris-3); }

    @media (min-width: 900px) and (max-height: 640px) { .caja { gap: 14px; } .entrada { height: 56px; } .entrar { min-height: 56px; } h1 { font-size: 38px; } .lado { padding-block: 18px; } }

    /* Pantallas de poca altura (portátil pequeño, celular acostado) */
    @media (max-height: 560px) {
      .lado, .marca { padding-block: 14px; }
      .caja { gap: 10px; }
      header { gap: 2px; margin-bottom: 2px; }
      h1 { font-size: 25px; }
      .entrada { height: 46px; } .ver { width: 38px; height: 38px; }
      .entrar { min-height: 46px; }
      .firma { margin-top: 2px; }
      .marca-centro { max-width: min(27vw, 62vh); }
      .marca p { font-size: clamp(11px, 1.5vw, 15px); letter-spacing: .08em; }
    }

    /* Celular y tableta angosta: la marca arriba y el formulario debajo */
    @media (max-width: 759px) and (orientation: portrait), (max-width: 559px) {
      .pantalla { grid-template-columns: 1fr; grid-template-rows: auto 1fr; }
      .ancho { display: none; }
      .angosto { display: block; }
      .marca { position: relative; isolation: isolate; padding: calc(26px + env(safe-area-inset-top)) 24px clamp(62px, 16vw, 104px); }
      .marca-centro { max-width: clamp(170px, min(62vw, 32vh), 330px); }
      .raya { margin: 14px 0 10px; }
      .marca p { font-size: clamp(12.5px, 3.6vw, 17px); }
      .lado { padding: 16px 22px calc(max(24px, (100dvh - 640px) * .5) + env(safe-area-inset-bottom)); }
      .caja { max-width: 480px; gap: 15px; }
      .entrada { height: 58px; }
      .entrar { min-height: 58px; }
      header { margin-bottom: 6px; }
      h1 { font-size: clamp(28px, 8.6vw, 38px); }
    }
    @media (max-width: 340px) { .codigo { gap: 5px; } .casilla { height: 50px; } }
    @media (prefers-reduced-motion: reduce) { .entrar, .entrada { transition: none; } }
  `],
})
export class Ingresar {
  private tema = inject(TemaService);
  private auth = inject(Auth);
  private router = inject(Router);
  email = '';
  clave = '';
  codigo = '';
  readonly dominio = DOMINIO;
  readonly casillas = [0, 1, 2, 3, 4, 5];
  readonly paso = signal<Paso>('datos');
  readonly cargando = signal(false);
  readonly error = signal('');
  readonly campoMal = signal<'' | 'email' | 'clave'>('');
  readonly rechazado = signal(false);
  readonly verClave = signal(false);
  readonly mayus = signal(false);
  private readonly correoEscrito = signal('');
  readonly sinDominio = computed(() => { const v = this.correoEscrito().trim(); return v.length > 0 && !v.includes('@'); });

  constructor() {
    // Apariencia del sistema mientras se muestra el login (y si cambia en vivo).
    const sistema = matchMedia('(prefers-color-scheme: dark)');
    const aplicar = () => this.tema.aplicar(sistema.matches ? 'oscuro' : 'claro');
    aplicar();
    sistema.addEventListener('change', aplicar);
    inject(DestroyRef).onDestroy(() => {
      sistema.removeEventListener('change', aplicar);
      this.tema.aplicar(this.tema.tema());
    });
    // En celular no se abre el teclado solo: taparía la marca y el formulario
    if (!matchMedia('(pointer: coarse)').matches) this.enfocar('email');
  }

  limpiar() { this.error.set(''); this.campoMal.set(''); this.rechazado.set(false); }

  // ngModel no avisa a las señales: se copia el correo en cada revisión para la sugerencia de dominio
  ngDoCheck() { if (this.correoEscrito() !== this.email) this.correoEscrito.set(this.email); }

  completar() {
    this.email = this.email.trim() + DOMINIO;
    this.limpiar();
    this.enfocar('clave');
  }

  teclaCorreo(e: KeyboardEvent) {
    if (e.key === 'Tab' && !e.shiftKey && this.sinDominio()) { e.preventDefault(); this.completar(); }
  }

  revisarMayus(e: KeyboardEvent) {
    if (typeof e.getModifierState === 'function') this.mayus.set(e.getModifierState('CapsLock'));
  }

  escribirCodigo(v: string) {
    this.codigo = (v || '').replace(/\D/g, '').slice(0, 6);
    const campo = document.getElementById('codigo') as HTMLInputElement | null;
    if (campo && campo.value !== this.codigo) campo.value = this.codigo;
    this.error.set('');
    if (this.codigo.length === 6 && !this.cargando()) this.ingresar();
  }

  volver() {
    this.clave = ''; this.codigo = ''; this.mayus.set(false); this.verClave.set(false);
    this.limpiar();
    this.paso.set('datos');
    this.enfocar('clave');
  }

  private falta(campo: 'email' | 'clave', mensaje: string) {
    this.error.set(mensaje); this.campoMal.set(campo);
    this.enfocar(campo);
  }

  async ingresar() {
    if (this.cargando()) return;
    const conCodigo = this.paso() === 'codigo';
    this.limpiar();
    if (conCodigo) {
      if (this.codigo.length < 6) { this.error.set('Escribe los 6 números del código.'); this.enfocar('codigo'); return; }
    } else {
      this.email = this.email.trim();
      if (!this.email) return this.falta('email', 'Escribe tu correo.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.email)) return this.falta('email', 'Revisa el correo: parece incompleto.');
      if (!this.clave) return this.falta('clave', 'Escribe tu contraseña.');
    }
    this.cargando.set(true);
    try {
      const u = await this.auth.ingresar(this.email, this.clave, conCodigo ? this.codigo : undefined);
      if (!u) {
        // Doble factor: la cuenta pide el código de la app autenticadora
        this.paso.set('codigo');
        this.enfocar('codigo');
        return;
      }
      this.clave = ''; this.codigo = '';
      this.router.navigateByUrl(u.debeCambiarClave ? '/mi-cuenta' : this.auth.inicio());
    } catch (e) {
      this.error.set(await mensajeError(e));
      if (conCodigo) { this.codigo = ''; this.enfocar('codigo'); }
      else { this.rechazado.set((e as { status?: number })?.status === 401); this.enfocar('clave'); }
    } finally {
      this.cargando.set(false);
    }
  }

  private enfocar(id: string) {
    setTimeout(() => document.getElementById(id)?.focus(), 40);
  }
}
