import { AfterViewInit, Component, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LogoVector } from '../shared/logo-vector';

// Página pública de Translogística del Sur. La información de la empresa sale del documento de constitución;
// el tablero de la plataforma es una vista ilustrativa con datos de ejemplo.
// Fotos de Pasto (Wikimedia Commons, CC BY-SA): «Volcán Galeras y Pasto» de Felipeortegag y
// «Catedral de San Juan de Pasto y centro de la Ciudad» de Carolina.obando.paz. El crédito va en el pie.
@Component({
  selector: 'app-landing',
  imports: [RouterLink, LogoVector],
  template: `
    <a class="saltar" href="#principal">Saltar al contenido</a>
    <span class="vigia" aria-hidden="true"></span>

    <!-- ── Encabezado ── -->
    <header class="cab" [class.solida]="desplazado() || menu()">
      <div class="contenedor fila-cab">
        <a class="marca" href="#inicio" aria-label="Translogística del Sur, inicio"><app-logo-vector /></a>
        <nav class="menu" [class.abierto]="menu()" aria-label="Secciones">
          @for (s of secciones; track s.id) {
            @if (s.sub) {
              <div class="desplegable">
                <a [href]="'#' + s.id" [class.activo]="activa() === s.id" (click)="menu.set(false)" aria-haspopup="true">{{ s.t }}
                  <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></a>
                <div class="submenu">
                  @for (x of s.sub; track x.t) { <a [href]="'#' + x.id" (click)="menu.set(false)">{{ x.t }}</a> }
                </div>
              </div>
            } @else {
              <a [href]="'#' + s.id" [class.activo]="activa() === s.id" (click)="menu.set(false)">{{ s.t }}</a>
            }
          }
        </nav>
        <div class="acciones-cab">
          <a class="btn btn-borde chico ocultar-movil" href="#plataforma"><span class="play" aria-hidden="true"><svg viewBox="0 0 24 24"><path [attr.d]="iconos['play']" /></svg></span>Ver demo</a>
          <a class="btn btn-amarillo chico" routerLink="/ingresar"><svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['usuario']" /></svg>Ingresar</a>
          <button type="button" class="hamburguesa" (click)="menu.set(!menu())" [attr.aria-expanded]="menu()" aria-label="Abrir menú"><span></span><span></span></button>
        </div>
      </div>
    </header>

    <main id="principal">
      <!-- ── Portada ── -->
      <section class="portada" id="inicio">
        <img class="portada-foto" src="landing/galeras-1280.webp" srcset="landing/galeras-800.webp 800w, landing/galeras-1280.webp 1280w, landing/galeras-1920.webp 1920w"
          sizes="100vw" width="1920" height="1200" fetchpriority="high" decoding="async"
          alt="El volcán Galeras sobre la ciudad de San Juan de Pasto" />
        <div class="contenedor portada-grid">
          <div class="portada-txt">
            <p class="ceja entra"><span class="punto" aria-hidden="true"></span>Gestión logística inteligente</p>
            <h1 class="entra"><span>La operación de carga,</span> <span class="amarillo">conectada de principio a fin.</span></h1>
            <p class="portada-desc entra e2">Plataforma web para gestionar viajes, remesas y manifiestos RNDC, seguimiento GPS, pago a conductores y contabilidad. Desarrollada en Pasto por Translogística del Sur.</p>
            <div class="cta entra e3">
              <a class="btn btn-amarillo" routerLink="/ingresar">Ingresar a la plataforma <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['flecha']" /></svg></a>
              <a class="btn btn-borde" href="#plataforma"><svg class="lleno" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>Ver demo</a>
            </div>
          </div>
          <figure class="tablero-marco entra e3" aria-label="Vista ilustrativa del tablero de la plataforma, con datos de ejemplo">
            <div class="tablero">
              <aside class="tab-lado" aria-hidden="true">
                <app-logo-vector class="tab-logo" />
                @for (m of modulos; track m.t; let i = $index) {
                  <span [class.activo]="i === 0"><svg viewBox="0 0 24 24"><path [attr.d]="iconos[m.i]" /></svg>{{ m.t }}</span>
                }
              </aside>
              <div class="tab-cuerpo">
                <div class="tab-cabeza"><b class="tab-titulo">Resumen General</b><span class="tab-fecha">Octubre 2026</span></div>
                <div class="kpis">
                  @for (k of kpis; track k.t) {
                    <div class="kpi"><span [class]="'kpi-ico ' + k.c"><svg viewBox="0 0 24 24"><path [attr.d]="iconos[k.i]" /></svg></span>
                      <small>{{ k.t }}</small><b>{{ k.v }}</b><em [class.verde]="k.ok">{{ k.d }}</em></div>
                  }
                </div>
                <div class="grafica">
                  <small>Actividad mensual</small>
                  <svg viewBox="0 0 400 120" preserveAspectRatio="none">
                    <defs><linearGradient id="lp-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#f6b80f" stop-opacity=".28" /><stop offset="1" stop-color="#f6b80f" stop-opacity="0" /></linearGradient></defs>
                    <path class="area" [attr.d]="area" /><path class="linea" [attr.d]="linea" />
                    @for (p of puntos; track $index) { @if ($index % 3 === 2) { <circle [attr.cx]="p[0]" [attr.cy]="p[1]" r="3.2" /> } }
                  </svg>
                  <span class="globo">128</span>
                  <div class="meses"><span>Jul</span><span>Ago</span><span>Sep</span><span>Oct</span></div>
                </div>
              </div>
            </div>
            <figcaption>Vista ilustrativa · datos de ejemplo</figcaption>
          </figure>
        </div>
        <svg class="ola" viewBox="0 0 1440 260" preserveAspectRatio="none" aria-hidden="true">
          <path class="ola-amarilla" d="M380 260C780 214 1130 118 1440 -6V260Z" />
          <path class="ola-negra" d="M560 260C920 226 1210 150 1440 44V260Z" />
          <path class="ola-blanca" d="M0 206C330 262 800 262 1100 200C1250 168 1360 128 1440 96V260H0Z" />
        </svg>
      </section>

      <!-- ── Plataforma ── -->
      <section class="seccion plataforma" id="plataforma">
        <div class="contenedor">
          <div class="cabeza-centro revelar">
            <p class="etiqueta centro">Plataforma completa</p>
            <h2>Una plataforma integral</h2>
            <p class="texto">Todo el control de tu operación en un solo lugar.</p>
          </div>
          <ul class="funciones revelar">
            @for (f of funciones; track f.t) {
              <li class="funcion">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="duo[f.i][0]" /><path class="acento" [attr.d]="duo[f.i][1]" /></svg>
                <h3>{{ f.t }}</h3>
                <p>{{ f.d }}</p>
              </li>
            }
          </ul>
        </div>
        <svg class="plat-trazo" viewBox="0 0 400 160" preserveAspectRatio="none" aria-hidden="true"><path d="M0 150C150 140 300 90 410 -10" /></svg>
      </section>

      <!-- ── Cómo funciona ── -->
      <section class="seccion proceso" id="proceso">
        <div class="contenedor dos-col angosta">
          <div class="revelar">
            <p class="etiqueta">Cómo funciona</p>
            <h2><span class="linea-b">Del registro al cierre,</span> <span class="linea-b">de forma simple</span></h2>
            <p class="texto">Un flujo de trabajo eficiente que conecta toda tu operación.</p>
            <button type="button" class="btn btn-amarillo chico" (click)="verProceso()" [attr.aria-expanded]="procesoAbierto()" aria-controls="detalle-paso">
              Conoce el proceso <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['flecha']" /></svg></button>
          </div>
          <div class="revelar">
            <ol class="pasos">
              @for (p of paradas; track p.t; let i = $index) {
                <li><button type="button" class="paso" [class.activo]="procesoAbierto() && paso() === i" (click)="elegir(i)" [attr.aria-pressed]="procesoAbierto() && paso() === i">
                  <span class="num">0{{ i + 1 }}</span>
                  <span class="circ"><svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos[p.i]" /></svg></span>
                  <span class="nom">{{ p.t }}</span>
                </button></li>
              }
            </ol>
            <div class="detalle-paso" id="detalle-paso" aria-live="polite">
              @if (procesoAbierto()) {
                @for (k of [paso()]; track k) {
                  <div class="detalle-tarjeta">
                    <div><h3>{{ paradas[k].t }}</h3><p>{{ paradas[k].d }}</p></div>
                    <ul>@for (x of paradas[k].items; track x) { <li><svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['check']" /></svg>{{ x }}</li> }</ul>
                  </div>
                }
              }
            </div>
          </div>
        </div>
      </section>

      <!-- ── SurTrack ── -->
      <section class="surtrack-sec" id="surtrack">
        <div class="contenedor">
          <div class="surtrack revelar">
            <div class="st-txt">
              <p class="etiqueta">SurTrack</p>
              <h2>Tu app en el celular</h2>
              <p>La misma plataforma, ahora en Android, para conductores. Gestiona tus viajes, reporta entregas y mantente siempre conectado.</p>
              <a class="gplay" href="https://play.google.com/store/apps/details?id=com.surtrack.gps" target="_blank" rel="noopener">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path class="gp1" d="M1.34.92a1.5 1.5 0 0 0-.11.57v21.02c0 .22.04.42.12.6l11.16-11.09z" /><path class="gp2" d="m13.54 10.99 3.26-3.24L3.45.2A1.47 1.47 0 0 0 2.5.02z" /><path class="gp3" d="m13.54 13.06-11 10.93c.3.04.61-.02.9-.18l13.33-7.54z" /><path class="gp4" d="m22.02 13.3-3.92 2.22-3.52-3.5 3.55-3.52 3.89 2.2a1.49 1.49 0 0 1 0 2.6z" /></svg>
                <span><small>DISPONIBLE EN</small>Google Play</span>
              </a>
            </div>
            <div class="telefono-zona" aria-hidden="true">
              <svg class="pin-fondo" viewBox="0 0 24 24"><path [attr.d]="iconos['pin']" /></svg>
              <div class="telefono">
                <div class="pantalla-app">
                  <div class="app-estado"><b>9:41</b><span><i></i><i></i><i></i></span></div>
                  <app-logo-vector class="app-logo" />
                  <span class="app-pildora">Conductor</span>
                  <div class="app-marca"><svg viewBox="0 0 24 24"><path [attr.d]="iconos['pin']" /></svg><b>SurTrack</b></div>
                  <small class="app-lema">Tu ruta, en tus manos</small>
                  <div class="app-mapa">
                    <img src="landing/surtrack-mapa.webp" width="480" height="335" loading="lazy" decoding="async" alt="" />
                    <svg class="app-ruta" viewBox="0 0 100 70" preserveAspectRatio="none"><path d="M8 64C20 52 26 44 38 42S52 30 58 24 74 14 92 8" /></svg>
                  </div>
                </div>
              </div>
            </div>
            <ul class="st-lista">
              @for (f of funcionesApp; track f) { <li><span class="chk"><svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['check']" /></svg></span>{{ f }}</li> }
            </ul>
          </div>
        </div>
      </section>

      <!-- ── Servicios ── -->
      <section class="seccion" id="servicios">
        <div class="contenedor dos-col angosta">
          <div class="revelar">
            <p class="etiqueta">Nuestros servicios</p>
            <h2><span class="linea-b">Más que software:</span> <span class="linea-b">una solución completa</span></h2>
            <p class="texto">Acompañamos tu operación con servicios especializados y tecnología de vanguardia.</p>
            <button type="button" class="btn btn-amarillo chico" (click)="servDetalle.set(!servDetalle())" [attr.aria-expanded]="servDetalle()" aria-controls="lista-servicios">
              {{ servDetalle() ? 'Ocultar detalle' : 'Ver servicios' }} <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['flecha']" /></svg></button>
          </div>
          <ul class="servicios revelar" id="lista-servicios" [class.detalle]="servDetalle()">
            @for (s of servicios; track s.t; let i = $index) {
              <li class="servicio" tabindex="0" [id]="'serv-' + i">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="duo[s.i][0]" /><path class="acento" [attr.d]="duo[s.i][1]" /></svg>
                <h3>{{ s.t }}</h3>
                <p>{{ s.d }}</p>
              </li>
            }
          </ul>
        </div>
      </section>

      <!-- ── Empresa ── -->
      <section class="empresa-sec" id="empresa">
        <div class="empresa">
          <div class="foto-marco revelar">
            <img src="landing/catedral-640.webp" srcset="landing/catedral-640.webp 640w, landing/catedral-1100.webp 1100w" sizes="(max-width: 860px) 100vw, 40vw"
              width="1100" height="880" loading="lazy" decoding="async" alt="Catedral de San Juan de Pasto y el centro de la ciudad, con las montañas al fondo" />
          </div>
          <div class="empresa-txt revelar">
            <p class="etiqueta">Nuestra empresa</p>
            <h2><span class="linea-b">Hechos en Pasto,</span> <span class="linea-b">para el sur de Colombia.</span></h2>
            <p class="texto">Somos Gestión Logística y de Transporte del Sur S.A.S., una empresa de la Fundación del Sur para el Desarrollo de Nariño (FUNDESUR NARIÑO).</p>
            <button type="button" class="btn btn-contorno chico" (click)="masEmpresa.set(!masEmpresa())" [attr.aria-expanded]="masEmpresa()" aria-controls="mas-empresa">
              {{ masEmpresa() ? 'Ver menos' : 'Conoce más sobre nosotros' }} <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['flecha']" /></svg></button>
            <div id="mas-empresa">
              @if (masEmpresa()) {
                <dl class="ficha">
                  <div><dt>Razón social</dt><dd>Gestión Logística y de Transporte del Sur S.A.S.</dd></div>
                  <div><dt>Sigla</dt><dd>Translogística del Sur S.A.S.</dd></div>
                  <div><dt>Respaldo</dt><dd>La carga puede ampararse con pólizas de mercancías y de responsabilidad civil.</dd></div>
                </dl>
              }
            </div>
          </div>
          <ul class="datos revelar">
            @for (d of datosEmpresa; track d.t) { <li><svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos[d.i]" /></svg><span>{{ d.t }}<br />{{ d.t2 }}</span></li> }
          </ul>
        </div>
      </section>

      <!-- ── Llamado final ── -->
      <section class="final">
        <svg class="final-ola" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden="true">
          <path class="fo-fondo" d="M0 0H1440V34C1300 52 1150 96 900 100C600 106 300 40 0 22Z" />
          <path class="fo-amarilla" d="M760 96C1000 100 1200 70 1440 40" />
        </svg>
        <svg class="final-trazos" viewBox="0 0 600 110" preserveAspectRatio="none" aria-hidden="true">
          <path d="M-10 112C120 52 300 22 610 18" /><path d="M-10 124C150 70 330 46 610 48" />
        </svg>
        <div class="contenedor final-fila revelar">
          <div>
            <h2>¿Listo para llevar tu operación <span class="amarillo">al siguiente nivel?</span></h2>
            <p>Ingresa ahora o solicita una demostración.</p>
          </div>
          <div class="cta">
            <a class="btn btn-amarillo" routerLink="/ingresar">Ingresar a la plataforma <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['flecha']" /></svg></a>
            <a class="btn btn-borde" href="#plataforma">Ver demo</a>
          </div>
        </div>
      </section>
    </main>

    <footer class="pie" id="contacto">
      <div class="contenedor pie-fila">
        <a class="marca" href="#inicio" aria-label="Translogística del Sur, inicio"><app-logo-vector /></a>
        <nav aria-label="Pie de página">
          @for (s of secciones; track s.id) { <a [href]="'#' + s.id">{{ s.t }}</a> }
        </nav>
        <address>Carrera 33A Calle 6 Casa 29, Barrio San Vicente<br />San Juan de Pasto, Nariño</address>
      </div>
      <div class="pie-base">
        <div class="contenedor pie-base-fila">
          <p>© {{ anio }} Translogística del Sur. Todos los derechos reservados.</p>
          <p class="lema">Conectamos su carga, impulsamos el sur</p>
        </div>
        <p class="contenedor creditos">Fotos: «Volcán Galeras y Pasto», Felipeortegag (CC BY-SA 4.0); «Catedral de San Juan de Pasto», Carolina.obando.paz (CC BY-SA 3.0), en Wikimedia Commons.</p>
      </div>
    </footer>`,
  styles: [`
    :host { display: block; --tinta: #111317; --tinta-2: #1a1d23; --texto: #15181d; --tenue: #5a6270; --borde: #e9ebef; --gris: #f5f6f8;
      --am: #f6b80f; --am-2: #ffc72e; --am-osc: #c98f00; --suave: cubic-bezier(.16,1,.3,1);
      font-family: var(--fuente); color: var(--texto); background: #fff; overflow-x: clip; -webkit-font-smoothing: antialiased; }
    * { box-sizing: border-box; }
    .contenedor { width: min(1200px, 100% - 48px); margin: 0 auto; }
    h1, h2, h3 { margin: 0; text-wrap: balance; letter-spacing: -.035em; }
    p { text-wrap: pretty; }
    path { fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
    svg.lleno path { fill: currentColor; stroke: none; }
    .amarillo { color: var(--am); }
    .saltar { position: absolute; left: -999px; top: 10px; z-index: 100; background: var(--am); color: var(--tinta); padding: 8px 12px; border-radius: 8px; font-weight: 700; }
    .saltar:focus { left: 12px; }
    .vigia { position: absolute; top: 0; left: 0; width: 1px; height: 24px; }
    a:focus-visible, button:focus-visible, .servicio:focus-visible { outline: 3px solid var(--am); outline-offset: 3px; }

    /* Botones (todos en píldora) */
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 10px; min-height: 52px; padding: 0 28px; border-radius: 999px; font: inherit; font-weight: 700;
      font-size: 15.5px; text-decoration: none; white-space: nowrap; cursor: pointer; border: 2px solid transparent;
      transition: transform .25s var(--suave), background-color .2s ease, border-color .2s ease, color .2s ease, box-shadow .25s ease; }
    .btn svg { width: 19px; height: 19px; flex: none; transition: transform .25s var(--suave); }
    .btn:hover svg:last-child { transform: translateX(3px); }
    .btn:active { transform: scale(.97); }
    .btn.chico { min-height: 44px; padding: 0 20px; font-size: 14.5px; }
    .btn-amarillo { background: var(--am); color: var(--tinta); box-shadow: 0 10px 24px -10px rgba(246,184,15,.75); }
    .btn-amarillo:hover { background: var(--am-2); box-shadow: 0 14px 30px -10px rgba(246,184,15,.85); }
    .btn-borde { color: #fff; border-color: rgba(255,255,255,.75); background: rgba(17,19,23,.25); }
    .btn-borde:hover { background: #fff; color: var(--tinta); border-color: #fff; }
    .btn-contorno { color: var(--tinta); border-color: var(--am); background: #fff; }
    .btn-contorno:hover { background: var(--am); }
    .play { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: #fff; color: var(--tinta); }
    .btn-borde:hover .play { background: var(--tinta); color: #fff; }
    .play svg { width: 10px; height: 10px; } .play path { fill: currentColor; stroke: none; }

    /* Encabezado */
    .cab { position: fixed; inset: 0 0 auto; z-index: 50; transition: background-color .3s ease, box-shadow .3s ease; }
    .cab.solida { background: rgba(17,19,23,.92); backdrop-filter: blur(12px); box-shadow: 0 1px 0 rgba(255,255,255,.06); }
    .fila-cab { display: flex; align-items: center; gap: 28px; height: 84px; transition: height .3s ease; }
    .cab.solida .fila-cab { height: 70px; }
    .marca { display: block; width: 128px; flex: none; --logo-texto: #fff; }
    .menu { display: flex; gap: 6px; margin: 0 auto; }
    .menu a { position: relative; padding: 10px 14px; color: #d4d8de; text-decoration: none; font-weight: 600; font-size: 14.5px; transition: color .2s ease; }
    .menu a::after { content: ''; position: absolute; left: 14px; right: 14px; bottom: 2px; height: 3px; border-radius: 3px; background: var(--am); transform: scaleX(0); transition: transform .3s var(--suave); }
    .menu a:hover, .menu a.activo { color: #fff; } .menu a.activo::after { transform: scaleX(1); }
    .desplegable { position: relative; }
    .desplegable > a { display: inline-flex; align-items: center; gap: 4px; }
    .chev { width: 14px; height: 14px; transition: transform .25s var(--suave); } .chev path { stroke-width: 2.4; }
    .submenu { position: absolute; left: 4px; top: 100%; min-width: 210px; padding: 8px; border-radius: 14px; background: #fff;
      box-shadow: 0 24px 50px -18px rgba(17,19,23,.45); opacity: 0; visibility: hidden; transform: translateY(6px);
      transition: opacity .2s ease, transform .25s var(--suave), visibility .2s; }
    .submenu a { display: block; padding: 10px 12px; border-radius: 9px; color: var(--texto); font-size: 14px; }
    .submenu a::after { display: none; }
    .submenu a:hover, .submenu a:focus-visible { background: #fff4d1; color: var(--tinta); }
    .desplegable:hover .submenu, .desplegable:focus-within .submenu { opacity: 1; visibility: visible; transform: none; }
    .desplegable:hover .chev, .desplegable:focus-within .chev { transform: rotate(180deg); }
    .acciones-cab { display: flex; align-items: center; gap: 12px; }
    .acciones-cab .btn-borde { border-color: rgba(255,255,255,.35); }
    .hamburguesa { display: none; width: 44px; height: 44px; border-radius: 12px; border: 1px solid rgba(255,255,255,.3); background: transparent; cursor: pointer;
      flex-direction: column; justify-content: center; align-items: stretch; gap: 5px; padding: 0 12px; }
    .hamburguesa span { display: block; height: 2px; background: #fff; border-radius: 2px; }

    /* Portada */
    .portada { position: relative; isolation: isolate; min-height: 720px; display: flex; align-items: center; padding: 120px 0 210px; background: #0d131d; color: #fff; overflow: hidden; }
    .portada-foto { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 42%; z-index: -2; animation: acercar 1.6s var(--suave) both; }
    .portada::before { content: ''; position: absolute; inset: 0; z-index: -1;
      background: linear-gradient(90deg, rgba(13,19,29,.94) 0%, rgba(13,19,29,.66) 38%, rgba(13,19,29,.14) 75%),
        linear-gradient(0deg, rgba(13,19,29,.42), transparent 45%), linear-gradient(180deg, rgba(13,19,29,.6), transparent 22%); }
    .portada-grid { position: relative; display: grid; grid-template-columns: minmax(0, .92fr) minmax(0, 1.08fr); gap: 44px; align-items: center; }
    .portada-txt { max-width: 590px; }
    .ceja { display: inline-flex; align-items: center; gap: 9px; margin: 0 0 20px; font-size: 13.5px; font-weight: 700; color: #fff; }
    .punto { width: 9px; height: 9px; border-radius: 50%; background: var(--am); box-shadow: 0 0 0 4px rgba(246,184,15,.22); }
    h1 { font-size: clamp(38px, 4.1vw, 60px); line-height: 1.04; font-weight: 800; letter-spacing: -.045em; }
    h1 span { display: block; }
    .portada-desc { max-width: 540px; margin: 22px 0 30px; font-size: 17px; line-height: 1.6; color: rgba(255,255,255,.9); }
    .cta { display: flex; flex-wrap: wrap; gap: 14px; }
    .ola { position: absolute; left: 0; bottom: -1px; width: 100%; height: clamp(110px, 15vw, 230px); z-index: 0; pointer-events: none; }
    .ola path { stroke: none; } .ola-amarilla { fill: var(--am); } .ola-negra { fill: #151a22; } .ola-blanca { fill: #fff; }
    .entra { animation: subir .9s var(--suave) both; } .e2 { animation-delay: .12s; } .e3 { animation-delay: .24s; }
    @keyframes subir { from { opacity: 0; transform: translateY(22px); } }
    @keyframes acercar { from { transform: scale(1.06); opacity: .4; } }

    /* Secciones */
    .seccion { padding: clamp(64px, 8vw, 110px) 0; }
    .dos-col { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: clamp(36px, 5vw, 72px); align-items: center; }
    .dos-col.angosta { grid-template-columns: minmax(0, 4.4fr) minmax(0, 7.6fr); }
    .etiqueta { display: flex; align-items: center; gap: 12px; margin: 0 0 14px; font-size: 14.5px; font-weight: 700; color: var(--texto); }
    .etiqueta::before { content: ''; width: 34px; height: 4px; border-radius: 4px; background: var(--am); }
    .linea-b { display: block; }
    h2 { font-size: clamp(28px, 2.9vw, 40px); line-height: 1.1; font-weight: 800; color: var(--tinta); }
    .texto { margin: 18px 0 28px; max-width: 46ch; font-size: 17px; line-height: 1.6; color: var(--tenue); }

    /* Tablero ilustrativo (dentro de la portada) */
    .tablero-marco { position: relative; z-index: 1; margin: 0; min-width: 0; }
    .tablero { position: relative; display: grid; grid-template-columns: 132px minmax(0, 1fr); border-radius: 24px; overflow: hidden; background: #f8fafc; color: var(--texto);
      border: 1px solid rgba(255,255,255,.6); box-shadow: 0 24px 70px rgba(0,0,0,.32); transform: rotate(-1.5deg); transition: transform .7s var(--suave); }
    .tablero-marco:hover .tablero { transform: rotate(-.5deg) translateY(-4px); }
    .tab-lado { display: flex; flex-direction: column; gap: 4px; padding: 16px 10px; background: var(--tinta); color: #cfd4db; font-size: 12px; font-weight: 600; }
    .tab-logo { display: block; width: 100px; margin: 0 auto 14px; --logo-texto: #fff; }
    .tab-lado span { display: flex; align-items: center; gap: 9px; padding: 8px 10px; border-radius: 9px; }
    .tab-lado span.activo { background: var(--am); color: var(--tinta); }
    .tab-lado svg { width: 15px; height: 15px; flex: none; }
    .tab-cuerpo { padding: 20px 20px 16px; background: #f8fafc; min-width: 0; }
    .tab-cabeza { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 14px; }
    .tab-titulo { font-size: 17px; letter-spacing: -.02em; }
    .tab-fecha { padding: 6px 10px; border-radius: 8px; background: #fff; border: 1px solid var(--borde); font-size: 11px; font-weight: 600; color: var(--tenue); }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
    .kpi { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 12px 6px; border-radius: 12px; background: #fff; border: 1px solid var(--borde); text-align: center; }
    .kpi small { font-size: 11px; font-weight: 700; color: var(--texto); } .kpi b { font-size: 24px; letter-spacing: -.03em; line-height: 1.1; }
    .kpi em { font-style: normal; font-size: 10.5px; color: var(--tenue); } .kpi em.verde { color: #12a150; font-weight: 700; }
    .kpi-ico { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; margin-bottom: 2px; }
    .kpi-ico svg { width: 19px; height: 19px; }
    .azul { background: #e8f0ff; color: #2f6bff; } .verde-f { background: #e6f7ee; color: #12a150; } .lila { background: #f0ebff; color: #6d4aff; } .am-f { background: #fff4d1; color: #d79a00; }
    .grafica { position: relative; margin-top: 12px; padding: 12px 14px 8px; border-radius: 12px; background: #fff; border: 1px solid var(--borde); }
    .grafica small { font-size: 11.5px; font-weight: 700; }
    .grafica svg { display: block; width: 100%; height: 110px; margin-top: 6px; overflow: visible; }
    .grafica .linea { stroke: var(--am); stroke-width: 3; vector-effect: non-scaling-stroke; }
    .grafica .area { fill: url(#lp-area); stroke: none; }
    .grafica circle { fill: #fff; stroke: var(--am); stroke-width: 2.5; vector-effect: non-scaling-stroke; }
    .globo { position: absolute; right: 10px; top: 16px; padding: 3px 8px; border-radius: 7px; background: var(--am); font-size: 11px; font-weight: 800; }
    .meses { display: flex; justify-content: space-between; padding: 6px 4px 0; font-size: 10.5px; color: var(--tenue); }
    figcaption { margin-top: 16px; font-size: 12px; font-weight: 600; color: rgba(255,255,255,.78); text-align: right; }

    /* Plataforma: seis funciones */
    .plataforma { position: relative; padding-top: clamp(40px, 5vw, 70px); }
    .cabeza-centro { max-width: 640px; margin: 0 auto 40px; text-align: center; }
    .etiqueta.centro { justify-content: center; }
    .cabeza-centro .texto { margin: 14px auto 0; }
    .funciones { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 14px; }
    .funcion { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 26px 16px; border-radius: 20px; background: #fff; text-align: center;
      border: 1px solid var(--borde); box-shadow: 0 10px 30px rgba(23,32,45,.07); transition: transform .3s var(--suave), box-shadow .3s ease, border-color .2s ease; }
    .funcion:hover { transform: translateY(-4px); border-color: var(--am); box-shadow: 0 16px 34px rgba(23,32,45,.11); }
    .funcion > svg { width: 42px; height: 42px; color: #f2a900; } .funcion > svg path { stroke-width: 1.7; } .funcion > svg .acento { stroke: var(--tinta); }
    .funcion h3 { font-size: 16px; color: var(--tinta); }
    .funcion p { margin: 0; font-size: 13px; line-height: 1.5; color: var(--tenue); }
    .plat-trazo { position: absolute; right: 0; bottom: -30px; width: 30%; height: 120px; pointer-events: none; }
    .plat-trazo path { stroke: var(--am); stroke-width: 14; vector-effect: non-scaling-stroke; }

    /* Proceso */
    .proceso { background: linear-gradient(180deg, #fff, var(--gris)); }
    .pasos { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
    .pasos li { position: relative; }
    .pasos li:not(:last-child)::after { content: ''; position: absolute; right: -8px; top: 62px; width: 8px; height: 8px; border: solid #b9bfc8; border-width: 2px 2px 0 0; transform: rotate(45deg); }
    .paso { display: flex; flex-direction: column; align-items: center; gap: 10px; width: 100%; padding: 0; border: 0; background: none; font: inherit; color: var(--texto); cursor: pointer; }
    .num { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: var(--am); font-size: 12px; font-weight: 800; }
    .circ { display: grid; place-items: center; width: 76px; height: 76px; border-radius: 50%; background: #fff; color: var(--tinta);
      box-shadow: 0 10px 24px -12px rgba(17,19,23,.35), 0 0 0 1px var(--borde); transition: transform .3s var(--suave), background-color .2s ease, box-shadow .3s ease; }
    .circ svg { width: 28px; height: 28px; } .circ svg path { stroke-width: 2.2; }
    .paso:hover .circ { transform: translateY(-4px); box-shadow: 0 16px 28px -12px rgba(17,19,23,.4), 0 0 0 2px var(--am); }
    .paso.activo .circ { background: var(--tinta); color: var(--am); box-shadow: 0 0 0 4px var(--am); }
    .nom { font-size: 15.5px; font-weight: 700; }
    .detalle-paso { min-height: 8px; }
    .detalle-tarjeta { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; margin-top: 30px; padding: 26px 28px; border-radius: 22px;
      background: var(--tinta); color: #fff; animation: subir .5s var(--suave) both; }
    .detalle-tarjeta h3 { font-size: 22px; color: var(--am); margin-bottom: 8px; }
    .detalle-tarjeta p { margin: 0; color: #c9ced6; line-height: 1.6; }
    .detalle-tarjeta ul, .st-lista, .servicios, .datos { list-style: none; margin: 0; padding: 0; }
    .detalle-tarjeta ul { display: flex; flex-direction: column; gap: 11px; }
    .detalle-tarjeta li { display: flex; gap: 10px; font-weight: 600; font-size: 14.5px; }
    .detalle-tarjeta li svg { width: 20px; height: 20px; flex: none; padding: 3px; border-radius: 50%; background: var(--am); color: var(--tinta); }
    .detalle-tarjeta li svg path { stroke-width: 3; }

    /* SurTrack */
    .surtrack-sec { padding: clamp(70px, 8vw, 110px) 0 clamp(64px, 8vw, 100px); background: var(--gris); }
    .surtrack-sec .contenedor { width: min(1320px, 100% - 32px); }
    .surtrack { position: relative; isolation: isolate; display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(220px, .8fr) minmax(0, .9fr); gap: 32px; align-items: center;
      padding: clamp(40px, 5vw, 64px); border-radius: 32px; background: radial-gradient(70% 90% at 50% 0%, #262a31, var(--tinta) 70%); color: #fff; }
    .surtrack::before { content: ''; position: absolute; z-index: -1; left: -1.5%; bottom: -14px; width: 46%; height: 70%; border-radius: 0 0 0 32px;
      border-left: 10px solid var(--am); border-bottom: 14px solid var(--am); border-bottom-left-radius: 60px 90px; }
    .surtrack .etiqueta { color: #fff; }
    .surtrack h2 { color: #fff; }
    .st-txt > p:not(.etiqueta) { margin: 16px 0 26px; color: #cdd2da; font-size: 16.5px; line-height: 1.6; max-width: 40ch; }
    .gplay { display: inline-flex; align-items: center; gap: 12px; padding: 10px 20px 10px 16px; border-radius: 12px; background: #000; border: 1px solid #5f6368; color: #fff; text-decoration: none;
      transition: transform .25s var(--suave), border-color .2s ease; }
    .gplay:hover { transform: translateY(-2px); border-color: #fff; }
    .gplay svg { width: 26px; height: 26px; } .gplay path { stroke: none; }
    .gp1 { fill: #00d7fe; } .gp2 { fill: #00f076; } .gp3 { fill: #ff3a44; } .gp4 { fill: #ffd400; }
    .gplay span { display: flex; flex-direction: column; font-size: 20px; font-weight: 600; line-height: 1.05; letter-spacing: -.01em; }
    .gplay small { font-size: 10px; font-weight: 600; letter-spacing: .04em; }
    .telefono-zona { position: relative; align-self: stretch; }
    .telefono { position: absolute; left: 50%; top: 46%; width: 250px; aspect-ratio: 720 / 1600; padding: 9px; border-radius: 40px; background: linear-gradient(145deg, #3a3e46, #0b0c0e);
      box-shadow: inset 0 0 0 2px #50555e, 0 50px 70px -30px rgba(0,0,0,.8); transform: translate(-50%, -50%) rotate(9deg); }
    .pin-fondo { position: absolute; left: 50%; top: 50%; width: 150px; height: 150px; transform: translate(-120%, -95%); color: var(--am); opacity: .35; }
    .pin-fondo path { fill: rgba(246,184,15,.35); stroke-width: 1.2; }
    .pantalla-app { position: relative; display: flex; flex-direction: column; align-items: center; height: 100%; overflow: hidden; border-radius: 32px;
      background: radial-gradient(120% 60% at 50% 20%, #2a2e36, #121418 70%); color: #fff; padding: 12px 12px 0; }
    .app-estado { display: flex; justify-content: space-between; width: 100%; padding: 2px 10px 0; font-size: 10px; }
    .app-estado span { display: flex; gap: 3px; align-items: flex-end; } .app-estado i { width: 4px; background: #fff; border-radius: 1px; }
    .app-estado i:nth-child(1) { height: 5px; } .app-estado i:nth-child(2) { height: 7px; } .app-estado i:nth-child(3) { height: 9px; }
    .app-logo { display: block; width: 128px; margin-top: 34px; --logo-texto: #fff; }
    .app-pildora { margin-top: 12px; padding: 4px 14px; border-radius: 999px; background: var(--am); color: var(--tinta); font-size: 9.5px; font-weight: 800; letter-spacing: .04em; }
    .app-marca { display: flex; align-items: center; gap: 4px; margin-top: 22px; }
    .app-marca svg { width: 20px; height: 20px; color: var(--am); } .app-marca path { stroke-width: 2.4; }
    .app-marca b { font-size: 23px; font-style: italic; font-weight: 800; letter-spacing: -.03em; }
    .app-lema { margin-top: 2px; font-size: 10.5px; font-style: italic; color: #c9ced6; }
    .app-mapa { position: relative; margin-top: auto; width: calc(100% + 24px); height: 44%; border-radius: 22px 22px 0 0; overflow: hidden; }
    .app-mapa img { width: 100%; height: 100%; object-fit: cover; }
    .app-ruta { position: absolute; inset: 0; width: 100%; height: 100%; }
    .app-ruta path { stroke: #2f6bff; stroke-width: 4; vector-effect: non-scaling-stroke; }
    .st-lista { display: flex; flex-direction: column; gap: 15px; }
    .st-lista li { display: flex; align-items: center; gap: 13px; font-weight: 600; font-size: 15.5px; }
    .chk { display: grid; place-items: center; width: 26px; height: 26px; flex: none; border-radius: 50%; background: var(--am); color: var(--tinta); }
    .chk svg { width: 15px; height: 15px; } .chk path { stroke-width: 3.2; }

    /* Servicios */
    .servicios { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
    .servicio { position: relative; display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 26px 18px; border-radius: 18px; background: #fff; text-align: center;
      border: 1px solid var(--borde); box-shadow: 0 14px 30px -22px rgba(17,19,23,.35); transition: transform .35s var(--suave), box-shadow .35s ease, border-color .2s ease; }
    .servicio > svg { width: 46px; height: 46px; color: #f2a900; } .servicio > svg path { stroke-width: 1.7; } .servicio > svg .acento { stroke: var(--tinta); }
    .servicio h3 { font-size: 16px; letter-spacing: -.015em; color: var(--tinta); }
    .servicio p { margin: 0; font-size: 13.5px; line-height: 1.55; color: var(--tenue); max-height: 0; opacity: 0; overflow: hidden; transition: opacity .3s ease; }
    .servicio:hover, .servicio:focus-visible { transform: translateY(-4px); border-color: var(--am); box-shadow: 0 22px 40px -24px rgba(17,19,23,.45); }
    .servicio:hover p, .servicio:focus-visible p, .servicios.detalle p { max-height: none; opacity: 1; }

    /* Empresa */
    .empresa-sec { padding: clamp(40px, 6vw, 80px) 0 clamp(24px, 3vw, 40px); }
    .empresa { display: grid; grid-template-columns: minmax(0, 4.2fr) minmax(0, 4.4fr) minmax(0, 3fr); gap: clamp(28px, 4vw, 56px); align-items: center;
      padding-right: max(24px, (100% - 1200px) / 2); }
    .foto-marco { position: relative; height: clamp(320px, 34vw, 440px); }
    .foto-marco::after { content: ''; position: absolute; inset: -12px -14px -12px 0; border: 8px solid var(--am); border-left: 0; border-radius: 0 50% 50% 0 / 0 60% 60% 0; pointer-events: none; }
    .foto-marco img { display: block; width: 100%; height: 100%; object-fit: cover; border-radius: 0 50% 50% 0 / 0 60% 60% 0; }
    .empresa-txt .texto { margin-bottom: 24px; }
    .ficha { margin: 22px 0 0; padding: 4px 18px; border-radius: 16px; background: var(--gris); animation: subir .45s var(--suave) both; }
    .ficha div { padding: 12px 0; border-top: 1px solid var(--borde); } .ficha div:first-child { border-top: 0; }
    .ficha dt { font-size: 12px; font-weight: 700; color: var(--tenue); } .ficha dd { margin: 2px 0 0; font-weight: 700; font-size: 14.5px; line-height: 1.45; }
    .datos { display: flex; flex-direction: column; gap: 26px; padding-left: 28px; border-left: 3px solid var(--am); }
    .datos li { display: flex; gap: 14px; font-size: 14.5px; line-height: 1.5; color: var(--texto); }
    .datos svg { width: 28px; height: 28px; flex: none; color: var(--am-osc); }

    /* Llamado final */
    .final { position: relative; overflow: hidden; isolation: isolate; padding: clamp(110px, 11vw, 150px) 0 clamp(96px, 9vw, 120px); background: var(--tinta); color: #fff; }
    .final-ola { position: absolute; left: 0; top: -1px; width: 100%; height: clamp(60px, 8vw, 120px); z-index: -1; }
    .fo-fondo { fill: #fff; stroke: none; } .fo-amarilla { stroke: var(--am); stroke-width: 9; vector-effect: non-scaling-stroke; }
    .final-trazos { position: absolute; left: 0; bottom: 0; width: min(620px, 55%); height: 80px; z-index: -1; }
    .final-trazos path { stroke: var(--am); stroke-width: 6; vector-effect: non-scaling-stroke; }
    .final-trazos path + path { stroke-width: 3; opacity: .5; }
    .final-fila { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 30px; }
    .final h2 { color: #fff; max-width: 20ch; }
    .final h2 .amarillo { display: block; }
    .final p { margin: 12px 0 0; color: #c9ced6; font-size: 17px; }

    /* Pie */
    .pie { background: var(--tinta); color: #c3c8d0; font-size: 14.5px; border-top: 1px solid rgba(255,255,255,.06); }
    .pie-fila { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 24px; padding: 42px 0 36px; }
    .pie .marca { width: 140px; }
    .pie nav { display: flex; flex-wrap: wrap; }
    .pie nav a { padding: 4px 16px; color: #fff; text-decoration: none; font-weight: 600; border-left: 1px solid rgba(255,255,255,.25); }
    .pie nav a:first-child { border-left: 0; } .pie nav a:hover { color: var(--am); }
    .pie address { font-style: normal; line-height: 1.6; text-align: right; }
    .pie-base { border-top: 3px solid var(--am); background: #0b0c0f; padding: 20px 0 22px; font-size: 13px; }
    .pie-base-fila { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 24px; }
    .pie-base p { margin: 0; } .lema { font-style: italic; color: #fff; }
    .creditos { margin: 10px auto 0 !important; font-size: 11.5px; color: #7d8590; }

    /* Aparición al desplazarse */
    .revelar { opacity: 0; transform: translateY(26px); transition: opacity .8s var(--suave), transform .8s var(--suave); }
    .revelar.visible { opacity: 1; transform: none; }

    @media (max-width: 1080px) {
      .menu a { padding: 10px 9px; } .menu a::after { left: 9px; right: 9px; }
      .dos-col, .dos-col.angosta { grid-template-columns: 1fr; }
      .portada-grid { grid-template-columns: 1fr; } .portada-txt { max-width: 640px; } .tablero-marco { max-width: 720px; }
      .portada { padding-bottom: 170px; }
      .funciones { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .surtrack { grid-template-columns: minmax(0, 1fr) minmax(220px, .8fr); }
      .st-lista { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .telefono-zona { grid-row: span 1; min-height: 380px; }
      .empresa { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); padding-right: 24px; }
      .datos { grid-column: 2; }
    }
    @media (max-width: 860px) {
      .menu { position: fixed; inset: 70px 0 auto; flex-direction: column; gap: 0; padding: 10px 24px 22px; background: var(--tinta); transform: translateY(-140%); transition: transform .35s var(--suave); }
      .menu.abierto { transform: none; }
      .menu a { padding: 14px 0; font-size: 17px; } .menu a::after { left: 0; right: auto; width: 34px; bottom: 6px; }
      .menu { max-height: calc(100dvh - 70px); overflow-y: auto; }
      .submenu { position: static; opacity: 1; visibility: visible; transform: none; background: transparent; box-shadow: none; padding: 0 0 6px 14px; }
      .submenu a { color: #aab1bc; padding: 8px 0; font-size: 15px; } .chev { display: none; }
      .hamburguesa { display: flex; } .ocultar-movil { display: none; }
      .fila-cab, .cab.solida .fila-cab { height: 70px; }
      .portada { min-height: 0; padding: 110px 0 120px; }
      .portada-foto { object-position: 60% 30%; }
      .portada::before { background: linear-gradient(180deg, rgba(13,19,29,.65), rgba(13,19,29,.5) 40%, rgba(13,19,29,.9) 80%); }
      .tablero { transform: none; } .funciones { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .pasos { grid-template-columns: repeat(3, minmax(0, 1fr)); row-gap: 26px; }
      .pasos li:nth-child(3)::after { display: none; }
      .detalle-tarjeta { grid-template-columns: 1fr; }
      .surtrack { grid-template-columns: 1fr; text-align: left; }
      .telefono-zona { min-height: 470px; } .st-lista { grid-template-columns: 1fr 1fr; }
      .servicios { grid-template-columns: 1fr 1fr; }
      .empresa { grid-template-columns: 1fr; padding: 0 24px; }
      .foto-marco { margin-left: -24px; } .datos { grid-column: auto; }
      .pie-fila { flex-direction: column; align-items: flex-start; } .pie address { text-align: left; } .pie nav a:first-child { padding-left: 0; }
    }
    @media (max-width: 560px) {
      .contenedor { width: calc(100% - 32px); }
      .marca { width: 108px; } .acciones-cab .btn { padding: 0 16px; }
      .cta { flex-direction: column; } .cta .btn { width: 100%; }
      .tablero { grid-template-columns: 1fr; } .tab-lado { display: none; }
      .tab-cuerpo { padding: 14px 12px; }
      .kpis { grid-template-columns: 1fr 1fr; }
      .circ { width: 60px; height: 60px; } .pasos li::after { top: 56px !important; }
      .surtrack { padding: 34px 22px 40px; border-radius: 26px; }
      .st-lista { grid-template-columns: 1fr; }
      .servicios { grid-template-columns: 1fr; }
      .funciones { grid-template-columns: 1fr 1fr; } .funcion { padding: 20px 12px; }
      .servicio { flex-direction: row; text-align: left; flex-wrap: wrap; } .servicio p { flex-basis: 100%; }
      .empresa { padding: 0 16px; } .foto-marco { margin-left: -16px; }
      .final { padding-top: 90px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .revelar { opacity: 1; transform: none; transition: none; }
      .entra, .portada-foto, .detalle-tarjeta, .ficha { animation: none; }
      .tablero, .btn, .circ, .servicio { transition: none; }
    }
  `],
})
export class Landing implements AfterViewInit {
  private el = inject(ElementRef<HTMLElement>);
  private destruir = inject(DestroyRef);
  readonly anio = new Date().getFullYear();
  readonly menu = signal(false);
  readonly desplazado = signal(false);
  readonly activa = signal('inicio');
  readonly paso = signal(0);
  readonly procesoAbierto = signal(false);
  readonly servDetalle = signal(false);
  readonly masEmpresa = signal(false);

