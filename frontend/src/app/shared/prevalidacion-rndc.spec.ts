import { TestBed } from '@angular/core/testing';
import { diaCorto, Prevalidacion, PrevalidacionRndc } from './prevalidacion-rndc';

const RNA = { consultadoEn: '2026-12-28T15:00:00.000Z', encontrado: true, estadoMatricula: '', configuracion: '50', pbv: 16000, soatVence: '2027-02-14T00:00:00.000Z', rtmVence: '2027-02-13T00:00:00.000Z' };
const base = (x: Partial<Prevalidacion> = {}, rna: any = RNA): Prevalidacion => ({
  descargue: '2026-12-28T00:00:00.000Z', placas: [{ rol: 'Vehículo', placa: 'BAP797', vigente: !!rna, sinRespuesta: false, rna }],
  personas: [{ rol: 'Conductor', estado: 'enviado', referencia: 'PEDRO' }, { rol: 'Tenedor', estado: 'enviado', referencia: 'PEDRO' }], bloqueos: [], avisos: [], omisiones: false, pendiente: !rna, sinRespuesta: false, ...x });

function crear(pre: Prevalidacion) {
  const f = TestBed.createComponent(PrevalidacionRndc); f.componentRef.setInput('pre', pre); f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { f, el, texto: el.textContent!.replace(/\s+/g, ' '), boton: (t: RegExp) => [...el.querySelectorAll('button')].find((b) => t.test(b.textContent!)) };
}

describe('Validación previa a expedir', () => {
  it('todo en orden: muestra las fechas del RNA por su día, sin correrlas a la hora local', () => {
    const { el, texto } = crear(base());
    expect(diaCorto(RNA.soatVence)).toBe('14/02/2027');
    expect(texto).toContain('Todo listo para expedir'); expect(texto).toContain('14/02/2027'); expect(texto).toContain('16.000 kg');
    expect(el.querySelector('.previa')!.classList.contains('ok')).toBe(true);
  });
  it('un bloqueo se explica y ofrece la acción de esa persona', () => {
    const { f, el, texto, boton } = crear(base({ personas: [{ rol: 'Tenedor', estado: 'falta', referencia: '' }], bloqueos: [{ codigo: 'tenedor', rol: 'Tenedor', texto: 'Tenedor de la placa BAP797 no está registrado.', solucion: 'Falta.' }] }));
    let pedido = 0; f.componentInstance.traerVehiculo.subscribe(() => pedido++);
    expect(texto).toContain('No se puede expedir todavía'); expect(el.querySelector('[role=alert]')).toBeTruthy();
    boton(/Traer el vehículo/)!.click(); expect(pedido).toBe(1);
  });
  it('omisiones: pide la confirmación', () => {
    const { f, el } = crear(base({ omisiones: true, avisos: [{ codigo: 'omisiones', texto: 'Placa BAP797: tiene omisiones.' }] }, { ...RNA, estadoMatricula: 'IRREGULAR' }));
    let v: boolean | null = null; f.componentInstance.confirmarOmisiones.subscribe((x) => (v = x));
    (el.querySelector('input[type=checkbox]') as HTMLInputElement).click(); expect(v).toBe(true);
    expect(el.querySelector('dl .alerta')!.textContent).toContain('IRREGULAR');
  });
  it('SOAT o técnico-mecánica vencidos: avisa destacado y pide confirmar, sin bloquear', () => {
    const pre = base({ papeles: [{ codigo: 'rtm', vence: '2026-11-27T00:00:00.000Z' }], avisos: [{ codigo: 'rtm', confirmar: true, texto: 'Placa BAP797: según el RNA la revisión técnico-mecánica vence el 27/11/2026.', solucion: 'Compruébela en el RUNT.' }] });
    const { f, el, texto } = crear(pre);
    expect(texto).toContain('Confirme los papeles del vehículo'); expect(texto).toContain('vigentes en el RUNT'); expect(texto).not.toContain('No se puede expedir');
    expect(el.querySelector('.avisos')).toBeNull();
    let v: boolean | null = null; f.componentInstance.confirmarPapeles.subscribe((x) => (v = x));
    (el.querySelector('.papeles input') as HTMLInputElement).click(); expect(v).toBe(true);
    f.componentRef.setInput('papelesOk', true); f.detectChanges(); expect(el.textContent).toContain('Se puede expedir, con avisos');
  });
  it('sin consultar no aparenta estar bien', () => {
    const { el, texto } = crear(base({}, null));
    expect(texto).toContain('Placa sin consultar'); expect(texto).toContain('Sin consultar'); expect(el.querySelector('.previa')!.classList.contains('nada')).toBe(true);
  });
});
