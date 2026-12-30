import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  db, Users, Roles, Permissions, UserRoles, RolePermissions,
} from './index.js';

const require = createRequire(import.meta.url);
const migration = require('../migrations/20261228000001-expand-rbac-codigo-scope-code.cjs');

after(async () => db.close());

const definition = () => ({
  COLUMN_TYPE: 'varchar(64)',
  IS_NULLABLE: 'YES',
  COLUMN_DEFAULT: null,
  CHARACTER_SET_NAME: 'ascii',
  COLLATION_NAME: 'ascii_bin',
  COLUMN_KEY: '',
  EXTRA: '',
});

// Simula únicamente las dos columnas, para probar recuperación sin DDL real.
const fixture = (initial = {}, { failAdd, failDrop } = {}) => {
  const state = new Map(Object.entries(initial));
  const ddl = [];
  const populated = new Map();
  let addCalls = 0;
  let dropCalls = 0;
  const queryInterface = {
    sequelize: {
      async query(sql, options = {}) {
        if (sql.includes('information_schema.COLUMNS')) {
          const { table, column } = options.replacements;
          const entry = state.get(`${table}.${column}`);
          return [entry ? [entry] : [], {}];
        }
        if (sql.startsWith('ALTER TABLE')) {
          const match = sql.match(/ALTER TABLE \`(\w+)\`\s+(ADD|DROP) COLUMN \`(\w+)\`/);
          assert.ok(match, 'DDL limitado a las columnas aditivas');
          const [, table, action, column] = match;
          const key = `${table}.${column}`;
          if (action === 'ADD') {
            addCalls += 1;
            if (addCalls === failAdd) throw new Error('fallo DDL simulado');
            assert.equal(state.has(key), false);
            assert.match(sql, /VARCHAR\(64\) CHARACTER SET ascii COLLATE ascii_bin NULL/);
            assert.doesNotMatch(sql, /DEFAULT|UNIQUE|REFERENCES/i);
            state.set(key, definition());
          } else {
            dropCalls += 1;
            if (dropCalls === failDrop) throw new Error('fallo DROP simulado');
            state.delete(key);
          }
          ddl.push({ table, column, action });
          return [[], {}];
        }
        const match = sql.match(/SELECT COUNT\(\*\) AS populated FROM \`(\w+)\`\s+WHERE \`(\w+)\` IS NOT NULL/);
        assert.ok(match, 'no hay DML en la migración');
        return [[{ populated: populated.get(`${match[1]}.${match[2]}`) || 0 }], {}];
      },
    },
  };
  return { state, ddl, populated, queryInterface };
};

test('modelos actuales 2.3.C: VARCHAR(64) obligatorio, sin default; historia aditiva se prueba separadamente', async () => {
  for (const [model, name] of [[Roles, 'codigo'], [RolePermissions, 'scope_code']]) {
    const attribute = model.rawAttributes[name];
    assert.equal(attribute.type.toSql(), 'VARCHAR(64)');
    assert.equal(attribute.allowNull, false);
    assert.equal(attribute.defaultValue, undefined);
    assert.equal(attribute.unique, model === Roles ? 'rbac_uq_roles_codigo' : undefined);
  }
  await assert.rejects(Roles.build({ nombre: 'Prueba estructural sin persistencia' }).validate());
  await assert.rejects(RolePermissions.build({ role_id: 1, permission_id: 1 }).validate());
});

test('puentes: PK compuestas explícitas y ningún id artificial al cargar asociaciones', () => {
  assert.deepEqual(UserRoles.primaryKeyAttributes, ['user_id', 'role_id']);
  assert.deepEqual(RolePermissions.primaryKeyAttributes, ['role_id', 'permission_id']);
  assert.equal(UserRoles.rawAttributes.id, undefined);
  assert.equal(RolePermissions.rawAttributes.id, undefined);
  assert.equal(UserRoles.options.timestamps, false);
  assert.equal(RolePermissions.options.timestamps, false);
  assert.equal(Roles.options.paranoid, true);
});

test('asociaciones RBAC conservan los puentes, aliases y ausencia de FK nuevas', () => {
  for (const [model, alias, through] of [
    [Users, 'roles', UserRoles],
    [Roles, 'usuarios', UserRoles],
    [Roles, 'permisos', RolePermissions],
    [Permissions, 'roles', RolePermissions],
  ]) {
    assert.equal(model.associations[alias].through.model, through);
    assert.equal(model.associations[alias].options.constraints, false);
  }
});

test('Permissions mantiene nombre VARCHAR(100), UNIQUE técnico y sin paranoid', () => {
  assert.equal(Permissions.rawAttributes.nombre.type.toSql(), 'VARCHAR(100)');
  assert.equal(Permissions.rawAttributes.nombre.unique, 'rbac_uq_permissions_nombre');
  assert.equal(Permissions.options.paranoid, false);
});

test('SQL de escritores legacy omite codigo/scope_code y conserva nombres físicos', () => {
  const generator = db.getQueryInterface().queryGenerator;
  const roleInsert = generator.insertQuery(
    Roles.tableName,
    { nombre: 'Prueba estructural sin persistencia', createdAt: new Date(0), updatedAt: new Date(0) },
    Roles.rawAttributes,
  ).query;
  const grantInsert = generator.insertQuery(
    RolePermissions.tableName, { role_id: 1, permission_id: 1 }, RolePermissions.rawAttributes,
  ).query;
  assert.doesNotMatch(roleInsert, /\`codigo\`/);
  assert.doesNotMatch(grantInsert, /scope_code|\`id\`/);
  assert.match(grantInsert, /\`role_id\`,\`permission_id\`/);
});

test('SQL de consulta usa la clave compuesta completa, sin atributo id', () => {
  const sql = db.getQueryInterface().queryGenerator.selectQuery(
    RolePermissions.tableName,
    { attributes: ['role_id', 'permission_id', 'scope_code'], where: { role_id: 1, permission_id: 1 } },
    RolePermissions,
  );
  assert.match(sql, /\`role_id\` = 1/);
  assert.match(sql, /\`permission_id\` = 1/);
  assert.doesNotMatch(sql, /\`id\`/);
});

test('up agrega solo dos columnas y la repetición es un no-op', async () => {
  const f = fixture();
  await migration.up(f.queryInterface);
  assert.deepEqual([...f.state.keys()], ['roles.codigo', 'role_permissions.scope_code']);
  assert.equal(f.ddl.length, 2);
  await migration.up(f.queryInterface);
  assert.equal(f.ddl.length, 2);
});

test('up recupera una ejecución con la primera columna ya confirmada', async () => {
  const f = fixture({ 'roles.codigo': definition() });
  await migration.up(f.queryInterface);
  assert.deepEqual(f.ddl, [{ table: 'role_permissions', column: 'scope_code', action: 'ADD' }]);
});

test('fallo en segundo ALTER conserva el primero y permite reanudar', async () => {
  const f = fixture({}, { failAdd: 2 });
  await assert.rejects(migration.up(f.queryInterface), /fallo DDL/);
  assert.equal(f.state.has('roles.codigo'), true);
  assert.equal(f.state.has('role_permissions.scope_code'), false);
  await migration.up(f.queryInterface);
  assert.equal(f.state.size, 2);
});

test('up rechaza cualquier definición incompatible antes del primer DDL', async () => {
  for (const change of [
    { COLUMN_TYPE: 'varchar(32)' }, { IS_NULLABLE: 'NO' },
    { COLUMN_DEFAULT: 'GLOBAL' }, { CHARACTER_SET_NAME: 'utf8mb3' },
    { COLLATION_NAME: 'ascii_general_ci' }, { COLUMN_KEY: 'UNI' },
    { EXTRA: 'VIRTUAL GENERATED' },
  ]) {
    const f = fixture({ 'role_permissions.scope_code': { ...definition(), ...change } });
    await assert.rejects(migration.up(f.queryInterface), /Estructura inesperada/);
    assert.equal(f.ddl.length, 0);
  }
});

test('down elimina solo las columnas nuevas vacías y tolera repetición', async () => {
  const f = fixture({ 'roles.codigo': definition(), 'role_permissions.scope_code': definition() });
  await migration.down(f.queryInterface);
  assert.deepEqual(f.ddl.map(({ table, column }) => `${table}.${column}`), [
    'role_permissions.scope_code', 'roles.codigo',
  ]);
  assert.equal(f.state.size, 0);
  await migration.down(f.queryInterface);
  assert.equal(f.ddl.length, 2);
});

test('down no elimina ninguna columna si una contiene datos', async () => {
  for (const key of ['roles.codigo', 'role_permissions.scope_code']) {
    const f = fixture({ 'roles.codigo': definition(), 'role_permissions.scope_code': definition() });
    f.populated.set(key, 1);
    await assert.rejects(migration.down(f.queryInterface), /Rollback bloqueado/);
    assert.equal(f.ddl.length, 0);
    assert.equal(f.state.size, 2);
  }
});

test('down puede reanudarse después de un DROP confirmado y otro fallido', async () => {
  const f = fixture({ 'roles.codigo': definition(), 'role_permissions.scope_code': definition() }, { failDrop: 2 });
  await assert.rejects(migration.down(f.queryInterface), /fallo DROP/);
  assert.equal(f.state.has('roles.codigo'), true);
  assert.equal(f.state.has('role_permissions.scope_code'), false);
  await migration.down(f.queryInterface);
  assert.equal(f.state.size, 0);
});

test('down bloquea cambios de estructura posteriores antes de eliminar nada', async () => {
  const f = fixture({ 'roles.codigo': { ...definition(), IS_NULLABLE: 'NO' } });
  await assert.rejects(migration.down(f.queryInterface), /Estructura inesperada/);
  assert.equal(f.ddl.length, 0);
});
