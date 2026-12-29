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
import { AREAS, TEMAS } from './data/asistente-temas';
import { FRASES, charlaDe, quitarSaludo, respuestaViva, temasDe, vivoDe } from './asistente-conversacion';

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
  const api: any = { get: async () => historial, post: async (u: string, b: any) => { if (u.endsWith('/mensaje') && b.respuesta === undefined) return { ia: false }; enviados.push([u, b]); return {}; } };
  const auth = { usuario: signal({ nombre: 'CRISTIAN Pérez' }), tiene: (...p: string[]) => p.some(x => ROLES[rol].includes(x)) };
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }, { provide: Auth, useValue: auth }] });
  return { srv: TestBed.inject(AsistenteService), enviados, api };
}

describe('Guía del asistente', () => {
  it('no repite identificadores y todo está completo', async () => {
    expect(new Set(CONOCIMIENTO.map(e => e.id)).size).toBe(CONOCIMIENTO.length);
    for (const e of CONOCIMIENTO) {
      expect(e.id, e.id).toMatch(/^[a-z0-9-]{1,60}$/);
      expect(e.pasos.length, e.id).toBeGreaterThan(0);
      expect(e.preguntas.length, e.id).toBeGreaterThan(0);
      for (const p of e.permisoRequerido) expect(Object.values(P) as string[], e.id).toContain(p);
    }
  });

  it('cada ruta existe y quien ve la respuesta puede abrir la página', async () => {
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

  it('entiende como pregunta la gente: tildes, errores, sinónimos', async () => {
    const casos: [string, string][] = [
      ['como registro un viaje', 'viaje-registrar'], ['cómo creo un viaje nuevo?', 'viaje-registrar'], ['quiero anular un manifiesto', 'manifiesto-anular'], ['anulo la remesa', 'manifiesto-anular'],
      ['cumplir manifiesto', 'manifiesto-cumplir'], ['cunplir manifiestos', 'manifiesto-cumplir'], ['hacer un manifesto', 'manifiesto-expedir'], ['el rndc me rechazo el manifiesto', 'manifiesto-rechazado'],
      ['no me aparece un conductor', 'historicos-buscar'], ['no encuentro al chofer', 'historicos-buscar'], ['donde estan los conductores inactivos', 'historicos-buscar'], ['no aparece la placa', 'vehiculo-buscar'],
      ['reactivar un conductor', 'historicos-activar'], ['como activo un vehiculo historico', 'historicos-activar'], ['pasar un carro a historico', 'historicos-activar'],
      ['agregar chofer nuevo', 'tercero-crear'], ['cambiar mi clave', 'mi-clave'], ['pagarle a un conductor', 'pago-conductor'], ['prestamo conductor', 'prestamo'], ['cambiar la tarifa de un cliente', 'tarifas'],
      ['excel de los viajes', 'viajes-exportar'], ['donde esta el camion', 'monitoreo'], ['soat vencido', 'documentos-vencidos'], ['crear usuario', 'usuarios'], ['hacer carnet', 'carnets'],
      ['papeles de la mula', 'documentos-vencidos'], ['tecnomecanica vencida', 'documentos-vencidos'], ['se vencio la tecnico mecanica del carro', 'documentos-vencidos'], ['por donde va la mula', 'monitoreo'],
      ['darle la plata al chofer', 'pago-conductor'], ['liquidar la quincena de un conductor', 'pago-conductor'], ['devolver un manifiesto', 'manifiesto-anular'], ['reversar un cumplido', 'manifiesto-anular'],
      ['subir el flete', 'tarifas'], ['prestarle plata a un conductor', 'prestamo'], ['meter una mula nueva', 'vehiculo-crear'], ['el cliente consigno', 'cobro'], ['quien no ha pagado', 'cartera'],
      ['cierre de mes', 'cierre-mes'], ['quien me debe', 'cartera'], ['liquidar la nomina', 'nomina'], ['subir la planilla', 'sst-planillas'], ['imprimir remesas', 'remesas-imprimir'], ['conductor repetido', 'terceros-repetidos'],
    ];
    const mal = casos.map(([q, id]) => [q, id, buscarEntradas(q)[0]?.entrada.id]).filter(([, id, r]) => id !== r);
    expect(mal).toEqual([]);
  });

  it('no inventa cuando no sabe', async () => {
    for (const q of ['receta de arroz con pollo', 'quién ganó el partido', '¿?', 'de la que']) expect(buscarEntradas(q).length, q).toBe(0);
  });
});

describe('Asistente', () => {
  it('cada rol ve de 2 a 4 sugerencias, todas permitidas y primero las de su página', async () => {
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

  it('no muestra pasos de lo que el rol no puede hacer', async () => {
    const { srv, enviados } = montar('reportero');
    await srv.preguntar('anular un manifiesto');
    const m = srv.mensajes()[0];
    expect(m.entrada).toBeNull(); expect(m.respuesta).toContain('administrador'); expect(m.respuesta).toContain('no tiene ese permiso'); expect(m.relacionadas.every(e => srv.puede(e))).toBe(true);
    expect(enviados[0][1].entradaId).toBe('');
    srv.elegir(CONOCIMIENTO.find(e => e.id === 'usuarios')!);
    expect(srv.mensajes().length).toBe(1);
  });

  it('guarda cada mensaje, avisa si no se pudo y recupera el historial sin mostrar lo que ya no le corresponde', async () => {
    const { srv, enviados, api } = montar('reportero', [
      { id: 'a', pregunta: 'p1', respuesta: 'r1', entradaId: 'viaje-registrar' }, { id: 'b', pregunta: 'p2', respuesta: 'r2', entradaId: 'usuarios' }]);
    await srv.abrir();
    expect(srv.mensajes().map(m => m.entrada?.id)).toEqual(['viaje-registrar', undefined]);
    await srv.preguntar('  cómo registro   un viaje ');
    expect(enviados).toEqual([['/asistente/mensaje', { pregunta: 'cómo registro un viaje', respuesta: srv.mensajes()[2].respuesta, entradaId: 'viaje-registrar', ruta: '/viajes' }]]);
    api.post = async () => { throw new Error('sin red'); };
    await srv.preguntar('hola'); await new Promise(r => setTimeout(r));
    expect(srv.mensajes()[3].sinGuardar).toBe(true);
    await expect(srv.limpiar()).rejects.toThrow(); expect(srv.mensajes().length).toBe(4);
    api.post = async (u: string, b: any) => { if (u.endsWith('/mensaje') && b.respuesta === undefined) return { ia: false }; enviados.push([u, b]); return {}; };
    await srv.limpiar(); expect(srv.mensajes()).toEqual([]); expect(enviados.at(-1)![0]).toBe('/asistente/limpiar');
  });

  it('ninguna respuesta pasa del tamaño que acepta el servidor', async () => {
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
    expect(el.querySelector('.esperando')!.textContent).toContain('Escribiendo'); await new Promise(r => setTimeout(r)); f.detectChanges();
    expect(el.querySelector('.respuesta h3')!.textContent).toContain('Crear usuarios');
    el.querySelector<HTMLButtonElement>('.ir')!.click();
    expect(idas[0]).toEqual([['/configuracion'], { queryParams: { tab: 'usuarios' } }]);
  });
});

const ALERTAS = { expedidos: 335, pendientes: 40, vencidos: 3, porVencer: 2, porcentaje: 0.9, cupo: 67, limite: 20, nivel: 'verde' as const, dias: 30, plazo: 5,
  facturas: { cumplidas: 338, sinFactura: 87, vencidas: 34, porVencer: 13, porcentaje: 10.1, cupo: 67, limite: 20, nivel: 'verde' as const, dias: 30, plazo: 5, propias: 47, consultado: '2026-12-28T17:34:00.000Z' } };
const que = (t: string) => { const { saludo, resto } = quitarSaludo(t); return charlaDe(resto, saludo) || vivoDe(resto) || (temasDe(resto).soloTema ? `tema:${temasDe(resto).temas[0].id}` : 'buscar'); };

describe('Conversación del asistente', () => {
  it('distingue saludos, capacidades, temas, números en vivo y preguntas concretas', async () => {
    const casos: Record<string, string[]> = {
      saludo: ['hola', 'Holaaa!!', 'buenos días', 'Buenas tardes', 'buenas', 'hola, buenas noches', 'qué tal', 'hola qué más', 'Hola, ¿cómo estás?', 'buen dia', 'hey'],
      gracias: ['gracias', 'muchas gracias', 'listo', 'perfecto', 'ok gracias', 'listo, muchas gracias!', 'muy amable', 'excelente'],
      chao: ['chao', 'gracias, chao', 'hasta luego', 'nos vemos', 'feliz noche'],
      capacidades: ['¿qué puedes hacer?', 'en qué me ayudas', 'en que me puedes ayudar', 'cómo funcionas', 'qué sabes', 'qué sabes hacer', 'menú', 'opciones', 'ayuda', 'necesito ayuda', 'ayúdame por favor', 'hola, ¿qué puedes hacer?', '¿para qué sirves?', 'tengo una duda'],
      identidad: ['quién eres', '¿eres un robot?', 'eres una persona'],
      noSirvio: ['no me sirve', 'eso no', 'no entiendo'], niega: ['no gracias', 'nada más'], afirma: ['sí', 'sí por favor'],
      general: ['cómo vamos hoy', '¿cómo vamos?', 'hola, cómo vamos hoy', 'resumen de hoy', 'cómo va la operación', 'alertas', 'qué hay pendiente'],
      cupo: ['cómo va el cupo rndc', 'cupo', 'cuánto cupo me queda', 'cómo está el semáforo'],
      vencidos: ['tengo manifiestos vencidos', '¿hay manifiestos por vencer?', 'cuántos manifiestos sin cumplir tengo', 'manifiestos pendientes'],
      sinFactura: ['cuántas remesas están sin factura', 'remesas sin facturar', 'man025', 'cuántas remesas faltan por facturar'],
      'tema:manifiesto': ['manifiesto', 'manifiestos', 'manifesto', 'tengo un problema con un manifiesto', 'necesito ayuda con el manifiesto', 'hola, una duda sobre manifiestos'],
      'tema:remesa': ['remesa', 'remeza'], 'tema:vehiculo': ['carro', 'vehículo', 'mula', 'camiones', 'tengo un lío con la mula'], 'tema:conductor': ['conductor', 'chofer', 'conductores'],
      'tema:factura': ['factura'], 'tema:pago': ['pago', 'plata'], 'tema:rndc': ['rndc'], 'tema:gps': ['gps', 'sur track'], 'tema:papeles': ['papeles', 'tecnomecánica', 'soat'], 'tema:liquidar': ['liquidar'], 'tema:flete': ['flete'], 'tema:anular': ['anular', 'devolver'],
      buscar: ['cómo cumplo un manifiesto vencido', 'anular un manifiesto', 'crear conductor', 'soat vencido', 'facturas vencidas', 'hacer un manifiesto', 'dónde está el camión', 'conductor repetido', 'ayuda para anular una remesa', 'receta de arroz con pollo', 'cartera'],
    };
    const mal = Object.entries(casos).flatMap(([bien, l]) => l.map(t => [t, bien, que(t)])).filter(([, a, b]) => a !== b);
    expect(mal).toEqual([]);
  });

  it('los temas y las áreas apuntan a guías que existen y no repiten palabras', async () => {
    const ids = new Set(CONOCIMIENTO.map(e => e.id));
    expect(TEMAS.flatMap(t => t.guias.filter(g => !ids.has(g)))).toEqual([]);
    expect(AREAS.filter(a => !TEMAS.some(t => t.id === a.tema))).toEqual([]);
    const palabras = TEMAS.flatMap(t => t.palabras); expect(palabras.filter((p, i) => palabras.indexOf(p) !== i)).toEqual([]);
  });

  it('saluda por el nombre, devuelve el saludo y no repite la misma frase', async () => {
    const { srv, enviados } = montar('admin');
    for (let i = 0; i < FRASES.saludo.length + 1; i += 1) await srv.preguntar('buenas tardes');
    const r = srv.mensajes().map(m => m.respuesta);
    expect(r.every(x => x.startsWith('¡Buenas tardes, Cristian!'))).toBe(true);
    expect(new Set(r.slice(0, FRASES.saludo.length)).size).toBe(FRASES.saludo.length);
    await srv.preguntar('gracias'); await srv.preguntar('gracias');
    expect(srv.mensajes().at(-1)!.respuesta).not.toBe(srv.mensajes().at(-2)!.respuesta);
    expect(enviados.length).toBe(FRASES.saludo.length + 3);
  });

  it('«¿qué puedes hacer?» muestra solo las áreas que permite cada rol', async () => {
    for (const rol of Object.keys(ROLES)) {
      TestBed.resetTestingModule();
      const { srv } = montar(rol); await srv.preguntar('¿Qué puedes hacer?');
      const m = srv.mensajes()[0]; expect(m.respuesta, rol).toContain('Translogística del Sur'); expect(m.areas!.length, rol).toBeGreaterThan(0);
      for (const a of m.areas!) { srv.elegirArea(a); const x = srv.mensajes().at(-1)!; expect([...x.relacionadas, ...(x.entrada ? [x.entrada] : [])].length, `${rol} ${a.titulo}`).toBeGreaterThan(0); }
      expect(srv.mensajes().every(x => x.relacionadas.every(e => srv.puede(e)) && (!x.entrada || srv.puede(x.entrada)))).toBe(true);
    }
    TestBed.resetTestingModule();
    const { srv } = montar('reportero'); await srv.preguntar('menú');
    expect(srv.mensajes()[0].areas!.map(a => a.titulo)).not.toContain('Manifiestos y RNDC');
  });

  it('un tema suelto pregunta y ofrece sus guías; nunca dice «No encontré»', async () => {
    const { srv, enviados } = montar('admin');
    for (const t of ['manifiesto', 'remesa', 'carro', 'vehículo', 'conductor', 'factura', 'pago', 'rndc', 'gps']) {
      await srv.preguntar(t); const m = srv.mensajes().at(-1)!;
      expect(m.entrada, t).toBeNull(); expect(m.relacionadas.length, t).toBeGreaterThan(2); expect(m.respuesta, t).toContain('?|:'.includes(m.respuesta.slice(-1)) ? m.respuesta.slice(-1) : '¿');
    }
    expect(enviados[0][1].entradaId).toBe('tema-manifiesto');
    await srv.preguntar('hola, el manifiesto quedó rarísimo'); expect(srv.mensajes().at(-1)!.respuesta).toContain('Cristian');
    await srv.preguntar('receta de arroz con pollo'); expect(srv.mensajes().at(-1)!.entrada).toBeNull();
    expect(srv.mensajes().some(m => /no encontr/i.test(m.respuesta))).toBe(false);
  });

  it('encabeza la guía con una frase natural y la conserva en el historial', async () => {
    const { srv, enviados } = montar('admin', [
      { id: 'a', pregunta: 'x', respuesta: 'Te explico rápido cómo hacerlo:\nAnular…', entradaId: 'manifiesto-anular' }, { id: 'b', pregunta: 'manifiesto', respuesta: '¿Qué necesitas?', entradaId: 'tema-manifiesto' },
      { id: 'c', pregunta: 'menú', respuesta: 'Soy tu asistente:\n• Viajes', entradaId: 'capacidades' }]);
    await srv.preguntar('hola, cómo anulo un manifiesto');
    const m = srv.mensajes()[0]; expect(m.entrada!.id).toBe('manifiesto-anular'); expect(m.intro).toMatch(/^¡Hola, Cristian! .+:$/);
    expect(enviados[0][1].respuesta.startsWith(m.intro!)).toBe(true);
    await srv.abrir(); const [a, b, c] = srv.mensajes();
    expect(a.intro).toBe('Te explico rápido cómo hacerlo:'); expect(b.relacionadas.length).toBeGreaterThan(2); expect(c.areas!.length).toBeGreaterThan(3); expect(c.respuesta).toBe('Soy tu asistente:');
  });

  it('responde con los números reales, los guarda y da el botón según el permiso', async () => {
    const { srv, enviados, api } = montar('manifiestos'); const pedidos: string[] = [];
    api.get = async (u: string) => { pedidos.push(u); return ALERTAS; };
    void srv.preguntar('hola, ¿cómo vamos hoy?'); expect(srv.mensajes()[0].esperando).toBe(true); expect(enviados.length).toBe(0);
    await new Promise(r => setTimeout(r));
    const m = srv.mensajes()[0]; expect(pedidos).toEqual(['/rndc/alertas']); expect(m.esperando).toBe(false);
    for (const x of ['¡Hola, Cristian!', '3 manifiestos vencidos', '2 están por vencer', '87 remesas sin factura', '10,1 %', '47 remesas propias']) expect(m.respuesta).toContain(x);
    expect(m.acciones!.map(a => a.ver)).toEqual(['cupo', 'vencidos', 'porVencer', 'sinFactura']); expect(enviados[0][1].respuesta).toBe(m.respuesta);
    api.get = async () => { throw new Error('sin red'); };
    await srv.preguntar('cupo'); await new Promise(r => setTimeout(r)); expect(srv.mensajes()[1].respuesta).toContain('no pude consultar');
    // Contabilidad ve los números, pero no abre Manifiestos: descarga la lista
    TestBed.resetTestingModule(); const c = montar('contabilidad'); c.api.get = async () => ALERTAS;
    await c.srv.preguntar('cuántas remesas están sin factura'); await new Promise(r => setTimeout(r));
    expect(c.srv.mensajes()[0].acciones).toEqual([{ texto: 'Descargar las remesas sin factura (87)', descarga: true }]);
    // Sin permiso no se consulta nada
    TestBed.resetTestingModule(); const s = montar('reportero'); let llamo = false; s.api.get = async () => { llamo = true; return ALERTAS; };
    await s.srv.preguntar('tengo manifiestos vencidos'); expect(llamo).toBe(false); expect(s.srv.mensajes()[0].respuesta).toContain('no tiene permiso');
  });

  it('dice la verdad cuando está todo al día, en riesgo o sin consultar', async () => {
    const bien = respuestaViva('vencidos', { ...ALERTAS, vencidos: 0, porVencer: 0, pendientes: 0 }, 'Ana', true);
    expect(bien.texto).toContain('No tienes manifiestos vencidos. Todo está cumplido.'); expect(bien.acciones).toEqual([]);
    const uno = respuestaViva('vencidos', { ...ALERTAS, vencidos: 1, porVencer: 1 }, '', true); expect(uno.texto).toContain('1 manifiesto vencido, con más'); expect(uno.texto).toContain('1 está por vencer');
    expect(respuestaViva('cupo', { ...ALERTAS, nivel: 'rojo', porcentaje: 19 }, 'Ana', true).texto).toContain('riesgo de bloqueo');
    expect(respuestaViva('cupo', { ...ALERTAS, facturas: { ...ALERTAS.facturas, nivel: 'amarillo' } }, 'Ana', true).texto).toContain('precaución');
    const sin = respuestaViva('sinFactura', { ...ALERTAS, facturas: { ...ALERTAS.facturas, consultado: null } }, 'Ana', true); expect(sin.texto).toContain('todavía no se han consultado'); expect(sin.acciones).toEqual([]);
  });
});

describe('Asistente con Gemini', () => {
  it('muestra la respuesta del servidor con su botón y sugerencias, sin volver a guardarla', async () => {
    (globalThis as any).matchMedia ??= () => ({ matches: false });
    const { srv, enviados, api } = montar('admin'); const antes = api.post; const pedidas: string[] = [];
    api.post = async (u: string, b: any) => { if (b?.respuesta !== undefined) return antes(u, b); pedidas.push(b.pregunta);
      return { ia: true, guardado: true, respuesta: 'Queda arriba, a la derecha.', rutaSugerida: '/manifiestos?mostrar=vencidos', textoBoton: 'Ver los manifiestos vencidos', sugerencias: ['¿Cómo los cumplo?'] }; };
    const f = TestBed.createComponent(AsistenteChatComponent); srv.abierto.set(true);
    const idas: string[] = []; TestBed.inject(Router).navigateByUrl = (async (u: string) => { idas.push(u); return true; }) as any;
    await srv.preguntar('¿y dónde queda ese botón?'); f.detectChanges();
    const el = f.nativeElement as HTMLElement; expect(el.querySelector('.respuesta .texto')!.textContent).toBe('Queda arriba, a la derecha.');
    el.querySelector<HTMLButtonElement>('.ir')!.click(); expect(idas).toEqual(['/manifiestos?mostrar=vencidos']); expect(srv.abierto()).toBe(false); expect(enviados).toEqual([]);
    srv.abierto.set(true); f.detectChanges(); el.querySelector<HTMLButtonElement>('.mas .opcion')!.click(); await new Promise(r => setTimeout(r)); expect(pedidas).toEqual(['¿y dónde queda ese botón?', '¿Cómo los cumplo?']);
    // Saludos y cifras se responden aquí mismo, sin gastar cupo
    api.get = async () => ALERTAS; await srv.preguntar('hola'); await srv.preguntar('cómo vamos hoy'); expect(pedidas.length).toBe(2);
  });

  it('si el servidor falla responde el motor local, sin mostrar errores', async () => {
    const { srv, api } = montar('admin');
    api.post = async (_u: string, b: any) => { if (b?.respuesta === undefined) throw new Error('504'); return {}; };
    await srv.preguntar('anular un manifiesto'); await srv.preguntar('no me sirve');
    const [a, b] = srv.mensajes(); expect(a.entrada!.id).toBe('manifiesto-anular'); expect(a.esperando).toBe(false); expect(b.relacionadas.length).toBeGreaterThan(0); expect(srv.mensajes().length).toBe(2);
  });

  it('las guías tratan siempre de tú', () => {
    const usted = /\b(pulse|elija|busque|escriba|abra|revise|marque|escoja|haga clic|guarde|descargue el|usted|filtre|suba|use)\b/i;
    const mal = CONOCIMIENTO.filter(e => usted.test([e.ubicacion, ...e.pasos, e.nota || ''].join(' ').replace(/«[^»]*»/g, ''))).map(e => e.id);
    expect(mal).toEqual([]);
  });
});

describe('Asistente operativo: tarjetas y confirmaciones', () => {
  const fila = { id: 'v1', numero: 2806, fecha: '28/12/2026', estado: 'Cumplido', tono: 'ok', nota: '', soporte: false, mc: '', manifiesto: { numero: 'M10063997', radicado: '129', estado: 'aceptado' }, remesa: null, placa: 'SVC614', conductor: 'ROBER ARAUJO', cliente: 'CORBETA', destino: 'LA CRUZ',
    flete: 900000, anticipo: 100000, whatsapp: ['Leído', 'ok'], whatsappCliente: null, correo: null, gps: false, pdfs: [{ tipo: 'manifiesto', texto: 'Manifiesto', url: '/reportes/manifiesto/v1', nombre: 'Manifiesto_M10063997' }] };
  const accion = { tipo: 'accion', id: 'a1', accion: 'expedir', titulo: 'Enviar al RNDC el viaje 2810', texto: '', estado: 'pendiente', vence: new Date(Date.now() + 600000).toISOString(), listos: 1, resultado: null,
    filas: [{ id: 'v2', numero: 2810, placa: 'SRX282', conductor: 'ANA', cliente: 'CORBETA', destino: 'TUMACO', flete: 1500000, anticipo: 0, impide: '', avisos: [{ titulo: 'SOAT vence pronto', detalle: 'Revise.' }] }] };
  const conTarjetas = (tarjetas: any[]) => {
    (globalThis as any).matchMedia ??= () => ({ matches: false });
    const m = montar('admin'); const antes = m.api.post; const llamadas: string[] = [];
    m.api.post = async (u: string, b: any) => { llamadas.push(u); if (u.endsWith('/mensaje') && b.respuesta === undefined) { expect(b.tarjetas).toBe(true); return { ia: true, guardado: true, respuesta: 'Aquí lo tienes:', tarjetas }; }
      if (u.endsWith('/confirmar')) return { ...accion, estado: 'ejecutando' }; if (u.endsWith('/cancelar')) return { ...accion, estado: 'cancelada' }; return antes(u, b); };
    const f = TestBed.createComponent(AsistenteChatComponent); m.srv.abierto.set(true); return { ...m, f, llamadas, el: f.nativeElement as HTMLElement };
  };
  const boton = (el: HTMLElement, t: string) => [...el.querySelectorAll('button')].find(b => b.textContent!.includes(t))!;

  it('muestra el viaje real y descarga el PDF desde el chat', async () => {
    const { srv, f, el, api } = conTarjetas([{ tipo: 'documentos', titulo: '', total: 1, filas: [fila] }]); const bajadas: any[] = []; api.descargar = async (...a: any[]) => { bajadas.push(a); };
    await srv.preguntar('quiero el manifiesto de rober araujo del 28 de diciembre'); f.detectChanges();
    for (const x of ['2806', 'SVC614', 'ROBER ARAUJO', 'M10063997', 'LA CRUZ', 'Cumplido', 'Leído']) expect(el.querySelector('app-asistente-tarjeta')!.textContent).toContain(x);
    boton(el, 'Manifiesto').click(); await f.whenStable(); expect(bajadas).toEqual([['/reportes/manifiesto/v1', undefined, 'Manifiesto_M10063997.pdf']]);
  });

  it('no envía nada hasta pulsar «Confirmar y enviar ahora», y muestra el resultado', async () => {
    const { srv, f, el, llamadas, api } = conTarjetas([accion]); await srv.preguntar('expide el viaje 2810'); f.detectChanges();
    expect(el.textContent).toContain('SOAT vence pronto'); expect(boton(el, 'Cancelar')).toBeTruthy(); expect(llamadas).toEqual(['/asistente/mensaje']);
    api.get = async () => ({ ...accion, estado: 'lista', resultado: { texto: 'El RNDC aceptó la remesa y el manifiesto.', filas: [{ id: 'v2', numero: 2810, ok: true, texto: 'Manifiesto M1 aceptado', radicado: '99' }] } });
    boton(el, 'Confirmar y enviar ahora').click(); boton(el, 'Confirmar y enviar ahora').click(); await new Promise(r => setTimeout(r)); f.detectChanges();
    expect(llamadas.filter(u => u.endsWith('/confirmar')).length).toBe(1); expect(el.textContent).toContain('Enviando al RNDC'); expect(boton(el, 'Confirmar y enviar')).toBeUndefined();
    await new Promise(r => setTimeout(r, 2100)); f.detectChanges(); expect(el.textContent).toContain('El RNDC aceptó'); expect(el.textContent).toContain('Radicado 99');
  });

  it('cancelada, vencida o imposible: no hay botón para enviar', async () => {
    const { srv, f, el } = conTarjetas([accion]); await srv.preguntar('expide el viaje 2810'); f.detectChanges(); boton(el, 'Cancelar').click(); await new Promise(r => setTimeout(r)); f.detectChanges();
    expect(el.textContent).toContain('No se envió nada'); expect(boton(el, 'Confirmar y enviar')).toBeUndefined();
    for (const x of [{ ...accion, vence: new Date(Date.now() - 1).toISOString() }, { ...accion, id: '', estado: 'imposible', filas: [{ ...accion.filas[0], impide: 'Ya tiene manifiesto' }] }]) {
      TestBed.resetTestingModule(); const c = conTarjetas([x]); await c.srv.preguntar('expide el viaje 2810'); c.f.detectChanges(); expect(boton(c.el, 'Confirmar y enviar')).toBeUndefined();
    }
  });

  it('las consultas de viajes concretos van al servidor y no a las cifras locales', () => {
    for (const q of ['muéstrame los manifiestos sin enviar de ayer', 'manifiestos pendientes de enviar', 'qué soportes internos hay pendientes de aprobar', 'el manifiesto pendiente de la placa SRX282', 'manifiestos pendientes del 28 de diciembre']) expect(vivoDe(quitarSaludo(q).resto), q).toBeNull();
  });
});