  readonly secciones: { id: string; t: string; sub?: { id: string; t: string }[] }[] = [
    { id: 'inicio', t: 'Inicio' },
    { id: 'plataforma', t: 'Plataforma', sub: [{ id: 'plataforma', t: 'Funciones' }, { id: 'proceso', t: 'Cómo funciona' }, { id: 'surtrack', t: 'SurTrack App' }] },
    { id: 'servicios', t: 'Servicios', sub: [{ id: 'serv-0', t: 'Operación logística' }, { id: 'serv-1', t: 'Coordinación del transporte' }, { id: 'serv-2', t: 'Software (TMS)' },
      { id: 'serv-3', t: 'Rastreo de flotas' }, { id: 'serv-4', t: 'SG-SST y seguridad vial' }, { id: 'serv-5', t: 'Contabilidad e informes' }] },
    { id: 'empresa', t: 'Empresa', sub: [{ id: 'empresa', t: 'Quiénes somos' }, { id: 'contacto', t: 'Sede en Pasto' }] },
    { id: 'contacto', t: 'Contacto' },
  ];

  // Íconos de trazo (24x24), en la misma línea que el resto de la plataforma
  readonly iconos: Record<string, string> = {
    play: 'M8 5.5v13l11-6.5z',
    usuario: 'M12 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M4 21a8 8 0 0 1 16 0',
    flecha: 'M5 12h14 M13 6l6 6-6 6',
    inicio: 'M3 11l9-7 9 7 M5 10v10h14V10 M10 20v-6h4v6',
    camion: 'M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2 M15 18H9 M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14 M7 16a2 2 0 1 0 0 4a2 2 0 1 0 0-4 M17 16a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
    documento: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M9 15l2 2 4-4',
    pin: 'M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z M12 7a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
    dinero: 'M12 2v20 M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
    lapiz: 'M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z M15 5l4 4',
    escudo: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z M9 12l2 2 4-4',
    cumplido: 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20 M8 12l3 3 5-6',
    calculadora: 'M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z M8 6h8v4H8z M8 14h.01 M12 14h.01 M16 14h.01 M8 18h.01 M12 18h.01 M16 18h.01',
    barras: 'M3 21h18 M6 17v-5 M11 17V8 M16 17v-7 M21 17V4',
    caja: 'M21 8l-9-5-9 5v8l9 5 9-5z M3 8l9 5 9-5 M12 13v8',
    codigo: 'M2 4h20v13H2z M8 21h8 M12 17v4 M9 8l-2 2.5L9 13 M15 8l2 2.5-2 2.5 M13 7.5l-2 6',
    usuarios: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75',
    check: 'M20 6 9 17l-5-5',
  };

