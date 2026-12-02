import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PricingError, redondear, calcularLinea, aplicarDescuento } from './pricingService.js';

// ---------------------------------------------------------------------------
// redondear
// ---------------------------------------------------------------------------
test('redondea a 2 decimales por defecto', () => {
  assert.equal(redondear(3.14159), 3.14);
  assert.equal(redondear(3.146), 3.15);
  assert.equal(redondear(18.5149), 18.51);
  assert.equal(redondear(18.5151), 18.52);
});

test('redondea a la cantidad de decimales indicada', () => {
  assert.equal(redondear(0.123456, 4), 0.1235);
  assert.equal(redondear(0.123456, 0), 0);
});

test('devuelve NaN para valores no numéricos', () => {
  assert.ok(Number.isNaN(redondear('abc')));
  assert.ok(Number.isNaN(redondear(undefined)));
});

// ---------------------------------------------------------------------------
// calcularLinea — caso feliz
// ---------------------------------------------------------------------------
test('calcula neto, IVA y total de una línea (150 L × 0,1234, IVA 21%)', () => {
  const linea = calcularLinea({ cantidadBase: 150, precioNeto: 0.1234, porcentajeIva: 21 });
  assert.equal(linea.neto, 18.51); // 150 × 0.1234 = 18.51
  assert.equal(linea.iva, 3.89); // 18.51 × 21% = 3.8911 → 3.89
  assert.equal(linea.total, 22.4); // 18.51 + 3.89
  assert.equal(linea.porcentaje_iva, 21);
});

test('acepta cantidades y precios como string (formato API)', () => {
  const linea = calcularLinea({ cantidadBase: '1000', precioNeto: '0.005', porcentajeIva: '21' });
  assert.equal(linea.neto, 5);
  assert.equal(linea.iva, 1.05);
  assert.equal(linea.total, 6.05);
});

test('alícuota 0 produce IVA 0 y total igual al neto', () => {
  const linea = calcularLinea({ cantidadBase: 40, precioNeto: 2.5, porcentajeIva: 0 });
  assert.equal(linea.neto, 100);
  assert.equal(linea.iva, 0);
  assert.equal(linea.total, 100);
});

test('fracciones de presentación permitidas (0,5 unidades)', () => {
  const linea = calcularLinea({ cantidadBase: 0.5, precioNeto: 100, porcentajeIva: 21 });
  assert.equal(linea.neto, 50);
  assert.equal(linea.iva, 10.5);
  assert.equal(linea.total, 60.5);
});

// ---------------------------------------------------------------------------
// calcularLinea — validaciones
// ---------------------------------------------------------------------------
test('cantidad 0 o negativa lanza CANTIDAD_INVALIDA', () => {
  assert.throws(
    () => calcularLinea({ cantidadBase: 0, precioNeto: 10, porcentajeIva: 21 }),
    (e) => e instanceof PricingError && e.code === 'CANTIDAD_INVALIDA',
  );
  assert.throws(
    () => calcularLinea({ cantidadBase: -5, precioNeto: 10, porcentajeIva: 21 }),
    (e) => e.code === 'CANTIDAD_INVALIDA',
  );
});

test('precio negativo lanza PRECIO_INVALIDO (precio 0 sí está permitido)', () => {
  assert.throws(
    () => calcularLinea({ cantidadBase: 10, precioNeto: -1, porcentajeIva: 21 }),
    (e) => e.code === 'PRECIO_INVALIDO',
  );
  const gratis = calcularLinea({ cantidadBase: 10, precioNeto: 0, porcentajeIva: 21 });
  assert.equal(gratis.total, 0);
});

test('alícuota negativa o inválida lanza ALICUOTA_INVALIDA', () => {
  assert.throws(
    () => calcularLinea({ cantidadBase: 10, precioNeto: 1, porcentajeIva: -21 }),
    (e) => e.code === 'ALICUOTA_INVALIDA',
  );
  assert.throws(
    () => calcularLinea({ cantidadBase: 10, precioNeto: 1, porcentajeIva: 'abc' }),
    (e) => e.code === 'ALICUOTA_INVALIDA',
  );
});

