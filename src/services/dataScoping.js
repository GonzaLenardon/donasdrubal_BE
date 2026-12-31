import * as models from '../models/index.js';
import { DataScopingService } from './DataScopingService.js';
export const dataScoping = new DataScopingService({ models, sequelize: models.db });
