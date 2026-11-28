import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Auth } from '../core/auth.service';
import { mensajeError } from '../core/api.service';
import { TemaService } from '../core/tema.service';
import { Icono } from '../shared/icono';

type Paso = 'correo' | 'clave' | 'codigo';
const DOMINIO = '@translogisticadelsur.com';

// Inicio de sesión paso a paso: una pregunta por pantalla (correo → contraseña → código solo si la cuenta lo pide).
// El avance se muestra como la carretera del logo: un mojón por paso y el punto ámbar avanza hasta el Tablero.
// El paso del correo no consulta al servidor, así la pantalla no revela qué correos existen.
// Sigue la apariencia del sistema (claro/oscuro) y, al salir, devuelve el tema que el usuario eligió en la plataforma.
@Component({
  selector: 'app-ingresar',
  imports: [FormsModule, Icono],
  template: `
    <main class="pantalla">
      <section class="lado">
        <header class="arriba">
          <div class="marca"><img src="icono.png" alt="" width="160" height="70"><span>Translogística del Sur</span></div>
        </header>

        <!-- Celular: la carretera en horizontal -->
        <div class="via-h" aria-hidden="true" [style.--avance]="avanceH() + '%'">
          <div class="calzada-h"><div class="rec"></div><div class="veh"></div></div>
          <ol [style.grid-template-columns]="'repeat(' + mojones().length + ', 1fr)'">
            @for (m of mojones(); track m.k; let i = $index) {
              <li [class.hecho]="i + 1 < numero()" [class.ahora]="i + 1 === numero()">{{ m.corto }}</li>
            }
          </ol>
        </div>

        <form class="contenido" (ngSubmit)="avanzar()" novalidate>
          @switch (paso()) {
            @case ('correo') {
              <div class="paso">
                <p class="km">K1 <span>· de {{ total() }}</span></p>
                <h1>¿Con qué correo ingresa?</h1>
                <p class="sub">El que le asignó su empresa.</p>
                <label class="linea" for="email" [class.mal]="!!error()">
                  <input id="email" name="email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false"
                    [(ngModel)]="email" (ngModelChange)="error.set('')" (keydown)="teclaCorreo($event)" placeholder="nombre@empresa.com"
                    aria-label="Correo electrónico" [attr.aria-invalid]="!!error()"
                    [style.width]="sinDominio() ? (email.length + 0.6) + 'ch' : null" [class.corto]="sinDominio()" />
                  @if (sinDominio()) { <span class="dom" aria-hidden="true">{{ dominio }}</span> }
                </label>
                @if (sinDominio()) {
                  <div class="sugerencia">
                    <button type="button" class="chip" (click)="completar()">Completar con {{ dominio }}</button>
                    <span class="solo-escritorio">o <kbd>Tab</kbd></span>
                  </div>
                }
                @if (error()) { <div class="error" role="alert"><app-icono nombre="alerta" [tam]="17" /><span>{{ error() }}</span></div> }
                <div class="acciones">
                  <button class="entrar" type="submit" [disabled]="!email.trim()">Continuar <span class="fl" aria-hidden="true">→</span></button>
                  <span class="solo-escritorio">o presione <kbd>Enter</kbd></span>
                </div>
              </div>
            }
            @case ('clave') {
              <div class="paso">
                <p class="km">K2 <span>· de {{ total() }}</span></p>
                <h1>Escriba su contraseña</h1>
                <div class="chip-correo">
                  <i aria-hidden="true">{{ inicial() }}</i><span>{{ email }}</span>
                  <button type="button" (click)="cambiarCorreo()">Cambiar</button>
                </div>
                <!-- Para que el gestor de contraseñas asocie la clave con el correo -->
                <input class="oculto" type="email" name="usuario" autocomplete="username" [value]="email" tabindex="-1" aria-hidden="true" readonly />
                <label class="linea" for="clave" [class.mal]="!!error()">
                  <input id="clave" name="clave" [type]="verClave() ? 'text' : 'password'" autocomplete="current-password" [(ngModel)]="clave"
                    (keydown)="revisarMayus($event)" (keyup)="revisarMayus($event)" aria-label="Contraseña" [attr.aria-invalid]="!!error()" />
                  <button type="button" class="ver" (click)="verClave.set(!verClave())" [attr.aria-pressed]="verClave()"
                    [attr.aria-label]="verClave() ? 'Ocultar contraseña' : 'Mostrar contraseña'">{{ verClave() ? 'Ocultar' : 'Mostrar' }}</button>
                </label>
                @if (mayus()) { <div class="aviso" role="status">⇪ Bloq Mayús está activado</div> }
                @if (error()) { <div class="error" role="alert"><app-icono nombre="alerta" [tam]="17" /><span>{{ error() }}</span></div> }
                <div class="acciones">
                  <button class="entrar" type="submit" [disabled]="cargando() || !clave">
                    @if (cargando()) { <span class="giro" aria-hidden="true"></span>Ingresando… } @else { Ingresar <span class="fl" aria-hidden="true">→</span> }
                  </button>
                  <span>¿La olvidó? El administrador de su empresa puede restablecerla.</span>
                </div>
              </div>
            }
            @case ('codigo') {
              <div class="paso">
                <p class="km">K3 <span>· de {{ total() }}</span></p>
                <h1>Código de su app autenticadora</h1>
                <p class="sub">Abra la app en su celular y escriba los 6 números de Translogística del Sur. Cambian cada 30 segundos.</p>
                <div class="codigo" [class.mal]="!!error()">
                  <input id="codigo" name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" [ngModel]="codigo"
                    (ngModelChange)="escribirCodigo($event)" aria-label="Código de 6 números" [attr.aria-invalid]="!!error()" />
                  @for (d of casillas; track d) {
                    @if (d === 3) { <b aria-hidden="true"></b> }
                    <span class="casilla" [class.actual]="d === codigo.length" aria-hidden="true">{{ codigo[d] }}</span>
                  }
                </div>
                @if (error()) { <div class="error" role="alert"><app-icono nombre="alerta" [tam]="17" /><span>{{ error() }}</span></div> }
                <div class="acciones">
                  <button class="entrar" type="submit" [disabled]="cargando() || codigo.length < 6">
                    @if (cargando()) { <span class="giro" aria-hidden="true"></span>Verificando… } @else { Verificar <span class="fl" aria-hidden="true">→</span> }
                  </button>
                  <button type="button" class="volver" (click)="cambiarCorreo()">Volver a empezar</button>
                </div>
              </div>
            }
          }
        </form>
      </section>

      <!-- Escritorio: la carretera vertical con un mojón por paso -->
      <aside class="ruta" aria-label="Pasos para ingresar">
        <p class="tit">Ruta de ingreso</p>
        <div class="via" [style.--pos]="posicion() + '%'">
          <div class="calzada"></div>
          <div class="recorrido"></div>
          <div class="vehiculo" aria-hidden="true"></div>
          <ol class="mojones">
            @for (m of mojones(); track m.k; let i = $index) {
              <li class="mojon" [style.top]="m.pos + '%'" [class.hecho]="i + 1 < numero()" [class.ahora]="i + 1 === numero()"
                [attr.aria-current]="i + 1 === numero() ? 'step' : null">
                <span class="k">{{ m.k }}</span>
                <b>{{ m.nombre }}</b>
                <small>{{ m.desc }}</small>
              </li>
            }
          </ol>
        </div>
        <p class="lugar">Transporte de carga · Sur de Colombia</p>
      </aside>

      <footer class="pie"><span>Acceso solo para personal autorizado</span><span>© {{ anio }} · Pasto, Nariño</span></footer>
    </main>`,
  styles: [`
    /* Asfalto: oscuro en ambos temas, como el logo. El lado del formulario sigue el tema. */
    :host { display: block; --asfalto: #16181c; --calzada: #24272d; --as-texto: #ece8df; --as-tenue: #8f8a80; --as-borde: rgba(236, 232, 223, .55);
      --amarillo-via: #f7bd24; --mono: ui-monospace, 'SF Mono', 'Cascadia Mono', Consolas, monospace; }
    .pantalla { min-height: 100dvh; display: grid; grid-template-columns: minmax(0, 1fr) clamp(340px, 30vw, 500px); grid-template-rows: 1fr auto; background: var(--gris-0); color: var(--gris-8); }

    /* ── Lado del formulario ── */
    .lado { display: grid; grid-template-rows: auto auto 1fr; min-width: 0; }
    .arriba { display: flex; align-items: center; justify-content: space-between; padding: 26px clamp(20px, 4.5vw, 56px); }
    .marca { display: flex; align-items: center; gap: 12px; font-weight: 700; font-size: 15px; letter-spacing: -.01em; }
    .marca img { width: 54px; height: auto; display: block; }

    .contenido { align-self: center; width: 100%; max-width: 880px; padding: 32px clamp(20px, 5vw, 96px) 40px clamp(20px, 9vw, 120px); }
    .paso { display: flex; flex-direction: column; gap: 22px; min-width: 0; animation: entrar .35s cubic-bezier(.2, .7, .2, 1) both; }
    @keyframes entrar { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
    .km { margin: 0; font: 600 12.5px/1 var(--mono); letter-spacing: .04em; color: var(--primario-texto); }
    .km span { color: var(--gris-5); font-weight: 500; }
    h1 { margin: 0; font-size: clamp(32px, 4.2vw, 50px); line-height: 1.04; letter-spacing: -.045em; font-weight: 800; color: var(--gris-8); text-wrap: balance; }
    .sub { margin: -10px 0 4px; color: var(--gris-5); font-size: 15.5px; line-height: 1.5; max-width: 46ch; text-wrap: pretty; }

    /* Campo de una sola línea, grande: el subrayado se vuelve ámbar con el foco */
    .linea { display: flex; align-items: baseline; gap: 2px; min-width: 0; border-bottom: 2px solid var(--gris-8); padding: 6px 0 10px; cursor: text;
      transition: border-color var(--transicion), box-shadow var(--transicion); }
    .linea:focus-within { border-bottom-color: var(--primario); box-shadow: 0 2px 0 0 var(--primario); }
    .linea.mal { border-bottom-color: var(--rojo); box-shadow: 0 2px 0 0 var(--rojo); }
    .linea input { flex: 1; min-width: 0; min-height: 0; border: 0; padding: 0; border-radius: 0; background: transparent; box-shadow: none;
      font-size: clamp(20px, 2.1vw, 26px); font-weight: 600; letter-spacing: -.015em; color: var(--gris-8); }
    .linea input:focus { box-shadow: none; }
    .linea input.corto { flex: none; max-width: 70%; }
    .linea input::placeholder { color: var(--gris-4); font-weight: 500; }
    .dom { font-size: clamp(20px, 2.1vw, 26px); font-weight: 500; letter-spacing: -.015em; color: var(--gris-4); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .ver { align-self: center; min-height: 0; padding: 4px 8px; border: 0; background: transparent; box-shadow: none; color: var(--gris-5); font-size: 14px; }
    .ver:hover:not(:disabled) { background: var(--gris-15); color: var(--gris-8); }

    .sugerencia { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: -8px; font-size: 13.5px; color: var(--gris-5); }
    .chip { min-height: 30px; padding: 4px 12px; border-radius: 15px; font-size: 13px; background: var(--gris-15); border-color: var(--gris-2); box-shadow: none; white-space: normal; text-align: left; }
    kbd { font: 500 11.5px var(--mono); border: 1px solid var(--gris-2); border-radius: 4px; padding: 1px 6px; color: var(--gris-7); }

    .chip-correo { display: inline-flex; align-items: center; gap: 10px; align-self: flex-start; max-width: 100%; padding: 5px 5px 5px 6px;
      border: 1px solid var(--gris-2); border-radius: 22px; font-size: 14px; }
    .chip-correo i { width: 26px; height: 26px; border-radius: 50%; background: var(--gris-15); display: grid; place-items: center; flex: none;
      font: 700 11px var(--mono); font-style: normal; color: var(--gris-5); }
    .chip-correo span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chip-correo button { min-height: 0; padding: 4px 11px; border: 0; border-radius: 14px; background: var(--gris-15); box-shadow: none; font-size: 12.5px; color: var(--primario-texto); flex: none; }
    .oculto { position: absolute; width: 1px; height: 1px; min-height: 0; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); border: 0; opacity: 0; }

    .aviso { align-self: flex-start; padding: 8px 12px; border-radius: 8px; font-size: 13.5px; background: var(--primario-claro); color: var(--primario-texto); font-weight: 600; }
    .error { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; border-radius: 8px; font-size: 14px; line-height: 1.45;
      background: var(--rojo-claro); color: var(--rojo-texto); border-left: 3px solid var(--rojo); }
    .error app-icono { color: var(--rojo); margin-top: 1px; flex: none; }

    /* Código: un solo campo (admite pegar y el autocompletado del sistema) pintado como seis casillas */
    .codigo { position: relative; display: flex; align-items: center; gap: 10px; align-self: flex-start; }
    .codigo input { position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; opacity: 0; cursor: text; font-size: 16px; z-index: 1; }
    .casilla { width: 56px; height: 66px; display: grid; place-items: center; font: 600 28px var(--mono); border: 1.5px solid var(--gris-2);
      border-radius: 10px; background: var(--gris-1); color: var(--gris-8); transition: border-color var(--transicion), box-shadow var(--transicion); }
    .codigo:focus-within .casilla.actual { border-color: var(--primario); box-shadow: var(--anillo); background: var(--gris-0); }
    .codigo.mal .casilla { border-color: var(--rojo); }
    .codigo b { width: 12px; height: 2px; background: var(--gris-3); }

    .acciones { display: flex; align-items: center; gap: 10px 18px; flex-wrap: wrap; margin-top: 4px; color: var(--gris-5); font-size: 13.5px; }
    .entrar { min-height: 56px; padding: 0 30px; border: 0; border-radius: 10px; background: var(--primario); color: var(--sobre-primario);
      font-size: 16px; font-weight: 700; gap: 12px; box-shadow: none; }
    .entrar:hover:not(:disabled) { background: var(--primario-hover); }
    .entrar:disabled { opacity: 1; background: var(--gris-15); color: var(--gris-4); }
    .entrar .fl { display: inline-block; transition: transform .2s ease; }
    .entrar:hover:not(:disabled) .fl { transform: translateX(4px); }
    .volver { border: 0; background: transparent; box-shadow: none; color: var(--gris-5); min-height: 0; padding: 6px 4px; font-size: 13.5px; text-decoration: underline; text-underline-offset: 3px; }
    .volver:hover:not(:disabled) { background: transparent; color: var(--gris-8); }
    .giro { width: 17px; height: 17px; border-radius: 50%; border: 2.5px solid currentColor; border-right-color: transparent; animation: girar .7s linear infinite; }
    @keyframes girar { to { transform: rotate(360deg); } }

    /* Pie: barra de ancho completo al fondo de la pantalla, debajo del formulario y de la ruta */
    .pie { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; gap: 6px 16px; flex-wrap: wrap;
      padding: 14px clamp(20px, 4.5vw, 56px); border-top: 1px solid var(--gris-2); background: var(--gris-0); font-size: 12.5px; color: var(--gris-5); }

    /* ── Ruta (escritorio): carretera vertical, bermas blancas, línea central y un mojón por paso ── */
    .ruta { background: var(--asfalto); color: var(--as-texto); padding: 40px 40px 34px; display: grid; grid-template-rows: auto 1fr auto; min-height: 520px; }
    .tit, .lugar { margin: 0; font: 600 11.5px var(--mono); letter-spacing: .08em; text-transform: uppercase; color: var(--as-tenue); }
    .lugar { letter-spacing: .03em; text-transform: none; font-weight: 500; font-size: 12px; }
    .via { position: relative; margin: 28px 0; }
    .calzada { position: absolute; left: 22px; top: -28px; bottom: -28px; width: 56px; background: var(--calzada);
      border-left: 2px solid var(--as-borde); border-right: 2px solid var(--as-borde); }
    .calzada::before { content: ''; position: absolute; left: 50%; top: 0; bottom: 0; width: 3px; transform: translateX(-50%);
      background: repeating-linear-gradient(to bottom, rgba(236, 232, 223, .28) 0 18px, transparent 18px 34px); }
    .recorrido { position: absolute; left: 50px; top: -28px; width: 4px; transform: translateX(-50%); height: calc(var(--pos, 8%) + 28px);
      background: repeating-linear-gradient(to bottom, var(--amarillo-via) 0 18px, transparent 18px 34px); transition: height .7s cubic-bezier(.3, .7, .2, 1); }
    .vehiculo { position: absolute; left: 50px; top: var(--pos, 8%); width: 24px; height: 24px; margin: -12px 0 0 -12px; border-radius: 50%; z-index: 2;
      background: var(--amarillo-via); box-shadow: 0 0 0 5px var(--calzada), 0 0 0 7px rgba(247, 189, 36, .35); transition: top .7s cubic-bezier(.3, .7, .2, 1); }
    .mojones { list-style: none; margin: 0; padding: 0; position: absolute; inset: 0; }
    .mojon { position: absolute; left: 100px; right: 0; transform: translateY(-50%); display: grid; gap: 2px; color: var(--as-tenue);
      transition: top .5s cubic-bezier(.3, .7, .2, 1); animation: aparecer .45s ease both; }
    @keyframes aparecer { from { opacity: 0; } to { opacity: 1; } }
    .mojon .k { font: 600 11.5px var(--mono); letter-spacing: .05em; }
    .mojon b { font-size: 16px; font-weight: 600; transition: color .3s; }
    .mojon small { font-size: 12.5px; line-height: 1.4; }
    .mojon.ahora b, .mojon.hecho b { color: var(--as-texto); }
    .mojon.ahora .k { color: var(--amarillo-via); }
    .mojon.hecho .k::after { content: '  ✓'; color: var(--amarillo-via); }

    /* ── Celular: sin panel lateral; la carretera pasa a horizontal bajo la barra superior ── */
    .via-h { display: none; }
    @media (max-width: 900px) {
      .pantalla { grid-template-columns: 1fr; }
      .ruta { display: none; }
      .arriba { padding: 16px 18px; }
      .marca img { width: 44px; }
      .via-h { display: grid; gap: 7px; padding: 12px 18px 14px; background: var(--asfalto); }
      .calzada-h { position: relative; height: 26px; background: var(--calzada); border-block: 1.5px solid var(--as-borde); }
      .calzada-h::before { content: ''; position: absolute; top: 50%; left: 0; right: 0; height: 2.5px; transform: translateY(-50%);
        background: repeating-linear-gradient(to right, rgba(236, 232, 223, .28) 0 14px, transparent 14px 26px); }
      .rec { position: absolute; top: 50%; left: 0; height: 3px; transform: translateY(-50%); width: var(--avance, 6%);
        background: repeating-linear-gradient(to right, var(--amarillo-via) 0 14px, transparent 14px 26px); transition: width .7s cubic-bezier(.3, .7, .2, 1); }
      .veh { position: absolute; top: 50%; left: var(--avance, 6%); width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%;
        background: var(--amarillo-via); box-shadow: 0 0 0 4px var(--calzada); transition: left .7s cubic-bezier(.3, .7, .2, 1); }
      .via-h ol { list-style: none; margin: 0; padding: 0; display: grid; font: 600 10.5px var(--mono); color: var(--as-tenue); letter-spacing: .03em; }
      .via-h li:last-child { text-align: right; }
      .via-h li:not(:first-child):not(:last-child) { text-align: center; }
      .via-h li.ahora { color: var(--amarillo-via); }
      .via-h li.hecho { color: var(--as-texto); }
      /* Tablet: el formulario centrado con un ancho cómodo, el botón justo debajo del campo */
      .contenido { align-self: center; max-width: 600px; margin-inline: auto; padding: 32px 24px 12vh; }
      .solo-escritorio { display: none; }
      .pie { justify-content: center; text-align: center; padding: 12px 18px calc(14px + env(safe-area-inset-bottom)); }
    }

    /* Celular vertical: el botón baja a la zona del pulgar */
    @media (max-width: 600px) {
      .arriba, .via-h { padding-inline: 18px; }
      .contenido { align-self: stretch; display: flex; max-width: none; padding: 24px 18px 18px; }
      .paso { flex: 1; gap: 18px; }
      h1 { font-size: clamp(28px, 8.4vw, 38px); }
      .sub { font-size: 15px; }
      .acciones { margin-top: auto; flex-direction: column; align-items: stretch; text-align: center; padding-top: 8px; }
      .entrar { justify-content: center; }
      .casilla { width: 44px; height: 56px; font-size: 22px; }
      .codigo { gap: 6px; align-self: stretch; justify-content: space-between; }
      .codigo b { width: 6px; }
    }
    @media (max-width: 360px) {
      .casilla { width: 38px; height: 50px; font-size: 20px; }
      .via-h ol { font-size: 9.5px; }
      .marca span { font-size: 14px; }
    }

    /* Celular acostado o pantallas muy bajas: todo más compacto y el botón a la vista sin bajar */
    @media (max-width: 900px) and (max-height: 520px) {
      .arriba { padding-block: 10px; }
      .marca img { width: 38px; }
      .via-h { gap: 4px; padding-block: 8px 9px; }
      .calzada-h { height: 20px; }
      .contenido { align-self: start; display: block; max-width: 640px; padding: 16px 24px 20px; }
      .paso { gap: 12px; }
      h1 { font-size: 26px; }
      .sub { margin: -6px 0 0; }
      .acciones { margin-top: 0; flex-direction: row; align-items: center; text-align: left; padding-top: 0; }
      .entrar { min-height: 48px; }
      .pie { padding-block: 8px; }
    }

    /* Escritorio con poca altura (portátiles pequeños, ventana reducida) */
    @media (min-width: 901px) and (max-height: 640px) {
      .arriba { padding-block: 16px; }
      .contenido { padding-block: 12px 20px; }
      .paso { gap: 16px; }
      h1 { font-size: clamp(30px, 3.6vw, 42px); }
      .entrar { min-height: 50px; }
      .ruta { padding-block: 24px 20px; min-height: 0; }
      .via { margin: 20px 0; }
      .mojon small { display: none; }
      .pie { padding-block: 10px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .paso { animation: none; }
      .recorrido, .vehiculo, .rec, .veh, .mojon { transition: none; animation: none; }
    }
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
  // El código solo entra en la ruta cuando el servidor confirma que esa cuenta tiene doble factor
  // (preguntarlo antes, solo con el correo, dejaría saber desde afuera qué correos existen y cuáles son de administradores).
  readonly pideCodigo = signal(false);
  readonly mojones = computed(() => this.pideCodigo() ? [
    { k: 'K1', corto: 'K1 Correo', nombre: 'Correo', desc: 'El que le asignó su empresa', pos: 8 },
    { k: 'K2', corto: 'K2 Clave', nombre: 'Contraseña', desc: 'Puede verla antes de enviar', pos: 34 },
    { k: 'K3', corto: 'K3 Código', nombre: 'Código', desc: 'App autenticadora', pos: 60 },
    { k: 'FIN', corto: 'Tablero', nombre: 'Tablero', desc: 'Su operación del día', pos: 92 },
  ] : [
    { k: 'K1', corto: 'K1 Correo', nombre: 'Correo', desc: 'El que le asignó su empresa', pos: 8 },
    { k: 'K2', corto: 'K2 Clave', nombre: 'Contraseña', desc: 'Puede verla antes de enviar', pos: 50 },
    { k: 'FIN', corto: 'Tablero', nombre: 'Tablero', desc: 'Su operación del día', pos: 92 },
  ]);
  readonly total = computed(() => this.mojones().length - 1);
  readonly paso = signal<Paso>('correo');
  readonly anio = new Date().getFullYear();
  readonly cargando = signal(false);
  readonly error = signal('');
  readonly verClave = signal(false);
  readonly mayus = signal(false);
  private readonly correoEscrito = signal('');
  readonly sinDominio = computed(() => { const v = this.correoEscrito().trim(); return v.length > 0 && !v.includes('@'); });
  readonly numero = computed(() => ({ correo: 1, clave: 2, codigo: 3 })[this.paso()]);
  readonly posicion = computed(() => this.mojones()[this.numero() - 1].pos);
  readonly avanceH = computed(() => (this.pideCodigo() ? [6, 37, 68, 97] : [6, 50, 97])[this.numero() - 1]);
  readonly inicial = computed(() => (this.correoEscrito().trim()[0] || '·').toUpperCase());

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
    this.enfocar('email');
  }

  // ngModel no avisa a las señales: se copia el correo en cada revisión para la sugerencia de dominio
  ngDoCheck() { if (this.correoEscrito() !== this.email) this.correoEscrito.set(this.email); }

  completar() {
    this.email = this.email.trim() + DOMINIO;
    this.error.set('');
    this.enfocar('email');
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

  cambiarCorreo() {
    this.clave = ''; this.codigo = ''; this.error.set(''); this.mayus.set(false); this.verClave.set(false);
    this.pideCodigo.set(false);
    this.paso.set('correo');
    this.enfocar('email');
  }

  avanzar() {
    if (this.paso() === 'correo') {
      this.email = this.email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.email)) {
        this.error.set(this.email.includes('@') ? 'Revise el correo: parece incompleto.' : 'Escriba el correo completo o use «Completar».');
        return;
      }
      this.error.set('');
      this.paso.set('clave');
      this.enfocar('clave');
      return;
    }
    this.ingresar();
  }

  async ingresar() {
    if (this.cargando()) return;
    this.cargando.set(true); this.error.set('');
    const conCodigo = this.paso() === 'codigo';
    try {
      const u = await this.auth.ingresar(this.email.trim(), this.clave, conCodigo ? this.codigo.trim() : undefined);
      if (!u) {
        // Doble factor: falta el código de la app; recién ahora aparece el paso en la ruta
        this.pideCodigo.set(true);
        this.paso.set('codigo');
        this.enfocar('codigo');
        return;
      }
      this.clave = ''; this.codigo = '';
      this.router.navigateByUrl(u.debeCambiarClave ? '/mi-cuenta' : this.auth.inicio());
    } catch (e) {
      this.error.set(await mensajeError(e));
      if (conCodigo) { this.codigo = ''; this.enfocar('codigo'); } else this.enfocar('clave');
    } finally {
      this.cargando.set(false);
    }
  }

  private enfocar(id: string) {
    setTimeout(() => document.getElementById(id)?.focus(), 40);
  }
}