  // Íconos de servicios en dos tonos: [trazo amarillo, detalle oscuro]
  readonly duo: Record<string, [string, string]> = {
    caja: ['M21 8l-9-5-9 5v8l9 5 9-5z', 'M3 8l9 5 9-5 M12 13v8 M7.5 5.5l9 5'],
    camion: ['M14 17V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1 M14 8h3.5a1 1 0 0 1 .8.4l3.5 4.4a1 1 0 0 1 .2.6V16a1 1 0 0 1-1 1h-1',
      'M7 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4 M17 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4 M9 17h6'],
    codigo: ['M2 4h20v13H2z M8 21h8 M12 17v4', 'M9 8l-2 2.5L9 13 M15 8l2 2.5-2 2.5 M13 7.5l-2 6'],
    pin: ['M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z', 'M12 7a3 3 0 1 0 0 6a3 3 0 1 0 0-6'],
    escudo: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'M9 12l2 2 4-4'],
    barras: ['M6 17v-5 M11 17V8 M16 17v-7 M21 17V4', 'M3 21h18'],
    documento: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6', 'M9 15l2 2 4-4'],
    camara: ['M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z', 'M12 10a3 3 0 1 0 0 6a3 3 0 1 0 0-6'],
    qr: ['M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z', 'M14 14h3v3h-3z M20 14v1 M14 20h1 M18 18h3v3h-3z M6 6h1v1H6z M17 6h1v1h-1z M6 17h1v1H6z'],
    dinero: ['M2 6h20v12H2z', 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6 M6 12h.01 M18 12h.01'],
  };

