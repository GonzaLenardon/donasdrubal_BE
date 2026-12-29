import * as models from '../models/index.js';
import AuditLogService from './AuditLogService.js';
import { AdministrativeSecurityService } from './AdministrativeSecurityService.js';
export const administrativeSecurity = new AdministrativeSecurityService({ models, sequelize: models.db, audit: AuditLogService });
