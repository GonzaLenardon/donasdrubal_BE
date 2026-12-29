import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import jwt from 'jsonwebtoken';
import { fromMarkdown } from './build-rbac-v1.cjs';
import { login } from '../controllers/users.js';
import { verifyRole } from '../middlewares/auth.js';
import { db, Users, Roles } from '../models/index.js';
import AuditLogService from '../services/AuditLogService.js';

const require = createRequire(import.meta.url);
const v1 = require('./rbac-initialization-v1.cjs');
const migrationA = require('../migrations/20261229000001-classify-rbac-roles.cjs');
const migrationB = require('../migrations/20261229000002-initialize-rbac-catalog.cjs');
const copy = (value) => JSON.parse(JSON.stringify(value));
after(async () => db.close());

function baseState() {
  return {
    roles: [[1, 'Administrador'], [2, 'Ingeniero'], [3, 'Cliente']].map(([id, nombre]) => ({ id, nombre, descripcion: 'Descripción conservada ' + id, codigo: null, deletedAt: null })),
    permissions: [{ id: 1, nombre: 'AUDIT_READ', descripcion: 'Consultar el historial de auditoría' }],
    grants: [{ role_id: 1, permission_id: 1, scope_code: null }],
    superadminAssignments: 0,
  };
}

function fixture({ failBeforeCommit = false } = {}) {
  let state = baseState();
  let nextRole = 40;
  let nextPermission = 100;
  let fail = failBeforeCommit;
  let mutations = 0;
  const qi = {
    sequelize: {
      async transaction(body) {
        const before = copy(state);
        try {
          const result = await body({});
          if (fail) { fail = false; throw new Error('fallo antes del commit'); }
          return result;
        } catch (error) {
          state = before;
          throw error;
        }
      },
      async query(sql, options = {}) {
        if (sql.startsWith('SELECT id,nombre,descripcion,codigo')) return [copy(state.roles), {}];
        if (sql.startsWith('SELECT id,nombre,descripcion FROM permissions')) return [copy(state.permissions), {}];
        if (sql.startsWith('SELECT role_id,permission_id,scope_code')) return [copy(state.grants), {}];
        if (sql.startsWith('SELECT COUNT(*) AS total')) return [[{ total: state.superadminAssignments }], {}];
        mutations += 1;
        const p = options.replacements;
        if (sql.startsWith('UPDATE roles SET codigo')) {
          state.roles.find((role) => role.id === p.id).codigo = p.code;
        } else if (sql.startsWith('UPDATE role_permissions SET scope_code')) {
          state.grants[0].scope_code = 'GLOBAL';
        } else if (sql.startsWith('UPDATE permissions SET nombre')) {
          const row = state.permissions.find((permission) => permission.id === p.id);
          row.nombre = p.canonical; row.descripcion = p.description;
        } else {
          throw new Error('SQL no permitido en simulación: solo DML declarado');
        }
        return [[], {}];
      },
    },
    async bulkInsert(table, records) {
      mutations += 1;
      if (table === 'roles') state.roles.push(...records.map((row) => ({ id: nextRole++, ...copy(row) })));
      else if (table === 'permissions') state.permissions.push(...records.map((row) => ({ id: nextPermission++, ...copy(row) })));
      else if (table === 'role_permissions') state.grants.push(...copy(records));
      else throw new Error('Tabla no permitida');
    },
  };
  return { qi, state: () => state, replace: (value) => { state = value; }, mutations: () => mutations };
}

const apply = async (f) => {
  await migrationA.up(f.qi);
  await migrationB.up(f.qi);
};

test('artefactos deterministas y correspondencia exacta con 3.29', () => {
  const markdown = fs.readFileSync(new URL('../../docs/authorization-design.md', import.meta.url), 'utf8');
  const generated = fromMarkdown(markdown);
  assert.deepEqual(generated.manifest, v1.manifest);
  assert.deepEqual(generated.registry, v1.registry);
  assert.equal(v1.manifest.permissions.length, 174);
  assert.equal(v1.manifest.permissions.filter((p) => p.implementation === 'ACTIVE').length, 162);
  assert.equal(v1.manifest.permissions.filter((p) => p.implementation === 'FUTURE').length, 12);
  assert.ok(Object.isFrozen(v1.manifest.permissions));
});

