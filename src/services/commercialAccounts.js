import * as models from '../models/index.js';
import { administrativeSecurity } from './administrativeSecurity.js';
import { CommercialAccountService } from './CommercialAccountService.js';

export const commercialAccounts = new CommercialAccountService({ security: administrativeSecurity, models });
