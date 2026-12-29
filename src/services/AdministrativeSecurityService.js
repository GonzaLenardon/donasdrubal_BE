import { Op } from 'sequelize';
import { randomUUID } from 'node:crypto';
import {
  AdministrativeError, fail, validId, fields, text, RESERVED_ROLES, COMMON_ROLES,
  roleCodeValid, canonicalPermission, permissionCode, validateGrant, policyState,
  initialCeiling, administrativeCoverage, isCanonicalContract, safeUser,
} from '../authorization/administrativePolicy.js';

const plain = (row) => row?.get ? row.get({ plain: true }) : row;
const options = (transaction) => ({ transaction, administrativeAuditHandled: true });

export class AdministrativeSecurityService {
  constructor({ models, sequelize, audit, uuid = randomUUID, onLocked = null }) {
    this.models = models; this.db = sequelize; this.audit = audit; this.uuid = uuid; this.onLocked = onLocked;
  }

  async snapshot(actorId, transaction = null, userIds = []) {
    const { Users, Roles, UserRoles, Permissions, RolePermissions } = this.models;
    const lock = transaction ? { lock: transaction.LOCK.UPDATE } : {};
    const roles = await Roles.findAll({ paranoid: false, order: [['id', 'ASC']], transaction, ...lock });
    const ids = [...new Set([validId(actorId, 'actor'), ...userIds.map((id) => validId(id))])].sort((a, b) => a - b);
    const users = await Users.findAll({ where: { id: { [Op.in]: ids } }, paranoid: false, order: [['id', 'ASC']], transaction, ...lock });
    const links = await UserRoles.findAll({ where: { user_id: { [Op.in]: ids } }, order: [['user_id', 'ASC'], ['role_id', 'ASC']], transaction, ...lock });
    const permissions = await Permissions.findAll({ order: [['id', 'ASC']], transaction, ...lock });
    const grants = await RolePermissions.findAll({ order: [['role_id', 'ASC'], ['permission_id', 'ASC']], transaction, ...lock });
    const ctx = { service: this, transaction, roles, users, links, permissions, grants, afterCommit: [], write: options(transaction) };
    ctx.actor = users.find((row) => row.id === Number(actorId) && !row.deletedAt);
    if (!ctx.actor) fail('ACTOR_NOT_ACTIVE', 'La cuenta autenticada no está vigente', 401);
    ctx.rolesFor = (id) => {
      const result = links.filter((link) => link.user_id === Number(id)).map((link) => roles.find((role) => role.id === link.role_id));
      if (result.some((role) => !role || !roleCodeValid(role.codigo))) fail('AMBIGUOUS_ROLES', 'Asignaciones de rol ambiguas');
      return result.filter((role) => !role.deletedAt);
    };
    ctx.actorRoles = ctx.rolesFor(ctx.actor.id);
    if (ctx.actorRoles.some((role) => roles.filter((other) => other.codigo === role.codigo).length !== 1)) fail('AMBIGUOUS_ROLE_CODE', 'Identidad de actor ambigua');
    ctx.isSA = ctx.actorRoles.some((role) => role.codigo === 'SUPERADMIN');
    ctx.isAdmin = ctx.actorRoles.some((role) => role.codigo === 'ADMINISTRADOR');
    ctx.role = (id) => {
      const row = roles.find((role) => role.id === validId(id, 'role_id'));
      if (!row || row.deletedAt || !roleCodeValid(row.codigo)) fail('ROLE_NOT_ACTIVE', 'Rol inexistente o no vigente', 404);
      if (roles.filter((candidate) => candidate.codigo === row.codigo).length !== 1) fail('AMBIGUOUS_ROLE_CODE', 'Código de rol ambiguo');
      return row;
    };
    ctx.roleByCode = (code) => {
      const matches = roles.filter((role) => role.codigo === code);
      if (matches.length !== 1 || matches[0].deletedAt) fail('ROLE_NOT_ACTIVE', 'Identidad de rol no disponible', 409);
      return matches[0];
    };
    ctx.user = (id) => {
      const row = users.find((user) => user.id === validId(id, 'user_id'));
      if (!row || row.deletedAt) fail('USER_NOT_ACTIVE', 'Usuario inexistente o no vigente', 404);
      return row;
    };
    ctx.permission = (id) => {
      const row = permissions.find((p) => p.id === validId(id, 'permission_id'));
      if (!row) fail('PERMISSION_NOT_FOUND', 'Permiso inexistente', 404);
      if (permissions.filter((p) => canonicalPermission(p.nombre) === canonicalPermission(row.nombre)).length !== 1) fail('AMBIGUOUS_PERMISSION', 'Identidad de permiso ambigua', 409);
      return row;
    };
    ctx.roleGrants = (roleId) => grants.filter((grant) => grant.role_id === roleId).map((grant) => ({ ...plain(grant), permission: permissions.find((p) => p.id === grant.permission_id) }));
    ctx.has = (code, scope) => permissions.filter((permission) => canonicalPermission(permission.nombre) === code).length === 1 && ctx.actorRoles.some((role) => ctx.roleGrants(role.id).some((grant) =>
      grant.permission && canonicalPermission(grant.permission.nombre) === code && grant.scope_code === scope
      && policyState(code, scope).compatible && !policyState(code, scope).future));
    ctx.require = (code, scope = 'GLOBAL') => {
      if (!ctx.isSA && (!ctx.isAdmin || !ctx.has(code, scope))) fail('ADMIN_CAPABILITY_REQUIRED', 'Falta autorización administrativa vigente');
    };
    ctx.requireSA = () => { if (!ctx.isSA) fail('SUPERADMIN_REQUIRED', 'Operación exclusiva de Superadmin'); };
    ctx.safeCommonRole = (role) => {
      if (!COMMON_ROLES.includes(role.codigo) || role.deletedAt || roles.filter((other) => other.codigo === role.codigo).length !== 1) return false;
      const ceiling = initialCeiling(role.codigo);
      return ctx.roleGrants(role.id).every((grant) => grant.permission && ceiling.get(grant.permission.nombre) === grant.scope_code
        && policyState(grant.permission.nombre, grant.scope_code).compatible && !policyState(grant.permission.nombre, grant.scope_code).future);
    };
    ctx.commonTarget = (id) => {
      ctx.user(id);
      const targetRoles = ctx.rolesFor(id);
      if (!ctx.isSA && targetRoles.some((role) => !ctx.safeCommonRole(role))) fail('PROTECTED_ACCOUNT', 'Cuenta privilegiada o no clasificada');
      return targetRoles;
    };
    ctx.delegate = (targetId, role) => {
      ctx.require('usuarios.roles.assign');
      if (ctx.isSA) return;
      if (Number(targetId) === ctx.actor.id) fail('SELF_ASSIGNMENT', 'No se permiten cambios en las propias asignaciones');
      ctx.commonTarget(targetId);
      if (!ctx.safeCommonRole(role)) fail('DELEGATION_CEILING', 'El rol no está dentro del techo de delegación');
      const resulting = [...ctx.rolesFor(targetId), role];
      for (const targetRole of resulting) {
        if (!ctx.safeCommonRole(targetRole)) fail('DELEGATION_CEILING', 'Resultado multirrol no delegable');
        for (const grant of ctx.roleGrants(targetRole.id)) {
          const code = grant.permission?.nombre;
          const coverage = administrativeCoverage(code);
          if (!coverage || !ctx.has(code, coverage)) fail('DELEGATION_COVERAGE', 'El actor perdió capacidades o alcance necesarios para delegar');
        }
      }
    };
    ctx.audit = async (action, entityType, entityId, oldValues, newValues) => this.audit.record({
      actor: { id: ctx.actor.id, type: 'user' }, module: 'AUTH', action, entityType, entityId,
      oldValues, newValues, transaction, status: 'SUCCESS',
    });
    return ctx;
  }

