// Datos de un tercero traídos del RNDC: licencia, fechas y el «0» que el RNDC responde cuando no tiene el dato (sin base de datos)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.JWT_SECRET ||= crypto.randomBytes(32).toString('hex');
const { licenciaRndc, licenciaQueQueda, fechaRndc, conservarContacto } = await import('../src/services/rndc/operaciones.js');
const dia = (f) => f.toISOString().slice(0, 10);

test('RNDC: fechas dd/mm/aaaa (con o sin hora) y aaaa/mm/dd', () => {
  assert.equal(dia(fechaRndc('9/07/2027')), '2027-07-09');
  assert.equal(dia(fechaRndc('15/03/2029 12:00:00 a.m.')), '2029-03-15');
  assert.equal(dia(fechaRndc('2029/03/15')), '2029-03-15');
  assert.equal(dia(fechaRndc('2029-03-15T00:00:00')), '2029-03-15');
  assert.equal(fechaRndc(''), null);
  assert.equal(fechaRndc('0'), null);
});

test('RNDC: licencia de un registro; «0» o vacío es que ese registro no la tiene', () => {
  assert.deepEqual(licenciaRndc({ numlicenciaconduccion: '89008471', codcategorialicenciaconduccion: 'C2', fechavencimientolicencia: '1/02/2028' }),
    { numero: '89008471', categoria: 'C2', vence: new Date(Date.UTC(2028, 1, 1)) });
  assert.equal(licenciaRndc({ numlicenciaconduccion: '0', codcategorialicenciaconduccion: '0' }), null);
  assert.equal(licenciaRndc({ numlicenciaconduccion: '' }), null);
  assert.equal(licenciaRndc({}), null, 'sin el campo en la respuesta');
});

test('RNDC: la licencia guardada no se borra ni se cambia por una que vence antes', () => {
  const guardada = { numero: '123', categoria: 'C3', vence: new Date(Date.UTC(2030, 0, 1)) };
  assert.equal(licenciaQueQueda(guardada, null), null, 'registro sin licencia: se conserva');
  assert.equal(licenciaQueQueda({ numero: '' }, null), undefined, 'nada que poner');
  assert.equal(licenciaQueQueda(guardada, { numero: '123', categoria: 'C2', vence: new Date(Date.UTC(2024, 0, 1)) }), null, 'registro antiguo');
  const nueva = { numero: '123', categoria: 'C3', vence: new Date(Date.UTC(2032, 0, 1)) };
  assert.deepEqual(licenciaQueQueda(guardada, nueva), nueva, 'renovación');
  assert.deepEqual(licenciaQueQueda({ numero: '' }, nueva), nueva, 'conductor sin licencia');
  assert.deepEqual(licenciaQueQueda(guardada, { numero: '123', categoria: '', vence: null }), null, 'sin vencimiento no reemplaza una con vencimiento');
  assert.deepEqual(licenciaQueQueda({ numero: '123', categoria: 'C1' }, { numero: '123', categoria: '', vence: nueva.vence }),
    { numero: '123', categoria: 'C1', vence: nueva.vence }, 'sin categoría en el RNDC se deja la guardada');
});

test('RNDC: el «0» guardado como celular o teléfono se quita al volver a traer el tercero', () => {
  assert.deepEqual(conservarContacto({ celular: '0', telefono: '0' }, { celular: '0', telefono: '0' }), { celular: '', telefono: '' });
  assert.equal(conservarContacto({ celular: '3001234567' }, { celular: '0' }).celular, '3001234567');
  assert.equal(conservarContacto({ celular: '0' }, { celular: '3109876543' }).celular, '3109876543', 'el de la plataforma manda');
  assert.equal(conservarContacto({ telefono: '' }, { telefono: '7234567' }).telefono, '7234567');
});
