// `cadence-gardener guard status|check|install|remove [--yes] [--replace]`: the opt-in, machine-local
// git outflow guard. install copies guard/pre-push(.cjs) to <garden>/.cadence/guard/hooks and sets
// core.hooksPath there, in git's second global file ($XDG_CONFIG_HOME/git/config, by default
// ~/.config/git/config), which a tool that rewrites ~/.gitconfig leaves alone. status reads the value
// git really uses outside a repository, whichever file holds it. install changes the machine's git configuration, so it runs only
// with the owner's consent (--yes) and never replaces another hooks path without --replace.
// With `repositories` in the garden's config the setting counts only in repositories that have such a
// remote (git's includeIf hasconfig, 2.36 or later); any other repository never starts the guard.
// The terms are the garden's own (.cadence/guard/config.json); the package ships none.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {PACKAGE_ROOT} from './files.mjs';

export const GUARD_DIR = '.cadence/guard';
export const GUARD_HOOKS = GUARD_DIR + '/hooks';
export const GUARD_CONFIG = GUARD_DIR + '/config.json';
// Every client-side hook name git looks up in core.hooksPath. Each gets the pass-through copy, so a
// repository's own hooks keep running; pre-push is the guard itself, which chains the same way.
export const PASS_THROUGH = ['applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg',
  'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'post-rewrite', 'pre-auto-gc', 'reference-transaction',
  'post-index-change', 'sendemail-validate', 'push-to-checkout'];
// Each pass-through costs a process start at every commit. A garden that names its repositories may list
// the hooks they really have (passThrough); without the list every name is passed through.
const passed = root => { const p = readConfig(root)?.passThrough; return Array.isArray(p) ? PASS_THROUGH.filter(x => p.includes(x)) : PASS_THROUGH; };
const filesOf = root => ['pre-push', 'pre-push.cjs', ...passed(root)];
const source = f => path.join(PACKAGE_ROOT, 'guard', PASS_THROUGH.includes(f) ? 'pass-through' : f);
const sha = file => { try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; } };
const norm = p => path.resolve(p).replaceAll('\\', '/').toLowerCase();

export const CONFIG_EXAMPLE = {
  terms: [],
  termsFile: null,
  classes: {'never-anywhere': [], 'not-public': [], default: 'not-public'},
  identity: null,
  noTrailers: false,
  repositories: null,
  public: [],
  passThrough: null,
  warn: [],
  warnMatches: [],
  allowlist: {},
  visibilityTtlHours: 24,
};

function git(args, run = spawnSync) {
  const r = run('git', ['config', ...args], {encoding: 'utf8'});
  if (r.error) throw r.error;
  return r;
}

// git's second global file. GIT_CONFIG_GLOBAL replaces both, so it is used when it is set.
export function guardConfigFile(env = process.env) {
  if (env.GIT_CONFIG_GLOBAL) return env.GIT_CONFIG_GLOBAL;
  const home = env.HOME || (process.platform === 'win32' && env.HOMEDRIVE && env.HOMEPATH ? env.HOMEDRIVE + env.HOMEPATH : '') || env.USERPROFILE || os.homedir();
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'git', 'config');
}

// Every core.hooksPath set for the whole machine or user, in git's order: the last one counts.
// A repository's own setting is left out: it speaks for that repository only.
function hooksPaths(run) {
  const f = (git(['--show-scope', '--show-origin', '-z', '--get-all', 'core.hooksPath'], run).stdout || '').split('\0'), out = [];
  for (let i = 0; i + 2 < f.length; i += 3) if (['system', 'global'].includes(f[i])) out.push({file: f[i + 1].replace(/^file:/, ''), scope: f[i], value: f[i + 2].trim()});
  return out;
}

const readConfig = root => { try { return JSON.parse(fs.readFileSync(path.join(root, GUARD_CONFIG), 'utf8')); } catch { return null; } };
const scope = root => { const r = readConfig(root)?.repositories; return Array.isArray(r) && r.length ? r.filter(x => typeof x === 'string' && x) : null; };
export const GUARD_GITCONFIG = GUARD_DIR + '/git.config';
// The remote addresses of one pattern: "owner/name*" on GitHub in each form git accepts, or the pattern as it is.
const addresses = g => (/:|^\/|\*\*/.test(g) ? [g] : ['https://github.com/', 'https://*@github.com/', 'git@github.com:', 'ssh://git@github.com/'].map(h => h + g))
  .flatMap(u => (/\*$|\.git$/.test(u) ? [u] : [u, u + '.git']));
