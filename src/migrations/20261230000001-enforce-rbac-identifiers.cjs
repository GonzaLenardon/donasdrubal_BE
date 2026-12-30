'use strict';
const integrity = require('../authorization/rbac-integrity-v1.cjs');
module.exports = { up: (qi) => integrity.foundationsUp(qi), down: (qi) => integrity.foundationsDown(qi) };
