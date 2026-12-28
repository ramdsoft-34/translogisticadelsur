import { Component, Directive, ElementRef, Injector, OnDestroy, afterNextRender, booleanAttribute, computed, contentChildren, inject, input, signal, viewChild } from '@angular/core';
import { Icono } from './icono';

// Cada acción del menú de una fila lleva este atributo: <button opcion (click)="…">
@Directive({ selector: 'button[opcion]', host: { role: 'menuitem', type: 'button', tabindex: '-1' } })
export class OpcionMenu {}

// Flecha «▾» con las acciones secundarias de una fila de tabla. Flota sobre la tabla (no lo recorta el desplazamiento de la caja), abre hacia arriba
// en las últimas filas y se cierra al hacer clic fuera, al elegir, con Escape o al desplazar la página.
// Si el usuario no tiene ninguna opción permitida, la flecha no aparece.
// Uso: <app-menu-fila etiqueta="Más acciones del viaje 12"><section data-titulo="RNDC"><button opcion …>…</button></section></app-menu-fila>
@Component({
  selector: 'app-menu-fila',
  imports: [Icono],
  template: `
    @if (opciones().length) {
      <button #disparador type="button" class="pequeno disparador" [class.activo]="abierto()" [disabled]="ocupado()"
        (click)="alternar()" (keydown.arrowdown)="abrirConTeclado($event)" aria-haspopup="menu" [attr.aria-expanded]="abierto()"
        [attr.aria-label]="ocupado() ? 'Consultando…' : etiqueta()" [title]="titulo()">
        @if (ocupado()) { <span class="girando"></span> }
        @else { <app-icono nombre="chevron" [tam]="16" class="flecha" [class.girada]="abierto()" /> }
      </button>
    }
    @if (abierto()) {
      <div #lista class="lista" role="menu" [attr.aria-label]="etiqueta()" [class.arriba]="arriba()" [style.top.px]="top()" [style.left.px]="izquierda()" [style.max-height.px]="alto()"
        (click)="alElegir($event)" (keydown)="teclas($event)"><ng-content /></div>
    }`,
  styles: [`
    :host { display: inline-flex; align-self: stretch; }
    :host:empty { display: none; }
    .disparador { width: 100%; min-width: 28px; height: 100%; padding: 0; color: var(--gris-7); }
    .disparador.activo { background: var(--gris-15); border-color: var(--gris-3); }
    .flecha { display: inline-flex; transition: transform var(--transicion); } .flecha.girada { transform: rotate(180deg); }
    .girando { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--gris-3); border-top-color: var(--gris-8); animation: girar .7s linear infinite; }
    @keyframes girar { to { transform: rotate(360deg); } }
    .lista { position: fixed; z-index: var(--z-menu); width: max-content; min-width: 214px; max-width: min(300px, calc(100vw - 16px)); overflow-y: auto; overscroll-behavior: contain;
      padding: 5px; background: var(--gris-0); border: 1px solid var(--gris-2); border-radius: 12px; box-shadow: var(--sombra-menu); text-align: left; white-space: normal; animation: abrir .12s ease-out; }
    .lista.arriba { animation-name: abrir-arriba; }
    @keyframes abrir { from { opacity: 0; transform: translateY(-4px); } }
    @keyframes abrir-arriba { from { opacity: 0; transform: translateY(4px); } }
    /* Un grupo sin opciones permitidas no deja ni el título ni la línea */
    .lista ::ng-deep > section:not(:has(button)) { display: none; }
    .lista ::ng-deep > section[data-titulo]::before { content: attr(data-titulo); display: block; padding: 7px 10px 3px; font-size: 11.5px; font-weight: 650; color: var(--gris-5); }
    .lista ::ng-deep > section:has(button) ~ section:has(button) { margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--gris-15); }
    .lista ::ng-deep button { display: flex; width: 100%; justify-content: flex-start; gap: 10px; min-height: 34px; padding: 6px 10px; border: 0; border-radius: 8px; background: none; box-shadow: none;
      color: var(--gris-8); font-size: 13.5px; font-weight: 550; text-align: left; }
    .lista ::ng-deep button app-icono { color: var(--gris-5); }
    .lista ::ng-deep button:hover:not(:disabled), .lista ::ng-deep button:focus-visible { background: var(--gris-15); }
    .lista ::ng-deep button.critica, .lista ::ng-deep button.critica app-icono { color: var(--rojo); }
    .lista ::ng-deep button.critica:hover:not(:disabled), .lista ::ng-deep button.critica:focus-visible { background: var(--rojo-claro); }
    @media (pointer: coarse) { .lista ::ng-deep button { min-height: 44px; } }
    @media (prefers-reduced-motion: reduce) { .lista { animation: none; } }
  `],
})
export class MenuFila implements OnDestroy {
  readonly etiqueta = input('Más acciones');
  readonly ocupado = input(false, { transform: booleanAttribute });
  readonly opciones = contentChildren(OpcionMenu, { descendants: true });
  readonly abierto = signal(false);
  readonly arriba = signal(false);
  readonly top = signal(0);
  readonly izquierda = signal(0);
  readonly alto = signal<number | null>(null);
  readonly titulo = computed(() => this.ocupado() ? 'Consultando…' : 'Más acciones');
  private inyector = inject(Injector);
  private altura = 0;
  private el = inject<ElementRef<HTMLElement>>(ElementRef);
  private disparador = viewChild<ElementRef<HTMLButtonElement>>('disparador');
  private lista = viewChild<ElementRef<HTMLElement>>('lista');

