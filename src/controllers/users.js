import { Users, Roles } from '../models/index.js';
import jwt from 'jsonwebtoken';
import AuditLogService from '../services/AuditLogService.js';
import { administrativeSecurity as security } from '../services/administrativeSecurity.js';
import { administrativeResponse, requestId } from './administrativeHttp.js';

const addUser = (req, res) => administrativeResponse(res, () => security.createUser(req.user?.id, req.body), {
  status: 201, wrap: (data) => ({ message: 'Usuario creado exitosamente', data }),
});
const updateUser = (req, res) => administrativeResponse(res, () => security.updateUser(req.user?.id, requestId(req, 'id'), req.body), {
  wrap: () => ({ message: 'Usuario actualizado exitosamente' }),
});
const allUsers = (req, res) => administrativeResponse(res, () => security.listUsers(req.user?.id), {
  wrap: (data) => ({ message: 'Usuarios obtenidos correctamente', data }),
});
const getUser = (req, res) => administrativeResponse(res, () => security.listUsers(req.user?.id, requestId(req, 'user_id')), {
  wrap: (data) => ({ message: 'Usuario obtenido correctamente', data }),
});
const pruebaUser = (req, res) => res.status(200).json({ message: 'Servicio de usuarios' });

// Selector heredado de negocio: no habilita administración ni se amplía aquí.
const allIngenieros = async (req, res) => {
  try {
    const resp = await Users.findAll({ attributes: ['id', 'nombre'], include: [{
      model: Roles, as: 'roles', attributes: [], where: { codigo: 'INGENIERO' }, through: { attributes: [] },
    }] });
    return res.status(200).json({ message: 'Usuarios ingenieros obtenidos correctamente', data: resp });
  } catch { return res.status(500).json({ error: 'Error al obtener ingenieros' }); }
};

const login = async (req, res) => {
  const { email, password } = req.body;

  try {
    const x = await Roles.findAll();
    console.log('roles', x);

    const user = await Users.findOne({
      where: { email },
      include: {
        model: Roles,
        as: 'roles',
        attributes: ['id', 'nombre'],
        through: { attributes: [] }, // oculta user_roles
      },
    });
    if (!user) return res.status(400).json({ mensaje: 'Datos invalidos' });

    const isValid = await user.validatePass(password);

    if (!isValid) return res.status(400).json({ mensaje: 'Datos invalidos' });

    const payload = {
      id: user.id,
      email: user.email,
      rol: user.roles[0]?.nombre,
    };
    console.log('Payload JWT:', payload);
    console.log('Payload JWT:', user.roles);

    const token = jwt.sign(payload, process.env.SECRET, { expiresIn: '8h' });
    await AuditLogService.record({
      actor: { id: user.id, type: 'user' }, module: 'AUTH', action: 'LOGIN',
      entityType: 'users', entityId: user.id, description: 'Inicio de sesión exitoso',
      newValues: { email: user.email },
    });

    /*
    console.log(
      'sameSite',
      process.env.NODE_ENV === 'production' ? 'None' : 'Lax'
    ); */

    res
      .cookie('Token', token, {
        /*  httpOnly: true, */
        httpOnly: true, // 🔥 Permite que document.cookie lo lea
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'Lax', // 👈 Funciona en localhost sin HTTPS
        maxAge: 4 * 60 * 60 * 1000,
      })
      .status(200)
      .json({
        ok: true,
        user: user.name,
        id: user.id,
        email: user.email,
        rol: user.roles[0]?.nombre,
        mensaje: 'Autorizado',
        token: token,
      });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Error en el servidor' });
  }
};

const verify = async (req, res) => {
  const token = req.cookies.Token;
  if (!token) return res.sendStatus(401);

  try {
    jwt.verify(token, process.env.SECRET);
    res.sendStatus(200); // válido
  } catch {
    res.sendStatus(401); // token inválido / expirado
  }
};

const logout = async (req, res) => {
  try {
    // Limpiar la cookie
    res.clearCookie('Token', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production', // Solo secure en producción

      sameSite: 'Lax',
      path: '/',
    });

    await AuditLogService.record({
      actor: req.user ? { id: req.user.id, type: 'user' } : null,
      module: 'AUTH', action: 'LOGOUT', entityType: 'users', entityId: req.user?.id ?? null,
      description: 'Cierre de sesión',
    });

    // Si usas sesiones, también destruirlas
    // req.session?.destroy();

    return res.status(200).json({
      message: 'Sesión cerrada correctamente',
      success: true,
    });
  } catch (error) {
    console.error('Error en logout:', error);
    return res.status(500).json({
      message: 'Error al cerrar sesión',
      success: false,
    });
  }
};

export {
  addUser,
  updateUser,
  allUsers,
  allIngenieros,
  getUser,
  pruebaUser,
  login,
  verify,
  logout,
};
