import { createRequire } from 'node:module';
import { policyState } from './administrativePolicy.js';
const require = createRequire(import.meta.url);
const registry = require('./rbac-policy-registry-v1.json');

// Disponibilidad de código, no otra matriz de grants ni configuración ejecutable.
export const runtimeScopes = Object.freeze({
  GLOBAL: 'universe', NOT_APPLICABLE: 'no-ownership',
  LINKED_CLIENTS: 'commercial-link', OWN_CLIENT: 'commercial-owner',
});
export const commercialDomains = Object.freeze({ clientes: 'cliente', prospectos: 'prospecto' });
const actions = /^(view|update|delete|engineers\.assign|type\.update|price_list\.assign|convert|invite)$/;
export const commercialPermission = (code, domain) => typeof domain === 'string' && Object.hasOwn(commercialDomains, domain)
  && typeof code === 'string' && code.startsWith(domain + '.') && actions.test(code.slice(domain.length + 1));

// Un contrato intrínsecamente propio no pasa a GLOBAL por la excepción de SA.
export const virtualScopeFor = code => registry.compatibility[code]?.length === 1
  && registry.compatibility[code][0] === 'OWN_USER' ? 'OWN_USER' : 'GLOBAL';

export function scopeRuntimeState(code, scope, domain, source = 'ROLE_PERMISSION') {
  const declared = policyState(code, scope);
  const virtual = source === 'SUPERADMIN';
  const compatible = virtual
    ? declared.registeredContract && scope === virtualScopeFor(code)
    : declared.compatible;
  const implemented = Object.hasOwn(runtimeScopes, scope);
  return Object.freeze({ ...declared, ordinaryCompatible: declared.compatible, compatible, implemented,
    domainAvailable: commercialPermission(code, domain),
    operationallyAvailable: compatible && !declared.future && implemented && commercialPermission(code, domain)
      && scope !== 'NOT_APPLICABLE' && (scope !== 'OWN_CLIENT' || domain === 'clientes'),
  });
}
