import { Op } from 'sequelize';
import {
  Facturas,
  FacturaItems,
  Remitos,
  RemitoItems,
  ProductVariants,
  Products,
  ProductPresentations,
  Clientes,
  Users,
  ClienteIngenieros,
  Prefacturas,
  PrefacturaItems,
} from '../models/index.js';
import { ROLES } from '../config/constants/roles.js';
import db from '../config/database.js';
import { calcularSaldosFacturacion } from '../services/facturacionService.js';
import { calcularDisponiblePorItem } from '../services/disponiblePrefacturacionService.js';
import {
  FacturacionError,
  prepararFacturacionPorItem,
  cotizarParaPreview,
  deriveEstadoPrefactura,
} from '../services/facturacionPorItemService.js';

// ============================================================================
// FACTURACIÓN — en esta etapa las facturas son "simuladas": sirven para marcar
// remitos como facturados (total o parcialmente) y para registrar anticipos
// sin remitos. La etapa futura de facturación real agrega columnas de
// comprobante a la misma tabla sin tocar factura_items.
// ============================================================================

const TIPOS_VALIDOS = ['FACTURA', 'ANTICIPO'];
const ESTADOS_NO_ANULADOS = { [Op.ne]: 'ANULADA' };

const fallo = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const esAdmin = (req) => req.user?.rol === ROLES.ADMIN;

/** Clientes vinculados al usuario (mismo scoping que allRemitos). */
const clientesDelUsuario = async (userId) => {
  const vinculos = await ClienteIngenieros.findAll({
    where: { user_id: userId },
    attributes: ['cliente_id'],
  });
  return vinculos.map((v) => v.cliente_id);
};

