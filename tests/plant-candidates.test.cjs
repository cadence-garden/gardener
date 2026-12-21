'use strict';
// Which declared package a garden without cadence.plant selects as its process Plant. Assistant
// Base is the Gardener's own foundation: declared next to another candidate it is never one.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GARDENER = '@cadence-garden/gardener', BASE = '@cadence-garden/assistant-base', SCRUM = '@cadence-garden/agentic-scrum';
const EXTENSION = '@example/gardener-extension', OTHER = '@example/process-plant';
// Dependency shapes of installed packages: the extension builds on the Gardener only; Agentic
// Scrum, as released, and the other Plant build on Assistant Base too.
const manifests = {
  [BASE]: {},
  [EXTENSION]: {peerDependencies: {[GARDENER]: '^0.1.11'}},
  [SCRUM]: {dependencies: {'@cadence-garden/scrum-core': '0.1.12'}, peerDependencies: {[GARDENER]: '^0.1.8', [BASE]: '^0.1.8'}},
  [OTHER]: {dependencies: {[GARDENER]: '^0.1.11', [BASE]: '^0.1.11'}},
};
function garden(t, names, cadence) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plant-candidates-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value)); };
  write(path.join(root, 'package.json'), {name: 'garden', private: true, dependencies: Object.fromEntries([GARDENER, ...names].map(n => [n, '1.0.0'])), ...(cadence ? {cadence} : {})});
  for (const n of names) write(path.join(root, 'node_modules', ...n.split('/'), 'package.json'), {name: n, version: '1.0.0', ...manifests[n]});
  return root;
}
const plants = () => import('../lib/plant-package.mjs');

for (const [what, others] of [['does not build on it', [EXTENSION]], ['builds on it (Agentic Scrum)', [SCRUM, OTHER]]]) test(`a declared Assistant Base is no candidate next to one that ${what}, in either order`, async t => {
  const {plantPackage, declaredPlants, projectMode} = await plants();
  for (const other of others) for (const names of [[other, BASE], [BASE, other]]) {
    const root = garden(t, names);
    assert.deepStrictEqual(declaredPlants(root), [other]);
    assert.strictEqual(plantPackage(root), other);
    assert.strictEqual(projectMode(root).plant, other);
  }
});

test('two process Plants still need a choice; Assistant Base is not offered as one', async t => {
  const {plantPackage} = await plants();
  assert.throws(() => plantPackage(garden(t, [BASE, OTHER, EXTENSION])), {message: `Choose one process Plant package binding (${OTHER}, ${EXTENSION}); set cadence.plant for an explicit declared process dependency.`});
  assert.throws(() => plantPackage(garden(t, [OTHER, EXTENSION])), /Choose one process Plant package binding/);
});

test('Assistant Base alone is still selected, and a garden with neither selects none', async t => {
  const {plantPackage} = await plants();
  assert.strictEqual(plantPackage(garden(t, [BASE])), BASE);
  assert.strictEqual(plantPackage(garden(t, []), null), null);
});

test('an explicit cadence.plant still wins', async t => {
  const {plantPackage} = await plants();
  assert.strictEqual(plantPackage(garden(t, [BASE, OTHER, EXTENSION], {plant: EXTENSION})), EXTENSION);
  assert.strictEqual(plantPackage(garden(t, [BASE, EXTENSION], {plant: BASE})), BASE);
  assert.throws(() => plantPackage(garden(t, [BASE], {plant: OTHER})), /Declare the selected process package dependency/);
});
