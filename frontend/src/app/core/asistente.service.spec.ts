import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { AsistenteChatComponent } from '../shared/asistente-chat';
import { routes } from '../app.routes';
import { AsistenteService, buscarEntradas } from './asistente.service';
import { Api } from './api.service';
import { Auth } from './auth.service';
import { CONOCIMIENTO } from './data/asistente-conocimiento';
import { P } from './modelos';

const hijas = (routes as Routes).find(r => r.children)!.children!;
const rutaDe = (ruta: string) => hijas.find(h => `/${h.path}` === ruta);
// Los mismos permisos por rol del servidor (backend/src/config/permisos.js)
const ROLES: Record<string, string[]> = {
  superadmin: [P.EMPRESAS_GESTIONAR, P.AUDITORIA_VER],
  admin: Object.values(P).filter(p => p !== P.EMPRESAS_GESTIONAR),
  reportero: [P.VIAJES_VER, P.VIAJES_REGISTRAR, P.MAESTROS_VER],
  manifiestos: [P.VIAJES_VER, P.VIAJES_REGISTRAR, P.VIAJES_EDITAR_TODOS, P.MAESTROS_VER, P.MAESTROS_EDITAR, P.RNDC_OPERAR, P.RNDC_CONSULTAR, P.REPORTES_VER],
  contabilidad: [P.VIAJES_VER, P.MAESTROS_VER, P.TARIFAS_EDITAR, P.LIQUIDACION_VER, P.LIQUIDACION_GESTIONAR, P.REPORTES_VER, P.RNDC_CONSULTAR, P.CONTABILIDAD_VER, P.CONTABILIDAD_GESTIONAR, P.NOMINA_VER, P.NOMINA_GESTIONAR],
  consulta: [P.VIAJES_VER, P.MAESTROS_VER, P.LIQUIDACION_VER, P.REPORTES_VER, P.SST_VER, P.CONTABILIDAD_VER],
};

function montar(rol: string, historial: any[] = []) {
  const enviados: [string, any][] = [];
  const api = { get: async () => historial, post: async (u: string, b: any) => { enviados.push([u, b]); return {}; } };
  const auth = { usuario: signal({ nombre: 'Ana Pérez' }), tiene: (...p: string[]) => p.some(x => ROLES[rol].includes(x)) };
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }, { provide: Auth, useValue: auth }] });
  return { srv: TestBed.inject(AsistenteService), enviados, api };
}

describe('Guía del asistente', () => {
  it('no repite identificadores y todo está completo', () => {
    expect(new Set(CONOCIMIENTO.map(e => e.id)).size).toBe(CONOCIMIENTO.length);
    for (const e of CONOCIMIENTO) {
      expect(e.id, e.id).toMatch(/^[a-z0-9-]{1,60}$/);
      expect(e.pasos.length, e.id).toBeGreaterThan(0);
      expect(e.preguntas.length, e.id).toBeGreaterThan(0);
      for (const p of e.permisoRequerido) expect(Object.values(P) as string[], e.id).toContain(p);
    }
  });

  it('cada ruta existe y quien ve la respuesta puede abrir la página', () => {
    for (const e of CONOCIMIENTO) {
      const r = rutaDe(e.routerLink);
      expect(r, `${e.id} → ${e.routerLink}`).toBeTruthy();
      const deLaPagina: string[] = r!.data?.['permisos'] || [];
      for (const [rol, permisos] of Object.entries(ROLES)) {
        const ve = !e.permisoRequerido.length || e.permisoRequerido.some(p => permisos.includes(p));
        if (ve && deLaPagina.length) expect(deLaPagina.some(p => permisos.includes(p)), `${rol}: ${e.id}`).toBe(true);
      }
    }
  });

  it('entiende como pregunta la gente: tildes, errores, sinónimos', () => {
    const casos: [string, string][] = [
      ['como registro un viaje', 'viaje-registrar'], ['cómo creo un viaje nuevo?', 'viaje-registrar'], ['quiero anular un manifiesto', 'manifiesto-anular'], ['anulo la remesa', 'manifiesto-anular'],
      ['cumplir manifiesto', 'manifiesto-cumplir'], ['cunplir manifiestos', 'manifiesto-cumplir'], ['hacer un manifesto', 'manifiesto-expedir'], ['el rndc me rechazo el manifiesto', 'manifiesto-rechazado'],
      ['no me aparece un conductor', 'historicos-buscar'], ['no encuentro al chofer', 'historicos-buscar'], ['donde estan los conductores inactivos', 'historicos-buscar'], ['no aparece la placa', 'vehiculo-buscar'],
      ['reactivar un conductor', 'historicos-activar'], ['como activo un vehiculo historico', 'historicos-activar'], ['pasar un carro a historico', 'historicos-activar'],
      ['agregar chofer nuevo', 'tercero-crear'], ['cambiar mi clave', 'mi-clave'], ['pagarle a un conductor', 'pago-conductor'], ['prestamo conductor', 'prestamo'], ['cambiar la tarifa de un cliente', 'tarifas'],
      ['excel de los viajes', 'viajes-exportar'], ['donde esta el camion', 'monitoreo'], ['soat vencido', 'documentos-vencidos'], ['crear usuario', 'usuarios'], ['hacer carnet', 'carnets'],
      ['cierre de mes', 'cierre-mes'], ['quien me debe', 'cartera'], ['liquidar la nomina', 'nomina'], ['subir la planilla', 'sst-planillas'], ['imprimir remesas', 'remesas-imprimir'], ['conductor repetido', 'terceros-repetidos'],
    ];
    const mal = casos.map(([q, id]) => [q, id, buscarEntradas(q)[0]?.entrada.id]).filter(([, id, r]) => id !== r);
    expect(mal).toEqual([]);
  });

  it('no inventa cuando no sabe', () => {
    for (const q of ['receta de arroz con pollo', 'quién ganó el partido', '¿?', 'de la que']) expect(buscarEntradas(q).length, q).toBe(0);
  });
});

