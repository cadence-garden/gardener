'use strict';
// Outflow guard: the guard command (consent, hooksPath) and the pre-push hook in local repos with
// bare remotes. Synthetic terms only; the global git config is a temporary file; no network.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-'));
const garden = path.join(root, 'garden');
fs.mkdirSync(garden); fs.writeFileSync(path.join(garden, 'package.json'), '{"name":"g","private":true}');
const gitEnv = {GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1'};
fs.writeFileSync(gitEnv.GIT_CONFIG_GLOBAL, '');
const ID = ['someone-bot', 'bot@example.com'];
const idEnv = {GIT_AUTHOR_NAME: ID[0], GIT_AUTHOR_EMAIL: ID[1], GIT_COMMITTER_NAME: ID[0], GIT_COMMITTER_EMAIL: ID[1]};
// The guard command itself (lib/guard.mjs), not the whole CLI: it needs no Assistant Base, so these
// tests also run in the bare test job. git runs with the temporary global config.
const {guardCommand, guardReport} = require('../lib/guard.mjs');
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, {...opts, env: {...process.env, ...gitEnv}});
const cli = ([, action, ...flags]) => guardCommand(garden, {action, yes: flags.includes('--yes'), replace: flags.includes('--replace'), run, env: {...process.env, ...gitEnv}});
const git = (cwd, args, env = {}) => spawnSync('git', args, {cwd, encoding: 'utf8', env: {...process.env, ...gitEnv, ...idEnv, ...env}});
const cfgFile = path.join(garden, '.cadence', 'guard', 'config.json');
const setVisibility = (url, visibility) => {
  const f = path.join(garden, '.cadence', 'guard', 'visibility-cache.json');
  let c = {}; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* new */ }
  c[url] = {visibility, checked: new Date().toISOString(), pinned: true}; fs.writeFileSync(f, JSON.stringify(c));
};
const repo = (name, visibility) => {
  const bare = path.join(root, name + '.git'), work = path.join(root, name);
  git(root, ['init', '-q', '--bare', bare]); git(root, ['init', '-q', '-b', 'main', work]); git(work, ['remote', 'add', 'origin', bare]);
  setVisibility(bare, visibility); return work;
};
const commit = (work, file, text, msg = 'change', env = {}) => { fs.mkdirSync(path.dirname(path.join(work, file)), {recursive: true}); fs.writeFileSync(path.join(work, file), text); git(work, ['add', '-A']); return git(work, ['commit', '-q', '-m', msg], env); };
const push = (work, env = {}) => git(work, ['push', '-q', 'origin', 'main'], env);
const lastLog = () => JSON.parse(fs.readFileSync(path.join(garden, '.cadence', 'hooks', 'events.jsonl'), 'utf8').trim().split('\n').pop());

test('guard install asks first, then sets core.hooksPath; refuses another path without --replace', () => {
  assert.strictEqual(cli(['guard', 'status']).active, false);
  const p = cli(['guard', 'install']);
  assert.strictEqual(p.state, 'consent-required'); assert.match(p.plan.gitConfig, /core\.hooksPath/);
  assert.strictEqual(git(root, ['config', '--global', '--get', 'core.hooksPath']).stdout, '');
  git(root, ['config', '--global', 'core.hooksPath', '/elsewhere']);
  assert.strictEqual(cli(['guard', 'install', '--yes']).state, 'conflict');
  assert.strictEqual(cli(['guard', 'install', '--yes', '--replace']).state, 'installed');
  const s = cli(['guard', 'status']);
  assert.ok(s.active && s.current);
  fs.mkdirSync(path.dirname(cfgFile), {recursive: true});
  fs.writeFileSync(cfgFile, JSON.stringify({terms: [{id: 'employer', pattern: 'acmecorp'}, {id: 'scope', pattern: '@secretscope/'}],
    classes: {'never-anywhere': ['employer'], 'not-public': ['scope']}, identity: `${ID[0]} <${ID[1]}>`, noTrailers: true, allowlist: {'docs/allowed.md': ['see acmecorp history']}}));
});

