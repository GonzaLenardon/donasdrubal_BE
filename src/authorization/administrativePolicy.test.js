import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canonicalPermission, permissionCode, policyState, validateGrant, validId, initialCeiling } from './administrativePolicy.js';
import { AdministrativeSecurityService } from '../services/AdministrativeSecurityService.js';
import { sanitizeAuditValues } from '../services/AuditLogService.js';

test('alias transitorio unifica capacidad sin admitir una nueva fila AUDIT_READ', () => {
  assert.equal(canonicalPermission('AUDIT_READ'), 'audit.view');
  assert.throws(() => permissionCode('AUDIT_READ'), { code: 'INVALID_PERMISSION' });
  assert.equal(permissionCode('custom.nueva_operacion'), 'custom.nueva_operacion');
});
test('registro declarativo no activa evaluadores ni permisos futuros o no registrados', () => {
  assert.deepEqual(policyState('clientes.view', 'GLOBAL'), { registeredContract: true, defined: true, compatible: true, evaluatorImplemented: false, operationallyEnabled: false, future: false });
  assert.equal(policyState('custom.new', 'GLOBAL').compatible, false);
  for (const scope of [null, '', 'UNKNOWN', 'OWN_SENT_ALERTS']) assert.throws(() => validateGrant('clientes.view', scope), { code: 'INVALID_SCOPE' });
});
test('IDs externos no aceptan nulos, ceros, decimales ni coerciones ambiguas', () => {
  for (const id of [null, undefined, 0, -1, 1.1, '1e2', '01', true, {}, []]) assert.throws(() => validId(id), { code: 'INVALID_ID' });
  assert.equal(validId('123'), 123);
});
test('techos conservan la política de cada operación y no admiten roles personalizados', () => {
  assert.equal(initialCeiling('INGENIERO').get('clientes.update'), 'LINKED_CLIENTS');
  assert.equal(initialCeiling('CLIENTE').get('clientes.view'), 'OWN_CLIENT');
  assert.equal(initialCeiling('CUSTOM_TEST').size, 0);
});
test('contrato de cuenta separa roles, credenciales y campos administrativos', () => {
  const service = new AdministrativeSecurityService({});
  for (const key of ['role_id', 'role_ids', 'codigo', 'salt', 'deletedAt']) assert.throws(() => service.validateUserData({ [key]: 1 }, false), { code: 'INVALID_FIELDS' });
  assert.throws(() => service.validateUserData({ nombre: 'A', email: 'a@example.invalid', telefono: '0', password: '123456' }, true), { code: 'INVALID_PASSWORD' });
});
test('sanitización omite hashes, passwords, salts, tokens y credenciales anidadas', () => {
  assert.deepEqual(sanitizeAuditValues({ nombre: 'Seguro', password: 'synthetic', password_hash: 'synthetic', hash: 'synthetic', salt: 'synthetic', nested: { JWTToken: 'synthetic', credential: 'synthetic', id: 1 } }), { nombre: 'Seguro', nested: { id: 1 } });
});
test('importadores y helper heredado bloqueados antes de importar modelos o abrir conexiones', async () => {
  for (const relative of ['../scripts/createUsersForClientesSinUsuario.js', '../scripts/importClientesFromCsv.js', '../services/model/userService.js']) {
    const source = await readFile(new URL(relative, import.meta.url), 'utf8');
    assert.match(source, /OFFLINE_ADMIN_CONTEXT_REQUIRED/);
    assert.doesNotMatch(source, /Users\.create|UserRoles\.create|config\/database|models\/users/);
  }
});

