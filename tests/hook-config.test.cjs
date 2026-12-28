'use strict';
// Owner-run hook config: writer pin, waivers with expiry and reason, ignored entries reported by
// hooks config check, hooks status and doctor; install registers the owner command for the guard.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

let hasBase = true; try { require.resolve('@cadence-garden/assistant-base/hooks/owner-approval'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base 0.1.20 or later not installed';

test('hooks config: writer, waivers, check, status and doctor', {skip: needBase}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-config-'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"g","private":true}');
  const run = args => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'cadence-gardener.mjs'), ...args], {cwd: root, encoding: 'utf8', env: {...process.env, CADENCE_UNATTENDED: ''}});
  const cli = args => JSON.parse(run(args).stdout);
  const cfgFile = path.join(root, '.cadence', 'hooks', 'config.json');
  const cfg = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));

  assert.strictEqual(cli(['hooks', 'install', '--yes']).state, 'installed');
  assert.deepStrictEqual(cfg().configGuard, {ownerCommand: 'npx cadence-gardener hooks config', layer: 'gardener'});
  assert.strictEqual(cli(['hooks', 'status']).configGuard.state, 'ok');

  const w = cli(['hooks', 'config', 'writer', '--session', 'local_writer1']);
  assert.strictEqual(w.ok, true); assert.deepStrictEqual(w.writer, ['local_writer1']);
  assert.deepStrictEqual(cli(['hooks', 'config', 'writer', '--session', 'local_writer2', '--add']).writer, ['local_writer1', 'local_writer2']);
  assert.deepStrictEqual(cli(['hooks', 'config', 'writer', '--remove', 'local_writer1']).writer, ['local_writer2']);
  assert.strictEqual(cfg().identity.name, 'Gardener', 'other keys kept');

  const soon = new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const a = cli(['hooks', 'config', 'waiver', 'add', 'soleWriter.allow', '--pattern', '^gh pr view', '--expires', soon, '--reason', 'read-only check']);
  assert.strictEqual(a.ok, true);
  assert.deepStrictEqual(a.waivers.map(x => [x.key, x.pattern]), [['soleWriter.allow', '^gh pr view']]);
  const bad = run(['hooks', 'config', 'waiver', 'add', 'soleWriter.off', '--expires', soon]);
  assert.strictEqual(bad.status, 1); assert.match(JSON.parse(bad.stdout).error, /no reason/);
  const far = new Date(Date.now() + 200 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  assert.match(cli(['hooks', 'config', 'waiver', 'add', 'soleWriter.off', '--expires', far, '--reason', 'x']).error, /more than 90 days/);
  assert.strictEqual(run(['hooks', 'config', 'check']).status, 0);

  // A hand-made, unexpiring waiver is ignored and reported everywhere.
  const c = cfg(); c.soleWriter.off = true; c.soleWriter.writerRoles = ['publisher']; fs.writeFileSync(cfgFile, JSON.stringify(c));
  const check = run(['hooks', 'config', 'check']);
  assert.strictEqual(check.status, 1);
  assert.deepStrictEqual(JSON.parse(check.stdout).problems.map(p => p.key), ['soleWriter.off', 'soleWriter.writerRoles']);
  const st = cli(['hooks', 'status']);
  assert.strictEqual(st.state, 'attention'); assert.strictEqual(st.config.problems.length, 2);
  const doc = cli(['doctor', '--project', root]);
  assert.ok(doc.warnings.some(x => /soleWriter\.off is ignored: needs \{expires, reason\}; propose the fix with npx cadence-gardener hooks config propose/.test(x)), 'doctor warns');
  assert.strictEqual(doc.hooks.config.state, 'attention');

  assert.strictEqual(cli(['hooks', 'config', 'waiver', 'remove', 'soleWriter.off']).ok, true);
  assert.strictEqual(cli(['hooks', 'config', 'writer', '--session', 'local_writer2']).problems.length, 0, 'pinning drops the ignored roles');
  assert.strictEqual(cli(['hooks', 'status']).state, 'ok');
  assert.deepStrictEqual(cli(['hooks', 'config', 'set', 'rulesCard.writeChannel', 'the Writer']).ok, true);
  assert.strictEqual(cfg().rulesCard.writeChannel, 'the Writer');
  assert.deepStrictEqual(cli(['hooks', 'config', 'set', 'soleWriter.mcpServers', '["github","gitea"]']).ok, true);
  assert.deepStrictEqual(cfg().soleWriter.mcpServers, ['github', 'gitea']);
  assert.match(cli(['hooks', 'config', 'set', 'soleWriter.off', 'true']).error, /not a plain setting/);
  assert.strictEqual(cli(['hooks', 'config', 'unset', 'rulesCard']).ok, true);
  assert.strictEqual(cfg().rulesCard, undefined);
  assert.match(cli(['hooks', 'config', 'frobnicate']).error, /hooks config takes show, check, pending, propose/);
  const log = fs.readFileSync(path.join(root, '.cadence', 'hooks', 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(l => l.hook === 'hooks-config');
  assert.ok(log.length >= 5 && log.every(l => l.decision === 'set' && l.reason));
});

test('hooks config propose: a pending change, its question, withdraw; writer folders get the hooks with --garden', {skip: needBase}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-config-propose-'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"g","private":true}');
  const run = args => spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'cadence-gardener.mjs'), ...args], {cwd: root, encoding: 'utf8', env: {...process.env, CADENCE_UNATTENDED: ''}});
  const cli = args => JSON.parse(run(args).stdout);
  const cfg = () => JSON.parse(fs.readFileSync(path.join(root, '.cadence', 'hooks', 'config.json'), 'utf8'));
  assert.strictEqual(cli(['hooks', 'install', '--yes']).state, 'installed');
  const p = cli(['hooks', 'config', 'propose', 'writer', '--dir', 'workspaces/publisher-sole']);
  assert.strictEqual(p.state, 'proposed');
  assert.strictEqual(p.reply, `\u0414\u0430 ${p.code}`);
  assert.match(p.next, /wrap-up box as its ask, with one reply button labelled "\u0414\u0430" /);
  assert.match(p.next, /Show no code\..*another session, name "\u0414\u0430 [0-9a-f]{4}": it counts in any session/);
  assert.match(p.question, /^Hook change: set writer folder workspaces\/publisher-sole\. Approve\?/);
  assert.strictEqual(cfg().soleWriter, undefined, 'nothing applied before the word');
  assert.deepStrictEqual(cli(['hooks', 'config', 'pending']).pending.map(x => x.code), [p.code]);
  assert.deepStrictEqual(cli(['hooks', 'status']).config.pending.map(x => x.code), [p.code]);
  assert.match(cli(['hooks', 'config', 'propose', 'waiver', 'add', 'soleWriter.off', '--expires', '2026-12-30']).error, /no reason/);
  assert.match(cli(['hooks', 'config', 'propose', 'writer', '--dir', '../elsewhere']).error, /not a writer folder/);
  assert.strictEqual(cli(['hooks', 'config', 'withdraw', p.code]).state, 'withdrawn');
  assert.deepStrictEqual(cli(['hooks', 'config', 'pending']).pending, []);
  // A change waits 24 hours; a new proposal of the same change gets a new code; the window is the person's to set.
  assert.ok(Math.abs(Date.parse(p.expires) - Date.now() - 24 * 3600e3) < 600e3, 'waits 24 hours');
  const p2 = cli(['hooks', 'config', 'propose', 'writer', '--dir', 'workspaces/publisher-sole']);
  assert.notStrictEqual(p2.code, p.code, 'a fresh code for each proposal');
  assert.strictEqual(cli(['hooks', 'config', 'withdraw', p2.code]).state, 'withdrawn');
  assert.match(cli(['hooks', 'config', 'set', 'ownerApproval.windowHours', '0']).error, /whole number of hours from 1 to 168/);
  assert.strictEqual(cli(['hooks', 'config', 'set', 'ownerApproval.windowHours', '48']).ok, true);
  const p3 = cli(['hooks', 'config', 'propose', 'writer', '--dir', 'workspaces/publisher-sole']);
  assert.ok(Math.abs(Date.parse(p3.expires) - Date.now() - 48 * 3600e3) < 600e3, 'waits the hours the person set');
  assert.strictEqual(cli(['hooks', 'config', 'withdraw', p3.code]).state, 'withdrawn');
  assert.strictEqual(cli(['hooks', 'config', 'unset', 'ownerApproval.windowHours']).ok, true);
  // From the person's own terminal: the writer folder, then install registers the hooks there.
  assert.deepStrictEqual(cli(['hooks', 'config', 'writer', '--dir', 'workspaces/publisher-sole']).writerDirs, ['workspaces/publisher-sole']);
  const inst = cli(['hooks', 'install', '--yes']);
  assert.ok(inst.writerFolders.some(w => w.folder === 'workspaces/publisher-sole' && w.state === 'installed'));
  const ws = JSON.parse(fs.readFileSync(path.join(root, 'workspaces', 'publisher-sole', '.claude', 'settings.json'), 'utf8'));
  // A hook is written in one of two forms, depending on the host of this computer. The entry that says when the
  // hooks cannot run starts no hook and takes no --garden; it stands beside them unless the shell form was chosen.
  const written = Object.values(ws.hooks).flat().flatMap(g => g.hooks), isWatch = h => h.command.startsWith(': cadence-hook-watch;');
  const cmds = written.filter(h => !isWatch(h)).map(h => [h.command, ...(h.args || [])].join(' '));
  assert.ok(cmds.length && cmds.every(c => /--garden ("\$CLAUDE_PROJECT_DIR\/\.\.\/\.\."|\$\{CLAUDE_PROJECT_DIR\}\/\.\.\/\.\.)$/.test(c)), 'writer folder hooks read the garden');
  assert.strictEqual(written.filter(isWatch).length, 1);
  assert.ok(cmds.some(c => c.includes('sole-writer.cjs')) && cmds.some(c => c.includes('config-guard.cjs')));
  const st = cli(['hooks', 'status']);
  assert.ok(st.sets.some(s => s.folder === 'workspaces/publisher-sole' && s.state === 'ok'), 'status covers the writer folder');
  // runner <file>: approved by content.
  fs.writeFileSync(path.join(root, 'run.cjs'), "require('node:child_process').spawn" + "Sync('claude', ['-p', 'x']);\n");
  const r = cli(['hooks', 'config', 'propose', 'runner', 'run.cjs', '--expires', new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), '--reason', 'model-run runner']);
  assert.match(r.summary, /waiver claudeRunners\.allow for [0-9a-f]{64} until .* \(reason: model-run runner \(run\.cjs\)\)/);
});

