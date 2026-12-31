import { verifySessionToken } from '../authorization/sessionToken.js';
import { validId, fields } from '../authorization/administrativePolicy.js';
import { getAuditContext } from '../services/auditContext.js';
import { permissionRequirements, functionalDecision } from '../services/AuthorizationService.js';

const resolveCurrent = async id => (await import('../services/authorization.js')).authorization.resolve(id);
const resolveScoping = async () => (await import('../services/dataScoping.js')).dataScoping;
const deny = (res, status, code) => res.status(status).json({ ok: false, code, mensaje: ({400:'Solicitud inválida',401:'No autorizado',403:'Acceso denegado',404:'Registro no disponible'})[status] || 'Autorización temporalmente no disponible' });

export function createRbacMiddleware({ resolve = resolveCurrent, verify = verifySessionToken, scoping = resolveScoping } = {}) {
  // Caché exclusivamente de la petición, inaccesible desde body/JWT/req.user.
  const requests = new WeakMap();
  const authenticate = async (req, res, next) => {
    delete req.auth; delete req.authorization; delete req.scoped;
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
  const authorizeCommercial = (required, options) => {
    if (!options || Object.keys(options).some(key => !['domain','operation','param','mode'].includes(key)) || !['clientes','prospectos'].includes(options.domain)
      || !['list','detail'].includes(options.operation) || (options.param !== undefined && !/^[a-z][a-z0-9_]*$/.test(options.param))) throw new TypeError('Contrato comercial inválido');
    const requirements = permissionRequirements(required, options.mode === undefined ? {} : { mode: options.mode });
    if (!requirements.permissions.every(code => code === options.domain + '.view')) throw new TypeError('La composición de lectura exige el permiso view del dominio');
    const domain = options.domain, operation = options.operation, param = options.param || 'cliente_id';
    return async (req, res, next) => {
      delete req.authorization; delete req.scoped;
      const entry = requests.get(req);
      if (!entry || entry.token !== req.cookies?.Token) return deny(res, 401, 'UNAUTHENTICATED');
      try {
        const context = await entry.pending;
        if (requests.get(req) !== entry || req.cookies?.Token !== entry.token) return deny(res, 401, 'UNAUTHENTICATED');
        const service = await scoping();
        if (operation === 'detail') fields(req.query || {}, []);
        const result = operation === 'list'
          ? await service.list(context, requirements, { domain, filters: req.query || {} })
          : await service.get(context, requirements, { domain, id: req.params?.[param] });
        req.auth = context; req.scoped = result; req.authorization = result.authorization;
        req.user = { id: context.user.id, email: context.user.email, rol: entry.decoded.rol };
      } catch (error) {
        const status = [400,401,403,404].includes(error?.status) ? error.status : 503;
        return deny(res, status, status === 503 ? 'AUTHORIZATION_UNAVAILABLE' : error.code);
      }
      return next();
    };
  };
  return { authenticate, authorize, authorizeCommercial };
}

export const { authenticate, authorize, authorizeCommercial } = createRbacMiddleware();