test('valida identificadores, colisiones, longitudes y contratos sin fallback', () => {
  const wrong = copy(v1.manifest);
  wrong.permissions[0].code = wrong.permissions[1].code;
  assert.throws(() => v1.validateManifest(wrong, v1.registry));
  wrong.permissions[0].code = 'AUDIT_READ';
  assert.throws(() => v1.validateManifest(wrong, v1.registry));
  const missing = copy(v1.manifest); missing.permissions.pop();
  assert.throws(() => v1.validateManifest(missing, v1.registry));
  const oversized = copy(v1.manifest); oversized.permissions[0].description = 'x'.repeat(256);
  assert.throws(() => v1.validateManifest(oversized, v1.registry));
});

test('política definida/compatible no implica evaluador ni habilitación operativa', () => {
  assert.deepEqual(v1.declarativePolicyState('audit.view', 'GLOBAL'), { defined: true, compatible: true, evaluatorImplemented: false, operationallyEnabled: false });
  assert.deepEqual(v1.declarativePolicyState('AUDIT_READ', 'GLOBAL'), v1.declarativePolicyState('audit.view', 'GLOBAL'));
  assert.equal(v1.declarativePolicyState('clientes.update', 'OWN_ALERTS').compatible, false);
  assert.equal(v1.declarativePolicyState('clientes.update', 'UNKNOWN').defined, false);
  assert.ok(Object.values(v1.registry.policies).every((p) => !p.evaluatorImplemented && !p.operationallyEnabled));
});

test('concesiones aprobadas se cargan aunque sus evaluadores no existan', () => {
  const grants = v1.initialGrants();
  assert.equal(grants.length, 233);
  assert.deepEqual(Object.fromEntries(['ADMINISTRADOR', 'INGENIERO', 'CLIENTE'].map((r) => [r, grants.filter((g) => g.roleCode === r).length])), { ADMINISTRADOR: 155, INGENIERO: 65, CLIENTE: 13 });
  assert.ok(!grants.some((g) => g.roleCode === 'SUPERADMIN'));
  assert.ok(!grants.some((g) => g.permissionCode === 'tipo_clientes.view' && g.roleCode === 'INGENIERO'));
  const futures = new Set(v1.manifest.permissions.filter((p) => p.implementation === 'FUTURE').map((p) => p.code));
  assert.ok(!grants.some((g) => futures.has(g.permissionCode)));
  assert.ok(grants.every((g) => g.scopeCode && v1.declarativePolicyState(g.permissionCode, g.scopeCode).compatible));
  assert.equal(new Set(grants.map((g) => g.roleCode + ':' + g.permissionCode)).size, grants.length);
});

test('alcances de dominio: remitos, alertas, notas, listas y propiedad Cliente', () => {
  const grant = (role, code) => v1.initialGrants().find((g) => g.roleCode === role && g.permissionCode === code)?.scopeCode;
  assert.equal(grant('INGENIERO', 'remitos.view'), 'LINKED_OR_OWN_INTERNAL_REMITOS');
  assert.equal(grant('INGENIERO', 'remitos.files.create'), 'LINKED_OR_OWN_INTERNAL_REMITOS');
  assert.equal(grant('INGENIERO', 'remitos.create'), 'LINKED_CLIENTS');
  assert.equal(grant('INGENIERO', 'remitos.create_internal'), 'OWN_INTERNAL_REMITOS');
  assert.equal(grant('INGENIERO', 'alertas.create'), 'OWN_SENT_ALERTS');
  assert.equal(grant('CLIENTE', 'alertas.update'), 'OWN_RECEIVED_ALERTS');
  assert.equal(grant('INGENIERO', 'notas.create'), 'LINKED_CLIENT_NOTES');
  assert.equal(grant('INGENIERO', 'listas_precios.items.view'), 'LINKED_CLIENT_PRICE_LISTS');
  assert.equal(grant('CLIENTE', 'descuentos.client_list.view'), 'OWN_CLIENT');
  assert.equal(grant('INGENIERO', 'remitos.confirm'), undefined);
  assert.equal(grant('CLIENTE', 'notas.view'), undefined);
});

