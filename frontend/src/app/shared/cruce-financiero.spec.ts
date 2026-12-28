import { TestBed } from '@angular/core/testing';
import { Api } from '../core/api.service';
import { Auth } from '../core/auth.service';
import { Avisos } from '../core/avisos.service';
import { RndcClave } from '../core/rndc-clave.service';
import { Cruce, CruceFinanciero, textoDiferencias } from './cruce-financiero';

const fila = (clave: string, nombre: string, x = {}) => ({ clave, nombre, manifiesto: 1000000, cumplido: null, liquidacion: 1000000, diferencia: 0, difiere: false, nota: '', ...x });
const base = (x: Partial<Cruce> = {}): Cruce => ({ viaje: 'v1', numero: 7, placa: 'ABC123', destino: 'Tumaco', manifiesto: 'M7', estado: 'cumplido', sinCumplir: '', cumplido: true,
  leidoManifiesto: true, leidoCumplido: true, liquidacion: null, filas: [fila('flete', 'Flete pactado')], diferencias: [], ...x });

async function crear(c: Cruce, permisos = true) {
  const api = { get: async () => c, post: async () => ({ leidos: ['manifiesto'] }) };
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }, { provide: Auth, useValue: { tiene: () => permisos } }, { provide: Avisos, useValue: { error() {}, mostrar() {}, ok() {} } },
    { provide: RndcClave, useValue: { obtener: async () => 'x' } }] });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  const f = TestBed.createComponent(CruceFinanciero); f.componentRef.setInput('viaje', 'v1'); f.detectChanges();
  await f.whenStable(); f.detectChanges();
  const el = f.nativeElement as HTMLElement; return { f, el, texto: () => el.textContent!.replace(/\s+/g, ' ') };
}

describe('Cruce de valores', () => {
  it('todo igual: lo dice y no marca ninguna fila', async () => {
    const { el, texto } = await crear(base());
    expect(texto()).toContain('Todos los valores coinciden'); expect(el.querySelector('tr.difiere')).toBeNull(); expect(texto()).toContain('Sin liquidar');
  });
  it('una diferencia se nombra y su fila queda marcada', async () => {
    const d = [{ clave: 'fopat', nombre: 'FOPAT', diferencia: 1750 }];
    const { el, texto } = await crear(base({ diferencias: d, filas: [fila('flete', 'Flete pactado'), fila('fopat', 'FOPAT', { diferencia: 1750, difiere: true })] }));
    expect(texto()).toContain('No coincide: fopat'); expect(el.querySelectorAll('tr.difiere').length).toBe(1); expect(textoDiferencias(d)).toBe('FOPAT: +$1.750');
  });
  it('sin leer el cumplido no aparenta que todo coincide', async () => {
    const { texto } = await crear(base({ leidoCumplido: false })); expect(texto()).toContain('falta leer el cumplido');
  });
  it('sin permiso del RNDC no ofrece leer', async () => {
    const { texto } = await crear(base(), false); expect(texto()).not.toContain('Leer del RNDC');
  });
});
