// Host hook sets: a small installer API a Gardener layer calls for the hook sets of its own
// package family. It names no package: the caller passes the package directory, whose
// `hooks/hooks.json` declares the set ({set, hooks: [{id, event, matcher?, if?, script, timeout?}]}).
//
//   planHookSet    what would be registered in .claude/settings.json, exactly;
//   installHookSet register with the garden owner's consent (yes); without it, return the plan
//                  as `consent-required`, or `consent-parked` in an unattended run (park callback);
//   checkHookSet   doctor: present, intact (entries and script hashes) and current (version);
//   removeHookSet  take a set's entries out again;
//   installHookSets / removeHookSets  the same for several packages at once: the settings are written once;
//   checkWatch     doctor: the entry that says when the hooks cannot run (lib/hook-start.mjs);
//   setHookConfig / checkHookConfig  a layer's setting for the hooks (such as the top assistant's
//                  identity) under one key of .cadence/hooks/config.json; the last layer to set a
//                  key owns it, and the record says which.
// `form` is how the hooks start (lib/hook-start.mjs): 'exec' or 'shell'; without it, the form that the
// garden's record names, or else 'shell'.
// Whose an entry is: ours is an entry that this installer writes. Its event, matcher, filter and start (in either
// form) are those of the package's set, or of the record of what was installed before; so entries of an older
// version are found by the record. Everything else in .claude/settings.json stays. An entry that starts a script
// of ours in another way cannot be told for certain: it stays too, and the answer names it.
// Records: .cadence/hooks/installed.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {asShell,formOf,isWatch,startOf,startsFrom,watchEntry} from './hook-start.mjs';

export const SETTINGS = '.claude/settings.json';
export const RECORD = '.cadence/hooks/installed.json';
export const HOOK_CONFIG = '.cadence/hooks/config.json';
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const rel = (root, p) => path.relative(root, p).split(path.sep).join('/');
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw Error(`${file}: ${e.message}`); } };
// Beside the old file, then renamed: a stop halfway leaves the old file or the new one.
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  let target = file, mode; try { target = fs.realpathSync(file); mode = fs.statSync(target).mode; } catch { /* new file */ }
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', {flag: 'wx', ...(mode ? {mode} : {})});
    for (let left = 20; ; left--) try { fs.renameSync(temporary, target); return; } catch (e) { if (!left || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); }
  } catch (e) { fs.rmSync(temporary, {force: true}); throw e; }
};
const isObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const readSettings = project => {
  const file = path.join(project, SETTINGS), settings = readJson(file, {});
  if (!isObject(settings) || (settings.hooks !== undefined && !isObject(settings.hooks))) throw Error(`${file} does not have the form of a settings file`);
  return settings;
};
export const readRecord = project => {
  const record = readJson(path.join(project, RECORD), {});
  if (!isObject(record)) throw Error(`${path.join(project, RECORD)} is not a record of hook sets`);
  return {...record, sets: record.sets || {}};
};
// Every file that an install or a remove writes can be read; an error here comes before the first write.
export const readable = project => { readSettings(project); readRecord(project); readJson(path.join(project, HOOK_CONFIG), {}); };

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
const start = (form, root, script, garden) => startOf(form, rel(root, script), garden && path.resolve(garden) !== path.resolve(root) ? rel(root, garden) || '.' : null);

export function planHookSet({project, packageDir, layer, garden = null, form = null}) {
  const set = readHookSet(packageDir);
  if (!set) return null;
  const written = form || readRecord(project).form?.written || 'shell';
  const entries = set.hooks.map(h => ({id: h.id || null, event: h.event, ...(h.matcher ? {matcher: h.matcher} : {}), ...(h.if ? {if: h.if} : {}), ...start(written, project, path.join(packageDir, h.script), garden), timeout: h.timeout || 10}));
  const files = Object.fromEntries([...new Set(set.hooks.map(h => h.script))].map(s => [s, sha(path.join(packageDir, s))]));
  return {set: set.set, layer, package: set.package, version: set.version, description: set.description || null, settings: SETTINGS, form: written, entries, files, scriptsDir: rel(project, path.join(packageDir, 'hooks'))};
}

