import { TestBed } from '@angular/core/testing';
import { Api } from '../core/api.service';
import { Avisos } from '../core/avisos.service';
import { DetallePiloto, PilotoGps, PuntoPiloto, duracionTexto, problemaHoras } from './piloto-gps';

const m = (fecha: string, hora: string) => ({ fecha, hora });
const punto = (codigo: 1 | 2, x: Partial<PuntoPiloto> = {}): PuntoPiloto => ({ codigo, nombre: codigo === 1 ? 'Cargue' : 'Descargue', sede: { numId: '1', sede: '1', nombre: 'BODEGA', nombreSede: '', direccion: '' }, cita: null, ubicacion: null, masCerca: null, detectado: null, noAparecio: { ahora: false, desde: null }, registro: null, ...x });
const detalle = (puntos: PuntoPiloto[], x: Partial<DetallePiloto> = {}): DetallePiloto => ({ viaje: { _id: 'v1', numero: 7, placa: 'ABC123', conductor: 'PEDRO', cliente: 'C', destino: 'TUMACO', manifiesto: 'M7', radicado: '607' }, urbano: false, activo: false, recorrido: [], paradas: [], destino: null, puntos, novedades: { 1: 'No apareció', 4: 'GPS malo' }, envios: [], ...x });
const listo = punto(1, { ubicacion: { lat: 1.2, lng: -77.2, radio: 250 }, detectado: { llegada: m('2026-12-01', '08:00'), salida: m('2026-12-01', '09:30'), minutos: 90, dentro: false, avisos: ['revise la hora de llegada'], frenteACita: -15, vencido: true } });

async function crear(d: DetallePiloto, respuesta: any = { ok: true }) {
  const enviados: any[] = [];
  const api = { get: async (u: string) => (u.endsWith('piloto-gps') ? { viajes: [{ _id: 'v1', numero: 7, placa: 'ABC123', destino: 'TUMACO', manifiesto: 'M7', probados: [] }] } : d), post: async (u: string, b: any) => { enviados.push([u, b]); return respuesta; }, put: async (u: string, b: any) => { enviados.push([u, b]); return d; } };
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }, { provide: Avisos, useValue: { error() {}, mostrar() {}, ok() {} } }] });
  const f = TestBed.createComponent(PilotoGps); (f.componentInstance as any).pintar = () => {}; f.detectChanges();
  const espera = async () => { await f.whenStable(); await new Promise(r => setTimeout(r, 5)); f.detectChanges(); };
  await espera(); await f.componentInstance.abrir('v1'); await espera(); const el = f.nativeElement as HTMLElement;
  return { c: f.componentInstance, el, enviados, espera, texto: () => el.textContent!.replace(/\s+/g, ' ') };
}

describe('Piloto GPS', () => {
  it('revisa las horas antes de confirmar', () => {
    const ahora = new Date('2026-12-05T12:00:00-05:00').getTime();
    expect(problemaHoras(m('', ''), m('', ''), false, ahora)).toContain('llegada'); expect(problemaHoras(m('2026-12-05', '08:00'), m('', ''), false, ahora)).toContain('salida');
    expect(problemaHoras(m('2026-12-05', '08:00'), m('2026-12-05', '07:00'), false, ahora)).toContain('después'); expect(problemaHoras(m('2026-12-05', '13:00'), m('', ''), false, ahora)).toContain('futura');
    expect(problemaHoras(m('2026-12-05', '08:00'), m('', ''), true, ahora)).toContain('72 horas'); expect(problemaHoras(m('2026-12-01', '08:00'), m('', ''), true, ahora)).toBe('');
    expect(duracionTexto(-75)).toBe('1 h 15 min'); expect(duracionTexto(20)).toBe('20 min');
  });
  it('deja claro que es una prueba y pide ubicar la sede primero', async () => {
    const { texto, el } = await crear(detalle([punto(1), punto(2)]));
    expect(texto()).toContain('nada de esta pestaña llega al RNDC'); expect(texto()).toContain('Ubicar en el mapa'); expect(el.querySelector('fieldset')).toBeNull();
  });
  it('propone las horas del GPS, con sus avisos, y envía lo confirmado', async () => {
    const { c, texto, enviados } = await crear(detalle([listo, punto(2)]));
    expect(texto()).toContain('Llegó 15 min antes de la cita'); expect(texto()).toContain('revise la hora de llegada'); expect(texto()).toContain('más de 72 horas');
    c.poner(1, 'salida', 'hora', '10:00'); await c.probar(1);
    expect(enviados[0]).toEqual(['/rndc/piloto-gps/viajes/v1/registro', { punto: 1, llegada: m('2026-12-01', '08:00'), salida: m('2026-12-01', '10:00'), sinSalida: false }]);
  });
  it('si el simulador lo rechaza, muestra la razón y conserva lo escrito', async () => {
    const { c, texto, espera } = await crear(detalle([listo, punto(2)]), { ok: false, mensaje: 'SIMULADOR: 72 horas vencidas' });
    c.poner(1, 'salida', 'hora', '10:00'); await c.probar(1); await espera();
    expect(texto()).toContain('SIMULADOR: 72 horas vencidas'); expect(c.horas()[1].salida.hora).toBe('10:00');
  });
  it('guarda la ubicación marcada y no ofrece monitoreo en un urbano', async () => {
    const { c, enviados } = await crear(detalle([punto(1), punto(2)]));
    c.marcar(1, 1); expect(c.lugar()).toBeNull(); c.ubicar(2); c.marcar(1.8, -78.7); await c.guardarLugar();
    expect(enviados[0]).toEqual(['/rndc/piloto-gps/viajes/v1/ubicacion', { punto: 2, lat: 1.8, lng: -78.7, radio: 250 }]);
    TestBed.resetTestingModule(); const u = await crear(detalle([punto(1), punto(2)], { urbano: true })); expect(u.el.querySelector('.punto')).toBeNull();
  });
});