  async rejected(actorId, operation, error) {
    let actor = { type: 'system' };
    if (Number.isSafeInteger(Number(actorId)) && Number(actorId) > 0) {
      const row = await this.models.Users.findByPk(Number(actorId));
      if (row) actor = { id: row.id, type: 'user' };
    }
    await this.audit.record({ actor, module: 'AUTH', action: 'ADMIN_REJECT', entityType: 'administrative_operation',
      description: operation + ': ' + (error instanceof AdministrativeError ? error.code : 'OPERATION_FAILED'), status: 'FAILURE' });
    if (error && typeof error === 'object') error.administrativeAuditRecorded = true;
  }

  async mutate(actorId, operation, body, { userIds = [] } = {}) {
    let ctx;
    try {
      const result = await this.db.transaction(async (transaction) => {
        const guard = await this.models.Roles.findAll({ where: { codigo: 'SUPERADMIN' }, paranoid: false,
          order: [['id', 'ASC']], lock: transaction.LOCK.UPDATE, transaction });
        if (guard.length !== 1 || guard[0].deletedAt || guard[0].codigo !== 'SUPERADMIN') fail('SECURITY_LOCK_UNAVAILABLE', 'Identidad de bloqueo administrativo no disponible', 409);
        if (this.onLocked) await this.onLocked({ actorId, operation, transaction });
        const targets = typeof userIds === 'function' ? await userIds(transaction) : userIds;
        ctx = await this.snapshot(actorId, transaction, targets);
        return body(ctx);
      });
      const communications = await Promise.allSettled((ctx?.afterCommit || []).map((notify) => Promise.resolve().then(notify)));
      if (result && typeof result === 'object' && communications.length) result.communications = communications.map((entry) => ({ sent: entry.status === 'fulfilled' }));
      return result;
    } catch (error) {
      try { await this.rejected(actorId, operation, error); }
      catch { fail('AUDIT_UNAVAILABLE', 'No se pudo registrar la operación administrativa', 503); }
      throw error;
    }
  }

