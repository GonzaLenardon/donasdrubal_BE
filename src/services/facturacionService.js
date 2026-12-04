import { Op, fn, col } from 'sequelize';
import { Facturas, FacturaItems, PrefacturaItems, RemitoItems } from '../models/index.js';

// ============================================================================
// FACTURACIÓN — lógica de cálculo compartida entre el controller de facturas
// y el controller de remitos (estado de facturación de cada remito).
// ============================================================================

/**
 * Estado de facturación DERIVADO de un remito (no es una columna nueva):
 *  - NO_FACTURADO: no tiene ninguna cantidad facturada
 *  - PARCIAL:      facturó parte del total (ej. 100 L de 300 L)
 *  - FACTURADO:    cubrió el total remitido
 */
export const calcularEstadoFacturacion = (total, facturado) => {
  const totalNum = parseFloat(total) || 0;
  const facturadoNum = parseFloat(facturado) || 0;
  if (facturadoNum <= 0) return 'NO_FACTURADO';
  if (facturadoNum >= totalNum) return 'FACTURADO';
  return 'PARCIAL';
};

/**
 * Suma de cantidades facturadas por remito, considerando solo facturas
 * no anuladas. Devuelve { [remito_id]: total }.
 * Lee de factura_items (reemplaza a remito_facturas); suma todas las
 * líneas de la factura agrupadas por remito, tanto las filas legado
 * (remito_item_id NULL) como las futuras por ítem.
 * Acepta `transaction` para usar dentro de transacciones con lock.
 */
export const sumarFacturadoPorRemito = async (remitoIds, { transaction } = {}) => {
  const resultado = {};
  if (!Array.isArray(remitoIds) || remitoIds.length === 0) return resultado;

  const filas = await FacturaItems.findAll({
    attributes: ['remito_id', [fn('SUM', col('cantidad_base')), 'total']],
    include: [
      {
        model: Facturas,
        as: 'factura',
        attributes: [],
        where: { estado: { [Op.ne]: 'ANULADA' } },
        required: true,
      },
    ],
    where: { remito_id: { [Op.in]: remitoIds } },
    group: ['remito_id'],
    raw: true,
    transaction,
  });

  for (const fila of filas) {
    resultado[fila.remito_id] = parseFloat(fila.total) || 0;
  }
  return resultado;
};

/**
 * Total remitido por remito (suma de quantity_dispatched de sus ítems,
 * en unidades base / litros). Devuelve { [remito_id]: total }.
 */
export const sumarTotalRemitos = async (remitoIds, { transaction } = {}) => {
  const resultado = {};
  if (!Array.isArray(remitoIds) || remitoIds.length === 0) return resultado;

  const filas = await RemitoItems.findAll({
    attributes: ['remito_id', [fn('SUM', col('quantity_dispatched')), 'total']],
    where: { remito_id: { [Op.in]: remitoIds } },
    group: ['remito_id'],
    raw: true,
    transaction,
  });

  for (const fila of filas) {
    resultado[fila.remito_id] = parseFloat(fila.total) || 0;
  }
  return resultado;
};

/**
 * Cantidades RESERVADAS por prefactura (ítems en estado RESERVADA) agrupadas
 * por remito. Devuelve { [remito_id]: { total, detalle: [{prefactura_id, cantidad}] } }.
 * La reserva vive en el remito_item; el remito_id se obtiene vía itemRemito.
 */
export const sumarReservadoPorRemito = async (remitoIds, { transaction } = {}) => {
  const resultado = {};
  if (!Array.isArray(remitoIds) || remitoIds.length === 0) return resultado;

  const filas = await PrefacturaItems.findAll({
    attributes: [
      [col('itemRemito.remito_id'), 'remito_id'],
      'prefactura_id',
      [fn('SUM', col('cantidad_base')), 'total'],
    ],
    include: [
      {
        model: RemitoItems,
        as: 'itemRemito',
        attributes: [],
        where: { remito_id: { [Op.in]: remitoIds } },
        required: true,
      },
    ],
    where: { estado: 'RESERVADA' },
    group: ['itemRemito.remito_id', 'prefactura_id'],
    raw: true,
    transaction,
  });

  for (const fila of filas) {
    const remitoId = fila.remito_id;
    const cantidad = parseFloat(fila.total) || 0;
    if (!resultado[remitoId]) resultado[remitoId] = { total: 0, detalle: [] };
    resultado[remitoId].total += cantidad;
    if (cantidad > 0) {
      resultado[remitoId].detalle.push({
        prefactura_id: fila.prefactura_id,
        cantidad,
      });
    }
  }
  return resultado;
};

/**
 * Calcula total, facturado, reservado, saldo y estado de facturación para una
 * lista de remitos, en una sola pasada. Devuelve
 * { [remito_id]: { total, facturado, reservado, prefacturas_reserva, saldo, disponible_real, estado } }.
 */
export const calcularSaldosFacturacion = async (remitoIds, { transaction } = {}) => {
  const ids = Array.isArray(remitoIds) ? [...new Set(remitoIds)] : [];
  const [totales, facturados, reservas] = await Promise.all([
    sumarTotalRemitos(ids, { transaction }),
    sumarFacturadoPorRemito(ids, { transaction }),
    sumarReservadoPorRemito(ids, { transaction }),
  ]);

  const saldos = {};
  for (const id of ids) {
    const total = totales[id] || 0;
    const facturado = facturados[id] || 0;
    const reserva = reservas[id] || { total: 0, detalle: [] };
    const saldo = Math.max(total - facturado, 0);
    saldos[id] = {
      total,
      facturado,
      reservado: reserva.total,
      prefacturas_reserva: reserva.detalle,
      saldo,
      disponible_real: Math.max(saldo - reserva.total, 0),
      estado: calcularEstadoFacturacion(total, facturado),
    };
  }
  return saldos;
};
