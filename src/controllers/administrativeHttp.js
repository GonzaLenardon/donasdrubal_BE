import { AdministrativeError, validId } from '../authorization/administrativePolicy.js';
import { administrativeSecurity } from '../services/administrativeSecurity.js';
import { getAuditContext } from '../services/auditContext.js';
export const requestId = (req, name) => {
  const fromPath = req.params?.[name], fromBody = req.body?.[name];
  if (fromPath !== undefined && fromBody !== undefined && Number(fromPath) !== Number(fromBody)) throw new AdministrativeError('CONFLICTING_ID', 'Identificadores inconsistentes', 400);
  return validId(fromPath ?? fromBody, name);
};
export const administrativeResponse = async (res, task, { status = 200, wrap = (data) => data } = {}) => {
  try { const data = await task(); return res.status(status).json(wrap(data)); }
  catch (error) {
    if (!error?.administrativeAuditRecorded) {
      try { await administrativeSecurity.rejected(getAuditContext()?.actor?.id, 'HTTP_ADMIN_VALIDATION', error); }
      catch { return res.status(503).json({ error: 'No se pudo registrar el rechazo administrativo', code: 'AUDIT_UNAVAILABLE' }); }
    }
    return res.status(error instanceof AdministrativeError ? error.status : 500).json({
      error: error instanceof AdministrativeError ? error.message : 'No se pudo completar la operación administrativa',
      code: error instanceof AdministrativeError ? error.code : 'ADMIN_OPERATION_FAILED',
    });
  }
};