const includeKey = u => `includeIf.hasconfig:remote.*.url:${u}.path`;
// The includes in git's global files that point to this garden's setting: [{file, key}].
function includes(root, run) {
  // Without --global, as that reads only the first of git's two global files.
  const f = (git(['--no-includes', '--show-scope', '--show-origin', '-z', '--get-regexp', '^includeif\\.'], run).stdout || '').split('\0'), out = [];
  for (let i = 0; i + 2 < f.length; i += 3) { const n = f[i + 2].indexOf('\n'); if (f[i] === 'global' && norm(f[i + 2].slice(n + 1)) === norm(path.join(root, GUARD_GITCONFIG))) out.push({file: f[i + 1].replace(/^file:/, ''), key: f[i + 2].slice(0, n)}); }
  return out;
}
// What git uses in a repository with such a remote: asked in an empty one made for the question.
function probe(pattern, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-probe-'));
  try {
    run('git', ['init', '-q', dir], {encoding: 'utf8'});
    git(['--file', path.join(dir, '.git', 'config'), 'remote.origin.url', addresses(pattern)[0].replace(/\*/g, 'x')], run);
    const r = run('git', ['-C', dir, 'config', '--show-scope', '--show-origin', '-z', '--get-all', 'core.hooksPath'], {encoding: 'utf8'}), f = (r.stdout || '').split('\0');
    return f.length > 3 ? {value: f.at(-2).trim(), file: f.at(-3).replace(/^file:/, '')} : null;
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
}

export function guardStatus(root, {run = spawnSync} = {}) {
  const hooksDir = path.join(root, GUARD_HOOKS), only = scope(root);
  const found = only ? only.map(g => ({pattern: g, ...probe(g, run)})) : null;
  const off = found ? found.filter(x => !x.value || norm(x.value) !== norm(hooksDir)) : [];
  const last = found ? (off[0] || found[0]).value ? off[0] || found[0] : null : hooksPaths(run).pop();
  const current = last?.value || null;
  const copied = filesOf(root).map(f => ({file: f, installed: sha(path.join(hooksDir, f)), packaged: sha(source(f))}));
  const config = fs.existsSync(path.join(root, GUARD_CONFIG));
  const active = found ? off.length === 0 : current !== null && norm(current) === norm(hooksDir);
  const warnings = [];
  if (!config) warnings.push(`No ${GUARD_CONFIG}; the guard would check secret-shaped values only. Start from: ${JSON.stringify(CONFIG_EXAMPLE)}`);
  if (copied.some(c => !c.installed)) warnings.push('The guard is not installed in this garden.');
  else if (copied.some(c => c.installed !== c.packaged)) warnings.push('The installed guard differs from the packaged one; run cadence-gardener guard install --yes to update it.');
  if (current && !active) warnings.push(`core.hooksPath points elsewhere (${current}, set in ${last.file}).`);
  else if (!current && copied.every(c => c.installed)) warnings.push('The guard files are here, but git does not use them: core.hooksPath is not set. Run cadence-gardener guard install --yes.');
  return {ok: true, action: 'status', active, hooksPath: current, ...(last ? {setIn: last.file} : {}), ...(only ? {repositories: only} : {}), ...(off.length && off.length < found.length ? {notIn: off.map(x => x.pattern)} : {}), guardDir: GUARD_HOOKS, config, current: copied.every(c => c.installed && c.installed === c.packaged), ...(warnings.length ? {warnings} : {})};
}

export function guardCommand(root, {action = 'status', check = {}, yes = false, replace = false, run = spawnSync, env = process.env} = {}) {
  if (action === 'status') return guardStatus(root, {run});
  if (action === 'check') {
    const had = process.env.CADENCE_GARDEN;
    process.env.CADENCE_GARDEN = root;
    try { return {action, ...createRequire(import.meta.url)(source('pre-push.cjs')).early(check)}; } catch (error) { return {ok: false, action, checked: false, error: error.message}; } finally { if (had === undefined) delete process.env.CADENCE_GARDEN; else process.env.CADENCE_GARDEN = had; }
  }
  const hooksDir = path.join(root, GUARD_HOOKS);
  const status = guardStatus(root, {run}), file = guardConfigFile(env), shown = file.replaceAll('\\', '/');
  const only = scope(root), inner = path.join(root, GUARD_GITCONFIG).replaceAll('\\', '/');
  const mine = () => hooksPaths(run).filter(x => norm(x.value) === norm(hooksDir));
  if (action === 'install') {
    const plan = {copy: ['guard/pre-push \u2192 ' + GUARD_HOOKS + '/pre-push', 'guard/pre-push.cjs \u2192 ' + GUARD_HOOKS + '/pre-push.cjs', `guard/pass-through \u2192 ${GUARD_HOOKS}/{${passed(root).join(',')}} (each runs the repository's own hook of that name)`], gitConfig: only ? only.flatMap(addresses).map(u => `git config --file "${shown}" "${includeKey(u)}" "${inner}"`) : `git config --file "${shown}" core.hooksPath "${hooksDir.replaceAll('\\', '/')}"`, config: GUARD_CONFIG};
    if (status.hooksPath && !status.active && !replace) return {ok: false, action, state: 'conflict', plan, message: `core.hooksPath already points to ${status.hooksPath} (set in ${status.setIn}). Re-run with --replace to point it to the guard (that directory's hooks stop running; each repository's own .git/hooks keep running).`};
    if (!yes) return {ok: true, action, state: 'consent-required', plan, message: (only ? `Install the outflow guard for the repositories with a remote ${only.join(', ')}? Other repositories are not touched.` : 'Install the outflow guard for every git repository on this machine?') + ' It blocks a push that carries a configured term or a secret. Re-run with --yes to agree.'};
    fs.mkdirSync(hooksDir, {recursive: true});
    for (const f of PASS_THROUGH) if (!passed(root).includes(f)) fs.rmSync(path.join(hooksDir, f), {force: true});
    for (const f of filesOf(root)) {
      fs.copyFileSync(source(f), path.join(hooksDir, f));
      if (f !== 'pre-push.cjs') try { fs.chmodSync(path.join(hooksDir, f), 0o755); } catch { /* Windows */ }
    }
    const value = hooksDir.replaceAll('\\', '/'), written = [];
    const write = target => { const set = git(['--file', target, '--replace-all', 'core.hooksPath', value], run); if (set.status === 0) written.push(target); return set; };
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const guard = createRequire(import.meta.url)(source('pre-push.cjs'));
    fs.writeFileSync(path.join(root, GUARD_DIR, 'known-remotes'), guard.knownLines({repositories: only, public: readConfig(root)?.public || []}, path.join(root, GUARD_DIR)).join('\n') + '\n');
    let set;
    if (only) {
      // One setting in the garden, included for each remote address; an older include list is replaced.
      set = git(['--file', inner, '--replace-all', 'core.hooksPath', value], run);
      for (const x of includes(root, run)) git(['--file', x.file, '--unset-all', x.key], run);
      for (const x of mine().filter(x => x.scope === 'global')) git(['--file', x.file, '--unset-all', 'core.hooksPath'], run);
      for (const u of only.flatMap(addresses)) if (set.status === 0) set = git(['--file', file, includeKey(u), inner], run);
      if (set.status === 0) written.push(file);
    } else { for (const x of includes(root, run)) git(['--file', x.file, '--unset-all', x.key], run); set = write(file); }
    if (set.status !== 0) return {ok: false, action, state: 'failed', plan, message: (set.stderr || '').trim()};
    // --replace: the other path may sit in ~/.gitconfig, which git reads after the second file.
    const other = hooksPaths(run).pop();
    if (!only && replace && other && norm(other.value) !== norm(hooksDir) && other.scope === 'global') write(other.file);
    const after = guardStatus(root, {run});
    if (!after.active) return {ok: false, action, state: 'failed', plan, message: `core.hooksPath was written to ${shown}, but git uses ${after.hooksPath || 'no path'}${after.setIn ? ` from ${after.setIn}` : ''}.`};
    return {ok: true, action, state: 'installed', plan, writes: filesOf(root).map(f => `${GUARD_HOOKS}/${f}`).concat(written.map(f => `${f.replaceAll('\\', '/')} core.hooksPath`)), ...(status.config ? {} : {warnings: [`Add ${GUARD_CONFIG} with your terms; until then only secret-shaped values are checked.`]})};
  }
  if (action === 'remove') {
    const listed = includes(root, run), files = [...new Set([...mine().filter(x => x.scope === 'global'), ...listed].map(x => x.file))];
    if (!files.length) return {ok: true, action, state: 'not-active', hooksPath: status.hooksPath};
    if (!yes) return {ok: true, action, state: 'consent-required', message: 'Take the guard out of git\'s settings (pushes are no longer checked)? Re-run with --yes.'};
    for (const x of listed) git(['--file', x.file, '--unset-all', x.key], run);
    for (const x of mine().filter(x => x.scope === 'global')) git(['--file', x.file, '--unset-all', 'core.hooksPath'], run);
    if (guardStatus(root, {run}).active) return {ok: false, action, state: 'failed', message: 'core.hooksPath still points to the guard.'};
    return {ok: true, action, state: 'removed', writes: files.map(f => `${f.replaceAll('\\', '/')} core.hooksPath`)};
  }
  return {ok: false, error: 'guard takes status, check, install or remove'};
}

// For the doctor: whether pushes from this machine are checked. The guard is optional, so a garden
// that never set it up gets the state only; one that did (its files or its config) gets a warning.
export function guardReport(root, {run = spawnSync} = {}) {
  // A garden that never set it up: nothing to ask git about.
  const setUp = [GUARD_CONFIG, GUARD_HOOKS + '/pre-push'].some(f => fs.existsSync(path.join(root, f)));
  if (!setUp) return {report: null, warnings: []};
  let s;
  try { s = guardStatus(root, {run}); } catch (error) { return {report: {state: 'unknown', reason: error.message}, warnings: []}; }
  const state = !s.active ? 'off' : s.current ? 'active' : 'outdated';
  const warnings = [];
  if (state === 'off') warnings.push(`The outflow guard is set up in this garden but off: git uses ${s.hooksPath ? s.hooksPath : 'no core.hooksPath'}, so pushes are not checked. Run cadence-gardener guard install (it asks first).`);
  if (state === 'outdated') warnings.push('The outflow guard is active, but its files differ from the packaged ones. Run cadence-gardener guard install --yes.');
  if (state !== 'off' && !s.config) warnings.push(`The outflow guard is active without ${GUARD_CONFIG}: it checks secret-shaped values only.`);
  return {report: {state, hooksPath: s.hooksPath, config: s.config}, warnings};
}
