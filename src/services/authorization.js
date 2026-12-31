import * as models from '../models/index.js';
import { AuthorizationService } from './AuthorizationService.js';
export const authorization = new AuthorizationService({ models, sequelize: models.db });
