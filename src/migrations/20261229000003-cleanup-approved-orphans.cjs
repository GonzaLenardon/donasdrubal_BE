'use strict';
const cleanup = require('../authorization/orphanCleanup.cjs');
module.exports = {
  up: (queryInterface) => cleanup.migrate(queryInterface),
  down: async () => { throw new Error('MANUAL_RECOVERY_REQUIRED: no se restauran automáticamente referencias inválidas'); },
};