  alternar() { if (this.abierto()) this.cerrar(); else this.abrir(); }
  abrirConTeclado(e: Event) { e.preventDefault(); if (!this.abierto()) this.abrir(true); }

  private abrir(foco = false) {
    this.abierto.set(true);
    document.addEventListener('click', this.fuera, true);
    document.addEventListener('keydown', this.escape);
    window.addEventListener('scroll', this.alDesplazar, true);
    window.addEventListener('resize', this.ubicarBien);
    this.ubicar();
    // Con el menú ya dibujado se conoce su tamaño real
    afterNextRender(() => { this.ubicar(); if (foco) this.botones()[0]?.focus({ preventScroll: true }); }, { injector: this.inyector });
  }

  cerrar = () => { this.abierto.set(false); this.soltar(); };

  private soltar() {
    document.removeEventListener('click', this.fuera, true);
    document.removeEventListener('keydown', this.escape);
    window.removeEventListener('scroll', this.alDesplazar, true);
    window.removeEventListener('resize', this.ubicarBien);
  }

  private ubicarBien = () => this.ubicar();

  private ubicar() {
    const b = this.disparador()?.nativeElement.getBoundingClientRect();
    if (!b) return;
    this.altura = b.top;
    const l = this.lista()?.nativeElement; const ancho = l?.offsetWidth || 230; const alto = l?.scrollHeight || 260;
    const p = posicionMenu(b, ancho, alto, document.documentElement.clientWidth || innerWidth, innerHeight);
    this.arriba.set(p.arriba); this.top.set(p.top); this.izquierda.set(p.izquierda); this.alto.set(p.alto);
  }

  private botones() { return [...(this.lista()?.nativeElement.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])]; }

  // Se cierra al elegir. Las acciones que piden un segundo clic (enviar) dejan el menú abierto en el primero.
  alElegir(e: Event) {
    const b = (e.target as HTMLElement).closest('button');
    if (b && !b.classList.contains('confirmando')) this.cerrar();
  }

  teclas(e: KeyboardEvent) {
    if (e.key === 'Tab') { this.cerrar(); return; }
    const l = this.botones(); const i = l.indexOf(document.activeElement as HTMLButtonElement);
    const a = e.key === 'ArrowDown' ? (i + 1) % l.length : e.key === 'ArrowUp' ? (i <= 0 ? l.length : i) - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? l.length - 1 : -1;
    if (a >= 0) { e.preventDefault(); l[a]?.focus({ preventScroll: true }); }
  }

  private fuera = (e: Event) => { if (!this.el.nativeElement.contains(e.target as Node)) this.cerrar(); };
  private escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { this.cerrar(); this.disparador()?.nativeElement.focus({ preventScroll: true }); } };
  private alDesplazar = (e: Event) => { 
    // Desplazar el propio menú no lo cierra; mover la fila de su sitio, sí
    if (this.lista()?.nativeElement.contains(e.target as Node)) return;
    if (Math.abs((this.disparador()?.nativeElement.getBoundingClientRect().top ?? 0) - this.altura) > 24) this.cerrar(); else this.ubicar();
  };

  ngOnDestroy() { this.soltar(); }
}

/** Dónde va el menú: debajo y alineado a la derecha del botón; arriba si debajo no cabe y arriba hay más espacio. */
export function posicionMenu(b: { top: number; bottom: number; right: number }, ancho: number, alto: number, anchoPantalla: number, altoPantalla: number) {
  const margen = 8; const hueco = 4;
  const abajo = altoPantalla - b.bottom - hueco - margen; const encima = b.top - hueco - margen;
  const arriba = alto > abajo && encima > abajo;
  const maximo = Math.max(120, arriba ? encima : abajo); const real = Math.min(alto, maximo);
  return { arriba, alto: maximo, top: arriba ? b.top - hueco - real : b.bottom + hueco, izquierda: Math.max(margen, Math.min(b.right - ancho, anchoPantalla - ancho - margen)) };
}
