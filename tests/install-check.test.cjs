'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const load = () => import('../lib/install-check.mjs');
const pkg = (dir, json) => { fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(json)); };
const garden = () => fs.mkdtempSync(path.join(os.tmpdir(), 'install-check-'));
const G = '@cadence-garden/gardener', B = '@cadence-garden/assistant-base', P = '@cadence-garden/agentic-scrum';
const peers = {[G]: '^0.1.8', [B]: '^0.1.8'};

test('one copy of each at an accepted version: no problems', async () => {
  const {installProblems} = await load();
  const root = garden(), nm = path.join(root, 'node_modules');
  pkg(path.join(nm, G), {name: G, version: '0.1.8'});
  pkg(path.join(nm, B), {name: B, version: '0.1.8'});
  pkg(path.join(nm, P), {name: P, version: '0.1.8', peerDependencies: peers});
  assert.deepStrictEqual(installProblems(root, P), []);
});

test('a nested second Gardener is a problem naming the fix', async () => {
  const {installProblems, installedCopies} = await load();
  const root = garden(), nm = path.join(root, 'node_modules');
  pkg(path.join(nm, G), {name: G, version: '0.1.5'});
  pkg(path.join(nm, B), {name: B, version: '0.1.5'});
  pkg(path.join(nm, P), {name: P, version: '0.1.6', dependencies: {[G]: '0.1.6'}});
  pkg(path.join(nm, P, 'node_modules', G), {name: G, version: '0.1.6'});
  assert.strictEqual(installedCopies(root)[G].length, 2);
  const problems = installProblems(root, P);
  assert.strictEqual(problems.length, 1);
  assert.match(problems[0], /@cadence-garden\/gardener is installed 2 times .*node_modules\/@cadence-garden\/agentic-scrum\/node_modules\/@cadence-garden\/gardener@0\.1\.6/);
  assert.match(problems[0], /Run `npm install --save-exact @cadence-garden\/agentic-scrum@0\.1\.6 @cadence-garden\/gardener@0\.1\.6`, then `npm dedupe`\.$/);
});

test('a top-level version outside the plant peer range is a problem', async () => {
  const {installProblems} = await load();
  const root = garden(), nm = path.join(root, 'node_modules');
  pkg(path.join(nm, G), {name: G, version: '0.1.7'});
  pkg(path.join(nm, B), {name: B, version: '0.1.7'});
  pkg(path.join(nm, P), {name: P, version: '0.1.8', peerDependencies: peers});
  const problems = installProblems(root, P);
  assert.strictEqual(problems.length, 2);
  assert.match(problems[0], /needs @cadence-garden\/gardener \^0\.1\.8, but 0\.1\.7 is installed\. Run `npm install --save-exact @cadence-garden\/agentic-scrum@0\.1\.8 @cadence-garden\/gardener@0\.1\.8`, then `npm dedupe`/);
});

test('no node_modules or no plant: nothing to report', async () => {
  const {installProblems} = await load();
  assert.deepStrictEqual(installProblems(garden(), P), []);
  const root = garden();
  pkg(path.join(root, 'node_modules', G), {name: G, version: '0.1.8'});
  assert.deepStrictEqual(installProblems(root, null), []);
});

test('an invalid peer range or unreadable scope does not crash', async () => {
  const {installProblems} = await load();
  const root = garden(), nm = path.join(root, 'node_modules');
  pkg(path.join(nm, G), {name: G, version: '0.1.8'});
  pkg(path.join(nm, P), {name: P, version: '0.1.8', peerDependencies: {[G]: 'workspace:*'}});
  assert.doesNotThrow(() => installProblems(root, P));
});
