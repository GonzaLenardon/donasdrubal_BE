import TipoClientes from '../models/tipoClientes.js';
import Users from '../models/users.js';
import Clientes from '../models/clientes.js';
import { crearAlerta } from './alertas.js';
import { commercialAccounts } from '../services/commercialAccounts.js';
import { administrativeResponse } from './administrativeHttp.js';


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

const addClient = (req, res) => administrativeResponse(res,
  () => commercialAccounts.create(req.user?.id, req.body, {
    notify: async (data) => {
      const result = await crearAlerta(buildAlertaClienteCreado(data));
      if (result.emailError) throw new Error('COMMUNICATION_DELIVERY_FAILED');
      return result;
    },
  }), { status: 201 });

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


const upCliente = (req, res) => administrativeResponse(res,
  () => commercialAccounts.update(req.user?.id, req.params.cliente_id, req.body));

const deleteClient = (req, res) => administrativeResponse(res,
  () => commercialAccounts.delete(req.user?.id, req.params.id ?? req.params.cliente_id));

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