  readonly funciones = [
    { i: 'documento', t: 'RNDC', d: 'Remesas y manifiestos con validación previa.' },
    { i: 'pin', t: 'Seguimiento GPS', d: 'Ubicación en tiempo real de sus vehículos.' },
    { i: 'camara', t: 'Entregas', d: 'Registro con evidencia (fotos y notas).' },
    { i: 'qr', t: 'Soportes con QR', d: 'Documentos verificables en PDF y Excel.' },
    { i: 'dinero', t: 'Pagos a conductores', d: 'Liquidación con retenciones y anticipos.' },
    { i: 'barras', t: 'Contabilidad', d: 'Informes y reportes multiempresa.' },
  ];

  readonly modulos = [
    { i: 'inicio', t: 'Inicio' }, { i: 'camion', t: 'Viajes' }, { i: 'documento', t: 'RNDC' },
    { i: 'pin', t: 'Monitoreo' }, { i: 'dinero', t: 'Pagos' }, { i: 'barras', t: 'Contabilidad' },
  ];
  readonly kpis = [
    { i: 'camion', c: 'azul', t: 'Viajes del mes', v: '128', d: '+12%', ok: true },
    { i: 'documento', c: 'verde-f', t: 'Manifiestos', v: '121', d: 'Todos OK', ok: true },
    { i: 'pin', c: 'lila', t: 'En ruta', v: '7', d: 'Con GPS', ok: false },
    { i: 'dinero', c: 'am-f', t: 'Por liquidar', v: '15', d: 'Esta quincena', ok: false },
  ];

