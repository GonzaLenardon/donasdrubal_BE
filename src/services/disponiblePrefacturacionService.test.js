import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computarDisponible, ESTADOS_DISPONIBLE } from './disponiblePrefacturacionService.js';

test('disponible = despachado − facturado − reservado − legado', () => {
  const r = computarDisponible({ despachado: 300, facturado: 100, reservado: 50, legado: 20 });
  assert.equal(r.disponible, 130);
  assert.equal(r.estado, ESTADOS_DISPONIBLE.DISPONIBLE);
});

test('sin deducciones: disponible = despachado', () => {
  const r = computarDisponible({ despachado: 150, facturado: 0, reservado: 0, legado: 0 });
  assert.equal(r.disponible, 150);
  assert.equal(r.estado, ESTADOS_DISPONIBLE.DISPONIBLE);
});

test('se agota exactamente con facturado + reservado = despachado', () => {
  const r = computarDisponible({ despachado: 150, facturado: 100, reservado: 50, legado: 0 });
  assert.equal(r.disponible, 0);
  assert.equal(r.estado, ESTADOS_DISPONIBLE.AGOTADO);
});

test('nunca queda disponible negativo (se acota en 0)', () => {
  const r = computarDisponible({ despachado: 100, facturado: 90, reservado: 20, legado: 5 });
  assert.equal(r.disponible, 0);
  assert.equal(r.estado, ESTADOS_DISPONIBLE.AGOTADO);
});

test('valores null/undefined se tratan como 0', () => {
  const r = computarDisponible({ despachado: 80, facturado: null, reservado: undefined });
  assert.equal(r.disponible, 80);
  assert.equal(r.legado, 0);
  assert.equal(r.reservado, 0);
});

test('redondea el resultado a 4 decimales (precisión de decimal)', () => {
  const r = computarDisponible({ despachado: 100, facturado: 33.33333333, reservado: 0, legado: 0 });
  assert.equal(r.disponible, 66.6667);
});

test('acepta valores como string numérico (decimal de sequelize)', () => {
  const r = computarDisponible({ despachado: '150.0000', facturado: '50.0000' });
  assert.equal(r.disponible, 100);
  assert.equal(r.facturado, 50);
});

test('retorna los saldos originales en el resultado (para UI)', () => {
  const r = computarDisponible({ despachado: 300, facturado: 100, reservado: 50, legado: 20 });
  assert.deepEqual(
    { despachado: r.despachado, facturado: r.facturado, reservado: r.reservado, legado: r.legado },
    { despachado: 300, facturado: 100, reservado: 50, legado: 20 },
  );
});

test('entrada vacía no revienta', () => {
  const r = computarDisponible();
  assert.equal(r.disponible, 0);
  assert.equal(r.estado, ESTADOS_DISPONIBLE.AGOTADO);
});
