import { Op } from 'sequelize';
import {
  Prefacturas,
  PrefacturaItems,
  RemitoItems,
  Remitos,
  ProductVariants,
  Products,
  ProductPresentations,
  PriceLists,
  Facturas,
  FacturaItems,
  Clientes,
  Users,
  ClienteIngenieros,
} from '../models/index.js';
import { ROLES } from '../config/constants/roles.js';
import db from '../config/database.js';
import {
  FacturacionError,
  deriveEstadoPrefactura,
  prepararFacturacionPorItem,
  monedasPorLista,
} from '../services/facturacionPorItemService.js';

// ============================================================================
// PREFACTURAS — reserva opcional de ítems de remito con precios congelados.
//
//   BORRADOR  → sin ítems, no reserva nada
//   RESERVADA → ítems con precio congelado, descuentan del disponible
//   CONVERTIDA→ todos sus ítems pasaron a factura
//   LIBERADA  → se liberó la reserva (volvió al disponible)
//
// La conversión a factura puede ser TOTAL o PARCIAL: los ítems no
// convertidos siguen RESERVADA hasta convertirlos o liberarlos.
// ============================================================================

const fallo = (status, message) => new FacturacionError(status, message);

const esAdmin = (req) => req.user?.rol === ROLES.ADMIN;

const clientesDelUsuario = async (userId) => {
  const vinculos = await ClienteIngenieros.findAll({
    where: { user_id: userId },
    attributes: ['cliente_id'],
  });
  return vinculos.map((v) => v.cliente_id);
};

const validarFecha = (fecha) => {
  if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(String(fecha))) {
    throw fallo(400, 'La fecha es obligatoria (formato YYYY-MM-DD)');
  }
  return String(fecha);
};

const validarCliente = async (clienteId, transaction) => {
  if (!Number.isSafeInteger(clienteId) || clienteId <= 0) {
    throw fallo(400, 'cliente_id inválido');
  }
  const cliente = await Clientes.findByPk(clienteId, { transaction });
  if (!cliente) {
    throw fallo(404, 'Cliente no encontrado');
  }
  return cliente;
};

const incluirCompleta = [
  { model: Clientes, as: 'cliente', attributes: ['id', 'razon_social', 'cuil_cuit'] },
  { model: Users, as: 'creadoPor', attributes: ['id', 'nombre', 'email'] },
  {
    model: PrefacturaItems,
    as: 'items',
    include: [
      {
        model: RemitoItems,
        as: 'itemRemito',
        attributes: ['id', 'remito_id', 'product_variant_id', 'quantity_dispatched'],
        include: [
          { model: Remitos, as: 'remito', attributes: ['id', 'remito_number', 'status'] },
          {
            model: ProductVariants,
            as: 'variante',
            attributes: ['id', 'codigo'],
            include: [
              { model: Products, as: 'producto', attributes: ['id', 'nombre'] },
              { model: ProductPresentations, as: 'presentacion', attributes: ['id', 'nombre'] },
            ],
          },
        ],
      },
      { model: PriceLists, as: 'listaPrecio', attributes: ['id', 'nombre', 'moneda'] },
    ],
  },
];

const manejarError = (res, error) => {
  if (error.status) {
    return res.status(error.status).json({
      message: error.message,
      ...(error.detalles ? { detalles: error.detalles } : {}),
    });
  }
  if (error.name === 'SequelizeUniqueConstraintError') {
    return res.status(409).json({ message: 'Conflicto de unicidad en la prefactura' });
  }
  return res.status(400).json({ message: error.message });
};

