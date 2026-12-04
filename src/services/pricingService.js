import { Op } from 'sequelize';
import {
  Clientes,
  PriceLists,
  PriceListItems,
  ProductVariants,
  Products,
  ProductPresentations,
  TaxRates,
  CustomerProductDiscounts,
} from '../models/index.js';

// ============================================================================
// PRICING — resolución de precios por lista de precios del cliente y cálculo
// de líneas (neto + IVA + total) para prefacturas y facturación.
//
// Reglas de negocio (definidas con el cliente):
//  - Precio por VARIANTE (producto + presentación), en UNIDAD BASE (litro/kg).
//  - Moneda única por lista (USD). Precios NETOS; el IVA se agrega aparte.
//  - Vigencia por FECHA (valid_from <= fecha <= valid_to, valid_to opcional).
//    La elección entre rangos superpuestos (si los hubiera) es el valid_from
//    más reciente; la no superposición se valida al guardar el precio.
//  - DESCUENTO PARTICULAR DEL CLIENTE (customer_product_discounts): por
//    PRODUCTO (alcanza a todas sus variantes), vigente por fecha. Se aplica
//    SOBRE el precio de lista: PERCENTAGE = lista × (1 − valor/100);
//    FIXED = max(lista − valor, 0) por unidad base. Si hay más de uno
//    vigente gana el valid_from más reciente. Sin promociones (decisión
//    vigente), por lo que no hay aplicación sucesiva.
//  - Redondeo por LÍNEA a 2 decimales: neto = redondear(cantidad × precio);
//    iva = redondear(neto × alícuota / 100); total = neto + iva.
//    El precio unitario (con descuento) se redondea a 4 decimales.
//  - Errores explícitos: cliente sin lista, variante sin precio vigente,
//    producto sin alícuota. Nunca se cotiza con precio 0 implícito.
// ============================================================================

/** Error de negocio del motor de precios. `code` permite manejarlo en la UI. */
export class PricingError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'PricingError';
    this.code = code;
    this.status = status;
  }
}

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Redondeo comercial a N decimales (2 por defecto). */
export const redondear = (valor, decimales = 2) => {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return NaN;
  return Number(numero.toFixed(decimales));
};

/**
 * Cálculo puro de una línea de facturación.
 * @param {{ cantidadBase: number, precioNeto: number, porcentajeIva: number }} linea
 * @returns {{ neto: number, iva: number, total: number, porcentaje_iva: number }}
 */
export const calcularLinea = ({ cantidadBase, precioNeto, porcentajeIva }) => {
  const cantidad = Number(cantidadBase);
  const precio = Number(precioNeto);
  const pct = Number(porcentajeIva);

  if (!Number.isFinite(cantidad) || cantidad <= 0) {
    throw new PricingError('CANTIDAD_INVALIDA', 'La cantidad debe ser un número mayor a 0');
  }
  if (!Number.isFinite(precio) || precio < 0) {
    throw new PricingError('PRECIO_INVALIDO', 'El precio neto debe ser un número mayor o igual a 0');
  }
  if (!Number.isFinite(pct) || pct < 0) {
    throw new PricingError('ALICUOTA_INVALIDA', 'La alícuota de IVA debe ser un número mayor o igual a 0');
  }

  const neto = redondear(cantidad * precio);
  const iva = redondear((neto * pct) / 100);
  const total = redondear(neto + iva);

  return { neto, iva, total, porcentaje_iva: pct };
};

const validarFecha = (fecha) => {
  if (typeof fecha !== 'string' || !FECHA_RE.test(fecha)) {
    throw new PricingError('FECHA_INVALIDA', 'La fecha debe tener formato YYYY-MM-DD');
  }
};

/**
 * Aplica el descuento particular del cliente sobre el precio de lista.
 * Cálculo puro (sin IVA): el IVA siempre se calcula sobre el precio final.
 *
 *  - PERCENTAGE: final = lista × (1 − valor/100), valor en 0..100.
 *  - FIXED:      final = max(lista − valor, 0), valor por UNIDAD BASE
 *                en la moneda de la lista (limitado a 0 si lo supera).
 *  - Sin descuento: se devuelve el precio de lista sin tocar.
 *
 * @param {{ precioLista: number, descuentoTipo?: string|null, descuentoValor?: number|null }} params
 * @returns {{ precio_neto: number, descuento_importe: number }}
 * @throws {PricingError} PRECIO_INVALIDO / DESCUENTO_INVALIDO
 */
