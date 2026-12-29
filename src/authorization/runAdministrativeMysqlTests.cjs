'use strict';
// Únicamente ensayos sintéticos autorizados. No ejecuta migraciones ni sync.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const safeSchema = (name, original) => {
  assert.match(name, /^rbac_stage23a_test_[a-f0-9]{32}$/);
  assert.notEqual(name, original);
  return '\x60' + name + '\x60';
};
let phase = 'configuration';
async function main() {
  assert.equal(process.argv[2], '--authorized-disposable-schema', 'Requiere autorización explícita del esquema desechable');
  const manifest = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const envBytes = fs.readFileSync('.env');
  assert.equal(digest(envBytes), manifest.environmentDigest, 'Configuración distinta del respaldo verificado');
  const env = dotenv.parse(envBytes);
  const connection = { host: env.DB_HOST, port: Number(env.DB_PORT || 3306), user: env.DB_USER, password: env.DB_PASS, database: env.DB_NAME };
  phase = 'connect-readonly-source';
  const source = await mysql.createConnection(connection);
  let admin, target, created = false, before, after;
  try {
    phase = 'verify-server-identity';
    await source.query('SET SESSION TRANSACTION READ ONLY');
    const [identity] = await source.query('SELECT @@server_uuid AS uuid, VERSION() AS version, DATABASE() AS database_name');
    assert.deepEqual(identity[0], manifest.identity, 'Instancia no verificada');
    phase = 'read-source-schema';
    const [tables] = await source.query('SHOW FULL TABLES WHERE Table_type = "BASE TABLE"');
    const names = tables.map((row) => Object.values(row)[0]).sort();
    assert.equal(names.length, manifest.snapshot.schema.tables.length, 'Estructura divergente');
    const ddl = [];
    const quote = (name) => '\x60' + name.replaceAll('\x60', '\x60\x60') + '\x60';
    for (const name of names) {
      const [rows] = await source.query('SHOW CREATE TABLE ' + quote(name));
      ddl.push({ name, sql: rows[0]['Create Table'] });
    }
    async function snapshot() {
      const result = {};
      await source.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      try {
        for (const name of names) {
          const [rows] = await source.query('SELECT * FROM ' + quote(name));
          const [definition] = await source.query('SHOW CREATE TABLE ' + quote(name));
          result[name] = { count: rows.length, digest: digest(JSON.stringify(rows.map((row) => JSON.stringify(row)).sort())), schema: digest(definition[0]['Create Table']) };
        }
      } finally { await source.query('ROLLBACK'); }
      return result;
    }
    phase = 'snapshot-before';
    before = await snapshot();
    console.log('DEVELOPMENT_BEFORE ' + JSON.stringify(Object.fromEntries(['users','roles','permissions','user_roles','role_permissions','SequelizeMeta'].map((name) => [name,before[names.find((actual) => actual.toLowerCase() === name.toLowerCase())].count]))));
    const [diagnostics] = await source.query(`SELECT
      (SELECT COUNT(*) FROM user_roles ur LEFT JOIN users u ON u.id = ur.user_id LEFT JOIN roles r ON r.id = ur.role_id WHERE u.id IS NULL OR r.id IS NULL) AS orphan_user_roles,
      (SELECT COUNT(*) FROM cliente_ingenieros ci LEFT JOIN clientes c ON c.id = ci.cliente_id WHERE c.id IS NULL) AS missing_client_links,
      (SELECT COUNT(DISTINCT ci.cliente_id) FROM cliente_ingenieros ci LEFT JOIN clientes c ON c.id = ci.cliente_id WHERE c.id IS NULL) AS missing_clients,
      (SELECT COUNT(*) FROM user_roles ur JOIN users u ON u.id = ur.user_id JOIN roles r ON r.id = ur.role_id WHERE r.codigo = 'SUPERADMIN' AND r.deletedAt IS NULL AND u.deletedAt IS NULL) AS active_superadmins,
      (SELECT COUNT(*) FROM clientes c JOIN users u ON u.id = c.user_id WHERE c.tipo_registro = 'cliente' AND c.deletedAt IS NULL AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.codigo = 'ADMINISTRADOR') AND NOT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.codigo = 'CLIENTE')) AS administrator_owners_without_client_role`);
    console.log('DEVELOPMENT_DIAGNOSTICS ' + JSON.stringify(diagnostics[0]));
    phase = 'create-disposable-schema';
    admin = await mysql.createConnection({ ...connection, database: undefined });
    const [server] = await admin.query('SELECT @@server_uuid AS uuid');
    assert.equal(server[0].uuid, manifest.identity.uuid);
    target = 'rbac_stage23a_test_' + crypto.randomBytes(16).toString('hex');
    const targetSql = safeSchema(target, env.DB_NAME);
    const [collision] = await admin.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [target]);
    assert.equal(collision.length, 0);
    await admin.query('CREATE DATABASE ' + targetSql + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
    created = true;
    await admin.query('USE ' + targetSql);
    const [active] = await admin.query('SELECT DATABASE() AS db');
    assert.equal(active[0].db, target);
    await admin.query('SET FOREIGN_KEY_CHECKS = 0');
    phase = 'clone-empty-schema';
    for (const table of ddl) {
      assert.ok(table.sql.startsWith('CREATE TABLE ' + quote(table.name)));
      assert.ok(!table.sql.includes(quote(env.DB_NAME) + '.'));
      await admin.query(table.sql);
    }
    await admin.query('SET FOREIGN_KEY_CHECKS = 1');
    console.log('SYNTHETIC_SCHEMA_CREATED ' + target + ' (' + ddl.length + ' tablas vacías)');
    const childEnv = { ...process.env, ...env, DB_NAME: target, SECRET: crypto.randomBytes(32).toString('hex'), RBAC_SYNTHETIC_TEST_SCHEMA: target };
    phase = 'synthetic-tests';
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--test', 'src/authorization/administrativeSecurity.mysql.test.js'], { env: childEnv, stdio: 'inherit' });
      child.once('error', reject); child.once('exit', resolve);
    });
    phase = 'startup-readonly';
    const startupCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['src/authorization/verifyAdministrativeStartup.js'], { env: { ...process.env, ...env, RBAC_READONLY_VERIFIED_SERVER: manifest.identity.uuid }, stdio: 'inherit' });
      child.once('error', reject); child.once('exit', resolve);
    });
    assert.equal(startupCode, 0, 'Arranque con barrera de solo lectura fallido');
    phase = 'snapshot-after';
    after = await snapshot();
    assert.deepEqual(after, before, 'La base de desarrollo cambió durante los ensayos');
    assert.equal(digest(fs.readFileSync('.env')), manifest.environmentDigest);
    console.log('DEVELOPMENT_AFTER: 51 tablas comparadas por contenido y DDL; sin cambios');
    process.exitCode = exitCode || 0;
  } finally {
    if (created) {
      await admin.query('DROP DATABASE ' + safeSchema(target, env.DB_NAME));
      const [remaining] = await admin.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [target]);
      assert.equal(remaining.length, 0);
      console.log('SYNTHETIC_SCHEMA_DROPPED ' + target);
    }
    if (admin) await admin.end();
    await source.end();
  }
}
main().catch((error) => { console.error('RBAC_SYNTHETIC_VERIFICATION_FAILED phase=' + phase + ' code=' + (/^[A-Z0-9_]+$/.test(error.code || '') ? error.code : 'FAILED')); process.exitCode = 1; });

