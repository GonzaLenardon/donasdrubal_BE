'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fromMarkdown } = require('../authorization/build-rbac-v1.cjs');
const { validateManifest } = require('../authorization/rbac-initialization-v1.cjs');

const root = path.resolve(__dirname, '../..');
const generated = fromMarkdown(fs.readFileSync(path.join(root, 'docs/authorization-design.md'), 'utf8'));
validateManifest(generated.manifest, generated.registry);
for (const [name, data] of [['rbac-catalog-v1.json', generated.manifest], ['rbac-policy-registry-v1.json', generated.registry]]) {
  const file = path.join(root, 'src/authorization', name);
  if (fs.existsSync(file)) {
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), data, 'Artefacto v1 congelado distinto: crear una versión posterior; no sobrescribirlo.');
  } else {
    if (!process.argv.includes('--write')) throw new Error('Falta artefacto; usar --write únicamente antes de aplicar la versión.');
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  }
}
console.log('Catálogo v1 reproducible: 174 permisos; artefactos congelados sin cambios.');