export const aplicarDescuento = ({ precioLista, descuentoTipo, descuentoValor } = {}) => {
  const lista = Number(precioLista);
  if (!Number.isFinite(lista) || lista < 0) {
    throw new PricingError('PRECIO_INVALIDO', 'El precio de lista debe ser un número mayor o igual a 0');
  }

  const sinDescuento = { precio_neto: redondear(lista, 4), descuento_importe: 0 };
  if (descuentoTipo == null || descuentoTipo === '') return sinDescuento;

  const valor = Number(descuentoValor);
  if (!Number.isFinite(valor) || valor <= 0) {
    throw new PricingError(
      'DESCUENTO_INVALIDO',
      `Valor de descuento inválido (${descuentoValor ?? 'vacío'}) para el tipo ${descuentoTipo}`,
    );
  }

  let final;
  if (descuentoTipo === 'PERCENTAGE') {
    if (valor > 100) {
      throw new PricingError('DESCUENTO_INVALIDO', `Descuento porcentual fuera de rango (${valor}%)`);
    }
    final = redondear(lista * (1 - valor / 100), 4);
  } else if (descuentoTipo === 'FIXED') {
    final = redondear(Math.max(lista - valor, 0), 4);
  } else {
    throw new PricingError('DESCUENTO_INVALIDO', `Tipo de descuento desconocido: ${descuentoTipo}`);
  }

  return { precio_neto: final, descuento_importe: redondear(lista - final, 4) };
};

/**
 * Resuelve el precio vigente de una variante para un cliente en una fecha.
 *
 * @param {{ clienteId: number, productVariantId: number, fecha: string, transaction?: import('sequelize').Transaction }} params
 * @returns {Promise<object>} snapshot para cotizar: lista, precio, moneda, alícuota y datos de presentación.
 * @throws {PricingError} CLIENTE_NO_ENCONTRADO / CLIENTE_SIN_LISTA /
 *   LISTA_NO_DISPONIBLE / VARIANTE_NO_ENCONTRADA / PRODUCTO_SIN_ALICUOTA /
 *   ALICUOTA_NO_DISPONIBLE / SIN_PRECIO_VIGENTE / FECHA_INVALIDA
 */
export const resolverPrecio = async ({ clienteId, productVariantId, fecha, transaction } = {}) => {
  validarFecha(fecha);

  const clienteIdNum = Number(clienteId);
  const varianteIdNum = Number(productVariantId);
  if (!Number.isSafeInteger(clienteIdNum) || clienteIdNum <= 0) {
    throw new PricingError('CLIENTE_INVALIDO', 'clienteId inválido');
  }
  if (!Number.isSafeInteger(varianteIdNum) || varianteIdNum <= 0) {
    throw new PricingError('VARIANTE_INVALIDA', 'productVariantId inválido');
  }

  const cliente = await Clientes.findByPk(clienteIdNum, {
    attributes: ['id', 'razon_social', 'price_list_id'],
    transaction,
  });
  if (!cliente) {
    throw new PricingError('CLIENTE_NO_ENCONTRADO', `Cliente #${clienteIdNum} no encontrado`, 404);
  }
  if (!cliente.price_list_id) {
    throw new PricingError(
      'CLIENTE_SIN_LISTA',
      `El cliente "${cliente.razon_social}" no tiene lista de precios asignada`,
    );
  }

  const lista = await PriceLists.findByPk(cliente.price_list_id, { transaction });
  if (!lista || !lista.activo) {
    throw new PricingError(
      'LISTA_NO_DISPONIBLE',
      `La lista de precios #${cliente.price_list_id} del cliente "${cliente.razon_social}" no está disponible`,
    );
  }

  const variante = await ProductVariants.findByPk(varianteIdNum, {
    include: [
      { model: Products, as: 'producto', attributes: ['id', 'nombre', 'tax_rate_id'] },
      { model: ProductPresentations, as: 'presentacion', attributes: ['id', 'nombre', 'cantidad_base'] },
    ],
    transaction,
  });
  if (!variante) {
    throw new PricingError('VARIANTE_NO_ENCONTRADA', `Variante #${varianteIdNum} no encontrada`, 404);
  }

  const producto = variante.producto;
  if (!producto?.tax_rate_id) {
    throw new PricingError(
      'PRODUCTO_SIN_ALICUOTA',
      `El producto "${producto?.nombre ?? `#${variante.product_id}`}" no tiene alícuota de impuestos asignada`,
    );
  }

  const tasa = await TaxRates.findByPk(producto.tax_rate_id, { transaction });
  if (!tasa || !tasa.activo) {
    throw new PricingError(
      'ALICUOTA_NO_DISPONIBLE',
      `La alícuota de impuestos #${producto.tax_rate_id} del producto "${producto.nombre}" no está disponible`,
    );
  }

  const precio = await PriceListItems.findOne({
    where: {
      price_list_id: lista.id,
      product_variant_id: varianteIdNum,
      activo: true,
      valid_from: { [Op.lte]: fecha },
      [Op.or]: [{ valid_to: null }, { valid_to: { [Op.gte]: fecha } }],
    },
    order: [['valid_from', 'DESC']],
    transaction,
  });
  if (!precio) {
    throw new PricingError(
      'SIN_PRECIO_VIGENTE',
      `El producto "${producto.nombre}" (${variante.presentacion?.nombre ?? 'sin presentación'}) no tiene precio vigente el ${fecha} en la lista "${lista.nombre}"`,
      404,
    );
  }

  // Descuento particular vigente del cliente sobre el PRODUCTO (alcanza
  // a todas sus variantes). Si hubiera más de uno, gana el más reciente.
  const descuento = await CustomerProductDiscounts.findOne({
    where: {
      customer_id: clienteIdNum,
      product_id: producto.id,
      is_active: true,
      valid_from: { [Op.lte]: fecha },
      [Op.or]: [{ valid_to: null }, { valid_to: { [Op.gte]: fecha } }],
    },
    order: [['valid_from', 'DESC']],
    transaction,
  });

  const precioLista = Number(precio.precio_neto);
  const aplicado = aplicarDescuento({
    precioLista,
    descuentoTipo: descuento?.discount_type ?? null,
    descuentoValor: descuento?.discount_value ?? null,
  });

  return {
    price_list_id: lista.id,
    price_list_nombre: lista.nombre,
    moneda: lista.moneda,
    precio_lista: precioLista,
    precio_neto: aplicado.precio_neto,
    descuento_tipo: descuento?.discount_type ?? null,
    descuento_valor: descuento ? Number(descuento.discount_value) : null,
    descuento_importe: aplicado.descuento_importe,
    porcentaje_iva: Number(tasa.porcentaje),
    tax_rate_id: tasa.id,
    tax_rate_nombre: tasa.nombre,
    product_variant_id: variante.id,
    product_id: producto.id,
    product_nombre: producto.nombre,
    presentacion_id: variante.presentacion?.id ?? null,
    presentacion_nombre: variante.presentacion?.nombre ?? null,
    presentacion_cantidad_base: variante.presentacion?.cantidad_base != null
      ? Number(variante.presentacion.cantidad_base)
      : null,
    vigente_desde: precio.valid_from,
    vigente_hasta: precio.valid_to,
  };
};

