'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const load = () => import('../lib/add-extension.mjs');
const garden = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'add-ext-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'g', version: '0.1.0', private: true}, null, 2) + '\n');
  return root;
};
const snapshot = root => fs.readdirSync(root).sort().map(f => f + ':' + fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
// A fake npm: `view` answers from a table, `install` records the call.
const fakeNpm = (versions, calls = []) => (args) => {
  calls.push(args);
  if (args[0] === 'view') { const v = versions[args[1]]; return v ? {status: 0, stdout: v + '\n', stderr: ''} : {status: 1, stdout: '', stderr: versions.__err || 'npm error code E404'}; }
  if (args[0] === 'install') return {status: 0, stdout: '', stderr: ''};
  return {status: 1, stdout: '', stderr: 'unexpected'};
};

test('the catalog has exactly the two agreed entries', async () => {
  const {catalog} = await load();
  const list = catalog();
  assert.deepStrictEqual(list.map(e => [e.id, e.package, e.access]), [
    ['agentic-scrum', '@cadence-garden/agentic-scrum', 'public'],
    ['headless', '@ufleming/cadence-plant-headless', 'private'],
  ]);
  const h = list[1];
  assert.strictEqual(h.registry, 'https://npm.pkg.github.com');
  assert.strictEqual(h.repository, undefined, 'the private repo is not linked from the public catalog');
  assert.deepStrictEqual(h.owner, {role: 'Headless owner', github: 'pathfinder-404', profile: 'https://github.com/pathfinder-404'});
});

test('an unknown extension installs and writes nothing', async () => {
  const {addExtension} = await load();
  const root = garden(), before = snapshot(root), calls = [];
  const r = addExtension({root, name: 'nope', yes: true, npm: fakeNpm({}, calls)});
  assert.strictEqual(r.ok, false); assert.strictEqual(r.state, 'unknown');
  assert.match(r.error, /Known extensions: agentic-scrum, headless/);
  assert.deepStrictEqual(calls, []); assert.strictEqual(snapshot(root), before);
});

test('a public package that is not on the registry writes nothing', async () => {
  const {addExtension} = await load();
  const root = garden(), before = snapshot(root), calls = [];
  const r = addExtension({root, name: 'agentic-scrum', version: '9.9.9', yes: true, npm: fakeNpm({}, calls)});
  assert.strictEqual(r.state, 'not-found'); assert.strictEqual(snapshot(root), before);
  assert.ok(!calls.some(c => c[0] === 'install'));
});

test('no access to the private package: the exact sentence, nothing written', async () => {
  const {addExtension} = await load();
  const root = garden(), before = snapshot(root), calls = [];
  const r = addExtension({root, name: 'headless', yes: true, npm: fakeNpm({}, calls)});
  assert.strictEqual(r.state, 'no-access');
  assert.strictEqual(r.message, "You don't have access to the npm package @ufleming/cadence-plant-headless. Ask the Headless owner for access.");
  assert.strictEqual(r.owner.profile, 'https://github.com/pathfinder-404');
  assert.deepStrictEqual(calls[0], ['view', '@ufleming/cadence-plant-headless@latest', 'version', '--@ufleming:registry=https://npm.pkg.github.com']);
  assert.ok(!calls.some(c => c[0] === 'install')); assert.strictEqual(snapshot(root), before);
});

test('without --yes it asks for consent and writes nothing', async () => {
  const {addExtension} = await load();
  const root = garden(), before = snapshot(root), calls = [];
  const r = addExtension({root, name: 'agentic-scrum', npm: fakeNpm({'@cadence-garden/agentic-scrum@latest': '0.1.8'}, calls)});
  assert.strictEqual(r.state, 'consent-required'); assert.strictEqual(r.version, '0.1.8');
  assert.match(r.message, /downloads and installs code: @cadence-garden\/agentic-scrum@0\.1\.8 from https:\/\/registry\.npmjs\.org/);
  assert.ok(!calls.some(c => c[0] === 'install')); assert.strictEqual(snapshot(root), before);
});

test('public install: exact version, plant recorded, no .npmrc', async () => {
  const {addExtension} = await load();
  const root = garden(), calls = [];
  const r = addExtension({root, name: 'agentic-scrum', yes: true, npm: fakeNpm({'@cadence-garden/agentic-scrum@latest': '0.1.8'}, calls)});
  assert.strictEqual(r.state, 'installed');
  assert.deepStrictEqual(calls[1], ['install', '--save-exact', '@cadence-garden/agentic-scrum@0.1.8']);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).cadence.plant, '@cadence-garden/agentic-scrum');
  assert.ok(!fs.existsSync(path.join(root, '.npmrc')));
});

test('private install after a successful check writes only the scope line', async () => {
  const {addExtension} = await load();
  const root = garden(), calls = [];
  const r = addExtension({root, name: 'headless', yes: true, npm: fakeNpm({'@ufleming/cadence-plant-headless@latest': '0.4.3'}, calls)});
  assert.strictEqual(r.state, 'installed');
  assert.strictEqual(fs.readFileSync(path.join(root, '.npmrc'), 'utf8'), '@ufleming:registry=https://npm.pkg.github.com\n');
  assert.ok(!/_authToken|token/i.test(JSON.stringify(r)));
});

test('a version that is not exact or a dist-tag never reaches npm', async () => {
  const {addExtension} = await load();
  const root = garden(), before = snapshot(root), calls = [];
  for (const v of ['0.1.8&calc', '0.1.8 | x', '^0.1.8', '"x"']) {
    const r = addExtension({root, name: 'agentic-scrum', version: v, yes: true, npm: fakeNpm({}, calls)});
    assert.strictEqual(r.state, 'invalid-version');
  }
  assert.deepStrictEqual(calls, []); assert.strictEqual(snapshot(root), before);
});
test('a network or registry error is not reported as no access', async () => {
  const {addExtension} = await load();
  const root = garden(), before = snapshot(root);
  const r = addExtension({root, name: 'headless', yes: true, npm: fakeNpm({__err: 'npm error code ECONNRESET'})});
  assert.strictEqual(r.state, 'check-failed'); assert.match(r.error, /ECONNRESET/);
  assert.strictEqual(snapshot(root), before);
});
test('npm output that is not a version is never installed', async () => {
  const {addExtension} = await load();
  const root = garden(), calls = [];
  const r = addExtension({root, name: 'agentic-scrum', yes: true, npm: fakeNpm({'@cadence-garden/agentic-scrum@latest': '0.1.8&calc'}, calls)});
  assert.notStrictEqual(r.state, 'installed'); assert.ok(!calls.some(c => c[0] === 'install'));
});