// One text for an entry, the same for both forms; without `whole`, the time limit and added fields are left out.
const text = ({event, matcher, if: filter, command, args, timeout, id, type, ...more}, whole = true) => JSON.stringify([event, matcher || null, filter || null, asShell({command, args}), ...(whole ? [timeout ?? null, more] : [])]);
const entriesOf = settings => Object.entries(settings.hooks || {}).flatMap(([event, groups]) => (Array.isArray(groups) ? groups : []).flatMap(g => (Array.isArray(g?.hooks) ? g.hooks : []).map(h => ({...h, event, ...(g.matcher ? {matcher: g.matcher} : {})}))));
// What this installer wrote, or would write: a test for one entry of the settings.
const writtenHere = entries => { const known = new Set(entries.map(e => text(e, false))); return e => e.type === 'command' && known.has(text(e, false)); };
const ownOf = (plan, recorded) => writtenHere([...plan.entries, ...(recorded?.entries || [])]);

// The settings without these entries. Groups and events that held none of them stay as they are.
function without(settings, isOurs) {
  const out = {...settings, hooks: {...(settings.hooks || {})}};
  for (const [event, groups] of Object.entries(out.hooks)) {
    if (!Array.isArray(groups)) continue;
    const kept = groups.flatMap(g => {
      if (!Array.isArray(g?.hooks)) return [g];
      const hooks = g.hooks.filter(h => !isOurs({...h, event, matcher: g.matcher}));
      return hooks.length === g.hooks.length ? [g] : hooks.length ? [{...g, hooks}] : [];
    });
    if (kept.length) out.hooks[event] = kept; else if (groups.length) delete out.hooks[event];
  }
  return out;
}
const add = (settings, e) => { (settings.hooks[e.event] ||= []).push({...(e.matcher ? {matcher: e.matcher} : {}), hooks: [{type: 'command', ...(e.if ? {if: e.if} : {}), command: e.command, ...(e.args ? {args: e.args} : {}), timeout: e.timeout}]}); };

// The entry that says when the hooks cannot run: one for the whole project, for the folders of all its
// sets. The shell form that a person chose is the form of older versions, which do not know this entry.
const watchFor = folders => folders.length ? watchEntry([...folders].sort()) : null;
const foldersOf = record => Object.values(record.sets).map(s => s.scriptsDir).filter(Boolean);
const watchOf = record => record.form?.chosen ? null : watchFor(foldersOf(record));
// Ours by its text: the one in the record, or the one for the folders that are registered or planned.
const ownWatch = (record, plans) => writtenHere([record.watch && {event: 'SessionStart', command: record.watch}, watchFor(foldersOf(record)), watchFor(plans.map(p => p.scriptsDir))].filter(Boolean));

// Entries of the set whose time limit or other fields are neither the plan's nor the record's: changed by hand.
function handChanged(own, plan, recorded) {
  const all = [...plan.entries, ...(recorded?.entries || [])], known = new Set(all.map(e => text(e)));
  return own.filter(e => !known.has(text(e))).map(e => ({id: all.find(p => text(p, false) === text(e, false))?.id ?? null, ...e}));
}
const named = e => `${e.id || asShell(e)} (${e.event}, time limit ${e.timeout ?? 'none'})`;
const unsureText = (list, set) => `Not certain to be written by hooks install, so they stay in ${SETTINGS}, beside the ${set} hooks: ${list.map(e => `${asShell(e)} (${e.event}${e.matcher ? `, ${e.matcher}` : ''})`).join('; ')}. Take them out by hand if nobody needs them.`;

