import { AfterViewInit, Component, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LogoVector } from '../shared/logo-vector';

// Página pública de Translogística del Sur. Las medidas de escritorio salen de la imagen de referencia (812 px de ancho):
// --u es un píxel de la referencia, así cada elemento queda en la misma posición y tamaño a cualquier ancho.
// La información de la empresa sale del documento de constitución; el tablero es una vista ilustrativa con datos de ejemplo.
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
      <div class="lienzo cab-lienzo">
        <a class="marca" href="#inicio" aria-label="Translogística del Sur, inicio"><img class="marca-img" src="landing/ts-marca-160.webp" srcset="landing/ts-marca-160.webp 160w, landing/ts-marca-320.webp 320w" sizes="120px" width="320" height="132" alt="" decoding="async" /></a>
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
        <a class="btn-demo" href="#plataforma"><span class="play" aria-hidden="true"><svg viewBox="0 0 24 24"><path class="relleno" d="M9 6.5v11l9-5.5z" /></svg></span>Ver demo</a>
        <a class="btn-ingresar" routerLink="/ingresar"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="relleno" [attr.d]="solidos['usuario']" /></svg>Ingresar</a>
        <button type="button" class="hamburguesa" (click)="menu.set(!menu())" [attr.aria-expanded]="menu()" aria-label="Abrir menú"><span></span><span></span><span></span></button>
      </div>
    </header>

    <main id="principal">
      <!-- ── Portada ── -->
      <section class="portada" id="inicio">
        <img class="portada-foto" src="landing/galeras-pasto-1280.webp" srcset="landing/galeras-pasto-800.webp 800w, landing/galeras-pasto-1280.webp 1280w, landing/galeras-pasto-1920.webp 1920w"
          sizes="(max-width: 1023px) 220vw, 90vw" width="1920" height="1280" fetchpriority="high" decoding="async"
          alt="El volcán Galeras al atardecer sobre la ciudad de San Juan de Pasto" />
        <div class="portada-cielo" aria-hidden="true"></div>
        <div class="portada-velo" aria-hidden="true"></div>
        <svg class="portada-arcos" viewBox="0 0 812 400" preserveAspectRatio="none" aria-hidden="true">
          <path class="arco1" d="M262 262C322 150 446 58 640 -4" /><path class="arco2" d="M296 256C360 158 474 76 668 8" />
        </svg>
        <svg class="portada-ola" viewBox="0 0 812 400" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="lp-gris" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8b9097" stop-opacity=".55" /><stop offset="1" stop-color="#eef0f3" /></linearGradient></defs>
          <path class="o-gris" d="M0 352C120 374 290 386 470 385L0 390Z" />
          <path class="o-amarilla" d="M480 394C580 366 690 312 812 245L812 284C720 324 640 362 545 388Z" />
          <path class="o-negra" d="M545 388C640 362 720 324 812 284L812 346C790 345 750 348 700 357C640 371 600 380 545 388Z" />
          <path class="o-blanca" d="M0 384C150 386 320 386 470 384C560 382 640 372 700 357C750 348 790 345 812 345L812 401L0 401Z" />
        </svg>
        <div class="lienzo portada-lienzo">
          <h1 class="entra"><span>Translogística</span> <span class="amarillo">del Sur</span></h1>
          <p class="portada-sub entra e2"><span>Gestión logística, coordinación del transporte</span> <span>y tecnología para la carga del sur de Colombia.</span></p>
          <div class="portada-cta entra e3">
            <a class="b-amarillo b-grande" routerLink="/ingresar">Ingresar a la plataforma <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['flecha']" /></svg></a>
            <a class="b-borde b-grande b-demo" href="#plataforma"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="relleno" d="M7 4.5v15l12-7.5z" /></svg>Ver demo</a>
          </div>
        </div>
      </section>

      <!-- ── Plataforma ── -->
      <section class="plataforma" id="plataforma">
        <div class="lienzo plat-lienzo">
          <svg class="plat-trazo" viewBox="0 400 812 270" preserveAspectRatio="none" aria-hidden="true">
            <path d="M470 668C600 664 720 628 812 520L812 590C740 646 640 676 540 676Z" />
          </svg>
          <p class="etiqueta plat-etq revelar">Una plataforma integral</p>
          <h2 class="plat-h2 revelar"><span>Todo el control de tu operación,</span> <span>en un solo lugar</span></h2>
          <p class="plat-p revelar"><span>Viajes, remesas, manifiestos, seguimiento GPS,</span> <span>pagos a conductores y contabilidad.</span></p>
          <p class="plat-nota">Tablero ilustrativo con datos de ejemplo.</p>
          <figure class="tablero-marco" aria-label="Vista ilustrativa del tablero de la plataforma, con datos de ejemplo">
            <div class="tablero">
              <aside class="tab-lado" aria-hidden="true">
                <app-logo-vector class="tab-logo" />
                @for (m of modulos; track m.t; let i = $index) {
                  <span [class.activo]="i === 0"><svg viewBox="0 0 24 24"><path class="relleno" [attr.d]="solidos[m.i]" /></svg>{{ m.t }}</span>
                }
              </aside>
              <div class="tab-cuerpo">
                <b class="tab-titulo">Resumen General</b>
                <div class="kpis">
                  @for (k of kpis; track k.t) {
                    <div [class]="'kpi ' + k.c"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="relleno" [attr.d]="solidos[k.i]" /></svg>
                      <small>{{ k.t }}</small><b>{{ k.v }}</b><em [class.verde]="k.ok">@if (k.punto) { <i></i> }{{ k.d }}</em></div>
                  }
                </div>
                <div class="grafica">
                  <small>Actividad Mensual</small>
                  <svg viewBox="0 0 300 70" preserveAspectRatio="none" aria-hidden="true">
                    <defs><linearGradient id="lp-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6b80f" stop-opacity=".22" /><stop offset="1" stop-color="#f6b80f" stop-opacity="0" /></linearGradient></defs>
                    <path class="rejilla" d="M6 8V69 M98 8V69 M192 8V69 M286 8V69 M0 69H300" />
                    <path class="area" [attr.d]="linea + ' L286 69 L6 69 Z'" />
                    <path class="guia" d="M286 18V69" />
                    <path class="linea" [attr.d]="linea" />
                    @for (p of puntos; track $index) { <circle [attr.cx]="p[0]" [attr.cy]="p[1]" r="3.4" /> }
                  </svg>
                  <span class="globo">128</span>
                  <div class="meses"><span>Jul</span><span>Ago</span><span>Sep</span><span>Oct</span></div>
                </div>
              </div>
            </div>
          </figure>
        </div>
      </section>

      <!-- ── Cómo funciona ── -->
      <section class="proceso" id="proceso" [class.abierto]="procesoAbierto()">
        <div class="lienzo proc-lienzo">
          <p class="etiqueta proc-etq revelar">Cómo funciona</p>
          <h2 class="proc-h2 revelar"><span>Del registro al cierre,</span> <span>de forma simple</span></h2>
          <p class="proc-p revelar"><span>Un flujo de trabajo eficiente que</span> <span>conecta toda tu operación.</span></p>
          <button type="button" class="b-amarillo b-chico proc-btn revelar" (click)="verProceso()" [attr.aria-expanded]="procesoAbierto()" aria-controls="detalle-paso">
            Conoce el proceso <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['flecha']" /></svg></button>
          <ol class="pasos revelar">
            @for (p of paradas; track p.t; let i = $index) {
              <li [style.--cx]="pasoX[i]"><button type="button" class="paso" [class.activo]="procesoAbierto() && paso() === i" (click)="elegir(i)" [attr.aria-pressed]="procesoAbierto() && paso() === i">
                <span class="num">0{{ i + 1 }}</span>
                <span class="circ"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="relleno" [attr.d]="p.f" />@if (p.b) { <path class="blanco" [attr.d]="p.b" /> }@if (p.s) { <path class="trazo-blanco" [attr.d]="p.s" /> }</svg></span>
                <span class="nom">{{ p.t }}</span>
              </button></li>
            }
          </ol>
          @for (x of chevX; track x) { <svg class="chevron" [style.--cx]="x" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg> }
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
      </section>

      <!-- ── SurTrack ── -->
      <section class="surtrack-sec" id="surtrack">
        <div class="lienzo st-lienzo">
          <svg class="st-panel" viewBox="0 830 812 310" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="lp-panel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2e2f33" /><stop offset=".55" stop-color="#1c1d20" /><stop offset="1" stop-color="#121315" /></linearGradient>
              <linearGradient id="lp-panel-am" x1="0" y1=".7" x2=".62" y2=".3"><stop offset="0" stop-color="#ffc21a" /><stop offset=".3" stop-color="#f6b80f" /><stop offset=".62" stop-color="#f6b80f" stop-opacity="0" /></linearGradient>
              <linearGradient id="lp-panel-oro" x1="0" y1="0" x2=".6" y2=".8"><stop offset="0" stop-color="#f6b80f" stop-opacity=".42" /><stop offset=".45" stop-color="#f6b80f" stop-opacity="0" /></linearGradient>
              <linearGradient id="lp-brillo" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0" /><stop offset=".5" stop-color="#fff" stop-opacity=".07" /><stop offset="1" stop-color="#fff" stop-opacity="0" /></linearGradient>
            </defs>
            <path class="p-am" d="M13 906Q13 892 27 891L770 857Q784 856 784 870L783 1098Q783 1112 769 1112.4L42 1121Q28 1121 27.6 1107Z" />
            <path class="p-fondo" d="M25 894Q25 880 39 879.4L774 845.6Q788 845 788 859L787 1086Q787 1100 773 1100.4L54 1107.6Q40 1108 39.6 1094Z" />
            <path class="p-oro" d="M25 894Q25 880 39 879.4L774 845.6Q788 845 788 859L787 1086Q787 1100 773 1100.4L54 1107.6Q40 1108 39.6 1094Z" />
            <path class="p-brillo" d="M330 870C430 900 520 1000 560 1104L640 1103C600 990 520 890 420 864Z" />
          </svg>
          <svg class="st-pin" viewBox="0 0 48 80" aria-hidden="true">
            <defs><linearGradient id="lp-pin" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd35a" /><stop offset=".55" stop-color="#e9a90c" /><stop offset="1" stop-color="#8a6106" /></linearGradient></defs>
            <path class="pin-cuerpo" d="M24 2C12 2 3 11 3 23c0 15 21 43 21 43s21-28 21-43C45 11 36 2 24 2Z" />
            <circle cx="24" cy="23" r="8" class="pin-ojo" />
          </svg>
          <p class="etiqueta claro st-etq revelar">SurTrack</p>
          <h2 class="st-h2 revelar">Tu app en el celular</h2>
          <p class="st-p revelar"><span>La misma plataforma, ahora en Android, para</span> <span>conductores. Gestiona tus viajes, reporta entregas</span> <span>y mantente siempre conectado.</span></p>
          <a class="gplay revelar" href="https://play.google.com/store/apps/details?id=com.surtrack.gps" target="_blank" rel="noopener noreferrer" aria-label="Descargar SurTrack en Google Play">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path class="gp1" d="M1.34.92a1.5 1.5 0 0 0-.11.57v21.02c0 .22.04.42.12.6l11.16-11.09z" /><path class="gp2" d="m13.54 10.99 3.26-3.24L3.45.2A1.47 1.47 0 0 0 2.5.02z" /><path class="gp3" d="m13.54 13.06-11 10.93c.3.04.61-.02.9-.18l13.33-7.54z" /><path class="gp4" d="m22.02 13.3-3.92 2.22-3.52-3.5 3.55-3.52 3.89 2.2a1.49 1.49 0 0 1 0 2.6z" /></svg>
            <span><small>DISPONIBLE EN</small>Google Play</span>
          </a>
          <div class="telefono" aria-hidden="true">
            <div class="pantalla-app">
              <span class="muesca"></span>
              <div class="app-estado"><b>9:41</b><span><i></i><i></i><i></i></span></div>
              <app-logo-vector class="app-logo" />
              <span class="app-pildora">Conductor</span>
              <div class="app-marca"><svg viewBox="0 0 24 24"><path class="relleno" [attr.d]="solidos['pin']" /></svg><b>SurTrack</b></div>
              <small class="app-lema">Tu ruta, en tus manos</small>
              <div class="app-mapa">
                <img src="landing/surtrack-mapa.webp" width="480" height="335" loading="lazy" decoding="async" alt="" />
                <svg class="app-ruta" viewBox="0 0 100 70" preserveAspectRatio="none"><path d="M8 64C20 52 26 44 38 42S52 30 58 24 74 14 92 8" /></svg>
              </div>
            </div>
          </div>
          <ul class="st-lista revelar">
            @for (f of funcionesApp; track f) { <li><span class="chk"><svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['check']" /></svg></span>{{ f }}</li> }
          </ul>
        </div>
      </section>

      <!-- ── Servicios ── -->
      <section class="servicios-sec" id="servicios">
        <div class="lienzo serv-lienzo">
          <p class="etiqueta serv-etq revelar">Nuestros servicios</p>
          <h2 class="serv-h2 revelar"><span>Más que software:</span> <span>una solución completa</span></h2>
          <p class="serv-p revelar"><span>Acompañamos tu operación con servicios</span> <span>especializados y tecnología de vanguardia.</span></p>
          <button type="button" class="b-amarillo b-chico serv-btn revelar" (click)="servDetalle.set(!servDetalle())" [attr.aria-expanded]="servDetalle()" aria-controls="lista-servicios">
            {{ servDetalle() ? 'Ver menos' : 'Ver servicios' }} <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['flecha']" /></svg></button>
          <ul class="servicios revelar" id="lista-servicios" [class.detalle]="servDetalle()">
            @for (s of servicios; track s.t; let i = $index) {
              <li class="servicio" tabindex="0" [id]="'serv-' + i">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="duo[s.i][0]" /><path class="acento" [attr.d]="duo[s.i][1]" /></svg>
                <h3><span>{{ s.l1 }}</span> <span>{{ s.l2 }}</span></h3>
                <p><b>{{ s.t }}</b>{{ s.d }}</p>
              </li>
            }
          </ul>
        </div>
      </section>

      <!-- ── Empresa ── -->
      <section class="empresa-sec" id="empresa" [class.mas]="masEmpresa()">
        <div class="lienzo emp-lienzo">
          <img class="emp-foto-movil" src="landing/catedral-640.webp" srcset="landing/catedral-640.webp 640w, landing/catedral-1100.webp 1100w" sizes="100vw" width="1100" height="880" loading="lazy" decoding="async" alt="" />
          <svg class="emp-foto" viewBox="0 1325 812 290" preserveAspectRatio="none" role="img" aria-label="Catedral de San Juan de Pasto y el centro de la ciudad, con las montañas al fondo">
            <defs><clipPath id="lp-foto"><path d="M0 1330L268 1384C298 1430 306 1530 272 1612L0 1612Z" /></clipPath>
              <linearGradient id="lp-arco" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd24a" /><stop offset="1" stop-color="#f2a900" /></linearGradient></defs>
            <image href="landing/catedral-1100.webp" x="-10" y="1325" width="330" height="290" preserveAspectRatio="xMidYMid slice" clip-path="url(#lp-foto)" />
            <path class="emp-arco" d="M266 1380C300 1430 310 1530 274 1614" />
          </svg>
          <p class="etiqueta emp-etq revelar">Nuestra empresa</p>
          <h2 class="emp-h2 revelar"><span>Hechos en Pasto,</span> <span>para el sur de Colombia.</span></h2>
          <p class="emp-p revelar"><span>Somos Gestión Logística y de Transporte del Sur S.A.S., una</span> <span>empresa de la Fundación del Sur para el Desarrollo de Nariño</span> <span>(FUNDESUR NARIÑO).</span></p>
          <button type="button" class="b-contorno emp-btn revelar" (click)="masEmpresa.set(!masEmpresa())" [attr.aria-expanded]="masEmpresa()" aria-controls="mas-empresa">
            {{ masEmpresa() ? 'Ver menos' : 'Conoce más sobre nosotros' }} <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['flecha']" /></svg></button>
          <div id="mas-empresa" class="emp-mas">
            @if (masEmpresa()) {
              <dl class="ficha">
                <div><dt>Razón social</dt><dd>Gestión Logística y de Transporte del Sur S.A.S.</dd></div>
                <div><dt>Sigla</dt><dd>Translogística del Sur S.A.S.</dd></div>
                <div><dt>Respaldo</dt><dd>La carga puede ampararse con pólizas de mercancías y de responsabilidad civil.</dd></div>
              </dl>
            }
          </div>
          <span class="emp-linea" aria-hidden="true"></span>
          <ul class="datos revelar">
            @for (d of datosEmpresa; track d.t[0]) {
              <li><svg viewBox="0 0 24 24" aria-hidden="true"><path class="relleno" [attr.d]="solidos[d.i]" />@if (d.b) { <path class="trazo-oscuro" [attr.d]="d.b" /> }</svg>
                <span>@for (l of d.t; track l) { <span>{{ l }}</span> }</span></li>
            }
          </ul>
        </div>
      </section>

      <!-- ── Llamado final ── -->
      <section class="final" id="demo">
        <svg class="final-fondo" viewBox="0 1560 812 190" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="lp-final" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#26272b" /><stop offset="1" stop-color="#131417" /></linearGradient>
            <radialGradient id="lp-luz"><stop offset="0" stop-color="#fff" stop-opacity=".09" /><stop offset="1" stop-color="#fff" stop-opacity="0" /></radialGradient>
            <linearGradient id="lp-plata" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#5d6168" /><stop offset=".5" stop-color="#b8bcc2" /><stop offset="1" stop-color="#5d6168" /></linearGradient></defs>
          <path class="f-amarilla" d="M630 1603C700 1600 765 1591 812 1577L812 1680L630 1680Z" />
          <path class="f-fondo" d="M0 1566C60 1580 130 1597 220 1602C300 1606 360 1600 420 1595C520 1589 600 1596 680 1606C740 1613 790 1619 812 1622L812 1750L0 1750Z" />
          <path class="f-gris" d="M420 1597C540 1592 640 1604 720 1616C760 1622 795 1626 812 1628L812 1652C780 1646 730 1638 680 1630C600 1616 520 1604 420 1597Z" />
          <ellipse class="f-luz" cx="190" cy="1615" rx="430" ry="95" />
          <ellipse class="f-luz f2" cx="640" cy="1745" rx="360" ry="60" />
          <path class="f-plata" d="M0 1743C220 1736 600 1734 812 1740" />
        </svg>
        <div class="lienzo final-lienzo">
          <h2 class="final-h2 revelar"><span>¿Listo para llevar tu operación</span> <span class="amarillo">al siguiente nivel?</span></h2>
          <p class="final-p revelar">Ingresa ahora o solicita una demostración.</p>
          <a class="b-amarillo final-b1 revelar" routerLink="/ingresar">Ingresar a la plataforma <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="iconos['flecha']" /></svg></a>
          <a class="b-borde-am final-b2 revelar" href="#plataforma">Ver demo</a>
        </div>
      </section>
    </main>

    <footer class="pie" id="contacto">
      <div class="lienzo pie-lienzo">
        <a class="marca pie-marca" href="#inicio" aria-label="Translogística del Sur, inicio"><img class="marca-img" src="landing/ts-marca-160.webp" srcset="landing/ts-marca-160.webp 160w, landing/ts-marca-320.webp 320w" sizes="140px" width="320" height="132" alt="" loading="lazy" decoding="async" /></a>
        <nav class="pie-nav" aria-label="Pie de página">
          @for (s of secciones; track s.id) { <a [href]="'#' + s.id">{{ s.t }}</a> }
        </nav>
      </div>
      <div class="pie-raya" aria-hidden="true"></div>
      <div class="lienzo pie-base">
        <p class="pie-copy">© {{ anio }} Translogística del Sur. Todos los derechos reservados.</p>
        <p class="pie-lema">Conectamos su carga, impulsamos el sur</p>
        <p class="pie-creditos">Fotos: «Volcán Galeras y Pasto», Felipeortegag (CC BY-SA 4.0); «Catedral de San Juan de Pasto», Carolina.obando.paz (CC BY-SA 3.0), Wikimedia Commons.</p>
      </div>
    </footer>`,
  styles: [`
    :host { display: block; --tinta: #16181c; --texto: #1b1f24; --tenue: #313842; --am: #f6b80f; --am-2: #ffc928; --am-osc: #e0a100; --suave: cubic-bezier(.16,1,.3,1);
      --u: max(1.26px, calc(min(100vw, 1700px) / 812));
      font-family: var(--fuente); color: var(--texto); background: #f5f6f8; overflow-x: clip; -webkit-font-smoothing: antialiased; }
    * { box-sizing: border-box; }
    h1, h2, h3, p { margin: 0; }
    path { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    path.relleno { fill: currentColor; stroke: none; }
    .amarillo { color: var(--am); }
    .saltar { position: absolute; left: -999px; top: 10px; z-index: 100; background: var(--am); color: var(--tinta); padding: 8px 12px; border-radius: 8px; font-weight: 700; }
    .saltar:focus { left: 12px; }
    .vigia { position: absolute; top: 0; left: 0; width: 1px; height: 24px; }
    a:focus-visible, button:focus-visible, .servicio:focus-visible { outline: 3px solid #2563eb; outline-offset: 3px; }

    /* Lienzo: ancho de la referencia; cada elemento se ubica con sus coordenadas */
    .lienzo { position: relative; width: calc(var(--u)*812); margin: 0 auto; }
    .lienzo > * { position: absolute; }
    section, footer { position: relative; scroll-margin-top: calc(var(--u)*52); }
    h2 span, .plat-p span, .proc-p span, .serv-p span, .st-p span, .emp-p span, .portada-sub span, h1 span { display: block; white-space: nowrap; }

    /* Botones */
    .b-amarillo, .b-borde, .b-contorno, .b-borde-am { display: inline-flex; align-items: center; justify-content: center; gap: calc(var(--u)*7); border-radius: 999px; font-weight: 800; letter-spacing: -.012em;
      text-decoration: none; white-space: nowrap; cursor: pointer; font-family: inherit; transition: transform .25s var(--suave), background-color .2s ease, box-shadow .25s ease, color .2s ease; }
    .b-amarillo { background: linear-gradient(180deg, #ffcb2e, #f6b80f); color: #1b1f24; border: 0; box-shadow: 0 calc(var(--u)*5) calc(var(--u)*12) rgba(246,184,15,.38); }
    .b-amarillo:hover { transform: translateY(-2px); box-shadow: 0 calc(var(--u)*8) calc(var(--u)*16) rgba(246,184,15,.5); }
    .b-borde { color: #fff; border: calc(var(--u)*1.3) solid rgba(255,255,255,.9); background: rgba(10,12,16,.25); }
    .b-borde:hover { background: #fff; color: var(--tinta); }
    .b-contorno { color: var(--texto); background: #fff; border: calc(var(--u)*1.4) solid var(--am); box-shadow: 0 calc(var(--u)*4) calc(var(--u)*10) rgba(20,25,35,.08); }
    .b-contorno:hover { background: #fff7dc; }
    .b-borde-am { color: #fff; border: calc(var(--u)*1.3) solid #e2a91c; background: transparent; }
    .b-borde-am:hover { background: var(--am); color: var(--tinta); }
    .b-amarillo svg, .b-borde svg, .b-contorno svg { width: calc(var(--u)*11); height: calc(var(--u)*11); flex: none; }
    .b-amarillo svg path, .b-contorno svg path { stroke-width: 2.4; }
    [aria-expanded="true"] > svg { transform: rotate(-90deg); }
    .b-amarillo svg, .b-contorno svg { transition: transform .25s var(--suave); }
    .b-grande { height: calc(var(--u)*34); font-size: calc(var(--u)*10); }
    .b-chico { height: calc(var(--u)*30); font-size: calc(var(--u)*9.5); }

    /* Etiqueta de sección */
    .etiqueta { display: flex; align-items: center; gap: calc(var(--u)*6); height: calc(var(--u)*14); font-size: calc(var(--u)*10.5); font-weight: 700; color: var(--texto); white-space: nowrap; }
    .etiqueta::before { content: ''; width: calc(var(--u)*35); height: calc(var(--u)*3); border-radius: 3px; background: var(--am); }
    .etiqueta.claro { color: #fff; }
    .etiqueta.claro::before { width: calc(var(--u)*31); }

    /* Encabezado */
    .cab { position: fixed; inset: 0 0 auto; z-index: 50; height: calc(var(--u)*86); transition: background-color .3s ease, box-shadow .3s ease, transform .3s ease; }
    .cab.solida { background: rgba(20,22,26,.94); backdrop-filter: blur(12px); box-shadow: 0 1px 0 rgba(255,255,255,.06); height: calc(var(--u)*52); }
    .cab-lienzo { height: 100%; }
    .marca { display: block; text-decoration: none; }
    .marca-img { display: block; width: 100%; height: auto; }
    .cab .marca { left: calc(var(--u)*37); top: calc(var(--u)*28); width: calc(var(--u)*66); transition: width .3s ease, top .3s ease; }
    .cab.solida .marca { width: calc(var(--u)*50); top: calc(var(--u)*16); }
    .menu { left: calc(var(--u)*216); top: calc(var(--u)*31); display: flex; gap: calc(var(--u)*19.5); align-items: center; height: calc(var(--u)*20); }
    .cab.solida .menu, .cab.solida .btn-demo, .cab.solida .btn-ingresar { transform: translateY(calc(var(--u)*-14)); }
    .menu a { position: relative; display: inline-flex; align-items: center; gap: calc(var(--u)*2); color: #e8eaee; text-decoration: none; font-weight: 500; font-size: calc(var(--u)*9.1); white-space: nowrap; line-height: calc(var(--u)*20); }
    .menu > a.activo, .desplegable > a.activo { color: #fff; font-weight: 700; }
    .cab:not(.solida) .menu > a.activo:first-child { font-size: calc(var(--u)*11); }
    .menu > a::after, .desplegable > a::after { content: ''; position: absolute; left: 0; right: 0; bottom: calc(var(--u)*-7); height: calc(var(--u)*2); border-radius: 2px; background: var(--am); transform: scaleX(0); transition: transform .3s var(--suave); }
    .desplegable > a::after { right: calc(var(--u)*10); }
    .menu a.activo::after { transform: scaleX(1); }
    .menu a:hover { color: #fff; }
    .desplegable { position: relative; }
    .chev { width: calc(var(--u)*8); height: calc(var(--u)*8); } .chev path { stroke-width: 2.6; }
    .submenu { position: absolute; left: 0; top: 100%; min-width: calc(var(--u)*130); margin-top: calc(var(--u)*8); padding: calc(var(--u)*5); border-radius: calc(var(--u)*9); background: #fff;
      box-shadow: 0 calc(var(--u)*16) calc(var(--u)*30) rgba(17,19,23,.3); opacity: 0; visibility: hidden; transform: translateY(6px); transition: opacity .2s ease, transform .25s var(--suave), visibility .2s; }
    .submenu::before { content: ''; position: absolute; left: 0; right: 0; top: calc(var(--u)*-10); height: calc(var(--u)*10); }
    .submenu a { display: block; padding: calc(var(--u)*6) calc(var(--u)*8); border-radius: calc(var(--u)*6); color: var(--texto); font-size: calc(var(--u)*9); font-weight: 600; line-height: 1.3; }
    .submenu a:hover, .submenu a:focus-visible { background: #fff4d1; color: var(--tinta); }
    .desplegable:hover .submenu, .desplegable:focus-within .submenu { opacity: 1; visibility: visible; transform: none; }
    .btn-demo, .btn-ingresar { top: calc(var(--u)*25); height: calc(var(--u)*29); display: inline-flex; align-items: center; justify-content: center; gap: calc(var(--u)*7); border-radius: 999px; font-size: calc(var(--u)*9); font-weight: 800; letter-spacing: -.012em;
      text-decoration: none; white-space: nowrap; transition: background-color .2s ease, transform .25s var(--suave), box-shadow .25s ease; }
    .btn-demo { left: calc(var(--u)*595); width: calc(var(--u)*88); color: #fff; background: rgba(34,41,54,.82); border: calc(var(--u)*1.2) solid rgba(255,255,255,.42); }
    .btn-demo:hover { background: #262c36; }
    .play { display: grid; place-items: center; width: calc(var(--u)*10); height: calc(var(--u)*10); border-radius: 50%; background: #fff; color: #1b2029; }
    .play svg { width: calc(var(--u)*8); height: calc(var(--u)*8); }
    .btn-ingresar { left: calc(var(--u)*695); width: calc(var(--u)*80); color: #1b1f24; background: linear-gradient(180deg, #ffcb2e, #f6b80f); box-shadow: 0 calc(var(--u)*5) calc(var(--u)*12) rgba(246,184,15,.4); }
    .btn-ingresar:hover { box-shadow: 0 calc(var(--u)*8) calc(var(--u)*16) rgba(246,184,15,.55); }
    .btn-ingresar svg { width: calc(var(--u)*12); height: calc(var(--u)*12); }
    .hamburguesa { display: none; }

    /* Portada */
    .portada { height: calc(var(--u)*401); background: #151920; color: #fff; overflow: hidden; isolation: isolate; }
    .portada-foto { position: absolute; left: calc(50% - var(--u) * 274); top: calc(var(--u)*44); width: calc(var(--u)*686); height: auto; z-index: -3; animation: acercar 1.6s var(--suave) both;
      -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 7%); mask-image: linear-gradient(180deg, transparent 0, #000 7%); }
    .portada-cielo { position: absolute; left: calc(50% - var(--u) * 274); right: 0; top: 0; height: calc(var(--u)*90); z-index: -4; background: linear-gradient(180deg, #1a2f63, #1f3c7e); }
    .portada-velo { position: absolute; inset: 0; z-index: -2;
      background: linear-gradient(90deg, #161a21 0%, rgba(22,26,33,.96) 26%, rgba(22,26,33,.72) 37%, rgba(22,26,33,.25) 47%, rgba(22,26,33,0) 57%),
        radial-gradient(45% 55% at 22% 100%, rgba(18,21,27,.85), transparent 75%),
        radial-gradient(34% 28% at 100% 20%, rgba(255,166,96,.42), transparent 72%),
        radial-gradient(30% 22% at 82% 8%, rgba(255,190,150,.18), transparent 70%),
        linear-gradient(180deg, rgba(22,26,33,.55) 0%, rgba(22,26,33,0) 24%),
        radial-gradient(60% 70% at 12% 85%, rgba(60,64,72,.55), transparent 70%); }
    .portada-arcos, .portada-ola { position: absolute; left: 50%; top: 0; width: calc(var(--u)*812); min-width: 100%; height: 100%; transform: translateX(-50%); z-index: -1; pointer-events: none; }
    .arco1 { stroke: rgba(255,255,255,.2); stroke-width: 13; vector-effect: non-scaling-stroke; }
    .arco2 { stroke: rgba(255,255,255,.12); stroke-width: 4; vector-effect: non-scaling-stroke; }
    .portada-ola path { stroke: none; } .o-gris { fill: url(#lp-gris); } .o-amarilla { fill: #f6b80f; } .o-negra { fill: #14171c; } .o-blanca { fill: #f6f7f9; }
    .portada-ola { z-index: 1; }
    .portada-lienzo { height: 100%; z-index: 2; }
    h1 { left: calc(var(--u)*44); top: calc(var(--u)*137); font-size: calc(var(--u)*43.6); line-height: calc(var(--u)*42.5); font-weight: 800; letter-spacing: -.035em; text-shadow: 0 calc(var(--u)*2) calc(var(--u)*10) rgba(0,0,0,.25); }
    .portada-sub { left: calc(var(--u)*45); top: calc(var(--u)*232); font-size: calc(var(--u)*11.6); line-height: calc(var(--u)*16.5); color: #f2f4f7; font-weight: 500; letter-spacing: -.005em; }
    .portada-cta { left: calc(var(--u)*45); top: calc(var(--u)*286); display: flex; gap: calc(var(--u)*15); }
    .portada-cta .b-amarillo { width: calc(var(--u)*172); }
    .portada-cta .b-demo { width: calc(var(--u)*109); font-size: calc(var(--u)*10.6); }
    .portada-cta .b-demo svg { width: calc(var(--u)*13); height: calc(var(--u)*13); }
    .entra { animation: subir .9s var(--suave) both; } .e2 { animation-delay: .12s; } .e3 { animation-delay: .24s; }
    @keyframes subir { from { opacity: 0; transform: translateY(18px); } }
    @keyframes acercar { from { transform: scale(1.05); opacity: .4; } }

    /* Plataforma con el tablero */
    .plataforma { height: calc(var(--u)*250); background: linear-gradient(180deg, #f8f9fa, #f3f4f6); z-index: 2; }
    .plat-lienzo { height: 100%; }
    .plat-trazo { left: 0; top: 0; width: calc(var(--u)*812); height: calc(var(--u)*270); }
    .plat-trazo path { fill: #f6b80f; stroke: none; }
    .plat-etq { left: calc(var(--u)*37); top: calc(var(--u)*49); font-size: calc(var(--u)*11.2); }
    .plat-h2, .proc-h2, .serv-h2, .st-h2, .emp-h2, .final-h2 { font-weight: 700; letter-spacing: -.03em; color: #0f1216; }
    .plat-h2 { left: calc(var(--u)*37); top: calc(var(--u)*70); font-size: calc(var(--u)*21.1); line-height: calc(var(--u)*25); }
    .plat-p { left: calc(var(--u)*37); top: calc(var(--u)*132); font-size: calc(var(--u)*11.6); line-height: calc(var(--u)*16); color: var(--tenue); font-weight: 500; }
    .plat-nota { left: calc(var(--u)*37); top: calc(var(--u)*176); font-size: calc(var(--u)*7.5); color: #8a909a; }
    .tablero-marco { left: calc(var(--u)*344); top: calc(var(--u)*1); width: calc(var(--u)*424); height: calc(var(--u)*234); margin: 0; transform: perspective(calc(var(--u)*800)) rotateY(-19deg) rotateZ(-1.6deg); transform-origin: 40% 50%;
      transition: transform .8s var(--suave); }
    .tablero-marco:hover { transform: perspective(calc(var(--u)*900)) rotateY(-6deg) rotateZ(-.5deg); }
    .tablero { display: grid; grid-template-columns: calc(var(--u)*84) minmax(0, 1fr); height: 100%; padding: calc(var(--u)*9); border-radius: calc(var(--u)*14); background: linear-gradient(180deg, #fff, #f6f7f9);
      box-shadow: 0 calc(var(--u)*1) calc(var(--u)*2) rgba(17,19,23,.08), 0 calc(var(--u)*26) calc(var(--u)*40) calc(var(--u)*-12) rgba(17,19,23,.35), inset 0 0 0 1px rgba(255,255,255,.9); }
    .tab-lado { display: flex; flex-direction: column; gap: calc(var(--u)*3); padding: calc(var(--u)*10) 0 calc(var(--u)*8); border-radius: calc(var(--u)*9) 0 0 calc(var(--u)*9); background: linear-gradient(180deg, #1a1c20, #0f1013); color: #e6e8ec; font-size: calc(var(--u)*7.8); font-weight: 500; }
    .tab-logo { display: block; width: calc(var(--u)*56); margin: 0 auto calc(var(--u)*14); --logo-texto: #fff; }
    .tab-lado span { display: flex; align-items: center; gap: calc(var(--u)*6); height: calc(var(--u)*19); padding: 0 calc(var(--u)*10); }
    .tab-lado span.activo { background: var(--am); color: #15171a; font-weight: 700; height: calc(var(--u)*20); }
    .tab-lado svg { width: calc(var(--u)*9); height: calc(var(--u)*9); flex: none; }
    .tab-cuerpo { padding: calc(var(--u)*10) calc(var(--u)*4) 0 calc(var(--u)*10); min-width: 0; display: flex; flex-direction: column; }
    .tab-titulo { font-size: calc(var(--u)*10.2); font-weight: 700; letter-spacing: -.02em; margin: calc(var(--u)*2) 0 calc(var(--u)*9); color: #1b1f24; }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: calc(var(--u)*6); }
    .kpi { display: flex; flex-direction: column; align-items: center; height: calc(var(--u)*82); padding-top: calc(var(--u)*6); border-radius: calc(var(--u)*8); text-align: center; }
    .kpi svg { width: calc(var(--u)*26); height: calc(var(--u)*26); padding: calc(var(--u)*4); margin-bottom: calc(var(--u)*3); border-radius: 50%; background: color-mix(in srgb, currentColor 14%, transparent); }
    .kpi small { font-size: calc(var(--u)*7.4); font-weight: 600; color: #2b3038; white-space: nowrap; } .kpi b { font-size: calc(var(--u)*18.5); line-height: 1.15; letter-spacing: -.03em; color: #15171a; }
    .kpi em { display: flex; align-items: center; gap: calc(var(--u)*2); font-style: normal; font-size: calc(var(--u)*6.6); color: #4c535e; white-space: nowrap; } .kpi em.verde { color: #1a9a4c; font-weight: 600; }
    .kpi em i { width: calc(var(--u)*6); height: calc(var(--u)*6); border-radius: 50%; background: #1a9a4c; }
    .azul { background: #eef3fc; color: #3477f0; } .verde-f { background: #edf8f1; color: #23a455; } .lila { background: #f3f0fd; color: #7b4dff; } .am-f { background: #fff7e3; color: #f2a900; }
    .grafica { position: relative; flex: 1; margin-top: calc(var(--u)*8); padding: calc(var(--u)*8) calc(var(--u)*10) calc(var(--u)*4); border-radius: calc(var(--u)*8); background: #fff; box-shadow: inset 0 0 0 1px #eceef2; }
    .grafica small { font-size: calc(var(--u)*8); font-weight: 700; color: #1b1f24; }
    .grafica svg { display: block; width: 100%; height: calc(var(--u)*46); margin-top: calc(var(--u)*6); overflow: visible; }
    .grafica .area { fill: url(#lp-area); stroke: none; }
    .grafica .rejilla { stroke: #eceef2; stroke-width: 1; vector-effect: non-scaling-stroke; }
    .grafica .guia { stroke: #f6b80f; stroke-width: 1; stroke-dasharray: 2 3; vector-effect: non-scaling-stroke; }
    .grafica .linea { stroke: #f6b80f; stroke-width: 2; vector-effect: non-scaling-stroke; }
    .grafica circle { fill: #f6b80f; stroke: #fff; stroke-width: 1.2; vector-effect: non-scaling-stroke; }
    .globo { position: absolute; right: calc(var(--u)*3); top: calc(var(--u)*12); padding: calc(var(--u)*1.5) calc(var(--u)*5); border-radius: calc(var(--u)*4); background: #1a1c20; color: var(--am); font-size: calc(var(--u)*7.5); font-weight: 800; }
    .globo::after { content: ''; position: absolute; left: 50%; bottom: calc(var(--u)*-3); margin-left: calc(var(--u)*-3); border: calc(var(--u)*3) solid transparent; border-bottom: 0; border-top-color: #1a1c20; }
    .meses { display: flex; justify-content: space-between; padding: calc(var(--u)*3) calc(var(--u)*2) 0; font-size: calc(var(--u)*6.6); color: #4c535e; }

    /* Cómo funciona */
    .proceso { height: calc(var(--u)*200); background: linear-gradient(180deg, #f3f4f6, #f6f7f9); z-index: 1; }
    .proceso.abierto { height: calc(var(--u)*268); }
    .proc-lienzo { height: calc(var(--u)*200); }
    .proceso.abierto .proc-lienzo { height: 100%; }
    .proc-etq { left: calc(var(--u)*37); top: calc(var(--u)*23); font-size: calc(var(--u)*12.8); }
    .proc-h2 { left: calc(var(--u)*37); top: calc(var(--u)*44); font-size: calc(var(--u)*23.4); line-height: calc(var(--u)*25.5); }
    .proc-p { left: calc(var(--u)*37); top: calc(var(--u)*110); font-size: calc(var(--u)*11.6); line-height: calc(var(--u)*16); color: var(--tenue); font-weight: 500; }
    .proc-btn { left: calc(var(--u)*37); top: calc(var(--u)*160); width: calc(var(--u)*137); }
    .pasos { list-style: none; margin: 0; padding: 0; left: 0; top: calc(var(--u)*48); width: 100%; height: calc(var(--u)*80); }
    .pasos li { position: absolute; left: calc(var(--u) * var(--cx) - var(--u) * 42); top: 0; width: calc(var(--u)*84); }
    .paso { display: flex; flex-direction: column; align-items: center; width: 100%; padding: 0; border: 0; background: none; box-shadow: none; font: inherit; color: var(--texto); cursor: pointer; }
    .num { position: relative; z-index: 1; display: grid; place-items: center; width: calc(var(--u)*22); height: calc(var(--u)*22); border-radius: 50%; background: radial-gradient(circle at 35% 30%, #ffd451, #f6b80f 70%);
      font-size: calc(var(--u)*8); font-weight: 700; color: #1b1f24; box-shadow: 0 calc(var(--u)*2) calc(var(--u)*5) rgba(246,184,15,.45); }
    .circ { display: grid; place-items: center; width: calc(var(--u)*50); height: calc(var(--u)*50); margin-top: calc(var(--u)*-11); border-radius: 50%; background: #fff; color: #1b1f24;
      box-shadow: 0 calc(var(--u)*5) calc(var(--u)*12) rgba(20,25,35,.1), 0 0 0 calc(var(--u)*1) rgba(20,25,35,.03); transition: transform .3s var(--suave), box-shadow .3s ease, background-color .2s ease; }
    .circ svg { width: calc(var(--u)*27); height: calc(var(--u)*27); }
    .circ .blanco { fill: #fff; stroke: none; } .circ .trazo-blanco { stroke: #fff; stroke-width: 2.6; }
    .paso:hover .circ { transform: translateY(-3px); box-shadow: 0 calc(var(--u)*8) calc(var(--u)*16) rgba(20,25,35,.14), 0 0 0 calc(var(--u)*1.5) var(--am); }
    .paso.activo .circ { background: var(--am); }
    .paso.activo .circ .blanco { fill: var(--am); } .paso.activo .circ .trazo-blanco { stroke: var(--am); }
    .nom { margin-top: calc(var(--u)*-3); font-size: calc(var(--u)*11.2); line-height: calc(var(--u)*14); font-weight: 650; color: #15181c; white-space: nowrap; letter-spacing: -.01em; }
    .chevron { left: calc(var(--u) * var(--cx) - var(--u) * 4); top: calc(var(--u)*80); width: calc(var(--u)*9); height: calc(var(--u)*9); color: #a3a9b1; }
    .chevron path { stroke-width: 2.6; }
    .detalle-paso { left: calc(var(--u)*300); top: calc(var(--u)*150); width: calc(var(--u)*475); z-index: 3; }
    .detalle-tarjeta { display: grid; grid-template-columns: 1fr 1fr; gap: calc(var(--u)*14); padding: calc(var(--u)*14) calc(var(--u)*16); border-radius: calc(var(--u)*12); background: var(--tinta); color: #fff; animation: subir .45s var(--suave) both; }
    .detalle-tarjeta h3 { font-size: calc(var(--u)*13); color: var(--am); margin-bottom: calc(var(--u)*4); }
    .detalle-tarjeta p { color: #c9ced6; font-size: calc(var(--u)*9); line-height: 1.55; }
    .detalle-tarjeta ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: calc(var(--u)*6); }
    .detalle-tarjeta li { display: flex; gap: calc(var(--u)*6); font-size: calc(var(--u)*8.6); font-weight: 600; align-items: center; }
    .detalle-tarjeta li svg { width: calc(var(--u)*12); height: calc(var(--u)*12); flex: none; padding: calc(var(--u)*2); border-radius: 50%; background: var(--am); color: var(--tinta); }
    .detalle-tarjeta li svg path { stroke-width: 3.2; }

    /* SurTrack */
    .surtrack-sec { height: calc(var(--u)*290); background: linear-gradient(180deg, #f6f7f9, #f4f5f7); z-index: 3; }
    .st-lienzo { height: 100%; }
    .st-panel { left: 0; top: calc(var(--u)*-20); width: calc(var(--u)*812); height: calc(var(--u)*310); }
    .st-panel path { stroke: none; } .p-am { fill: url(#lp-panel-am); } .p-fondo { fill: url(#lp-panel); } .p-oro { fill: url(#lp-panel-oro); } .p-brillo { fill: url(#lp-brillo); }
    .st-pin { left: calc(var(--u)*350); top: calc(var(--u)*2); width: calc(var(--u)*46); height: calc(var(--u)*78); opacity: .62; filter: drop-shadow(0 0 calc(var(--u)*10) rgba(246,184,15,.45)); }
    .pin-cuerpo { fill: url(#lp-pin); stroke: none; } .pin-ojo { fill: #7a5405; opacity: .55; } .pin-sombra { fill: rgba(0,0,0,.35); }
    .st-etq { left: calc(var(--u)*78); top: calc(var(--u)*58); }
    .st-h2 { left: calc(var(--u)*78); top: calc(var(--u)*78); font-size: calc(var(--u)*22.4); line-height: calc(var(--u)*27); color: #fff; white-space: nowrap; }
    .st-p { left: calc(var(--u)*78); top: calc(var(--u)*113); font-size: calc(var(--u)*11.6); line-height: calc(var(--u)*17); color: #eceef1; }
    .gplay { left: calc(var(--u)*78); top: calc(var(--u)*182); width: calc(var(--u)*123); height: calc(var(--u)*37); display: inline-flex; align-items: center; gap: calc(var(--u)*8); padding: 0 calc(var(--u)*9); border-radius: calc(var(--u)*6); background: #050505; border: calc(var(--u)*.8) solid #3a3c40;
      color: #fff; text-decoration: none; transition: transform .25s var(--suave), border-color .2s ease; }
    .gplay:hover { transform: translateY(-2px); border-color: #888; }
    .gplay svg { flex: none; width: calc(var(--u)*20); height: calc(var(--u)*22); } .gplay path { stroke: none; }
    .gp1 { fill: #00d7fe; } .gp2 { fill: #00f076; } .gp3 { fill: #ff3a44; } .gp4 { fill: #ffd400; }
    .gplay span { white-space: nowrap; display: flex; flex-direction: column; font-size: calc(var(--u)*14.2); font-weight: 500; line-height: 1; letter-spacing: -.01em; }
    .gplay small { font-size: calc(var(--u)*5.6); font-weight: 600; letter-spacing: .05em; margin-bottom: calc(var(--u)*2); }
    .telefono { left: calc(var(--u)*416); top: calc(var(--u)*-20); width: calc(var(--u)*146); height: calc(var(--u)*300); padding: calc(var(--u)*4); border-radius: calc(var(--u)*25); transform: rotate(13deg); z-index: 2;
      background: linear-gradient(120deg, #e9eaed, #9a9ca1 30%, #f4f5f6 52%, #8d9095 78%, #d7d9dc);
      box-shadow: calc(var(--u)*-14) calc(var(--u)*22) calc(var(--u)*30) rgba(0,0,0,.32), inset 0 0 0 calc(var(--u)*1) rgba(0,0,0,.25); }
    .pantalla-app { position: relative; display: flex; flex-direction: column; align-items: center; height: 100%; overflow: hidden; border-radius: calc(var(--u)*20); border: calc(var(--u)*3.5) solid #0a0a0b;
      background: radial-gradient(120% 55% at 50% 22%, #2c2f35, #121316 72%); color: #fff; }
    .muesca { position: absolute; top: calc(var(--u)*4); left: 50%; width: calc(var(--u)*42); height: calc(var(--u)*10); margin-left: calc(var(--u)*-21); border-radius: calc(var(--u)*8); background: #0a0a0b; }
    .app-estado { display: flex; justify-content: space-between; width: 100%; padding: calc(var(--u)*5) calc(var(--u)*12) 0; font-size: calc(var(--u)*5.5); }
    .app-estado span { display: flex; gap: calc(var(--u)*1.5); align-items: flex-end; } .app-estado i { width: calc(var(--u)*2); background: #fff; border-radius: 1px; }
    .app-estado i:nth-child(1) { height: calc(var(--u)*3); } .app-estado i:nth-child(2) { height: calc(var(--u)*4); } .app-estado i:nth-child(3) { height: calc(var(--u)*5); }
    .app-logo { display: block; width: calc(var(--u)*76); margin-top: calc(var(--u)*36); --logo-texto: #fff; }
    .app-pildora { margin-top: calc(var(--u)*9); padding: calc(var(--u)*2.5) calc(var(--u)*10); border-radius: 999px; background: var(--am); color: var(--tinta); font-size: calc(var(--u)*5.4); font-weight: 800; letter-spacing: .04em; }
    .app-marca { display: flex; align-items: center; gap: calc(var(--u)*2); margin-top: calc(var(--u)*20); }
    .app-marca svg { width: calc(var(--u)*11); height: calc(var(--u)*11); color: var(--am); }
    .app-marca b { font-size: calc(var(--u)*13.5); font-style: italic; font-weight: 800; letter-spacing: -.03em; }
    .app-lema { margin-top: calc(var(--u)*1); font-size: calc(var(--u)*5.8); font-style: italic; color: #c9ced6; }
    .app-mapa { position: relative; margin-top: auto; width: 100%; height: 40%; overflow: hidden; }
    .app-mapa img { width: 100%; height: 100%; object-fit: cover; filter: grayscale(.85) brightness(1.12) contrast(.9); }
    .app-ruta { position: absolute; inset: 0; width: 100%; height: 100%; }
    .app-ruta path { stroke: #2f6bff; stroke-width: 3; vector-effect: non-scaling-stroke; }
    .st-lista { list-style: none; margin: 0; padding: 0; left: calc(var(--u)*605); top: calc(var(--u)*59); }
    .st-lista li { display: flex; align-items: center; gap: calc(var(--u)*12.5); height: calc(var(--u)*28.5); font-size: calc(var(--u)*11.6); font-weight: 500; color: #fff; white-space: nowrap; }
    .chk { display: grid; place-items: center; width: calc(var(--u)*16); height: calc(var(--u)*16); flex: none; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #ffd451, #f6b80f 70%); color: #1b1f24; }
    .chk svg { width: calc(var(--u)*10); height: calc(var(--u)*10); } .chk path { stroke-width: 3.4; }

    /* Servicios */
    .servicios-sec { height: calc(var(--u)*205); background: radial-gradient(60% 90% at 70% 40%, #fbfbfc, #f2f3f5 75%); z-index: 1; }
    .serv-lienzo { height: 100%; }
    .serv-etq { left: calc(var(--u)*37); top: calc(var(--u)*17); }
    .serv-h2 { left: calc(var(--u)*37); top: calc(var(--u)*38); font-size: calc(var(--u)*23); line-height: calc(var(--u)*26.5); }
    .serv-p { left: calc(var(--u)*37); top: calc(var(--u)*103); font-size: calc(var(--u)*11.6); line-height: calc(var(--u)*16); color: var(--tenue); font-weight: 500; }
    .serv-btn { left: calc(var(--u)*37); top: calc(var(--u)*153); width: calc(var(--u)*115); }
    .servicios { list-style: none; margin: 0; padding: 0; left: calc(var(--u)*315); top: calc(var(--u)*26); width: calc(var(--u)*460); display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: calc(var(--u)*13) calc(var(--u)*10); }
    .servicio { position: relative; height: calc(var(--u)*81); display: flex; flex-direction: column; align-items: center; padding-top: calc(var(--u)*9); border-radius: calc(var(--u)*9); background: #fff; text-align: center; overflow: hidden;
      box-shadow: 0 calc(var(--u)*4) calc(var(--u)*14) rgba(20,25,35,.07), 0 0 0 calc(var(--u)*.6) rgba(20,25,35,.03); transition: transform .3s var(--suave), box-shadow .3s ease; }
    .servicio > svg { width: calc(var(--u)*34); height: calc(var(--u)*34); color: #1b1f24; } .servicio > svg path { stroke-width: 1.5; } .servicio > svg path:first-child { fill: #fcc21b; } .servicio > svg .acento { stroke: #1b1f24; }
    .servicio h3 { margin-top: calc(var(--u)*6); font-size: calc(var(--u)*10.8); line-height: calc(var(--u)*13); font-weight: 700; color: #15181c; letter-spacing: -.01em; }
    .servicio h3 span { display: block; white-space: nowrap; }
    .servicio p { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; gap: calc(var(--u)*3); padding: calc(var(--u)*6) calc(var(--u)*10); background: #1b1f24; color: #e4e7eb; font-size: calc(var(--u)*7.8); line-height: 1.35;
      opacity: 0; transition: opacity .25s ease; }
    .servicio p b { color: var(--am); font-size: calc(var(--u)*8.8); line-height: 1.2; }
    .servicio:hover, .servicio:focus-visible { transform: translateY(-3px); box-shadow: 0 calc(var(--u)*10) calc(var(--u)*20) rgba(20,25,35,.12), 0 0 0 calc(var(--u)*1) var(--am); }
    .servicio:hover p, .servicio:focus-visible p, .servicios.detalle p { opacity: 1; }

    /* Empresa */
    .empresa-sec { height: calc(var(--u)*250); background: linear-gradient(180deg, #f3f4f6, #f5f6f8); z-index: 1; }
    .emp-lienzo { height: 100%; }
    .emp-foto { left: 0; top: calc(var(--u)*-20); width: calc(var(--u)*812); height: calc(var(--u)*290); overflow: visible; }
    .emp-foto-movil { display: none; }
    .emp-arco { stroke: url(#lp-arco); stroke-width: calc(var(--u)*17); stroke-linecap: butt; vector-effect: non-scaling-stroke; }
    .emp-etq { left: calc(var(--u)*338); top: calc(var(--u)*47); font-size: calc(var(--u)*8.8); gap: calc(var(--u)*5); } .emp-etq::before { width: calc(var(--u)*27); }
    .emp-h2 { left: calc(var(--u)*338); top: calc(var(--u)*69); font-size: calc(var(--u)*20.4); line-height: calc(var(--u)*23.5); }
    .emp-p { left: calc(var(--u)*338); top: calc(var(--u)*127); font-size: calc(var(--u)*9); line-height: calc(var(--u)*14); color: #1f242b; font-weight: 500; }
    .emp-btn { left: calc(var(--u)*338); top: calc(var(--u)*189); width: calc(var(--u)*185); height: calc(var(--u)*29); font-size: calc(var(--u)*9.6); }
    .emp-mas { left: calc(var(--u)*338); top: calc(var(--u)*230); width: calc(var(--u)*270); z-index: 4; }
    .empresa-sec.mas { height: calc(var(--u)*372); }
    .ficha { margin: 0; padding: calc(var(--u)*4) calc(var(--u)*12); border-radius: calc(var(--u)*10); background: #fff; box-shadow: 0 calc(var(--u)*14) calc(var(--u)*30) rgba(17,19,23,.18); animation: subir .4s var(--suave) both; }
    .ficha div { padding: calc(var(--u)*7) 0; border-top: 1px solid #eceef2; } .ficha div:first-child { border-top: 0; }
    .ficha dt { font-size: calc(var(--u)*7.5); font-weight: 700; color: #6b7380; } .ficha dd { margin: calc(var(--u)*1) 0 0; font-weight: 700; font-size: calc(var(--u)*9); line-height: 1.4; }
    .emp-linea { left: calc(var(--u)*616.5); top: calc(var(--u)*71); width: calc(var(--u)*2); height: calc(var(--u)*146); background: linear-gradient(180deg, #ffd24a, #f2a900); border-radius: 2px; }
    .datos { list-style: none; margin: 0; padding: 0; left: calc(var(--u)*633); top: calc(var(--u)*73); width: calc(var(--u)*150); }
    .datos li { position: absolute; left: 0; display: flex; gap: calc(var(--u)*13); }
    .datos li:nth-child(1) { top: 0; } .datos li:nth-child(2) { top: calc(var(--u)*55); } .datos li:nth-child(3) { top: calc(var(--u)*111); }
    .datos svg { width: calc(var(--u)*23); height: calc(var(--u)*23); flex: none; color: #f6b80f; margin-top: calc(var(--u)*2); }
    .datos .trazo-oscuro { stroke: #1b1f24; stroke-width: 2.6; }
    .datos li > span { display: flex; flex-direction: column; font-size: calc(var(--u)*8.5); line-height: calc(var(--u)*12.5); color: #22272e; white-space: nowrap; }

    /* Llamado final */
    .final { height: calc(var(--u)*150); color: #fff; z-index: 2; background: #141518; }
    .final-fondo { position: absolute; left: 50%; top: calc(var(--u)*-35); width: calc(var(--u)*812); min-width: 100%; height: calc(var(--u)*190); transform: translateX(-50%); }
    .final-fondo path { stroke: none; }
    .f-amarilla { fill: #f6b80f; } .f-luz { fill: url(#lp-luz); } .f-luz.f2 { opacity: .6; } .f-gris { fill: #34363b; opacity: .7; } .f-fondo { fill: url(#lp-final); }
    .f-brillo { fill: none !important; stroke: rgba(255,255,255,.075) !important; stroke-width: calc(var(--u)*16); vector-effect: non-scaling-stroke; }
    .f-brillo.f2 { stroke-width: calc(var(--u)*24); stroke: rgba(255,255,255,.035) !important; }
    .f-plata { fill: none !important; stroke: url(#lp-plata) !important; stroke-width: 2.4 !important; vector-effect: non-scaling-stroke; }
    .final-lienzo { height: 100%; }
    .final-h2 { left: calc(var(--u)*80); top: calc(var(--u)*46); font-size: calc(var(--u)*20.4); line-height: calc(var(--u)*24); color: #fff; }
    .final-h2 .amarillo { color: #f6b80f; }
    .final-p { left: calc(var(--u)*80); top: calc(var(--u)*101); font-size: calc(var(--u)*11.4); line-height: calc(var(--u)*14); color: #fff; font-weight: 500; white-space: nowrap; }
    .final-b1 { left: calc(var(--u)*438); top: calc(var(--u)*59); width: calc(var(--u)*186); height: calc(var(--u)*35); font-size: calc(var(--u)*10.4); }
    .final-b2 { left: calc(var(--u)*639); top: calc(var(--u)*59); width: calc(var(--u)*94); height: calc(var(--u)*35); font-size: calc(var(--u)*10.4); }

    /* Pie */
    .pie { position: relative; height: calc(var(--u)*190); background: linear-gradient(180deg, #1c1d20, #222326); color: #d4d6da; }
    .pie-lienzo { height: calc(var(--u)*101); }
    .pie-marca { left: calc(var(--u)*37); top: calc(var(--u)*32); width: calc(var(--u)*84); }
    .pie-nav { left: calc(var(--u)*247.5); top: calc(var(--u)*42); display: flex; align-items: center; height: calc(var(--u)*16); }
    .pie-nav a { color: #fff; text-decoration: none; font-size: calc(var(--u)*11); font-weight: 500; padding: 0 calc(var(--u)*9.5); border-left: calc(var(--u)*.8) solid rgba(255,255,255,.3); line-height: calc(var(--u)*10); }
    .pie-nav a:first-child { padding-left: 0; border-left: 0; } .pie-nav a:hover { color: var(--am); }
    .pie-dir { right: calc(var(--u)*37); top: calc(var(--u)*38); width: calc(var(--u)*150); font-style: normal; font-size: calc(var(--u)*8); line-height: 1.5; text-align: right; color: #aeb2b9; }
    .pie-raya { height: calc(var(--u)*2); background: #f6b80f; }
    .pie-base { height: calc(var(--u)*87); }
    .pie-copy { left: calc(var(--u)*37); top: calc(var(--u)*25); font-size: calc(var(--u)*9.4); color: #d4d6da; white-space: nowrap; }
    .pie-lema { right: calc(var(--u)*38); top: calc(var(--u)*25); font-size: calc(var(--u)*9.4); font-style: italic; color: #fff; white-space: nowrap; }
    .pie-creditos { left: calc(var(--u)*37); right: calc(var(--u)*37); top: calc(var(--u)*56); font-size: calc(var(--u)*6.4); color: #6f747c; }

    /* Aparición */
    .revelar { opacity: 0; translate: 0 calc(var(--u)*10); transition: opacity .8s var(--suave), translate .8s var(--suave); }
    .revelar.visible { opacity: 1; translate: 0 0; }

  `, `
    /* ───── Tableta y celular: la misma pieza en columna ───── */
    @media (max-width: 1023px) {
      :host { --u: 1.3px; }
      .lienzo { width: auto; margin: 0 20px; }
      .lienzo > * { position: relative; left: auto !important; top: auto !important; right: auto !important; bottom: auto !important; }
      h2 span, .plat-p span, .proc-p span, .serv-p span, .st-p span, .emp-p span, .portada-sub span, h1 span { white-space: normal; display: inline; }
      h1 span { display: block; }
      h2 span::after, .plat-p span::after, .proc-p span::after, .serv-p span::after, .st-p span::after, .emp-p span::after, .portada-sub span::after { content: ' '; }
      .final-h2 span { display: block; }
      .cab, .cab.solida { height: 68px; }
      .cab-lienzo > .marca { position: absolute; left: 0 !important; top: 16px !important; width: 78px; }
      .cab-lienzo > .menu { position: fixed !important; inset: 68px 0 auto 0 !important; flex-direction: column; align-items: stretch; gap: 0; height: auto; max-height: calc(100dvh - 68px); overflow-y: auto;
        padding: 8px 22px 20px; background: #16181c; transform: translateY(-150%); transition: transform .35s var(--suave); }
      .menu.abierto { transform: none; }
      .cab .cab-lienzo > .menu:not(.abierto) { transform: translateY(-150%); visibility: hidden; transition: transform .35s var(--suave), visibility 0s .35s; }
      .menu a, .menu > a.activo, .desplegable > a.activo { font-size: 17px; line-height: 1.2; padding: 12px 0; }
      .menu > a::after, .desplegable > a::after { left: 0; right: auto; width: 30px; bottom: 4px; }
      .submenu { position: static; opacity: 1; visibility: visible; transform: none; background: transparent; box-shadow: none; padding: 0 0 6px 14px; margin: 0; }
      .submenu a { color: #aab1bc; padding: 11px 0; font-size: 15px; } .chev { display: none; }
      .cab.solida .menu.abierto, .cab.solida .btn-demo, .cab.solida .btn-ingresar { transform: none; }
      .btn-demo { display: none; }
      .cab-lienzo > .btn-ingresar { position: absolute !important; right: 62px !important; left: auto !important; top: 15px !important; width: auto; height: 38px; padding: 0 16px; font-size: 14px; gap: 8px; }
      .btn-ingresar svg { width: 15px; height: 15px; }
      .cab-lienzo > .hamburguesa { display: flex; position: absolute !important; right: 0 !important; left: auto !important; top: 12px !important; width: 44px; height: 44px; border-radius: 12px; border: 1px solid rgba(255,255,255,.3);
        background: transparent; cursor: pointer; flex-direction: column; justify-content: center; align-items: stretch; gap: 5px; padding: 0 12px; }
      .hamburguesa span { display: block; height: 2px; background: #fff; border-radius: 2px; }

      .portada { height: auto; min-height: 640px; padding: 120px 0 150px; }
      .portada-foto { left: auto; right: -55%; top: 0; width: auto; height: 100%; -webkit-mask-image: none; mask-image: none; }
      .portada-cielo { display: none; }
      .portada-velo { background: linear-gradient(180deg, rgba(22,26,33,.7), rgba(22,26,33,.35) 35%, rgba(22,26,33,.75) 70%, rgba(22,26,33,.9)); }
      .portada-arcos { display: none; }
      .portada-ola { height: 150px; top: auto; bottom: 0; width: 160%; min-width: 0; transform: none; left: auto; right: 0; }
      .portada-lienzo { height: auto; display: flex; flex-direction: column; gap: 18px; }
      h1 { font-size: clamp(42px, 11vw, 64px); line-height: 1; }
      .portada-sub { font-size: 16.5px; line-height: 1.5; max-width: 34ch; }
      .portada-cta { flex-wrap: wrap; gap: 12px; margin-top: 6px; }
      .portada-cta .b-amarillo, .portada-cta .b-demo { width: auto; height: 52px; padding: 0 24px; font-size: 15px; }
      .b-amarillo svg, .b-borde svg, .b-contorno svg { width: 17px; height: 17px; }

      .plataforma, .proceso, .surtrack-sec, .servicios-sec, .empresa-sec, .final, .pie { height: auto !important; }
      .plat-lienzo, .proc-lienzo, .st-lienzo, .serv-lienzo, .emp-lienzo, .final-lienzo, .pie-lienzo, .pie-base { height: auto !important; display: flex; flex-direction: column; align-items: flex-start; }
      .plat-lienzo, .proc-lienzo, .serv-lienzo, .emp-lienzo { padding: 56px 0; gap: 14px; }
      .etiqueta { font-size: 14px; height: auto; } .etiqueta::before { width: 34px; height: 4px; }
      .plat-h2, .proc-h2, .serv-h2, .st-h2, .emp-h2, .final-h2 { font-size: clamp(27px, 6.6vw, 36px); line-height: 1.15; white-space: normal; }
      .plat-p, .proc-p, .serv-p, .st-p, .emp-p { font-size: 16px; line-height: 1.55; max-width: 46ch; }
      .b-chico, .emp-btn { height: 46px; padding: 0 22px; font-size: 14.5px; width: auto !important; }
      .plat-lienzo > .plat-trazo { position: absolute !important; left: auto !important; right: 0 !important; bottom: 0 !important; top: auto !important; width: 70%; height: 140px; }
      .plat-nota { font-size: 12px; order: 9; }
      .tablero-marco { width: 100%; max-width: 640px; height: auto; transform: none; margin-top: 10px; }
      .tablero-marco:hover { transform: none; }
      .tablero { --u: min(1.5px, calc((100vw - 40px) / 430)); height: calc(var(--u) * 234); }
      .proc-lienzo { padding-bottom: 40px; }
      .pasos { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 22px 8px; width: 100%; height: auto; margin-top: 16px; }
      .pasos li { position: static; width: auto; }
      .num { width: 26px; height: 26px; font-size: 11px; } .circ { width: 62px; height: 62px; margin-top: -8px; } .circ svg { width: 24px; height: 24px; }
      .nom { font-size: 14px; line-height: 1.3; margin-top: 6px; }
      .chevron { display: none; }
      .detalle-paso, .proceso.abierto .detalle-paso { width: 100%; margin: 0; }
      .detalle-tarjeta { grid-template-columns: 1fr; padding: 20px; } .detalle-tarjeta h3 { font-size: 19px; } .detalle-tarjeta p { font-size: 14.5px; } .detalle-tarjeta li { font-size: 14px; }
      .detalle-tarjeta li svg { width: 18px; height: 18px; }

      .surtrack-sec { padding: 30px 0 50px; }
      .st-lienzo { margin: 0 14px; padding: 40px 22px 34px; gap: 14px; border-radius: 26px; background: linear-gradient(180deg, #2b2c30, #141517); box-shadow: -10px 12px 0 #f6b80f; }
      .st-panel, .st-pin { display: none; }
      .st-h2 { color: #fff; } .st-p { color: #e4e6ea; }
      .gplay { width: auto; height: 50px; padding: 0 16px; gap: 12px; border-radius: 10px; } .gplay svg { width: 24px; height: 26px; } .gplay span { font-size: 19px; } .gplay small { font-size: 8.5px; }
      .telefono { position: relative !important; align-self: center; width: 200px; height: 420px; margin: 20px 0 10px; transform: rotate(8deg); --u: 1.47px; }
      .st-lista { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 14px; }
      .st-lista li { font-size: 14.5px; height: 34px; gap: 10px; white-space: normal; } .chk { width: 22px; height: 22px; } .chk svg { width: 13px; height: 13px; }

      .servicios { width: 100%; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 10px; }
      .servicio { height: auto; min-height: 120px; padding: 16px 8px; }
      .servicio > svg { width: 40px; height: 40px; } .servicio h3 { font-size: 14px; line-height: 1.3; } .servicio h3 span { white-space: normal; } .servicio p { font-size: 13px; padding: 10px; }

      .emp-lienzo { margin: 0; padding-top: 0; }
      .emp-foto { display: none; }
      .emp-foto-movil { display: block; width: calc(100% - 20px); height: 300px; object-fit: cover; border-radius: 0 140px 140px 0 / 0 50% 50% 0; border: 7px solid #f6b80f; border-left: 0; }
      .emp-lienzo > :not(.emp-foto) { margin-left: 20px; margin-right: 20px; }
      .emp-mas { width: auto; } .ficha { padding: 6px 16px; } .ficha dt { font-size: 12px; } .ficha dd { font-size: 14.5px; }
      .emp-linea { display: none; }
      .datos { width: auto; display: flex; flex-direction: column; gap: 18px; padding-left: 18px; border-left: 3px solid #f6b80f; margin-top: 10px; }
      .datos li { position: static; gap: 12px; } .datos svg { width: 26px; height: 26px; margin: 0; } .datos li > span { font-size: 14.5px; line-height: 1.5; white-space: normal; }

      .final { padding: 70px 0 50px; }
      .final-fondo { top: -30px; height: calc(100% + 30px); width: 200%; min-width: 0; transform: none; left: -50%; }
      .final-lienzo { gap: 14px; }
      .final-p { font-size: 16px; white-space: normal; }
      .final-b1, .final-b2 { width: auto !important; height: 50px; padding: 0 22px; font-size: 15px; }
      .pie-lienzo { padding: 30px 0 22px; gap: 18px; }
      .pie-marca { width: 96px; }
      .pie-nav { flex-wrap: wrap; height: auto; row-gap: 10px; } .pie-nav a { font-size: 15px; line-height: 1.1; padding: 12px; } .pie-nav a:first-child { padding-left: 0; }
      .pie-dir { width: auto; text-align: left; font-size: 13.5px; }
      .pie-raya { height: 2px; }
      .pie-base { padding: 18px 0 22px; gap: 8px; }
      .pie-copy, .pie-lema { font-size: 13px; white-space: normal; } .pie-creditos { font-size: 11px; }
    }
    @media (max-width: 640px) {
      .servicios { grid-template-columns: 1fr 1fr; }
      .pasos { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .st-lista { grid-template-columns: 1fr; }
      .portada-cta .b-amarillo, .portada-cta .b-demo { width: 100%; }
      .portada-cta { width: 100%; }
      .tab-lado { display: none; } .tablero { grid-template-columns: 1fr; }
    }
    @media (prefers-reduced-motion: reduce) {
      .revelar { opacity: 1; translate: none; transition: none; }
      .entra, .portada-foto, .detalle-tarjeta, .ficha { animation: none; }
      .tablero-marco, .b-amarillo, .circ, .servicio { transition: none; }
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
    { id: 'plataforma', t: 'Plataforma', sub: [{ id: 'plataforma', t: 'Resumen' }, { id: 'proceso', t: 'Cómo funciona' }, { id: 'surtrack', t: 'SurTrack App' }] },
    { id: 'servicios', t: 'Servicios', sub: [{ id: 'serv-0', t: 'Operación logística' }, { id: 'serv-1', t: 'Coordinación del transporte' }, { id: 'serv-2', t: 'Software (TMS)' },
      { id: 'serv-3', t: 'Rastreo de flotas' }, { id: 'serv-4', t: 'SG-SST y seguridad vial' }, { id: 'serv-5', t: 'Contabilidad e informes' }] },
    { id: 'empresa', t: 'Empresa', sub: [{ id: 'empresa', t: 'Quiénes somos' }, { id: 'contacto', t: 'Sede en Pasto' }] },
    { id: 'contacto', t: 'Contacto' },
  ];

  // Íconos de trazo (24x24)
  readonly iconos: Record<string, string> = {
    flecha: 'M5 12h14 M13 6l6 6-6 6',
    check: 'M20 6 9 17l-5-5',
  };

  // Íconos sólidos (24x24)
  readonly solidos: Record<string, string> = {
    usuario: 'M12 2.5a4.75 4.75 0 1 0 0 9.5a4.75 4.75 0 1 0 0-9.5Z M3.5 21.5c0-4.4 3.8-7.5 8.5-7.5s8.5 3.1 8.5 7.5Z',
    inicio: 'M12 3 2.5 11h2.5v10h5.5v-6h3v6h5.5V11h2.5Z',
    camion: 'M2 5.5A1.5 1.5 0 0 1 3.5 4h10A1.5 1.5 0 0 1 15 5.5V8h3.3a1.5 1.5 0 0 1 1.2.6l2.2 3a1.5 1.5 0 0 1 .3.9V16a1 1 0 0 1-1 1h-1.1a3 3 0 0 1-5.8 0H9.9a3 3 0 0 1-5.8 0H3a1 1 0 0 1-1-1Z M7 15.2a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2Z M17 15.2a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2Z',
    documento: 'M6 2h8.5L20 7.5V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z M8 11v1.6h8V11Z M8 14.5v1.6h8v-1.6Z M8 18v1.6h5V18Z',
    pin: 'M12 2a7.5 7.5 0 0 0-7.5 7.5C4.5 15 12 22.5 12 22.5S19.5 15 19.5 9.5A7.5 7.5 0 0 0 12 2Zm0 4.6a2.9 2.9 0 1 1 0 5.8a2.9 2.9 0 0 1 0-5.8Z',
    dinero: 'M13.4 2v2.1c2 .3 3.6 1.5 3.9 3.6h-2.9c-.2-.9-1-1.4-2.4-1.4-1.5 0-2.2.6-2.2 1.4 0 .9.8 1.3 3 1.8 3 .7 4.8 1.7 4.8 4.3 0 2.2-1.6 3.6-4.2 4V20h-2.3v-2.2c-2.3-.3-4-1.7-4.2-4h2.9c.2 1.1 1.1 1.7 2.6 1.7 1.6 0 2.4-.6 2.4-1.5 0-.9-.7-1.3-3.1-1.9-2.8-.6-4.6-1.6-4.6-4.1 0-2 1.5-3.4 3.9-3.8V2Z',
    barras: 'M3 14h4v7H3Z M10 9h4v12h-4Z M17 4h4v17h-4Z',
    escudo: 'M12 1.5 3.5 5v6.2c0 5.3 3.6 10 8.5 11.3 4.9-1.3 8.5-6 8.5-11.3V5Z',
    usuarios: 'M9 3.5a4 4 0 1 0 0 8a4 4 0 1 0 0-8Z M1.5 20.5c0-3.6 3.2-6.5 7.5-6.5s7.5 2.9 7.5 6.5Z M17 4.5a3.4 3.4 0 1 1 0 6.8a3.4 3.4 0 0 1 0-6.8Z M17.5 13.2c3 .3 5 2.7 5 5.8v1.5h-4.4c0-2.8-1-5.2-2.9-6.9.7-.3 1.5-.4 2.3-.4Z',
  };

  // Íconos de servicios en dos tonos: [trazo amarillo, detalle oscuro]
  readonly duo: Record<string, [string, string]> = {
    caja: ['M21 8l-9-5-9 5v8l9 5 9-5z', 'M3 8l9 5 9-5 M12 13v8 M7.5 5.5l9 5'],
    camion: ['M14 17V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1 M14 8h3.5a1 1 0 0 1 .8.4l3.5 4.4a1 1 0 0 1 .2.6V16a1 1 0 0 1-1 1h-1',
      'M7 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4 M17 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4 M9 17h6'],
    codigo: ['M2 4h20v13H2z M8 21h8 M12 17v4', 'M9 8l-2 2.5L9 13 M15 8l2 2.5-2 2.5 M13 7.5l-2 6'],
    pin: ['M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z', 'M12 7a3 3 0 1 0 0 6a3 3 0 1 0 0-6'],
    escudo: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'M9 12l2 2 4-4'],
    barras: ['M3.5 14h4v6.5h-4z M10 9.5h4v11h-4z M16.5 4h4v16.5h-4z', 'M2 21h20'],
  };

  readonly modulos = [
    { i: 'inicio', t: 'Inicio' }, { i: 'camion', t: 'Viajes' }, { i: 'documento', t: 'RNDC' },
    { i: 'pin', t: 'Monitoreo' }, { i: 'dinero', t: 'Pagos' }, { i: 'usuario', t: 'Contabilidad' },
  ];
  readonly kpis = [
    { i: 'camion', c: 'azul', t: 'Viajes del mes', v: '128', d: '+12%', ok: true, punto: false },
    { i: 'documento', c: 'verde-f', t: 'Manifiestos', v: '121', d: 'Todos OK', ok: false, punto: true },
    { i: 'pin', c: 'lila', t: 'En ruta', v: '7', d: 'Con GPS', ok: false, punto: false },
    { i: 'dinero', c: 'am-f', t: 'Por liquidar', v: '15', d: 'Esta quincena', ok: false, punto: false },
  ];

  // Línea de la gráfica de ejemplo (lienzo de 300 x 70)
  readonly puntos: [number, number][] = [[6, 52], [80, 34], [150, 50], [214, 38], [286, 26]];
  readonly linea = this.puntos.reduce((d, [x, y], i) => {
    if (i === 0) return `M${x} ${y}`;
    const [px, py] = this.puntos[i - 1], cx = (px + x) / 2;
    return `${d} C${cx} ${py} ${cx} ${y} ${x} ${y}`;
  }, '');

  // Centros de los pasos y de las flechas (coordenadas de la referencia)
  readonly pasoX = [339, 414.5, 491, 568, 647.5, 733.5];
  readonly chevX = [376.5, 452.5, 529, 607.5, 690];

  // Funciones reales de la plataforma, en el orden de un despacho
  readonly paradas = [
    { t: 'Registro', f: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75Z M20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75Z', b: '', s: '',
      d: 'El viaje se crea con cliente, ruta, tarifa, vehículo y conductor, uno a uno o por programación de varios días.',
      items: ['Clientes con sus sedes de cargue y descargue', 'Vehículos, remolques y conductores', 'Tarifas por ruta'] },
    { t: 'RNDC', f: 'M12 1.5 3.5 5v6.2c0 5.3 3.6 10 8.5 11.3 4.9-1.3 8.5-6 8.5-11.3V5Z', b: '', s: 'M8.5 12.2l2.5 2.5 4.8-5',
      d: 'La remesa y el manifiesto se expiden ante el Registro Nacional de Despachos de Carga desde el mismo viaje.',
      items: ['Verificación de datos antes de enviar', 'Historial de cada envío y respuesta', 'Anulaciones y reemplazos'] },
    { t: 'Seguimiento', f: 'M12 2a7.5 7.5 0 0 0-7.5 7.5C4.5 15 12 22.5 12 22.5S19.5 15 19.5 9.5A7.5 7.5 0 0 0 12 2Z', b: 'M12 6.6a2.9 2.9 0 1 0 0 5.8a2.9 2.9 0 1 0 0-5.8Z', s: '',
      d: 'El vehículo se sigue en ruta y cada entrega queda registrada.',
      items: ['Posición GPS en el mapa', 'Entregas con lugar y evidencia', 'Estado del viaje en vivo'] },
    { t: 'Cumplido', f: 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20Z', b: '', s: 'M7.5 12.3l3 3 6-6.3',
      d: 'Al terminar, se cumplen la remesa y el manifiesto con su trazabilidad.',
      items: ['Cumplido de remesas y manifiestos', 'Soporte interno con QR verificable', 'Documentos en PDF'] },
    { t: 'Liquidación', f: 'M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z',
      b: 'M7 5h10v4H7Z M7 12h2.4v2.2H7Z M10.8 12h2.4v2.2h-2.4Z M14.6 12H17v2.2h-2.4Z M7 16h2.4v2.2H7Z M10.8 16h2.4v2.2h-2.4Z M14.6 16H17v2.2h-2.4Z', s: '',
      d: 'Se factura al cliente y se liquida el pago del conductor.',
      items: ['Retenciones de ley', 'Anticipos y préstamos', 'Relación de pagos'] },
    { t: 'Contabilidad', f: 'M3 14h4.4v7H3Z M9.8 9h4.4v12H9.8Z M16.6 4H21v17h-4.4Z', b: '', s: '',
      d: 'Todo termina en la contabilidad de la empresa, lista para revisar.',
      items: ['Libro diario', 'Cuentas por cobrar y por pagar', 'Informes y cierre de mes'] },
  ];

  readonly funcionesApp = ['Viajes asignados', 'Navegación en mapa', 'Evidencias de entrega', 'Preoperacionales', 'Pagos y documentos', 'Monitoreo GPS'];

  // Objeto social de la sociedad (documento de constitución) y la contabilidad de la plataforma
  readonly servicios = [
    { i: 'caja', t: 'Operación logística', l1: 'Operación', l2: 'logística', d: 'Almacenamiento, bodegaje, cargue y descargue, alistamiento, distribución e inventarios.' },
    { i: 'camion', t: 'Coordinación del transporte', l1: 'Coordinación', l2: 'del transporte', d: 'Asesoría y coordinación de la carga, solo con empresas habilitadas por el Ministerio de Transporte.' },
    { i: 'codigo', t: 'Software de transporte (TMS)', l1: 'Software de', l2: 'transporte (TMS)', d: 'Desarrollo, implementación y soporte de plataformas de transporte y logística.' },
    { i: 'pin', t: 'Rastreo y monitoreo de flotas', l1: 'Rastreo y monitoreo', l2: 'de flotas', d: 'Telemática, rastreo satelital GPS y control digital de vehículos.' },
    { i: 'escudo', t: 'SG-SST y seguridad vial', l1: 'SG-SST y', l2: 'seguridad vial', d: 'Implementación y auditoría del SG-SST y del Plan Estratégico de Seguridad Vial.' },
    { i: 'barras', t: 'Contabilidad e informes', l1: 'Contabilidad', l2: 'e informes', d: 'Libro diario, cuentas por cobrar y por pagar, y cierre de mes.' },
  ];

  readonly datosEmpresa = [
    { i: 'pin', b: '', t: ['Carrera 33A Calle 6 Casa 29', 'Barrio San Vicente', 'San Juan de Pasto, Nariño'] },
    { i: 'escudo', b: 'M8.5 12.2l2.5 2.5 4.8-5', t: ['Transporte con empresas', 'habilitadas por el Ministerio', 'de Transporte'] },
    { i: 'usuarios', b: '', t: ['Personal vinculado', 'directamente por la empresa'] },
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
    const ids: Record<string, string> = { proceso: 'plataforma', surtrack: 'plataforma', demo: 'empresa' };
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
