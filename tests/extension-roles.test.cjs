'use strict';
// Installed Gardener extensions in role, interface and conduct, and the role fallback in
// conduct. Fixture extensions are generic packages in a temporary garden.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
// CADENCE_REQUIRE_BASE=1 (the CI composition job) turns a missing Assistant Base into a failure.
let hasBase = true; try { require.resolve('@cadence-garden/assistant-base'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';

// A fixture extension package: its package.json and resource files.
function extension(root, name, ext, files = {}) {
  const dir = path.join(root, 'node_modules', ...name.split('/'));
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name, version: '1.0.0', cadence: {gardenerExtension: ext}}));
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), {recursive: true}); fs.writeFileSync(path.join(dir, rel), text); }
  return dir;
}
// A Gardener-only garden with this Gardener and the installed Assistant Base linked in.
function garden(extensions = []) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ext-roles-')));
  const deps = {'@cadence-garden/gardener': '0.0.0'};
  for (const e of extensions) deps[e.name] = '1.0.0';
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'garden', private: true, dependencies: deps}));
  if (hasBase) {
    const scope = path.join(root, 'node_modules', '@cadence-garden'); fs.mkdirSync(scope, {recursive: true});
    fs.symlinkSync(repo, path.join(scope, 'gardener'), 'junction');
    fs.symlinkSync(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')), path.join(scope, 'assistant-base'), 'junction');
  }
  for (const e of extensions) extension(root, e.name, e.ext, e.files);
  return root;
}
const DISPATCH = {name: '@example/dispatch-ext', ext: {id: 'x', modules: [
  {id: 'x.dispatch', triggers: ['x.route'], extends: ['gardener.delegate'], requires: ['x.helper'], resources: ['modules/dispatch.md']},
  {id: 'x.helper', triggers: ['x.helper-op'], resources: ['modules/helper.md']}]},
  files: {'modules/dispatch.md': '# Dispatch\n', 'modules/helper.md': '# Helper\n'}};
const CARD = {name: '@example/card-ext', ext: {id: 'y', modules: [{id: 'y.card', triggers: ['question.answer'], resources: ['modules/card.md']}]}, files: {'modules/card.md': '# Card\n'}};

async function role(root, roleId, contexts, extra = {}) {
  const {resolveGardenerRole, assistantBaseInstall} = await import('../lib/role.mjs');
  const {gardenerLayer} = await import('../lib/registry.mjs');
  return resolveGardenerRole(root, {roleId, contexts, plant: gardenerLayer(), assistantBase: assistantBaseInstall(root), ...extra});
}
const paths = r => r.resources.map(x => x.owner + ':' + x.path);

test('role: an extension module that extends a selected conduct module loads with its requires', {skip: needBase}, async () => {
  const r = await role(garden([DISPATCH, CARD]), 'gardener', ['task.delegate']);
  const p = paths(r);
  assert.ok(p.includes('@example/dispatch-ext:modules/dispatch.md'), p.join('\n'));
  assert.ok(p.includes('@example/dispatch-ext:modules/helper.md'), 'requires closure');
  assert.ok(!p.includes('@example/card-ext:modules/card.md'), 'a module for another context stays out');
  assert.deepStrictEqual(r.extensions.selected.sort(), ['x.dispatch', 'x.helper']);
  assert.deepStrictEqual(r.extensions.modules.find(m => m.id === 'x.dispatch'), {id: 'x.dispatch', owner: '@example/dispatch-ext'});
  assert.match(r.extensions.revision, /^sha256:[0-9a-f]{64}$/);
  assert.ok(r.resources.filter(x => x.owner === '@example/dispatch-ext').every(x => x.layer === 'extension' && /^sha256:/.test(x.revision)));
});

test('role: an extension module triggered by a role context loads after the role module', {skip: needBase}, async () => {
  const r = await role(garden([DISPATCH, CARD]), 'gardener', ['question.answer']);
  const p = paths(r);
  const own = p.indexOf('@cadence-garden/gardener:agents/gardener/modules/question-card.md'), card = p.indexOf('@example/card-ext:modules/card.md');
  assert.ok(own >= 0 && card > own, p.join('\n'));
  assert.ok(!p.includes('@example/dispatch-ext:modules/dispatch.md'));
});

test('role: the Senior text comes with a question, also when an open Base module serves the same context', {skip: needBase}, async () => {
  const root = garden(), senior = r => paths(r).some(p => p.endsWith('/senior-mindset.md'));
  for (const context of ['question.answer', 'question.escalate', 'decision.take']) assert.ok(senior(await role(root, 'gardener', [context])), context);
  assert.ok(!senior(await role(root, 'gardener', ['task.delegate'])), 'it stays out of other moments');
});

