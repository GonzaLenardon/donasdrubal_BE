import { Op, literal } from 'sequelize';
import { fail, fields, validId, text } from '../authorization/administrativePolicy.js';
import { permissionRequirements } from './AuthorizationService.js';
import { CommercialAccountService } from './CommercialAccountService.js';
import { commercialDomains, commercialPermission, scopeRuntimeState } from '../authorization/scopeRuntime.js';
import { hasAdministrativeLock } from '../authorization/administrativeTransaction.js';

// Proyección mínima común: no incorpora notas internas, cuenta, asignaciones ni
// configuración administrativa cuya publicación no está acreditada por .view.
export const commercialReadFields = Object.freeze(['id','tipo_registro','razon_social','direccion_fiscal','cuil_cuit','iva_id','telefono','email','direccion','ciudad','provincia','pais','createdAt','updatedAt']);
const and = parts => ({ [Op.and]: parts });
const none = () => ({ id: { [Op.in]: [] } });
const ownIdentity = context => context.roles.filter(r => r.codigo === 'CLIENTE').length === 1;

export function clientUpdateRequirements(body) {
  const data = new CommercialAccountService({}).data(body);
  if (!Object.keys(body).length) fail('INVALID_FIELDS', 'Se requiere un cambio explícito', 400);
  const codes = ['clientes.update'];
  if (Object.hasOwn(body, 'ingenieros')) codes.push('clientes.engineers.assign');
  if (Object.hasOwn(data, 'tipo_cliente_id')) codes.push('clientes.type.update');
  if (Object.hasOwn(data, 'price_list_id')) codes.push('clientes.price_list.assign');
  return { data, engineersInput: body.ingenieros, requirements: permissionRequirements(codes, { mode: 'AND' }) };
}

export function commercialFilters(input = {}) {
  fields(input, ['id','search','ciudad','limit','offset']);
  const where = [];
  if ('id' in input) where.push({ id: validId(input.id, 'id') });
  if ('ciudad' in input) where.push({ ciudad: text(input.ciudad, 'ciudad', 255) });
  if ('search' in input) {
    const term = '%' + text(input.search, 'search', 255) + '%';
    where.push({ [Op.or]: ['razon_social','cuil_cuit','email'].map(name => ({ [name]: { [Op.like]: term } })) });
  }
  const integer = (value, fallback, max, min) => {
    if (value === undefined) return fallback;
    if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) fail('INVALID_PAGINATION','Paginación inválida',400);
    return Number(value);
  };
  return { where: and(where), limit: integer(input.limit, 50, 100, 1), offset: integer(input.offset, 0, 1000000, 0) };
}

export class DataScopingService {
  constructor({ models, sequelize }) { this.models = models; this.db = sequelize; }

