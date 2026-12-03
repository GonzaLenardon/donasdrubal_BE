import { Op } from 'sequelize';
import {
  CustomerProductDiscounts,
  Clientes,
  Products,
  PriceLists,
  PriceListItems,
  ProductVariants,
  ProductPresentations,
  ProductBrands,
  Rubros,
  Subrubros,
} from '../models/index.js';
import db from '../config/database.js';
import { aplicarDescuento } from '../services/pricingService.js';

// ============================================================================
// DESCUENTOS PARTICULARES POR CLIENTE (customer_product_discounts)
//
// Reglas de negocio (definidas con el cliente):
//  - Escritura solo Administrador (la validación de rol vive en la ruta).
//  - Descuento a nivel PRODUCTO: alcanza a todas las variantes del
//    producto. Tipo PERCENTAGE (0..100) o FIXED (monto por UNIDAD BASE
//    en la moneda de la lista del cliente; limitado a 0 al aplicar).
//  - Vigencia por fecha (inclusive, `valid_to` opcional). Los rangos
//    activos de la misma pareja cliente-producto NO se solapan (historial
//    por fechas, se valida al guardar).
//  - Soft-delete (`is_active`): un descuento desactivado no se aplica al
//    cotizar pero se conserva para trazabilidad de lo ya facturado.
//  - El snapshot (precio de lista, tipo y valor) se congela en la línea
//    de prefactura/factura al cotizar; quitar el descuento después NO
//    altera lo ya facturado.
// ============================================================================

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIPOS_VALIDOS = ['PERCENTAGE', 'FIXED'];

/** Validación de fecha YYYY-MM-DD; devuelve null si el valor es vacío y es opcional. */
const validarFecha = (valor, campo, { requerida = true } = {}) => {
  const fecha = valor == null ? '' : String(valor).trim();
  if (fecha === '') {
    if (requerida) throw new Error(`La fecha ${campo} es obligatoria`);
    return null;
  }
  if (!FECHA_RE.test(fecha)) throw new Error(`La fecha ${campo} debe tener formato YYYY-MM-DD`);
  return fecha;
};

const validarTipo = (valor) => {
  const tipo = String(valor ?? '').trim().toUpperCase();
  if (!TIPOS_VALIDOS.includes(tipo)) {
    throw new Error('El tipo de descuento debe ser PERCENTAGE o FIXED');
  }
  return tipo;
};

/** Valor del descuento: > 0, PERCENTAGE hasta 100, redondeado a 2 decimales (DECIMAL(15,2)). */
const validarValor = (valor, tipo) => {
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero <= 0) {
    throw new Error('El valor del descuento debe ser un número mayor a 0');
  }
  if (tipo === 'PERCENTAGE' && numero > 100) {
    throw new Error('El descuento porcentual no puede superar el 100%');
  }
  return Math.round(numero * 100) / 100;
};

const includeProducto = [
  { model: Products, as: 'producto', attributes: ['id', 'nombre', 'codigo'], paranoid: false },
];

/**
 * Valida que el rango [desde, hasta] no se solape con ningún descuento
 * ACTIVO ya cargado para la misma pareja cliente-producto. `excluirId`
 * evita auto-solape en ediciones.
 */
const validarSolapamiento = async ({ customerId, productId, desde, hasta, excluirId }) => {
  const existente = await CustomerProductDiscounts.findOne({
    where: {
      customer_id: customerId,
      product_id: productId,
      is_active: true,
      valid_from: { [Op.lte]: hasta ?? '9999-12-31' },
      [Op.or]: [{ valid_to: null }, { valid_to: { [Op.gte]: desde } }],
      ...(excluirId ? { id: { [Op.ne]: excluirId } } : {}),
    },
  });
  if (existente) {
    const error = new Error(
      `El rango de vigencia se solapa con el descuento #${existente.id} `
      + `(desde ${existente.valid_from} hasta ${existente.valid_to ?? 'sin vencimiento'})`,
    );
    error.status = 409;
    throw error;
  }
};