test('hooks install registers the command that loads a role and leaves the garden\'s own card lines alone', {skip: needBase}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'role-command-')), file = path.join(root, '.cadence', 'hooks', 'config.json');
  const pkg = scripts => fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'g', private: true, ...(scripts ? {scripts} : {})}));
  const cli = args => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'cadence-gardener.mjs'), ...args], {cwd: root, encoding: 'utf8', env: {...process.env, CADENCE_UNATTENDED: ''}}).stdout);
  const cfg = () => JSON.parse(fs.readFileSync(file, 'utf8')), own = {writeChannel: 'the Writer', commitIdentity: 'X', lines: ['my last line']};
  pkg(); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify({rulesCard: own}));
  cli(['hooks', 'install', '--yes']);
  assert.deepStrictEqual(cfg().roleCommand, {command: 'npx --no-install cadence-gardener role {role}', layer: 'gardener'});
  pkg({gardener: 'cadence-gardener'});
  assert.strictEqual(cli(['hooks', 'status']).roleCommand.state, 'stale');
  cli(['hooks', 'install', '--yes']);
  assert.strictEqual(cfg().roleCommand.command, 'npm run gardener -- role {role}');
  assert.deepStrictEqual(cfg().rulesCard, own, 'the garden\'s own lines are unchanged');
  const st = cli(['hooks', 'status']);
  assert.deepStrictEqual([st.state, st.roleCommand.state], ['ok', 'ok']);
  // What a helper of this garden gets, from the installed hook.
  const hook = path.join(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')), 'hooks', 'rules-card.cjs');
  const out = spawnSync(process.execPath, [hook], {encoding: 'utf8', env: {...process.env, CLAUDE_PROJECT_DIR: root}, input: JSON.stringify({session_id: 'S', hook_event_name: 'UserPromptSubmit', prompt: 'Cadence delegate: role=qa parent=gardener operation=review.start\nwork'})}).stdout;
  const lines = JSON.parse(out).hookSpecificOutput.additionalContext.split('\n');
  assert.match(lines[1], /run: npm run gardener -- role qa --operation review\.start \(/);
  assert.strictEqual(lines.at(-1), '- my last line', 'no line of the garden is lost');
});

