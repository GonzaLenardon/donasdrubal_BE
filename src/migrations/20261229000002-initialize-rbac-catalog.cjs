'use strict';
// Fuente congelada v1; no se lee Markdown en ejecución ni se sincroniza al arrancar.
const v1 = require('../authorization/rbac-initialization-v1.cjs');
module.exports = {
  up: (queryInterface) => v1.initializeCatalog(queryInterface),
  down: () => v1.refuseRollback(),
};
