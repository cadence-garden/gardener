// The Gardener layer's hook sets: Assistant Base (the communication contract) and the Gardener
// package itself. A plant's Gardener layer calls the same installer API (hook-sets.mjs) for its
// own family; this layer does not know them.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {isDeepStrictEqual} from 'node:util';
import {PACKAGE_ROOT,metadata} from './files.mjs';
import {HOOK_CONFIG,installHookSets,removeHookSets,checkHookSet,planHookSet,setHookConfig,checkHookConfig,checkWatch,readRecord,readable} from './hook-sets.mjs';
import {chooseForm,nodeReport,watchEntry} from './hook-start.mjs';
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

// The three values that an install writes, and those of them that stand there with another value now. A list of
// roles that is the same is no other value, also when what npm installed has changed since.
const layerValues = root => [[IDENTITY_KEY, GARDENER_IDENTITY], [GUARD_KEY, GUARD_VALUE], [ROLE_KEY, roleValue(root)]];
function replacedValues(root) {
  const now = readConfig(root);
  return layerValues(root).map(([key, value]) => ({key, old: now[key], new: {...(key === ROLE_KEY ? sameList(root, value) : value), layer: LAYER}}))
    .filter(r => r.old !== undefined && !isDeepStrictEqual(r.old, r.new));
}
const replacedText = list => `Replaced by this install in ${HOOK_CONFIG}: ${list.map(r => `${r.key}, old value ${JSON.stringify(r.old)}, new value ${JSON.stringify(r.new)}`).join('; ')}.`;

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

// The same for a call that takes all packages at once, so that the settings of a folder are written once.
function together(root, fn) {
  const dirs = GARDENER_HOOK_PACKAGES.map(name => [name, packageDir(root, name)]), results = fn(dirs.map(([, dir]) => dir).filter(Boolean));
  return dirs.map(([name, dir]) => dir ? results.shift() : {package: name, state: 'not-installed'}).filter(r => r.state !== 'none');
}

// The writer folders (soleWriter.writerDirs) run the garden's hooks too: a session there is the
// sole writer, and the guard still protects the garden's files from it.
const folderName = (root, f) => path.relative(root, f).split(path.sep).join('/');
const folders = root => writerFolders(root).map(d => path.resolve(root, d)).filter(d => d !== path.resolve(root));

// How the hooks start: the form that the person chose stays until they choose again.
function wantedForm(root, {shell = false, exec = false, hostVersion = null} = {}) {
  if (shell && exec) throw Error('--shell-form and --exec-form exclude each other');
  return chooseForm({chosen: shell || (!exec && Boolean(readRecord(root).form?.chosen)), named: hostVersion});
}
// The one entry beside the sets, as the plan shows it.
const watchShown = (start, sets) => { const dirs = sets.map(s => (s.plan || s).scriptsDir).filter(Boolean).sort(); return start.chosen || !dirs.length ? {} : {project_entry: watchEntry(dirs)}; };

