import { test } from 'node:test';
import assert from 'node:assert/strict';
const { lineaLiquidacion } = await import('../src/services/calculos.js');
const { lineaCobradoPagado, sumar, porcentaje } = await import('../src/services/gestion/cobradoPagado.js');

const tarifa = { tarifaCliente: 930000, fleteConductor: 830000, tarifaAuxiliar: 100000, auxiliarPagado: 80000 };
const viaje = { cantidad: 1, conAuxiliar: true, diasAuxiliar: 1, flete: 830000, destino: 'San Joaquin' };
const linea = (v, veh, t = tarifa) => lineaCobradoPagado(v, lineaLiquidacion(v, t), veh);

test('cobrado contra pagado: flete y auxiliar, menos el 1 % de lo cobrado', () => {
  const x = linea(viaje, { pbv: 7500 });
  assert.equal(x.cobrado, 1030000); assert.equal(x.retefuente, 10300); assert.equal(x.fopat, 0);
  assert.equal(x.queda, 100000 + 20000 - 10300);
  assert.equal(porcentaje(x).toFixed(4), '0.1065');   // 109.700 de 1.030.000
});

test('el FOPAT se resta solo si el vehículo lo aplica (por PBV o porque el RNDC lo exigió)', () => {
  for (const veh of [{ pbv: 17000 }, { pbv: 7500, aplicaFopat: true }]) {
    const x = linea(viaje, veh);
    assert.equal(x.fopat, 1030); assert.equal(x.queda, 120000 - 10300 - 1030);
  }
  assert.equal(linea(viaje, undefined).fopat, 0);
});

test('se paga el flete del viaje, no el de la tarifa; lo que no se factura queda sin cobro', () => {
  assert.equal(linea({ ...viaje, flete: 900000 }, null).fletePagado, 900000);
  const x = linea({ ...viaje, observaciones: '[NO FACTURAR]' }, null);
  assert.equal(porcentaje(x), null);
  assert.equal(x.cobrado, 0); assert.equal(x.retefuente, 0); assert.equal(x.queda, -910000);
  const t = sumar([linea(viaje, null), x]);
  assert.equal(t.viajes, 2); assert.equal(t.queda, 109700 - 910000);
});
