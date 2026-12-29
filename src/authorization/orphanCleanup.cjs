'use strict';
const crypto = require('node:crypto');
const registry = require('./rbac-policy-registry-v1.json');
const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ordered = (rows) => rows.map((row) => JSON.stringify(row)).sort();
async function rows(qi, sql, transaction, replacements) {
  const [result] = await qi.sequelize.query(sql, { transaction, replacements });
  return result;
}
async function inspect(qi, transaction, lock = false) {
  const suffix = lock ? ' FOR UPDATE' : '';
  const read = (sql) => rows(qi, sql + suffix, transaction);
  const roles = await read('SELECT id, codigo, deletedAt FROM roles ORDER BY id');
  const users = await read('SELECT id, deletedAt FROM users ORDER BY id');
  const ur = await read('SELECT * FROM user_roles ORDER BY user_id, role_id');
  const permissions = await read('SELECT id, nombre FROM permissions ORDER BY id');
  const rp = await read('SELECT * FROM role_permissions ORDER BY role_id, permission_id');
  const clients = await read('SELECT id, user_id, tipo_registro, deletedAt FROM clientes ORDER BY id');
  const ci = await read('SELECT * FROM cliente_ingenieros ORDER BY cliente_id, user_id');
  const by = (list) => new Map(list.map((row) => [row.id, row]));
  const U = by(users), R = by(roles), P = by(permissions), C = by(clients);
  const duplicates = (list, keys) => {
    const counts = new Map();
    for (const row of list) { const key = JSON.stringify(keys.map((k) => row[k])); counts.set(key, (counts.get(key) || 0) + 1); }
    return [...counts].filter(([, count]) => count > 1).map(([key, count]) => ({ key: JSON.parse(key), count }));
  };
  const hasRole = (id, code) => ur.some((link) => link.user_id === id && R.get(link.role_id)?.codigo === code && !R.get(link.role_id)?.deletedAt);
  const orphanUR = ur.filter((row) => !U.has(row.user_id) || !R.has(row.role_id)).map((row) => ({ ...row, missingUser: !U.has(row.user_id), missingRole: !R.has(row.role_id) }));
  const orphanRP = rp.filter((row) => !R.has(row.role_id) || !P.has(row.permission_id));
  const orphanCI = ci.filter((row) => !C.has(row.cliente_id) || !U.has(row.user_id)).map((row) => ({ ...row, missingClient: !C.has(row.cliente_id), missingUser: !U.has(row.user_id) }));
  const report = {
    counts: { users: users.length, roles: roles.length, permissions: permissions.length, user_roles: ur.length, role_permissions: rp.length, clientes: clients.length, cliente_ingenieros: ci.length },
    orphanUR, orphanRP, orphanCI,
    nullUR: ur.filter((row) => row.user_id == null || row.role_id == null),
    nullRP: rp.filter((row) => row.role_id == null || row.permission_id == null || row.scope_code == null),
    nullCI: ci.filter((row) => row.cliente_id == null || row.user_id == null || row.es_principal == null),
    duplicateUR: duplicates(ur, ['user_id','role_id']), duplicateRP: duplicates(rp, ['role_id','permission_id']), duplicateCI: duplicates(ci, ['cliente_id','user_id']),
    invalidScopes: rp.filter((row) => !registry.policies[row.scope_code]?.defined || !registry.compatibility[P.get(row.permission_id)?.nombre]?.includes(row.scope_code)),
    softUR: ur.filter((row) => U.get(row.user_id)?.deletedAt || R.get(row.role_id)?.deletedAt),
    softRP: rp.filter((row) => R.get(row.role_id)?.deletedAt),
    softCI: ci.filter((row) => C.get(row.cliente_id)?.deletedAt || U.get(row.user_id)?.deletedAt),
    missingOwners: clients.filter((row) => row.user_id != null && !U.has(row.user_id)),
    ownersWithoutCliente: clients.filter((row) => row.tipo_registro === 'cliente' && row.user_id != null && U.has(row.user_id) && !hasRole(row.user_id, 'CLIENTE')).map((row) => ({ ...row, administrator: hasRole(row.user_id, 'ADMINISTRADOR') })),
    administratorsWithoutEngineer: ci.filter((row) => hasRole(row.user_id, 'ADMINISTRADOR') && !hasRole(row.user_id, 'INGENIERO')),
    otherNonEngineers: ci.filter((row) => U.has(row.user_id) && !hasRole(row.user_id, 'INGENIERO') && !hasRole(row.user_id, 'ADMINISTRADOR')),
  };
  return { report, data: { ur, rp, ci }, roles, users, permissions, clients };
}

