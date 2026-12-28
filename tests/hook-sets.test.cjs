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
// The start of a hook in either form: which one is written depends on the host of this computer.
const started = e => [e.command, ...(e.args || [])].join(' ');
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
  const partial = h.checkHookSet({project: root, packageDir: pkg, layer: 'L', install: 'npm run gardener -- hooks install'});
  assert.deepStrictEqual([partial.state, partial.missing], ['partial', ['b']]);
  assert.match(partial.warnings[0], /^1 of 2 demo hook entries are missing from \.claude\/settings\.json \(b\); run npm run gardener -- hooks install\.$/);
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
  assert.ok(plan.sets[0].plan.entries.some(e => e.matcher === 'SendMessage' && /assistant-base\/hooks\/ticket-channel\.cjs"?$/.test(started(e))));
  assert.ok(!fs.existsSync(path.join(root, '.cadence', 'hooks', 'config.json')), 'no identity before consent');
  const done = cli(['hooks', 'install', '--yes']);
  assert.strictEqual(done.state, 'installed'); assert.strictEqual(done.identity.state, 'set');
  const id = JSON.parse(fs.readFileSync(path.join(root, '.cadence', 'hooks', 'config.json'), 'utf8')).identity;
  assert.deepStrictEqual([id.name, id.layer, id.startup, id.entry], ['Gardener', 'gardener', 'npm run gardener -- conduct', 'AGENTS.md']);
  assert.ok(id.turn.split(/\s+/).length <= 25);
  assert.ok(plan.sets[0].plan.entries.some(e => e.event === 'SessionStart' && e.matcher === 'startup|resume|compact' && /identity-anchor\.cjs"?$/.test(started(e))));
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

test('after an update that adds a hook entry the doctor names the missing entry and the exact command, which closes it', {skip: needBase}, () => {
  const base = path.dirname(require.resolve('@cadence-garden/assistant-base/package.json'));
  // A garden with its own copy of Assistant Base and the gardener script, as an installed garden has them.
  const make = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-entries-'));
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'g', private: true, scripts: {gardener: 'cadence-gardener'}}));
    const copy = path.join(root, 'node_modules', '@cadence-garden', 'assistant-base');
    fs.cpSync(base, copy, {recursive: true, filter: from => !['.git', 'node_modules', 'tests'].includes(path.basename(from))});
    return {root, copy};
  };
  const cli = (root, args) => { const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'cadence-gardener.mjs'), ...args], {cwd: root, encoding: 'utf8', env: {...process.env, CADENCE_UNATTENDED: ''}}); return JSON.parse(r.stdout); };
  const ids = copy => JSON.parse(fs.readFileSync(path.join(copy, 'hooks', 'hooks.json'), 'utf8')).hooks.map(h => h.id);
  const hooks = JSON.parse(fs.readFileSync(path.join(base, 'hooks', 'hooks.json'), 'utf8')).hooks, all = ids(base);
  const last = hooks.find(h => h.id === 'trace-shape') || hooks.at(-1);
  // An updated garden: registered with an earlier version that lacked the newest entry, then updated.
  const old = make(), manifest = path.join(old.copy, 'hooks', 'hooks.json'), pkg = path.join(old.copy, 'package.json');
  const now = {manifest: fs.readFileSync(manifest, 'utf8'), pkg: fs.readFileSync(pkg, 'utf8')};
  const before = JSON.parse(now.manifest); before.hooks = before.hooks.filter(h => h.id !== last.id); fs.writeFileSync(manifest, JSON.stringify(before));
  fs.writeFileSync(pkg, JSON.stringify({...JSON.parse(now.pkg), version: '0.0.1'}));
  assert.strictEqual(cli(old.root, ['hooks', 'install', '--yes']).state, 'installed');
  fs.writeFileSync(manifest, now.manifest); fs.writeFileSync(pkg, now.pkg);
  const doc = cli(old.root, ['doctor', '--project', old.root]), updated = doc.hooks.gardener.find(s => s.set === 'assistant-base');
  assert.deepStrictEqual([updated.state, updated.missing], ['partial', [last.id]]);
  assert.ok(doc.warnings.includes(`1 of ${all.length} assistant-base hook entries are missing from .claude/settings.json (${last.id}); run npm run gardener -- hooks install.`), doc.warnings.join('\n'));
  assert.ok(doc.warnings.some(w => /registered for 0\.0\.1; .* Run npm run gardener -- hooks install to review/.test(w)));
  // The named command closes it.
  assert.strictEqual(cli(old.root, ['hooks', 'install', '--yes']).state, 'installed');
  assert.strictEqual(cli(old.root, ['doctor', '--project', old.root]).hooks.gardener.find(s => s.set === 'assistant-base').state, 'ok');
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