// One project folder: what is there, whose it is, and what stays although it starts a script of ours.
function survey({project, packageDirs, layer, garden, form}) {
  const settings = readSettings(project), record = readRecord(project), entries = entriesOf(settings);
  const sets = packageDirs.map(packageDir => {
    const plan = planHookSet({project, packageDir, layer, garden, form});
    if (!plan) return {packageDir, plan};
    const recorded = record.sets[plan.set], isOwn = ownOf(plan, recorded), own = entries.filter(isOwn);
    return {packageDir, plan, isOwn, own, changed: handChanged(own, plan, recorded), unsure: entries.filter(e => !isOwn(e) && startsFrom(e, plan.scriptsDir))};
  });
  const planned = sets.filter(s => s.plan), isOwnWatch = ownWatch(record, planned.map(s => s.plan));
  // An entry with the mark of the one for the whole project, but another text, is named with the first set.
  if (planned.length) planned[0].unsure.push(...entries.filter(e => isWatch(e) && !isOwnWatch(e)));
  return {settings, record, sets, rest: () => without(settings, e => isOwnWatch(e) || planned.some(s => s.isOwn(e)))};
}
const extras = ({changed, unsure, plan}) => ({...(changed.length ? {changed} : {}), ...(unsure.length ? {kept: unsure, warnings: [unsureText(unsure, plan.set)]} : {})});
const extraText = ({changed, unsure, plan}, after = '') => (changed.length ? ` Changed by hand since${after}: ${changed.map(named).join('; ')}.` : '') + (unsure.length ? ` ${unsureText(unsure, plan.set)}` : '');
// The settings first, once and whole; then the record. After a stop between them the old record still
// names every entry that the next call has to find.
function save(project, settings, record) {
  const watch = watchOf(record);
  if (watch) { add(settings, watch); record.watch = watch.command; } else delete record.watch;
  writeJson(path.join(project, SETTINGS), settings);
  writeJson(path.join(project, RECORD), record);
}

export function installHookSets({project, packageDirs, layer, yes = false, unattended = null, park = null, garden = null, form = null, start: how = null, note = ''}) {
  const {record, sets, rest} = survey({project, packageDirs, layer, garden, form});
  if (yes && sets.some(s => s.plan)) {
    const settings = rest();
    if (how) record.form = {written: how.form, ...(how.chosen ? {chosen: true} : {}), ...(how.hostVersion ? {hostVersion: how.hostVersion, from: how.from} : {}), note: how.note};
    for (const {plan} of sets) if (plan) {
      for (const e of plan.entries) add(settings, e);
      record.sets[plan.set] = {layer, package: plan.package, version: plan.version, scriptsDir: plan.scriptsDir, files: plan.files, entries: plan.entries, installedAt: new Date().toISOString()};
    }
    save(project, settings, record);
  }
  const first = sets.find(s => s.plan); // `note`: what the caller changes with the sets, in the first question
  return sets.map(s => {
    const {plan} = s;
    if (!plan) return {state: 'none', layer, packageDir: rel(project, s.packageDir)};
    if (yes) return {state: 'installed', plan, ...extras(s), writes: [SETTINGS, RECORD]};
    const other = s.own.filter(e => formOf(e) !== plan.form).length;
    const message = `Register ${plan.entries.length} Claude Code hooks of ${plan.package} ${plan.version} (${plan.description || plan.set}) in ${SETTINGS}? They run on every session in this garden.`
      + (other ? ` ${other} entries that are there change the way they start: ${plan.form === 'exec' ? 'the host starts node itself instead of through a shell' : 'through a shell again'}.` : '')
      + extraText(s, ', and written again as shown') + (note && s === first ? ` ${note}` : '');
    if (unattended?.active && typeof park === 'function') {
      const parked = park({question: message, item: `${plan.package}@${plan.version} hooks`, owner: 'user', options: ['register', 'do not register'], source: 'hooks'});
      return {state: 'consent-parked', asked: false, plan, parked: parked?.entry ?? null, writes: parked?.writes ?? []};
    }
    return {state: 'consent-required', message, plan, ...extras(s), consent: `re-run with --yes to register exactly these entries`};
  });
}
export const installHookSet = ({packageDir, ...options}) => installHookSets({...options, packageDirs: [packageDir]})[0];