/**
 * Cotiza un detalle completo (1..N líneas) para un cliente y fecha.
 * Si alguna línea no puede resolverse, falla con TODOS los problemas
 * (nunca cotiza parcialmente en silencio).
 *
 * Cada línea de entrada puede traer referencias (`remitoItemId`,
 * `remitoId`, `descripcion`) que se devuelven sin tocar, para que la
 * capa de prefactura/factura las use como snapshot.
 *
 * @param {{ clienteId: number, fecha: string, lineas: Array<object>, transaction?: object }} params
 * @returns {Promise<{ moneda: string, lineas: Array<object>, total_neto: number, total_iva: number, total: number }>}
 * @throws {PricingError} DETALLE_VACIO / DETALLE_NO_COTIZABLE (con `.detalles`)
 */
export const cotizarDetalle = async ({ clienteId, fecha, lineas, transaction } = {}) => {
  if (!Array.isArray(lineas) || lineas.length === 0) {
    throw new PricingError('DETALLE_VACIO', 'Debe haber al menos una línea para cotizar');
  }

  const problemas = [];
  const lineasCotizadas = [];
  let moneda = null;

  for (let i = 0; i < lineas.length; i += 1) {
    const linea = lineas[i] ?? {};
    try {
      const precio = await resolverPrecio({
        clienteId,
        productVariantId: linea.productVariantId ?? linea.product_variant_id,
        fecha,
        transaction,
      });
      const calculo = calcularLinea({
        cantidadBase: linea.cantidadBase ?? linea.cantidad_base,
        precioNeto: precio.precio_neto,
        porcentajeIva: precio.porcentaje_iva,
      });

      if (moneda && moneda !== precio.moneda) {
        throw new PricingError(
          'MONEDA_INCONSISTENTE',
          `Moneda mixta en el detalle: ${moneda} y ${precio.moneda}`,
        );
      }
      moneda = precio.moneda;

      lineasCotizadas.push({
        ...linea,
        ...precio,
        ...calculo,
      });
    } catch (error) {
      if (!(error instanceof PricingError)) throw error;
      problemas.push({
        linea: i + 1,
        productVariantId: linea.productVariantId ?? linea.product_variant_id ?? null,
        code: error.code,
        message: error.message,
      });
    }
  }

  if (problemas.length > 0) {
    const detalle = problemas
      .map((p) => `línea ${p.linea} (variante ${p.productVariantId ?? '?'}): ${p.message}`)
      .join('; ');
    const error = new PricingError(
      'DETALLE_NO_COTIZABLE',
      `No se pudo cotizar el detalle — ${detalle}`,
      400,
    );
    error.detalles = problemas;
    throw error;
  }

  const total_neto = redondear(lineasCotizadas.reduce((acc, l) => acc + l.neto, 0));
  const total_iva = redondear(lineasCotizadas.reduce((acc, l) => acc + l.iva, 0));
  const total = redondear(lineasCotizadas.reduce((acc, l) => acc + l.total, 0));

  return { moneda, lineas: lineasCotizadas, total_neto, total_iva, total };
};
