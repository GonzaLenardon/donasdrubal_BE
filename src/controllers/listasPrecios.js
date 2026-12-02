import { Op, fn, col } from 'sequelize';
import {
  Clientes,
  PriceLists,
  PriceListItems,
  ProductVariants,
  Products,
  ProductPresentations,
  TaxRates,
} from '../models/index.js';

// ============================================================================
// LISTAS DE PRECIOS, PRECIOS POR VARIANTE Y ALÍCUOTAS DE IVA
//
// Reglas de negocio (definidas con el cliente):
//  - Escritura solo Administrador (la validación de rol vive en la ruta).
//  - Sin borrado físico: listas, precios y alícuotas se DESACTIVAN para
//    conservar la trazabilidad de lo ya facturado.
//  - Moneda fija por lista; un precio se guarda en la moneda de su lista.
//  - Vigencia por fecha (inclusive, `valid_to` opcional). Los rangos de la
//    misma variante en la misma lista NO se solapan (se valida al guardar).
//  - Soft-delete de un precio no afecta cotizaciones anteriores: factura y
//    prefactura congelan el snapshot al momento de cotizar.
// ============================================================================

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONEDA_RE = /^[A-Za-z]{3}$/;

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

const validarNombre = (valor, campo) => {
  const texto = valor == null ? '' : String(valor).trim();
  if (texto === '') throw new Error(`El campo ${campo} es obligatorio`);
  if (texto.length > 100) throw new Error(`El campo ${campo} no puede superar los 100 caracteres`);
  return texto;
};

/** Precio neto: número finito > 0, redondeado a 4 decimales. */
const validarPrecioNeto = (valor) => {
  const precio = Number(valor);
  if (!Number.isFinite(precio) || precio <= 0) {
    throw new Error('El precio neto debe ser un número mayor a 0');
  }
  return Math.round(precio * 10000) / 10000;
};

/** Alícuota: porcentaje 0..100 con hasta 2 decimales. */
const validarPorcentaje = (valor) => {
  const pct = Number(valor);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    throw new Error('La alícuota debe ser un porcentaje entre 0 y 100');
  }
  return Math.round(pct * 100) / 100;
};

// ---------------------------------------------------------------------------
// Alícuotas de impuestos (tax_rates)
// ---------------------------------------------------------------------------

