import { createRequire } from 'node:module';
import { validId, fail, canonicalPermission, policyState, permissionCode } from '../authorization/administrativePolicy.js';
import { readAuthorizationState, activeRolesFor } from '../authorization/readAuthorizationState.js';
import { virtualScopeFor } from '../authorization/scopeRuntime.js';
const require = createRequire(import.meta.url);
const catalogue = require('../authorization/rbac-catalog-v1.json');
const contracts = new Map(catalogue.permissions.map(p => [p.code, p]));
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const empty = Object.freeze([]);

export class AuthorizationService {
  constructor({ models, sequelize }) { this.models = models; this.db = sequelize; }

  async resolve(actorId) {
    try { actorId = validId(actorId, 'actor'); }
    catch { fail('UNAUTHENTICATED', 'Identidad no válida', 401); }
    // Snapshot de lectura consistente; no usa el mutex de escritores ni bloqueos de filas.
    return this.db.transaction({ readOnly: true, isolationLevel: 'REPEATABLE READ' }, async transaction => {
      const state = await readAuthorizationState(this.models, { actorId, transaction, lock: false, userAttributes: ['id','nombre','email','telefono','deletedAt'] });
      return resolveAuthorizationState(state, actorId);
    });
  }
}

export function resolveAuthorizationState(state, actorId) {
  const actor = state.users.find(u => u.id === actorId && !u.deletedAt);
  if (!actor) fail('UNAUTHENTICATED', 'La cuenta no existe o no está vigente', 401);
  const roles = activeRolesFor(state, actorId);
  if (roles.some(r => state.roles.filter(other => other.codigo === r.codigo).length !== 1)) fail('AMBIGUOUS_ROLE_CODE', 'Identidad de rol ambigua');
  const isSuperadmin = roles.some(r => r.codigo === 'SUPERADMIN');
  const permissionById = new Map(state.permissions.map(p => [p.id, p]));
  const codes = new Map();
  for (const p of state.permissions) {
    const code = canonicalPermission(p.nombre);
    codes.set(code, (codes.get(code) || 0) + 1);
  }
  const byPermission = Object.create(null);
  const add = (permission, role, scope_code, source) => {
    const code = canonicalPermission(permission.nombre), contract = contracts.get(code);
    if (!contract || contract.implementation !== 'ACTIVE' || codes.get(code) !== 1) return;
    const policy = policyState(code, scope_code);
    if (source !== 'SUPERADMIN' && !policy.compatible) return;
    const grant = freeze({ permission: code, permission_id: permission.id, role: { id: role.id, codigo: role.codigo, nombre: role.nombre }, scope_code, source,
      restriction: contract.restriction, decisionOrigin: contract.decisionOrigin,
      policy: { ...policy, requiresDataScoping: !['GLOBAL','NOT_APPLICABLE'].includes(scope_code) } });
    const bucket = byPermission[code] ||= [];
    if (!bucket.some(g => g.role.id === role.id && g.scope_code === scope_code)) bucket.push(grant);
  };
  if (isSuperadmin) {
    const role = roles.find(r => r.codigo === 'SUPERADMIN');
    for (const permission of state.permissions) add(permission, role, virtualScopeFor(canonicalPermission(permission.nombre)), 'SUPERADMIN');
  }
  for (const row of state.grants) {
    const role = roles.find(r => r.id === row.role_id), permission = permissionById.get(row.permission_id);
    if (role && role.codigo !== 'SUPERADMIN' && permission) add(permission, role, row.scope_code, 'ROLE_PERMISSION');
  }
  const permissions = Object.keys(byPermission).sort();
  for (const grants of Object.values(byPermission)) grants.sort((a,b) => a.role.id-b.role.id || a.scope_code.localeCompare(b.scope_code));
  freeze(byPermission);
  return Object.freeze({ user: freeze({ id: actor.id, nombre: actor.nombre, email: actor.email, telefono: actor.telefono }),
    roles: freeze(roles.map(r => ({ id: r.id, codigo: r.codigo, nombre: r.nombre }))), isSuperadmin, permissions: freeze(permissions), grants: freeze(permissions.flatMap(code => byPermission[code])),
    grantsFor(code) { return Object.hasOwn(byPermission, code) ? byPermission[code] : empty; },
    has(code) { return Object.hasOwn(byPermission, code); },
  });
}

export function permissionRequirements(required, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(k => k !== 'mode')) throw new TypeError('Opciones de authorize inválidas');
  const list = typeof required === 'string' ? [required] : required;
  if (!Array.isArray(list) || !list.length) throw new TypeError('authorize requiere permisos explícitos');
  const mode = options.mode ?? (typeof required === 'string' ? 'AND' : null);
  if (!['AND','OR'].includes(mode)) throw new TypeError('La combinación de permisos requiere mode AND u OR');
  for (const code of list) {
    try { permissionCode(code); } catch { throw new TypeError('Identificador de permiso inválido'); }
    if (!contracts.has(code)) throw new TypeError('Permiso sin contrato canónico');
  }
  return Object.freeze({ permissions: Object.freeze([...new Set(list)]), mode });
}

export function functionalDecision(context, requirements) {
  const entries = requirements.permissions.map(permission => ({ permission, grants: context.grantsFor(permission) }));
  const granted = entries.filter(e => e.grants.length);
  const functional = requirements.mode === 'AND' ? granted.length === entries.length : granted.length > 0;
  // GLOBAL y NOT_APPLICABLE no requieren resolver pertenencia. No hay evaluadores
  // para el resto: ni el alcance de otro permiso ni una opción del caller los suple.
  const usable = entries.map(e => ({ permission: e.permission, grants: e.grants.filter(g => !g.policy.requiresDataScoping) })).filter(e => e.grants.length);
  const allowed = functional && (requirements.mode === 'AND' ? usable.length === entries.length : usable.length > 0);
  return freeze({ allowed, functional, mode: requirements.mode, requirements: requirements.permissions,
    concessions: entries, usableConcessions: usable, recordAuthorized: false,
    reason: !functional ? 'PERMISSION_DENIED' : !allowed ? 'DATA_SCOPING_REQUIRED' : null });
}