  // Línea de la gráfica de ejemplo (12 puntos sobre un lienzo de 400 x 120)
  readonly puntos: [number, number][] = [62, 70, 66, 74, 71, 80, 77, 74, 86, 92, 104, 128]
    .map((v, i) => [8 + i * (384 / 11), 116 - (v - 50) * 1.3] as [number, number]);
  readonly linea = this.puntos.reduce((d, [x, y], i) => {
    if (i === 0) return `M${x} ${y}`;
    const [px, py] = this.puntos[i - 1], cx = (px + x) / 2;
    return `${d} C${cx} ${py} ${cx} ${y} ${x} ${y}`;
  }, '');
  readonly area = `${this.linea} L${this.puntos[11][0]} 120 L${this.puntos[0][0]} 120 Z`;

  // Funciones reales de la plataforma, en el orden de un despacho
  readonly paradas = [
    { t: 'Registro', i: 'lapiz', d: 'El viaje se crea con cliente, ruta, tarifa, vehículo y conductor, uno a uno o por programación de varios días.',
      items: ['Clientes con sus sedes de cargue y descargue', 'Vehículos, remolques y conductores', 'Tarifas por ruta'] },
    { t: 'RNDC', i: 'escudo', d: 'La remesa y el manifiesto se expiden ante el Registro Nacional de Despachos de Carga desde el mismo viaje.',
      items: ['Verificación de datos antes de enviar', 'Historial de cada envío y respuesta', 'Anulaciones y reemplazos'] },
    { t: 'Seguimiento', i: 'pin', d: 'El vehículo se sigue en ruta y cada entrega queda registrada.',
      items: ['Posición GPS en el mapa', 'Entregas con lugar y evidencia', 'Estado del viaje en vivo'] },
    { t: 'Cumplido', i: 'cumplido', d: 'Al terminar, se cumplen la remesa y el manifiesto con su trazabilidad.',
      items: ['Cumplido de remesas y manifiestos', 'Soporte interno con QR verificable', 'Documentos en PDF'] },
    { t: 'Liquidación', i: 'calculadora', d: 'Se factura al cliente y se liquida el pago del conductor.',
      items: ['Retenciones de ley', 'Anticipos y préstamos', 'Relación de pagos'] },
    { t: 'Contabilidad', i: 'barras', d: 'Todo termina en la contabilidad de la empresa, lista para revisar.',
      items: ['Libro diario', 'Cuentas por cobrar y por pagar', 'Informes y cierre de mes'] },
  ];