  #compile(context, requirements, domain, { write = false } = {}) {
    if (!context?.user || !Array.isArray(context.roles) || typeof context.grantsFor !== 'function') fail('UNAUTHENTICATED','Falta identidad verificada',401);
    const userId = validId(context.user.id);
    if (typeof domain !== 'string' || !Object.hasOwn(commercialDomains, domain) || !requirements.permissions.every(code => commercialPermission(code, domain))) fail('DATA_SCOPING_REQUIRED','Falta un contrato de dominio implementado',403);
    // Revalidar también el objeto de requisitos recibido por la API interna.
    const required = permissionRequirements(requirements.permissions, { mode: requirements.mode });
    const replacements = { scope_user: userId }, considered = [], clauses = [];
    let functional = 0, usable = 0, sequence = 0;
    for (const permission of required.permissions) {
      const grants = context.grantsFor(permission), branches = [];
      if (grants.length) functional++;
      considered.push({ permission, grants });
      for (const g of grants) {
        if (g.permission !== permission) continue;
        const runtime = scopeRuntimeState(permission, g.scope_code, domain, g.source);
        if (!runtime.operationallyAvailable) continue;
        const virtual = g.source === 'SUPERADMIN';
        if (virtual && (!context.isSuperadmin || g.role.codigo !== 'SUPERADMIN')) continue;
        if (g.scope_code === 'OWN_CLIENT' && !ownIdentity(context)) continue;
        const suffix = sequence++, key = name => 's' + suffix + '_' + name;
        replacements[key('role')] = validId(g.role.id);
        replacements[key('code')] = g.role.codigo;
        replacements[key('permission')] = validId(g.permission_id);
        replacements[key('name')] = permission;
        replacements[key('scope')] = g.scope_code;
        const locking = write ? ' FOR UPDATE' : '';
        // Predicado fijo parametrizado: confirma vigencia y grant actuales sin
        // volver a cargar todos los roles/permisos desde cada evaluador.
        const authority = virtual
          ? `EXISTS (SELECT 1 FROM users su JOIN user_roles sur ON sur.user_id=su.id JOIN roles sr ON sr.id=sur.role_id JOIN permissions p ON p.id=:${key('permission')} AND p.nombre=:${key('name')} WHERE su.id=:scope_user AND su.deletedAt IS NULL AND sr.id=:${key('role')} AND sr.codigo='SUPERADMIN' AND sr.deletedAt IS NULL${locking})`
          : `EXISTS (SELECT 1 FROM users su JOIN user_roles sur ON sur.user_id=su.id JOIN roles sr ON sr.id=sur.role_id JOIN role_permissions rp ON rp.role_id=sr.id JOIN permissions p ON p.id=rp.permission_id WHERE su.id=:scope_user AND su.deletedAt IS NULL AND sr.id=:${key('role')} AND sr.codigo=:${key('code')} AND sr.deletedAt IS NULL AND p.id=:${key('permission')} AND p.nombre=:${key('name')} AND rp.scope_code=:${key('scope')}${locking})`;
        const parts = [literal(authority)];
        if (g.scope_code === 'LINKED_CLIENTS') parts.push({ id: { [Op.in]: literal(`(SELECT ci.cliente_id FROM cliente_ingenieros ci WHERE ci.user_id=:scope_user${locking})`) } });
        if (g.scope_code === 'OWN_CLIENT') {
          parts.push({ user_id: userId });
          parts.push(literal(`EXISTS (SELECT 1 FROM user_roles our JOIN roles ownrole ON ownrole.id=our.role_id WHERE our.user_id=:scope_user AND ownrole.codigo='CLIENTE' AND ownrole.deletedAt IS NULL${locking})`));
        }
        branches.push(and(parts));
      }
      if (branches.length) usable++;
      clauses.push(branches.length ? { [Op.or]: branches } : none());
    }
    const enough = n => required.mode === 'AND' ? n === required.permissions.length : n > 0;
    if (!enough(functional)) fail('PERMISSION_DENIED','Falta autorización funcional',403);
    if (!enough(usable)) fail('DATA_SCOPING_REQUIRED','No hay evaluador aplicable o titularidad acreditada',403);
    const scope = { [required.mode === 'AND' ? Op.and : Op.or]: clauses };
    return { where: and([{ tipo_registro: commercialDomains[domain], deletedAt: null }, scope]), replacements,
      evidence: { domain, requirements: required.permissions, mode: required.mode, concessionsConsidered: considered, evaluated: true, queryAuthorized: true, recordAuthorized: false } };
  }

  #reading(requirements, domain) {
    if (!Array.isArray(requirements?.permissions) || !requirements.permissions.length || !requirements.permissions.every(code => code === domain + '.view')) fail('DATA_SCOPING_REQUIRED','La lectura requiere el contrato de consulta del dominio',403);
  }

  async list(context, requirements, { domain, filters = {} } = {}) {
    this.#reading(requirements, domain);
    const compiled = this.#compile(context, requirements, domain), query = commercialFilters(filters);
    return this.db.transaction({ readOnly: true, isolationLevel: 'REPEATABLE READ' }, async transaction => {
      const result = await this.models.Clientes.findAndCountAll({ where: and([compiled.where, query.where]), replacements: compiled.replacements,
        attributes: [...commercialReadFields], order: [['id','ASC']], limit: query.limit, offset: query.offset, transaction });
      return { rows: result.rows.map(row => row.get({ plain: true })), count: result.count, limit: query.limit, offset: query.offset, authorization: compiled.evidence };
    });
  }

  async get(context, requirements, { domain, id } = {}) {
    this.#reading(requirements, domain);
    if (id == null) fail('DATA_SCOPING_REQUIRED','Falta identificar el recurso',403);
    const compiled = this.#compile(context, requirements, domain);
    const row = await this.models.Clientes.findOne({ where: and([compiled.where, { id: validId(id, 'cliente_id') }]), replacements: compiled.replacements, attributes: [...commercialReadFields] });
    if (!row) fail('RESOURCE_NOT_FOUND','Registro no disponible',404);
    return { record: row.get({ plain: true }), authorization: { ...compiled.evidence, recordAuthorized: true, resourceId: row.id } };
  }

  async checkRecord(context, requirements, { domain, id } = {}) {
    if (id == null) fail('DATA_SCOPING_REQUIRED','Falta identificar el recurso',403);
    const compiled = this.#compile(context, requirements, domain);
    const row = await this.models.Clientes.findOne({ where: and([compiled.where, { id: validId(id, 'cliente_id') }]), replacements: compiled.replacements, attributes: ['id'] });
    if (!row) fail('RESOURCE_NOT_FOUND','Registro no disponible',404);
    return { ...compiled.evidence, recordAuthorized: true, resourceId: row.id };
  }

  async lockClientForUpdate(context, { id, payload, transaction } = {}) {
    if (!hasAdministrativeLock(transaction)) fail('SCOPED_TRANSACTION_REQUIRED','Se requiere la transacción administrativa común vigente',409);
    const prepared = clientUpdateRequirements(payload), compiled = this.#compile(context, prepared.requirements, 'clientes', { write: true });
    const row = await this.models.Clientes.findOne({ where: and([compiled.where, { id: validId(id, 'cliente_id') }]), replacements: compiled.replacements, transaction, lock: transaction.LOCK.UPDATE });
    if (!row) fail('RESOURCE_NOT_FOUND','Registro no disponible',404);
    return { ...prepared, record: row, authorization: { ...compiled.evidence, recordAuthorized: true, resourceId: row.id } };
  }
}
