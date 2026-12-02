import { Op } from 'sequelize';
import {
  Remitos,
  RemitoItems,
  ProductVariants,
  Products,
  ProductPresentations,
  PriceLists,
} from '../models/index.js';
import { calcularDisponiblePorItem } from './disponiblePrefacturacionService.js';
import { cotizarDetalle } from './pricingService.js';

// ============================================================================
// FACTURACIÓN POR ÍTEM — lógica compartida entre los controllers de facturas
// y prefacturas.
//
// Orden de operaciones para evitar deadlocks: TODO flujo de escritura
// bloquea los remito_items (SELECT ... FOR UPDATE) ANTES de leer saldos,
// precios o tocar prefacturas/facturas.
// ============================================================================

export class FacturacionError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'FacturacionError';
    this.status = status;
  }
}

const round4 = (valor) => Number(Number(valor).toFixed(4));

/**
 * Normaliza y valida el detalle de líneas de facturación/reserva.
 * @param {Array<{ remito_item_id: any, cantidad_base: any }>} lineas
 * @returns {Array<{ remito_item_id: number, cantidad_base: number }>}
 * @throws {FacturacionError} 400 ante ids repetidos/inválidos o cantidades no positivas
 */
export const normalizarLineas = (lineas) => {
  if (!Array.isArray(lineas) || lineas.length === 0) {
    throw new FacturacionError(400, 'Debe incluir al menos una línea en el detalle');
  }

  const vistos = new Set();
  return lineas.map((linea, i) => {
    const itemId = Number(linea?.remito_item_id);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) {
      throw new FacturacionError(400, `remito_item_id inválido en la línea ${i + 1}`);
    }
    if (vistos.has(itemId)) {
      throw new FacturacionError(400, `El ítem de remito ${itemId} está repetido en el detalle`);
    }
    vistos.add(itemId);

    const cantidad = round4(Number(linea?.cantidad_base));
    if (!Number.isFinite(cantidad) || cantidad <= 0) {
      throw new FacturacionError(400, `Cantidad inválida en la línea ${i + 1}`);
    }
    return { remito_item_id: itemId, cantidad_base: cantidad };
  });
};

/**
 * Estado derivado del encabezado de una prefactura según sus ítems:
 *  - hay ítems RESERVADA  → RESERVADA
 *  - si no, hay CONVERTIDA → CONVERTIDA
 *  - si no (o no hay ítems) → LIBERADA
 * (BORRADOR se mantiene solo mientras no tiene ítems; ver controllers.)
 */
export const deriveEstadoPrefactura = (items) => {
  if (!Array.isArray(items) || items.length === 0) return 'LIBERADA';
  if (items.some((i) => i.estado === 'RESERVADA')) return 'RESERVADA';
  if (items.some((i) => i.estado === 'CONVERTIDA')) return 'CONVERTIDA';
  return 'LIBERADA';
};

const incluirItemCompleto = [
  {
    model: Remitos,
    as: 'remito',
    attributes: ['id', 'remito_number', 'status', 'destination_client_id', 'destination_warehouse_id'],
  },
  {
    model: ProductVariants,
    as: 'variante',
    attributes: ['id', 'codigo'],
    include: [
      { model: Products, as: 'producto', attributes: ['id', 'nombre', 'tax_rate_id'] },
      {
        model: ProductPresentations,
        as: 'presentacion',
        attributes: ['id', 'nombre', 'cantidad_base'],
      },
    ],
  },
];

/**
 * Carga los ítems de remito pedidos CON LOCK FOR UPDATE (obligatorio
 * antes de leer saldos en un flujo de escritura), junto con su remito y
 * producto.
 *
 * @throws {FacturacionError} 404 si algún id no existe
 */
export const cargarItemsConLock = async (remitoItemIds, { transaction }) => {
  const ids = [...new Set(remitoItemIds)];
  const items = await RemitoItems.findAll({
    where: { id: { [Op.in]: ids } },
    include: incluirItemCompleto,
    lock: transaction.LOCK.UPDATE,
    transaction,
    order: [['id', 'ASC']],
  });

  const encontrados = new Set(items.map((i) => i.id));
  const faltantes = ids.filter((id) => !encontrados.has(id));
  if (faltantes.length > 0) {
    throw new FacturacionError(404, `Ítems de remito no encontrados: ${faltantes.join(', ')}`);
  }
  return items;
};

/**
 * Valida que los ítems sean facturables para el cliente: remito
 * COMPLETADO, no transferencia interna y del cliente indicado.
 * @throws {FacturacionError} 400
 */
export const validarItemsFacturables = (items, clienteId) => {
  for (const item of items) {
    const remito = item.remito;
    if (!remito) {
      throw new FacturacionError(404, `Remito del ítem ${item.id} no encontrado`);
    }
    const numero = remito.remito_number;
    if (remito.status !== 'COMPLETADO') {
      throw new FacturacionError(
        400,
        `El remito ${numero} debe estar completado para facturarlo (estado actual: ${remito.status})`,
      );
    }
    if (remito.destination_warehouse_id) {
      throw new FacturacionError(400, `El remito ${numero} es una transferencia interna y no se factura`);
    }
    if (Number(remito.destination_client_id) !== Number(clienteId)) {
      throw new FacturacionError(400, `El remito ${numero} pertenece a otro cliente`);
    }
  }
};