  readonly funcionesApp = ['Viajes asignados', 'Navegación en mapa', 'Evidencias de entrega', 'Preoperacionales', 'Pagos y documentos', 'Monitoreo GPS'];

  // Objeto social de la sociedad (documento de constitución) y la contabilidad de la plataforma
  readonly servicios = [
    { i: 'caja', t: 'Operación logística', d: 'Almacenamiento, bodegaje, cargue y descargue, alistamiento, distribución e inventarios.' },
    { i: 'camion', t: 'Coordinación del transporte', d: 'Asesoría y coordinación de la carga, solo con empresas habilitadas por el Ministerio de Transporte.' },
    { i: 'codigo', t: 'Software de transporte (TMS)', d: 'Desarrollo, implementación y soporte de plataformas de transporte y logística.' },
    { i: 'pin', t: 'Rastreo y monitoreo de flotas', d: 'Telemática, rastreo satelital GPS y control digital de vehículos.' },
    { i: 'escudo', t: 'SG-SST y seguridad vial', d: 'Implementación y auditoría del SG-SST y del Plan Estratégico de Seguridad Vial.' },
    { i: 'barras', t: 'Contabilidad e informes', d: 'Libro diario, cuentas por cobrar y por pagar, y cierre de mes.' },
  ];

  readonly datosEmpresa = [
    { i: 'pin', t: 'Carrera 33A Calle 6 Casa 29', t2: 'Barrio San Vicente, San Juan de Pasto, Nariño' },
    { i: 'escudo', t: 'Transporte con empresas habilitadas', t2: 'por el Ministerio de Transporte' },
    { i: 'usuarios', t: 'Personal vinculado', t2: 'directamente por la empresa' },
  ];

