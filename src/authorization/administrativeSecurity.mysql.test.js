import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { initialCeiling, administrativeCoverage, policyState, validateGrant, permissionCode } from './administrativePolicy.js';
const require = createRequire(import.meta.url);
const catalogue = require('./rbac-catalog-v1.json');
const registry = require('./rbac-policy-registry-v1.json');
const synthetic = process.env.RBAC_SYNTHETIC_TEST_SCHEMA;
const enabled = /^rbac_stage23a_test_[a-f0-9]{32}$/.test(synthetic || '') && process.env.DB_NAME === synthetic;

test('MySQL InnoDB real: escritores administrativos en esquema sintético aislado', { skip: !enabled, timeout: 180000 }, async (t) => {
  const models = await import('../models/index.js');
  const { db, Users, Roles, Permissions, UserRoles, RolePermissions, Clientes, ClienteIngenieros, ClienteInvitaciones, AuditLogs } = models;
  db.options.logging = false;
  const [identity] = await db.query('SELECT DATABASE() AS db');
  assert.equal(identity[0].db, synthetic, 'Prohibidas las escrituras fuera del esquema sintético');
  const [engines] = await db.query('SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
  assert.ok(engines.every((row) => row.ENGINE === 'InnoDB'));
  const { AdministrativeSecurityService } = await import('../services/AdministrativeSecurityService.js');
  const { CommercialAccountService } = await import('../services/CommercialAccountService.js');
  const { default: audit } = await import('../services/AuditLogService.js');
  const security = new AdministrativeSecurityService({ models, sequelize: db, audit });
  const commerce = new CommercialAccountService({ security, models });
  const qi = db.getQueryInterface();
  const r = { ADMINISTRADOR: 41, INGENIERO: 42, CLIENTE: 43, SUPERADMIN: 44, CUSTOM_TEST: 45 };
  const u = { admin: 101, engineer: 102, client: 103, empty: 104, sa: 105, sa2: 106, custom: 107 };
  const pid = (code) => catalogue.permissions.findIndex((p) => p.code === code) + 501;
  const pair = (code, role = 'INGENIERO') => ({ role_id: r[role], permission_id: pid(code) });
  const raw = { hooks: false, administrativeAuditHandled: true };
  const check = (promise, code) => assert.rejects(promise, (error) => error.code === code, code);
  const userBody = (suffix = randomUUID()) => ({ nombre: 'Sintético', email: suffix + '@example.invalid', telefono: '000-synthetic', password: 'Synthetic-Password-Only', role_id: r.INGENIERO });
  const clientBody = (suffix = randomUUID()) => ({ razon_social: 'Cliente sintético', email: suffix + '@example.invalid', telefono: '', iva_id: 1, ingenieros: [{ user_id: u.engineer, es_principal: true }] });
  async function reset({ superadmins = true } = {}) {
    for (const table of ['audit_logs', 'cliente_invitaciones', 'cliente_ingenieros', 'clientes', 'user_roles', 'role_permissions', 'permissions', 'roles', 'users']) {
      await db.query('DELETE FROM `' + table + '`');
    }
    const now = new Date();
    await qi.bulkInsert('roles', Object.entries(r).map(([codigo, id]) => ({ id, codigo, nombre: codigo, descripcion: 'Sintético', createdAt: now, updatedAt: now, deletedAt: null })));
    await qi.bulkInsert('users', Object.entries(u).map(([name, id]) => ({ id, nombre: 'Sintético ' + name, email: name + '@example.invalid', telefono: '', password: 'Synthetic-not-used-to-login', salt: null, createdAt: now, updatedAt: now, deletedAt: null })));
    await qi.bulkInsert('permissions', catalogue.permissions.map((p, i) => ({ id: i + 501, nombre: p.code, descripcion: p.description, createdAt: now, updatedAt: now })));
    await qi.bulkInsert('user_roles', [
      { user_id: u.admin, role_id: r.ADMINISTRADOR }, { user_id: u.engineer, role_id: r.INGENIERO },
      { user_id: u.client, role_id: r.CLIENTE }, { user_id: u.custom, role_id: r.CUSTOM_TEST },
      ...(superadmins ? [{ user_id: u.sa, role_id: r.SUPERADMIN }, { user_id: u.sa2, role_id: r.SUPERADMIN }] : []),
    ]);
    const grants = [];
    for (const p of catalogue.permissions) for (const role of ['ADMINISTRADOR','INGENIERO','CLIENTE']) {
      const a = p.assignments[role];
      if (p.implementation === 'ACTIVE' && a.category !== 'No' && /^(E-G|E-B[1-7]|D-3\.28|R-[567])(?:$|\s)/.test(a.origin)) grants.push({ role_id: r[role], permission_id: pid(p.code), scope_code: a.scopeCode });
    }
    await qi.bulkInsert('role_permissions', grants);
  }
  async function scenario(name, fn, options) {
    await t.test(name, async () => { await reset(options); await fn(); });
  }
  try {
    await scenario('cero Superadmins permite altas comunes y deniega administración exclusiva', async () => {
      const created = await security.createUser(u.admin, userBody());
      assert.ok(created.id);
      assert.equal(await UserRoles.count({ where: { user_id: created.id, role_id: r.INGENIERO } }), 1);
      assert.ok(await (await Users.findByPk(created.id)).validatePass('Synthetic-Password-Only'));
      assert.ok(!('password' in created) && !('salt' in created));
      await check(security.createRole(u.admin, { nombre: 'No permitido' }), 'SUPERADMIN_REQUIRED');
      await check(security.permissionAction(u.admin, 'list'), 'SUPERADMIN_REQUIRED');
    }, { superadmins: false });

    await scenario('actor vigente: sin roles, Ingeniero, Cliente y usuario eliminado se deniegan', async () => {
      for (const id of [u.empty, u.engineer, u.client]) await check(security.createUser(id, userBody()), 'ADMIN_CAPABILITY_REQUIRED');
      await Users.destroy({ where: { id: u.admin }, ...raw });
      await check(security.createUser(u.admin, userBody()), 'ACTOR_NOT_ACTIVE');
    });
    await scenario('concesiones revocadas y cantidades variables son estados operativos válidos', async () => {
      await RolePermissions.destroy({ where: pair('clientes.view'), ...raw });
      await security.assignRole(u.admin, u.empty, r.INGENIERO);
      await RolePermissions.destroy({ where: pair('usuarios.roles.assign', 'ADMINISTRADOR'), ...raw });
      await check(security.assignRole(u.admin, u.client, r.INGENIERO), 'ADMIN_CAPABILITY_REQUIRED');
    });
    await scenario('techo por permiso y política, sin préstamo de alcance entre roles', async () => {
      await RolePermissions.update({ scope_code: 'GLOBAL' }, { where: pair('clientes.update'), ...raw });
      await check(security.assignRole(u.admin, u.empty, r.INGENIERO), 'DELEGATION_CEILING');
      await check(security.createUser(u.admin, userBody()), 'DELEGATION_CEILING');
    });
    await scenario('actor debe conservar cobertura administrativa de cada concesión delegada', async () => {
      await RolePermissions.destroy({ where: pair('clientes.view', 'ADMINISTRADOR'), ...raw });
      await check(security.assignRole(u.admin, u.empty, r.INGENIERO), 'DELEGATION_COVERAGE');
    });
    await scenario('multirrol, autoasignación, targets privilegiados y roles personalizados', async () => {
      for (const id of [r.ADMINISTRADOR, r.SUPERADMIN, r.CUSTOM_TEST]) await check(security.assignRole(u.admin, u.empty, id), 'DELEGATION_CEILING');
      await check(security.assignRole(u.admin, u.admin, r.CLIENTE), 'SELF_ASSIGNMENT');
      await qi.bulkInsert('user_roles', [{ user_id: u.engineer, role_id: r.CUSTOM_TEST }]);
      await check(security.assignRole(u.admin, u.engineer, r.CLIENTE), 'PROTECTED_ACCOUNT');
      for (const id of [u.admin, u.sa, u.custom, u.engineer]) await check(security.updateUser(u.admin, id, { email: 'takeover@example.invalid', password: 'Synthetic-Only-Password' }), 'PROTECTED_ACCOUNT');
      await check(security.revokeRole(u.admin, u.client, r.CLIENTE), 'SUPERADMIN_REQUIRED');
    });
    await scenario('asignación compuesta correcta, duplicados, revocación exacta', async () => {
      await security.assignRole(u.admin, u.empty, r.CLIENTE);
      assert.equal(await UserRoles.count({ where: { user_id: u.empty, role_id: r.CLIENTE } }), 1);
      await check(security.assignRole(u.admin, u.empty, r.CLIENTE), 'USER_ROLE_EXISTS');
      await security.revokeRole(u.sa, u.empty, r.CLIENTE);
      assert.equal(await UserRoles.count({ where: { user_id: u.client, role_id: r.CLIENTE } }), 1);
    });
    await scenario('perfil administrativo rechaza rol, ID ajeno y secretos arbitrarios; email usa collation', async () => {
      for (const body of [{ role_id: r.SUPERADMIN }, { role_ids: [] }, { salt: 'x' }, { deletedAt: null }]) await check(security.updateUser(u.admin, u.client, body), 'INVALID_FIELDS');
      await check(security.updateUser(u.admin, u.client, { id: u.sa }), 'CONFLICTING_ID');
      await check(security.updateUser(u.admin, u.client, { email: 'ADMIN@example.invalid' }), 'EMAIL_EXISTS');
      await check(security.createUser(u.admin, { ...userBody(), password: '123456' }), 'INVALID_PASSWORD');
      const users = await security.listUsers(u.admin);
      assert.ok(!users.some((row) => [u.sa,u.admin,u.custom].includes(row.id)));
      assert.ok(users.every((row) => !('password' in row) && !('salt' in row)));
    });
    await scenario('roles CUSTOM inmutables, colisiones y borrado sin cascadas', async () => {
      const code = 'a'.repeat(32);
      const controlled = new AdministrativeSecurityService({ models, sequelize: db, audit, uuid: () => code });
      const role = await controlled.createRole(u.sa, { nombre: 'Rol de ensayo' });
      assert.equal(role.codigo, 'CUSTOM_' + code.toUpperCase());
      await check(controlled.createRole(u.sa, { nombre: 'Otro rol' }), 'ROLE_CODE_COLLISION');
      await check(security.createRole(u.sa, { nombre: 'X', codigo: 'SUPERADMIN' }), 'INVALID_FIELDS');
      await check(security.updateRole(u.sa, role.id, { codigo: 'CLIENTE' }), 'INVALID_FIELDS');
      await check(security.deleteRole(u.sa, r.SUPERADMIN), 'PROTECTED_SUPERADMIN');
      await check(security.deleteRole(u.sa, r.INGENIERO), 'ROLE_IN_USE');
      await security.deleteRole(u.sa, role.id);
      assert.ok((await Roles.findByPk(role.id, { paranoid: false })).deletedAt);
    });
    await scenario('catálogo canónico, collation, alias, parámetros y permisos nuevos sin compatibilidad implícita', async () => {
      await qi.bulkInsert('permissions', [{ nombre: 'Legacy.Collide', descripcion: 'Sintético', createdAt: new Date(), updatedAt: new Date() }]);
      await check(security.permissionAction(u.sa, 'create', null, { nombre: 'legacy.collide' }), 'PERMISSION_EXISTS');
      const row = await security.permissionAction(u.sa, 'create', null, { nombre: 'custom.test', descripcion: 'Prueba' });
      assert.equal((await security.permissionAction(u.sa, 'get', row.id)).nombre, 'custom.test');
      await check(security.permissionAction(u.sa, 'create', null, { nombre: 'custom.test' }), 'PERMISSION_EXISTS');
      await check(security.permissionAction(u.sa, 'create', null, { nombre: 'AUDIT_READ' }), 'INVALID_PERMISSION');
      await check(security.permissionAction(u.sa, 'update', row.id, { nombre: 'custom.other' }), 'INVALID_FIELDS');
      await check(security.grantAction(u.sa, 'create', r.CUSTOM_TEST, row.id, 'GLOBAL'), 'INVALID_SCOPE');
      await check(security.permissionAction(u.sa, 'delete', pid('clientes.view')), 'PERMISSION_IN_USE');
      await security.permissionAction(u.sa, 'update', row.id, { descripcion: 'Cambio' });
      await security.permissionAction(u.sa, 'delete', row.id);
      assert.equal(await Permissions.findByPk(row.id), null);
    });
    await scenario('actor multirrol reconoce SUPERADMIN en un rol posterior sin privilegios del JWT', async () => {
      await qi.bulkInsert('user_roles', [{ user_id: u.client, role_id: r.SUPERADMIN }]);
      assert.ok((await security.createRole(u.client, { nombre: 'Actor multirrol sintético' })).codigo.startsWith('CUSTOM_'));
    });
    await scenario('InnoDB: altas concurrentes impiden duplicar email y código CUSTOM sin UNIQUE físico', async () => {
      const body = userBody();
      const accounts = await Promise.allSettled([security.createUser(u.admin, body), security.createUser(u.admin, body)]);
      assert.equal(accounts.filter((row) => row.status === 'fulfilled').length, 1);
      assert.equal(accounts.find((row) => row.status === 'rejected').reason.code, 'EMAIL_EXISTS');
      const controlled = new AdministrativeSecurityService({ models, sequelize: db, audit, uuid: () => 'b'.repeat(32) });
      const roles = await Promise.allSettled([controlled.createRole(u.sa, { nombre: 'Concurrente A' }), controlled.createRole(u.sa, { nombre: 'Concurrente B' })]);
      assert.equal(roles.filter((row) => row.status === 'fulfilled').length, 1);
      assert.equal(roles.find((row) => row.status === 'rejected').reason.code, 'ROLE_CODE_COLLISION');
    });
    await scenario('concesiones exigen par completo y política explícita compatible; futuro y SA cerrados', async () => {
      for (const scope of [null, '', 'UNKNOWN', 'OWN_SENT_ALERTS']) await check(security.grantAction(u.sa, 'create', r.CUSTOM_TEST, pid('clientes.view'), scope), 'INVALID_SCOPE');
      const future = catalogue.permissions.find((p) => p.implementation === 'FUTURE' && registry.compatibility[p.code].length);
      if (future) await check(security.grantAction(u.sa, 'create', r.CUSTOM_TEST, pid(future.code), registry.compatibility[future.code][0]), 'FUTURE_PERMISSION');
      await check(security.grantAction(u.sa, 'create', r.SUPERADMIN, pid('clientes.view'), 'GLOBAL'), 'PROTECTED_SUPERADMIN');
      await security.grantAction(u.sa, 'create', r.CUSTOM_TEST, pid('clientes.view'), 'GLOBAL');
      await check(security.grantAction(u.sa, 'create', r.CUSTOM_TEST, pid('clientes.view'), 'GLOBAL'), 'GRANT_EXISTS');
      await security.grantAction(u.sa, 'delete', r.CUSTOM_TEST, pid('clientes.view'));
      assert.equal(await RolePermissions.count({ where: pair('clientes.view') }), 1);
    });
    await scenario('último SA: paranoid define activo; bajas y revocaciones protegidas', async () => {
      await security.deleteUser(u.sa, u.sa2);
      await check(security.revokeRole(u.sa, u.sa, r.SUPERADMIN), 'LAST_SUPERADMIN');
      await check(security.deleteUser(u.sa, u.sa), 'LAST_SUPERADMIN');
      await security.restoreUser(u.sa, u.sa2);
      await security.revokeRole(u.sa, u.sa2, r.SUPERADMIN);
      assert.equal(await UserRoles.count({ where: { user_id: u.sa, role_id: r.SUPERADMIN } }), 1);
    });
    await scenario('InnoDB: dos revocaciones simultáneas conservan un SA activo', async () => {
      const results = await Promise.allSettled([security.revokeRole(u.sa, u.sa, r.SUPERADMIN), security.revokeRole(u.sa2, u.sa2, r.SUPERADMIN)]);
      assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1);
      assert.equal(results.find((row) => row.status === 'rejected').reason.code, 'LAST_SUPERADMIN');
      assert.equal(await UserRoles.count({ where: { role_id: r.SUPERADMIN } }), 1);
    });
    await scenario('InnoDB: delegación espera al cambio de alcance y revalida después del bloqueo', async () => {
      let release, entered;
      const gate = new Promise((resolve) => { release = resolve; });
      const locked = new Promise((resolve) => { entered = resolve; });
      const first = new AdministrativeSecurityService({ models, sequelize: db, audit, onLocked: async () => { entered(); await gate; } });
      const changing = first.grantAction(u.sa, 'update', r.INGENIERO, pid('clientes.update'), 'GLOBAL');
      await locked;
      let completed = false;
      const assignment = security.assignRole(u.admin, u.empty, r.INGENIERO).then(() => { completed = true; return null; }, (error) => { completed = true; return error; });
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(completed, false);
      release();
      await changing;
      assert.equal((await assignment).code, 'DELEGATION_CEILING');
      assert.equal(await UserRoles.count({ where: { user_id: u.empty } }), 0);
    });
    await scenario('rollback real de cuenta+asignación; rechazo auditado fuera del rollback', async () => {
      const body = userBody();
      const original = UserRoles.create;
      UserRoles.create = async () => { throw new Error('synthetic-write-failure'); };
      try { await assert.rejects(security.createUser(u.admin, body)); } finally { UserRoles.create = original; }
      assert.equal(await Users.count({ where: { email: body.email } }), 0);
      assert.equal(await AuditLogs.count({ where: { action: 'CREATE_USER' } }), 0);
      assert.equal(await AuditLogs.count({ where: { action: 'ADMIN_REJECT', status: 'FAILURE' } }), 1);
    });
    await scenario('fallo de auditoría revierte mutación sin exponer secretos', async () => {
      const body = userBody();
      const failing = new AdministrativeSecurityService({ models, sequelize: db, audit: { record: async (event) => { if (event.transaction) throw new Error('synthetic-audit-failure'); return audit.record(event); } } });
      await assert.rejects(failing.createUser(u.admin, body));
      assert.equal(await Users.count({ where: { email: body.email } }), 0);
      const logs = JSON.stringify((await AuditLogs.findAll()).map((row) => row.toJSON()));
      assert.ok(!logs.includes(body.password) && !logs.includes('synthetic-audit-failure'));
    });
    await scenario('alta comercial atómica fija, contraseña aleatoria y comunicación tras commit', async () => {
      // La provisión no necesita la administración genérica de usuarios.
      await RolePermissions.destroy({ where: { role_id: r.ADMINISTRADOR, permission_id: [pid('usuarios.create'),pid('usuarios.roles.assign')] }, ...raw });
      let notified = false;
      const result = await commerce.create(u.admin, clientBody(), { notify: async ({ cliente }) => {
        const committed = await Clientes.findByPk(cliente.id);
        assert.ok(committed?.user_id);
        assert.equal(await UserRoles.count({ where: { user_id: committed.user_id, role_id: r.CLIENTE } }), 1);
        notified = true;
      } });
      assert.ok(notified && result.communications[0].sent);
      assert.equal(await ClienteIngenieros.count({ where: { cliente_id: result.cliente.id } }), 1);
      const account = await Users.findByPk(result.cliente.user_id);
      assert.ok(account.password.startsWith('$2') && account.salt);
    });
    await scenario('fallo comercial intermedio revierte las tres entidades y no comunica', async () => {
      const body = clientBody();
      let notified = false;
      const original = UserRoles.create;
      UserRoles.create = async () => { throw new Error('synthetic-commercial-failure'); };
      try { await assert.rejects(commerce.create(u.admin, body, { notify: () => { notified = true; } })); } finally { UserRoles.create = original; }
      assert.equal(await Clientes.count(), 0);
      assert.equal(await Users.count({ where: { email: body.email } }), 0);
      assert.equal(notified, false);
    });
    await scenario('provisión se detiene con Cliente ampliado o cuenta por email ambigua', async () => {
      const grant = [...initialCeiling('CLIENTE')][0];
      await RolePermissions.update({ scope_code: 'GLOBAL' }, { where: pair(grant[0], 'CLIENTE'), ...raw });
      await check(commerce.create(u.admin, clientBody()), 'UNSAFE_CLIENT_ROLE');
      await RolePermissions.update({ scope_code: grant[1] }, { where: pair(grant[0], 'CLIENTE'), ...raw });
      await check(commerce.create(u.admin, { ...clientBody(), email: 'admin@example.invalid' }), 'EMAIL_EXISTS');
      assert.equal(await Clientes.count(), 0);
    });
    await scenario('DF-CONVERSION: creador no se reutiliza; conserva ingenieros e invalida invitaciones', async () => {
      const prospect = await Clientes.create({ razon_social: 'Prospecto sintético', email: 'prospect@example.invalid', iva_id: 1, tipo_registro: 'prospecto', user_id: u.admin }, raw);
      await qi.bulkInsert('cliente_ingenieros', [{ cliente_id: prospect.id, user_id: u.engineer, es_principal: true }]);
      await ClienteInvitaciones.create({ cliente_id: prospect.id, token_hash: 'a'.repeat(64), creado_por: u.admin, expires_at: new Date(Date.now() + 3600000), estado: 'pendiente' }, raw);
      const result = await commerce.convert(u.admin, prospect.id);
      assert.notEqual(result.cliente.user_id, u.admin);
      assert.equal(await ClienteIngenieros.count({ where: { cliente_id: prospect.id } }), 1);
      assert.equal((await ClienteInvitaciones.findOne({ where: { cliente_id: prospect.id } })).estado, 'expirado');
      assert.equal(await UserRoles.count({ where: { user_id: u.admin, role_id: r.ADMINISTRADOR } }), 1);
    });
    await scenario('DF-BORRADO: baja lógica conserva cuenta, roles y vínculos históricos', async () => {
      const result = await commerce.create(u.admin, clientBody());
      const userId = result.cliente.user_id;
      await commerce.delete(u.admin, result.cliente.id);
      assert.equal(await Clientes.findByPk(result.cliente.id), null);
      assert.ok((await Clientes.findByPk(result.cliente.id, { paranoid: false })).deletedAt);
      assert.ok(await Users.findByPk(userId));
      assert.equal(await UserRoles.count({ where: { user_id: userId } }), 1);
      assert.equal(await ClienteIngenieros.count({ where: { cliente_id: result.cliente.id } }), 1);
    });
    await scenario('edición comercial no altera identidad, roles, conversión ni baja; campos sensibles cerrados', async () => {
      for (const body of [{ user_id: u.sa }, { tipo_registro: 'cliente' }, { deletedAt: new Date() }, { role_id: r.SUPERADMIN }]) await check(commerce.update(u.admin, 1, body), 'INVALID_FIELDS');
      await check(commerce.update(u.engineer, 1, { ingenieros: [{ user_id: u.engineer, es_principal: true }] }), 'ADMIN_CAPABILITY_REQUIRED');
    });
    await scenario('fallo de comunicación posterior conserva commit y comunica resultado parcial', async () => {
      const result = await commerce.create(u.admin, clientBody(), { notify: async () => { throw new Error('synthetic-mail-failure'); } });
      assert.deepEqual(result.communications, [{ sent: false }]);
      assert.ok(await Clientes.findByPk(result.cliente.id));
      assert.ok(await Users.findByPk(result.cliente.user_id));
    });

    await scenario('HTTP real: POST/user privado, roles JWT ignorados y endpoint legacy intacto', async () => {
      const { default: express } = await import('express');
      const { default: cookieParser } = await import('cookie-parser');
      const { default: jwt } = await import('jsonwebtoken');
      const { router } = await import('../routes/index.js');
      const { auditContextMiddleware } = await import('../middlewares/auditContext.js');
      const app = express(); app.use(express.json()); app.use(cookieParser()); app.use(auditContextMiddleware); app.use(router);
      const server = app.listen(0, '127.0.0.1');
      await new Promise((resolve) => server.once('listening', resolve));
      const base = 'http://127.0.0.1:' + server.address().port;
      const request = (path, method, body, id, rol) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(id ? { Cookie: 'Token=' + jwt.sign({ id, rol, email: 'synthetic@example.invalid' }, process.env.SECRET, { expiresIn: '5m' }) } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      try {
        assert.equal((await request('/user', 'POST', userBody())).status, 401);
        assert.equal((await request('/user', 'POST', userBody(), u.engineer, 'Administrador')).status, 403);
        assert.equal((await request('/user', 'POST', userBody(), u.admin, 'Cliente')).status, 201);
        assert.equal((await request('/permissions/' + pid('clientes.view'), 'GET', null, u.admin, 'Superadmin')).status, 403);
        assert.equal((await request('/permissions/' + pid('clientes.view'), 'GET', null, u.sa, 'Cliente')).status, 200);
        assert.equal((await request('/user', 'PUT', { id: u.client, role_id: r.SUPERADMIN }, u.admin, 'Administrador')).status, 400);
        assert.equal((await request('/roles', 'POST', { nombre: 'HTTP Sintético' }, u.admin, 'Superadmin')).status, 403);
        assert.equal((await request('/roles', 'POST', { nombre: 'HTTP Sintético' }, u.sa, 'Cliente')).status, 201);
        const httpAudit = await AuditLogs.findOne({ where: { action: 'CREATE_ROLE' }, order: [['id', 'DESC']] });
        assert.equal(httpAudit.user_id, u.sa);
        assert.equal(httpAudit.http_method, 'POST');
        assert.equal(httpAudit.endpoint, '/roles');
        await RolePermissions.destroy({ where: pair('usuarios.create', 'ADMINISTRADOR'), ...raw });
        assert.equal((await request('/user', 'POST', userBody(), u.admin, 'Administrador')).status, 403);
        const source = await readFile(new URL('../routes/index.js', import.meta.url), 'utf8');
        assert.equal(source.split('\n').filter((line) => /^router\.post\('\/user',/.test(line)).length, 1);
        assert.match(source, /\/\/ router\.post\('\/role_permissions'/);
        assert.match(source, /verifyRole\(\[ROLES.ADMIN\]\).*|verifyRole/);
      } finally { await new Promise((resolve) => server.close(resolve)); }
    });
  } finally { await db.close(); }
});