/**
 * Valida cada cantidad contra el disponible por ítem (despachado −
 * facturado − reservado − legado). Requiere que los ítems ya estén
 * lockeados por el caller.
 * @throws {FacturacionError} 400 si alguna cantidad supera el disponible
 */
export const validarCantidadesDisponibles = async (items, cantidadesPorItemId, { transaction } = {}) => {
  const saldos = await calcularDisponiblePorItem(items.map((i) => i.id), { transaction });
  for (const item of items) {
    const cantidad = cantidadesPorItemId[item.id];
    const disponible = saldos[item.id]?.disponible ?? 0;
    if (cantidad > disponible + 0.0001) {
      throw new FacturacionError(
        400,
        `El remito ${item.remito.remito_number} (ítem ${item.id}) tiene ${disponible} disponibles y se intentan facturar ${cantidad}`,
      );
    }
  }
  return saldos;
};

/**
 * Pipeline completo de preparación para escritura:
 *   lock de ítems → validaciones de remito → saldos → cotización.
 *
 * @param {{ clienteId: number, fecha: string, lineas: Array<object>, transaction: object }} params
 * @returns {Promise<{ lineas: Array<object>, items: Array<object>, saldos: object, cotizacion: object }>}
 * @throws {FacturacionError | PricingError}
 */
export const prepararFacturacionPorItem = async ({ clienteId, fecha, lineas, transaction }) => {
  const lineasNorm = normalizarLineas(lineas);
  const items = await cargarItemsConLock(lineasNorm.map((l) => l.remito_item_id), { transaction });
  validarItemsFacturables(items, clienteId);

  const cantidades = Object.fromEntries(lineasNorm.map((l) => [l.remito_item_id, l.cantidad_base]));
  const saldos = await validarCantidadesDisponibles(items, cantidades, { transaction });

  const cotizacion = await cotizarDetalle({
    clienteId,
    fecha,
    lineas: items.map((item) => ({
      remitoItemId: item.id,
      remitoId: item.remito_id,
      cantidadBase: cantidades[item.id],
      productVariantId: item.product_variant_id,
      descripcion: `${item.variante?.producto?.nombre ?? ''} ${item.variante?.presentacion?.nombre ?? ''}`.trim(),
    })),
    transaction,
  });

  return { lineas: lineasNorm, items, saldos, cotizacion };
};

/**
 * Cotización PREVIA (sin lock, sin escritura) para el modal de desglose.
 * Devuelve la cotización por línea + el disponible de cada ítem.
 *
 * @param {{ clienteId: number, fecha: string, lineas: Array<object> }} params
 */
export const cotizarParaPreview = async ({ clienteId, fecha, lineas }) => {
  const lineasNorm = normalizarLineas(lineas);
  const items = await RemitoItems.findAll({
    where: { id: { [Op.in]: lineasNorm.map((l) => l.remito_item_id) } },
    include: incluirItemCompleto,
    order: [['id', 'ASC']],
  });

  const encontrados = new Set(items.map((i) => i.id));
  const faltantes = lineasNorm.map((l) => l.remito_item_id).filter((id) => !encontrados.has(id));
  if (faltantes.length > 0) {
    throw new FacturacionError(404, `Ítems de remito no encontrados: ${faltantes.join(', ')}`);
  }

  for (const item of items) {
    if (Number(item.remito?.destination_client_id) !== Number(clienteId)) {
      throw new FacturacionError(400, `El remito ${item.remito?.remito_number} pertenece a otro cliente`);
    }
  }

  const cantidades = Object.fromEntries(lineasNorm.map((l) => [l.remito_item_id, l.cantidad_base]));
  const saldos = await calcularDisponiblePorItem(lineasNorm.map((l) => l.remito_item_id));

  const cotizacion = await cotizarDetalle({
    clienteId,
    fecha,
    lineas: items.map((item) => ({
      remitoItemId: item.id,
      remitoId: item.remito_id,
      remitoNumber: item.remito?.remito_number ?? null,
      remitoStatus: item.remito?.status ?? null,
      cantidadBase: cantidades[item.id],
      productVariantId: item.product_variant_id,
      descripcion: `${item.variante?.producto?.nombre ?? ''} ${item.variante?.presentacion?.nombre ?? ''}`.trim(),
    })),
  });

  const lineasConSaldo = cotizacion.lineas.map((linea) => ({
    ...linea,
    disponible: saldos[linea.remitoItemId]?.disponible ?? 0,
    estado_disponible: saldos[linea.remitoItemId]?.estado ?? null,
  }));

  return { ...cotizacion, lineas: lineasConSaldo };
};

/**
 * Monedas de las listas de precio usadas por un conjunto de filas con
 * price_list_id. Devuelve { [price_list_id]: moneda }.
 */
export const monedasPorLista = async (priceListIds, { transaction } = {}) => {
  const ids = [...new Set(priceListIds.filter((id) => id != null))];
  if (ids.length === 0) return {};
  const listas = await PriceLists.findAll({
    attributes: ['id', 'moneda'],
    where: { id: { [Op.in]: ids } },
    transaction,
  });
  return Object.fromEntries(listas.map((l) => [l.id, l.moneda]));
};