test('alias representa una sola capacidad en los cinco escenarios documentados', () => {
  for (const [rows, kind, id] of [
    [[{ id: 1, nombre: 'AUDIT_READ' }], 'LEGACY_ONLY', 1],
    [[{ id: 2, nombre: 'audit.view' }], 'CANONICAL_ONLY', 2],
    [[{ id: 1, nombre: 'AUDIT_READ' }, { id: 2, nombre: 'audit.view' }], 'BOTH', 2],
    [[{ id: 1, nombre: 'AUDIT_READ' }, { id: 3, nombre: 'AUDIT_READ' }], 'DUPLICATES', null],
    [[], 'NONE', null],
  ]) assert.deepEqual(v1.auditState(rows), { kind, canonicalId: id });
  assert.equal(v1.canonicalPermissionCode('AUDIT_READ'), 'audit.view');
  assert.equal(v1.canonicalPermissionCode('clientes.view'), 'clientes.view');
});

test('clasificación preserva IDs, nombres y descripciones; SA usa ID autogenerado', async () => {
  const f = fixture();
  const before = copy(f.state().roles);
  await migrationA.up(f.qi);
  for (const role of before) {
    const after = f.state().roles.find((r) => r.id === role.id);
    assert.equal(after.nombre, role.nombre); assert.equal(after.descripcion, role.descripcion);
    assert.equal(after.deletedAt, role.deletedAt);
  }
  const sa = f.state().roles.find((r) => r.codigo === 'SUPERADMIN');
  assert.equal(sa.id, 40);
  assert.equal(f.state().superadminAssignments, 0);
  assert.deepEqual(f.state().grants, [{ role_id: 1, permission_id: 1, scope_code: 'GLOBAL' }]);
});

test('clasificación rechaza códigos, roles, vigencia e identidad SA inesperados', async () => {
  for (const mutate of [
    (s) => { s.roles[0].codigo = 'OTHER'; },
    (s) => { s.roles[1].deletedAt = '2026-01-01'; },
    (s) => { s.roles[0].nombre = 'Otro'; },
    (s) => { s.roles.push({ id: 9, nombre: 'Superadmin', codigo: 'SUPERADMIN', descripcion: 'ambiguo', deletedAt: null }); },
    (s) => { s.permissions[0].descripcion = 'Personalizada'; },
    (s) => { s.superadminAssignments = 1; },
  ]) {
    const f = fixture(); mutate(f.state()); const before = copy(f.state());
    await assert.rejects(migrationA.up(f.qi)); assert.deepEqual(f.state(), before);
  }
});

test('DML de clasificación falla antes del commit sin dejar estado parcial', async () => {
  const f = fixture({ failBeforeCommit: true }); const before = copy(f.state());
  await assert.rejects(migrationA.up(f.qi), /antes del commit/);
  assert.deepEqual(f.state(), before);
  await migrationA.up(f.qi); assert.equal(v1.classificationPlan(f.state()).kind, 'COMPLETE');
});

test('catálogo conserva permiso 1 y auditoría, inserta otros 173 y 232 grants', async () => {
  const f = fixture(); await apply(f);
  assert.equal(f.state().permissions.length, 174);
  assert.equal(f.state().permissions.find((p) => p.id === 1).nombre, 'audit.view');
  assert.ok(!f.state().permissions.some((p) => p.nombre === 'AUDIT_READ'));
  assert.equal(f.state().grants.length, 233);
  assert.ok(f.state().grants.some((g) => g.role_id === 1 && g.permission_id === 1 && g.scope_code === 'GLOBAL'));
  assert.equal(v1.validateFinalCatalog(f.state()), true);
  assert.ok(!f.state().grants.some((g) => g.role_id === 40));
});

test('fallo DML del catálogo revierte la conciliación y las inserciones', async () => {
  const f = fixture(); await migrationA.up(f.qi);
  const before = copy(f.state());
  const transaction = f.qi.sequelize.transaction;
  f.qi.sequelize.transaction = async (body) => {
    try { return await transaction(async (tx) => { await body(tx); throw new Error('fallo catálogo'); }); }
    catch (error) { throw error; }
  };
  await assert.rejects(migrationB.up(f.qi), /fallo catálogo/);
  assert.deepEqual(f.state(), before);
});

test('estado real alternativo de auditoría se rechaza, sin conciliación inesperada', async () => {
  for (const permissions of [
    [], [{ id: 1, nombre: 'audit.view', descripcion: 'Personalizada' }],
    [{ id: 1, nombre: 'AUDIT_READ', descripcion: 'Consultar el historial de auditoría' }, { id: 2, nombre: 'audit.view', descripcion: 'Otra' }],
    [{ id: 1, nombre: 'AUDIT_READ', descripcion: 'Consultar el historial de auditoría' }, { id: 2, nombre: 'AUDIT_READ', descripcion: 'Otra' }],
  ]) {
    const f = fixture(); await migrationA.up(f.qi); f.state().permissions = copy(permissions);
    const before = copy(f.state()); await assert.rejects(migrationB.up(f.qi)); assert.deepEqual(f.state(), before);
  }
});