// ---- How the hooks start (lib/hook-start.mjs) ----
const EXEC = {form: 'exec', start: {form: 'exec', hostVersion: '2.1.336', from: '--host-version', note: 'exec form'}};
const shellStart = extra => ({form: 'shell', start: {form: 'shell', note: 'shell form', ...extra}});
// This computer's environment with another PATH; on Windows its name may be written `Path`.
const withPath = PATH => ({...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH')), PATH});
const all = root => Object.entries(settings(root).hooks).flatMap(([event, groups]) => groups.flatMap(g => g.hooks.map(h => ({event, matcher: g.matcher, ...h}))));

test('the exec form starts node itself; a second install doubles nothing; the owner keeps entries with node and args', async () => {
  const h = await load(), {root, pkg} = garden(), o = {project: root, packageDir: pkg, layer: 'L', yes: true};
  const mine = {matcher: 'Bash', hooks: [{type: 'command', command: 'node', args: ['mine.mjs', '${CLAUDE_PROJECT_DIR}/node_modules/demo-pkg/hooks/a.cjs']}]};
  const s = settings(root); s.hooks.PreToolUse.push(mine); fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify(s));
  h.installHookSet({...o, ...shellStart()});
  const ask = h.installHookSet({...o, ...EXEC, yes: false});
  assert.match(ask.message, /2 entries that are there change the way they start: the host starts node itself/);
  h.installHookSet({...o, ...EXEC}); h.installHookSet({...o, ...EXEC});
  const ours = all(root).filter(e => e.args?.[0] === '${CLAUDE_PROJECT_DIR}/node_modules/demo-pkg/hooks/a.cjs');
  assert.deepStrictEqual(ours.map(e => [e.event, e.matcher, e.command, e.timeout]), [['PreToolUse', 'SendMessage', 'node', 10], ['UserPromptSubmit', undefined, 'node', 10]]);
  assert.strictEqual(all(root).filter(e => e.command.startsWith(': cadence-hook-watch;')).length, 1);
  assert.strictEqual(h.checkHookSet({...o, form: 'exec'}).state, 'ok'); assert.strictEqual(h.checkWatch({project: root}).state, 'ok');
  h.removeHookSet(o);
  assert.deepStrictEqual(settings(root).hooks, {PreToolUse: [{matcher: 'Bash', hooks: [{type: 'command', command: 'owner-hook'}]}, mine]});
  assert.deepStrictEqual(fs.readdirSync(path.join(root, '.claude')), ['settings.json'], 'nothing left beside the settings');
});

test('entries in the older form are named as such, a changed time limit is named before the yes, a chosen shell form is quiet', async () => {
  const h = await load(), {root, pkg} = garden(), o = {project: root, packageDir: pkg, layer: 'L', yes: true};
  h.installHookSet({...o, ...shellStart()});
  const older = h.checkHookSet({...o, form: 'exec', install: 'X'});
  assert.deepStrictEqual([older.state, older.present, older.missing], ['other-form', 2, undefined]);
  assert.match(older.warnings[0], /^2 of 2 demo hook entries have the older form.* They still work; run X to renew them\.$/);
  const s = settings(root); s.hooks.UserPromptSubmit[0].hooks[0].timeout = 120; fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify(s));
  assert.strictEqual(h.checkHookSet({...o, form: 'shell'}).state, 'changed');
  assert.match(h.installHookSet({...o, ...EXEC, yes: false}).message, /Changed by hand since, and written again as shown: b \(UserPromptSubmit, time limit 120\)/);
  h.installHookSet({...o, ...shellStart({chosen: true})});
  assert.strictEqual(all(root).length, 3, 'the entries of today and the one of the owner, nothing else');
  assert.strictEqual(h.checkHookSet(o).state, 'ok'); assert.strictEqual(h.checkWatch({project: root}).state, 'none');
});