export const allAlicuotas = async (req, res) => {
  try {
    const alicuotas = await TaxRates.findAll({ order: [['porcentaje', 'ASC']] });
    const ids = alicuotas.map((a) => a.id);
    const enUso = await Products.findAll({
      attributes: ['tax_rate_id', [fn('COUNT', col('id')), 'total']],
      where: { tax_rate_id: { [Op.in]: ids } },
      group: ['tax_rate_id'],
      raw: true,
    });
    const usoMap = Object.fromEntries(enUso.map((r) => [r.tax_rate_id, Number(r.total)]));
    res.json(
      alicuotas.map((a) => ({
        ...a.toJSON(),
        productos_count: usoMap[a.id] ?? 0,
      })),
    );
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const addAlicuota = async (req, res) => {
  try {
    const nombre = validarNombre(req.body?.nombre, 'nombre');
    const porcentaje = validarPorcentaje(req.body?.porcentaje);
    const alicuota = await TaxRates.create({
      nombre,
      porcentaje,
      activo: req.body?.activo ?? true,
    });
    res.status(201).json(alicuota);
  } catch (error) {
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

export const updateAlicuota = async (req, res) => {
  try {
    const alicuota = await TaxRates.findByPk(req.params.id);
    if (!alicuota) return res.status(404).json({ message: 'Alícuota no encontrada' });

    const datos = {};
    if (req.body?.nombre !== undefined) datos.nombre = validarNombre(req.body.nombre, 'nombre');
    if (req.body?.porcentaje !== undefined) datos.porcentaje = validarPorcentaje(req.body.porcentaje);
    if (req.body?.activo !== undefined) datos.activo = !!req.body.activo;

    // Desactivar una alícuota en uso rompería la cotización de esos productos.
    if (datos.activo === false && alicuota.activo) {
      const enUso = await Products.count({ where: { tax_rate_id: alicuota.id } });
      if (enUso > 0) {
        return res.status(409).json({
          message: `No se puede desactivar: ${enUso} producto(s) usan esta alícuota. Asigne otra alícuota antes.`,
        });
      }
    }

    await alicuota.update(datos);
    res.json(alicuota);
  } catch (error) {
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

export const deleteAlicuota = async (req, res) => {
  try {
    const alicuota = await TaxRates.findByPk(req.params.id);
    if (!alicuota) return res.status(404).json({ message: 'Alícuota no encontrada' });
    if (!alicuota.activo) return res.json({ message: 'La alícuota ya está desactivada' });

    const enUso = await Products.count({ where: { tax_rate_id: alicuota.id } });
    if (enUso > 0) {
      return res.status(409).json({
        message: `No se puede desactivar: ${enUso} producto(s) usan esta alícuota. Asigne otra alícuota antes.`,
      });
    }

    await alicuota.update({ activo: false });
    res.json({ message: 'Alícuota desactivada' });
  } catch (error) {
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

// ---------------------------------------------------------------------------
// Listas de precios (price_lists)
// ---------------------------------------------------------------------------

export const allListasPrecios = async (req, res) => {
  try {
    const listas = await PriceLists.findAll({ order: [['nombre', 'ASC']] });
    const ids = listas.map((l) => l.id);

    const [conteoPrecios, conteoClientes] = await Promise.all([
      PriceListItems.findAll({
        attributes: ['price_list_id', [fn('COUNT', col('id')), 'total']],
        where: { price_list_id: { [Op.in]: ids }, activo: true },
        group: ['price_list_id'],
        raw: true,
      }),
      Clientes.findAll({
        attributes: ['price_list_id', [fn('COUNT', col('id')), 'total']],
        where: { price_list_id: { [Op.in]: ids } },
        group: ['price_list_id'],
        raw: true,
      }),
    ]);
    const preciosMap = Object.fromEntries(
      conteoPrecios.map((r) => [r.price_list_id, Number(r.total)]),
    );
    const clientesMap = Object.fromEntries(
      conteoClientes.map((r) => [r.price_list_id, Number(r.total)]),
    );

    res.json(
      listas.map((l) => ({
        ...l.toJSON(),
        precios_count: preciosMap[l.id] ?? 0,
        clientes_count: clientesMap[l.id] ?? 0,
      })),
    );
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const addListaPrecios = async (req, res) => {
  try {
    const nombre = validarNombre(req.body?.nombre, 'nombre');
    const moneda = String(req.body?.moneda ?? '').trim().toUpperCase();
    if (!MONEDA_RE.test(moneda)) {
      return res.status(400).json({ message: 'La moneda debe ser un código de 3 letras (ej. USD)' });
    }
    const lista = await PriceLists.create({
      nombre,
      moneda,
      activo: req.body?.activo ?? true,
    });
    res.status(201).json(lista);
  } catch (error) {
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

export const updateListaPrecios = async (req, res) => {
  try {
    const lista = await PriceLists.findByPk(req.params.id);
    if (!lista) return res.status(404).json({ message: 'Lista de precios no encontrada' });

    const datos = {};
    if (req.body?.nombre !== undefined) datos.nombre = validarNombre(req.body.nombre, 'nombre');
    if (req.body?.moneda !== undefined) {
      const moneda = String(req.body.moneda).trim().toUpperCase();
      if (!MONEDA_RE.test(moneda)) {
        return res.status(400).json({ message: 'La moneda debe ser un código de 3 letras (ej. USD)' });
      }
      if (moneda !== lista.moneda) {
        const precios = await PriceListItems.count({ where: { price_list_id: lista.id } });
        if (precios > 0) {
          return res.status(409).json({
            message: `No se puede cambiar la moneda: la lista ya tiene ${precios} precio(s) cargado(s) en ${lista.moneda}. Cree una lista nueva.`,
          });
        }
        datos.moneda = moneda;
      }
    }
    if (req.body?.activo !== undefined) datos.activo = !!req.body.activo;

    // Desactivar una lista con clientes asignados rompería su cotización.
    if (datos.activo === false && lista.activo) {
      const clientes = await Clientes.count({ where: { price_list_id: lista.id } });
      if (clientes > 0) {
        return res.status(409).json({
          message: `No se puede desactivar: ${clientes} cliente(s) usan esta lista. Reasigne sus listas antes.`,
        });
      }
    }

    await lista.update(datos);
    res.json(lista);
  } catch (error) {
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

export const deleteListaPrecios = async (req, res) => {
  try {
    const lista = await PriceLists.findByPk(req.params.id);
    if (!lista) return res.status(404).json({ message: 'Lista de precios no encontrada' });
    if (!lista.activo) return res.json({ message: 'La lista ya está desactivada' });

    const clientes = await Clientes.count({ where: { price_list_id: lista.id } });
    if (clientes > 0) {
      return res.status(409).json({
        message: `No se puede desactivar: ${clientes} cliente(s) usan esta lista. Reasigne sus listas antes.`,
      });
    }

    await lista.update({ activo: false });
    res.json({ message: 'Lista de precios desactivada' });
  } catch (error) {
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

// ---------------------------------------------------------------------------
// Precios por variante (price_list_items)
// ---------------------------------------------------------------------------

const includeVariante = [
  {
    model: ProductVariants,
    as: 'variante',
    attributes: ['id', 'product_id', 'presentation_id', 'codigo'],
    include: [
      {
        model: Products,
        as: 'producto',
        attributes: ['id', 'nombre', 'codigo'],
        paranoid: false,
      },
      {
        model: ProductPresentations,
        as: 'presentacion',
        attributes: ['id', 'nombre', 'cantidad_base'],
      },
    ],
  },
];

/**
 * Valida que el rango [desde, hasta] no se solape con ningún precio ACTIVO
 * ya cargado para la misma lista y variante. `excluirId` evita auto-solape
 * en ediciones.
 */
const validarSolapamiento = async ({ listaId, varianteId, desde, hasta, excluirId }) => {
  const existente = await PriceListItems.findOne({
    where: {
      price_list_id: listaId,
      product_variant_id: varianteId,
      activo: true,
      valid_from: { [Op.lte]: hasta ?? '9999-12-31' },
      [Op.or]: [{ valid_to: null }, { valid_to: { [Op.gte]: desde } }],
      ...(excluirId ? { id: { [Op.ne]: excluirId } } : {}),
    },
  });
  if (existente) {
    const error = new Error(
      `El rango de vigencia se solapa con el precio #${existente.id} `
      + `(desde ${existente.valid_from} hasta ${existente.valid_to ?? 'sin vencimiento'})`,
    );
    error.status = 409;
    throw error;
  }
};

/** Rollback tolerante (evita errores si la transacción ya se cerró). */
const rollbackSeguro = async (transaccion) => {
  try {
    await transaccion.rollback();
  } catch {
    // ya revertida o confirmada
  }
};

export const allItemsLista = async (req, res) => {
  try {
    const lista = await PriceLists.findByPk(req.params.id);
    if (!lista) return res.status(404).json({ message: 'Lista de precios no encontrada' });

    const items = await PriceListItems.findAll({
      where: { price_list_id: lista.id },
      include: includeVariante,
      order: [['valid_from', 'DESC'], ['id', 'DESC']],
    });
    res.json({ lista, items });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const addItemLista = async (req, res) => {
  const transaccion = await PriceListItems.sequelize.transaction();
  try {
    const lista = await PriceLists.findByPk(req.params.id, { transaction: transaccion });
    if (!lista) {
      await rollbackSeguro(transaccion);
      return res.status(404).json({ message: 'Lista de precios no encontrada' });
    }
    if (!lista.activo) {
      await rollbackSeguro(transaccion);
      return res.status(409).json({ message: 'La lista está desactivada; reactívela para cargar precios' });
    }

    const varianteId = Number(req.body?.product_variant_id);
    if (!Number.isSafeInteger(varianteId) || varianteId <= 0) {
      await rollbackSeguro(transaccion);
      return res.status(400).json({ message: 'Debe indicar la variante del producto' });
    }
    const variante = await ProductVariants.findByPk(varianteId, { transaction: transaccion });
    if (!variante) {
      await rollbackSeguro(transaccion);
      return res.status(404).json({ message: 'Variante de producto no encontrada' });
    }

    const precio_neto = validarPrecioNeto(req.body?.precio_neto);
    const valid_from = validarFecha(req.body?.valid_from, 'desde');
    const valid_to = validarFecha(req.body?.valid_to, 'hasta', { requerida: false });
    if (valid_to && valid_to < valid_from) {
      await rollbackSeguro(transaccion);
      return res.status(400).json({ message: 'La fecha hasta no puede ser anterior a la fecha desde' });
    }

    await validarSolapamiento({
      listaId: lista.id,
      varianteId,
      desde: valid_from,
      hasta: valid_to,
    });

    const item = await PriceListItems.create(
      {
        price_list_id: lista.id,
        product_variant_id: varianteId,
        precio_neto,
        valid_from,
        valid_to,
        activo: true,
      },
      { transaction: transaccion },
    );
    await transaccion.commit();

    const completo = await PriceListItems.findByPk(item.id, { include: includeVariante });
    res.status(201).json(completo);
  } catch (error) {
    await rollbackSeguro(transaccion);
    if (error?.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({
        message: 'Ya existe un precio para esa variante con vigencia desde esa fecha',
      });
    }
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

export const updateItemLista = async (req, res) => {
  const transaccion = await PriceListItems.sequelize.transaction();
  try {
    const lista = await PriceLists.findByPk(req.params.id, { transaction: transaccion });
    if (!lista) {
      await rollbackSeguro(transaccion);
      return res.status(404).json({ message: 'Lista de precios no encontrada' });
    }

    const item = await PriceListItems.findOne({
      where: { id: req.params.itemId, price_list_id: lista.id },
      transaction: transaccion,
    });
    if (!item) {
      await rollbackSeguro(transaccion);
      return res.status(404).json({ message: 'Precio no encontrado en esta lista' });
    }

    const datos = {};
    if (req.body?.precio_neto !== undefined) datos.precio_neto = validarPrecioNeto(req.body.precio_neto);
    if (req.body?.valid_from !== undefined) datos.valid_from = validarFecha(req.body.valid_from, 'desde');
    if (req.body?.valid_to !== undefined) {
      datos.valid_to = validarFecha(req.body.valid_to, 'hasta', { requerida: false });
    }
    if (req.body?.activo !== undefined) datos.activo = !!req.body.activo;

    const desde = datos.valid_from ?? item.valid_from;
    const hasta = datos.valid_to !== undefined ? datos.valid_to : item.valid_to;
    if (hasta && hasta < desde) {
      await rollbackSeguro(transaccion);
      return res.status(400).json({ message: 'La fecha hasta no puede ser anterior a la fecha desde' });
    }

    const quedaraActivo = datos.activo !== undefined ? datos.activo : item.activo;
    if (quedaraActivo) {
      await validarSolapamiento({
        listaId: lista.id,
        varianteId: item.product_variant_id,
        desde,
        hasta,
        excluirId: item.id,
      });
    }

    await item.update(datos, { transaction: transaccion });
    await transaccion.commit();

    const completo = await PriceListItems.findByPk(item.id, { include: includeVariante });
    res.json(completo);
  } catch (error) {
    await rollbackSeguro(transaccion);
    if (error?.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({
        message: 'Ya existe un precio para esa variante con vigencia desde esa fecha',
      });
    }
    res.status(error.status ?? 400).json({ message: error.message });
  }
};

export const deleteItemLista = async (req, res) => {
  try {
    const lista = await PriceLists.findByPk(req.params.id);
    if (!lista) return res.status(404).json({ message: 'Lista de precios no encontrada' });

    const item = await PriceListItems.findOne({
      where: { id: req.params.itemId, price_list_id: lista.id },
    });
    if (!item) return res.status(404).json({ message: 'Precio no encontrado en esta lista' });
    if (!item.activo) return res.json({ message: 'El precio ya está desactivado' });

    // Soft-delete: el snapshot de facturas/prefacturas ya no depende de esta fila.
    await item.update({ activo: false });
    res.json({ message: 'Precio desactivado' });
  } catch (error) {
    res.status(error.status ?? 400).json({ message: error.message });
  }
};