export function gardenerHooks(root, {action = 'status', yes = false, unattended = null, park = null, form = {}} = {}) {
  if (yes && (action === 'install' || action === 'remove')) for (const dir of [root, ...folders(root)]) readable(dir); // before the first write
  if (action === 'install') {
    const start = wantedForm(root, form), how = {form: start.form, start}, replaced = replacedValues(root), note = replaced.length ? replacedText(replaced) : '';
    const sets = together(root, packageDirs => installHookSets({project: root, packageDirs, layer: LAYER, yes, unattended, park, note, ...how}));
    const writer = sets.every(s => s.state === 'installed') ? folders(root).flatMap(f => (fs.mkdirSync(f, {recursive: true}), together(root, packageDirs => installHookSets({project: f, packageDirs, layer: LAYER, yes: true, garden: root, ...how})).map(r => ({folder: folderName(root, f), ...r})))) : [];
    const done = sets.length && sets.every(s => s.state === 'installed');
    const [identity] = done ? layerValues(root).map(([key, value]) => setHookConfig({project: root, layer: LAYER, key, value})) : [null];
    const state = sets.every(s => s.state === 'installed') ? 'installed' : sets.some(s => s.state === 'consent-parked') ? 'consent-parked' : sets.some(s => s.state === 'consent-required') ? 'consent-required' : 'partial';
    return {ok: true, layer: LAYER, state, start, sets, ...(replaced.length && (done || !yes) ? {replaced, warnings: [note]} : {}), ...watchShown(start, sets), ...(writer.length ? {writerFolders: writer.map(w => ({folder: w.folder, package: w.plan?.package, state: w.state, ...(w.changed ? {changed: w.changed} : {}), ...(w.kept ? {kept: w.kept, warnings: w.warnings} : {})}))} : {}), ...(identity ? {identity} : {identity: {key: IDENTITY_KEY, value: GARDENER_IDENTITY, state: 'registered with the sets'}})};
  }
  if (action === 'remove') return {ok: true, layer: LAYER, sets: [...together(root, packageDirs => removeHookSets({project: root, packageDirs, layer: LAYER, yes})), ...folders(root).flatMap(f => together(root, packageDirs => removeHookSets({project: f, packageDirs, layer: LAYER, yes, garden: root})).map(r => ({folder: folderName(root, f), ...r})))]};
  if (action === 'plan') {
    const start = wantedForm(root, form), sets = each(root, dir => planHookSet({project: root, packageDir: dir, layer: LAYER, form: start.form}) || {state: 'none'});
    return {ok: true, layer: LAYER, start, sets, ...watchShown(start, sets)};
  }
  const install = commandPrefix(root) + 'hooks install';
  // Entries from before there were two forms are named as the older one.
  const registered = readRecord(root).form, expected = registered?.written || 'exec', node = nodeReport();
  const sets = [...each(root, dir => checkHookSet({project: root, packageDir: dir, layer: LAYER, install, form: expected}) || {state: 'none'}),
    ...folders(root).flatMap(f => each(root, dir => { const c = checkHookSet({project: f, packageDir: dir, layer: LAYER, garden: root, install, form: expected}); return c && {...c, folder: path.relative(root, f).split(path.sep).join('/'), warnings: (c.warnings || []).map(w => `writer folder ${path.relative(root, f).split(path.sep).join('/')}: ${w}`)}; }))];
  const identity = checkHookConfig({project: root, layer: LAYER, key: IDENTITY_KEY, value: GARDENER_IDENTITY, install});
  const identityOk = identity.state === 'ok' || identity.state === 'other-layer';
  const guard = checkHookConfig({project: root, layer: LAYER, key: GUARD_KEY, value: GUARD_VALUE, install});
  const guardOk = guard.state === 'ok' || guard.state === 'other-layer';
  const role = checkHookConfig({project: root, layer: LAYER, key: ROLE_KEY, value: sameList(root, roleValue(root)), install});
  const roleOk = role.state === 'ok' || role.state === 'other-layer';
  const config = configReport(root, packageDir), watches = [root, ...folders(root)].map(f => { const w = checkWatch({project: f, install}); return f === root ? w : {...w, ...(w.warnings ? {warnings: w.warnings.map(t => `writer folder ${folderName(root, f)}: ${t}`)} : {})}; });
  const watchWarnings = watches.flatMap(w => w.warnings || []), watch = {state: (watches.find(w => w.warnings) || watches[0]).state, ...(watchWarnings.length ? {warnings: watchWarnings} : {})};
  return {ok: true, layer: LAYER, state: sets.every(s => s.state === 'ok') && identityOk && guardOk && roleOk && config.state !== 'attention' && ['ok', 'none'].includes(watch.state) && ['ok', 'volta'].includes(node.state) ? 'ok' : 'attention', ...(registered ? {start: registered} : {}), node, watch, sets, identity, configGuard: guard, roleCommand: role, config};
}

// Doctor section: each layer's hook sets under that layer; warnings only, never problems.
export function hooksReport(root) {
  if (!fs.existsSync(path.join(root, 'package.json'))) return null;
  const r = gardenerHooks(root, {action: 'status'});
  return {[LAYER]: r.sets, ...(r.start ? {start: r.start} : {}), node: r.node, identity: r.identity, config: {state: r.config.state, waivers: r.config.waivers, problems: r.config.problems}, warnings: [...r.sets.flatMap(s => s.warnings || []), ...(r.node.warnings || []), ...(r.watch.warnings || []), ...(r.identity.warnings || []), ...(r.configGuard.warnings || []), ...(r.roleCommand.warnings || []), ...(r.config.warnings || [])]};
}
