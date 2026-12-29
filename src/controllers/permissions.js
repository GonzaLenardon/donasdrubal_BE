import { administrativeSecurity as security } from '../services/administrativeSecurity.js';
import { administrativeResponse, requestId } from './administrativeHttp.js';

const allPermissions = (req, res) => administrativeResponse(res, () => security.permissionAction(req.user?.id, 'list'));
const getPermissionById = (req, res) => administrativeResponse(res, () => security.permissionAction(req.user?.id, 'get', requestId(req, 'permission_id')));
const addPermission = (req, res) => administrativeResponse(res, () => security.permissionAction(req.user?.id, 'create', null, req.body), { status: 201 });
const updatePermission = (req, res) => administrativeResponse(res, () => security.permissionAction(req.user?.id, 'update', requestId(req, 'permission_id'), req.body));
const downPermission = (req, res) => administrativeResponse(res, () => security.permissionAction(req.user?.id, 'delete', requestId(req, 'permission_id')), { wrap: () => ({ message: 'Permiso eliminado correctamente' }) });
export { allPermissions, getPermissionById, addPermission, updatePermission, downPermission };