const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const fs = require('node:fs');
const plan = require('./orphan-cleanup-plan-v1.json');
const migrationName = '20261229000003-cleanup-approved-orphans.cjs';
const rowKey = (table, row) => table === 'user_roles' ? JSON.stringify([row.user_id,row.role_id]) : JSON.stringify([row.cliente_id,row.user_id]);
function stop(code) { const error = new Error(code); error.code = code; throw error; }
function validate(state, cleanupPlan = plan) {
  const r = state.report;
  for (const name of ['orphanRP','nullUR','nullRP','nullCI','duplicateUR','duplicateRP','duplicateCI','invalidScopes','missingOwners','otherNonEngineers']) if (r[name].length) stop('UNEXPECTED_' + name);
  for (const [table, found] of [['user_roles',r.orphanUR],['cliente_ingenieros',r.orphanCI]]) {
    for (const row of found) {
      const entry = [...cleanupPlan.entries,...(cleanupPlan.preservedOrphans || [])].find((item) => item.table === table && rowKey(table,item.key) === rowKey(table,row));
      if (!entry || (table === 'user_roles' ? !row.missingUser || row.missingRole : !row.missingClient || row.missingUser)) stop('UNAPPROVED_ORPHAN');
    }
  }
  for (const entry of cleanupPlan.entries) {
    const list = entry.table === 'user_roles' ? state.data.ur : state.data.ci;
    const row = list.find((item) => rowKey(entry.table,item) === rowKey(entry.table,entry.key));
    if (!row) continue;
    if (!isDeepStrictEqual(row,entry.row)) stop('CANDIDATE_VALUES_CHANGED');
    const recovered = (entry.table === 'user_roles' ? state.users : state.clients).some((parent) => parent.id === entry.missingParent.id);
    if (recovered) stop('CANDIDATE_PARENT_RECOVERED');
    if (entry.expectedRoleCode && state.roles.find((role) => role.id === entry.key.role_id)?.codigo !== entry.expectedRoleCode) stop('CANDIDATE_ROLE_CHANGED');
  }
  return cleanupPlan.entries.filter((entry) => (entry.table === 'user_roles' ? state.data.ur : state.data.ci).some((row) => rowKey(entry.table,row) === rowKey(entry.table,entry.key)));
}
async function snapshot(qi, transaction) {
  const tables = await rows(qi, "SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME", transaction);
  const result = {};
  for (const { name, engine } of tables) {
    if (engine !== 'InnoDB') stop('NON_TRANSACTIONAL_TABLE');
    const quoted = '`' + name.replaceAll('`','``') + '`';
    const [definition] = await rows(qi, 'SHOW CREATE TABLE ' + quoted, transaction);
    const content = name.toLowerCase() === 'sequelizemeta' ? null : await rows(qi, 'SELECT * FROM ' + quoted, transaction);
    result[name] = { schema: digest(definition['Create Table']), ...(content ? { count: content.length, digest: digest(ordered(content)) } : {}) };
  }
  return result;
}
async function identity(qi, transaction) {
  return (await rows(qi,'SELECT @@server_uuid AS uuid, VERSION() AS version, DATABASE() AS database_name',transaction))[0];
}
async function buildPacket(qi, transaction) {
  const state = await inspect(qi,transaction);
  const present = validate(state);
  const packet = { version: 1, createdAt: new Date().toISOString(), identity: await identity(qi,transaction), planDigest: digest(plan), snapshot: await snapshot(qi,transaction),
    records: present.map((entry) => ({ table: entry.table, row: { ...entry.row } })),
    preserved: { ownersWithoutCliente: state.report.ownersWithoutCliente, administratorsWithoutEngineer: state.report.administratorsWithoutEngineer, softUR: state.report.softUR, softRP: state.report.softRP, softCI: state.report.softCI } };
  return { packet, state };
}
function validatePacket(packet, checksum) {
  if (digest(packet) !== checksum || packet.version !== 1 || packet.planDigest !== digest(plan)) stop('BACKUP_INTEGRITY_FAILED');
  const seen = new Set();
  for (const item of packet.records) {
    const key = item.table + ':' + rowKey(item.table,item.row);
    const entry = plan.entries.find((entry) => entry.table === item.table && isDeepStrictEqual(entry.row,item.row));
    if (!entry || seen.has(key)) stop('INVALID_BACKUP_RECORD');
    seen.add(key);
  }
}
function verifyBaseline(packet, currentSnapshot, state) {
  const restored = { ...currentSnapshot };
  for (const [table, data] of [['user_roles',state.data.ur],['cliente_ingenieros',state.data.ci]]) {
    const rebuilt = [...data];
    for (const record of packet.records.filter((record) => record.table === table)) if (!data.some((row) => rowKey(table,row) === rowKey(table,record.row))) rebuilt.push(record.row);
    restored[table] = { ...restored[table], count: rebuilt.length, digest: digest(ordered(rebuilt)) };
  }
  if (!isDeepStrictEqual(restored,packet.snapshot)) stop('DATABASE_CHANGED_SINCE_BACKUP');
}
async function apply(qi, packet, checksum, controls = {}) {
  // El llamador debe acreditar mantenimiento y aprobación del plan exacto.
  if (controls.approval !== digest(plan) || controls.maintenance !== 'CONFIRMED_WRITERS_STOPPED') stop('EXPLICIT_APPROVAL_AND_MAINTENANCE_REQUIRED');
  validatePacket(packet,checksum);
  return qi.sequelize.transaction({ isolationLevel: 'REPEATABLE READ' }, async (transaction) => {
    assert.deepEqual(await identity(qi,transaction),packet.identity,'TARGET_IDENTITY_MISMATCH');
    const guard = await rows(qi,"SELECT id, codigo, deletedAt FROM roles WHERE codigo = 'SUPERADMIN' ORDER BY id FOR UPDATE",transaction);
    if (guard.length !== 1 || guard[0].codigo !== 'SUPERADMIN' || guard[0].deletedAt) stop('SECURITY_LOCK_UNAVAILABLE');
    const before = await inspect(qi,transaction,true);
    const candidates = validate(before);
    for (const entry of candidates) if (!packet.records.some((record) => record.table === entry.table && isDeepStrictEqual(record.row,entry.row))) stop('CANDIDATE_NOT_BACKED_UP');
    verifyBaseline(packet,await snapshot(qi,transaction),before);
    for (const entry of candidates) {
      const keys = Object.keys(entry.key);
      const predicate = keys.map((key) => '`' + key + '` = :' + key).join(' AND ');
      // Revalidación física inmediata; no hay predicado deletedAt.
      const parents = await rows(qi,'SELECT id FROM `' + entry.missingParent.table + '` WHERE id = :id FOR UPDATE',transaction,{id:entry.missingParent.id});
      if (parents.length) stop('CANDIDATE_PARENT_RECOVERED');
      const [result, metadata] = await qi.sequelize.query('DELETE FROM `' + entry.table + '` WHERE ' + predicate, { transaction, replacements: entry.key });
      const affected = typeof metadata === 'number' ? metadata : (metadata?.affectedRows ?? result?.affectedRows);
      if (affected !== 1) stop('UNEXPECTED_DELETE_COUNT');
    }
    const after = await inspect(qi,transaction,true);
    validate(after);
    const expectedUR = before.data.ur.filter((row) => !candidates.some((entry) => entry.table === 'user_roles' && rowKey(entry.table,entry.key) === rowKey(entry.table,row)));
    const expectedCI = before.data.ci.filter((row) => !candidates.some((entry) => entry.table === 'cliente_ingenieros' && rowKey(entry.table,entry.key) === rowKey(entry.table,row)));
    if (!isDeepStrictEqual(after.data.ur,expectedUR) || !isDeepStrictEqual(after.data.ci,expectedCI)) stop('POSTCONDITION_FAILED');
    verifyBaseline(packet,await snapshot(qi,transaction),after);
    return { deleted: candidates.map((entry) => ({ table: entry.table, key: entry.key })), noOp: candidates.length === 0 };
  });
}
async function migrate(qi) {
  // Fallar antes de consultar si falta el punto de control explícito.
  const controls = { approval: process.env.RBAC_ORPHAN_CLEANUP_APPROVAL, maintenance: process.env.RBAC_ORPHAN_CLEANUP_MAINTENANCE };
  if (controls.approval !== digest(plan) || controls.maintenance !== 'CONFIRMED_WRITERS_STOPPED') stop('EXPLICIT_APPROVAL_AND_MAINTENANCE_REQUIRED');
  const packet = JSON.parse(fs.readFileSync(process.env.RBAC_ORPHAN_CLEANUP_PACKET,'utf8'));
  const checksum = fs.readFileSync(process.env.RBAC_ORPHAN_CLEANUP_CHECKSUM,'utf8').trim();
  return apply(qi,packet,checksum,controls);
}
module.exports = { digest, ordered, rows, inspect, validate, snapshot, identity, buildPacket, validatePacket, verifyBaseline, apply, migrate, plan, migrationName };