  ngAfterViewInit() {
    const raiz: HTMLElement = this.el.nativeElement;
    // Aparición de los bloques al entrar en pantalla
    const io = new IntersectionObserver(entradas => {
      for (const e of entradas) if (e.isIntersecting) { e.target.classList.add('visible'); io.unobserve(e.target); }
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    raiz.querySelectorAll('.revelar').forEach(n => io.observe(n));
    // Encabezado sólido cuando la parte de arriba sale de pantalla (sin escuchar el desplazamiento)
    const vigia = new IntersectionObserver(([e]) => this.desplazado.set(!e.isIntersecting));
    vigia.observe(raiz.querySelector('.vigia')!);
    // Sección activa en el menú
    const ids: Record<string, string> = { proceso: 'plataforma', surtrack: 'plataforma' };
    const activa = new IntersectionObserver(entradas => {
      for (const e of entradas) if (e.isIntersecting) this.activa.set(ids[e.target.id] ?? e.target.id);
    }, { rootMargin: '-45% 0px -50% 0px' });
    raiz.querySelectorAll('section[id], footer[id]').forEach(n => activa.observe(n));
    this.destruir.onDestroy(() => { io.disconnect(); vigia.disconnect(); activa.disconnect(); });
  }

  verProceso() {
    this.procesoAbierto.set(!this.procesoAbierto());
  }

  elegir(i: number) {
    if (this.procesoAbierto() && this.paso() === i) { this.procesoAbierto.set(false); return; }
    this.paso.set(i);
    this.procesoAbierto.set(true);
  }
}