  async read(actorId, action) {
    try { return await action(await this.snapshot(actorId)); }
    catch (error) { await this.rejected(actorId, 'READ', error); throw error; }
  }

  async createRole(actorId, body) {
    return this.mutate(actorId, 'CREATE_ROLE', async (ctx) => {
      ctx.requireSA(); fields(body, ['nombre', 'descripcion']);
      const nombre = text(body.nombre, 'nombre', 100), descripcion = text(body.descripcion, 'descripcion', 255, false);
      if (RESERVED_ROLES.includes(nombre.toUpperCase())) fail('RESERVED_ROLE', 'Identidad reservada', 400);
      if (await this.models.Roles.findOne({ where: { nombre }, paranoid: false, transaction: ctx.transaction })) fail('ROLE_EXISTS', 'Nombre de rol ya registrado', 409);
      let codigo;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        codigo = 'CUSTOM_' + this.uuid().replaceAll('-', '').toUpperCase();
        if (!roleCodeValid(codigo)) fail('INVALID_ROLE_CODE', 'Generación de código inválida', 500);
        if (!await this.models.Roles.findOne({ where: { codigo }, paranoid: false, transaction: ctx.transaction })) break;
        codigo = null;
      }
      if (!codigo) fail('ROLE_CODE_COLLISION', 'No se pudo generar un código único', 409);
      const row = await this.models.Roles.create({ nombre, descripcion, codigo }, ctx.write);
      await ctx.audit('CREATE_ROLE', 'roles', row.id, null, plain(row));
      return plain(row);
    });
  }

  async updateRole(actorId, id, body) {
    return this.mutate(actorId, 'UPDATE_ROLE', async (ctx) => {
      ctx.requireSA(); fields(body, ['nombre', 'descripcion']); const role = ctx.role(id);
      const data = {};
      if ('nombre' in body) {
        data.nombre = text(body.nombre, 'nombre', 100);
        if (RESERVED_ROLES.includes(role.codigo) && data.nombre !== role.nombre) fail('RESERVED_ROLE', 'El nombre reservado se conserva durante la transición legacy', 409);
        if (!RESERVED_ROLES.includes(role.codigo) && RESERVED_ROLES.includes(data.nombre.toUpperCase())) fail('RESERVED_ROLE', 'Nombre reservado', 400);
        const other = await this.models.Roles.findOne({ where: { nombre: data.nombre, id: { [Op.ne]: role.id } }, paranoid: false, transaction: ctx.transaction });
        if (other) fail('ROLE_EXISTS', 'Nombre de rol ya registrado', 409);
      }
      if ('descripcion' in body) data.descripcion = text(body.descripcion, 'descripcion', 255, false);
      const old = plain(role); await role.update(data, ctx.write);
      await ctx.audit('UPDATE_ROLE', 'roles', role.id, old, plain(role)); return plain(role);
    });
  }

  async deleteRole(actorId, id) {
    return this.mutate(actorId, 'DELETE_ROLE', async (ctx) => {
      ctx.requireSA(); const role = ctx.role(id);
      if (role.codigo === 'SUPERADMIN') fail('PROTECTED_SUPERADMIN', 'SUPERADMIN no puede eliminarse');
      if (await this.models.UserRoles.count({ where: { role_id: role.id }, transaction: ctx.transaction })
        || ctx.grants.some((g) => g.role_id === role.id)) fail('ROLE_IN_USE', 'El rol tiene usuarios o concesiones', 409);
      await role.destroy(ctx.write); await ctx.audit('DELETE_ROLE', 'roles', role.id, plain(role), { deleted: true });
    });
  }

  async listRoles(actorId, id = null) {
    return this.read(actorId, async (ctx) => {
      ctx.require('roles.view', 'NOT_APPLICABLE');
      const result = ctx.roles.filter((role) => !role.deletedAt && (ctx.isSA || ctx.safeCommonRole(role)));
      if (id !== null) {
        const role = result.find((r) => r.id === validId(id, 'role_id'));
        if (!role) fail('ROLE_NOT_FOUND', 'Rol no disponible', 404); return plain(role);
      }
      return result.map(plain);
    });
  }

  async permissionAction(actorId, action, id, body = {}) {
    const run = async (ctx) => {
      ctx.requireSA();
      if (action === 'list') return ctx.permissions.map(plain);
      if (action === 'get') return plain(ctx.permission(id));
      if (action === 'create') {
        fields(body, ['nombre', 'descripcion']); const nombre = permissionCode(body.nombre);
        const descripcion = text(body.descripcion, 'descripcion', 255, false);
        if (await this.models.Permissions.findOne({ where: { nombre }, transaction: ctx.transaction })) fail('PERMISSION_EXISTS', 'Colisión de identificador de permiso', 409);
        const row = await this.models.Permissions.create({ nombre, descripcion }, ctx.write);
        await ctx.audit('CREATE_PERMISSION', 'permissions', row.id, null, plain(row)); return plain(row);
      }
      const row = ctx.permission(id);
      if (action === 'update') {
        fields(body, ['descripcion']); const old = plain(row);
        await row.update({ descripcion: text(body.descripcion, 'descripcion', 255, false) }, ctx.write);
        await ctx.audit('UPDATE_PERMISSION', 'permissions', row.id, old, plain(row)); return plain(row);
      }
      if (action !== 'delete') fail('INVALID_OPERATION', 'Operación inválida', 400);
      if (ctx.grants.some((g) => g.permission_id === row.id)) fail('PERMISSION_IN_USE', 'El permiso tiene concesiones', 409);
      if (isCanonicalContract(row.nombre)) fail('CANONICAL_PERMISSION', 'El permiso canónico requiere mantenimiento versionado', 409);
      await row.destroy(ctx.write); await ctx.audit('DELETE_PERMISSION', 'permissions', row.id, plain(row), null);
    };
    return ['list', 'get'].includes(action) ? this.read(actorId, run) : this.mutate(actorId, action.toUpperCase() + '_PERMISSION', run);
  }

  async grantAction(actorId, action, roleId, permissionId, scopeCode) {
    return this.mutate(actorId, 'ROLE_PERMISSION_' + action, async (ctx) => {
      ctx.requireSA(); const role = ctx.role(roleId), permission = ctx.permission(permissionId);
      if (role.codigo === 'SUPERADMIN') fail('PROTECTED_SUPERADMIN', 'SUPERADMIN no recibe concesiones individuales');
      const where = { role_id: role.id, permission_id: permission.id };
      const row = await this.models.RolePermissions.findOne({ where, transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
      if (action === 'create' && row) fail('GRANT_EXISTS', 'Concesión duplicada', 409);
      if (action !== 'create' && !row) fail('GRANT_NOT_FOUND', 'Concesión inexistente', 404);
      if (action === 'delete') {
        await row.destroy(ctx.write); await ctx.audit('REVOKE_PERMISSION', 'role_permissions', JSON.stringify(where), { ...plain(row), permission: permission.nombre, role_code: role.codigo }, null); return;
      }
      if (!['create', 'update'].includes(action)) fail('INVALID_OPERATION', 'Operación inválida', 400);
      validateGrant(canonicalPermission(permission.nombre), scopeCode);
      const old = row ? plain(row) : null;
      const result = row ? await row.update({ scope_code: scopeCode }, ctx.write) : await this.models.RolePermissions.create({ ...where, scope_code: scopeCode }, ctx.write);
      await ctx.audit('CONFIGURE_PERMISSION', 'role_permissions', JSON.stringify(where), old, { ...plain(result), permission: permission.nombre, role_code: role.codigo }); return plain(result);
    });
  }

  async assertLastSuperadmin(ctx, targetId, roleId = null) {
    const sa = ctx.roleByCode('SUPERADMIN');
    if (roleId !== null && roleId !== sa.id) return;
    const hasRole = await this.models.UserRoles.findOne({ where: { user_id: targetId, role_id: sa.id }, transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
    if (!hasRole) return;
    const links = await this.models.UserRoles.findAll({ where: { role_id: sa.id }, order: [['user_id', 'ASC']], transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
    const live = await this.models.Users.findAll({ where: { id: { [Op.in]: links.map((link) => link.user_id) } }, order: [['id', 'ASC']], transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
    if (live.length <= 1) fail('LAST_SUPERADMIN', 'No se puede retirar al último Superadmin activo', 409);
  }

  async assignRole(actorId, userId, roleId) {
    userId = validId(userId, 'user_id'); roleId = validId(roleId, 'role_id');
    return this.mutate(actorId, 'ASSIGN_ROLE', async (ctx) => {
      ctx.user(userId); const role = ctx.role(roleId); ctx.delegate(userId, role);
      const where = { user_id: userId, role_id: role.id };
      if (await this.models.UserRoles.findOne({ where, transaction: ctx.transaction })) fail('USER_ROLE_EXISTS', 'Asignación duplicada', 409);
      const row = await this.models.UserRoles.create(where, ctx.write);
      await ctx.audit('ASSIGN_ROLE', 'user_roles', JSON.stringify(where), null, { ...where, role_code: role.codigo }); return plain(row);
    }, { userIds: [userId] });
  }

  async revokeRole(actorId, userId, roleId) {
    userId = validId(userId, 'user_id'); roleId = validId(roleId, 'role_id');
    return this.mutate(actorId, 'REVOKE_ROLE', async (ctx) => {
      ctx.requireSA(); ctx.user(userId); const role = ctx.role(roleId);
      await this.assertLastSuperadmin(ctx, userId, role.id);
      const where = { user_id: userId, role_id: role.id };
      const row = await this.models.UserRoles.findOne({ where, transaction: ctx.transaction, lock: ctx.transaction.LOCK.UPDATE });
      if (!row) fail('USER_ROLE_NOT_FOUND', 'Asignación inexistente', 404);
      await row.destroy(ctx.write); await ctx.audit('REVOKE_ROLE', 'user_roles', JSON.stringify(where), { ...where, role_code: role.codigo }, null);
    }, { userIds: [userId] });
  }

  validateUserData(body, creation) {
    const allowed = creation ? ['nombre', 'email', 'telefono', 'password', 'role_id', 'role_ids'] : ['id', 'nombre', 'email', 'telefono', 'password'];
    fields(body, allowed);
    const data = {};
    for (const field of ['nombre', 'email', 'telefono']) if (creation || field in body) data[field] = text(body[field], field, 255);
    if ('email' in data && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) fail('INVALID_EMAIL', 'Email inválido', 400);
    if (creation || 'password' in body) {
      if (typeof body.password !== 'string' || body.password.length < 8 || Buffer.byteLength(body.password) > 72) fail('INVALID_PASSWORD', 'Contraseña de entre 8 y 72 bytes requerida', 400);
      data.password = body.password;
    }
    return data;
  }

  async uniqueEmail(email, transaction, exceptId = null) {
    const where = { email }; if (exceptId !== null) where.id = { [Op.ne]: exceptId };
    if (await this.models.Users.findOne({ where, paranoid: false, transaction })) fail('EMAIL_EXISTS', 'La cuenta requiere revisión de titularidad o utiliza un email registrado', 409);
  }

  async createUser(actorId, body) {
    return this.mutate(actorId, 'CREATE_USER', async (ctx) => {
      ctx.require('usuarios.create'); const data = this.validateUserData(body, true);
      if ('role_id' in body && 'role_ids' in body) fail('INVALID_ROLES', 'Enviar role_id o role_ids, no ambos', 400);
      const ids = 'role_ids' in body ? body.role_ids : [body.role_id];
      if (!Array.isArray(ids) || !ids.length) fail('INVALID_ROLES', 'Se requiere al menos un rol explícito', 400);
      const roles = ids.map((id) => ctx.role(id));
      if (new Set(roles.map((r) => r.id)).size !== roles.length) fail('INVALID_ROLES', 'Roles duplicados', 400);
      ctx.require('usuarios.roles.assign');
      for (const role of roles) {
        if (!ctx.isSA && !ctx.safeCommonRole(role)) fail('DELEGATION_CEILING', 'Rol no delegable');
        if (!ctx.isSA) for (const grant of ctx.roleGrants(role.id)) {
          const coverage = administrativeCoverage(grant.permission.nombre);
          if (!coverage || !ctx.has(grant.permission.nombre, coverage)) fail('DELEGATION_COVERAGE', 'Cobertura administrativa insuficiente');
        }
      }
      await this.uniqueEmail(data.email, ctx.transaction);
      const row = await this.models.Users.create(data, ctx.write);
      for (const role of roles) await this.models.UserRoles.create({ user_id: row.id, role_id: role.id }, ctx.write);
      await ctx.audit('CREATE_USER', 'users', row.id, null, { ...safeUser(row), role_ids: roles.map((r) => r.id) }); return safeUser(row);
    });
  }

  async updateUser(actorId, userId, body) {
    userId = validId(userId, 'user_id');
    return this.mutate(actorId, 'UPDATE_USER', async (ctx) => {
      ctx.require('usuarios.update'); const user = ctx.user(userId); ctx.commonTarget(userId);
      const data = this.validateUserData(body, false);
      if ('id' in body && validId(body.id) !== userId) fail('CONFLICTING_ID', 'Identificadores inconsistentes', 400);
      if (data.email) await this.uniqueEmail(data.email, ctx.transaction, user.id);
      const old = safeUser(user); await user.update(data, ctx.write);
      await ctx.audit('UPDATE_USER', 'users', user.id, old, { ...safeUser(user), access_data_changed: 'password' in data }); return safeUser(user);
    }, { userIds: [userId] });
  }

  async deleteUser(actorId, userId) {
    userId = validId(userId, 'user_id');
    return this.mutate(actorId, 'DELETE_USER', async (ctx) => {
      ctx.requireSA(); const user = ctx.user(userId); await this.assertLastSuperadmin(ctx, userId);
      await user.destroy(ctx.write); await ctx.audit('DELETE_USER', 'users', userId, safeUser(user), { deleted: true });
    }, { userIds: [userId] });
  }

  async restoreUser(actorId, userId) {
    userId = validId(userId, 'user_id');
    return this.mutate(actorId, 'RESTORE_USER', async (ctx) => {
      ctx.requireSA(); const user = ctx.users.find((row) => row.id === userId);
      if (!user) fail('USER_NOT_FOUND', 'Usuario inexistente', 404);
      ctx.rolesFor(userId); await user.restore(ctx.write);
      await ctx.audit('RESTORE_USER', 'users', userId, { deleted: true }, safeUser(user)); return safeUser(user);
    }, { userIds: [userId] });
  }

  async listUsers(actorId, userId = null, rolesOnly = false) {
    return this.read(actorId, async (ctx) => {
      ctx.require(rolesOnly ? 'usuarios.roles.view' : userId === null ? 'usuarios.view' : 'usuarios.view_detail');
      const users = await this.models.Users.findAll({ ...(userId !== null ? { where: { id: validId(userId) } } : {}), order: [['id', 'ASC']] });
      const result = [];
      for (const user of users) {
        const links = await this.models.UserRoles.findAll({ where: { user_id: user.id } });
        const roles = links.map((link) => ctx.roles.find((role) => role.id === link.role_id));
        if (!ctx.isSA && roles.some((role) => !role || !ctx.safeCommonRole(role))) continue;
        result.push({ ...safeUser(user), roles: roles.filter((role) => role && !role.deletedAt).map((role) => ({ id: role.id, nombre: role.nombre, codigo: role.codigo })) });
      }
      if (userId !== null) { if (!result.length) fail('USER_NOT_FOUND', 'Usuario no disponible', 404); return result[0]; }
      return result;
    });
  }
}