// ---------------------------------------------------------------------------
// PricingError
// ---------------------------------------------------------------------------
test('PricingError expone code y status (400 por defecto)', () => {
  const error = new PricingError('SIN_PRECIO_VIGENTE', 'sin precio', 404);
  assert.equal(error.name, 'PricingError');
  assert.equal(error.code, 'SIN_PRECIO_VIGENTE');
  assert.equal(error.status, 404);
  assert.ok(error instanceof Error);

  const porDefecto = new PricingError('X', 'y');
  assert.equal(porDefecto.status, 400);
});

// ---------------------------------------------------------------------------
// aplicarDescuento — descuento particular del cliente sobre la lista
// ---------------------------------------------------------------------------
test('sin descuento devuelve el precio de lista sin tocar', () => {
  const r = aplicarDescuento({ precioLista: 0.1234, descuentoTipo: null, descuentoValor: null });
  assert.equal(r.precio_neto, 0.1234);
  assert.equal(r.descuento_importe, 0);

  const vacio = aplicarDescuento({ precioLista: 100 });
  assert.equal(vacio.precio_neto, 100);
  assert.equal(vacio.descuento_importe, 0);
});

test('PERCENTAGE aplica sobre el precio de lista (ej. 100 − 10% = 90)', () => {
  const r = aplicarDescuento({ precioLista: 100, descuentoTipo: 'PERCENTAGE', descuentoValor: 10 });
  assert.equal(r.precio_neto, 90);
  assert.equal(r.descuento_importe, 10);
});

test('PERCENTAGE redondea el precio final a 4 decimales', () => {
  // 0.1234 × 0.95 = 0.11723 → 0.1172
  const r = aplicarDescuento({ precioLista: 0.1234, descuentoTipo: 'PERCENTAGE', descuentoValor: 5 });
  assert.equal(r.precio_neto, 0.1172);
  assert.equal(r.descuento_importe, 0.0062); // 0.1234 − 0.1172
});

test('PERCENTAGE 100% deja el precio en 0', () => {
  const r = aplicarDescuento({ precioLista: 55.55, descuentoTipo: 'PERCENTAGE', descuentoValor: 100 });
  assert.equal(r.precio_neto, 0);
  assert.equal(r.descuento_importe, 55.55);
});

test('FIXED resta el monto por unidad base (0.50 sobre 0.1234 → 0)', () => {
  // Limitado a 0: el descuento fijo supera el precio de lista.
  const r = aplicarDescuento({ precioLista: 0.1234, descuentoTipo: 'FIXED', descuentoValor: 0.5 });
  assert.equal(r.precio_neto, 0);
  assert.equal(r.descuento_importe, 0.1234); // todo el precio de lista
});

test('FIXED resta el monto cuando alcanza (100 − 25 = 75)', () => {
  const r = aplicarDescuento({ precioLista: 100, descuentoTipo: 'FIXED', descuentoValor: 25 });
  assert.equal(r.precio_neto, 75);
  assert.equal(r.descuento_importe, 25);
});

test('tipo desconocido o valor inválido lanza DESCUENTO_INVALIDO', () => {
  assert.throws(
    () => aplicarDescuento({ precioLista: 100, descuentoTipo: 'BOGUS', descuentoValor: 10 }),
    (e) => e.code === 'DESCUENTO_INVALIDO',
  );
  assert.throws(
    () => aplicarDescuento({ precioLista: 100, descuentoTipo: 'PERCENTAGE', descuentoValor: 0 }),
    (e) => e.code === 'DESCUENTO_INVALIDO',
  );
  assert.throws(
    () => aplicarDescuento({ precioLista: 100, descuentoTipo: 'PERCENTAGE', descuentoValor: -5 }),
    (e) => e.code === 'DESCUENTO_INVALIDO',
  );
  assert.throws(
    () => aplicarDescuento({ precioLista: 100, descuentoTipo: 'PERCENTAGE', descuentoValor: 150 }),
    (e) => e.code === 'DESCUENTO_INVALIDO',
  );
});

test('precio de lista inválido lanza PRECIO_INVALIDO', () => {
  assert.throws(
    () => aplicarDescuento({ precioLista: 'abc', descuentoTipo: null }),
    (e) => e.code === 'PRECIO_INVALIDO',
  );
  assert.throws(
    () => aplicarDescuento({ precioLista: -1, descuentoTipo: null }),
    (e) => e.code === 'PRECIO_INVALIDO',
  );
});
