import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Confirmar } from './confirmar';
import { MenuFila, OpcionMenu, posicionMenu } from './menu-fila';

@Component({ imports: [MenuFila, OpcionMenu, Confirmar], template: `
  <app-menu-fila etiqueta="Más acciones del viaje 7" [ocupado]="ocupado()">
    <section data-titulo="Documentos">@if (permiso()) { <button opcion id="pdf" (click)="hecho.push('pdf')">Ver PDF</button> <button opcion id="wa" confirmar="Otro clic" (confirmado)="hecho.push('wa')">WhatsApp</button> }</section>
  </app-menu-fila><p id="fuera">fuera</p>` })
class Anfitrion { permiso = signal(true); ocupado = signal(false); hecho: string[] = []; }

function crear(permiso = true) {
  const f = TestBed.createComponent(Anfitrion); f.componentInstance.permiso.set(permiso); document.body.appendChild(f.nativeElement); f.detectChanges();
  const q = <T extends HTMLElement>(s: string) => f.nativeElement.querySelector(s) as T | null;
  const clic = (s: string) => { q(s)!.click(); f.detectChanges(); };
  return { f, q, clic, hecho: f.componentInstance.hecho };
}

describe('Menú de la fila', () => {
  it('abre, ejecuta la opción y se cierra', () => {
    const { q, clic, hecho } = crear(); expect(q('.lista')).toBeNull();
    clic('.disparador'); expect(q('.lista')).not.toBeNull(); expect(q('.disparador')!.getAttribute('aria-expanded')).toBe('true');
    clic('#pdf'); expect(hecho).toEqual(['pdf']); expect(q('.lista')).toBeNull();
  });
  it('se cierra con Escape y con un clic fuera', () => {
    const { f, q, clic } = crear();
    clic('.disparador'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); f.detectChanges(); expect(q('.lista')).toBeNull();
    clic('.disparador'); expect(q('.lista')).not.toBeNull(); clic('#fuera'); expect(q('.lista')).toBeNull();
  });
  it('sin opciones permitidas no muestra la flecha', () => {
    const { f, q } = crear(false); expect(q('.disparador')).toBeNull();
    f.componentInstance.permiso.set(true); f.detectChanges(); expect(q('.disparador')).not.toBeNull();
  });
  it('lo que se envía pide un segundo clic sin cerrarse en el primero', () => {
    const { q, clic, hecho } = crear(); clic('.disparador');
    clic('#wa'); expect(hecho).toEqual([]); expect(q('.lista')).not.toBeNull();
    clic('#wa'); expect(hecho).toEqual(['wa']); expect(q('.lista')).toBeNull();
  });
  it('en las últimas filas abre hacia arriba y nunca se sale de la pantalla', () => {
    expect(posicionMenu({ top: 100, bottom: 132, right: 900 }, 220, 260, 1000, 700)).toMatchObject({ arriba: false, top: 136, izquierda: 680 });
    expect(posicionMenu({ top: 640, bottom: 672, right: 900 }, 220, 260, 1000, 700)).toMatchObject({ arriba: true, top: 376 });
    expect(posicionMenu({ top: 100, bottom: 132, right: 60 }, 220, 260, 360, 700).izquierda).toBe(8);
  });
});