test('the registered role command lists the installed roles; a list from before an added package is refreshed', {skip: needBase}, async () => {
  const {gardenerHooks, refreshRoleCommand} = await import('../lib/gardener-hooks.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'role-list-')), file = path.join(root, '.cadence', 'hooks', 'config.json'), record = path.join(root, '.cadence', 'hooks', 'installed.json');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'g', private: true, dependencies: {'@cadence-garden/gardener': '1.0.0'}}));
  const read = f => JSON.parse(fs.readFileSync(f, 'utf8')), save = (f, v) => fs.writeFileSync(f, JSON.stringify(v));
  const lock = path.join(root, 'node_modules', '.package-lock.json'); fs.mkdirSync(path.dirname(lock), {recursive: true}); save(lock, {packages: {}});
  refreshRoleCommand(root); assert.ok(!fs.existsSync(file), 'nothing is registered without the hooks');
  gardenerHooks(root, {action: 'install', yes: true});
  const now = read(file).roleCommand;
  assert.ok(now.roles.includes('gardener') && !now.roles.includes('helper-1'));
  const {setHookConfig} = await import('../lib/hook-sets.mjs');
  setHookConfig({project: root, layer: 'gardener', key: 'roleCommand', value: {command: now.command, roles: []}});
  assert.strictEqual(gardenerHooks(root).roleCommand.state, 'stale');
  refreshRoleCommand(root); assert.deepStrictEqual(read(file).roleCommand, now);
  // An install that leaves the roles as they are is no finding; the next refresh takes its fingerprints.
  save(lock, {packages: {'node_modules/x': {version: '1.0.0'}}});
  assert.strictEqual(gardenerHooks(root).roleCommand.state, 'ok');
  refreshRoleCommand(root); assert.notDeepStrictEqual(read(file).roleCommand.rolesFrom, now.rolesFrom); assert.deepStrictEqual(read(file).roleCommand.roles, now.roles);
  // Linked packages can change without an install: no list, so every helper gets the command.
  save(lock, {packages: {'node_modules/x': {link: true}}});
  refreshRoleCommand(root); assert.deepStrictEqual(Object.keys(read(file).roleCommand).sort(), ['command', 'layer']);
  // An edited key, and one of another layer, are left alone.
  for (const change of [{command: 'mine'}, {layer: 'plant'}]) {
    save(file, {...read(file), roleCommand: {...now, ...change}});
    refreshRoleCommand(root); assert.deepStrictEqual(read(file).roleCommand, {...now, ...change});
  }
  assert.ok(read(record).config.roleCommand);
});
