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
  assert.deepStrictEqual(guardReport(g, {run: () => assert.fail('git was started')}), {report: null, warnings: []}, 'never set up: no report, and git is not started');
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
  assert.match(tr, /trailer: 1 trailer line/); assert.match(tr, /grep -viE '\^\(Co-Authored-By\):'/i);
});

test('the guard fails closed on its own error and chains a repo-local hook', () => {
  const w = repo('misc', 'private');
  commit(w, 'a.txt', 'fine\n');
  const e = push(w, {CADENCE_HOOK_FORCE_ERROR: 'outflow-guard'});
  assert.notStrictEqual(e.status, 0); assert.match(e.stderr, /could not check this push, twice/);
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

test('without node the shell hook stops a push that must wait and logs the line itself', () => {
  // A PATH with the few tools the shell hook uses and no node.
  const bin = path.join(root, 'no-node-bin'); fs.mkdirSync(bin);
  for (const tool of ['dirname', 'mkdir', 'date', 'cat', 'git', 'tr']) {
    const at = spawnSync('sh', ['-c', 'command -v ' + tool], {encoding: 'utf8'}).stdout.trim();
    fs.writeFileSync(path.join(bin, tool), '#!/bin/sh\nexec "' + at + '" "$@"\n'); fs.chmodSync(path.join(bin, tool), 0o755);
  }
  const shim = path.join(garden, '.cadence', 'guard', 'hooks', 'pre-push');
  const before = fs.readFileSync(path.join(garden, '.cadence', 'hooks', 'events.jsonl'), 'utf8').split('\n').length;
  const sh = 'sh';
  const r = spawnSync(sh, ['-c', 'PATH="$1"; exec /bin/sh "$2" origin', 'sh', spawnSync(sh, ['-c', 'cd "$1" && pwd', 'sh', bin], {encoding: 'utf8'}).stdout.trim(), shim.replaceAll('\\', '/')], {encoding: 'utf8', input: ''});
  assert.strictEqual(r.status, 1); assert.match(r.stderr, /node not found.*nothing was sent/);
  const lines = fs.readFileSync(path.join(garden, '.cadence', 'hooks', 'events.jsonl'), 'utf8').split('\n');
  assert.ok(lines.length > before);
  assert.deepStrictEqual((({hook, decision, reason}) => ({hook, decision, reason}))(lastLog()), {hook: 'outflow-guard', decision: 'error-closed', reason: 'node not found'});
  // A push to a repository that is not on the list goes on, with a warning.
  const list = path.join(garden, '.cadence', 'guard', 'known-remotes'), kept = fs.readFileSync(list, 'utf8');
  fs.writeFileSync(list, 'in acme/*\nprivate acme/private\n');
  const send = url => spawnSync(sh, ['-c', 'PATH="$1"; exec /bin/sh "$2" origin "$3"', 'sh', spawnSync(sh, ['-c', 'cd "$1" && pwd', 'sh', bin], {encoding: 'utf8'}).stdout.trim(), shim.replaceAll('\\', '/'), url], {encoding: 'utf8', input: ''});
  for (const url of ['https://github.com/acme/private.git', 'git@github.com:Acme/Private.git', 'https://github.com/other/open-x.git']) { const x = send(url); assert.strictEqual(x.status, 0, url + x.stderr); assert.match(x.stderr, /goes on unchecked \(node not found\)/); }
  for (const url of ['https://github.com/acme/open-x.git', 'git@github.com:acme/open-x', 'https://github.com/acme/open-x']) assert.strictEqual(send(url).status, 1, url);
  fs.writeFileSync(list, kept);
  assert.strictEqual(cli(['guard', 'remove', '--yes']).state, 'removed');
});

// A garden that names its repositories, with its own home; remotes are local bare repositories.
const scoped = (name, config) => {
  const base = path.join(root, name), home = path.join(base, 'home'), g = path.join(base, 'garden'), at = base.replaceAll('\\', '/');
  fs.mkdirSync(home, {recursive: true}); fs.mkdirSync(path.join(g, '.cadence', 'guard'), {recursive: true}); fs.writeFileSync(path.join(g, 'package.json'), '{"name":"g3","private":true}');
  fs.writeFileSync(path.join(home, '.gitconfig'), `[user]\n\tname = ${ID[0]}\n\temail = ${ID[1]}\n[init]\n\tdefaultBranch = main\n`);
  fs.writeFileSync(path.join(g, '.cadence', 'guard', 'config.json'), JSON.stringify(config(at)));
  const env = {...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1'};
  for (const k of ['GIT_CONFIG_GLOBAL', 'XDG_CONFIG_HOME', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'CADENCE_GARDEN']) delete env[k];
  const run = (cmd, args, o = {}) => spawnSync(cmd, args, {cwd: base, ...o, env});
  const sh = (cwd, text, more = {}) => spawnSync('bash', ['-c', text], {cwd, encoding: 'utf8', env: {...env, ...more}});
  const work = n => { const r = sh(base, `git init -q --bare ${n}.git && git init -q ${n} && git -C ${n} remote add origin ${at}/${n}.git`); assert.strictEqual(r.status, 0, r.stderr); return path.join(base, n); };
  const guard = (action, f = {}) => guardCommand(g, {action, run, env, ...f});
  return {base, at, g, home, env, sh, work, guard, log: () => JSON.parse(fs.readFileSync(path.join(g, '.cadence', 'hooks', 'events.jsonl'), 'utf8').trim().split('\n').pop())};
};
const TERMS = [{id: 'employer', pattern: 'acmecorp'}, {id: 'soft', pattern: 'sesame'}, {id: 'folder', pattern: '/Folk/|jdoe'}];

test('only the named repositories: others never start the guard; status, replace and remove follow', () => {
  const s = scoped('scope', at => ({terms: TERMS, repositories: [at + '/in-*'], public: [at + '/in-*'], identity: `${ID[0]} <${ID[1]}>`}));
  const own = path.join(s.home, '.gitconfig'), before = fs.readFileSync(own, 'utf8');
  const ask = s.guard('install');
  assert.strictEqual(ask.state, 'consent-required'); assert.match(ask.message, /Other repositories are not touched/);
  assert.strictEqual(s.guard('install', {yes: true}).state, 'installed');
  assert.strictEqual(fs.readFileSync(own, 'utf8'), before, '.gitconfig is left alone');
  const a = s.work('in-a'), b = s.work('other');
  assert.match(s.sh(a, 'git config core.hooksPath').stdout, /\.cadence\/guard\/hooks/);
  assert.strictEqual(s.sh(b, 'git config core.hooksPath').stdout, '');
  const bad = 'echo acmecorp > a.txt && git add . && git -c user.name=x -c user.email=x@example.com commit -qm one && git push -q origin main';
  assert.strictEqual(s.sh(b, bad).status, 0, 'another repository passes untouched');
  assert.notStrictEqual(s.sh(a, bad).status, 0);
  const st = s.guard('status');
  assert.ok(st.active && st.current, JSON.stringify(st)); assert.deepStrictEqual(st.repositories, [s.at + '/in-*']);
  assert.strictEqual(guardReport(s.g, {run: (c, x, o) => spawnSync(c, x, {...o, env: s.env})}).report.state, 'active');
  s.guard('install', {yes: true});
  assert.strictEqual((fs.readFileSync(path.join(s.home, '.config', 'git', 'config'), 'utf8').match(/path = /g) || []).length, 1, 'installing again adds nothing twice');
  assert.strictEqual(s.guard('remove', {yes: true}).state, 'removed');
  assert.strictEqual(s.guard('status').active, false);
  assert.strictEqual(s.sh(a, 'git push -q origin main').status, 0, 'and it is off');
});

test('a word that only contains a term, and a term listed under warn, give a warning line', () => {
  const s = scoped('warn', at => ({terms: TERMS, repositories: [at + '/*'], public: [at + '/*'], warn: ['soft'], warnMatches: ['^/Folk/$']}));
  s.guard('install', {yes: true});
  const w = s.work('w');
  const r = s.sh(w, 'echo acmecorporation > a.txt && echo "open sesame" > b.txt && git add . && git commit -qm one && git push -q origin main');
  assert.strictEqual(r.status, 0, r.stderr); assert.match(r.stderr, /the push goes on/); assert.match(r.stderr, /a\.txt:1 {2}term/); assert.match(r.stderr, /b\.txt:1 {2}term/);
  assert.strictEqual(s.log().warnings.length, 2);
  const f = s.sh(w, 'echo /Folk/x/notes > c.txt && git add . && git commit -qm two && git push -q origin main');
  assert.strictEqual(f.status, 0, f.stderr); assert.match(f.stderr, /c\.txt:1/);
  const real = s.sh(w, 'echo /Folk/jdoe/notes > d.txt && git add . && git commit -qm three && git push -q origin main');
  assert.notStrictEqual(real.status, 0, 'a real name in the path stops'); assert.match(real.stderr, /d\.txt:1/);
  const {ownWord} = require('../guard/pre-push.cjs');
  for (const [text, yes] of [['acme', 1], ['AcmeThing', 1], ['acme_thing', 1], ['acme-thing', 1], ['my acme.', 1], ['acme2', 1], ['acmeists', 0], ['macme', 0]]) { const i = text.toLowerCase().indexOf('acme'); assert.strictEqual(ownWord(text, i, i + 4), Boolean(yes), text); }
});

test('commits that the server has already are not judged again, also on a new branch and a bare URL', () => {
  const s = scoped('old', at => ({terms: TERMS, repositories: [at + '/*'], public: [at + '/*']}));
  const w = s.work('w');
  assert.strictEqual(s.sh(w, 'echo acmecorp > old.txt && git add . && git commit -qm old && git push -q origin main').status, 0, 'before the guard');
  s.guard('install', {yes: true});
  const r = s.sh(w, `git update-ref -d refs/remotes/origin/main; git checkout -qb next && echo fine > new.txt && git add . && git commit -qm new && git push -q ${s.at}/w.git next`);
  assert.strictEqual(r.status, 0, r.stderr);
  const bad = s.sh(w, `echo acmecorp > again.txt && git add . && git commit -qm again && git push -q ${s.at}/w.git next`);
  assert.notStrictEqual(bad.status, 0); assert.match(bad.stderr, /again\.txt:1/); assert.doesNotMatch(bad.stderr, /old\.txt/);
});

test('the commands in a refusal correct the push as they are written', () => {
  const s = scoped('fix', at => ({terms: TERMS, repositories: [at + '/*'], public: [at + '/*'], identity: `${ID[0]} <${ID[1]}>`, noTrailers: true}));
  s.guard('install', {yes: true});
  const other = '-c user.name=x -c user.email=x@example.com', commands = t => t.split('\n').filter(l => /^ {2}git |^ {2}GIT_/.test(l)).map(l => l.trim());
  const add = (n, o = '', msg = n) => `echo ${n} > ${n}.txt && git add . && git ${o} commit -qm "${msg}"`;
  for (const [name, make] of Object.entries({
    'the last commit': [add('a'), add('b', other)],
    'an older commit': [add('a'), add('b', other), add('c')],
    'the first new commit': [add('z'), 'git push -q origin main', add('a', other), add('b')],
    'the first commit of the repository': [add('a', other), add('b')],
    'a trailer': [add('a'), add('b', '', 'b\n\nCo-Authored-By: Bot <b@example.com>'), add('c')],
    'both': [add('a'), add('b', other, 'b\n\nCo-Authored-By: Bot <b@example.com>')],
  })) {
    const w = s.work(name.replaceAll(' ', '-'));
    assert.strictEqual(s.sh(w, make.join(' && ')).status, 0, name);
    const r = s.sh(w, 'git push -q origin main');
    assert.notStrictEqual(r.status, 0, name); assert.match(r.stderr, /You can correct this yourself/);
    const fix = commands(r.stderr); assert.strictEqual(fix.length, 1, r.stderr);
    const f = s.sh(w, fix[0]); assert.strictEqual(f.status, 0, fix[0] + f.stderr);
    const again = s.sh(w, 'git push -q origin main'); assert.strictEqual(again.status, 0, name + again.stderr);
    assert.match(s.sh(w, 'git log --format=%s').stdout, /b\n/, 'the work is still there');
  }
  for (const [last, first] of [[true, false], [false, false], [false, true]]) {
    const w = s.work(`term-${last}-${first}`);
    s.sh(w, [...(first ? [] : [add('a')]), 'echo "at acmecorp" > t.txt && git add . && git commit -qm t', ...(last ? [] : [add('c')])].join(' && '));
    const r = s.sh(w, 'git push -q origin main');
    assert.match(r.stderr, /t\.txt:1 {2}term/); assert.doesNotMatch(r.stderr, /acmecorp/);
    fs.writeFileSync(path.join(w, 't.txt'), 'at work\n');
    const f = s.sh(w, commands(r.stderr)[0]); assert.strictEqual(f.status, 0, f.stderr);
    const again = s.sh(w, 'git push -q origin main'); assert.strictEqual(again.status, 0, again.stderr);
  }
});

test('when the guard itself fails: a private push goes on with a warning, a public one waits', () => {
  const s = scoped('fail', at => ({terms: TERMS, repositories: [at + '/*'], public: [at + '/open-*']}));
  fs.writeFileSync(path.join(s.g, '.cadence', 'guard', 'visibility-cache.json'), JSON.stringify({[s.at + '/closed.git']: {visibility: 'private', checked: new Date().toISOString()}}));
  s.guard('install', {yes: true});
  const a = s.work('open-a'), b = s.work('closed'), u = s.work('unknown'), one = 'echo a > a.txt && git add . && git commit -qm one && git push -q origin main';
  const broken = {CADENCE_HOOK_FORCE_ERROR: 'outflow-guard'};
  const w = s.sh(a, one, broken);
  assert.notStrictEqual(w.status, 0); assert.match(w.stderr, /twice: forced test error/); assert.match(w.stderr, /go on with other work/);
  const n = s.sh(u, one, broken);
  assert.notStrictEqual(n.status, 0, 'nobody knows whether it is public: it waits'); assert.match(n.stderr, /not known to be private/);
  const file = path.join(s.g, '.cadence', 'guard', 'config.json'), good = fs.readFileSync(file);
  fs.writeFileSync(file, '{"terms": [');
  assert.notStrictEqual(s.sh(u, 'git push -q origin main').status, 0, 'a typing error in the configuration');
  fs.writeFileSync(file, good);
  const g = s.sh(b, one, broken);
  assert.strictEqual(g.status, 0, g.stderr); assert.match(g.stderr, /goes on unchecked/);
  assert.deepStrictEqual([s.log().decision, s.log().attempts], ['error-open', 2]);
  fs.writeFileSync(path.join(s.g, '.cadence', 'guard', 'hooks', 'pre-push.cjs'), 'syntax error(');
  assert.notStrictEqual(s.sh(a, 'git push -q origin main').status, 0, 'a broken script');
  const c = s.sh(b, 'echo b > b.txt && git add . && git commit -qm two && git push -q origin main');
  assert.strictEqual(c.status, 0, c.stderr); assert.match(c.stderr, /goes on unchecked \(the check ended with/);
});

test('passThrough: only the listed hooks of a repository are passed on; a push names one that is left out', () => {
  const s = scoped('pass', at => ({terms: TERMS, repositories: [at + '/*'], public: [], passThrough: ['commit-msg']}));
  s.guard('install', {yes: true});
  assert.deepStrictEqual(fs.readdirSync(path.join(s.g, '.cadence', 'guard', 'hooks')).sort(), ['commit-msg', 'pre-push', 'pre-push.cjs']);
  assert.strictEqual(s.guard('status').current, true);
  const w = s.work('w');
  for (const h of ['commit-msg', 'pre-commit']) { fs.writeFileSync(path.join(w, '.git', 'hooks', h), `#!/bin/sh\necho ${h}-ran >&2\n`); fs.chmodSync(path.join(w, '.git', 'hooks', h), 0o755); }
  const r = s.sh(w, 'echo a > a.txt && git add . && git commit -qm one && git push -q origin main');
  assert.strictEqual(r.status, 0, r.stderr); assert.match(r.stderr, /commit-msg-ran/); assert.doesNotMatch(r.stderr, /pre-commit-ran/);
  assert.match(r.stderr, /own pre-commit hook does not run while the guard is on\. Add it to passThrough/);
});

test('guard check: the staged change and the new commits, before any push', () => {
  const s = scoped('early', at => ({terms: TERMS, repositories: [at + '/*'], public: [at + '/*'], identity: `${ID[0]} <${ID[1]}>`}));
  const w = s.work('w'), keep = {...process.env};
  for (const k of Object.keys(process.env)) if (!(k in s.env)) delete process.env[k];
  Object.assign(process.env, s.env);
  try {
    const check = () => s.guard('check', {check: {cwd: w}});
    s.sh(w, 'echo a > a.txt && git add .');
    assert.deepStrictEqual((({ok, checked, staged}) => ({ok, checked, staged}))(check()), {ok: true, checked: true, staged: true});
    s.sh(w, 'echo acmecorp > b.txt && git add .');
    const r = check();
    assert.strictEqual(r.ok, false); assert.deepStrictEqual(r.stops.map(f => f.where), ['b.txt:1']); assert.match(r.how[0], /Not committed yet/); assert.doesNotMatch(JSON.stringify(r), /acmecorp/);
    s.sh(w, 'echo fine > b.txt && git add . && git -c user.name=x -c user.email=x@example.com commit -qm one');
    const c = check();
    assert.strictEqual(c.ok, false); assert.ok(c.how.some(l => /--reset-author/.test(l)), c.how.join());
    assert.strictEqual(s.guard('check', {check: {cwd: w, remote: 'none'}}).checked, false);
    assert.strictEqual(s.guard('check', {check: {cwd: w, remote: 'https://github.com/else/where'}}).checked, false);
  } finally { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); }
});

test('a repository that became public: before a term passes as private, GitHub is asked again', () => {
  const s = scoped('fresh', () => ({terms: TERMS, repositories: ['acme/*'], public: []}));
  const w = s.work('w'), gh = path.join(s.base, 'gh.cjs'), said = path.join(s.base, 'said'), count = path.join(s.base, 'count'), keep = {...process.env};
  fs.writeFileSync(gh, `const fs=require('fs');fs.appendFileSync(${JSON.stringify(count)},'x');const v=fs.readFileSync(${JSON.stringify(said)},'utf8');if(!v)process.exit(1);console.log(v)`);
  const cache = () => fs.writeFileSync(path.join(s.g, '.cadence', 'guard', 'visibility-cache.json'), JSON.stringify({'acme/soon': {visibility: 'private', checked: new Date().toISOString()}}));
  const asked = () => { try { return fs.readFileSync(count, 'utf8').length; } catch { return 0; } };
  s.sh(w, `git config url.${s.at}/w.git.insteadOf https://github.com/acme/soon.git && echo fine > a.txt && git add . && git commit -qm one`);
  for (const k of Object.keys(process.env)) if (!(k in s.env)) delete process.env[k];
  Object.assign(process.env, s.env, {CADENCE_GH: gh});
  try {
    const check = answer => { cache(); fs.writeFileSync(said, answer); return s.guard('check', {check: {cwd: w, remote: 'https://github.com/acme/soon.git'}}); };
    assert.strictEqual(check('public').ok, true); assert.strictEqual(asked(), 0, 'nothing found, nothing asked');
    s.sh(w, 'echo acmecorp > b.txt && git add . && git commit -qm two');
    const open = check('public'); assert.strictEqual(open.ok, false, JSON.stringify(open)); assert.deepStrictEqual(open.stops.map(f => f.where), ['b.txt:1']); assert.strictEqual(asked(), 1);
    const closed = check('private'); assert.strictEqual(closed.ok, true, JSON.stringify(closed)); assert.strictEqual(closed.note, undefined);
    const silent = check(''); assert.strictEqual(silent.ok, true); assert.match(silent.note, /did not answer whether acme\/soon is still private/);
  } finally { for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); }
});

test('terms: several files, the yaml form, and exceptions per repository and file', () => {
  const s = scoped('terms', () => ({termsFile: ['t.json', 't.yaml'], classes: {default: 'not-public'}}));
  fs.writeFileSync(path.join(s.g, 't.json'), JSON.stringify([{id: 'one', pattern: 'alpha', allowRepos: ['o/free']}, {id: 'two', pattern: 'beta', allowFiles: {'o/r': ['NOTICE']}, allowExact: ['Beta Ltd']}]));
  fs.writeFileSync(path.join(s.g, 't.yaml'), "schema: x\nterms:\n  - id: three\n    term: 'ga(mm|m)a'\n    regex: true\n  - id: four\n    term: \"a.b\"\n");
  const had = process.env.CADENCE_GARDEN; process.env.CADENCE_GARDEN = s.g;
  try {
    const g = require('../guard/pre-push.cjs'), cfg = g.loadConfig();
    const hit = (text, slug = 'o/r', file = 'x.md') => g.scan([{sha: 'a'.repeat(40), author: '', committer: '', trailers: '', message: '', patch: `+++ b/${file}\n@@ -0,0 +1 @@\n+${text}\n`}], cfg, true, slug).map(f => f.detail.split('/')[1]).join();
    assert.deepStrictEqual([hit('alpha'), hit('alpha', 'o/free'), hit('gamma'), hit('a.b'), hit('axb')], ['one', '', 'three', 'four', '']);
    assert.deepStrictEqual([hit('by Beta Ltd', 'o/r', 'NOTICE'), hit('by Beta Ltd, beta', 'o/r', 'NOTICE'), hit('by Beta Ltd'), hit('by Beta Ltd', 'o/s', 'NOTICE')], ['', 'two', 'two', 'two']);
  } finally { if (had === undefined) delete process.env.CADENCE_GARDEN; else process.env.CADENCE_GARDEN = had; }
});
