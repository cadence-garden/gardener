// `cadence-gardener guard status|install|remove [--yes] [--replace]`: the opt-in, machine-local
// git outflow guard. install copies guard/pre-push(.cjs) to <garden>/.cadence/guard/hooks and sets
// core.hooksPath there, in git's second global file ($XDG_CONFIG_HOME/git/config, by default
// ~/.config/git/config), which a tool that rewrites ~/.gitconfig leaves alone. status reads the value
// git really uses outside a repository, whichever file holds it. install changes the machine's git configuration, so it runs only
// with the owner's consent (--yes) and never replaces another hooks path without --replace.
// The terms are the garden's own (.cadence/guard/config.json); the package ships none.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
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
const FILES = ['pre-push', 'pre-push.cjs', ...PASS_THROUGH];
const source = f => path.join(PACKAGE_ROOT, 'guard', PASS_THROUGH.includes(f) ? 'pass-through' : f);
const sha = file => { try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; } };
const norm = p => path.resolve(p).replaceAll('\\', '/').toLowerCase();

export const CONFIG_EXAMPLE = {
  terms: [],
  termsFile: null,
  classes: {'never-anywhere': [], 'not-public': [], default: 'not-public'},
  identity: null,
  noTrailers: false,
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

export function guardStatus(root, {run = spawnSync} = {}) {
  const hooksDir = path.join(root, GUARD_HOOKS);
  const last = hooksPaths(run).pop();
  const current = last?.value || null;
  const copied = FILES.map(f => ({file: f, installed: sha(path.join(hooksDir, f)), packaged: sha(source(f))}));
  const config = fs.existsSync(path.join(root, GUARD_CONFIG));
  const active = current !== null && norm(current) === norm(hooksDir);
  const warnings = [];
  if (!config) warnings.push(`No ${GUARD_CONFIG}; the guard would check secret-shaped values only. Start from: ${JSON.stringify(CONFIG_EXAMPLE)}`);
  if (copied.some(c => !c.installed)) warnings.push('The guard is not installed in this garden.');
  else if (copied.some(c => c.installed !== c.packaged)) warnings.push('The installed guard differs from the packaged one; run cadence-gardener guard install --yes to update it.');
  if (current && !active) warnings.push(`core.hooksPath points elsewhere (${current}, set in ${last.file}).`);
  else if (!current && copied.every(c => c.installed)) warnings.push('The guard files are here, but git does not use them: core.hooksPath is not set. Run cadence-gardener guard install --yes.');
  return {ok: true, action: 'status', active, hooksPath: current, ...(last ? {setIn: last.file} : {}), guardDir: GUARD_HOOKS, config, current: copied.every(c => c.installed && c.installed === c.packaged), ...(warnings.length ? {warnings} : {})};
}

export function guardCommand(root, {action = 'status', yes = false, replace = false, run = spawnSync, env = process.env} = {}) {
  if (action === 'status') return guardStatus(root, {run});
  const hooksDir = path.join(root, GUARD_HOOKS);
  const status = guardStatus(root, {run}), file = guardConfigFile(env), shown = file.replaceAll('\\', '/');
  const mine = () => hooksPaths(run).filter(x => norm(x.value) === norm(hooksDir));
  if (action === 'install') {
    const plan = {copy: ['guard/pre-push \u2192 ' + GUARD_HOOKS + '/pre-push', 'guard/pre-push.cjs \u2192 ' + GUARD_HOOKS + '/pre-push.cjs', `guard/pass-through \u2192 ${GUARD_HOOKS}/{${PASS_THROUGH.join(',')}} (each runs the repository's own hook of that name)`], gitConfig: `git config --file "${shown}" core.hooksPath "${hooksDir.replaceAll('\\', '/')}"`, config: GUARD_CONFIG};
    if (status.hooksPath && !status.active && !replace) return {ok: false, action, state: 'conflict', plan, message: `core.hooksPath already points to ${status.hooksPath} (set in ${status.setIn}). Re-run with --replace to point it to the guard (that directory's hooks stop running; each repository's own .git/hooks keep running).`};
    if (!yes) return {ok: true, action, state: 'consent-required', plan, message: 'Install the outflow guard for every git repository on this machine? It blocks a push that carries a configured term or a secret. Re-run with --yes to agree.'};
    fs.mkdirSync(hooksDir, {recursive: true});
    for (const f of FILES) {
      fs.copyFileSync(source(f), path.join(hooksDir, f));
      if (f !== 'pre-push.cjs') try { fs.chmodSync(path.join(hooksDir, f), 0o755); } catch { /* Windows */ }
    }
    const value = hooksDir.replaceAll('\\', '/'), written = [];
    const write = target => { const set = git(['--file', target, '--replace-all', 'core.hooksPath', value], run); if (set.status === 0) written.push(target); return set; };
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const set = write(file);
    if (set.status !== 0) return {ok: false, action, state: 'failed', plan, message: (set.stderr || '').trim()};
    // --replace: the other path may sit in ~/.gitconfig, which git reads after the second file.
    const other = hooksPaths(run).pop();
    if (replace && other && norm(other.value) !== norm(hooksDir) && other.scope === 'global') write(other.file);
    const after = guardStatus(root, {run});
    if (!after.active) return {ok: false, action, state: 'failed', plan, message: `core.hooksPath was written to ${shown}, but git uses ${after.hooksPath || 'no path'}${after.setIn ? ` from ${after.setIn}` : ''}.`};
    return {ok: true, action, state: 'installed', plan, writes: FILES.map(f => `${GUARD_HOOKS}/${f}`).concat(written.map(f => `${f.replaceAll('\\', '/')} core.hooksPath`)), ...(status.config ? {} : {warnings: [`Add ${GUARD_CONFIG} with your terms; until then only secret-shaped values are checked.`]})};
  }
  if (action === 'remove') {
    const files = [...new Set(mine().filter(x => x.scope === 'global').map(x => x.file))];
    if (!files.length) return {ok: true, action, state: 'not-active', hooksPath: status.hooksPath};
    if (!yes) return {ok: true, action, state: 'consent-required', message: 'Unset core.hooksPath (the guard stops checking pushes)? Re-run with --yes.'};
    for (const f of files) git(['--file', f, '--unset-all', 'core.hooksPath'], run);
    if (guardStatus(root, {run}).active) return {ok: false, action, state: 'failed', message: 'core.hooksPath still points to the guard.'};
    return {ok: true, action, state: 'removed', writes: files.map(f => `${f.replaceAll('\\', '/')} core.hooksPath`)};
  }
  return {ok: false, error: 'guard takes status, install or remove'};
}

// For the doctor: whether pushes from this machine are checked. The guard is optional, so a garden
// that never set it up gets the state only; one that did (its files or its config) gets a warning.
export function guardReport(root, {run = spawnSync} = {}) {
  let s;
  try { s = guardStatus(root, {run}); } catch (error) { return {report: {state: 'unknown', reason: error.message}, warnings: []}; }
  const setUp = s.config || fs.existsSync(path.join(root, GUARD_HOOKS, 'pre-push'));
  const state = !s.active ? 'off' : s.current ? 'active' : 'outdated';
  const warnings = [];
  if (setUp && state === 'off') warnings.push(`The outflow guard is set up in this garden but off: git uses ${s.hooksPath ? s.hooksPath : 'no core.hooksPath'}, so pushes are not checked. Run cadence-gardener guard install (it asks first).`);
  if (state === 'outdated') warnings.push('The outflow guard is active, but its files differ from the packaged ones. Run cadence-gardener guard install --yes.');
  if (state !== 'off' && !s.config) warnings.push(`The outflow guard is active without ${GUARD_CONFIG}: it checks secret-shaped values only.`);
  return {report: {state, hooksPath: s.hooksPath, config: s.config}, warnings};
}
