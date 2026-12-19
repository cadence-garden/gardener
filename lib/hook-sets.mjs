// Host hook sets: a small installer API a Gardener layer calls for the hook sets of its own
// package family. It names no package: the caller passes the package directory, whose
// `hooks/hooks.json` declares the set ({set, hooks: [{id, event, matcher?, script, timeout?}]}).
//
//   planHookSet    what would be registered in .claude/settings.json, exactly;
//   installHookSet register with the garden owner's consent (yes); without it, return the plan
//                  as `consent-required`, or `consent-parked` in an unattended run (park callback);
//   checkHookSet   doctor: present, intact (entries and script hashes) and current (version);
//   removeHookSet  take a set's entries out again;
//   setHookConfig / checkHookConfig  a layer's setting for the hooks (such as the top assistant's
//                  identity) under one key of .cadence/hooks/config.json; the last layer to set a
//                  key owns it, and the record says which.
// Owner entries in .claude/settings.json are preserved. Records: .cadence/hooks/installed.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SETTINGS = '.claude/settings.json';
export const RECORD = '.cadence/hooks/installed.json';
export const HOOK_CONFIG = '.cadence/hooks/config.json';
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const rel = (root, p) => path.relative(root, p).split(path.sep).join('/');
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw Error(`${file}: ${e.message}`); } };
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); };

// The declared set of one package directory, or null when it declares none.
export function readHookSet(packageDir) {
  const file = path.join(packageDir, 'hooks', 'hooks.json');
  if (!fs.existsSync(file)) return null;
  const set = readJson(file, null), pkg = readJson(path.join(packageDir, 'package.json'), {});
  if (!set || typeof set.set !== 'string' || !Array.isArray(set.hooks)) throw Error(`${file} is not a hook set declaration`);
  for (const h of set.hooks) {
    if (!h.event || !h.script || !fs.existsSync(path.join(packageDir, h.script))) throw Error(`${file}: hook ${h.id || '?'} names a missing script ${h.script}`);
  }
  return {...set, package: pkg.name || null, version: pkg.version || null, dir: packageDir};
}

// A folder of the garden (the sole writer's) gets the garden's hooks with `--garden`, so they read
// the garden's config and protect the garden's files.
const command = (root, script, garden) => `node "$CLAUDE_PROJECT_DIR/${rel(root, script)}"` + (garden && path.resolve(garden) !== path.resolve(root) ? ` --garden "$CLAUDE_PROJECT_DIR/${rel(root, garden) || '.'}"` : '');

export function planHookSet({project, packageDir, layer, garden = null}) {
  const set = readHookSet(packageDir);
  if (!set) return null;
  // hookFailure.<id> "block" in the garden's hook config: the host refuses the call when that hook
  // gives no answer. Off unless the person approved it (Claude Code 2.1.295 or later). The garden's
  // config rules accept it for config-guard alone; no other hook gets it here either.
  const strict = readJson(path.join(garden || project, HOOK_CONFIG), {}).hookFailure || {}, blocks = h => h.id === 'config-guard' && strict[h.id] === 'block';
  const entries = set.hooks.map(h => ({id: h.id || null, event: h.event, ...(h.matcher ? {matcher: h.matcher} : {}), command: command(project, path.join(packageDir, h.script), garden), timeout: h.timeout || 10, ...(blocks(h) ? {onFailure: 'block'} : {})}));
  const files = Object.fromEntries([...new Set(set.hooks.map(h => h.script))].map(s => [s, sha(path.join(packageDir, s))]));
  return {set: set.set, layer, package: set.package, version: set.version, description: set.description || null, settings: SETTINGS, entries, files, scriptsDir: rel(project, path.join(packageDir, 'hooks'))};
}

// Settings entries of a set: commands that run a script under the set's hooks directory.
const ownedBy = scriptsDir => hook => typeof hook?.command === 'string' && hook.command.includes(`$CLAUDE_PROJECT_DIR/${scriptsDir}/`);

function withoutSet(settings, scriptsDir) {
  const out = {...settings, hooks: {...(settings.hooks || {})}};
  for (const [event, groups] of Object.entries(out.hooks)) {
    if (!Array.isArray(groups)) continue;
    const kept = groups.map(g => ({...g, hooks: (g.hooks || []).filter(h => !ownedBy(scriptsDir)(h))})).filter(g => g.hooks.length);
    if (kept.length) out.hooks[event] = kept; else delete out.hooks[event];
  }
  return out;
}

function withSet(settings, plan) {
  const out = withoutSet(settings, plan.scriptsDir);
  for (const e of plan.entries) {
    (out.hooks[e.event] ||= []).push({...(e.matcher ? {matcher: e.matcher} : {}), hooks: [{type: 'command', command: e.command, timeout: e.timeout, ...(e.onFailure ? {onFailure: e.onFailure} : {})}]});
  }
  return out;
}

export function installHookSet({project, packageDir, layer, yes = false, unattended = null, park = null, garden = null}) {
  const plan = planHookSet({project, packageDir, layer, garden});
  if (!plan) return {state: 'none', layer, packageDir: rel(project, packageDir)};
  const message = `Register ${plan.entries.length} Claude Code hooks of ${plan.package} ${plan.version} (${plan.description || plan.set}) in ${SETTINGS}? They run on every session in this garden.`;
  if (!yes) {
    if (unattended?.active && typeof park === 'function') {
      const parked = park({question: message, item: `${plan.package}@${plan.version} hooks`, owner: 'user', options: ['register', 'do not register'], source: 'hooks'});
      return {state: 'consent-parked', asked: false, plan, parked: parked?.entry ?? null, writes: parked?.writes ?? []};
    }
    return {state: 'consent-required', message, plan, consent: `re-run with --yes to register exactly these entries`};
  }
  const settingsFile = path.join(project, SETTINGS), recordFile = path.join(project, RECORD);
  writeJson(settingsFile, withSet(readJson(settingsFile, {}), plan));
  const record = readJson(recordFile, {sets: {}});
  record.sets[plan.set] = {layer, package: plan.package, version: plan.version, scriptsDir: plan.scriptsDir, files: plan.files, entries: plan.entries, installedAt: new Date().toISOString()};
  writeJson(recordFile, record);
  return {state: 'installed', plan, writes: [SETTINGS, RECORD]};
}

