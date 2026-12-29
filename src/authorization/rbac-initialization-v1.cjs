'use strict';

// Dependencia histórica v1: no editar después de aplicar sus migraciones.
// Nuevas decisiones/catálogos deben introducir una versión nueva.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const manifest = require('./rbac-catalog-v1.json');
const registry = require('./rbac-policy-registry-v1.json');
const ROLES = ['SUPERADMIN', 'ADMINISTRADOR', 'INGENIERO', 'CLIENTE'];
const COMMON = ROLES.slice(1);
const LEGACY_DESCRIPTION = 'Consultar el historial de auditoría';
const SUPERADMIN_DESCRIPTION = 'Identidad técnica Superadmin; sin usuarios ni concesiones individuales.';
const approved = (origin) => /^(E-G|E-B[1-7]|D-3\.28|R-[567])(?:$|\s)/.test(origin);
const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const collisionKey = (code) => code.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trimEnd();

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function canonicalPermissionCode(code) {
  return code === 'AUDIT_READ' ? 'audit.view' : code;
}

function validateManifest(data, policies) {
  assert.equal(data.version, 1);
  assert.equal(policies.version, 1);
  assert.equal(data.permissions.length, 174, 'Catálogo distinto de 174.');
  assert.equal(data.permissions.filter((p) => p.implementation === 'ACTIVE').length, 162);
  assert.equal(data.permissions.filter((p) => p.implementation === 'FUTURE').length, 12);
  const seen = new Set();
  for (const permission of data.permissions) {
    assert.match(permission.code, /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
    assert.ok(permission.code.length <= 100 && permission.description.length <= 255);
    assert.ok(permission.description.length > 0);
    const key = collisionKey(permission.code);
    assert.ok(!seen.has(key), 'Colisión de identificadores canónicos.');
    seen.add(key);
    assert.notEqual(permission.code, 'AUDIT_READ');
    assert.deepEqual(Object.keys(permission.assignments), ROLES);
    assert.ok(permission.restriction.startsWith('R-'));
    assert.ok(Array.isArray(policies.compatibility[permission.code]));
    for (const role of ROLES) {
      const assignment = permission.assignments[role];
      assert.ok(['G', 'V', 'P', 'S', 'No'].includes(assignment.category));
      assert.equal(typeof assignment.origin, 'string');
      if (role === 'SUPERADMIN' || assignment.category === 'No') {
        assert.equal(assignment.scopeCode, null);
        continue;
      }
      if (assignment.scopeCode !== null) {
        assert.ok(assignment.scopeCode.length <= 64);
        assert.equal(policies.policies[assignment.scopeCode]?.defined, true);
        assert.ok(policies.compatibility[permission.code].includes(assignment.scopeCode));
      }
      if (permission.implementation === 'ACTIVE' && approved(assignment.origin)) {
        assert.ok(assignment.scopeCode, 'Concesión aprobada sin traducción inequívoca.');
      }
    }
  }
  assert.deepEqual(Object.keys(policies.compatibility).sort(), [...seen].sort());
  for (const [code, definition] of Object.entries(policies.policies)) {
    assert.match(code, /^[A-Z][A-Z0-9_]{0,63}$/);
    assert.equal(definition.defined, true);
    assert.equal(definition.evaluatorImplemented, false);
    assert.equal(definition.operationallyEnabled, false);
  }
  return true;
}

function initialGrants(data = manifest) {
  const grants = [];
  for (const permission of data.permissions) {
    for (const role of COMMON) {
      const a = permission.assignments[role];
      if (a.category !== 'No' && approved(a.origin) && permission.implementation === 'ACTIVE') {
        grants.push({ roleCode: role, permissionCode: permission.code, scopeCode: a.scopeCode });
      }
    }
  }
  return grants;
}

function declarativePolicyState(code, scopeCode) {
  const policy = registry.policies[scopeCode];
  return {
    defined: policy?.defined === true,
    compatible: registry.compatibility[canonicalPermissionCode(code)]?.includes(scopeCode) === true,
    evaluatorImplemented: policy?.evaluatorImplemented === true,
    operationallyEnabled: false,
  };
}

function auditState(permissions) {
  const legacy = permissions.filter((p) => p.nombre === 'AUDIT_READ');
  const canonical = permissions.filter((p) => p.nombre === 'audit.view');
  if (legacy.length > 1 || canonical.length > 1) return { kind: 'DUPLICATES', canonicalId: null };
  if (legacy.length && canonical.length) return { kind: 'BOTH', canonicalId: canonical[0].id };
  if (legacy.length) return { kind: 'LEGACY_ONLY', canonicalId: legacy[0].id };
  if (canonical.length) return { kind: 'CANONICAL_ONLY', canonicalId: canonical[0].id };
  return { kind: 'NONE', canonicalId: null };
}

function validateClassifiedRoles(state) {
  assert.equal(state.roles.length, 4, 'Roles inesperados: no clasificar ni sobrescribir.');
  const byCode = new Map();
  for (const role of state.roles) {
    assert.equal(role.deletedAt, null);
    assert.ok(ROLES.includes(role.codigo));
    assert.ok(!byCode.has(role.codigo), 'Código de rol duplicado.');
    byCode.set(role.codigo, role);
  }
  for (const [code, name] of [['ADMINISTRADOR', 'Administrador'], ['INGENIERO', 'Ingeniero'], ['CLIENTE', 'Cliente'], ['SUPERADMIN', 'Superadmin']]) {
    assert.equal(byCode.get(code)?.nombre, name);
  }
  assert.equal(byCode.get('SUPERADMIN').descripcion, SUPERADMIN_DESCRIPTION);
  assert.equal(Number(state.superadminAssignments), 0, 'SUPERADMIN no debe tener usuarios.');
  assert.ok(!state.grants.some((g) => g.role_id === byCode.get('SUPERADMIN').id));
  return byCode;
}

function validateLegacyPermission(state) {
  assert.equal(state.permissions.length, 1, 'Permisos inesperados: revisar divergencia.');
  const p = state.permissions[0];
  assert.equal(auditState(state.permissions).kind, 'LEGACY_ONLY');
  assert.equal(p.id, 1);
  assert.equal(p.descripcion, LEGACY_DESCRIPTION, 'Descripción legacy inesperada.');
}

function classificationPlan(state) {
  validateLegacyPermission(state);
  assert.equal(state.grants.length, 1);
  const grant = state.grants[0];
  assert.equal(grant.role_id, 1);
  assert.equal(grant.permission_id, 1);
  const mappings = [[1, 'Administrador', 'ADMINISTRADOR'], [2, 'Ingeniero', 'INGENIERO'], [3, 'Cliente', 'CLIENTE']];
  const original = state.roles.filter((r) => mappings.some(([id]) => id === r.id));
  assert.equal(original.length, 3);
  for (const [id, name] of mappings) {
    const role = original.find((r) => r.id === id);
    assert.equal(role.nombre, name);
    assert.equal(role.deletedAt, null);
  }
  if (state.roles.length === 3 && original.every((r) => r.codigo === null) && grant.scope_code === null) {
    assert.equal(Number(state.superadminAssignments), 0);
    return { kind: 'INITIAL', mappings, classifyAudit: true };
  }
  const byCode = validateClassifiedRoles(state);
  for (const [id, , code] of mappings) assert.equal(byCode.get(code).id, id);
  assert.equal(grant.scope_code, 'GLOBAL');
  return { kind: 'COMPLETE', mappings: [], classifyAudit: false };
}

function canonicalPermissionMap(state) {
  assert.equal(state.permissions.length, manifest.permissions.length, 'Catálogo incompleto o personalizado: no reponer ni borrar.');
  const byCode = new Map();
  for (const row of state.permissions) {
    assert.ok(!byCode.has(collisionKey(row.nombre)), 'Permisos duplicados.');
    byCode.set(collisionKey(row.nombre), row);
  }
  for (const expected of manifest.permissions) {
    const actual = byCode.get(expected.code);
    assert.equal(actual?.nombre, expected.code);
    assert.equal(actual.descripcion, expected.description, 'Descripción modificada: preservar y revisar.');
  }
  assert.equal(byCode.get('audit.view').id, 1);
  return byCode;
}

function validateFinalCatalog(state) {
  const roles = validateClassifiedRoles(state);
  const permissions = canonicalPermissionMap(state);
  const expected = initialGrants().map((g) => ({
    role_id: roles.get(g.roleCode).id,
    permission_id: permissions.get(g.permissionCode).id,
    scope_code: g.scopeCode,
  }));
  assert.equal(state.grants.length, expected.length, 'Concesiones distintas: no restaurar revocaciones.');
  const key = (g) => g.role_id + ':' + g.permission_id;
  const actual = new Map(state.grants.map((g) => [key(g), g]));
  assert.equal(actual.size, state.grants.length, 'Pares duplicados.');
  for (const grant of expected) assert.deepEqual(actual.get(key(grant)), grant);
  return true;
}

function catalogPlan(state) {
  const roles = validateClassifiedRoles(state);
  if (state.permissions.length === 1 && auditState(state.permissions).kind === 'LEGACY_ONLY') {
    validateLegacyPermission(state);
    assert.deepEqual(state.grants, [{
      role_id: roles.get('ADMINISTRADOR').id, permission_id: 1, scope_code: 'GLOBAL',
    }]);
    return {
      kind: 'INITIAL',
      permissions: manifest.permissions.filter((p) => p.code !== 'audit.view'),
      grants: initialGrants().filter((g) => g.permissionCode !== 'audit.view'),
    };
  }
  validateFinalCatalog(state);
  return { kind: 'COMPLETE', permissions: [], grants: [] };
}

async function readState(queryInterface, transaction) {
  const query = (sql) => queryInterface.sequelize.query(sql, { transaction });
  const [roles] = await query('SELECT id,nombre,descripcion,codigo,deletedAt FROM roles ORDER BY id FOR UPDATE');
  const [permissions] = await query('SELECT id,nombre,descripcion FROM permissions ORDER BY id FOR UPDATE');
  const [grants] = await query('SELECT role_id,permission_id,scope_code FROM role_permissions ORDER BY role_id,permission_id FOR UPDATE');
  const [count] = await query("SELECT COUNT(*) AS total FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE r.codigo='SUPERADMIN'");
  return { roles, permissions, grants, superadminAssignments: Number(count[0].total) };
}

async function classifyRoles(queryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    const plan = classificationPlan(await readState(queryInterface, transaction));
    if (plan.kind === 'COMPLETE') return;
    for (const [id, , code] of plan.mappings) {
      await queryInterface.sequelize.query('UPDATE roles SET codigo=:code WHERE id=:id AND codigo IS NULL', { replacements: { id, code }, transaction });
    }
    const now = new Date();
    await queryInterface.bulkInsert('roles', [{ nombre: 'Superadmin', descripcion: SUPERADMIN_DESCRIPTION, codigo: 'SUPERADMIN', createdAt: now, updatedAt: now, deletedAt: null }], { transaction });
    await queryInterface.sequelize.query("UPDATE role_permissions SET scope_code='GLOBAL' WHERE role_id=1 AND permission_id=1 AND scope_code IS NULL", { transaction });
    assert.equal(classificationPlan(await readState(queryInterface, transaction)).kind, 'COMPLETE');
  });
}

