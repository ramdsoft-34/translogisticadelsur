// Fase 2 del plan RNDC: campos del cumplido (cargue, FOPAT, motivos) y revisión previa. No usa base de datos ni RNDC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { variablesCumplidoRemesa, variablesCumplidoManifiesto } from '../src/services/rndc/documentos.js';
import { revisarRemesa, revisarManifiesto, valoresCumplido } from '../src/services/rndc/validarCumplido.js';
import { validarVariables } from '../src/services/rndc/xml.js';

const empresa = { nit: '900111222', dv: '1', rndc: { aplicarFopat: true } };
const viaje = { pesoKg: 5000, remesa: { numero: 'R1' }, manifiesto: { numero: 'M1' } };
const f = (d, hora) => ({ fecha: new Date(`2026-12-${d}T00:00:00Z`), hora });
const tiempos = { llegadaCargue: f(25, '08:00'), entradaCargue: f(25, '9:00'), salidaCargue: f(25, '10:00'), llegada: f(25, '20:00'), entrada: f(25, '21:00'), salida: f(25, '22:00') };
const expedicion = new Date('2026-12-26T01:00:00Z');   // 8 p. m. del 25 en Colombia, ya 26 en UTC
const ctx = { ahora: new Date('2026-12-26T20:00:00Z') };
const doc = { fechaEntregaDocumentos: new Date('2026-12-26T00:00:00Z') };
const val = { flete: 1750000, neto: 1730750, anticipo: 700000, expedicion, ahora: ctx.ahora };

test('Remesa: lleva los seis tiempos, con la hora en dos dígitos, y pasa el diccionario', () => {
  const v = variablesCumplidoRemesa(empresa, viaje, tiempos); const m = new Map(v);
  assert.equal(m.get('FECHAENTRADACARGUE'), '25/12/2026'); assert.equal(m.get('HORAENTRADACARGUEREMESA'), '09:00');
  assert.equal(m.get('HORASALIDACARGUEREMESA'), '10:00'); assert.equal(m.get('HORAENTRADADESCARGUECUMPLIDO'), '21:00');
  assert.deepEqual(validarVariables(5, v), []);
  assert.match(validarVariables(5, variablesCumplidoRemesa(empresa, viaje, { ...tiempos, entradaCargue: undefined })).join(), /ENTRADACARGUE/);
});

test('Manifiesto: FOPAT del 0,1 % del nuevo valor a pagar; 0 si no aplica; ausente si la empresa no la usa', () => {
  const fopat = (d, valores = { flete: 1750000, fopatAplica: true }, e = empresa) => new Map(variablesCumplidoManifiesto(e, viaje, { ...doc, ...d }, valores)).get('RETENCIONFOPAT');
  assert.equal(fopat({}), '1750');            // igual que el cumplido real del viaje 2771
  assert.equal(fopat({ adicionalCargue: 50000, adicionalFlete: 100000, descuento: 200400 }), '1700');
  assert.equal(fopat({}, { flete: 1210000, fopatAplica: false }), '0');
  assert.equal(fopat({}, undefined, { nit: '1', rndc: {} }), undefined);
  assert.equal(valoresCumplido({ flete: 100, fopatAplica: true }, { descuento: 500 }).fopat, 0);
});

test('Manifiesto: motivos y consecuencia viajan solo cuando corresponden', () => {
  const m = (d) => new Map(variablesCumplidoManifiesto(empresa, viaje, { ...doc, ...d }, val));
  assert.equal(m({ motivoAdicional: 'R' }).get('MOTIVOVALORADICIONAL'), '');
  assert.equal(m({ adicionalFlete: 10, motivoAdicional: 'R' }).get('MOTIVOVALORADICIONAL'), 'R');
  assert.equal(m({ tipo: 'S', motivoSuspension: 'V', consecuencia: 'T' }).get('CONSECUENCIASUSPENSION'), 'T');
  assert.equal(m({ consecuencia: 'T' }).get('CONSECUENCIASUSPENSION'), '');
});

test('Revisión de la remesa', () => {
  assert.deepEqual(revisarRemesa(tiempos, ctx), []);
  assert.deepEqual(revisarRemesa({ entradaCargue: tiempos.entradaCargue, entrada: tiempos.entrada }, ctx), [], 'basta con las dos entradas');
  const con = (x) => revisarRemesa({ ...tiempos, ...x }, ctx).join(' | ');
  assert.match(con({ entradaCargue: undefined }), /CRE120/);
  assert.match(con({ llegada: f(25, '10:05') }), /CRE306/);
  assert.match(con({ salidaCargue: f(25, '08:30') }), /salida/);
  assert.match(con({ salida: f(27, '08:30') }), /futuro/);
  assert.equal(con({ cantidadEntregada: 9000 }), '', 'el RNDC acepta entregar más de lo cargado');
  assert.match(con({ tipo: 'S' }), /CRE360/);
  assert.match(revisarRemesa(tiempos, { ...ctx, km: 1200 }).join(), /km\/h/);
});

test('Revisión del manifiesto', () => {
  const r = (x) => revisarManifiesto({ ...doc, ...x }, val).join(' | ');
  assert.equal(r({}), '');
  assert.match(r({ adicionalFlete: 5 }), /CMA170/); assert.equal(r({ adicionalFlete: 5, motivoAdicional: 'O' }), '');
  assert.match(r({ descuento: 5 }), /CMA160/); assert.equal(r({ descuento: 5, motivoDescuento: 'F' }), '');
  assert.match(r({ tipo: 'S' }), /CMA060.*CMA150/); assert.equal(r({ tipo: 'S', motivoSuspension: 'A', consecuencia: 'F' }), '');
  assert.match(r({ sobreanticipo: 1100000 }), /negativo/);
  assert.match(r({ fechaEntregaDocumentos: new Date('2026-12-27T00:00:00Z') }), /CMA100/);
  assert.equal(r({ fechaEntregaDocumentos: new Date('2026-12-25T00:00:00Z') }), '');
  assert.match(r({ fechaEntregaDocumentos: new Date('2026-12-24T00:00:00Z') }), /CMA140/);
});
