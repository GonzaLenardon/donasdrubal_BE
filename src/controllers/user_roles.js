import { administrativeSecurity as security } from '../services/administrativeSecurity.js';
import { administrativeResponse, requestId } from './administrativeHttp.js';
import { fields } from '../authorization/administrativePolicy.js';

const assignRoleToUser = (req, res) => administrativeResponse(res, () => {
  fields(req.body, ['user_id', 'role_id']);
  return security.assignRole(req.user?.id, requestId(req, 'user_id'), requestId(req, 'role_id'));
}, { status: 201, wrap: () => ({ message: 'Rol asignado correctamente' }) });
const addUserRole = assignRoleToUser;
const downUserRole = (req, res) => administrativeResponse(res, () => security.revokeRole(req.user?.id, requestId(req, 'user_id'), requestId(req, 'role_id')), { wrap: () => ({ message: 'Rol revocado correctamente' }) });
const getUserRoles = (req, res) => administrativeResponse(res, () => security.listUsers(req.user?.id, requestId(req, 'user_id'), true), { wrap: (data) => ({ user: data.nombre, roles: data.roles }) });
const allUserRoles = (req, res) => administrativeResponse(res, () => security.read(req.user?.id, async (ctx) => {
  ctx.requireSA(); return security.models.UserRoles.findAll({ attributes: ['user_id', 'role_id'] });
}));
export { allUserRoles, addUserRole, downUserRole, assignRoleToUser, getUserRoles };
