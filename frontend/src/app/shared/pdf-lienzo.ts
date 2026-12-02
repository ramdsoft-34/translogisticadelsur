import { Component, ElementRef, effect, input, signal, viewChild } from '@angular/core';

// ¿El navegador NO sabe mostrar un PDF dentro de la página? (Chrome/Firefox de Android, Safari de iPhone
// y cualquier pantalla táctil pequeña): entonces se dibuja con pdf.js en vez de usar un <iframe>.
export function pdfEnLienzo(): boolean {
  const nav = navigator as Navigator & { pdfViewerEnabled?: boolean };
  if (nav.pdfViewerEnabled === false) return true;
  return window.matchMedia('(pointer: coarse)').matches && window.matchMedia('(max-width: 1100px)').matches;
}

// El servidor web entrega los .mjs sin tipo JavaScript y el navegador no los acepta como worker:
// se descarga el código y se carga desde un blob con el tipo correcto.
let trabajador: Promise<string> | null = null;
function urlTrabajador(): Promise<string> {
  return trabajador ??= fetch('/pdfjs/pdf.worker.min.mjs')
    .then(r => { if (!r.ok) throw new Error('No se pudo cargar el lector de PDF'); return r.text(); })
    .then(codigo => URL.createObjectURL(new Blob([codigo], { type: 'text/javascript' })))
    .catch(e => { trabajador = null; throw e; });
}

// Dibuja todas las páginas de un PDF (URL blob:) ajustadas al ancho, para verlo en el celular sin salir de la ventana.
@Component({
  selector: 'app-pdf-lienzo',
  template: `
    <div class="hojas" #hojas [style.height]="alto()">
      @if (estado() === 'cargando') { <p class="nota">Cargando el PDF…</p> }
      @if (estado() === 'error') {
        <p class="nota">No se pudo mostrar el PDF aquí. Use «Abrir» para verlo en el visor del celular.</p>
      }
    </div>
    <div class="acciones">
      <span class="zoom">
        <button type="button" class="boton" (click)="acercar(-1)" [disabled]="paso() === 0" aria-label="Alejar">−</button>
        <span class="pct">{{ ZOOMS[paso()] * 100 }}%</span>
        <button type="button" class="boton" (click)="acercar(1)" [disabled]="paso() === ZOOMS.length - 1" aria-label="Acercar">+</button>
      </span>
      <a class="boton" [href]="url()" target="_blank" rel="noopener">Abrir</a>
      <a class="boton" [href]="url()" [download]="nombre()">Descargar</a>
    </div>`,
  styles: [`
    :host { display: block; }
    .hojas { overflow: auto; -webkit-overflow-scrolling: touch; border: 1px solid var(--gris-2); border-radius: var(--radio); background: var(--gris-2, #e5e5e5); padding: 8px; }
    .hojas ::ng-deep canvas { display: block; width: 100%; height: auto; margin: 0 0 8px; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.18); }
    .nota { margin: 24px 8px; text-align: center; font-size: 14px; color: var(--gris-6); }
    .acciones { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; align-items: center; margin-top: 8px; }
    .zoom { display: inline-flex; align-items: center; gap: 6px; margin-right: auto; }
    .pct { min-width: 44px; text-align: center; font-size: 13px; color: var(--gris-6); }
    .boton { background: none; cursor: pointer; padding: 6px 14px; border: 1px solid var(--gris-3, #ccc); border-radius: var(--radio); font-size: 13px; text-decoration: none; color: inherit; }`],
})
export class PdfLienzo {
  readonly url = input.required<string>();
  readonly nombre = input('documento.pdf');
  readonly alto = input('70vh');
  readonly estado = signal<'cargando' | 'listo' | 'error'>('cargando');
  private hojas = viewChild.required<ElementRef<HTMLDivElement>>('hojas');
  private vez = 0;
  readonly ZOOMS = [1, 1.5, 2, 3];
  readonly paso = signal(0);
  // Acercar: las hojas se dibujan más anchas que la ventana y se recorren deslizando
  acercar(d: number) {
    this.paso.update(p => Math.min(Math.max(p + d, 0), this.ZOOMS.length - 1));
    void this.dibujar(this.url());
  }

  constructor() {
    effect(() => { const u = this.url(); if (u) { this.paso.set(0); void this.dibujar(u); } });
  }

  private async dibujar(url: string) {
    const vez = ++this.vez;
    const caja = this.hojas().nativeElement;
    caja.querySelectorAll('canvas').forEach(c => c.remove());
    this.estado.set('cargando');
    try {
      const pdfjs = await import('pdfjs-dist');
      if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = await urlTrabajador();
      const doc = await pdfjs.getDocument({ url }).promise;
      const zoom = this.ZOOMS[this.paso()];
      const ancho = Math.max(caja.clientWidth - 16, 280) * zoom;
      const escalaPantalla = Math.min(window.devicePixelRatio || 1, 2);
      for (let n = 1; n <= doc.numPages; n++) {
        if (vez !== this.vez) return;                            // se pidió otro PDF mientras dibujaba
        const pagina = await doc.getPage(n);
        const base = pagina.getViewport({ scale: 1 });
        const vista = pagina.getViewport({ scale: (ancho / base.width) * escalaPantalla });
        const lienzo = document.createElement('canvas');
        lienzo.width = Math.floor(vista.width);
        lienzo.height = Math.floor(vista.height);
        lienzo.style.width = `${ancho}px`;
        caja.appendChild(lienzo);
        await pagina.render({ canvas: lienzo, viewport: vista }).promise;
        if (n === 1) this.estado.set('listo');
      }
      if (vez === this.vez) this.estado.set('listo');
    } catch (e) {
      console.error(e);
      if (vez === this.vez) this.estado.set('error');
    }
  }
}
