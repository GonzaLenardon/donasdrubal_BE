import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
// Solo datos declarativos, nunca validadores ni escritores de inicialización V1.
const base = require('./rbac-policy-registry-v1.json');
const catalogue = require('./rbac-catalog-v1.json');
const byCode = new Map(catalogue.permissions.map((permission) => [permission.code, permission]));
const approved = (origin) => /^(E-G|E-B[1-7]|D-3\.28|R-[567])(?:$|\s)/.test(origin);
export const RESERVED_ROLES = Object.freeze(['ADMINISTRADOR', 'INGENIERO', 'CLIENTE', 'SUPERADMIN']);
export const COMMON_ROLES = Object.freeze(['INGENIERO', 'CLIENTE']);
export const canonicalPermission = (code) => code === 'AUDIT_READ' ? 'audit.view' : code;

export class AdministrativeError extends Error {
  constructor(code, message, status = 403) { super(message); this.name = 'AdministrativeError'; this.code = code; this.status = status; }
}
export const fail = (code, message, status) => { throw new AdministrativeError(code, message, status); };
export const validId = (value, name = 'id') => {
  if (!/^[1-9]\d*$/.test(String(value ?? '')) || !Number.isSafeInteger(Number(value))) fail('INVALID_ID', name + ' inválido', 400);
  return Number(value);
};
export const fields = (body, allowed) => {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !allowed.includes(key))) fail('INVALID_FIELDS', 'El cuerpo contiene campos no permitidos', 400);
  return body;
};
export const text = (value, name, max, required = true) => {
  if (!required && (value === null || value === undefined)) return null;
  if (typeof value !== 'string' || (required && !value.trim()) || value.length > max) fail('INVALID_FIELD', name + ' inválido', 400);
  return value.trim();
};
export const roleCodeValid = (code) => typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code);
export const permissionCode = (value) => {
  if (typeof value !== 'string' || value.length > 100 || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(value)) fail('INVALID_PERMISSION', 'Identificador canónico inválido o reservado', 400);
  return value;
};
export const policyState = (code, scope) => {
  const canonical = canonicalPermission(code);
  const defined = base.policies[scope]?.defined === true;
  return {
    registeredContract: byCode.has(canonical),
    defined,
    compatible: defined && base.compatibility[canonical]?.includes(scope) === true,
    evaluatorImplemented: false,
    operationallyEnabled: false,
    future: byCode.get(canonical)?.implementation === 'FUTURE',
  };
};
export const validateGrant = (code, scope) => {
  const state = policyState(code, scope);
  if (typeof scope !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(scope) || !state.compatible) fail('INVALID_SCOPE', 'Política desconocida o incompatible', 400);
  if (state.future) fail('FUTURE_PERMISSION', 'La funcionalidad futura no admite concesiones operativas', 409);
  return state;
};
export const initialCeiling = (roleCode) => {
  if (!COMMON_ROLES.includes(roleCode)) return new Map();
  return new Map(catalogue.permissions.flatMap((permission) => {
    const assignment = permission.assignments[roleCode];
    return permission.implementation === 'ACTIVE' && assignment.category !== 'No' && approved(assignment.origin)
      ? [[permission.code, assignment.scopeCode]] : [];
  }));
};
export const administrativeCoverage = (code) => {
  const permission = byCode.get(code);
  const assignment = permission?.assignments.ADMINISTRADOR;
  return permission?.implementation === 'ACTIVE' && assignment?.category !== 'No' && approved(assignment.origin) ? assignment.scopeCode : null;
};
export const isCanonicalContract = (code) => byCode.has(code);
export const safeUser = (user) => Object.fromEntries(['id', 'nombre', 'email', 'telefono'].map((key) => [key, user[key]]));
