// The Gardener layer's hook sets: Assistant Base (the communication contract) and the Gardener
// package itself. A plant's Gardener layer calls the same installer API (hook-sets.mjs) for its
// own family; this layer does not know them.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {PACKAGE_ROOT,metadata} from './files.mjs';
import {installHookSet,removeHookSet,checkHookSet,planHookSet,setHookConfig,checkHookConfig} from './hook-sets.mjs';
import {GARDENER_IDENTITY} from './identity.mjs';
import {configReport,OWNER_COMMAND,readConfig,writerFolders} from './hook-config.mjs';
import {ownRoleIds} from './role.mjs';
import {loadInstalledPlant,plantPackage} from './plant-package.mjs';
import {isGardenerOnlyGarden} from './registry.mjs';

export const LAYER = 'gardener';
export const GARDENER_HOOK_PACKAGES = ['@cadence-garden/assistant-base', metadata.name];
// The top assistant's identity, for Assistant Base's identity anchor; registered with the sets.
const IDENTITY_KEY = 'identity';
// The owner-run command Assistant Base's config guard names for config changes.
const GUARD_KEY = 'configGuard';
const GUARD_VALUE = {ownerCommand: OWNER_COMMAND};
// The command that loads a delegate's role, for Assistant Base's rules card. It has a key of its own:
// rulesCard holds the garden's own lines, and its roleCommand comes first.
const ROLE_KEY = 'roleCommand';
const roleValue = root => {
  const list = installedRoles(root);
  return {command: commandPrefix(root) + 'role {role}', ...(list || {})};
};

// The roles that `role <id>` knows in this garden, so that a helper with a made-up name is not sent to
// a command that fails, and what the list depends on: the selected process package and what npm
// installed. The card checks both, so a role installed later gets its command before the list follows.
// Null when the list could be wrong unnoticed (unreadable, linked packages, a package's own source):
// the card then names the command to every helper.
const LIST_FILES = ['package.json', 'node_modules/.package-lock.json'];
function installedRoles(root) {
  try {
    const files = LIST_FILES.map(f => [f, fs.readFileSync(path.join(root, f))]), [pkg, lock] = files.map(([, bytes]) => JSON.parse(bytes));
    if (Object.values(lock.packages || {}).some(p => p.link)) return null;
    const only = isGardenerOnlyGarden(root);
    if (!only && plantPackage(root) === pkg.name) return null;
    const roles = [...new Set([...ownRoleIds(), ...(only ? [] : loadInstalledPlant(root).roles().map(r => r.id))])].sort();
    return {roles, rolesFrom: Object.fromEntries(files.map(([f, bytes]) => [f, crypto.createHash('sha256').update(bytes).digest('hex')]))};
  } catch { return null; }
}

// An install that leaves the roles as they are needs no new registration: status compares the roles.
function sameList(root, value) {
  const {roles, rolesFrom} = readConfig(root)[ROLE_KEY] || {};
  return value.roles && rolesFrom && JSON.stringify(roles) === JSON.stringify(value.roles) ? {...value, rolesFrom} : value;
}

// A process package can be added after the hooks. The list of roles then follows with the next
// bootstrap, where this layer registered the command and nobody edited it.
export function refreshRoleCommand(root) {
  const value = roleValue(root);
  if (checkHookConfig({project: root, layer: LAYER, key: ROLE_KEY, value}).state === 'stale') setHookConfig({project: root, layer: LAYER, key: ROLE_KEY, value});
}

// How a command of this package is called in the garden: by its npm script, or directly.
export function commandPrefix(root) {
  let script = false;
  try { script = Boolean(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts?.gardener); } catch { /* no script */ }
  return script ? 'npm run gardener -- ' : 'npx --no-install cadence-gardener ';
}

// The installed package directory as the garden resolves it; the Gardener's own copy as fallback.
export function packageDir(root, name) {
  for (const from of [path.join(root, 'package.json'), path.join(PACKAGE_ROOT, 'package.json')]) {
    try { return path.dirname(createRequire(from).resolve(name + '/package.json')); } catch { /* next */ }
  }
  return name === metadata.name ? PACKAGE_ROOT : null;
}

const each = (root, fn) => GARDENER_HOOK_PACKAGES.map(name => {
  const dir = packageDir(root, name);
  if (!dir) return {package: name, state: 'not-installed'};
  return fn(dir, name);
}).filter(r => r && r.state !== 'none');