test('commit confirmado sin metadata: postcondiciones exactas permiten no-op controlado', async () => {
  const f = fixture(); await apply(f);
  // Simulación de CLI: ambas transacciones confirmaron, el registro de metadata falló.
  const before = copy(f.state()); const count = f.mutations();
  await migrationB.up(f.qi);
  assert.equal(f.mutations(), count); assert.deepEqual(f.state(), before);
});

test('repetición normal registrada preserva revocación y personalizaciones posteriores', async () => {
  const f = fixture(); const ledger = new Set();
  const run = async (name, migration) => { if (ledger.has(name)) return; await migration.up(f.qi); ledger.add(name); };
  await run('A', migrationA); await run('B', migrationB);
  f.state().grants.splice(3, 1); // Solo datos aislados, nunca desarrollo real.
  f.state().permissions.push({ id: 999, nombre: 'custom.report.view', descripcion: 'Personalizada' });
  const before = copy(f.state());
  await run('B', migrationB); assert.deepEqual(f.state(), before);
  await assert.rejects(migrationB.up(f.qi)); assert.deepEqual(f.state(), before);
});

test('sin metadata y con una revocación posterior no se repone la concesión', async () => {
  const f = fixture(); await apply(f); f.state().grants.pop(); const before = copy(f.state());
  await assert.rejects(migrationB.up(f.qi), /no restaurar revocaciones/);
  assert.deepEqual(f.state(), before);
});

test('duplicado, scope NULL/incompatible y grant individual SA bloquean recuperación', async () => {
  for (const mutate of [
    (s) => { s.grants.push(copy(s.grants[0])); },
    (s) => { s.grants[1].scope_code = null; },
    (s) => { s.grants[1].scope_code = 'OWN_USER'; },
    (s) => { s.grants[1].role_id = 40; },
  ]) {
    const f = fixture(); await apply(f); mutate(f.state()); const before = copy(f.state());
    await assert.rejects(migrationB.up(f.qi)); assert.deepEqual(f.state(), before);
  }
});

test('down siempre bloquea una reversión insegura, sin mutar datos', async () => {
  const f = fixture(); await apply(f); const before = copy(f.state());
  await assert.rejects(async () => migrationA.down(f.qi), /Rollback automático bloqueado/);
  await assert.rejects(async () => migrationB.down(f.qi), /Rollback automático bloqueado/);
  assert.deepEqual(f.state(), before);
});

test('auditoría conserva verifyRole actual: solo Administrador, sin bypass Superadmin', (t) => {
  t.mock.method(console, 'log', () => {});
  const middleware = verifyRole(['Administrador']);
  for (const [rol, allowed] of [['Administrador', true], ['Ingeniero', false], ['Cliente', false], ['Superadmin', false]]) {
    let next = false; let status = null;
    const res = { status(value) { status = value; return this; }, json() { return this; } };
    middleware({ user: { rol } }, res, () => { next = true; });
    assert.equal(next, allowed); assert.equal(status, allowed ? null : 403);
  }
});

test('login aislado conserva payload de rol y no incorpora el catálogo ni SA', async (t) => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(Roles, 'findAll', async () => [{ nombre: 'Administrador' }, { nombre: 'Superadmin' }]);
  t.mock.method(Users, 'findOne', async () => ({ id: 900, email: 'rbac-test.invalid', roles: [{ id: 1, nombre: 'Administrador' }], validatePass: async () => true }));
  t.mock.method(AuditLogService, 'record', async () => {});
  let payload;
  t.mock.method(jwt, 'sign', (value) => { payload = value; return 'unit-test-placeholder-not-a-jwt'; });
  let result; let status;
  const res = { cookie() { return this; }, status(value) { status = value; return this; }, json(value) { result = value; return this; } };
  await login({ body: { email: 'rbac-test.invalid', password: 'synthetic-unit-input' } }, res);
  assert.equal(status, 200);
  assert.deepEqual(payload, { id: 900, email: 'rbac-test.invalid', rol: 'Administrador' });
  assert.equal(result.rol, 'Administrador');
  assert.ok(!('permissions' in payload) && !('permisos' in payload));
});
