'use strict';
// layer/ is generated from agents/ by scripts/build-layer.mjs and committed. A role edit
// without a rebuild ships a layer whose role revision differs from what plants pin, so
// every file under agents/<role>/ must equal its copy under layer/payload/agents/<role>/.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const walk = dir => fs.readdirSync(dir, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
test('the committed layer matches agents/ (run npm run build after a role edit)', () => {
  const roles = fs.readdirSync(path.join(root, 'agents'), {withFileTypes: true}).filter(e => e.isDirectory()).map(e => e.name);
  const drift = [];
  for (const role of roles) for (const f of walk(path.join(root, 'agents', role))) {
    const rel = path.relative(path.join(root, 'agents'), f);
    const copy = path.join(root, 'layer', 'payload', 'agents', rel);
    if (!fs.existsSync(copy) || !fs.readFileSync(copy).equals(fs.readFileSync(f))) drift.push(rel.split(path.sep).join('/'));
  }
  assert.deepStrictEqual(drift, []);
});