test('role: an extension-only context is accepted; without extensions the output is unchanged', {skip: needBase}, async () => {
  const only = await role(garden([DISPATCH]), 'gardener', ['x.route']);
  assert.ok(paths(only).includes('@example/dispatch-ext:modules/dispatch.md'));
  await assert.rejects(role(garden(), 'gardener', ['x.route']), /Unknown contextual operation: x\.route/);
  const bare = await role(garden(), 'gardener', ['task.delegate']);
  assert.strictEqual(bare.extensions, undefined);
  assert.ok(!paths(bare).some(p => p.startsWith('@example/')));
  const withExt = await role(garden([DISPATCH]), 'gardener', ['task.delegate']);
  assert.deepStrictEqual(paths(withExt).filter(p => !p.startsWith('@example/')), paths(bare), 'extensions only add');
});

test('role: an extension resource that leaves its package is refused', {skip: needBase}, async () => {
  const root = garden();
  const escaping = [{id: 'z.m', triggers: ['task.delegate'], extends: [], requires: [], shared: [], resources: ['../gardener/package.json'], owner: '@example/bad-ext', base: path.join(root, 'node_modules', '@cadence-garden', 'assistant-base')}];
  await assert.rejects(role(root, 'gardener', ['task.delegate'], {extensionModules: escaping}), /escapes the package/);
});

test('role: an extension module ID owned by a Gardener role is skipped; the role module wins', {skip: needBase}, async () => {
  const clash = {name: '@example/clash-ext', ext: {id: 'gardener', modules: [{id: 'gardener.question-card', triggers: ['question.answer'], resources: ['m.md']}]}, files: {'m.md': 'x'}};
  const root = garden([clash]);
  const {installedExtensions} = await import('../lib/registry.mjs');
  const loaded = installedExtensions(root);
  assert.deepStrictEqual(loaded.extensions[0].modules, []);
  assert.match(loaded.extensions[0].skippedItems[0].reason, /already owned by core/);
  const r = await role(root, 'gardener', ['question.answer']);
  assert.ok(!paths(r).some(p => p.startsWith('@example/')));
});

test('interface lists the installed extension modules with their owner', {skip: needBase}, async () => {
  const {loadInstalledContext} = await import('../lib/registry.mjs');
  const i = loadInstalledContext(garden([DISPATCH, CARD]), {roleId: 'gardener', profile: 'contextual', interfaceOnly: true, contexts: ['task.delegate']});
  const listed = i.gardenerContext.catalog.filter(m => m.owner && m.owner !== '@cadence-garden/gardener').map(m => m.id + ':' + m.owner).sort();
  assert.deepStrictEqual(listed, ['x.dispatch:@example/dispatch-ext', 'x.helper:@example/dispatch-ext', 'y.card:@example/card-ext']);
  assert.ok(i.gardenerContext.selected.includes('x.dispatch'));
  assert.ok(i.resources.some(r => r.owner === '@example/dispatch-ext' && r.path === 'modules/dispatch.md'));
});

test('conduct: a context only a Gardener role declares loads the role module (no extension)', {skip: needBase}, async () => {
  const {loadInstalledContext} = await import('../lib/registry.mjs');
  for (const ctx of ['question.answer', 'question.escalate']) {
    const c = loadInstalledContext(garden(), {profile: 'contextual', contexts: [ctx]});
    assert.ok(c.gardenerContext.selected.includes('gardener.question-card'), ctx);
    assert.ok(c.resources.some(r => r.path === 'agents/gardener/modules/question-card.md'), ctx);
  }
  assert.throws(() => loadInstalledContext(garden(), {profile: 'contextual', contexts: ['nothing.declares-this']}), /Unknown contextual operation/);
});

test('conduct: the catalog holds a role module only for a context that one serves', {skip: needBase}, async () => {
  const {loadInstalledContext} = await import('../lib/registry.mjs');
  const {gardenerModules} = await import('../lib/contextual-conduct.mjs');
  const ids = contexts => loadInstalledContext(garden(), {profile: 'contextual', contexts}).gardenerContext.catalog.map(m => m.id), shared = gardenerModules.map(m => m.id);
  assert.deepStrictEqual(ids(['work.resume']), shared, 'no role module serves it: as before');
  assert.deepStrictEqual(ids(['task.delegate']), [...shared, 'gardener.delegate-task', 'gardener.usage-guard'], 'the own modules for it come too');
});

test('conduct: the extension module for a role context loads after the role module', {skip: needBase}, async () => {
  const {loadInstalledContext} = await import('../lib/registry.mjs');
  const c = loadInstalledContext(garden([CARD]), {profile: 'contextual', contexts: ['question.answer']});
  const p = c.resources.map(r => r.path);
  const own = p.indexOf('agents/gardener/modules/question-card.md'), card = p.indexOf('modules/card.md');
  assert.ok(own >= 0 && card > own, p.join('\n'));
  assert.deepStrictEqual(c.gardenerContext.selected.filter(id => id === 'gardener.question-card' || id === 'y.card'), ['gardener.question-card', 'y.card']);
});

test('conduct without an extension: unavailable carries the reason and the instruction', {skip: needBase}, async () => {
  const {loadInstalledContext} = await import('../lib/registry.mjs');
  const c = loadInstalledContext(garden(), {profile: 'contextual', contexts: ['assistant.dispatch']});
  assert.deepStrictEqual(c.gardenerContext.unavailable, ['assistant.dispatch']);
  assert.match(c.gardenerContext.unavailableReason['assistant.dispatch'], /^no installed extension serves assistant\.dispatch; report this capability as unavailable to the requester; do not hand the work to a role that is not installed$/);
});

