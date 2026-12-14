// `cadence-gardener guard status|install|remove [--yes] [--replace]`: the opt-in, machine-local
// git outflow guard. install copies guard/pre-push(.cjs) to <garden>/.cadence/guard/hooks and sets
// the global core.hooksPath there; it changes the machine's git configuration, so it runs only
// with the owner's consent (--yes) and never replaces another hooks path without --replace.
// The terms are the garden's own (.cadence/guard/config.json); the package ships none.
import fs from 'node:fs';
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

function gitConfig(args, run = spawnSync) {
  const r = run('git', ['config', '--global', ...args], {encoding: 'utf8'});
  if (r.error) throw r.error;
  return r;
}

export function guardStatus(root, {run = spawnSync} = {}) {
  const hooksDir = path.join(root, GUARD_HOOKS);
  const current = (gitConfig(['--get', 'core.hooksPath'], run).stdout || '').trim() || null;
  const copied = FILES.map(f => ({file: f, installed: sha(path.join(hooksDir, f)), packaged: sha(source(f))}));
  const config = fs.existsSync(path.join(root, GUARD_CONFIG));
  const active = current !== null && norm(current) === norm(hooksDir);
  const warnings = [];
  if (!config) warnings.push(`No ${GUARD_CONFIG}; the guard would check secret-shaped values only. Start from: ${JSON.stringify(CONFIG_EXAMPLE)}`);
  if (copied.some(c => !c.installed)) warnings.push('The guard is not installed in this garden.');
  else if (copied.some(c => c.installed !== c.packaged)) warnings.push('The installed guard differs from the packaged one; run cadence-gardener guard install --yes to update it.');
  if (current && !active) warnings.push(`The global core.hooksPath points elsewhere (${current}).`);
  return {ok: true, action: 'status', active, hooksPath: current, guardDir: GUARD_HOOKS, config, current: copied.every(c => c.installed && c.installed === c.packaged), ...(warnings.length ? {warnings} : {})};
}

export function guardCommand(root, {action = 'status', yes = false, replace = false, run = spawnSync} = {}) {
  if (action === 'status') return guardStatus(root, {run});
  const hooksDir = path.join(root, GUARD_HOOKS);
  const status = guardStatus(root, {run});
  if (action === 'install') {
    const plan = {copy: ['guard/pre-push \u2192 ' + GUARD_HOOKS + '/pre-push', 'guard/pre-push.cjs \u2192 ' + GUARD_HOOKS + '/pre-push.cjs', `guard/pass-through \u2192 ${GUARD_HOOKS}/{${PASS_THROUGH.join(',')}} (each runs the repository's own hook of that name)`], gitConfig: `git config --global core.hooksPath "${hooksDir.replaceAll('\\', '/')}"`, config: GUARD_CONFIG};
    if (status.hooksPath && !status.active && !replace) return {ok: false, action, state: 'conflict', plan, message: `The global core.hooksPath already points to ${status.hooksPath}. Re-run with --replace to point it to the guard (that directory's hooks stop running; each repository's own .git/hooks keep running).`};
    if (!yes) return {ok: true, action, state: 'consent-required', plan, message: 'Install the outflow guard for every git repository on this machine? It blocks a push that carries a configured term or a secret. Re-run with --yes to agree.'};
    fs.mkdirSync(hooksDir, {recursive: true});
    for (const f of FILES) {
      fs.copyFileSync(source(f), path.join(hooksDir, f));
      if (f !== 'pre-push.cjs') try { fs.chmodSync(path.join(hooksDir, f), 0o755); } catch { /* Windows */ }
    }
    const set = gitConfig(['core.hooksPath', hooksDir.replaceAll('\\', '/')], run);
    if (set.status !== 0) return {ok: false, action, state: 'failed', plan, message: (set.stderr || '').trim()};
    return {ok: true, action, state: 'installed', plan, writes: FILES.map(f => `${GUARD_HOOKS}/${f}`).concat(['~/.gitconfig core.hooksPath']), ...(status.config ? {} : {warnings: [`Add ${GUARD_CONFIG} with your terms; until then only secret-shaped values are checked.`]})};
  }
  if (action === 'remove') {
    if (!status.active) return {ok: true, action, state: 'not-active', hooksPath: status.hooksPath};
    if (!yes) return {ok: true, action, state: 'consent-required', message: 'Unset the global core.hooksPath (the guard stops checking pushes)? Re-run with --yes.'};
    gitConfig(['--unset', 'core.hooksPath'], run);
    return {ok: true, action, state: 'removed', writes: ['~/.gitconfig core.hooksPath']};
  }
  return {ok: false, error: 'guard takes status, install or remove'};
}