test('install and remove take out only what install wrote; an entry that is not certain stays and is named', async () => {
  const h = await load(), {root, pkg} = garden(), o = {project: root, packageDir: pkg, layer: 'L', yes: true}, script = 'node_modules/demo-pkg/hooks/a.cjs';
  const handed = {type: 'command', command: `node "$CLAUDE_PROJECT_DIR/mine.mjs" "$CLAUDE_PROJECT_DIR/${script}"`}, unsure = {type: 'command', command: `cd x && node "$CLAUDE_PROJECT_DIR"/${script}`};
  const s = settings(root); s.hooks.Stop = [{hooks: [handed, unsure]}, {matcher: 'x', hooks: []}]; const before = JSON.stringify(s);
  fs.writeFileSync(path.join(root, '.claude', 'settings.json'), before);
  const done = h.installHookSet({...o, ...EXEC});
  assert.deepStrictEqual(done.kept.map(e => e.command), [unsure.command]); assert.ok(done.warnings[0].includes(unsure.command));
  assert.deepStrictEqual(settings(root).hooks.Stop, s.hooks.Stop);
  assert.strictEqual(h.checkHookSet({...o, form: 'exec'}).state, 'unsure');
  assert.deepStrictEqual(h.removeHookSet(o).kept.map(e => e.command), [unsure.command]);
  assert.strictEqual(JSON.stringify(settings(root)), before);
});

test('an older entry is found by the record; a hook in both forms is named as twice; several sets are written at once', async () => {
  const h = await load(), {root, pkg} = garden(), o = {project: root, packageDir: pkg, layer: 'L', yes: true}, file = path.join(root, '.claude', 'settings.json');
  const manifest = path.join(pkg, 'hooks', 'hooks.json'), now = fs.readFileSync(manifest, 'utf8');
  fs.writeFileSync(manifest, now.replace('SendMessage', 'Older')); h.installHookSet({...o, ...shellStart()}); fs.writeFileSync(manifest, now);
  assert.strictEqual(h.installHookSet({...o, ...EXEC}).kept, undefined);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('Older'));
  const s = settings(root); s.hooks.UserPromptSubmit.push({hooks: [{type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/node_modules/demo-pkg/hooks/a.cjs"', timeout: 10}]}); fs.writeFileSync(file, JSON.stringify(s));
  const twice = h.checkHookSet({...o, form: 'exec'});
  assert.deepStrictEqual([twice.state, twice.twice], ['twice', ['b']]); assert.match(twice.warnings[0], /more than once .*\(b\)/);
  const other = path.join(root, 'node_modules', 'other-pkg'); fs.cpSync(pkg, other, {recursive: true});
  fs.writeFileSync(path.join(other, 'hooks', 'hooks.json'), now.replace('"demo"', '"other"'));
  const {renameSync} = fs, written = []; fs.renameSync = (from, to) => { if (/settings\.json$/.test(to)) written.push(to); return renameSync(from, to); };
  try { h.installHookSets({project: root, packageDirs: [pkg, other], layer: 'L', yes: true, ...EXEC}); } finally { fs.renameSync = renameSync; }
  assert.strictEqual(written.length, 1); assert.strictEqual(all(root).filter(e => e.args).length, 4);
});

test('another value of the hook config is named with the old and the new one, before the yes and after it', {skip: needBase}, async () => {
  const h = await load(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-values-'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"g","private":true}');
  const cli = (...args) => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'cadence-gardener.mjs'), 'hooks', 'install', ...args], {cwd: root, encoding: 'utf8', env: {...process.env, CADENCE_UNATTENDED: ''}}).stdout);
  assert.strictEqual(cli('--yes').replaced, undefined, 'no value was there');
  assert.strictEqual(cli('--yes').replaced, undefined, 'the same values');
  h.setHookConfig({project: root, layer: 'plant', key: 'configGuard', value: {ownerCommand: 'mine'}});
  const ask = cli(), done = cli('--yes');
  assert.match(ask.sets[0].message, /configGuard, old value \{"ownerCommand":"mine","layer":"plant"\}, new value \{"ownerCommand":/);
  for (const r of [ask, done]) assert.deepStrictEqual(r.replaced.map(x => [x.key, x.old.ownerCommand, x.new.layer]), [['configGuard', 'mine', 'gardener']]);
  assert.strictEqual(cli().replaced, undefined, 'written');
});

test('settings that cannot be read stay as they are', async () => {
  const h = await load(), {root, pkg} = garden(), file = path.join(root, '.claude', 'settings.json');
  for (const broken of ['{"hooks": ', '[]', '{"hooks": []}']) {
    fs.writeFileSync(file, broken);
    assert.throws(() => h.installHookSet({project: root, packageDir: pkg, layer: 'L', yes: true, ...EXEC}));
    assert.strictEqual(fs.readFileSync(file, 'utf8'), broken); assert.ok(!fs.existsSync(path.join(root, '.cadence')));
  }
});

