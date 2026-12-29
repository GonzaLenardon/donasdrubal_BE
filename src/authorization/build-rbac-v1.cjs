'use strict';

// Generación fuera de ejecución de migraciones. La versión aplicada se congela.
const ROLE_ALIASES = { SA: 'SUPERADMIN', A: 'ADMINISTRADOR', I: 'INGENIERO', C: 'CLIENTE' };
const POLICY_CODES = ['GLOBAL', 'LINKED_CLIENTS', 'OWN_CLIENT', 'OWN_USER', 'OWN_RECORDS', 'NOT_APPLICABLE', 'LINKED_OR_OWN_INTERNAL_REMITOS', 'OWN_INTERNAL_REMITOS', 'OWN_ALERTS', 'OWN_RECEIVED_ALERTS', 'OWN_SENT_ALERTS', 'LINKED_CLIENT_NOTES', 'LINKED_CLIENT_PRICE_LISTS'];

const approvedOrigin = (origin) => /^(E-G|E-B[1-7]|D-3\.28|R-[567])(?:$|\s)/.test(origin);

function originFor(text, alias) {
  const clauses = text.split(';').map((value) => value.trim())
    .filter((value) => value.split(':')[0].trim().split('/').includes(alias));
  if (clauses.length !== 1) throw new Error('Origen ambiguo en tabla 3.29.');
  return clauses[0].split(':').slice(1).join(':').trim();
}

function scopeFor(code, category, origin) {
  if (category === 'No') return null;
  if (category === 'G') return 'GLOBAL';
  if (category === 'S') return 'NOT_APPLICABLE';
  if (category === 'P') {
    const own = {
      'alertas.view': 'OWN_ALERTS',
      'alertas.create': 'OWN_SENT_ALERTS',
      'alertas.update': 'OWN_RECEIVED_ALERTS',
      'remitos.create_internal': 'OWN_INTERNAL_REMITOS',
      'autorizaciones.view': 'OWN_USER',
      'usuarios.password.change': 'OWN_USER',
    };
    if (own[code]) return own[code];
    if (code.startsWith('usuarios.self.')) return 'OWN_USER';
    if (/^(clientes|maquinas|calibraciones|pozos|muestras|jornadas|dashboards|descuentos)\./.test(code)) return 'OWN_CLIENT';
  }
  if (category === 'V') {
    if (['remitos.view', 'remitos.files.view', 'remitos.files.create', 'remitos.missing.view'].includes(code)) return 'LINKED_OR_OWN_INTERNAL_REMITOS';
    if (code === 'remitos.create') return 'LINKED_CLIENTS';
    if (['notas.view', 'notas.create'].includes(code)) return 'LINKED_CLIENT_NOTES';
    if (['listas_precios.view', 'listas_precios.items.view'].includes(code)) return 'LINKED_CLIENT_PRICE_LISTS';
    // Contrato auxiliar pendiente, sin concesión aprobada ni carga operativa.
    if (code === 'usuarios.selectors.view' && !approvedOrigin(origin)) return null;
    if (/^(clientes|prospectos|maquinas|calibraciones|pozos|muestras|jornadas|facturas|prefacturas|descuentos|dashboards|informes)\./.test(code)) return 'LINKED_CLIENTS';
  }
  throw new Error('Traducción de alcance ambigua: ' + code + ' / ' + category);
}

function fromMarkdown(markdown) {
  const start = markdown.indexOf('### 3.29.');
  if (start < 0) throw new Error('Falta tabla 3.29.');
  const tail = markdown.slice(start);
  const end = tail.slice(1).search(/\n## /);
  const section = end < 0 ? tail : tail.slice(0, end + 1);
  const rows = section.split(/\r?\n/).filter((line) => line.startsWith('| `'));
  const permissions = rows.map((line) => {
    const row = line.split('|').slice(1, -1).map((value) => value.trim());
    if (row.length !== 10) throw new Error('Columnas inesperadas en 3.29.');
    const code = row[0].replaceAll('`', '');
    const assignments = {};
    for (const [alias, index] of [['SA', 4], ['A', 5], ['I', 6], ['C', 7]]) {
      const origin = originFor(row[9], alias);
      assignments[ROLE_ALIASES[alias]] = {
        category: row[index], origin,
        scopeCode: alias === 'SA' ? null : scopeFor(code, row[index], origin),
      };
    }
    if (!/^[AF] /.test(row[3])) throw new Error('Estado de implementación desconocido.');
    return { code, description: row[1], implementation: row[3].startsWith('A ') ? 'ACTIVE' : 'FUTURE', sourceState: row[3], restriction: row[8], decisionOrigin: row[9], assignments };
  }).sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
  const manifest = { version: 1, source: { document: 'docs/authorization-design.md', section: '3.29', revision: '2026-12-29' }, permissions };
  const registry = {
    version: 1,
    policies: Object.fromEntries(POLICY_CODES.map((code) => [code, { defined: true, evaluatorImplemented: false, operationallyEnabled: false }])),
    compatibility: Object.fromEntries(permissions.map((permission) => [permission.code, [...new Set(Object.values(permission.assignments).map((assignment) => assignment.scopeCode).filter(Boolean))].sort()])),
  };
  return { manifest, registry };
}

module.exports = { fromMarkdown, approvedOrigin, POLICY_CODES };
