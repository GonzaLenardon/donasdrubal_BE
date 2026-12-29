'use strict';
// DML transaccional. No arranque/bypass SA, DDL, usuarios ni UserRoles.
// Reejecución de recuperación solo con escritores detenidos y revisión de metadata.
const v1 = require('../authorization/rbac-initialization-v1.cjs');
module.exports = {
  up: (queryInterface) => v1.classifyRoles(queryInterface),
  down: () => v1.refuseRollback(),
};