async function initializeCatalog(queryInterface) {
  return queryInterface.sequelize.transaction(async (transaction) => {
    const state = await readState(queryInterface, transaction);
    const plan = catalogPlan(state);
    if (plan.kind === 'COMPLETE') return;
    const now = new Date();
    const audit = manifest.permissions.find((p) => p.code === 'audit.view');
    // Solo el estado legacy aprobado. La descripción conocida se alinea con
    // 3.29; una descripción personalizada ya habría bloqueado el plan.
    await queryInterface.sequelize.query('UPDATE permissions SET nombre=:canonical,descripcion=:description,updatedAt=:now WHERE id=:id AND nombre=:legacy', {
      replacements: { id: 1, legacy: 'AUDIT_READ', canonical: canonicalPermissionCode('AUDIT_READ'), description: audit.description, now }, transaction,
    });
    await queryInterface.bulkInsert('permissions', plan.permissions.map((p) => ({ nombre: p.code, descripcion: p.description, createdAt: now, updatedAt: now })), { transaction });
    const current = await readState(queryInterface, transaction);
    const roles = validateClassifiedRoles(current);
    const permissions = canonicalPermissionMap(current);
    await queryInterface.bulkInsert('role_permissions', plan.grants.map((g) => ({
      role_id: roles.get(g.roleCode).id,
      permission_id: permissions.get(g.permissionCode).id,
      scope_code: g.scopeCode,
    })), { transaction });
    validateFinalCatalog(await readState(queryInterface, transaction));
  });
}

function refuseRollback() {
  throw new Error('Rollback automático bloqueado: preservar códigos, permisos y concesiones posteriores. Recuperar solo bajo ventana controlada, respaldo, postcondiciones y revisión de SequelizeMeta.');
}

validateManifest(manifest, registry);
assert.equal(digest(manifest), 'e5514876bfa0c3cd95e9b2cf9bb9596d91b78788889cf20f2094c60f84e3a8bf', 'Artefacto histórico v1 alterado.');
assert.equal(digest(registry), '0974ca2b49cbbf56b570545c1737eb76c2c3bae9189524df41d36fa5e9207c74', 'Registro histórico v1 alterado.');
freeze(manifest);
freeze(registry);

module.exports = {
  manifest, registry, validateManifest, canonicalPermissionCode,
  declarativePolicyState, auditState, initialGrants, classificationPlan,
  catalogPlan, validateFinalCatalog, classifyRoles, initializeCatalog,
  refuseRollback, SUPERADMIN_DESCRIPTION, approvedOrigin: approved,
};
