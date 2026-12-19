'use strict';
// An answer names the instructions it does not hold: a context of another role, and the project's
// own files for the Gardener's roles and for a module asked for by its ID or by its trigger.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const repo = path.resolve(__dirname, '..');
let hasBase = true; try { require.resolve('@cadence-garden/assistant-base/python'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';

const CATALOG = [{id: 'work', triggers: ['work.start']}, {id: 'dev.build', triggers: ['build', 'shared.op']}, {id: 'extra.build', triggers: ['shared.op']}, {id: 'qa.test', triggers: ['test']}];

test('a context that only a module of another role serves is named with the command that loads it', async () => {
  const {notLoaded} = await import('../lib/contextual-conduct.mjs');
  const roles = ['dev', 'qa'];
  assert.deepStrictEqual(notLoaded(['work.start', 'build', 'qa.test'], CATALOG, ['work'], roles), [
    {context: 'build', role: 'dev', load: 'npm run gardener -- role dev --contexts build'},
    {context: 'qa.test', role: 'qa', load: 'npm run gardener -- role qa --contexts qa.test'}]);
  assert.deepStrictEqual(notLoaded(['shared.op'], CATALOG, ['extra.build'], roles), [], 'a module that did load serves it');
  assert.deepStrictEqual(notLoaded(['unknown.thing'], CATALOG, [], roles), []);
});

test('an ID and its triggers mean the same module; a trigger does not bring in the other triggers', async () => {
  const {sameOperation} = await import('../lib/contextual-conduct.mjs');
  assert.deepStrictEqual(sameOperation(['dev.build'], CATALOG), ['dev.build', 'build', 'shared.op']);
  assert.deepStrictEqual(sameOperation(['build'], CATALOG), ['build', 'dev.build']);
  assert.deepStrictEqual(sameOperation(['other'], CATALOG), ['other']);
});

function garden(t, additions) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'not-loaded-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const scope = path.join(root, 'node_modules', '@cadence-garden');
  fs.mkdirSync(scope, {recursive: true});
  fs.symlinkSync(repo, path.join(scope, 'gardener'), 'junction');
  fs.symlinkSync(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')), path.join(scope, 'assistant-base'), 'junction');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'garden', private: true, dependencies: {'@cadence-garden/gardener': JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version}, cadence: {projectAdditions: additions}}));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Garden\n');
  for (const a of additions) if (a.path !== 'gone.md' && !a.path.startsWith('..')) fs.writeFileSync(path.join(root, a.path), 'Rule of ' + a.path + '\n');
  return (args, how = ['--full']) => { const r = JSON.parse(spawnSync(process.execPath, [path.join(repo, 'bin', 'cadence-gardener.mjs'), ...args, ...how], {cwd: root, encoding: 'utf8', maxBuffer: 1e8}).stdout); return {...r, own: (r.resources || []).filter(x => x.layer === 'project' && x.path !== 'AGENTS.md').map(x => x.path)}; };
}

test("the Gardener's own roles get the project's files that apply to them, and no others", {skip: needBase}, t => {
  const run = garden(t, [{path: 'all.md', required: true}, {path: 'delegate.md', contexts: ['task.delegate']}, {path: 'interpreter.md', roleId: 'interpreter'}, {path: 'bug.md', capabilityId: 'bug'}]);
  assert.deepStrictEqual(run(['role', 'gardener']).own, ['all.md']);
  assert.deepStrictEqual(run(['role', 'interpreter']).own, ['all.md', 'interpreter.md']);
  const role = run(['role', 'gardener', '--contexts', 'task.delegate']);
  assert.deepStrictEqual(role.own, ['all.md', 'delegate.md']);
  assert.strictEqual(role.resources.at(-1).content, 'Rule of delegate.md\n');
});

test('a project file tied to a trigger loads when its module is asked for by ID, and the other way round', {skip: needBase}, t => {
  const run = garden(t, [{path: 'trigger.md', contexts: ['task.delegate']}, {path: 'id.md', contexts: ['gardener.delegate']}, {path: 'other.md', contexts: ['updates.apply']}]);
  for (const asked of ['task.delegate', 'gardener.delegate']) assert.deepStrictEqual(run(['conduct', '--contexts', asked]).own, ['trigger.md', 'id.md'], asked);
  assert.deepStrictEqual(run(['conduct', '--contexts', 'work.start']).own, []);
});

test('a registered file that is missing stops nobody: the rest loads, and the first lines name it', {skip: needBase}, t => {
  const run = garden(t, [{path: 'gone.md', required: true}, {path: 'all.md', required: true}]);
  for (const args of [['role', 'gardener'], ['role', 'interpreter'], ['conduct', '--contexts', 'work.start']]) {
    const r = run(args), short = run(args, []);
    assert.deepStrictEqual([r.ok, r.own], [true, ['all.md']], args.join(' '));
    for (const a of [r, short]) { assert.deepStrictEqual(a.missing_rules.files, ['gone.md']); assert.match(a.missing_rules.note, /restore the file or remove its entry/); }
    assert.ok(Object.keys(short).indexOf('missing_rules') < 6, Object.keys(short).join(','));
  }
  assert.strictEqual(garden(t, [{path: 'gone.md', roleId: 'interpreter', required: true}])(['role', 'gardener']).missing_rules, undefined, 'a rule of another role');
  assert.deepStrictEqual(garden(t, [{path: 'gone.md'}])(['role', 'gardener']).own, []);
  assert.match(garden(t, [{path: '../outside.md', required: true}])(['role', 'gardener']).error, /Missing required project addition/, 'a path outside the garden stays an error');
});

test('a rule of the person for the Gardener comes in conduct, right after the protections', {skip: needBase}, t => {
  const run = garden(t, [{path: 'mine.md', roleId: 'gardener', required: true}, {path: 'other.md', roleId: 'interpreter', required: true}]), one = run(['conduct', '--contexts', 'request.receive,work.start'], []);
  assert.deepStrictEqual(one.own, ['mine.md']);
  assert.match(one.resources[1].path, /role-boundary\.md$/);
  assert.strictEqual(one.resources[2].path, 'mine.md');
  assert.deepStrictEqual(run(['role', 'gardener'], []).own, ['mine.md']);
});
