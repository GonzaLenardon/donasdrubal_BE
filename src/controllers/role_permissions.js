import { administrativeSecurity as security } from '../services/administrativeSecurity.js';
import { administrativeResponse, requestId } from './administrativeHttp.js';
import { fields } from '../authorization/administrativePolicy.js';

// Las rutas permanecen comentadas: adecuar el escritor no habilita el endpoint.
const allRolePermissions = (req, res) => administrativeResponse(res, () => security.read(req.user?.id, async (ctx) => {
  ctx.requireSA(); return ctx.grants.map((row) => row.get({ plain: true }));
}));
const addRolePermission = (req, res) => administrativeResponse(res, () => {
  fields(req.body, ['role_id', 'permission_id', 'scope_code']);
  return security.grantAction(req.user?.id, 'create', requestId(req, 'role_id'), requestId(req, 'permission_id'), req.body.scope_code);
}, { status: 201 });
const updateRolePermission = (req, res) => administrativeResponse(res, () => {
  fields(req.body, ['role_id', 'permission_id', 'scope_code']);
  return security.grantAction(req.user?.id, 'update', requestId(req, 'role_id'), requestId(req, 'permission_id'), req.body.scope_code);
});
const downRolePErmission = (req, res) => administrativeResponse(res, () => security.grantAction(req.user?.id, 'delete', requestId(req, 'role_id'), requestId(req, 'permission_id')), { wrap: () => ({ message: 'Concesión revocada' }) });
export { allRolePermissions, addRolePermission, updateRolePermission, downRolePErmission };

