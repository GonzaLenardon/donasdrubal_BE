import { administrativeSecurity as security } from '../services/administrativeSecurity.js';
import { administrativeResponse, requestId } from './administrativeHttp.js';

const addRole = (req, res) => administrativeResponse(res, () => security.createRole(req.user?.id, req.body), { status: 201, wrap: (newUser) => ({ message: 'Rol creado exitosamente', newUser }) });
const updateRole = (req, res) => administrativeResponse(res, () => security.updateRole(req.user?.id, requestId(req, 'role_id'), req.body), { wrap: (data) => ({ message: 'Rol actualizado exitosamente', data }) });
const deleteRole = (req, res) => administrativeResponse(res, () => security.deleteRole(req.user?.id, requestId(req, 'role_id')), { wrap: () => ({ message: 'Rol eliminado exitosamente' }) });
const allRoles = (req, res) => administrativeResponse(res, () => security.listRoles(req.user?.id), { wrap: (data) => ({ message: 'Roles obtenidos correctamente', data }) });
const getRole = (req, res) => administrativeResponse(res, () => security.listRoles(req.user?.id, requestId(req, 'role_id')), { wrap: (data) => ({ message: 'Rol encontrado', data }) });
export { addRole, updateRole, deleteRole, allRoles, getRole };