test('the setting goes to the second global file and survives a rewritten .gitconfig; status, remove and doctor follow the value git uses', () => {
  const home = path.join(root, 'home'), g = path.join(root, 'garden2');
  fs.mkdirSync(home); fs.mkdirSync(g); fs.writeFileSync(path.join(g, 'package.json'), '{"name":"g2","private":true}');
  const env = {...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1'};
  delete env.GIT_CONFIG_GLOBAL; delete env.XDG_CONFIG_HOME;
  // Outside a repository, as for the machine as a whole.
  const run2 = (cmd, args, o = {}) => spawnSync(cmd, args, {...o, cwd: root, env});
  const guard = (action, f = {}) => guardCommand(g, {action, run: run2, env, ...f});
  const own = path.join(home, '.gitconfig'), second = path.join(home, '.config', 'git', 'config');
  fs.writeFileSync(own, '[user]\n\tname = a\n');
  assert.deepStrictEqual(guardReport(g, {run: run2}), {report: {state: 'off', hooksPath: null, config: false}, warnings: []}, 'never set up: the state, no warning');
  const r = guard('install', {yes: true});
  assert.strictEqual(r.state, 'installed');
  assert.ok(r.writes.some(w => w.endsWith('/.config/git/config core.hooksPath')), JSON.stringify(r.writes));
  assert.match(fs.readFileSync(second, 'utf8'), /hooksPath/); assert.doesNotMatch(fs.readFileSync(own, 'utf8'), /hooksPath/);
  fs.writeFileSync(own, '[user]\n\tname = b\n');
  assert.strictEqual(guard('status').active, true, 'a rewritten .gitconfig does not switch it off');
  assert.strictEqual(guardReport(g, {run: run2}).report.state, 'active');
  assert.match(guardReport(g, {run: run2}).warnings.join(), /secret-shaped values only/);
  // Another path in .gitconfig wins over the second file.
  fs.writeFileSync(own, '[core]\n\thooksPath = /elsewhere\n');
  const s = guard('status');
  assert.strictEqual(s.active, false); assert.match(s.warnings.join(), /points elsewhere \(\/elsewhere, set in .*\.gitconfig\)/);
  assert.match(guardReport(g, {run: run2}).warnings.join(), /set up in this garden but off/);
  assert.strictEqual(guard('install', {yes: true}).state, 'conflict');
  assert.strictEqual(guard('install', {yes: true, replace: true}).state, 'installed');
  assert.strictEqual(guard('status').active, true);
  fs.appendFileSync(path.join(g, '.cadence', 'guard', 'hooks', 'pre-push'), '\n# old\n');
  assert.strictEqual(guardReport(g, {run: run2}).report.state, 'outdated');
  assert.strictEqual(guard('remove', {yes: true}).state, 'removed');
  assert.strictEqual(guard('status').hooksPath, null, 'removed from both files');
  assert.match(guardReport(g, {run: run2}).warnings.join(), /but off/, 'its files are still here');
  assert.strictEqual(guardReport(g, {run: () => ({error: new Error('git is missing')})}).report.state, 'unknown');
});

test('never-anywhere and secrets block everywhere; message names file:line, not the term', () => {
  const w = repo('priv', 'private');
  commit(w, 'docs/a.md', 'one\nworks at acmecorp\n');
  const r = push(w);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /docs\/a\.md:2 {2}term never-anywhere\/employer/); assert.doesNotMatch(r.stderr, /acmecorp/);
  assert.strictEqual(lastLog().decision, 'block');
  const a = repo('allow', 'private');
  commit(a, 'docs/allowed.md', 'see acmecorp history\n');
  assert.strictEqual(push(a).status, 0, 'allowlisted exact line passes');
  commit(a, 'docs/allowed.md', 'see acmecorp history\nacmecorp again\n');
  assert.match(push(a).stderr, /docs\/allowed\.md:2 /, 'only the exact line is allowed');
  git(w, ['reset', '-q', '--soft', 'HEAD']); fs.writeFileSync(path.join(w, 'docs/a.md'), 'one\n'); git(w, ['add', '-A']); git(w, ['commit', '-q', '--amend', '-m', 'clean']);
  assert.strictEqual(push(w).status, 0, 'the fixed commit passes');
  commit(w, 'leak.txt', 'token=' + 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8\n');
  assert.match(push(w).stderr, /leak\.txt:1 {2}term never-anywhere\/secret\/github-token/);
});

test('not-public blocks only on public or unknown remotes; identity and trailers when configured', () => {
  const w = repo('pub', 'private');
  commit(w, 'package.json', '{"name": "@secretscope/x"}\n');
  assert.strictEqual(push(w).status, 0);
  setVisibility(path.join(root, 'pub.git'), 'public');
  commit(w, 'b.txt', 'uses @secretscope/y\n');
  const r = push(w);
  assert.match(r.stderr, /b\.txt:1 {2}term not-public\/scope/); assert.doesNotMatch(r.stderr, /package\.json/, 'pushed commits are exempt');
  const v = repo('ident', 'private');
  commit(v, 'a.txt', 'x\n', 'm', {GIT_AUTHOR_NAME: 'other', GIT_AUTHOR_EMAIL: 'o@example.com'});
  assert.match(push(v).stderr, /author {2}identity/);
  git(v, ['commit', '-q', '--amend', '--reset-author', '-m', 'm\n\nCo-Authored-By: X <x@example.com>']);
  const tr = push(v).stderr;
  assert.match(tr, /trailer: 1 trailer line/); assert.match(tr, /remove the trailer; configure your agent not to add attribution trailers/);
});

test('the guard fails closed on its own error and chains a repo-local hook', () => {
  const w = repo('misc', 'private');
  commit(w, 'a.txt', 'fine\n');
  const e = push(w, {CADENCE_HOOK_FORCE_ERROR: 'outflow-guard'});
  assert.notStrictEqual(e.status, 0); assert.match(e.stderr, /fails closed/);
  assert.strictEqual(lastLog().decision, 'error-closed');
  const local = path.join(w, '.git', 'hooks', 'pre-push');
  fs.writeFileSync(local, '#!/bin/sh\necho local-hook-ran >&2\nexit 0\n');
  if (process.platform !== 'win32') {
    // Not executable: git would not run it, so the guard skips it and logs that.
    fs.chmodSync(local, 0o644);
    const skipped = push(w);
    assert.strictEqual(skipped.status, 0); assert.doesNotMatch(skipped.stderr, /local-hook-ran/);
    assert.strictEqual(lastLog().decision, 'chain-skipped');
    commit(w, 'b.txt', 'more\n');
  }
  fs.chmodSync(local, 0o755);
  const ok = push(w);
  assert.strictEqual(ok.status, 0, ok.stderr); assert.match(ok.stderr, /local-hook-ran/);
  // A hook that closes stdin without reading the refs: its exit status decides, as git does.
  fs.writeFileSync(local, '#!/bin/sh\nexec 0<&-\necho closed-stdin-ran >&2\nexit 0\n');
  fs.chmodSync(local, 0o755);
  for (let i = 0; i < 5; i++) {
    commit(w, `c${i}.txt`, 'more\n');
    const r = push(w);
    assert.strictEqual(r.status, 0, r.stderr); assert.match(r.stderr, /closed-stdin-ran/);
  }
  fs.writeFileSync(local, '#!/bin/sh\nexec 0<&-\nexit 3\n');
  commit(w, 'd.txt', 'more\n');
  assert.notStrictEqual(push(w).status, 0, 'its failure still blocks the push');
});

test('the other hooks of each repository keep running through the pass-through', () => {
  const w = repo('local-hooks', 'private');
  fs.writeFileSync(path.join(w, '.git', 'hooks', 'commit-msg'), '#!/bin/sh\ngrep -q "^ok" "$1" || { echo commit-msg-rejected >&2; exit 1; }\necho commit-msg-ran >&2\n');
  fs.writeFileSync(path.join(w, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho pre-commit-ran >&2\n');
  for (const h of ['commit-msg', 'pre-commit']) fs.chmodSync(path.join(w, '.git', 'hooks', h), 0o755);
  const ok = commit(w, 'a.txt', 'x\n', 'ok message');
  assert.strictEqual(ok.status, 0); assert.match(ok.stderr, /pre-commit-ran/); assert.match(ok.stderr, /commit-msg-ran/);
  const bad = commit(w, 'b.txt', 'y\n', 'bad message');
  assert.notStrictEqual(bad.status, 0, 'the repository hook can still reject'); assert.match(bad.stderr, /commit-msg-rejected/);
  const none = repo('no-hooks', 'private');
  assert.strictEqual(commit(none, 'a.txt', 'x\n').status, 0, 'no repository hook: the pass-through does nothing');
});

test('without node the shell hook blocks with 127 and logs the line itself', () => {
  // A PATH with the few tools the shell hook uses and no node.
  const bin = path.join(root, 'no-node-bin'); fs.mkdirSync(bin);
  for (const tool of ['dirname', 'mkdir', 'date']) {
    const at = spawnSync('sh', ['-c', 'command -v ' + tool], {encoding: 'utf8'}).stdout.trim();
    fs.writeFileSync(path.join(bin, tool), '#!/bin/sh\nexec "' + at + '" "$@"\n'); fs.chmodSync(path.join(bin, tool), 0o755);
  }
  const shim = path.join(garden, '.cadence', 'guard', 'hooks', 'pre-push');
  const before = fs.readFileSync(path.join(garden, '.cadence', 'hooks', 'events.jsonl'), 'utf8').split('\n').length;
  const sh = 'sh';
  const r = spawnSync(sh, ['-c', 'PATH="$1"; exec /bin/sh "$2" origin', 'sh', spawnSync(sh, ['-c', 'cd "$1" && pwd', 'sh', bin], {encoding: 'utf8'}).stdout.trim(), shim.replaceAll('\\', '/')], {encoding: 'utf8', input: ''});
  assert.strictEqual(r.status, 127); assert.match(r.stderr, /node was not found/);
  const lines = fs.readFileSync(path.join(garden, '.cadence', 'hooks', 'events.jsonl'), 'utf8').split('\n');
  assert.ok(lines.length > before);
  assert.deepStrictEqual((({hook, decision, reason}) => ({hook, decision, reason}))(lastLog()), {hook: 'outflow-guard', decision: 'error-closed', reason: 'node not found'});
  assert.strictEqual(cli(['guard', 'remove', '--yes']).state, 'removed');
});