// ----------------------------------------------------------------------------
// GET /stock/descuentos-cliente?cliente_id=
// ----------------------------------------------------------------------------
export const allDescuentosCliente = async (req, res) => {
  try {
    const customerId = Number(req.query?.cliente_id);
    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      return res.status(400).json({ message: 'cliente_id es obligatorio' });
    }
    const cliente = await Clientes.findByPk(customerId, {
      attributes: ['id', 'razon_social', 'price_list_id'],
    });
    if (!cliente) return res.status(404).json({ message: 'Cliente no encontrado' });

    const descuentos = await CustomerProductDiscounts.findAll({
      where: { customer_id: customerId },
      include: includeProducto,
      order: [['valid_from', 'DESC'], ['id', 'DESC']],
    });
    res.json({ cliente, descuentos });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// POST /stock/descuentos-cliente  (solo Administrador)
//   Body: { cliente_id, product_id, discount_type, discount_value,
//           valid_from, valid_to? }
// ----------------------------------------------------------------------------
export const addDescuentoCliente = async (req, res) => {
  try {
    const customerId = Number(req.body?.cliente_id);
    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      return res.status(400).json({ message: 'cliente_id inválido' });
    }
    const cliente = await Clientes.findByPk(customerId);
    if (!cliente) return res.status(404).json({ message: 'Cliente no encontrado' });

    const productId = Number(req.body?.product_id);
    if (!Number.isSafeInteger(productId) || productId <= 0) {
      return res.status(400).json({ message: 'Debe indicar el producto del descuento' });
    }
    const producto = await Products.findByPk(productId);
    if (!producto) return res.status(404).json({ message: 'Producto no encontrado' });

    const discount_type = validarTipo(req.body?.discount_type);
    const discount_value = validarValor(req.body?.discount_value, discount_type);
    const valid_from = validarFecha(req.body?.valid_from, 'desde');
    const valid_to = validarFecha(req.body?.valid_to, 'hasta', { requerida: false });
    if (valid_to && valid_to < valid_from) {
      return res.status(400).json({ message: 'La fecha hasta no puede ser anterior a la fecha desde' });
    }

    await validarSolapamiento({ customerId, productId, desde: valid_from, hasta: valid_to });

    const descuento = await CustomerProductDiscounts.create({
      customer_id: customerId,
      product_id: productId,
      discount_type,
      discount_value,
      valid_from,
      valid_to,
      is_active: true,
    });

    const completo = await CustomerProductDiscounts.findByPk(descuento.id, { include: includeProducto });
    res.status(201).json(completo);
  } catch (error) {
    if (error?.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({
        message: 'Ya existe un descuento para ese cliente y producto con vigencia desde esa fecha',
      });
    }
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// PUT /stock/descuentos-cliente/:id  (solo Administrador)
//   Body parcial: { discount_type?, discount_value?, valid_from?,
//                   valid_to?, is_active? }
//   cliente_id y product_id no se modifican (el descuento es de esa pareja).
// ----------------------------------------------------------------------------
export const updateDescuentoCliente = async (req, res) => {
  try {
    const descuento = await CustomerProductDiscounts.findByPk(req.params.id);
    if (!descuento) return res.status(404).json({ message: 'Descuento no encontrado' });

    const datos = {};
    if (req.body?.discount_type !== undefined) datos.discount_type = validarTipo(req.body.discount_type);
    if (req.body?.discount_value !== undefined) {
      const tipo = datos.discount_type ?? descuento.discount_type;
      datos.discount_value = validarValor(req.body.discount_value, tipo);
    }
    if (req.body?.valid_from !== undefined) datos.valid_from = validarFecha(req.body.valid_from, 'desde');
    if (req.body?.valid_to !== undefined) {
      datos.valid_to = validarFecha(req.body.valid_to, 'hasta', { requerida: false });
    }
    if (req.body?.is_active !== undefined) datos.is_active = !!req.body.is_active;

    const desde = datos.valid_from ?? descuento.valid_from;
    const hasta = datos.valid_to !== undefined ? datos.valid_to : descuento.valid_to;
    if (hasta && hasta < desde) {
      return res.status(400).json({ message: 'La fecha hasta no puede ser anterior a la fecha desde' });
    }

    const quedaraActivo = datos.is_active !== undefined ? datos.is_active : descuento.is_active;
    if (quedaraActivo) {
      await validarSolapamiento({
        customerId: descuento.customer_id,
        productId: descuento.product_id,
        desde,
        hasta,
        excluirId: descuento.id,
      });
    }

    await descuento.update(datos);
    const completo = await CustomerProductDiscounts.findByPk(descuento.id, { include: includeProducto });
    res.json(completo);
  } catch (error) {
    if (error?.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({
        message: 'Ya existe un descuento para ese cliente y producto con vigencia desde esa fecha',
      });
    }
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// DELETE /stock/descuentos-cliente/:id  (solo Administrador)
//   Soft-delete: desactiva (is_active = false), no borra.
// ----------------------------------------------------------------------------
export const deleteDescuentoCliente = async (req, res) => {
  try {
    const descuento = await CustomerProductDiscounts.findByPk(req.params.id);
    if (!descuento) return res.status(404).json({ message: 'Descuento no encontrado' });
    if (!descuento.is_active) return res.json({ message: 'El descuento ya está desactivado' });

    await descuento.update({ is_active: false });
    res.json({ message: 'Descuento desactivado' });
  } catch (error) {
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// GET /stock/descuentos-cliente/lista?cliente_id=&fecha=
//   Vista de la lista de precios DEL CLIENTE: items activos vigentes en la
//   fecha (hoy por defecto), con marca/rubro/subrubro del producto, el
//   descuento particular vigente (si lo hay) y el precio final calculado
//   con la MISMA regla que la cotización (aplicarDescuento).
// ----------------------------------------------------------------------------
export const listaPreciosCliente = async (req, res) => {
  try {
    const customerId = Number(req.query?.cliente_id);
    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      return res.status(400).json({ message: 'cliente_id es obligatorio' });
    }
    const cliente = await Clientes.findByPk(customerId, {
      attributes: ['id', 'razon_social', 'price_list_id'],
    });
    if (!cliente) return res.status(404).json({ message: 'Cliente no encontrado' });

    const fecha = req.query?.fecha == null || req.query.fecha === ''
      ? new Date().toISOString().slice(0, 10)
      : String(req.query.fecha);
    if (!FECHA_RE.test(fecha)) {
      return res.status(400).json({ message: 'La fecha debe tener formato YYYY-MM-DD' });
    }

    if (!cliente.price_list_id) {
      return res.json({ cliente, lista: null, fecha, filas: [] });
    }
    const lista = await PriceLists.findByPk(cliente.price_list_id);
    if (!lista) {
      return res.json({ cliente, lista: null, fecha, filas: [] });
    }

    const [items, descuentos] = await Promise.all([
      PriceListItems.findAll({
        where: {
          price_list_id: lista.id,
          activo: true,
          valid_from: { [Op.lte]: fecha },
          [Op.or]: [{ valid_to: null }, { valid_to: { [Op.gte]: fecha } }],
        },
        include: [
          {
            model: ProductVariants,
            as: 'variante',
            attributes: ['id', 'product_id', 'presentation_id', 'codigo'],
            include: [
              {
                model: Products,
                as: 'producto',
                attributes: ['id', 'nombre', 'codigo'],
                include: [
                  { model: ProductBrands, as: 'brand', attributes: ['id', 'nombre'] },
                  { model: Rubros, as: 'rubro', attributes: ['id', 'nombre'] },
                  { model: Subrubros, as: 'subrubro', attributes: ['id', 'nombre'] },
                ],
              },
              {
                model: ProductPresentations,
                as: 'presentacion',
                attributes: ['id', 'nombre', 'cantidad_base'],
              },
            ],
          },
        ],
        order: [['id', 'ASC']],
      }),
      CustomerProductDiscounts.findAll({
        where: {
          customer_id: customerId,
          is_active: true,
          valid_from: { [Op.lte]: fecha },
          [Op.or]: [{ valid_to: null }, { valid_to: { [Op.gte]: fecha } }],
        },
        order: [['valid_from', 'DESC']],
      }),
    ]);

    // Varios descuentos vigentes para el mismo producto: gana el más
    // reciente (misma convención que resolverPrecio).
    const descuentoPorProducto = new Map();
    for (const d of descuentos) {
      if (!descuentoPorProducto.has(d.product_id)) {
        descuentoPorProducto.set(d.product_id, d);
      }
    }

    const filas = items.map((item) => {
      const producto = item.variante?.producto;
      const descuento = descuentoPorProducto.get(producto?.id) ?? null;
      const precioLista = Number(item.precio_neto);
      const aplicado = aplicarDescuento({
        precioLista,
        descuentoTipo: descuento?.discount_type ?? null,
        descuentoValor: descuento?.discount_value ?? null,
      });
      return {
        price_list_item_id: item.id,
        product_id: producto?.id ?? null,
        product_variant_id: item.product_variant_id,
        descuento_id: descuento?.id ?? null,
        producto: producto?.nombre ?? null,
        codigo: producto?.codigo ?? null,
        marca: producto?.brand?.nombre ?? null,
        rubro: producto?.rubro?.nombre ?? null,
        subrubro: producto?.subrubro?.nombre ?? null,
        presentacion: item.variante?.presentacion?.nombre ?? null,
        presentacion_cantidad_base: item.variante?.presentacion?.cantidad_base != null
          ? Number(item.variante.presentacion.cantidad_base)
          : null,
        precio_lista: precioLista,
        descuento_tipo: descuento?.discount_type ?? null,
        descuento_valor: descuento ? Number(descuento.discount_value) : null,
        descuento_importe: aplicado.descuento_importe,
        descuento_desde: descuento?.valid_from ?? null,
        descuento_hasta: descuento?.valid_to ?? null,
        precio_final: aplicado.precio_neto,
        vigente_desde: item.valid_from,
        vigente_hasta: item.valid_to,
      };
    });

    res.json({
      cliente,
      lista: { id: lista.id, nombre: lista.nombre, moneda: lista.moneda, activo: lista.activo },
      fecha,
      filas,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// POST /stock/descuentos-cliente/masivo  (solo Administrador)
//   Body: { cliente_id, product_ids: number[], discount_value, valid_from }
//   Siempre PERCENTAGE. Por producto, HISTORIAL POR CIERRE:
//    - fila existente con el mismo valid_from → actualiza valor/estado;
//    - si no: cierra (valid_to = valid_from − 1 día) los activos que
//      empiezan ANTES y desactiva los que empiezan DESPUÉS, y crea la fila.
//   Un producto ya cubierto por el nuevo rango sin cambios → cuenta como
//   actualizado (idempotente).
// ----------------------------------------------------------------------------
export const aplicarDescuentoMasivo = async (req, res) => {
  const transaction = await db.transaction();
  try {
    const customerId = Number(req.body?.cliente_id);
    if (!Number.isSafeInteger(customerId) || customerId <= 0) {
      await transaction.rollback();
      return res.status(400).json({ message: 'cliente_id inválido' });
    }
    const cliente = await Clientes.findByPk(customerId, { transaction });
    if (!cliente) {
      await transaction.rollback();
      return res.status(404).json({ message: 'Cliente no encontrado' });
    }

    const productIds = [...new Set((req.body?.product_ids ?? []).map(Number))];
    if (productIds.length === 0) {
      await transaction.rollback();
      return res.status(400).json({ message: 'Debe indicar al menos un producto' });
    }
    if (productIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      await transaction.rollback();
      return res.status(400).json({ message: 'product_ids inválidos' });
    }

    const discount_type = 'PERCENTAGE';
    const discount_value = validarValor(req.body?.discount_value, discount_type);
    const valid_from = validarFecha(req.body?.valid_from, 'desde');
    const valid_to = null; // abierta

    const existentes = await Products.count({
      where: { id: { [Op.in]: productIds } },
      transaction,
    });
    if (existentes !== productIds.length) {
      await transaction.rollback();
      return res.status(404).json({ message: 'Algunos productos indicados no existen' });
    }

    // Cierre de vigencias: día anterior al del descuento nuevo.
    const desdeDate = new Date(`${valid_from}T00:00:00Z`);
    const cierre = new Date(desdeDate.getTime() - 86400000)
      .toISOString()
      .slice(0, 10);

    let creados = 0;
    let actualizados = 0;

    for (const productId of productIds) {
      // 1. Fila con el mismo valid_from (cualquier estado): reutiliza.
      const mismaFecha = await CustomerProductDiscounts.findOne({
        where: { customer_id: customerId, product_id: productId, valid_from },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      // 2. Cierra los activos que empiezan antes y se solapan.
      await CustomerProductDiscounts.update(
        { valid_to: cierre },
        {
          where: {
            customer_id: customerId,
            product_id: productId,
            is_active: true,
            valid_from: { [Op.lt]: valid_from },
            [Op.or]: [{ valid_to: null }, { valid_to: { [Op.gte]: valid_from } }],
          },
          transaction,
        },
      );

      // 3. Desactiva los activos que empiezan después (el nuevo queda abierto).
      await CustomerProductDiscounts.update(
        { is_active: false },
        {
          where: {
            customer_id: customerId,
            product_id: productId,
            is_active: true,
            valid_from: { [Op.gt]: valid_from },
          },
          transaction,
        },
      );

      if (mismaFecha) {
        await mismaFecha.update(
          { discount_type, discount_value, valid_to, is_active: true },
          { transaction },
        );
        actualizados += 1;
      } else {
        await CustomerProductDiscounts.create(
          { customer_id: customerId, product_id: productId, discount_type, discount_value, valid_from, valid_to, is_active: true },
          { transaction },
        );
        creados += 1;
      }
    }

    await transaction.commit();
    res.status(201).json({
      message: `Descuento aplicado a ${productIds.length} producto(s): ${creados} nuevo(s), ${actualizados} actualizado(s)`,
      creados,
      actualizados,
      product_ids: productIds,
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch {
      // ya revertida
    }
    if (error?.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({
        message: 'Ya existe un descuento para uno de esos productos con esa fecha de inicio',
      });
    }
    res.status(error.status ?? 400).json({ message: error.message });
  }
};
