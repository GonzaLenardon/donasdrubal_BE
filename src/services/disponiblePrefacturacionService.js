import { fn, col, Op } from 'sequelize';
import { RemitoItems, FacturaItems, Facturas, PrefacturaItems } from '../models/index.js';

// ============================================================================
// DISPONIBLE PARA PREFACTURAR — saldo por ÍTEM de remito.
//
// IMPORTANTE: esto NO toca el control de stock. El stock sigue dependiendo
// solo de los remitos (remito_item_lots / warehouse_stock). Este saldo se
// usa exclusivamente para validar reservas (prefacturas) y facturación.
//
//   disponible = despachado − facturado (ítem) − reservado − legado atribuido
//
//  - despachado: remito_items.quantity_dispatched (unidad base).
//  - facturado:  factura_items.cantidad_base del ÍTEM, en facturas no
//                anuladas.
//  - reservado:  prefactura_items.cantidad_base en prefacturas RESERVADA.
//  - legado:     facturación anterior por REMITO (remito_item_id NULL, de
//                antes del desglose por ítem). No sabemos qué producto
//                facturó, así que se atribuye a cada ítem en forma
//                PROPORCIONAL a su despacho: legado_i = legado_remito ×
//                despacho_i / despacho_remito. Así la suma de los
//                disponibles por ítem coincide siempre con el saldo real
//                del remito (nunca se factura ni se reserva de más) y el
//                cálculo es independiente del subconjunto de ítems
//                consultado.
//
// Concurrencia: todo flujo de ESCRITURA (reservar/facturar) debe tomar
// lock SELECT ... FOR UPDATE sobre los remito_items afectados ANTES de
// leer los saldos, para serializar escrituras concurrentes sobre los
// mismos ítems. Usar { transaction, lock: true }.
// ============================================================================

export const ESTADOS_DISPONIBLE = {
  DISPONIBLE: 'DISPONIBLE',
  AGOTADO: 'AGOTADO',
};

const round4 = (valor) => Number(Number(valor).toFixed(4));

/**
 * Cálculo puro del disponible de un ítem.
 * @param {{ despachado?: number, facturado?: number, reservado?: number, legado?: number }} saldos
 * @returns {{ despachado: number, facturado: number, reservado: number, legado: number, disponible: number, estado: string }}
 */
export const computarDisponible = ({ despachado, facturado, reservado, legado } = {}) => {
  const d = Number(despachado) || 0;
  const f = Number(facturado) || 0;
  const r = Number(reservado) || 0;
  const l = Number(legado) || 0;
  const disponible = round4(Math.max(d - f - r - l, 0));
  return {
    despachado: d,
    facturado: f,
    reservado: r,
    legado: l,
    disponible,
    estado: disponible > 0 ? ESTADOS_DISPONIBLE.DISPONIBLE : ESTADOS_DISPONIBLE.AGOTADO,
  };
};

const idsValidos = (remitoItemIds) => {
  if (!Array.isArray(remitoItemIds)) return [];
  return [...new Set(remitoItemIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
};

/** Suma de cantidades facturadas POR ÍTEM (facturas no anuladas). */
export const sumarFacturadoPorItem = async (remitoItemIds, { transaction } = {}) => {
  const resultado = {};
  const ids = idsValidos(remitoItemIds);
  if (ids.length === 0) return resultado;

  const filas = await FacturaItems.findAll({
    attributes: ['remito_item_id', [fn('SUM', col('cantidad_base')), 'total']],
    include: [
      {
        model: Facturas,
        as: 'factura',
        attributes: [],
        where: { estado: { [Op.ne]: 'ANULADA' } },
        required: true,
      },
    ],
    where: { remito_item_id: { [Op.in]: ids } },
    group: ['remito_item_id'],
    raw: true,
    transaction,
  });

  for (const fila of filas) {
    resultado[fila.remito_item_id] = parseFloat(fila.total) || 0;
  }
  return resultado;
};

/** Suma de cantidades RESERVADAS por ítem (prefacturas RESERVADA). */
export const sumarReservadoPorItem = async (remitoItemIds, { transaction } = {}) => {
  const resultado = {};
  const ids = idsValidos(remitoItemIds);
  if (ids.length === 0) return resultado;

  const filas = await PrefacturaItems.findAll({
    attributes: ['remito_item_id', [fn('SUM', col('cantidad_base')), 'total']],
    where: { remito_item_id: { [Op.in]: ids }, estado: 'RESERVADA' },
    group: ['remito_item_id'],
    raw: true,
    transaction,
  });

  for (const fila of filas) {
    resultado[fila.remito_item_id] = parseFloat(fila.total) || 0;
  }
  return resultado;
};

/**
 * Facturación LEGADO por remito: filas de factura_items sin detalle de
 * ítem (remito_item_id NULL), en facturas no anuladas.
 * Devuelve { [remito_id]: total }.
 */
const sumarLegadoPorRemito = async (remitoIds, { transaction } = {}) => {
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
    where: { remito_item_id: null, remito_id: { [Op.in]: remitoIds } },
    group: ['remito_id'],
    raw: true,
    transaction,
  });

  for (const fila of filas) {
    resultado[fila.remito_id] = parseFloat(fila.total) || 0;
  }
  return resultado;
};