const incluirClienteYRemitos = [
  { model: Clientes, as: 'cliente', attributes: ['id', 'razon_social', 'cuil_cuit'] },
  { model: Users, as: 'creadoPor', attributes: ['id', 'nombre', 'email'] },
  {
    // Líneas de factura por ítem (alias `remitos` conservado por contrato
    // con la UI; cada fila trae precios congelados + producto/presentación).
    model: FacturaItems,
    as: 'remitos',
    attributes: [
      'id',
      'remito_id',
      'remito_item_id',
      'prefactura_item_id',
          ['cantidad_base', 'cantidad_facturada'],
          'precio_neto_unitario',
          'precio_lista_unitario',
          'descuento_tipo',
          'descuento_valor',
          'porcentaje_iva',
      'neto',
      'iva',
      'total',
      'moneda',
      'createdAt',
    ],
    include: [
      {
        model: Remitos,
        as: 'remito',
        attributes: [
          'id',
          'remito_number',
          'status',
          'issued_at',
          'createdAt',
          'origin_warehouse_id',
          'destination_client_id',
          'destination_warehouse_id',
        ],
      },
      {
        model: RemitoItems,
        as: 'itemRemito',
        attributes: ['id', 'remito_id'],
        include: [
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
    ],
  },
];

// ----------------------------------------------------------------------------
// GET /stock/facturas
// ----------------------------------------------------------------------------
export const allFacturas = async (req, res) => {
  try {
    const where = {};

    if (!esAdmin(req)) {
      const clientes = await clientesDelUsuario(req.user.id);
      where.cliente_id = { [Op.in]: clientes };
    }

    const facturas = await Facturas.findAll({
      where,
      include: incluirClienteYRemitos,
      order: [['createdAt', 'DESC']],
    });

    res.json(facturas);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// GET /stock/facturas/:id
// ----------------------------------------------------------------------------
export const getFacturaById = async (req, res) => {
  try {
    const factura = await Facturas.findByPk(req.params.id, {
      include: incluirClienteYRemitos,
    });

    if (!factura) {
      return res.status(404).json({ message: 'Factura no encontrada' });
    }

    if (!esAdmin(req)) {
      const clientes = await clientesDelUsuario(req.user.id);
      if (!clientes.includes(factura.cliente_id)) {
        return res.status(403).json({ message: 'No tiene acceso a esta factura' });
      }
    }

    res.json(factura);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// Motivo por el que un remito no puede facturarse todavía.
// Sirve para explicar en la UI por qué un remito pendiente no es facturable.
// ----------------------------------------------------------------------------
const MOTIVO_BLOQUEO = {
  PENDIENTE: 'Falta subir el remito firmado',
  REVISION: 'Falta confirmar el remito',
  SIN_CANTIDADES: 'El remito no tiene cantidades para facturar',
  SIN_SALDO: 'Sin saldo pendiente (ya facturado)',
};

const motivoBloqueoFacturacion = (remito, saldo) => {
  if (remito.status === 'PENDIENTE') return MOTIVO_BLOQUEO.PENDIENTE;
  if (remito.status === 'REVISION') return MOTIVO_BLOQUEO.REVISION;
  if (saldo.total <= 0) return MOTIVO_BLOQUEO.SIN_CANTIDADES;
  if (saldo.saldo <= 0) return MOTIVO_BLOQUEO.SIN_SALDO;
  if ((saldo.disponible_real ?? saldo.saldo) <= 0) {
    const ids = (saldo.prefacturas_reserva || [])
      .map((p) => `#${p.prefactura_id}`)
      .join(', ');
    return `Reservado en prefactura ${ids || '(reserva activa)'}`;
  }
  return null;
};

// ----------------------------------------------------------------------------
// GET /stock/facturas/remitos-disponibles?cliente_id=&incluir_no_facturables=
//   Remitos COMPLETADO a cliente con saldo pendiente de facturar.
//   Con incluir_no_facturables=1 devuelve también los remitos PENDIENTE y
//   REVISION (y los que ya no tienen saldo), para poder listar los pendientes
//   de facturación de un cliente aunque todavía no sean facturables.
//   (Debe declararse antes de /:id)
// ----------------------------------------------------------------------------
export const remitosDisponibles = async (req, res) => {
  try {
    const clienteId = Number(req.query.cliente_id);
    if (!Number.isSafeInteger(clienteId) || clienteId <= 0) {
      return res.status(400).json({ message: 'cliente_id inválido' });
    }

    if (!esAdmin(req)) {
      const clientes = await clientesDelUsuario(req.user.id);
      if (!clientes.includes(clienteId)) {
        return res.status(403).json({ message: 'No tiene acceso a este cliente' });
      }
    }

    const incluirNoFacturables = ['1', 'true'].includes(
      String(req.query.incluir_no_facturables ?? ''),
    );

    const remitos = await Remitos.findAll({
      where: {
        destination_client_id: clienteId,
        destination_warehouse_id: null,
        status: incluirNoFacturables
          ? { [Op.in]: ['PENDIENTE', 'REVISION', 'COMPLETADO'] }
          : 'COMPLETADO',
      },
      include: [
        {
          model: RemitoItems,
          as: 'items',
          attributes: ['id', 'product_variant_id', 'quantity_dispatched'],
          include: [
            {
              model: ProductVariants,
              as: 'variante',
              attributes: ['id', 'codigo'],
              include: [
                { model: Products, as: 'producto', attributes: ['id', 'nombre'] },
                {
                  model: ProductPresentations,
                  as: 'presentacion',
                  attributes: ['id', 'nombre'],
                  include: [{ model: ProductPresentations, as: 'unidadBase', attributes: ['id', 'nombre'] }],
                },
              ],
            },
          ],
        },
      ],
      order: [
        ['issued_at', 'ASC'],
        ['createdAt', 'ASC'],
      ],
    });

    const saldos = await calcularSaldosFacturacion(remitos.map((r) => r.id));

    const disponibles = remitos
      .map((remito) => {
        const saldo = saldos[remito.id] || {
          total: 0,
          facturado: 0,
          reservado: 0,
          prefacturas_reserva: [],
          saldo: 0,
          disponible_real: 0,
          estado: 'NO_FACTURADO',
        };
        const facturable =
          remito.status === 'COMPLETADO' &&
          saldo.total > 0 &&
          (saldo.disponible_real ?? saldo.saldo) > 0;
        return {
          ...remito.toJSON(),
          total_remitido: saldo.total,
          facturado: saldo.facturado,
          reservado_facturacion: saldo.reservado,
          prefacturas_reserva: saldo.prefacturas_reserva,
          saldo: saldo.saldo,
          saldo_facturacion: saldo.disponible_real ?? saldo.saldo,
          estado_facturacion: saldo.estado,
          facturable,
          motivo_bloqueo: facturable ? null : motivoBloqueoFacturacion(remito, saldo),
        };
      })
      .filter((remito) => (incluirNoFacturables ? true : remito.facturable));

    res.json(disponibles);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// GET /stock/facturas/disponible?remito_ids=1,2  |  ?remito_item_ids=5,6
//   Saldos por ÍTEM para el modal de desglose:
//     disponible = despachado − facturado − reservado − legado
//   (Debe declararse antes de /:id)
// ----------------------------------------------------------------------------
export const disponibleItems = async (req, res) => {
  try {
    const parsearIds = (valor) =>
      String(valor ?? '')
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isSafeInteger(n) && n > 0);

    const remitoIds = parsearIds(req.query.remito_ids);
    const itemIds = parsearIds(req.query.remito_item_ids);
    if (remitoIds.length === 0 && itemIds.length === 0) {
      return res.status(400).json({ message: 'Pasar remito_ids o remito_item_ids' });
    }

    const items = await RemitoItems.findAll({
      where: itemIds.length > 0
        ? { id: { [Op.in]: itemIds } }
        : { remito_id: { [Op.in]: remitoIds } },
      include: [
        {
          model: Remitos,
          as: 'remito',
          attributes: ['id', 'remito_number', 'status', 'destination_client_id'],
        },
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
      order: [
        ['remito_id', 'ASC'],
        ['id', 'ASC'],
      ],
    });

    if (items.length === 0) return res.json([]);

    if (!esAdmin(req)) {
      const clientes = await clientesDelUsuario(req.user.id);
      const sinAcceso = items.some((i) => !clientes.includes(i.remito?.destination_client_id));
      if (sinAcceso) {
        return res.status(403).json({ message: 'No tiene acceso a uno o más remitos' });
      }
    }

    const saldos = await calcularDisponiblePorItem(items.map((i) => i.id));

    res.json(
      items.map((item) => ({
        id: item.id,
        remito_id: item.remito?.id ?? null,
        remito_number: item.remito?.remito_number ?? null,
        remito_status: item.remito?.status ?? null,
        producto_nombre: item.variante?.producto?.nombre ?? null,
        presentacion_nombre: item.variante?.presentacion?.nombre ?? null,
        ...saldos[item.id],
      })),
    );
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// POST /stock/facturas/cotizar
//   Body: { cliente_id, fecha, lineas: [{remito_item_id, cantidad_base}] }
//   Cotización PREVIA (sin lock, sin escritura): precios vigentes + IVA +
//   disponible de cada línea. Para el modal de desglose antes de confirmar.
// ----------------------------------------------------------------------------
export const cotizarPorItem = async (req, res) => {
  try {
    const clienteId = Number(req.body?.cliente_id);
    if (!Number.isSafeInteger(clienteId) || clienteId <= 0) {
      return res.status(400).json({ message: 'cliente_id inválido' });
    }
    if (!esAdmin(req)) {
      const clientes = await clientesDelUsuario(req.user.id);
      if (!clientes.includes(clienteId)) {
        return res.status(403).json({ message: 'No tiene acceso a este cliente' });
      }
    }

    const fecha = String(req.body?.fecha ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      return res.status(400).json({ message: 'La fecha es obligatoria (formato YYYY-MM-DD)' });
    }

    const resultado = await cotizarParaPreview({
      clienteId,
      fecha,
      lineas: req.body?.lineas,
    });
    res.json(resultado);
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        message: error.message,
        ...(error.detalles ? { detalles: error.detalles } : {}),
      });
    }
    res.status(400).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// POST /stock/facturas  (solo Administrador)
//   Body: { cliente_id, tipo, fecha, numero?, cuit_cliente?, total_externo?,
//           notas?,
//           lineas?: [{remito_item_id, cantidad_base}],   ← facturación por ítem (nueva)
//           remitos?: [{remito_id, cantidad_facturada}] } ← facturación por remito (legado, UI actual)
//   Con `numero` la factura nace EMITIDA; sin número, SIMULADA.
// ----------------------------------------------------------------------------
export const addFactura = async (req, res) => {
  const transaction = await db.transaction();
  let confirmada = false;

  try {
    const {
      cliente_id,
      tipo,
      fecha,
      numero,
      notas,
      remitos,
      lineas,
      cuit_cliente,
      total_externo,
      tipo_cambio,
    } = req.body;

    // ---------- validaciones de cabecera ----------
    const clienteId = Number(cliente_id);
    if (!Number.isSafeInteger(clienteId) || clienteId <= 0) {
      throw fallo(400, 'cliente_id inválido');
    }

    const tipoFinal = (tipo || 'FACTURA').toUpperCase();
    if (!TIPOS_VALIDOS.includes(tipoFinal)) {
      throw fallo(400, `Tipo de comprobante inválido: ${tipo}`);
    }

    if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(String(fecha))) {
      throw fallo(400, 'La fecha es obligatoria (formato YYYY-MM-DD)');
    }

    const numeroLimpio = numero != null && String(numero).trim() !== ''
      ? String(numero).trim()
      : null;
    if (numeroLimpio && numeroLimpio.length > 20) {
      throw fallo(400, 'El número de factura no puede superar los 20 caracteres');
    }

    // CUIT: si el body lo trae se respeta (vacío → null); si no viene,
    // se usa el del cliente como snapshot.
    let cuitFinal = null;
    if (cuit_cliente !== undefined) {
      cuitFinal = cuit_cliente != null && String(cuit_cliente).trim() !== ''
        ? String(cuit_cliente).trim()
        : null;
      if (cuitFinal && cuitFinal.length > 20) {
        throw fallo(400, 'El CUIT no puede superar los 20 caracteres');
      }
    }

    let totalExterno = null;
    if (total_externo != null && total_externo !== '') {
      totalExterno = Number(total_externo);
      if (!Number.isFinite(totalExterno) || totalExterno < 0) {
        throw fallo(400, 'total_externo inválido');
      }
    }

    const listaRemitos = Array.isArray(remitos) ? remitos : [];
    const listaLineas = Array.isArray(lineas) ? lineas : [];

    if (listaRemitos.length > 0 && listaLineas.length > 0) {
      throw fallo(400, 'No se puede mezclar facturación por remito y por ítem en la misma factura');
    }
    if (tipoFinal === 'FACTURA' && listaRemitos.length === 0 && listaLineas.length === 0) {
      throw fallo(400, 'Una factura debe incluir al menos un remito o un detalle por ítem');
    }
    if (tipoFinal === 'ANTICIPO' && (listaRemitos.length > 0 || listaLineas.length > 0)) {
      throw fallo(400, 'Un anticipo no tiene remitos asociados');
    }

    const cliente = await Clientes.findByPk(clienteId, { transaction });
    if (!cliente) {
      throw fallo(404, 'Cliente no encontrado');
    }
    if (cuit_cliente === undefined) {
      cuitFinal = cliente.cuil_cuit ?? null;
    }

    // ---------- unicidad del número de factura (entre no anuladas) ----------
    if (numeroLimpio) {
      const enUso = await Facturas.findOne({
        where: { company_id: 1, numero: numeroLimpio, estado: ESTADOS_NO_ANULADOS },
        transaction,
      });
      if (enUso) {
        throw fallo(409, `El número de factura ${numeroLimpio} ya está en uso`);
      }
    }

    const filasDetalle = [];
    let cotizacion = null;

    if (listaLineas.length > 0) {
      // ---------- facturación POR ÍTEM (nueva) ----------
      // Lock de remito_items → validaciones → saldos → cotización con
      // precios vigentes al momento de facturar.
      const preparado = await prepararFacturacionPorItem({
        clienteId,
        fecha,
        lineas: listaLineas,
        transaction,
      });
      cotizacion = preparado.cotizacion;
    } else if (listaRemitos.length > 0) {
      // ---------- facturación por REMITO (legado, UI actual) ----------
      const ids = [];
      for (const item of listaRemitos) {
        const id = Number(item?.remito_id);
        if (!Number.isSafeInteger(id) || id <= 0) {
          throw fallo(400, 'remito_id inválido en el detalle');
        }
        if (ids.includes(id)) {
          throw fallo(400, 'Hay un remito repetido en la factura');
        }
        ids.push(id);
      }

      if (ids.length > 0) {
        const remitosBD = await Remitos.findAll({
          where: { id: { [Op.in]: ids } },
          lock: transaction.LOCK.UPDATE,
          transaction,
        });
        const porId = new Map(remitosBD.map((r) => [r.id, r]));
        const saldos = await calcularSaldosFacturacion(ids, { transaction });

        for (const item of listaRemitos) {
          const id = Number(item.remito_id);
          const remito = porId.get(id);

          if (!remito) {
            throw fallo(404, `Remito #${id} no encontrado`);
          }
          if (remito.status !== 'COMPLETADO') {
            throw fallo(400, `El remito ${remito.remito_number} debe estar completado para facturarlo (estado actual: ${remito.status})`);
          }
          if (remito.destination_warehouse_id) {
            throw fallo(400, `El remito ${remito.remito_number} es una transferencia interna y no se factura`);
          }
          if (Number(remito.destination_client_id) !== clienteId) {
            throw fallo(400, `El remito ${remito.remito_number} pertenece a otro cliente`);
          }

          const cantidad = parseFloat(item.cantidad_facturada);
          if (!Number.isFinite(cantidad) || cantidad <= 0) {
            throw fallo(400, `Cantidad facturada inválida para el remito ${remito.remito_number}`);
          }

          // El saldo facturable descuenta también lo RESERVADO en prefacturas.
          const saldo = saldos[id]?.disponible_real ?? saldos[id]?.saldo ?? 0;
          const pendiente = saldos[id]?.saldo ?? 0;
          if (cantidad > saldo + 0.0001) {
            const reservado = saldos[id]?.reservado ?? 0;
            const reservaMsg = reservado > 0 && reservado < pendiente
              ? ` (${reservado} reservados en prefactura)`
              : '';
            throw fallo(
              400,
              `El remito ${remito.remito_number} tiene un saldo de ${saldo} disponibles${reservaMsg} y se intentan facturar ${cantidad}`,
            );
          }

          filasDetalle.push({
            remito_id: id,
            cantidad_facturada: cantidad,
          });
        }
      }
    }

    let tipoCambioFinal = null;
    if (cotizacion?.moneda === 'USD') {
      tipoCambioFinal = Number(tipo_cambio);
      if (!Number.isFinite(tipoCambioFinal) || tipoCambioFinal <= 0) {
        throw fallo(400, 'tipo_cambio debe ser un valor mayor a cero para importes en USD');
      }
      tipoCambioFinal = Number(tipoCambioFinal.toFixed(4));
    }

    // ---------- alta de la factura ----------
    const factura = await Facturas.create(
      {
        company_id: 1,
        cliente_id: clienteId,
        tipo: tipoFinal,
        fecha,
        numero: numeroLimpio,
        cuit_cliente: cuitFinal,
        total_calculado: cotizacion ? cotizacion.total : null,
        total_externo: totalExterno,
        tipo_cambio: tipoCambioFinal,
        // Número cargado = comprobante emitido en el sistema externo.
        estado: numeroLimpio ? 'EMITIDA' : 'SIMULADA',
        notas: notas || null,
        created_by: req.user?.id ?? null,
      },
      { transaction },
    );

    if (cotizacion) {
      // Líneas por ÍTEM con snapshots de precio congelados.
      await FacturaItems.bulkCreate(
        cotizacion.lineas.map((l) => ({
          factura_id: factura.id,
          remito_item_id: l.remitoItemId,
          remito_id: l.remitoId,
          prefactura_item_id: null,
          cantidad_base: l.cantidadBase,
          price_list_id: l.price_list_id,
          precio_neto_unitario: l.precio_neto,
          precio_lista_unitario: l.precio_lista ?? null,
          descuento_tipo: l.descuento_tipo ?? null,
          descuento_valor: l.descuento_valor ?? null,
          porcentaje_iva: l.porcentaje_iva,
          neto: l.neto,
          iva: l.iva,
          total: l.total,
          moneda: cotizacion.moneda,
        })),
        { transaction },
      );
    } else if (filasDetalle.length > 0) {
      // Fila legado por remito (remito_item_id NULL). La facturación
      // por ítem usa el branch de `lineas` de arriba.
      await FacturaItems.bulkCreate(
        filasDetalle.map((fila) => ({
          factura_id: factura.id,
          remito_id: fila.remito_id,
          remito_item_id: null,
          cantidad_base: fila.cantidad_facturada,
        })),
        { transaction },
      );
    }

    await transaction.commit();
    confirmada = true;

    const completa = await Facturas.findByPk(factura.id, {
      include: incluirClienteYRemitos,
    });
    return res.status(201).json(completa);
  } catch (error) {
    if (!confirmada) {
      await transaction.rollback();
    }
    if (error.status) {
      return res.status(error.status).json({
        message: error.message,
        ...(error.detalles ? { detalles: error.detalles } : {}),
      });
    }
    if (error.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ message: 'El número de factura ya está en uso' });
    }
    return res.status(400).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// PUT /stock/facturas/:id/datos  (solo Administrador)
//   Body parcial: { numero?, cuit_cliente?, total_externo?, fecha?, notas? }
//   Cargar el número pasa la factura a EMITIDA; quitarlo vuelve a SIMULADA.
//   total_calculado NUNCA se edita a mano (lo calcula el sistema).
// ----------------------------------------------------------------------------
export const actualizarDatosFactura = async (req, res) => {
  const transaction = await db.transaction();
  let confirmada = false;
  try {
    const factura = await Facturas.findByPk(req.params.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!factura) {
      throw fallo(404, 'Factura no encontrada');
    }
    if (factura.estado === 'ANULADA') {
      throw fallo(400, 'No se puede modificar una factura anulada');
    }

    const body = req.body ?? {};
    const cambios = {};

    if ('numero' in body) {
      const numero = body.numero != null && String(body.numero).trim() !== ''
        ? String(body.numero).trim()
        : null;
      if (numero && numero.length > 20) {
        throw fallo(400, 'El número de factura no puede superar los 20 caracteres');
      }
      if (numero && numero !== factura.numero) {
        const enUso = await Facturas.findOne({
          where: {
            company_id: 1,
            numero,
            estado: ESTADOS_NO_ANULADOS,
            id: { [Op.ne]: factura.id },
          },
          transaction,
        });
        if (enUso) {
          throw fallo(409, `El número de factura ${numero} ya está en uso`);
        }
      }
      cambios.numero = numero;
      cambios.estado = numero ? 'EMITIDA' : 'SIMULADA';
    }

    if ('cuit_cliente' in body) {
      const cuit = body.cuit_cliente != null && String(body.cuit_cliente).trim() !== ''
        ? String(body.cuit_cliente).trim()
        : null;
      if (cuit && cuit.length > 20) {
        throw fallo(400, 'El CUIT no puede superar los 20 caracteres');
      }
      cambios.cuit_cliente = cuit;
    }

    if ('total_externo' in body) {
      if (body.total_externo == null || body.total_externo === '') {
        cambios.total_externo = null;
      } else {
        const n = Number(body.total_externo);
        if (!Number.isFinite(n) || n < 0) {
          throw fallo(400, 'total_externo inválido');
        }
        cambios.total_externo = n;
      }
    }

    if ('fecha' in body) {
      if (!body.fecha || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.fecha))) {
        throw fallo(400, 'La fecha es obligatoria (formato YYYY-MM-DD)');
      }
      cambios.fecha = String(body.fecha);
    }

    if ('notas' in body) {
      cambios.notas = body.notas ?? null;
    }

    if (Object.keys(cambios).length === 0) {
      await transaction.rollback();
      const sinCambios = await Facturas.findByPk(factura.id, {
        include: incluirClienteYRemitos,
      });
      return res.json(sinCambios);
    }

    Object.assign(factura, cambios);
    await factura.save({ transaction });
    await transaction.commit();
    confirmada = true;

    const completa = await Facturas.findByPk(factura.id, {
      include: incluirClienteYRemitos,
    });
    res.json(completa);
  } catch (error) {
    if (!confirmada) await transaction.rollback();
    if (error.status) {
      return res.status(error.status).json({ message: error.message });
    }
    if (error.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ message: 'El número de factura ya está en uso' });
    }
    res.status(400).json({ message: error.message });
  }
};

// ----------------------------------------------------------------------------
// PUT /stock/facturas/:id/anular  (solo Administrador)
//   Pasa la factura a ANULADA y libera sus remitos (las filas de
//   factura_items quedan, pero dejan de contar para los saldos).
//   Si la factura nació de una prefactura, sus ítems vuelven a
//   RESERVADA y el encabezado de la prefactura también (decisión de
//   negocio: anular la factura devuelve la reserva).
// ----------------------------------------------------------------------------
export const anularFactura = async (req, res) => {
  const transaction = await db.transaction();
  try {
    const factura = await Facturas.findByPk(req.params.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!factura) {
      await transaction.rollback();
      return res.status(404).json({ message: 'Factura no encontrada' });
    }
    if (factura.estado === 'ANULADA') {
      await transaction.rollback();
      return res.status(400).json({ message: 'La factura ya está anulada' });
    }

    factura.estado = 'ANULADA';
    await factura.save({ transaction });

    // ---------- reversión de origen en prefactura ----------
    const itemsOrigen = await FacturaItems.findAll({
      where: { factura_id: factura.id, prefactura_item_id: { [Op.ne]: null } },
      transaction,
    });
    if (itemsOrigen.length > 0) {
      const piIds = itemsOrigen.map((i) => i.prefactura_item_id);
      const pis = await PrefacturaItems.findAll({
        where: { id: { [Op.in]: piIds } },
        include: [{ model: Prefacturas, as: 'prefactura' }],
        transaction,
      });
      const preIds = [...new Set(pis.map((p) => p.prefactura_id))];

      // Orden de lock estable: factura → prefacturas → ítems.
      await Prefacturas.findAll({
        where: { id: { [Op.in]: preIds } },
        lock: transaction.LOCK.UPDATE,
        transaction,
      });

      await PrefacturaItems.update(
        { estado: 'RESERVADA' },
        { where: { id: { [Op.in]: piIds }, estado: 'CONVERTIDA' }, transaction },
      );

      for (const preId of preIds) {
        const itemsPrefactura = await PrefacturaItems.findAll({
          where: { prefactura_id: preId },
          transaction,
        });
        const nuevoEstado = deriveEstadoPrefactura(itemsPrefactura);
        const prefactura = pis.find((p) => p.prefactura_id === preId)?.prefactura;
        if (prefactura && prefactura.estado !== nuevoEstado) {
          prefactura.estado = nuevoEstado;
          await prefactura.save({ transaction });
        }
      }
    }

    await transaction.commit();

    const completa = await Facturas.findByPk(factura.id, {
      include: incluirClienteYRemitos,
    });
    res.json(completa);
  } catch (error) {
    await transaction.rollback();
    res.status(500).json({ message: error.message });
  }
};
