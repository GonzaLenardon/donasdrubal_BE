import crypto from 'crypto'; 
import { ROLES } from '../config/constants/roles.js';
import Roles from '../models/roles.js';
import UserRoles from '../models/user_roles.js';
import { createUser } from '../services/model/userService.js';
import db from '../config/database.js';
import TipoClientes from '../models/tipoClientes.js';
import ClienteIngenieros from '../models/clientesIngenieros.js';
import Users from '../models/users.js';
import Clientes from '../models/clientes.js';
import PriceLists from '../models/priceLists.js';
import Notas from '../models/Notas.js';
import Alertas from '../models/alertas.js';
import { Op } from 'sequelize';
import { crearAlerta } from './alertas.js';


// const bcrypt = require('bcrypt');

const buildAlertaClienteCreado = ({
  cliente,
  ingenieroId,
  usuarioFromId,
}) => {
  const now = new Date();

  return {
    usuario_from_id: usuarioFromId ?? 0,
    usuario_to_id: ingenieroId,
    entidad_tipo: 'cliente',
    entidad_id: cliente.id,
    tipo_alerta: 'cliente_creado',
    categoria: 'clientes',
    estado: 'PENDIENTE',
    prioridad: 'NORMAL',
    titulo: 'Alta de cliente',
    mensaje: `Se dio de alta el cliente ${cliente.razon_social}.`,
    fecha_alerta: now,
    fecha_evento: now,
    fecha_vencimiento: null,
    requiere_accion: true,
    accion_texto: 'Ver cliente',
    url_accion: `/clientes/${cliente.id}/dashboard`,
    observaciones: null,
    metadata: {
      cliente_id: cliente.id,
      cliente_nombre: cliente.razon_social,
      ingeniero_id: ingenieroId,
      creado_por: usuarioFromId ?? 0,
    },
  };
};

const addClient = async (req, res) => {
  console.log('📝 Crear cliente - Body:', req.body);

  const { ingenieros, tipoCliente, ...clienteData } = req.body;

  try {
    // Validaciones
    if (!Array.isArray(ingenieros) || ingenieros.length === 0) {
      return res.status(400).json({
        ok: false,
        mensaje: 'Debe asignar al menos un ingeniero',
      });
    }

    if (ingenieros.length > 1) {
      const tienePrincipal = ingenieros.some((ing) => ing.es_principal);
      if (!tienePrincipal) {
        return res.status(400).json({
          ok: false,
          mensaje: 'Debe seleccionar un ingeniero principal',
        });
      }
    }

    // Lista de precios (opcional): debe existir y estar activa.
    if (clienteData.price_list_id !== undefined) {
      const listaVacia =
        clienteData.price_list_id === null || clienteData.price_list_id === '';
      const priceListId = listaVacia ? null : Number(clienteData.price_list_id);
      if (!listaVacia && (!Number.isSafeInteger(priceListId) || priceListId <= 0)) {
        return res.status(400).json({
          ok: false,
          mensaje: 'La lista de precios indicada es inválida',
        });
      }
      if (priceListId !== null) {
        const lista = await PriceLists.findByPk(priceListId);
        if (!lista || !lista.activo) {
          return res.status(400).json({
            ok: false,
            mensaje: 'La lista de precios indicada no existe o está desactivada',
          });
        }
      }
      clienteData.price_list_id = priceListId;
    }

    // Crear cliente
    const nuevoCliente = await Clientes.create({ ...clienteData, tipo_registro: 'cliente' });

    // Crear relaciones con ingenieros
    const relacionesIngenieros = ingenieros.map((ing) => ({
      cliente_id: nuevoCliente.id,
      user_id: parseInt(ing.user_id),
      es_principal: !!ing.es_principal,
    }));

    await ClienteIngenieros.bulkCreate(relacionesIngenieros);


    // ✅ Crear usuario asociado al cliente
    const passwordAleatorio = crypto.randomBytes(6).toString('hex'); 
    const usuarioCliente = await Users.create(
      {
        nombre: nuevoCliente?.razon_social || 'Cliente sin nombre',
        email: nuevoCliente?.email || 'sinmail@donasdrubal.local',
        password: nuevoCliente?.password || passwordAleatorio, // Contraseña aleatoria
        telefono: nuevoCliente?.telefono || '0', // Teléfono por defecto
      },

    );
    const roles = await Roles.findOne({
      where: { nombre: { [Op.like]: '%Cliente%' } },
    });
    const role_id = roles ? roles.id : 3; // ID del rol "Cliente" (ajustar según tu base de datos)
    // Crear relación user_roles
    await UserRoles.create(
      {
        user_id: usuarioCliente.id, //new user_id
        role_id: role_id,
      },
    );
    await nuevoCliente.update({ user_id: usuarioCliente.id });
// Enviar alertas a los ingenieros
    const alertasPromises = ingenieros.map(async (ingeniero) => {
      const ingenieroId = parseInt(ingeniero.user_id, 10);
      const alertaClienteCreado = buildAlertaClienteCreado({
        cliente: nuevoCliente,
        ingenieroId,
        usuarioFromId: req.user?.id,
      });

      return crearAlerta(alertaClienteCreado);
    });

    const alertasResultados = await Promise.all(alertasPromises);
    const alertas = alertasResultados.map(({ alerta, emailEnviado, emailError }) => ({
      id: alerta.id,
      usuario_to_id: alerta.usuario_to_id,
      emailEnviado,
      emailError,
    }));

    // Cargar cliente con ingenieros
    const clienteCompleto = await Clientes.findByPk(nuevoCliente.id, {
      include: [
        {
          model: Users,
          as: 'ingenieros',
          through: {
            attributes: ['es_principal'],
          },
          attributes: ['id', 'nombre', 'email'],
        },
        {
          model: TipoClientes,
          as: 'tipoCliente',
          attributes: ['id', 'tipoClientes'],
        },
      ],
    });

    return res.status(201).json({
      ok: true,
      mensaje: 'Cliente creado exitosamente',
      cliente: clienteCompleto,
      alertas,
    });
  } catch (error) {
    console.error('❌ Error al crear cliente:', error);
    return res.status(500).json({
      ok: false,
      mensaje: 'Error al crear cliente',
      error: error.message,
    });
  }
};