describe('Asistente', () => {
  it('cada rol ve de 2 a 4 sugerencias, todas permitidas y primero las de su página', () => {
    for (const rol of Object.keys(ROLES)) {
      TestBed.resetTestingModule();
      const { srv } = montar(rol);
      const s = srv.sugeridas('/viajes');
      expect(s.length, rol).toBeGreaterThanOrEqual(3); expect(s.length).toBeLessThanOrEqual(4);
      expect(s.every(e => srv.puede(e)), rol).toBe(true);
    }
    TestBed.resetTestingModule();
    expect(montar('admin').srv.sugeridas('/pago-conductores')[0].id).toBe('pago-conductor');
  });

  it('no muestra pasos de lo que el rol no puede hacer', () => {
    const { srv, enviados } = montar('reportero');
    srv.preguntar('anular un manifiesto');
    const m = srv.mensajes()[0];
    expect(m.entrada).toBeNull(); expect(m.respuesta).toContain('administrador'); expect(m.relacionadas.every(e => srv.puede(e))).toBe(true);
    expect(enviados[0][1].entradaId).toBe('');
    srv.elegir(CONOCIMIENTO.find(e => e.id === 'usuarios')!);
    expect(srv.mensajes().length).toBe(1);
  });

  it('guarda cada mensaje, avisa si no se pudo y recupera el historial sin mostrar lo que ya no le corresponde', async () => {
    const { srv, enviados, api } = montar('reportero', [
      { id: 'a', pregunta: 'p1', respuesta: 'r1', entradaId: 'viaje-registrar' }, { id: 'b', pregunta: 'p2', respuesta: 'r2', entradaId: 'usuarios' }]);
    await srv.abrir();
    expect(srv.mensajes().map(m => m.entrada?.id)).toEqual(['viaje-registrar', undefined]);
    srv.preguntar('  cómo registro   un viaje ');
    expect(enviados).toEqual([['/asistente/mensaje', { pregunta: 'cómo registro un viaje', respuesta: srv.mensajes()[2].respuesta, entradaId: 'viaje-registrar', ruta: '/viajes' }]]);
    api.post = async () => { throw new Error('sin red'); };
    srv.preguntar('hola'); await new Promise(r => setTimeout(r));
    expect(srv.mensajes()[3].sinGuardar).toBe(true);
    await expect(srv.limpiar()).rejects.toThrow(); expect(srv.mensajes().length).toBe(4);
    api.post = async (u: string, b: any) => { enviados.push([u, b]); return {}; };
    await srv.limpiar(); expect(srv.mensajes()).toEqual([]); expect(enviados.at(-1)![0]).toBe('/asistente/limpiar');
  });

  it('ninguna respuesta pasa del tamaño que acepta el servidor', () => {
    const { srv } = montar('admin');
    for (const e of CONOCIMIENTO.filter(x => srv.puede(x))) srv.elegir(e);
    for (const m of srv.mensajes()) { expect(m.respuesta.length, m.entrada!.id).toBeLessThanOrEqual(2000); expect(m.pregunta.length).toBeLessThanOrEqual(300); }
  });

  it('el chat pregunta, muestra los pasos y el botón lleva a la página', async () => {
    (globalThis as any).matchMedia ??= () => ({ matches: false });
    montar('admin');
    const f = TestBed.createComponent(AsistenteChatComponent); f.detectChanges();
    const el = f.nativeElement as HTMLElement; const idas: any[] = [];
    TestBed.inject(Router).navigate = (async (...a: any[]) => { idas.push(a); return true; }) as any;
    el.querySelector<HTMLButtonElement>('.flotante')!.click(); await f.whenStable(); f.detectChanges();
    expect(el.querySelectorAll('.sugeridas .opcion').length).toBe(4);
    const i = el.querySelector('input')!; i.value = 'crear usuario'; i.dispatchEvent(new Event('input')); f.detectChanges();
    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true })); f.detectChanges();
    expect(el.querySelector('.respuesta h3')!.textContent).toContain('Crear usuarios');
    el.querySelector<HTMLButtonElement>('.ir')!.click();
    expect(idas[0]).toEqual([['/configuracion'], { queryParams: { tab: 'usuarios' } }]);
  });
});
