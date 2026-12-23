'use strict';
// The conduct receipt: the hard boundaries and the route command within its first part, the whole
// receipt short enough that a host shows it, and nothing left out without a pointer.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const repo = path.resolve(__dirname, '..');

let hasBase = true; try { require.resolve('@cadence-garden/assistant-base/python'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';
const HOST_LIMIT = 30000; // Claude Code stores a longer command output in a file
const FIRST_PART = 2000; // and then shows about this much of it

function garden(t, agents = '# Garden\n') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'conduct-receipt-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const scope = path.join(root, 'node_modules', '@cadence-garden');
  fs.mkdirSync(scope, {recursive: true});
  fs.symlinkSync(repo, path.join(scope, 'gardener'), 'junction');
  fs.symlinkSync(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')), path.join(scope, 'assistant-base'), 'junction');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'garden', private: true, dependencies: {'@cadence-garden/gardener': JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version}}));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), agents);
  return root;
}
const conduct = (root, args = [], env = {}) => spawnSync(process.execPath, [path.join(repo, 'bin', 'cadence-gardener.mjs'), 'conduct', ...args], {cwd: root, encoding: 'utf8', env: {...process.env, ...env}}).stdout;

test('the boundaries, Publisher first, and the route command are in the first part of every receipt', {skip: needBase}, t => {
  const root = garden(t);
  const contexts = ['--profile', 'contextual', '--contexts', 'request.receive,task.delegate,work.accept'];
  // Several parts and texts without room: the first line is long, and still nothing of this moves out of sight.
  const several = ['--contexts', 'request.receive,work.start,project.orient,mode.manage'];
  const many = ['--contexts', 'request.receive,work.start,agent.delegate,task.delegate,work.accept,document.author,artifact.publish,human.ask,project.orient,mode.manage,behavior.correct,hub.coordinate'];
  const unattended = {CADENCE_UNATTENDED: '1', CADENCE_RUN_ID: 'night'}, testMode = {CADENCE_EXECUTION_MODE: 'test', CADENCE_TEST_RUN: 'run'};
  for (const args of [[], contexts, several, many]) for (const [mode, env] of Object.entries({normal: {}, unattended, test: testMode, both: {...unattended, ...testMode}})) {
    const s = conduct(root, args, env), c = JSON.parse(s);
    assert.strictEqual(c.ok, true, s.slice(0, 300));
    const texts = [...c.boundaries, c.route, ...(c.active_rules || [])];
    assert.strictEqual((c.active_rules || []).length, {normal: 0, unattended: 1, test: 1, both: 2}[mode]);
    assert.match(c.boundaries[0], /^Only Publisher writes to providers .* never call a role marked as called only by Publisher/);
    for (const text of texts) {
      const at = s.indexOf(JSON.stringify(text).slice(1, -1));
      assert.ok(at > 0 && at + text.length < FIRST_PART, `${mode}, ${args.at(-1) || 'default'}: "${text.slice(0, 40)}" ends at ${at + text.length}`);
    }
  }
});

test('the default receipt stays below the size at which a host stores it, also with long project instructions', {skip: needBase}, async t => {
  const {RECEIPT_LIMIT} = await import('../lib/conduct-view.mjs');
  for (const agents of ['# Garden\n', '# Garden\n' + 'A project rule. \n'.repeat(4000)]) {
    const s = conduct(garden(t, agents));
    assert.ok(s.length <= RECEIPT_LIMIT && RECEIPT_LIMIT < HOST_LIMIT, `${s.length} characters`);
    assert.strictEqual(s.trimEnd().split('\n').length, 1, 'one line of JSON, as other tools read it');
    const own = JSON.parse(s).resources.find(r => r.path === 'AGENTS.md');
    if (agents.length < 100) assert.strictEqual(own.content, agents);
    else { assert.strictEqual(own.content, undefined); assert.match(own.omitted, /^\d+ characters, left out .* read this file before you act\.$/); assert.ok(fs.existsSync(own.absolute)); }
    for (const r of JSON.parse(s).resources.filter(x => x.layer !== 'project')) assert.ok(r.content, r.path + ' keeps its text');
  }
});

test('every catalog module is in the index, or its role is, and conduct --catalog prints it in full', {skip: needBase}, async t => {
  const root = garden(t), r = JSON.parse(conduct(root));
  const {loadInstalledContext} = await import('../lib/registry.mjs');
  const c = loadInstalledContext(root), listed = new Set(r.contextProfile.catalog.map(m => m.id)), roles = new Set(r.contextProfile.roleModules.roles);
  for (const m of c.contextProfile.catalog) assert.ok(listed.has(m.id) || roles.has(m.id.split('.')[0]), m.id);
  assert.deepStrictEqual(r.gardenerContext.catalog.map(m => [m.id, m.triggers]), c.gardenerContext.catalog.map(m => [m.id, m.triggers]));
  const full = JSON.parse(conduct(root, ['--catalog']));
  assert.strictEqual(full.catalog.length, c.contextProfile.catalog.length + c.gardenerContext.catalog.length);
  assert.deepStrictEqual(JSON.parse(conduct(root, ['--catalog', 'gardener.delegate'])).catalog.map(m => m.resources), [['bootstrap/skills/delegate-task/SKILL.md']]);
  assert.match(JSON.parse(conduct(root, ['--catalog', 'nothing'])).error, /No catalog entry matches: nothing/);
});

test('a role that only named roles may call is marked in the index', async () => {
  const {conductIndex} = await import('../lib/conduct-view.mjs');
  const view = conductIndex({roleCatalog: [{id: 'tool', callers: ['publisher']}, {id: 'free'}], resources: [], gardenerContext: {catalog: [], selected: []},
    contextProfile: {selected: [], catalog: [{id: 'tool.write', triggers: ['write'], callers: ['publisher']}, {id: 'writing', triggers: ['artifact.write'], resources: ['a.md'], requires: []}]}});
  assert.deepStrictEqual(view.contextProfile.catalog, [{id: 'writing', triggers: ['artifact.write']}]);
  assert.deepStrictEqual(view.contextProfile.roleModules.roles, ['tool', 'free']);
  assert.deepStrictEqual(view.contextProfile.roleModules.restricted, {tool: 'called only by publisher'});
});

test('conduct accepts execution.test, as role does, and loads the test-mode module', {skip: needBase}, t => {
  const r = JSON.parse(conduct(garden(t), ['--profile', 'contextual', '--contexts', 'request.receive,task.delegate,execution.test', '--full']));
  assert.strictEqual(r.ok, true, r.error);
  assert.ok(r.loaded.modules.includes('base-assistant.test-mode'));
  assert.ok(r.resources.some(x => x.path.endsWith('modules/test-mode.md') && x.owner === '@cadence-garden/assistant-base' && x.content));
});