// Listar clientes con usuario
/* const allClientes = async (req, res) => {
  console.log('Usuario', req.user);

  const { id } = req.user;

  try {
    const clientes = await Clientes.findAll({
      include: [
        {
          model: Users,
          as: 'ingenieros',
          through: {
            attributes: ['es_principal'],
          },
          attributes: ['id', 'nombre', 'email'],
        },
        {
          model: TipoClientes,
          as: 'tipoCliente',
          attributes: ['id', 'tipoClientes'],
        },
      ],
      order: [['razon_social', 'ASC']],
    });

    // Formatear respuesta para incluir es_principal en cada ingeniero
    const clientesFormateados = clientes.map((cliente) => {
      const clienteJSON = cliente.toJSON();

      if (clienteJSON.ingenieros) {
        clienteJSON.ingenieros = clienteJSON.ingenieros.map((ing) => ({
          user_id: ing.id,
          nombre: ing.nombre,
          email: ing.email,
          es_principal: ing.ClienteIngenieros?.es_principal || false,
        }));
      }

      return clienteJSON;
    });

    return res.json({
      ok: true,
      data: clientesFormateados,
    });
  } catch (error) {
    console.error('❌ Error al obtener clientes:', error);
    return res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
}; */

const allClientes = async (req, res) => {
  try {
    const { id, rol } = req.user;

    const clientes = await Clientes.findAll({
      include: [
        {
          model: Users,
          as: 'ingenieros',
          attributes: ['id', 'nombre', 'email'],

          where: rol === 'Ingeniero' ? { id } : undefined,
          through: {
            attributes: ['es_principal'],
          },
        },
        {
          model: TipoClientes,
          as: 'tipoCliente',
          attributes: ['id', 'tipoClientes'],
        },
      ],
      order: [['razon_social', 'ASC']],
    });

    const clientesFormateados = clientes.map((cliente) => {
      const clienteJSON = cliente.toJSON();

      clienteJSON.ingenieros =
        clienteJSON.ingenieros?.map((ing) => ({
          user_id: ing.id,
          nombre: ing.nombre,
          email: ing.email,
          es_principal: ing.ClienteIngenieros?.es_principal ?? false,
        })) || [];

      return clienteJSON;
    });

    return res.json({
      ok: true,
      data: clientesFormateados,
    });
  } catch (error) {
    console.error('❌ Error al obtener clientes:', error);

    return res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
};

// Actualizar cliente + usuario
/* const upCliente = async (req, res) => {
  console.log('📝 Actualizar cliente - Body:', req.body);
  console.log('📝 Actualizar cliente - Params:', req.params);

  try {
    // 1️⃣ Obtener ID de los parámetros
    const id = req.params.cliente_id; // 👈 Corregido: extraer id del objeto

    // Validar que exista el ID
    if (!id) {
      return res.status(400).json({
        ok: false,
        mensaje: 'ID del cliente es requerido',
      });
    }

    // 2️⃣ Buscar cliente
    const cliente = await Cliente.findByPk(id);

    if (!cliente) {
      return res.status(404).json({
        ok: false,
        mensaje: 'Cliente no encontrado',
      });
    }

    // 3️⃣ Actualizar cliente con los datos del body
    await cliente.update(req.body);

    console.log('✅ Cliente actualizado:', cliente.id);

    // 4️⃣ Responder
    res.json({
      ok: true,
      mensaje: 'Cliente actualizado exitosamente',
      cliente, // 👈 Corregido: devolver "cliente", no "client" ni "user"
    });
  } catch (error) {
    console.error('❌ Error al actualizar cliente:', error);
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
}; */

const upCliente = async (req, res) => {
  console.log('📝 Actualizar cliente - Body:', req.body);
  console.log('📝 Actualizar cliente - Params:', req.params);

  const { ingenieros, ...clienteData } = req.body;
  const { cliente_id } = req.params;

  try {
    if (!cliente_id) {
      return res.status(400).json({
        ok: false,
        mensaje: 'ID del cliente es requerido',
      });
    }

    // Buscar cliente
    const cliente = await Clientes.findByPk(cliente_id);

    if (!cliente) {
      return res.status(404).json({
        ok: false,
        mensaje: 'Cliente no encontrado',
      });
    }

    // Validar ingenieros
    if (Array.isArray(ingenieros)) {
      if (ingenieros.length === 0) {
        return res.status(400).json({
          ok: false,
          mensaje: 'Debe asignar al menos un ingeniero',
        });
      }

      if (ingenieros.length > 1) {
        const tienePrincipal = ingenieros.some((ing) => ing.es_principal);
        if (!tienePrincipal) {
          return res.status(400).json({
            ok: false,
            mensaje: 'Debe seleccionar un ingeniero principal',
          });
        }
      }
    }

    // Lista de precios (opcional): debe existir y estar activa.
    if (clienteData.price_list_id !== undefined) {
      const listaVacia =
        clienteData.price_list_id === null || clienteData.price_list_id === '';
      const priceListId = listaVacia ? null : Number(clienteData.price_list_id);
      if (!listaVacia && (!Number.isSafeInteger(priceListId) || priceListId <= 0)) {
        return res.status(400).json({
          ok: false,
          mensaje: 'La lista de precios indicada es inválida',
        });
      }
      if (priceListId !== null) {
        const lista = await PriceLists.findByPk(priceListId);
        if (!lista || !lista.activo) {
          return res.status(400).json({
            ok: false,
            mensaje: 'La lista de precios indicada no existe o está desactivada',
          });
        }
      }
      clienteData.price_list_id = priceListId;
    }

    // Actualizar datos del cliente
    await cliente.update(clienteData);

    // Actualizar ingenieros
    if (Array.isArray(ingenieros)) {
      // Eliminar relaciones anteriores
      await ClienteIngenieros.destroy({
        where: { cliente_id },
      });

      // Crear nuevas relaciones
      const relacionesIngenieros = ingenieros.map((ing) => ({
        cliente_id: parseInt(cliente_id),
        user_id: parseInt(ing.user_id),
        es_principal: !!ing.es_principal,
      }));

      await ClienteIngenieros.bulkCreate(relacionesIngenieros);
    }

    // Cargar cliente actualizado con ingenieros
    const clienteActualizado = await Clientes.findByPk(cliente_id, {
      include: [
        {
          model: Users,
          as: 'ingenieros',
          through: {
            attributes: ['es_principal'],
          },
          attributes: ['id', 'nombre', 'email'],
        },
        {
          model: TipoClientes,
          as: 'tipoCliente',
          attributes: ['id', 'tipoClientes'],
        },
      ],
    });

    return res.json({
      ok: true,
      mensaje: 'Cliente actualizado exitosamente',
      cliente: clienteActualizado,
    });
  } catch (error) {
    console.error('❌ Error al actualizar cliente:', error);
    return res.status(500).json({
      ok: false,
      mensaje: 'Error al actualizar cliente',
      error: error.message,
    });
  }
};

//  Eliminar cliente + usuario
const deleteClient = async (req, res) => {
  const clientId = Number(req.params.id ?? req.params.cliente_id);

  if (!clientId) {
    return res.status(400).json({
      ok: false,
      mensaje: 'ID del cliente es requerido',
    });
  }

  const transaction = await db.transaction();

  try {
    const client = await Clientes.findByPk(clientId, {
      transaction,
      paranoid: false,
    });

    if (!client) {
      await transaction.rollback();
      return res.status(404).json({
        ok: false,
        mensaje: 'Cliente no encontrado',
      });
    }

    const [maquinasCount, pozosCount, jornadasCount] = await Promise.all([
      db.models.Maquinas.count({
        where: {
          cliente_id: clientId,
          deletedAt: null,
        },
        transaction,
      }),
      db.models.Pozo.count({
        where: {
          cliente_id: clientId,
          deletedAt: null,
        },
        transaction,
      }),
      db.models.Jornada.count({
        where: {
          cliente_id: clientId,
          deletedAt: null,
        },
        transaction,
      }),
    ]);

    if (maquinasCount > 0 || pozosCount > 0 || jornadasCount > 0) {
      await transaction.rollback();
      return res.status(409).json({
        ok: false,
        mensaje: 'No se puede eliminar el cliente porque tiene registros asociados.',
        detalles: {
          maquinas: maquinasCount,
          pozos: pozosCount,
          jornadas: jornadasCount,
        },
      });
    }

    const clienteUserId = client.user_id ? Number(client.user_id) : null;

    await Promise.all([
      Notas.destroy({
        where: { cliente_id: clientId },
        transaction,
      }),
      Alertas.destroy({
        where: {
          entidad_tipo: 'cliente',
          entidad_id: clientId,
        },
        force: true,
        transaction,
      }),
      ClienteIngenieros.destroy({
        where: { cliente_id: clientId },
        transaction,
      }),
      clienteUserId
        ? UserRoles.destroy({
            where: {
              user_id: clienteUserId,
            },
            transaction,
          })
        : Promise.resolve(),
      clienteUserId
        ? Users.destroy({
            where: {
              id: clienteUserId,
            },
            transaction,
          })
        : Promise.resolve(),
    ]);

    await Clientes.destroy({
      where: { id: clientId },
      transaction,
    });

    await transaction.commit();

    return res.status(200).json({
      ok: true,
      mensaje: 'Cliente eliminado correctamente.',
      usuario_id: clienteUserId,
    });
  } catch (error) {
    await transaction.rollback();
    console.error('❌ Error al eliminar cliente', error);
    return res.status(500).json({
      ok: false,
      mensaje: 'Error al eliminar cliente',
      error: error.message,
    });
  }
};

const getCliente = async (req, res) => {
  const id = req.params.cliente_id;

  try {
    const resp = await Clientes.findOne({ where: { id } });

    if (!resp) {
      return res.status(404).json({ error: 'Cliente no encontrado' });
    }

    return res.status(200).json({
      message: 'Cliente obtenido correctamente',
      data: resp,
    });
  } catch (error) {
    return res.status(500).json({
      error: 'Error en el servidor',
      details: error.message,
    });
  }
};

export { addClient, allClientes, upCliente, getCliente, deleteClient };
