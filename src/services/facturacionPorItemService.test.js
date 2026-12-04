import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FacturacionError,
  normalizarLineas,
  deriveEstadoPrefactura,
} from './facturacionPorItemService.js';

// ---------------------------------------------------------------------------
// FacturacionError
// ---------------------------------------------------------------------------

test('FacturacionError lleva status y nombre', () => {
  const e = new FacturacionError(409, 'en uso');
  assert.equal(e.status, 409);
  assert.equal(e.name, 'FacturacionError');
  assert.equal(e.message, 'en uso');
  assert.ok(e instanceof Error);
});

// ---------------------------------------------------------------------------
// normalizarLineas
// ---------------------------------------------------------------------------

test('normaliza ids y cantidades válidas', () => {
  const lineas = normalizarLineas([
    { remito_item_id: 11, cantidad_base: 150 },
    { remito_item_id: '12', cantidad_base: '25.5' },
  ]);
  assert.deepEqual(lineas, [
    { remito_item_id: 11, cantidad_base: 150 },
    { remito_item_id: 12, cantidad_base: 25.5 },
  ]);
});

test('rechaza detalle vacío o no-array', () => {
  assert.throws(() => normalizarLineas([]), (e) => e.status === 400);
  assert.throws(() => normalizarLineas(undefined), (e) => e.status === 400);
  assert.throws(() => normalizarLineas('x'), (e) => e.status === 400);
});

test('rechaza remito_item_id inválido', () => {
  for (const id of [null, 0, -3, 1.5, 'abc']) {
    assert.throws(
      () => normalizarLineas([{ remito_item_id: id, cantidad_base: 10 }]),
      (e) => e instanceof FacturacionError && e.status === 400,
      `id=${id}`,
    );
  }
});

test('rechaza ítems repetidos en el detalle', () => {
  assert.throws(
    () => normalizarLineas([
      { remito_item_id: 5, cantidad_base: 10 },
      { remito_item_id: 5, cantidad_base: 20 },
    ]),
    (e) => e.status === 400 && /repetido/.test(e.message),
  );
});

test('rechaza cantidades no positivas o no numéricas', () => {
  for (const q of [0, -1, 'x', null, undefined, NaN]) {
    assert.throws(
      () => normalizarLineas([{ remito_item_id: 1, cantidad_base: q }]),
      (e) => e.status === 400,
      `cantidad=${q}`,
    );
  }
});

test('redondea a 4 decimales (precisión decimal)', () => {
  const [l] = normalizarLineas([{ remito_item_id: 1, cantidad_base: 150.55555 }]);
  assert.equal(l.cantidad_base, 150.5556);
});

test('una cantidad menor que 0.0001 redondea a 0 y se rechaza', () => {
  assert.throws(
    () => normalizarLineas([{ remito_item_id: 1, cantidad_base: 0.00001 }]),
    (e) => e.status === 400,
  );
});

// ---------------------------------------------------------------------------
// deriveEstadoPrefactura
// ---------------------------------------------------------------------------

test('con ítems RESERVADA el encabezado queda RESERVADA', () => {
  assert.equal(
    deriveEstadoPrefactura([{ estado: 'RESERVADA' }, { estado: 'RESERVADA' }]),
    'RESERVADA',
  );
});

test('mezcla RESERVADA + CONVERTIDA gana RESERVADA (conversión parcial)', () => {
  assert.equal(
    deriveEstadoPrefactura([{ estado: 'CONVERTIDA' }, { estado: 'RESERVADA' }]),
    'RESERVADA',
  );
});

test('todos CONVERTIDA → CONVERTIDA (conversión total)', () => {
  assert.equal(
    deriveEstadoPrefactura([{ estado: 'CONVERTIDA' }, { estado: 'CONVERTIDA' }]),
    'CONVERTIDA',
  );
});

test('todos LIBERADA → LIBERADA', () => {
  assert.equal(
    deriveEstadoPrefactura([{ estado: 'LIBERADA' }, { estado: 'LIBERADA' }]),
    'LIBERADA',
  );
});

test('CONVERTIDA + LIBERADA → CONVERTIDA (algo se facturó)', () => {
  assert.equal(
    deriveEstadoPrefactura([{ estado: 'CONVERTIDA' }, { estado: 'LIBERADA' }]),
    'CONVERTIDA',
  );
});

test('sin ítems o entrada inválida → LIBERADA', () => {
  assert.equal(deriveEstadoPrefactura([]), 'LIBERADA');
  assert.equal(deriveEstadoPrefactura(null), 'LIBERADA');
  assert.equal(deriveEstadoPrefactura(undefined), 'LIBERADA');
});