// ----------------------------------------------------------------------------
// GET /stock/prefacturas
// ----------------------------------------------------------------------------
export const allPrefacturas = async (req, res) => {
  try {
    const where = {};
    if (!esAdmin(req)) {
      const clientes = await clientesDelUsuario(req.user.id);
      where.cliente_id = { [Op.in]: clientes };
    }

    const prefacturas = await Prefacturas.findAll({
      where,
      include: incluirCompleta,
      order: [['createdAt', 'DESC']],
    });
    res.json(prefacturas);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// GET /stock/prefacturas/:id
// ----------------------------------------------------------------------------
export const getPrefacturaById = async (req, res) => {
  try {
    const prefactura = await Prefacturas.findByPk(req.params.id, {
      include: incluirCompleta,
    });
    if (!prefactura) {
      return res.status(404).json({ message: 'Prefactura no encontrada' });
    }
    if (!esAdmin(req)) {
      const clientes = await clientesDelUsuario(req.user.id);
      if (!clientes.includes(prefactura.cliente_id)) {
        return res.status(403).json({ message: 'No tiene acceso a esta prefactura' });
      }
    }
    res.json(prefactura);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// Crea los ítems de una prefactura a partir de un detalle cotizado y
// congela precios. Debe correr dentro de la transacción del caller.
// ----------------------------------------------------------------------------
const crearItemsReservados = async (prefactura, cotizacion, transaction, tipoCambio) => {
  const lineas = cotizacion.lineas.map((l) => ({
    prefactura_id: prefactura.id,
    remito_item_id: l.remitoItemId,
    cantidad_base: l.cantidadBase,
    precio_neto_unitario: l.precio_neto,
    precio_lista_unitario: l.precio_lista ?? null,
    descuento_tipo: l.descuento_tipo ?? null,
    descuento_valor: l.descuento_valor ?? null,
    porcentaje_iva: l.porcentaje_iva,
    neto: l.neto,
    iva: l.iva,
    total: l.total,
    price_list_id: l.price_list_id,
    estado: 'RESERVADA',
  }));
  await PrefacturaItems.bulkCreate(lineas, { transaction });

  prefactura.estado = 'RESERVADA';
  prefactura.total_neto = cotizacion.total_neto;
  prefactura.total_iva = cotizacion.total_iva;
  prefactura.total = cotizacion.total;
  prefactura.tipo_cambio = cotizacion.moneda === 'USD' ? tipoCambio : null;
  await prefactura.save({ transaction });
};

// ----------------------------------------------------------------------------
// POST /stock/prefacturas  (solo Administrador)
//   Body: { cliente_id, fecha, lineas?: [{remito_item_id, cantidad_base}], reservar?: boolean }
//   - con `lineas` (y sin reservar:false) → reserva directa (RESERVADA)
//   - sin `lineas`                       → BORRADOR (sin ítems)
// ----------------------------------------------------------------------------
export const addPrefactura = async (req, res) => {
  const transaction = await db.transaction();
  let confirmada = false;
  try {
    const { cliente_id, fecha, lineas, reservar, tipo_cambio } = req.body;
    const clienteId = Number(cliente_id);
    const fechaOk = validarFecha(fecha);
    await validarCliente(clienteId, transaction);

    const tieneLineas = Array.isArray(lineas) && lineas.length > 0;
    if (reservar === false && tieneLineas) {
      throw fallo(400, 'Un borrador no admite líneas; reserve al confirmar');
    }
    if (reservar === true && !tieneLineas) {
      throw fallo(400, 'Para reservar debe indicar las líneas del detalle');
    }

    const prefactura = await Prefacturas.create(
      {
        company_id: 1,
        cliente_id: clienteId,
        fecha: fechaOk,
        estado: 'BORRADOR',
        created_by: req.user?.id ?? null,
      },
      { transaction },
    );

    if (tieneLineas) {
      const { cotizacion } = await prepararFacturacionPorItem({
        clienteId,
        fecha: fechaOk,
        lineas,
        transaction,
      });
      let tipoCambio = null;
      if (cotizacion.moneda === 'USD') {
        tipoCambio = Number(tipo_cambio);
        if (!Number.isFinite(tipoCambio) || tipoCambio <= 0) {
          throw fallo(400, 'tipo_cambio debe ser un valor mayor a cero para importes en USD');
        }
        tipoCambio = Number(tipoCambio.toFixed(4));
      }
      await crearItemsReservados(prefactura, cotizacion, transaction, tipoCambio);
    }

    await transaction.commit();
    confirmada = true;

    const completa = await Prefacturas.findByPk(prefactura.id, { include: incluirCompleta });
    return res.status(201).json(completa);
  } catch (error) {
    if (!confirmada) await transaction.rollback();
    return manejarError(res, error);
  }
};

// ----------------------------------------------------------------------------
// POST /stock/prefacturas/:id/reservar  (solo Administrador)
//   Body: { lineas: [{remito_item_id, cantidad_base}] }
//   Pasa un BORRADOR a RESERVADA congelando precios.
// ----------------------------------------------------------------------------
export const reservarPrefactura = async (req, res) => {
  const transaction = await db.transaction();
  let confirmada = false;
  try {
    const prefactura = await Prefacturas.findByPk(req.params.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!prefactura) {
      throw fallo(404, 'Prefactura no encontrada');
    }
    if (prefactura.estado !== 'BORRADOR') {
      throw fallo(400, `Solo se puede reservar una prefactura en borrador (estado actual: ${prefactura.estado})`);
    }

    const { cotizacion } = await prepararFacturacionPorItem({
      clienteId: prefactura.cliente_id,
      fecha: prefactura.fecha,
      lineas: req.body?.lineas,
      transaction,
    });
    let tipoCambio = null;
    if (cotizacion.moneda === 'USD') {
      tipoCambio = Number(req.body?.tipo_cambio);
      if (!Number.isFinite(tipoCambio) || tipoCambio <= 0) {
        throw fallo(400, 'tipo_cambio debe ser un valor mayor a cero para importes en USD');
      }
      tipoCambio = Number(tipoCambio.toFixed(4));
    }
    await crearItemsReservados(prefactura, cotizacion, transaction, tipoCambio);

    await transaction.commit();
    confirmada = true;

    const completa = await Prefacturas.findByPk(prefactura.id, { include: incluirCompleta });
    return res.json(completa);
  } catch (error) {
    if (!confirmada) await transaction.rollback();
    return manejarError(res, error);
  }
};

// ----------------------------------------------------------------------------
// POST /stock/prefacturas/:id/liberar  (solo Administrador)
//   Libera los ítems RESERVADA (vuelven al disponible) y cierra la
//   prefactura (LIBERADA, o CONVERTIDA si algún ítem ya se facturó).
// ----------------------------------------------------------------------------
export const liberarPrefactura = async (req, res) => {
  const transaction = await db.transaction();
  let confirmada = false;
  try {
    const prefactura = await Prefacturas.findByPk(req.params.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!prefactura) {
      throw fallo(404, 'Prefactura no encontrada');
    }
    if (!['BORRADOR', 'RESERVADA'].includes(prefactura.estado)) {
      throw fallo(400, `No se puede liberar una prefactura en estado ${prefactura.estado}`);
    }

    await PrefacturaItems.update(
      { estado: 'LIBERADA' },
      { where: { prefactura_id: prefactura.id, estado: 'RESERVADA' }, transaction },
    );

    const items = await PrefacturaItems.findAll({
      where: { prefactura_id: prefactura.id },
      transaction,
    });
    prefactura.estado = items.length > 0 ? deriveEstadoPrefactura(items) : 'LIBERADA';
    await prefactura.save({ transaction });

    await transaction.commit();
    confirmada = true;

    const completa = await Prefacturas.findByPk(prefactura.id, { include: incluirCompleta });
    return res.json(completa);
  } catch (error) {
    if (!confirmada) await transaction.rollback();
    return manejarError(res, error);
  }
};

// ----------------------------------------------------------------------------
// POST /stock/prefacturas/:id/convertir  (solo Administrador)
//   Body: { items?: [prefactura_item_id], fecha?, numero?, cuit_cliente?,
//           total_externo?, notas? }
//   Convierte ítems RESERVADA en una factura (TOTAL o PARCIAL). Los ítems
//   no incluidos siguen RESERVADA. Precios: los congelados al reservar.
// ----------------------------------------------------------------------------
export const convertirPrefactura = async (req, res) => {
  const transaction = await db.transaction();
  let confirmada = false;
  try {
    const prefactura = await Prefacturas.findByPk(req.params.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!prefactura) {
      throw fallo(404, 'Prefactura no encontrada');
    }
    if (prefactura.estado !== 'RESERVADA') {
      throw fallo(400, `Solo se puede convertir una prefactura reservada (estado actual: ${prefactura.estado})`);
    }

    // ---------- selección de ítems a convertir ----------
    const seleccion = Array.isArray(req.body?.items) && req.body.items.length > 0
      ? req.body.items.map(Number)
      : null;
    if (seleccion) {
      for (const id of seleccion) {
        if (!Number.isSafeInteger(id) || id <= 0) {
          throw fallo(400, 'ids de ítem inválidos en items');
        }
      }
      if (new Set(seleccion).size !== seleccion.length) {
        throw fallo(400, 'Hay un ítem repetido en items');
      }
    }

    const whereItems = {
      prefactura_id: prefactura.id,
      estado: 'RESERVADA',
      ...(seleccion ? { id: { [Op.in]: seleccion } } : {}),
    };
    const items = await PrefacturaItems.findAll({
      where: whereItems,
      include: [{ model: RemitoItems, as: 'itemRemito', attributes: ['id', 'remito_id'] }],
      transaction,
    });
    if (seleccion && items.length !== seleccion.length) {
      throw fallo(400, 'Algunos ítems indicados no están reservados en esta prefactura');
    }
    if (items.length === 0) {
      throw fallo(400, 'No hay ítems reservados para convertir');
    }

    // ---------- cabecera de la factura ----------
    const fechaOk = validarFecha(req.body?.fecha ?? prefactura.fecha);
    const numero = req.body?.numero != null && String(req.body.numero).trim() !== ''
      ? String(req.body.numero).trim()
      : null;
    if (numero && numero.length > 20) {
      throw fallo(400, 'El número de factura no puede superar los 20 caracteres');
    }

    const cliente = await Clientes.findByPk(prefactura.cliente_id, { transaction });
    if (!cliente) {
      throw fallo(404, 'Cliente no encontrado');
    }
    const cuit = req.body?.cuit_cliente !== undefined
      ? (req.body.cuit_cliente != null && String(req.body.cuit_cliente).trim() !== ''
        ? String(req.body.cuit_cliente).trim()
        : null)
      : (cliente.cuil_cuit ?? null);
    if (cuit && cuit.length > 20) {
      throw fallo(400, 'El CUIT no puede superar los 20 caracteres');
    }

    let totalExterno = null;
    if (req.body?.total_externo != null && req.body.total_externo !== '') {
      totalExterno = Number(req.body.total_externo);
      if (!Number.isFinite(totalExterno) || totalExterno < 0) {
        throw fallo(400, 'total_externo inválido');
      }
    }

    if (numero) {
      const enUso = await Facturas.findOne({
        where: {
          company_id: 1,
          numero,
          estado: { [Op.ne]: 'ANULADA' },
        },
        transaction,
      });
      if (enUso) {
        throw fallo(409, `El número de factura ${numero} ya está en uso`);
      }
    }

    const totalCalculado = items.reduce((acc, i) => acc + (parseFloat(i.total) || 0), 0);
    const monedas = await monedasPorLista(items.map((i) => i.price_list_id), { transaction });
    const monedasPresentes = new Set(
      items.map((i) => monedas[i.price_list_id]).filter(Boolean),
    );
    const moneda = monedasPresentes.size === 1 ? [...monedasPresentes][0] : null;
    let tipoCambio = null;
    if (moneda === 'USD') {
      tipoCambio = Number(req.body?.tipo_cambio);
      if (!Number.isFinite(tipoCambio) || tipoCambio <= 0) {
        throw fallo(400, 'tipo_cambio debe ser un valor mayor a cero para importes en USD');
      }
      tipoCambio = Number(tipoCambio.toFixed(4));
    }

    // ---------- alta de factura + líneas ----------
    const factura = await Facturas.create(
      {
        company_id: 1,
        cliente_id: prefactura.cliente_id,
        tipo: 'FACTURA',
        fecha: fechaOk,
        numero,
        cuit_cliente: cuit,
        total_calculado: totalCalculado,
        total_externo: totalExterno,
        tipo_cambio: tipoCambio,
        estado: numero ? 'EMITIDA' : 'SIMULADA',
        notas: req.body?.notas ?? null,
        created_by: req.user?.id ?? null,
      },
      { transaction },
    );

    await FacturaItems.bulkCreate(
      items.map((pi) => ({
        factura_id: factura.id,
        remito_item_id: pi.remito_item_id,
        remito_id: pi.itemRemito.remito_id,
        prefactura_item_id: pi.id,
        cantidad_base: pi.cantidad_base,
        price_list_id: pi.price_list_id,
        precio_neto_unitario: pi.precio_neto_unitario,
        precio_lista_unitario: pi.precio_lista_unitario,
        descuento_tipo: pi.descuento_tipo,
        descuento_valor: pi.descuento_valor,
        porcentaje_iva: pi.porcentaje_iva,
        neto: pi.neto,
        iva: pi.iva,
        total: pi.total,
        moneda: monedas[pi.price_list_id] ?? null,
      })),
      { transaction },
    );

    await PrefacturaItems.update(
      { estado: 'CONVERTIDA' },
      { where: { id: { [Op.in]: items.map((i) => i.id) } }, transaction },
    );

    // ---------- estado del encabezado (conversión parcial o total) ----------
    const restantes = await PrefacturaItems.count({
      where: { prefactura_id: prefactura.id, estado: 'RESERVADA' },
      transaction,
    });
    prefactura.estado = restantes > 0 ? 'RESERVADA' : 'CONVERTIDA';
    await prefactura.save({ transaction });

    await transaction.commit();
    confirmada = true;

    const facturaCompleta = await Facturas.findByPk(factura.id, {
      include: [
        { model: Clientes, as: 'cliente', attributes: ['id', 'razon_social', 'cuil_cuit'] },
        {
          model: FacturaItems,
          as: 'remitos',
          attributes: [
            'id',
            'remito_id',
            'remito_item_id',
            'prefactura_item_id',
            'cantidad_base',
            ['cantidad_base', 'cantidad_facturada'],
            'precio_neto_unitario',
            'precio_lista_unitario',
            'descuento_tipo',
            'descuento_valor',
            'neto',
            'iva',
            'total',
            'moneda',
          ],
          include: [{ model: Remitos, as: 'remito', attributes: ['id', 'remito_number', 'status'] }],
        },
      ],
    });
    const prefacturaCompleta = await Prefacturas.findByPk(prefactura.id, { include: incluirCompleta });

    return res.status(201).json({ factura: facturaCompleta, prefactura: prefacturaCompleta });
  } catch (error) {
    if (!confirmada) await transaction.rollback();
    return manejarError(res, error);
  }
};