// The writer folders (soleWriter.writerDirs) run the garden's hooks too: a session there is the
// sole writer, and the guard still protects the garden's files from it.
const folders = root => writerFolders(root).map(d => path.resolve(root, d)).filter(d => d !== path.resolve(root));

export function gardenerHooks(root, {action = 'status', yes = false, unattended = null, park = null} = {}) {
  if (action === 'install') {
    const sets = each(root, dir => installHookSet({project: root, packageDir: dir, layer: LAYER, yes, unattended, park}));
    const writer = sets.every(s => s.state === 'installed') ? folders(root).flatMap(f => (fs.mkdirSync(f, {recursive: true}), each(root, dir => ({folder: path.relative(root, f).split(path.sep).join('/'), ...installHookSet({project: f, packageDir: dir, layer: LAYER, yes: true, garden: root})})))) : [];
    const done = sets.length && sets.every(s => s.state === 'installed');
    const identity = done ? setHookConfig({project: root, layer: LAYER, key: IDENTITY_KEY, value: GARDENER_IDENTITY}) : null;
    if (done) for (const [key, value] of [[GUARD_KEY, GUARD_VALUE], [ROLE_KEY, roleValue(root)]]) setHookConfig({project: root, layer: LAYER, key, value});
    const state = sets.every(s => s.state === 'installed') ? 'installed' : sets.some(s => s.state === 'consent-parked') ? 'consent-parked' : sets.some(s => s.state === 'consent-required') ? 'consent-required' : 'partial';
    return {ok: true, layer: LAYER, state, sets, ...(writer.length ? {writerFolders: writer.map(w => ({folder: w.folder, package: w.plan?.package, state: w.state}))} : {}), ...(identity ? {identity} : {identity: {key: IDENTITY_KEY, value: GARDENER_IDENTITY, state: 'registered with the sets'}})};
  }
  if (action === 'remove') return {ok: true, layer: LAYER, sets: [...each(root, dir => removeHookSet({project: root, packageDir: dir, layer: LAYER, yes})), ...folders(root).flatMap(f => each(root, dir => removeHookSet({project: f, packageDir: dir, layer: LAYER, yes, garden: root})))]};
  if (action === 'plan') return {ok: true, layer: LAYER, sets: each(root, dir => planHookSet({project: root, packageDir: dir, layer: LAYER}) || {state: 'none'})};
  const install = commandPrefix(root) + 'hooks install';
  const sets = [...each(root, dir => checkHookSet({project: root, packageDir: dir, layer: LAYER, install}) || {state: 'none'}),
    ...folders(root).flatMap(f => each(root, dir => { const c = checkHookSet({project: f, packageDir: dir, layer: LAYER, garden: root, install}); return c && {...c, folder: path.relative(root, f).split(path.sep).join('/'), warnings: (c.warnings || []).map(w => `writer folder ${path.relative(root, f).split(path.sep).join('/')}: ${w}`)}; }))];
  const identity = checkHookConfig({project: root, layer: LAYER, key: IDENTITY_KEY, value: GARDENER_IDENTITY, install});
  const identityOk = identity.state === 'ok' || identity.state === 'other-layer';
  const guard = checkHookConfig({project: root, layer: LAYER, key: GUARD_KEY, value: GUARD_VALUE, install});
  const guardOk = guard.state === 'ok' || guard.state === 'other-layer';
  const role = checkHookConfig({project: root, layer: LAYER, key: ROLE_KEY, value: sameList(root, roleValue(root)), install});
  const roleOk = role.state === 'ok' || role.state === 'other-layer';
  const config = configReport(root, packageDir);
  return {ok: true, layer: LAYER, state: sets.every(s => s.state === 'ok') && identityOk && guardOk && roleOk && config.state !== 'attention' ? 'ok' : 'attention', sets, identity, configGuard: guard, roleCommand: role, config};
}

// Doctor section: each layer's hook sets under that layer; warnings only, never problems.
export function hooksReport(root) {
  if (!fs.existsSync(path.join(root, 'package.json'))) return null;
  const r = gardenerHooks(root, {action: 'status'});
  return {[LAYER]: r.sets, identity: r.identity, config: {state: r.config.state, waivers: r.config.waivers, problems: r.config.problems}, warnings: [...r.sets.flatMap(s => s.warnings || []), ...(r.identity.warnings || []), ...(r.configGuard.warnings || []), ...(r.roleCommand.warnings || []), ...(r.config.warnings || [])]};
}
