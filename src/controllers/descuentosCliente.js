import { Op } from 'sequelize';
import { CustomerProductDiscounts, Clientes, Products } from '../models/index.js';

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
