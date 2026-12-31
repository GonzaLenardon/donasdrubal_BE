import { Op } from 'sequelize';
import { validId, roleCodeValid, fail } from './administrativePolicy.js';

// Compartido con los escritores administrativos: conservar orden y FOR UPDATE.
export async function readAuthorizationState(models, { actorId, userIds = [], transaction = null, lock = !!transaction, userAttributes } = {}) {
  const { Users, Roles, UserRoles, Permissions, RolePermissions } = models;
  const locking = lock ? { lock: transaction.LOCK.UPDATE } : {};
  const roles = await Roles.findAll({ paranoid: false, order: [['id', 'ASC']], transaction, ...locking });
  const ids = [...new Set([validId(actorId, 'actor'), ...userIds.map(id => validId(id))])].sort((a,b) => a-b);
  const users = await Users.findAll({ ...(userAttributes ? { attributes: userAttributes } : {}), where: { id: { [Op.in]: ids } }, paranoid: false, order: [['id', 'ASC']], transaction, ...locking });
  const links = await UserRoles.findAll({ where: { user_id: { [Op.in]: ids } }, order: [['user_id', 'ASC'], ['role_id', 'ASC']], transaction, ...locking });
  const permissions = await Permissions.findAll({ order: [['id', 'ASC']], transaction, ...locking });
  const grants = await RolePermissions.findAll({ order: [['role_id', 'ASC'], ['permission_id', 'ASC']], transaction, ...locking });
  return { roles, users, links, permissions, grants };
}

export function activeRolesFor({ roles, links }, id) {
  const assigned = links.filter(link => link.user_id === Number(id)).map(link => roles.find(role => role.id === link.role_id));
  if (assigned.some(role => !role || !roleCodeValid(role.codigo))) fail('AMBIGUOUS_ROLES', 'Asignaciones de rol ambiguas');
  return assigned.filter(role => !role.deletedAt);
}