test('the exec form needs a known version of the host; of two the older one counts', async () => {
  const {chooseForm} = await import(pathToFileURL(path.join(__dirname, '..', 'lib', 'hook-start.mjs')).href), env = {PATH: ''};
  assert.strictEqual(chooseForm({env}).form, 'shell');
  assert.deepStrictEqual(['2.1.138', '2.1.139', '3.0.0', '1.9.999'].map(named => chooseForm({env, named}).form), ['shell', 'exec', 'exec', 'shell']);
  assert.throws(() => chooseForm({env, named: 'new'}), /--host-version/); assert.throws(() => chooseForm({env, named: true}), /--host-version/);
  assert.match(chooseForm({env, named: '9.9.9', chosen: true}).note, /chosen/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host here ')), win = process.platform === 'win32';
  fs.writeFileSync(path.join(dir, win ? 'claude.cmd' : 'claude'), win ? '@echo 2.1.100 (Claude Code)\r\n' : '#!/bin/sh\necho "2.1.100 (Claude Code)"\n', {mode: 0o755});
  const old = chooseForm({env: withPath(dir), named: '2.1.336'});
  assert.deepStrictEqual([old.form, old.hostVersion], ['shell', '2.1.100']); assert.match(old.from, /the app may bring a version of its own/);
  // Windows writes the name ComSpec, Git Bash COMSPEC: the older version is found with either.
  if (win) for (const name of ['ComSpec', 'COMSPEC']) {
    const copied = {...Object.fromEntries(Object.entries(withPath(dir)).filter(([k]) => k.toUpperCase() !== 'COMSPEC')), [name]: process.env.ComSpec};
    assert.strictEqual(chooseForm({env: copied, named: '2.1.336'}).hostVersion, '2.1.100', name);
  }
});

test('without node, or without the folder of the hooks, the start of a session says that calls are not checked', async t => {
  const {watchEntry} = await import(pathToFileURL(path.join(__dirname, '..', 'lib', 'hook-start.mjs')).href);
  const win = process.platform === 'win32', bash = win ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find(f => fs.existsSync(f)) : '/bin/sh';
  if (!bash) return t.skip('no POSIX shell here');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "it's #1 ")), folder = "node_modules/it's/hooks"; fs.mkdirSync(path.join(root, folder), {recursive: true});
  const bin = path.join(root, 'bin'), empty = path.join(root, 'empty'); fs.mkdirSync(bin); fs.mkdirSync(empty);
  fs.writeFileSync(path.join(bin, win ? 'node.exe' : 'node'), 'MZ', {mode: 0o755});
  const says = (PATH, dir = root) => { const e = {...withPath(PATH), CLAUDE_PROJECT_DIR: dir}; const r = spawnSync(bash, ['-c', watchEntry([folder]).command], {cwd: dir, env: e, encoding: 'utf8'}); assert.strictEqual(r.status, 0, r.stderr); return r.stdout && JSON.parse(r.stdout); };
  assert.strictEqual(says(bin), '');
  const gone = says(empty); assert.match(gone.systemMessage, /^Calls in this project are not checked\. PATH leads to no program node/);
  assert.strictEqual(gone.hookSpecificOutput.additionalContext, gone.systemMessage); assert.strictEqual(gone.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(says(bin, empty).systemMessage.includes(`The folder ${folder} with the hooks is not there`));
  // In a writer folder the entry looks at the hooks of the garden.
  const h = await load(), g = garden(), writer = path.join(g.root, 'workspaces', 'writer'); fs.mkdirSync(writer, {recursive: true});
  h.installHookSet({project: writer, packageDir: g.pkg, garden: g.root, layer: 'L', yes: true, ...EXEC});
  const {command} = settings(writer).hooks.SessionStart[0].hooks[0], there = () => spawnSync(bash, ['-c', command], {cwd: writer, env: {...withPath(bin), CLAUDE_PROJECT_DIR: writer}, encoding: 'utf8'}).stdout;
  assert.strictEqual(there(), ''); fs.rmSync(path.join(g.pkg, 'hooks'), {recursive: true});
  assert.match(there(), /The folder \.\.\/\.\.\/node_modules\/demo-pkg\/hooks with the hooks is not there/);
});