export function removeHookSet({project, packageDir, layer, yes = false, garden = null}) {
  const plan = planHookSet({project, packageDir, layer, garden});
  if (!plan) return {state: 'none'};
  if (!yes) return {state: 'consent-required', message: `Remove the ${plan.set} hooks from ${SETTINGS}?`, plan};
  const settingsFile = path.join(project, SETTINGS), recordFile = path.join(project, RECORD);
  if (fs.existsSync(settingsFile)) writeJson(settingsFile, withoutSet(readJson(settingsFile, {}), plan.scriptsDir));
  const record = readJson(recordFile, {sets: {}});
  delete record.sets[plan.set];
  writeJson(recordFile, record);
  return {state: 'removed', writes: [SETTINGS, RECORD]};
}

// Doctor view of one set: state ok | absent | partial | tampered | stale, with warnings.
export function checkHookSet({project, packageDir, layer, garden = null}) {
  let plan;
  try { plan = planHookSet({project, packageDir, layer, garden}); } catch (e) { return {layer, state: 'invalid', warnings: [e.message]}; }
  if (!plan) return null;
  const settings = readJson(path.join(project, SETTINGS), {}), record = readJson(path.join(project, RECORD), {sets: {}}).sets?.[plan.set];
  const present = plan.entries.filter(e => (settings.hooks?.[e.event] || []).some(g => (g.matcher || undefined) === e.matcher && (g.hooks || []).some(h => h.command === e.command)));
  const base = {set: plan.set, layer, package: plan.package, version: plan.version, entries: plan.entries.length, present: present.length};
  if (!record && present.length === 0) return {...base, state: 'absent', warnings: [`The ${plan.set} hooks are not registered; run cadence-gardener hooks install to see them and agree.`]};
  const warnings = [];
  if (present.length < plan.entries.length) warnings.push(`${plan.entries.length - present.length} of ${plan.entries.length} ${plan.set} hook entries are missing from ${SETTINGS}; run cadence-gardener hooks install.`);
  const changed = record ? Object.entries(plan.files).filter(([s, h]) => record.files?.[s] && record.files[s] !== h && record.version === plan.version).map(([s]) => s) : [];
  if (changed.length) warnings.push(`${changed.join(', ')} changed since registration without a version change; reinstall ${plan.package} (npm ci) and run cadence-gardener hooks install.`);
  const stale = record && record.version !== plan.version;
  // The registered onFailure must match the garden's setting, in both directions.
  const registered = e => (settings.hooks?.[e.event] || []).filter(g => (g.matcher || undefined) === e.matcher).flatMap(g => g.hooks || []).find(h => h.command === e.command);
  const failure = present.filter(e => registered(e)?.onFailure !== e.onFailure).map(e => e.id);
  if (failure.length) warnings.push(`${failure.join(', ')}: what happens when the hook gives no answer differs from hookFailure in ${HOOK_CONFIG}; run cadence-gardener hooks install.`);
  if (stale) warnings.push(`The ${plan.set} hooks were registered for ${record.version}; ${plan.version} is installed. Run cadence-gardener hooks install to review and register the current set.`);
  if (!record) warnings.push(`The ${plan.set} hooks are in ${SETTINGS} but not recorded in ${RECORD}; run cadence-gardener hooks install.`);
  const state = changed.length ? 'tampered' : present.length < plan.entries.length ? 'partial' : stale || !record || failure.length ? 'stale' : 'ok';
  return {...base, state, ...(warnings.length ? {warnings} : {})};
}

const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Called after the owner's consent, with the sets it belongs to. Other keys are left as they are.
export function setHookConfig({project, layer, key, value}) {
  const configFile = path.join(project, HOOK_CONFIG), recordFile = path.join(project, RECORD);
  const config = readJson(configFile, {});
  config[key] = {...value, layer};
  writeJson(configFile, config);
  const record = readJson(recordFile, {sets: {}});
  (record.config ||= {})[key] = {layer, sha: digest(config[key]), setAt: new Date().toISOString()};
  writeJson(recordFile, record);
  return {state: 'set', key, layer, writes: [HOOK_CONFIG, RECORD]};
}

// Doctor view of one key: ok | absent | other-layer (another layer owns it now) | changed | stale.
export function checkHookConfig({project, layer, key, value}) {
  const current = readJson(path.join(project, HOOK_CONFIG), {})[key];
  const recorded = readJson(path.join(project, RECORD), {sets: {}}).config?.[key];
  const base = {key, layer, owner: current?.layer ?? null};
  if (!current) return {...base, state: 'absent', warnings: [`No ${key} is registered for the hooks; run cadence-gardener hooks install.`]};
  if (current.layer !== layer) return {...base, state: 'other-layer'};
  if (recorded && recorded.sha !== digest(current)) return {...base, state: 'changed', warnings: [`${HOOK_CONFIG} ${key} was edited since registration; run cadence-gardener hooks install to restore it.`]};
  if (digest(current) !== digest({...value, layer})) return {...base, state: 'stale', warnings: [`The registered ${key} differs from this version's; run cadence-gardener hooks install.`]};
  return {...base, state: 'ok'};
}
