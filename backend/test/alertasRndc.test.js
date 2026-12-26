// Fase 3 del plan RNDC: días hábiles, cortes y colores del semáforo. No usa base de datos ni RNDC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { corteHabiles, diasHabilesDesde, filtroPlazo, semaforo } from '../src/services/alertasRndc.js';

const co = (dia, hora = '12:00') => new Date(`${dia}T${hora}:00-05:00`);

test('Días hábiles: no cuenta sábados, domingos ni festivos, y usa el día de Colombia', () => {
  assert.equal(diasHabilesDesde(co('2026-12-14'), co('2026-12-14')), 0);
  assert.equal(diasHabilesDesde(co('2026-12-14'), co('2026-12-21')), 5);
  assert.equal(diasHabilesDesde(co('2026-12-18'), co('2026-12-28')), 5);   // salta el 25 de diciembre
  assert.equal(diasHabilesDesde(co('2026-12-04'), co('2026-12-09')), 2);   // salta el 8 de diciembre
  assert.equal(diasHabilesDesde(co('2026-11-13'), co('2026-11-17')), 1);   // lunes 16 de noviembre festivo
  assert.equal(diasHabilesDesde(co('2026-12-29'), co('2027-01-05')), 4);   // cambio de año y Año Nuevo
  assert.equal(diasHabilesDesde(co('2026-12-14', '23:30'), co('2026-12-15', '00:10')), 1);   // las 11:30 p. m. siguen siendo el 14
});

test('Los cortes de la consulta dan lo mismo que contar los días uno a uno', () => {
  for (let i = 0; i < 400; i += 1) {
    const ahora = new Date(co('2026-01-01', '15:00').getTime() + i * 86400000);
    for (const n of [3, 5]) {
      const c = corteHabiles(n, ahora);
      assert.ok(diasHabilesDesde(c, ahora) <= n, `${ahora.toISOString()} n=${n}`);
      assert.ok(diasHabilesDesde(new Date(c.getTime() - 1), ahora) > n, `${ahora.toISOString()} n=${n}`);
    }
  }
});

test('Vencidos: más de 5 días hábiles; por vencer: días 4 y 5; sin cruzarse', () => {
  const ahora = co('2026-12-21'); const v = filtroPlazo('vencidos', ahora)['manifiesto.fecha']; const p = filtroPlazo('porVencer', ahora)['manifiesto.fecha'];
  const de = (d) => { const f = co(d); return f < v.$lt ? 'vencido' : f >= p.$gte && f < p.$lt ? 'porVencer' : 'al día'; };
  assert.deepEqual(['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16'].map(de), ['vencido', 'vencido', 'porVencer', 'porVencer', 'al día']);
  assert.equal(filtroPlazo('otro'), null);
});

test('Semáforo: 20 % hacia abajo y colores en 12 % y 17 %', () => {
  assert.deepEqual(semaforo(400, 8), { porcentaje: 2, cupo: 80, limite: 20, nivel: 'verde' });
  assert.equal(semaforo(404, 0).cupo, 80);
  assert.deepEqual([119, 120, 169, 170, 250].map((n) => semaforo(1000, n).nivel), ['verde', 'amarillo', 'amarillo', 'rojo', 'rojo']);
  assert.deepEqual([semaforo(0, 0).nivel, semaforo(0, 1).nivel], ['verde', 'rojo']);
});