test('selectGardenerContext: modules of other roles serve only contexts no core or shared module serves; the own ones always come', async () => {
  const {selectGardenerContext} = await import('../lib/contextual-conduct.mjs');
  const roleModules = [{id: 'r.one', triggers: ['task.delegate', 'only.role'], extends: [], requires: [], shared: [], resources: ['a.md']}];
  assert.ok(!selectGardenerContext(['task.delegate'], [], [], {roleModules}).modules.some(m => m.id === 'r.one'));
  assert.ok(!selectGardenerContext(['only.role'], [{id: 's', triggers: ['only.role']}], [], {roleModules}).modules.some(m => m.id === 'r.one'));
  assert.ok(selectGardenerContext(['only.role'], [], [], {roleModules}).modules.some(m => m.id === 'r.one'));
  assert.deepStrictEqual(selectGardenerContext(['only.role'], []).shared, ['only.role'], 'no role modules: as before');
  const own = roleModules.map(m => ({...m, role: 'gardener'})), other = roleModules.map(m => ({...m, id: 'gardener.like', role: 'interpreter'}));
  for (const [context, shared] of [['task.delegate', []], ['only.role', [{id: 's', triggers: ['only.role']}]]]) {
    assert.ok(selectGardenerContext([context], shared, [], {roleModules: own}).modules.some(m => m.id === 'r.one'), context);
    assert.ok(!selectGardenerContext([context], shared, [], {roleModules: other}).modules.some(m => m.id === 'gardener.like'), 'the role decides, not the name');
  }
});

test('delegate-context in a Gardener-only garden resolves the Gardener role with its extensions', {skip: needBase}, async () => {
  const {loadDelegateContext} = await import('../lib/registry.mjs');
  const d = loadDelegateContext(garden([DISPATCH]), {roleId: 'gardener', contexts: ['task.delegate']});
  assert.strictEqual(d.delegateContext.dispatch, 'not-performed');
  assert.ok(d.resources.some(r => r.owner === '@example/dispatch-ext' && r.path === 'modules/dispatch.md'));
  assert.throws(() => loadDelegateContext(garden(), {roleId: 'product-owner'}), /Role product-owner is not available/);
});

test('the bootstrap instructions say: an unavailable capability is reported, never handed to an uninstalled role', () => {
  const orient = fs.readFileSync(path.join(repo, 'bootstrap/references/orient-and-report.md'), 'utf8');
  assert.match(orient, /lists a context under `unavailable`, that capability is not installed/);
  assert.match(orient, /npm run gardener -- role <id>/);
  assert.match(orient, /never hand work to a role that is not\s+installed/);
  assert.match(fs.readFileSync(path.join(repo, 'bootstrap/skills/delegate-task/SKILL.md'), 'utf8'), /`unavailable`, do not delegate/);
});

test('conduct CLI: a receipt without --contexts says next to load contexts; with --contexts it does not', {skip: needBase}, () => {
  const {spawnSync} = require('node:child_process');
  const root = garden([DISPATCH]);
  const run = (...args) => JSON.parse(spawnSync(process.execPath, [path.join(repo, 'bin', 'cadence-gardener.mjs'), 'conduct', ...args], {cwd: root, encoding: 'utf8'}).stdout);
  const bare = run();
  assert.deepStrictEqual(Object.keys(bare).slice(0, 5), ['identity', 'test', 'boundaries', 'route', 'next']);
  assert.match(bare.next, /conduct --profile contextual --contexts <ids>/);
  assert.match(bare.next, /request\.receive/);
  const loaded = run('--profile', 'contextual', '--contexts', 'request.receive');
  assert.ok(!('next' in loaded));
});

test('conduct CLI: a receipt with --contexts --full opens with loaded (the requested contexts and every selected module ID, extensions included)', {skip: needBase}, () => {
  const {spawnSync} = require('node:child_process');
  const root = garden([DISPATCH]);
  const r = JSON.parse(spawnSync(process.execPath, [path.join(repo, 'bin', 'cadence-gardener.mjs'), 'conduct', '--profile', 'contextual', '--contexts', 'request.receive,task.delegate', '--full'], {cwd: root, encoding: 'utf8', maxBuffer: 1e8}).stdout);
  assert.deepStrictEqual(Object.keys(r).slice(0, 4), ['identity', 'boundaries', 'route', 'loaded']);
  assert.deepStrictEqual(r.loaded.contexts, ['request.receive', 'task.delegate']);
  for (const m of ['gardener.orient', 'gardener.delegate', 'x.dispatch', 'x.helper']) assert.ok(r.loaded.modules.includes(m), m);
  assert.deepStrictEqual(r.loaded.modules.filter(m => r.gardenerContext.selected.includes(m)), r.gardenerContext.selected);
});
