import { fail } from '../../authorization/administrativePolicy.js';

// El helper anterior carecía de actor y creaba cuentas con contraseña fija.
// No aceptar un actor numérico arbitrario como sustituto de autenticación.
export const createUser = async () => fail('OFFLINE_ADMIN_CONTEXT_REQUIRED',
  'Usar el flujo administrativo autenticado o la provisión comercial controlada', 403);
