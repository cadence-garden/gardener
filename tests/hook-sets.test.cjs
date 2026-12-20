'use strict';
// Hook-set installer API: consent, unattended parking, owner entries preserved, doctor states.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {pathToFileURL} = require('node:url');

let hasBase = true; try { require.resolve('@cadence-garden/assistant-base/package.json'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'lib', 'hook-sets.mjs')).href);
const garden = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-sets-'));
  const pkg = path.join(root, 'node_modules', 'demo-pkg');
  fs.mkdirSync(path.join(pkg, 'hooks'), {recursive: true});
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"g","private":true}');
  fs.writeFileSync(path.join(pkg, 'package.json'), '{"name":"demo-pkg","version":"1.0.0"}');
  fs.writeFileSync(path.join(pkg, 'hooks', 'a.cjs'), '// a');
  fs.writeFileSync(path.join(pkg, 'hooks', 'hooks.json'), JSON.stringify({set: 'demo', description: 'demo set', hooks: [
    {id: 'a', event: 'PreToolUse', matcher: 'SendMessage', script: 'hooks/a.cjs'}, {id: 'b', event: 'UserPromptSubmit', script: 'hooks/a.cjs'}]}));
  fs.mkdirSync(path.join(root, '.claude'));
  fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({permissions: {allow: ['Read']}, hooks: {PreToolUse: [{matcher: 'Bash', hooks: [{type: 'command', command: 'owner-hook'}]}]}}));
  return {root, pkg};
};
const settings = root => JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'));

test('install needs consent; the plan is exact; unattended parks it', async () => {
  const h = await load(); const {root, pkg} = garden();
  const r = h.installHookSet({project: root, packageDir: pkg, layer: 'L'});
  assert.strictEqual(r.state, 'consent-required');
  assert.deepStrictEqual(r.plan.entries.map(e => [e.event, e.matcher, e.command]), [
    ['PreToolUse', 'SendMessage', 'node "$CLAUDE_PROJECT_DIR/node_modules/demo-pkg/hooks/a.cjs"'], ['UserPromptSubmit', undefined, 'node "$CLAUDE_PROJECT_DIR/node_modules/demo-pkg/hooks/a.cjs"']]);
  assert.strictEqual(settings(root).hooks.UserPromptSubmit, undefined, 'nothing written without consent');
  const parked = [];
  const p = h.installHookSet({project: root, packageDir: pkg, layer: 'L', unattended: {active: true}, park: spec => { parked.push(spec); return {entry: spec, writes: ['x']}; }});
  assert.strictEqual(p.state, 'consent-parked'); assert.strictEqual(parked[0].owner, 'user');
  assert.strictEqual(h.checkHookSet({project: root, packageDir: pkg, layer: 'L'}).state, 'absent');
});

test('install, idempotent re-install, owner entries kept, doctor states, remove', async () => {
  const h = await load(); const {root, pkg} = garden();
  assert.strictEqual(h.installHookSet({project: root, packageDir: pkg, layer: 'L', yes: true}).state, 'installed');
  h.installHookSet({project: root, packageDir: pkg, layer: 'L', yes: true});
  const s = settings(root);
  assert.deepStrictEqual(s.permissions, {allow: ['Read']});
  assert.strictEqual(s.hooks.PreToolUse.length, 2, 'owner hook plus one set entry, no duplicate');
  assert.strictEqual(s.hooks.PreToolUse[0].hooks[0].command, 'owner-hook');
  assert.strictEqual(h.checkHookSet({project: root, packageDir: pkg, layer: 'L'}).state, 'ok');
  // tampered: script changed without a version change
  fs.appendFileSync(path.join(pkg, 'hooks', 'a.cjs'), '\n// changed');
  assert.strictEqual(h.checkHookSet({project: root, packageDir: pkg, layer: 'L'}).state, 'tampered');
  // stale: a new package version
  fs.writeFileSync(path.join(pkg, 'package.json'), '{"name":"demo-pkg","version":"1.1.0"}');
  const st = h.checkHookSet({project: root, packageDir: pkg, layer: 'L'});
  assert.strictEqual(st.state, 'stale'); assert.match(st.warnings.join(' '), /registered for 1\.0\.0; 1\.1\.0 is installed/);
  // partial: an entry removed by hand
  h.installHookSet({project: root, packageDir: pkg, layer: 'L', yes: true});
  const cut = settings(root); delete cut.hooks.UserPromptSubmit; fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify(cut));
  assert.strictEqual(h.checkHookSet({project: root, packageDir: pkg, layer: 'L'}).state, 'partial');
  assert.strictEqual(h.removeHookSet({project: root, packageDir: pkg, layer: 'L', yes: true}).state, 'removed');
  assert.deepStrictEqual(settings(root).hooks, {PreToolUse: [{matcher: 'Bash', hooks: [{type: 'command', command: 'owner-hook'}]}]});
});