export function removeHookSets({project, packageDirs, layer, yes = false, garden = null}) {
  const {record, sets, rest} = survey({project, packageDirs, layer, garden});
  if (yes && sets.some(s => s.plan)) {
    const settings = rest();
    for (const {plan} of sets) if (plan) delete record.sets[plan.set];
    if (fs.existsSync(path.join(project, SETTINGS))) save(project, settings, record); else writeJson(path.join(project, RECORD), record);
  }
  return sets.map(s => !s.plan ? {state: 'none'} : yes ? {state: 'removed', set: s.plan.set, ...extras(s), writes: [SETTINGS, RECORD]}
    : {state: 'consent-required', message: `Remove the ${s.plan.set} hooks from ${SETTINGS}?` + extraText(s), plan: s.plan, ...extras(s)});
}
export const removeHookSet = ({packageDir, ...options}) => removeHookSets({...options, packageDirs: [packageDir]})[0];

// Doctor view of one set: state ok | absent | partial | tampered | twice | changed | other-form | stale | unsure, with
// warnings. The whole entry is compared. Entries in the other form still work and are never called missing.
// twice: a hook stands there more than once, in whichever form. unsure: an entry starts a script of the set, but
// not as this installer writes it.
export function checkHookSet({project, packageDir, layer, garden = null, install = INSTALL, form = null}) {
  let plan;
  try { plan = planHookSet({project, packageDir, layer, garden, form}); } catch (e) { return {layer, state: 'invalid', warnings: [e.message]}; }
  if (!plan) return null;
  const entries = entriesOf(readSettings(project)), record = readRecord(project).sets[plan.set], isOwn = ownOf(plan, record), own = entries.filter(isOwn);
  const unsure = entries.filter(e => !isOwn(e) && startsFrom(e, plan.scriptsDir)), more = unsure.length ? [unsureText(unsure, plan.set)] : [];
  const found = new Map(plan.entries.map(e => { const same = own.filter(h => text(h, false) === text(e, false)), whole = same.filter(h => text(h) === text(e)); return [e, whole.some(h => formOf(h) === plan.form) ? 'ok' : whole.length ? 'other-form' : same.length ? 'changed' : 'missing']; }));
  const having = state => plan.entries.filter(e => found.get(e) === state).map(e => e.id || e.event), present = plan.entries.filter(e => found.get(e) !== 'missing');
  const base = {set: plan.set, layer, package: plan.package, version: plan.version, entries: plan.entries.length, present: present.length};
  if (!record && present.length === 0) return {...base, state: 'absent', warnings: [`The ${plan.set} hooks are not registered; run ${install} to see them and agree.`, ...more]};
  const twice = plan.entries.filter(e => own.filter(h => text(h, false) === text(e, false)).length > 1).map(e => e.id || e.event);
  const warnings = [];
  const missing = having('missing'), byHand = having('changed'), otherForm = having('other-form');
  if (missing.length) warnings.push(`${missing.length} of ${plan.entries.length} ${plan.set} hook entries are missing from ${SETTINGS} (${missing.join(', ')}); run ${install}.`);
  if (twice.length) warnings.push(`${twice.length} of ${plan.entries.length} ${plan.set} hook entries stand more than once in ${SETTINGS} (${twice.join(', ')}), so these checks run more than once; run ${install}.`);
  if (byHand.length) warnings.push(`${byHand.length} of ${plan.entries.length} ${plan.set} hook entries were changed in ${SETTINGS} (${byHand.join(', ')}); run ${install} to see the registered form and restore it.`);
  if (otherForm.length) warnings.push(plan.form === 'exec'
    ? `${otherForm.length} of ${plan.entries.length} ${plan.set} hook entries have the older form, which starts them through a shell. They still work; run ${install} to renew them.`
    : `${otherForm.length} of ${plan.entries.length} ${plan.set} hook entries start directly, but the shell form is registered; run ${install} to write it.`);
  const changed = record ? Object.entries(plan.files).filter(([s, h]) => record.files?.[s] && record.files[s] !== h && record.version === plan.version).map(([s]) => s) : [];
  if (changed.length) warnings.push(`${changed.join(', ')} changed since registration without a version change; reinstall ${plan.package} (npm ci) and run ${install}.`);
  const stale = record && record.version !== plan.version;
  if (stale) warnings.push(`The ${plan.set} hooks were registered for ${record.version}; ${plan.version} is installed. Run ${install} to review and register the current set.`);
  if (!record) warnings.push(`The ${plan.set} hooks are in ${SETTINGS} but not recorded in ${RECORD}; run ${install}.`);
  warnings.push(...more);
  const state = changed.length ? 'tampered' : present.length < plan.entries.length ? 'partial' : twice.length ? 'twice' : byHand.length ? 'changed' : otherForm.length ? 'other-form' : stale || !record ? 'stale' : unsure.length ? 'unsure' : 'ok';
  return {...base, state, ...(missing.length ? {missing} : {}), ...(twice.length ? {twice} : {}), ...(warnings.length ? {warnings} : {})};
}

