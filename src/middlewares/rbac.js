import { verifySessionToken } from '../authorization/sessionToken.js';
import { validId } from '../authorization/administrativePolicy.js';
import { getAuditContext } from '../services/auditContext.js';
import { permissionRequirements, functionalDecision } from '../services/AuthorizationService.js';

const resolveCurrent = async id => (await import('../services/authorization.js')).authorization.resolve(id);
const deny = (res, status, code) => res.status(status).json({ ok: false, code, mensaje: status === 401 ? 'No autorizado' : status === 403 ? 'Acceso denegado' : 'Autorización temporalmente no disponible' });

export function createRbacMiddleware({ resolve = resolveCurrent, verify = verifySessionToken } = {}) {
  // Caché exclusivamente de la petición, inaccesible desde body/JWT/req.user.
  const requests = new WeakMap();
  const authenticate = async (req, res, next) => {
    delete req.auth; delete req.authorization;
    const token = req.cookies?.Token;
    if (typeof token !== 'string' || !token) { delete req.user; requests.delete(req); return deny(res, 401, 'UNAUTHENTICATED'); }
    let entry = requests.get(req);
    try {
      if (!entry || entry.token !== token) {
        requests.delete(req);
        let decoded, id;
        try { decoded = verify(token); id = validId(decoded?.id); }
        catch { delete req.user; return deny(res, 401, 'UNAUTHENTICATED'); }
        entry = { token, decoded, pending: Promise.resolve().then(() => resolve(id)) };
        requests.set(req, entry);
      }
      const context = await entry.pending;
      if (requests.get(req) !== entry || req.cookies?.Token !== entry.token) return deny(res, 401, 'UNAUTHENTICATED');
      req.user = { id: context.user.id, email: context.user.email, rol: entry.decoded.rol };
      req.auth = context;
      const audit = getAuditContext(); if (audit) audit.actor = { id: context.user.id, type: 'user' };
    } catch (error) {
      delete req.user; requests.delete(req);
      return deny(res, error?.status === 401 ? 401 : 503, error?.status === 401 ? 'UNAUTHENTICATED' : 'AUTHORIZATION_UNAVAILABLE');
    }
    return next();
  };
  const authorize = (required, options) => {
    const requirements = permissionRequirements(required, options);
    return async (req, res, next) => {
      delete req.authorization;
      const entry = requests.get(req);
      if (!entry || entry.token !== req.cookies?.Token) return deny(res, 401, 'UNAUTHENTICATED');
      try {
        const context = await entry.pending;
        if (requests.get(req) !== entry || req.cookies?.Token !== entry.token) return deny(res, 401, 'UNAUTHENTICATED');
        const decision = functionalDecision(context, requirements);
        if (!decision.allowed) return deny(res, 403, decision.reason);
        req.auth = context; req.authorization = decision;
        req.user = { id: context.user.id, email: context.user.email, rol: entry.decoded.rol };
      } catch { return deny(res, 503, 'AUTHORIZATION_UNAVAILABLE'); }
      return next();
    };
  };
  return { authenticate, authorize };
}

export const { authenticate, authorize } = createRbacMiddleware();
