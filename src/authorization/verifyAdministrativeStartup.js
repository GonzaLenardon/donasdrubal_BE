import assert from 'node:assert/strict';
import express from 'express';
import { db } from '../models/index.js';

assert.match(process.env.RBAC_READONLY_VERIFIED_SERVER || '', /^[a-f0-9-]{36}$/i,
  'Ejecutar únicamente desde el verificador que identifica la instancia');

// Barrera de prueba: nunca habilita DML/DDL, aun si el arranque cambia.
db.options.logging = false;
const originalQuery = db.query.bind(db);
let reads = 0, forbidden = 0, syncCalls = 0;
db.query = async (sql, options) => {
  const statement = typeof sql === 'string' ? sql : sql.query;
  if (!/^\s*(SELECT|SHOW|DESCRIBE|EXPLAIN)\b/i.test(statement)) {
    forbidden += 1;
    throw new Error('STARTUP_READ_ONLY_BARRIER');
  }
  reads += 1;
  return originalQuery(sql, options);
};
db.addHook('afterConnect', (connection) => new Promise((resolve, reject) =>
  connection.query('SET SESSION TRANSACTION READ ONLY', (error) => error ? reject(error) : resolve())));
const originalSync = db.sync.bind(db);
db.sync = async (options) => {
  assert.equal(options.alter, false);
  assert.ok(!options.force);
  syncCalls += 1;
  return originalSync(options);
};
let server, timer;
const originalListen = express.application.listen;
const listening = new Promise((resolve) => {
  express.application.listen = function () {
    server = originalListen.call(this, 0, '127.0.0.1');
    server.once('listening', resolve);
    return server;
  };
});
try {
  const [serverIdentity] = await db.query('SELECT @@server_uuid AS uuid');
  assert.equal(serverIdentity[0].uuid, process.env.RBAC_READONLY_VERIFIED_SERVER);
  await import('../../server.js');
  await Promise.race([listening, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('STARTUP_TIMEOUT')), 15000); })]);
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/');
  assert.equal(response.status, 200);
  assert.equal(syncCalls, 1);
  assert.equal(forbidden, 0);
  console.log('STARTUP_READONLY_OK ' + JSON.stringify({ status: response.status, syncCalls, reads, dml: 0, ddl: 0 }));
} finally {
  clearTimeout(timer);
  express.application.listen = originalListen;
  if (server) await new Promise((resolve) => server.close(resolve));
  await db.close();
}

