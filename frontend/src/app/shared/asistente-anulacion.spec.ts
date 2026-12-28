import { TestBed } from '@angular/core/testing';
import { Api } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { RndcClave } from '../core/rndc-clave.service';
import { AsistenteAnulacion, EstadoAnulacion, PasoAnulacion, unirPasos } from './asistente-anulacion';

const paso = (documento: string, proceso: number, estado: PasoAnulacion['estado'] = 'pendiente', mensaje = ''): PasoAnulacion => ({ documento, proceso, nombre: documento, numero: 'M7', estado, radicado: '', mensaje });
const CM = paso('cumplidoManifiesto', 29); const CR = paso('cumplidoRemesa', 28); const MA = paso('manifiesto', 32); const RE = paso('remesa', 9);
const base = (x: Partial<EstadoAnulacion> = {}): EstadoAnulacion => ({ numero: 7, manifiesto: 'M7', remesa: 'R7', factura: '', bloqueo: '', avisos: [], tope: { mes: 'diciembre', expedidos: 40, porcentaje: 30 },
  caminos: { reversar: [CM, CR], manifiesto: [CM, CR, MA], todo: [CM, CR, MA, RE] }, ...x });
const catalogos = { motivoAnulacionCumplido: { D: 'Error de digitación' }, motivoAnulacionManifiesto: { D: 'Error de digitación' }, motivoAnulacionRemesa: { D: 'Error de digitación' }, motivosReemplazo: ['V'] };

async function crear(e: EstadoAnulacion, respuestas: any[] = []) {
  const enviados: any[] = [];
  const api = { post: async (u: string, b: any) => { if (u.endsWith('/estado')) return e; enviados.push(b); return respuestas.shift(); } };
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }, { provide: Avisos, useValue: { error() {}, mostrar() {}, ok() {} } }, { provide: RndcClave, useValue: { obtener: async () => 'x' } }] });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  const f = TestBed.createComponent(AsistenteAnulacion); f.componentRef.setInput('catalogos', catalogos); f.componentRef.setInput('viaje', { _id: 'v1', numero: 7 }); f.detectChanges();
  const espera = async () => { await f.whenStable(); await new Promise(r => setTimeout(r)); f.detectChanges(); };
  await espera(); const el = f.nativeElement as HTMLElement;
  return { f, c: f.componentInstance, el, enviados, espera, texto: () => el.textContent!.replace(/\s+/g, ' ') };
}

describe('Asistente de anulación', () => {
  it('ofrece los caminos y muestra los pasos en el orden del RNDC', async () => {
    const { c, el, espera, texto } = await crear(base());
    expect(el.querySelectorAll('.camino').length).toBe(3); expect(el.querySelectorAll('.pasos li').length).toBe(2);
    c.camino.set('todo'); await espera();
    expect([...el.querySelectorAll('.proceso')].map(x => x.textContent)).toEqual(['Proceso 29', 'Proceso 28', 'Proceso 32', 'Proceso 9']); expect(texto()).toContain('hasta el 30 %');
  });
  it('al abrir otro viaje vuelve a la opción que menos anula, sin motivos', async () => {
    const { f, c, espera } = await crear(base()); c.camino.set('todo'); c.motivoCumplido.set('D');
    f.componentRef.setInput('viaje', { _id: 'v2', numero: 8 }); await espera(); expect(c.camino()).toBe('reversar'); expect(c.motivoCumplido()).toBe('');
  });
  it('con factura electrónica no deja anular', async () => {
    const { el, texto } = await crear(base({ factura: 'FV1', bloqueo: 'Anule primero la factura FV1 (proceso 96)' }));
    expect(texto()).toContain('proceso 96'); expect(el.querySelector('button.peligro')).toBeNull();
  });
  it('exige motivo y explicación antes de enviar', async () => {
    const { c, enviados } = await crear(base());
    await c.ejecutar(); expect(enviados.length).toBe(0); expect(c.listo()).toBe(false);
    c.motivoCumplido.set('D'); c.observaciones.set('Error al digitar'); expect(c.listo()).toBe(true);
  });
  it('si falla un paso se detiene y continúa desde ahí sin perder lo hecho', async () => {
    const { c, espera, texto, enviados } = await crear(base(), [
      { ok: false, pausa: false, mensaje: 'ANM099', pasos: [{ ...CM, estado: 'hecho' }, { ...CR, estado: 'hecho' }, { ...MA, estado: 'fallo', mensaje: 'ANM099' }, RE] },
      { ok: true, pausa: false, mensaje: '', pasos: [{ ...MA, estado: 'hecho' }, { ...RE, estado: 'hecho' }] }]);
    c.camino.set('todo'); for (const s of [c.motivoCumplido, c.motivoManifiesto, c.motivoRemesa]) s.set('D'); c.observaciones.set('Error al digitar');
    await c.ejecutar(); await espera(); expect(texto()).toContain('Continuar desde aquí'); expect(texto()).toContain('ANM099');
    await c.ejecutar(); await espera(); expect(c.pasos().map(p => p.estado)).toEqual(['hecho', 'hecho', 'hecho', 'hecho']); expect(texto()).toContain('Todo quedó anulado'); expect(enviados.length).toBe(2);
  });
  it('une los pasos por documento', () => { expect(unirPasos([{ ...CM, estado: 'hecho' }, CR], [{ ...CR, estado: 'fallo' }]).map(p => p.estado)).toEqual(['hecho', 'fallo']); });
});