/** Despacho TOTAL por remito (todos sus ítems, para repartir el legado). */
const sumarDespachadoPorRemito = async (remitoIds, { transaction } = {}) => {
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
 * Disponible para prefacturar/facturar de un conjunto de ítems de remito.
 *
 * @param {number[]} remitoItemIds ids de remito_items
 * @param {{ transaction?: object, lock?: boolean }} [opciones]
 *   `lock: true` exige `transaction` y hace SELECT ... FOR UPDATE sobre los
 *   remito_items (obligatorio en flujos de escritura).
 * @returns {Promise<Record<number, { remito_id: number, product_variant_id: number } & ReturnType<typeof computarDisponible>>>}
 *   mapa por remito_item_id. Los ids inexistentes se omiten.
 */
export const calcularDisponiblePorItem = async (remitoItemIds, { transaction, lock = false } = {}) => {
  const ids = idsValidos(remitoItemIds);
  if (ids.length === 0) return {};

  if (lock && !transaction) {
    throw new Error('calcularDisponiblePorItem: lock: true requiere una transaction');
  }

  const items = await RemitoItems.findAll({
    attributes: ['id', 'remito_id', 'product_variant_id', 'quantity_dispatched'],
    where: { id: { [Op.in]: ids } },
    transaction,
    ...(lock ? { lock: transaction.LOCK.UPDATE } : {}),
  });
  if (items.length === 0) return {};

  const remitoIds = [...new Set(items.map((i) => i.remito_id))];

  const [facturado, reservado, legadoPorRemito, despachadoPorRemito] = await Promise.all([
    sumarFacturadoPorItem(ids, { transaction }),
    sumarReservadoPorItem(ids, { transaction }),
    sumarLegadoPorRemito(remitoIds, { transaction }),
    sumarDespachadoPorRemito(remitoIds, { transaction }),
  ]);

  const saldos = {};
  for (const item of items) {
    const despachado = parseFloat(item.quantity_dispatched) || 0;
    const despachadoRemito = despachadoPorRemito[item.remito_id] || 0;
    const legadoRemito = legadoPorRemito[item.remito_id] || 0;

    // Atribución proporcional del legado del remito a este ítem.
    const legado = calcularLegadoAtribuido(legadoRemito, despachado, despachadoRemito);

    saldos[item.id] = {
      remito_id: item.remito_id,
      product_variant_id: item.product_variant_id,
      ...computarDisponible({
        despachado,
        facturado: facturado[item.id] || 0,
        reservado: reservado[item.id] || 0,
        legado,
      }),
    };
  }
  return saldos;
};

/** legado_remito × despacho_i / despacho_remito, acotado al despacho del ítem. */
const calcularLegadoAtribuido = (legadoRemito, despachoItem, despachoRemito) => {
  if (!(legadoRemito > 0) || !(despachoRemito > 0) || !(despachoItem > 0)) return 0;
  const legado = round4((legadoRemito * despachoItem) / despachoRemito);
  return Math.min(legado, despachoItem);
};
