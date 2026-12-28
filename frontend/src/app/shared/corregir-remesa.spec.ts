import { TestBed } from '@angular/core/testing';
import { Api } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { RndcClave } from '../core/rndc-clave.service';
import { CorregirRemesa, DatosCorreccion, problemaCita } from './corregir-remesa';

const datos: DatosCorreccion = { numero: 7, remesa: 'R7', manifiesto: 'M7', citaCargue: { fecha: '2026-12-28', hora: '08:00' }, citaDescargue: { fecha: '2026-12-28', hora: '18:00' }, historial: [],
  sedes: [{ id: 'a', numId: '1', sede: '1', nombre: 'BODEGA', nombreSede: '', direccion: '', actual: true }, { id: 'b', numId: '1', sede: '2', nombre: 'BODEGA', nombreSede: '', direccion: '', actual: false }], motivos: { 1: 'Generador', 2: 'Titular' } };
async function crear(respuesta: any) {
  const enviados: any[] = []; const api = { get: async () => datos, post: async (_: string, b: any) => { enviados.push(b); return respuesta; } };
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }, { provide: Avisos, useValue: { error() {}, mostrar() {}, ok() {} } }, { provide: RndcClave, useValue: { obtener: async () => 'x' } }] });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  const f = TestBed.createComponent(CorregirRemesa); const v = { _id: 'v1', numero: 7, remesa: { numero: 'R7' } }; f.componentRef.setInput('viaje', v); f.detectChanges();
  const espera = async () => { await f.whenStable(); await new Promise(r => setTimeout(r)); f.detectChanges(); };
  await espera(); const el = f.nativeElement as HTMLElement; return { f, c: f.componentInstance, el, enviados, espera, texto: () => el.textContent!.replace(/\s+/g, ' ') };
}

describe('Corregir remesa', () => {
  it('avisa las reglas de la cita mientras se escribe', () => {
    const ahora = new Date('2026-12-28T10:00:00-05:00').getTime();
    expect(problemaCita('citaCargue', '2026-12-28', '10:30', ahora)).toContain('1 hora'); expect(problemaCita('citaCargue', '2026-12-30', '10:30', ahora)).toBe('');
    expect(problemaCita('citaDescargue', '2026-12-29', '10:30', ahora)).toContain('24 horas'); expect(problemaCita('citaDescargue', '', '', ahora)).toBe('');
  });
  it('envía la nueva sede y se cierra al aceptarla', async () => {
    const { f, c, espera, el, enviados } = await crear({ ok: true, radicado: '9', mensaje: '', despues: 'sede 2' }); let cerrado = false; f.componentInstance.cerrar.subscribe(() => { cerrado = true; });
    c.elegir('sedeDescargue'); await espera(); expect(el.querySelectorAll('#co-sede option').length).toBe(2);
    c.sede.set('b'); await c.enviar(); expect(enviados[0]).toMatchObject({ cambio: 'sedeDescargue', sede: 'b' }); expect(cerrado).toBe(true);
  });
  it('si el RNDC rechaza, muestra su mensaje y no se cierra', async () => {
    const { c, espera, texto } = await crear({ ok: false, radicado: '', mensaje: 'REC010', despues: '' }); c.elegir('sedeDescargue'); c.sede.set('b'); await c.enviar(); await espera();
    expect(texto()).toContain('REC010');
  });
  it('cantidad, peso o municipio: explica y lleva al asistente de anulación', async () => {
    const { f, c, espera, el, texto } = await crear(null); let pedido: any = null; f.componentInstance.anular.subscribe(v => { pedido = v; });
    c.elegir('otro'); await espera(); expect(texto()).toContain('cantidad entregada al cumplir'); (el.querySelector('.guia button') as HTMLButtonElement).click(); expect(pedido?._id).toBe('v1');
  });
});