// Doctor view of the entry that says when the hooks cannot run: ok | none (nothing registered, or the chosen
// shell form) | missing | twice (another one with its mark is there). A garden whose hooks come from an older version gets it with its next install.
export function checkWatch({project, install = INSTALL}) {
  const record = readRecord(project), watch = record.form ? watchOf(record) : null;
  if (!watch) return {state: 'none'};
  const there = (readSettings(project).hooks?.[watch.event] || []).filter(g => !g.matcher).flatMap(g => g.hooks || []).filter(isWatch);
  const same = there.filter(h => h.command === watch.command).length;
  if (same && there.length === 1) return {state: 'ok'};
  if (same) return {state: 'twice', warnings: [`The entry that says when the hooks cannot run stands more than once in ${SETTINGS}. ${same > 1 ? `Run ${install}.` : 'The other one is not as hooks install writes it, so it stays; take it out by hand.'}`]};
  return {state: 'missing', warnings: [`The entry that says when the hooks cannot run is missing from ${SETTINGS}, or is not the registered one; run ${install}.`]};
}

// The command a warning names; a layer passes the form its garden runs it in.
const INSTALL = 'cadence-gardener hooks install';

const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Called after the owner's consent, with the sets it belongs to. Other keys are left as they are.
export function setHookConfig({project, layer, key, value}) {
  const configFile = path.join(project, HOOK_CONFIG), recordFile = path.join(project, RECORD);
  const config = readJson(configFile, {});
  config[key] = {...value, layer};
  writeJson(configFile, config);
  const record = readRecord(project);
  (record.config ||= {})[key] = {layer, sha: digest(config[key]), setAt: new Date().toISOString()};
  writeJson(recordFile, record);
  return {state: 'set', key, layer, writes: [HOOK_CONFIG, RECORD]};
}

// Doctor view of one key: ok | absent | other-layer (another layer owns it now) | changed | stale.
export function checkHookConfig({project, layer, key, value, install = INSTALL}) {
  const current = readJson(path.join(project, HOOK_CONFIG), {})[key];
  const recorded = readRecord(project).config?.[key];
  const base = {key, layer, owner: current?.layer ?? null};
  if (!current) return {...base, state: 'absent', warnings: [`No ${key} is registered for the hooks; run ${install}.`]};
  if (current.layer !== layer) return {...base, state: 'other-layer'};
  if (recorded && recorded.sha !== digest(current)) return {...base, state: 'changed', warnings: [`${HOOK_CONFIG} ${key} was edited since registration; run ${install} to restore it.`]};
  if (digest(current) !== digest({...value, layer})) return {...base, state: 'stale', warnings: [`The registered ${key} differs from this version's; run ${install}.`]};
  return {...base, state: 'ok'};
}