test('the Gardener layer registers Assistant Base hooks; doctor reports them under the layer', {skip: needBase}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-cli-'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"g","private":true}');
  const cli = args => { const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'cadence-gardener.mjs'), ...args], {cwd: root, encoding: 'utf8', env: {...process.env, CADENCE_UNATTENDED: ''}}); return JSON.parse(r.stdout); };
  const plan = cli(['hooks', 'install']);
  assert.strictEqual(plan.state, 'consent-required');
  assert.deepStrictEqual(plan.sets.map(s => s.plan.set), ['assistant-base']);
  assert.ok(plan.sets[0].plan.entries.some(e => e.matcher === 'SendMessage' && /assistant-base\/hooks\/ticket-channel\.cjs"$/.test(e.command)));
  assert.ok(!fs.existsSync(path.join(root, '.cadence', 'hooks', 'config.json')), 'no identity before consent');
  const done = cli(['hooks', 'install', '--yes']);
  assert.strictEqual(done.state, 'installed'); assert.strictEqual(done.identity.state, 'set');
  const id = JSON.parse(fs.readFileSync(path.join(root, '.cadence', 'hooks', 'config.json'), 'utf8')).identity;
  assert.deepStrictEqual([id.name, id.layer, id.startup, id.entry], ['Gardener', 'gardener', 'npm run gardener -- conduct', 'AGENTS.md']);
  assert.ok(id.turn.split(/\s+/).length <= 25);
  assert.ok(plan.sets[0].plan.entries.some(e => e.event === 'SessionStart' && e.matcher === 'startup|resume|compact' && /identity-anchor\.cjs"$/.test(e.command)));
  const st = cli(['hooks', 'status']);
  assert.strictEqual(st.state, 'ok'); assert.strictEqual(st.identity.state, 'ok');
  const doc = cli(['doctor', '--project', root]);
  assert.strictEqual(doc.hooks.gardener[0].set, 'assistant-base');
  assert.strictEqual(doc.hooks.gardener[0].state, 'ok');
  assert.strictEqual(doc.hooks.identity.owner, 'gardener');
  // A plant layer may register its own identity; the Gardener layer then reports it as another layer's.
  const cfgFile = path.join(root, '.cadence', 'hooks', 'config.json');
  const edited = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); edited.identity.text = 'hand edit'; fs.writeFileSync(cfgFile, JSON.stringify(edited));
  assert.strictEqual(cli(['hooks', 'status']).identity.state, 'changed');
  edited.identity.layer = 'plant'; fs.writeFileSync(cfgFile, JSON.stringify(edited));
  const other = cli(['hooks', 'status']).identity;
  assert.deepStrictEqual([other.state, other.owner], ['other-layer', 'plant']);
});

test("an entry's `if` filter is shown before consent, registered, and checked by the doctor", async () => {
  const h = await load(); const {root, pkg} = garden(), o = {project: root, packageDir: pkg, layer: 'L'};
  fs.writeFileSync(path.join(pkg, 'hooks', 'hooks.json'), JSON.stringify({set: 'demo', hooks: [
    {id: 'a', event: 'PostToolUse', matcher: 'Bash', if: 'Bash(* role *)', script: 'hooks/a.cjs'},
    {id: 'b', event: 'PostToolUse', matcher: 'PowerShell', if: 'PowerShell(* role *)', script: 'hooks/a.cjs'}]}));
  assert.deepStrictEqual(h.installHookSet(o).plan.entries.map(e => e.if), ['Bash(* role *)', 'PowerShell(* role *)']);
  h.installHookSet({...o, yes: true});
  const s = settings(root);
  assert.deepStrictEqual(s.hooks.PostToolUse.map(g => [g.matcher, g.hooks[0].if]), [['Bash', 'Bash(* role *)'], ['PowerShell', 'PowerShell(* role *)']]);
  assert.strictEqual(h.checkHookSet(o).state, 'ok');
  // Without its filter the hook would start at every command.
  delete s.hooks.PostToolUse[0].hooks[0].if; fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify(s));
  assert.strictEqual(h.checkHookSet(o).state, 'partial');
});
