import { fail } from './administrativePolicy.js';
const guarded = new WeakSet();
export const hasAdministrativeLock = transaction => !!transaction && guarded.has(transaction) && !transaction.finished;

// Mismo cerrojo para escritores ordinarios y bootstrap; no otorga autorizaciones.
export const administrativeTransaction = ({ sequelize, Roles }, task) => sequelize.transaction(async (transaction) => {
  const guard = await Roles.findAll({ where: { codigo: 'SUPERADMIN' }, paranoid: false,
    order: [['id', 'ASC']], lock: transaction.LOCK.UPDATE, transaction });
  if (guard.length !== 1 || guard[0].deletedAt || guard[0].codigo !== 'SUPERADMIN') {
    fail('SECURITY_LOCK_UNAVAILABLE', 'Identidad de bloqueo administrativo no disponible', 409);
  }
  guarded.add(transaction);
  try { return await task({ transaction, superadminRole: guard[0] }); }
  finally { guarded.delete(transaction); }
});
