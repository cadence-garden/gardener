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
// A garden that lists a private extension in its own local catalog (neutral fixture names).
const PRIVATE = {id: 'example-private', package: '@example-private/extension', access: 'private', scope: '@example-private', registry: 'https://registry.example.test', description: 'A private extension.', owner: {role: 'Example owner', profile: 'https://example.test/owner'}};
const localGarden = (extensions = [PRIVATE]) => {
  const root = garden();
  fs.mkdirSync(path.join(root, '.cadence/custom/gardener'), {recursive: true});
  fs.writeFileSync(path.join(root, '.cadence/custom/gardener/extensions.json'), typeof extensions === 'string' ? extensions : JSON.stringify({schema: 1, extensions}));
  return root;
};
const snapshot = root => fs.readdirSync(root).sort().filter(f => fs.statSync(path.join(root, f)).isFile()).map(f => f + ':' + fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
// A fake npm: `view` answers from a table, `install` records the call.
const fakeNpm = (versions, calls = []) => (args) => {
  calls.push(args);
  if (args[0] === 'view') { const v = versions[args[1]]; return v ? {status: 0, stdout: v + '\n', stderr: ''} : {status: 1, stdout: '', stderr: versions.__err || 'npm error code E404'}; }
  if (args[0] === 'install') return {status: 0, stdout: '', stderr: ''};
  return {status: 1, stdout: '', stderr: 'unexpected'};
};

test('the public catalog lists only public extensions', async () => {
  const {catalog} = await load();
  assert.deepStrictEqual(catalog().map(e => [e.id, e.package, e.access, e.source]), [['agentic-scrum', '@cadence-garden/agentic-scrum', 'public', 'public']]);
  assert.deepStrictEqual(catalog(garden()).map(e => e.id), ['agentic-scrum'], 'a garden without a local catalog gets the public one');
});

test('a garden-local catalog is merged after the public one', async () => {
  const {catalog, catalogReport} = await load();
  const root = localGarden();
  assert.deepStrictEqual(catalog(root).map(e => [e.id, e.source]), [['agentic-scrum', 'public'], ['example-private', 'local']]);
  assert.deepStrictEqual(catalogReport(root).clashes, []);
});

test('a local entry never replaces a public one: the clash is reported, the public entry wins', async () => {
  const {catalog, catalogReport, addExtension} = await load();
  const root = localGarden([{id: 'agentic-scrum', package: '@example-private/scrum', access: 'public'}, {id: 'other', package: '@cadence-garden/agentic-scrum', access: 'public'}, PRIVATE]);
  const r = catalogReport(root);
  assert.deepStrictEqual(catalog(root).map(e => e.package), ['@cadence-garden/agentic-scrum', '@example-private/extension']);
  assert.deepStrictEqual(r.clashes.map(c => [c.id, c.kept.package]), [['agentic-scrum', '@cadence-garden/agentic-scrum'], ['other', '@cadence-garden/agentic-scrum']]);
  assert.match(r.clashes[0].reason, /public catalog entry already uses this id; it wins/);
  const add = addExtension({root, name: 'agentic-scrum', npm: fakeNpm({'@cadence-garden/agentic-scrum@latest': '0.1.8'})});
  assert.strictEqual(add.package, '@cadence-garden/agentic-scrum');
  assert.strictEqual(add.catalog.clashes.length, 2);
});

test('an invalid local catalog or entry is ignored with the reason', async () => {
  const {catalogReport} = await load();
  assert.match(catalogReport(localGarden('{not json')).problems[0], /not valid JSON/);
  const r = catalogReport(localGarden([{id: 'Bad', package: 'x', access: 'public'}, {id: 'p', package: '@a/p', access: 'private'}, PRIVATE]));
  assert.deepStrictEqual(r.extensions.map(e => e.id), ['agentic-scrum', 'example-private']);
  assert.strictEqual(r.problems.length, 2);
});

test('an unknown extension installs and writes nothing', async () => {
  const {addExtension} = await load();
  const root = garden(), before = snapshot(root), calls = [];
  const r = addExtension({root, name: 'nope', yes: true, npm: fakeNpm({}, calls)});
  assert.strictEqual(r.ok, false); assert.strictEqual(r.state, 'unknown');
  assert.match(r.error, /Known extensions: agentic-scrum\. /);
  assert.match(addExtension({root: localGarden(), name: 'nope', npm: fakeNpm({}, calls)}).error, /Known extensions: agentic-scrum, example-private\./);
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
  const root = localGarden(), before = snapshot(root), calls = [];
  const r = addExtension({root, name: 'example-private', yes: true, npm: fakeNpm({}, calls)});
  assert.strictEqual(r.state, 'no-access');
  assert.strictEqual(r.message, "You don't have access to the npm package @example-private/extension. Ask the Example owner for access.");
  assert.strictEqual(r.owner.profile, 'https://example.test/owner');
  assert.deepStrictEqual(calls[0], ['view', '@example-private/extension@latest', 'version', '--@example-private:registry=https://registry.example.test']);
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
  const root = localGarden(), calls = [];
  const r = addExtension({root, name: 'example-private', yes: true, npm: fakeNpm({'@example-private/extension@latest': '0.4.3'}, calls)});
  assert.strictEqual(r.state, 'installed');
  assert.strictEqual(r.source, 'local');
  assert.strictEqual(fs.readFileSync(path.join(root, '.npmrc'), 'utf8'), '@example-private:registry=https://registry.example.test\n');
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
  const root = localGarden(), before = snapshot(root);
  const r = addExtension({root, name: 'example-private', yes: true, npm: fakeNpm({__err: 'npm error code ECONNRESET'})});
  assert.strictEqual(r.state, 'check-failed'); assert.match(r.error, /ECONNRESET/);
  assert.strictEqual(snapshot(root), before);
});
test('npm output that is not a version is never installed', async () => {
  const {addExtension} = await load();
  const root = garden(), calls = [];
  const r = addExtension({root, name: 'agentic-scrum', yes: true, npm: fakeNpm({'@cadence-garden/agentic-scrum@latest': '0.1.8&calc'}, calls)});
  assert.notStrictEqual(r.state, 'installed'); assert.ok(!calls.some(c => c[0] === 'install'));
});
