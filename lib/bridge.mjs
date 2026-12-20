// Migration bridge: moves a garden from an earlier Gardener to the @cadence-garden
// packages. Phases, each re-runnable:
//   preflight (read only) -> export -> install -> handoff -> confirm -> archive.
// export copies the garden's full state to a local backup and writes the handoff
// manifest; install adds @cadence-garden/gardener, and the successor each dependent names
// in its own bridge data, next to the old packages; handoff copies
// Assistant Base-authored custom assistants into the protected .cadence/custom/ folder;
// confirm runs the new Gardener's own commands against the handoff; archive removes the
// old packages only after a passing confirmation. Any failure before the archive is
// complete restores package.json, package-lock.json and the dependency tree and removes
// what this run created, so the garden is left as it was and the bridge can run again.
// The Gardener names no dependent. A package that builds on it (a dependent) supplies its
// own bridge data (contract: bootstrap/references/bridge.md); a declared dependent without
// valid data blocks the run before anything changes.
// Roles without `authored` metadata need the owner's recorded decision, migrate or archive,
// before the run starts (see unauthoredRoleStatus); none is ever assumed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import semver from 'semver';
import {metadata} from './files.mjs';
import {loadSkills} from './registry.mjs';
import {parseRegistryYaml} from './assignment.mjs';
import {readSetting, createModeSettingIfAbsent, DEFAULT_MODE, SETTINGS as MODE_SETTING} from './modes.mjs';
import {output as guardedOutput, BRIDGE_MOVE} from './files.mjs';

export const NEW_GARDENER = '@cadence-garden/gardener';
export const NEW_BASE = '@cadence-garden/assistant-base';
export const OLD_GARDENER = metadata.name;
export const ASSISTANT_BASE = '@cadence-garden/assistant-base';
// The Assistant Base release installed for custom assistants is the Gardener's own Assistant Base, never a
// built-in pin: the version the Gardener's module resolution finds, else the spec its
// package.json declares. Neither available: fail closed, nothing is guessed.
export function gardenerAssistantBase({load = createRequire(import.meta.url), meta = metadata} = {}) {
  let resolved = null;
  try { resolved = load(`${ASSISTANT_BASE}/package.json`)?.version ?? null; } catch {}
  if (typeof resolved === 'string' && semver.valid(resolved)) return {version: resolved, source: 'resolved'};
  const declared = meta?.dependencies?.[ASSISTANT_BASE];
  if (typeof declared === 'string' && semver.validRange(declared)) return {version: declared, source: 'declared'};
  throw Error(`Custom assistants need the Gardener's own ${ASSISTANT_BASE}, but ${meta?.name ?? 'the Gardener'} neither resolves an installed copy nor declares a valid version for it; reinstall the Gardener, then run the bridge again. No Assistant Base version is guessed.`);
}
export const STATE_DIR = '.cadence/bridge';
// Bridge data a dependent ships: package.json "cadence": {"bridge": {...}} or payload/bridge.json.
export const BRIDGE_DATA_SCHEMA = 'cadence-bridge-data-v1';
export const BRIDGE_DATA_FILE = 'payload/bridge.json';
const BRIDGE_DATA_KEYS = ['schema', 'successor', 'spec', 'plant', 'note'];
const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const NPM_SPEC = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
export const BACKUP_DIR = '.local/cadence-bridge';
export const CUSTOM_ROOT = '.cadence/custom';
export const ARCHIVE_DIR = '.cadence/archive/legacy-gardener';
// Publisher's garden-owned bindings. Protected like .cadence/custom: the bridge only adds
// a binding id that does not exist yet and never overwrites a file here.
export const PUBLISHER_ROOT = '.cadence/publisher';
export const BINDINGS_DIR = PUBLISHER_ROOT + '/bindings';
const PHASES = ['preflight', 'export', 'install', 'handoff', 'confirm', 'archive'];
// The garden's state: everything the bridge exports and later proves unchanged.
const STATE_ROOTS = ['.cadence', '.local/gardener', '.local/garden-plan', 'agents', 'skills', 'docs/project-knowledge', '.claude/skills', '.agents/skills', 'AGENTS.md', 'CLAUDE.md', 'package.json', 'package-lock.json'];
const SKIP = new Set(['node_modules', '.git']);
const OLD_SCRIPT = `node node_modules/${OLD_GARDENER}/bin/cadence-gardener.mjs`;
const NEW_SCRIPT = `node node_modules/${NEW_GARDENER}/bin/cadence-gardener.mjs`;

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const posix = p => p.split(path.sep).join('/');
const abs = (root, rel) => path.join(root, ...rel.split('/'));
const exists = file => { try { fs.lstatSync(file); return true; } catch { return false; } };
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); };
const now = () => new Date().toISOString();
const isStateExcluded = rel => rel === STATE_DIR || rel.startsWith(STATE_DIR + '/') || rel.startsWith(ARCHIVE_DIR + '/');
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Rewrite a path only where it starts (line start, whitespace, bracket, quote or ./),
// never inside a longer path such as one already under .cadence/custom.
export const relinkText = (text, pairs) => pairs.reduce((t, [from, to]) => t.replace(new RegExp(`(^|[\\s("'\\[<]|\\./)${escapeRe(from)}/`, 'g'), (m, lead) => `${lead}${to}/`), text);

function walk(root, rel, out) {
  const file = abs(root, rel);
  let s; try { s = fs.lstatSync(file); } catch { return out; }
  if (s.isSymbolicLink()) return out;
  if (s.isDirectory()) {
    for (const name of fs.readdirSync(file).sort()) if (!SKIP.has(name)) walk(root, rel + '/' + name, out);
  } else if (s.isFile() && !isStateExcluded(rel)) out.push(rel);
  return out;
}
const stateFiles = root => [...new Set(STATE_ROOTS.flatMap(r => walk(root, r, [])))].sort();

function packageInfo(root, name) {
  const pkg = readJson(abs(root, 'package.json'));
  const declared = pkg.dependencies?.[name] ?? pkg.devDependencies?.[name] ?? null;
  let installed = null; try { installed = readJson(path.join(root, 'node_modules', ...name.split('/'), 'package.json')).version; } catch {}
  return {declared, installed};
}

const installedManifest = (root, name) => { try { return readJson(path.join(root, 'node_modules', ...name.split('/'), 'package.json')); } catch { return null; } };
const buildsOnGardener = m => [m?.dependencies, m?.peerDependencies, m?.optionalDependencies].some(d => d && typeof d === 'object' && d[OLD_GARDENER] !== undefined);

// Checks one dependent's bridge data against the contract. Returns the normalized data
// or the problems; anything unknown is a problem, so nothing is guessed.
export function validateBridgeData(name, data) {
  const problems = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {problems: ['bridge data must be an object']};
  if (data.schema !== BRIDGE_DATA_SCHEMA) problems.push(`schema must be "${BRIDGE_DATA_SCHEMA}"`);
  for (const key of Object.keys(data)) if (!BRIDGE_DATA_KEYS.includes(key)) problems.push(`unknown key "${key}"`);
  if (!('successor' in data)) problems.push('successor is required (a package name, or null when nothing replaces it)');
  else if (data.successor !== null && (typeof data.successor !== 'string' || !NPM_NAME.test(data.successor))) problems.push('successor must be an npm package name or null');
  else if (data.successor === name || data.successor === OLD_GARDENER || data.successor === NEW_GARDENER) problems.push('successor must be a different package than the dependent and the Gardener');
  if (data.spec !== undefined && (typeof data.spec !== 'string' || !NPM_SPEC.test(data.spec))) problems.push('spec must be an exact version');
  if (data.spec !== undefined && data.successor === null) problems.push('spec needs a successor');
  if (data.successor && data.spec === undefined) problems.push('spec is required with a successor: an exact version');
  if (data.plant !== undefined && typeof data.plant !== 'boolean') problems.push('plant must be true or false');
  if (data.plant === true && !data.successor) problems.push('plant: true needs a successor');
  if (data.note !== undefined && typeof data.note !== 'string') problems.push('note must be a string');
  if (problems.length) return {problems};
  return {problems, data: {successor: data.successor, spec: data.successor ? data.spec ?? null : null, plant: data.plant === true, ...(data.note ? {note: data.note} : {})}};
}

// The bridge data an installed dependent supplies, from its manifest or its payload file.
export function readBridgeData(root, name) {
  const dir = path.join(root, 'node_modules', ...name.split('/'));
  const manifest = installedManifest(root, name), fromManifest = manifest?.cadence?.bridge;
  let fromFile; const file = path.join(dir, ...BRIDGE_DATA_FILE.split('/'));
  if (exists(file)) { try { fromFile = readJson(file); } catch { return {source: BRIDGE_DATA_FILE, problems: [`${BRIDGE_DATA_FILE} is not valid JSON`]}; } }
  if (fromManifest === undefined && fromFile === undefined) return {source: null, problems: []};
  if (fromManifest !== undefined && fromFile !== undefined && JSON.stringify(fromManifest) !== JSON.stringify(fromFile)) return {source: 'package.json#cadence.bridge', problems: [`package.json cadence.bridge and ${BRIDGE_DATA_FILE} differ`]};
  const source = fromManifest !== undefined ? 'package.json#cadence.bridge' : BRIDGE_DATA_FILE;
  return {source, ...validateBridgeData(name, fromManifest ?? fromFile)};
}

// Packages in this garden that build on the Gardener, read from the installed garden:
// every top-level installed package whose manifest depends on the Gardener. A declared
// dependent must supply bridge data; one installed only through another dependent goes
// with it.
export function gardenDependents(root) {
  const pkg = readJson(abs(root, 'package.json'));
  const declared = name => pkg.dependencies?.[name] ?? pkg.devDependencies?.[name] ?? null;
  const modules = path.join(root, 'node_modules'), names = [];
  let entries = []; try { entries = fs.readdirSync(modules).sort(); } catch {}
  for (const entry of entries) {
    if (entry.startsWith('.')) continue;
    if (entry.startsWith('@')) { try { for (const sub of fs.readdirSync(path.join(modules, entry)).sort()) names.push(`${entry}/${sub}`); } catch {} }
    else names.push(entry);
  }
  const out = [];
  for (const name of names) {
    if (name === OLD_GARDENER || name === NEW_GARDENER) continue;
    const manifest = installedManifest(root, name);
    if (!manifest || manifest.name !== name || !buildsOnGardener(manifest)) continue;
    const data = readBridgeData(root, name);
    out.push({name, declared: declared(name), installed: manifest.version ?? null, source: data.source, bridge: data.data ?? null, problems: data.problems});
  }
  return out;
}

// Assistant Base-authored assistants in the project: agents/<id>/context-map.json carrying
// authoring provenance. The Base Assistant is never a custom assistant.
function customAssistants(root, base = 'agents') {
  const dir = abs(root, base);
  if (!exists(dir)) return [];
  const found = [];
  for (const id of fs.readdirSync(dir).sort()) {
    const mapFile = path.join(dir, id, 'context-map.json');
    if (id === 'base-assistant' || !exists(mapFile)) continue;
    let map; try { map = readJson(mapFile); } catch { continue; }
    if (!map.authored) continue;
    const files = walk(root, `${base}/${id}`, []).map(rel => ({path: rel.slice(base.length + id.length + 2), sha256: sha(fs.readFileSync(abs(root, rel)))}));
    found.push({id, from: `${base}/${id}`, to: `${CUSTOM_ROOT}/agents/${id}`, extends: map.authored.extends ? {id: map.authored.extends.id, revision: map.authored.extends.revision ?? null} : null, files});
  }
  return found;
}

// Roles without authoring provenance: agents/<id>/context-map.json with no `authored` key
// (hand-made roles from before Assistant Base role-create), or a map that does not parse. The
// bridge never classifies them itself: the owner records one decision per role in
// ROLE_DECISIONS_FILE, and the preflight blocks while any role is undecided.
//   migrate: the role stays in place and is marked for re-authoring as an Assistant Base-authored
//            role; the doctor warns until it is authored.
//   archive: the archive phase moves it to ARCHIVE_DIR/agents/<id> (recoverable, never
//            deleted); a failed run moves it back.
export const ROLE_DECISIONS_FILE = STATE_DIR + '/role-decisions.json';
export const ROLE_DECISIONS_SCHEMA = 'cadence-bridge-role-decisions-v1';
export const ROLE_DECISIONS = Object.freeze(['migrate', 'archive']);
export const roleArchivePath = id => `${ARCHIVE_DIR}/agents/${id}`;

export function unauthoredRoles(root) {
  const dir = abs(root, 'agents');
  if (!exists(dir)) return [];
  const found = [];
  for (const id of fs.readdirSync(dir).sort()) {
    const mapFile = path.join(dir, id, 'context-map.json');
    if (id === 'base-assistant' || !exists(mapFile)) continue;
    let map = null; try { map = readJson(mapFile); } catch {}
    if (map && typeof map === 'object' && map.authored) continue;
    found.push({id, from: `agents/${id}`, ...(map && typeof map === 'object' ? {} : {unreadable: true})});
  }
  return found;
}

// The owner's recorded decisions: {"schema": ROLE_DECISIONS_SCHEMA, "roles": {"<id>": "migrate" | "archive"}}.
export function readRoleDecisions(root) {
  const file = abs(root, ROLE_DECISIONS_FILE);
  if (!exists(file)) return {present: false, roles: {}, problems: []};
  let data; try { data = readJson(file); } catch { return {present: true, roles: {}, problems: [`${ROLE_DECISIONS_FILE} is not valid JSON.`]}; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {present: true, roles: {}, problems: [`${ROLE_DECISIONS_FILE} must be an object.`]};
  const problems = [], roles = {};
  if (data.schema !== ROLE_DECISIONS_SCHEMA) problems.push(`${ROLE_DECISIONS_FILE}: schema must be "${ROLE_DECISIONS_SCHEMA}".`);
  for (const key of Object.keys(data)) if (!['schema', 'roles'].includes(key)) problems.push(`${ROLE_DECISIONS_FILE}: unknown key "${key}".`);
  if (!data.roles || typeof data.roles !== 'object' || Array.isArray(data.roles)) problems.push(`${ROLE_DECISIONS_FILE}: roles must map each role id to "migrate" or "archive".`);
  else for (const [id, decision] of Object.entries(data.roles)) {
    if (ROLE_DECISIONS.includes(decision)) roles[id] = decision;
    else problems.push(`${ROLE_DECISIONS_FILE}: the decision for ${id} must be "migrate" or "archive", not ${JSON.stringify(decision)}.`);
  }
  return {present: true, roles, problems};
}

// Every role without `authored` with its decision (null when undecided), and the problems
// of the decisions file. A decision is resolved, not stale, once its role is authored
// (migrate) or sits in the archive area (archive); any other decision for a role that is
// not here is a problem, so a typo never passes for a decision.
export function unauthoredRoleStatus(root) {
  const roles = unauthoredRoles(root), recorded = readRoleDecisions(root), problems = [...recorded.problems];
  const here = new Set(roles.map(r => r.id)), authored = new Set(customAssistants(root).map(a => a.id));
  for (const [id, decision] of Object.entries(recorded.roles)) {
    if (here.has(id)) continue;
    if (decision === 'migrate' && authored.has(id)) continue;
    if (decision === 'archive' && !exists(abs(root, `agents/${id}`)) && exists(abs(root, roleArchivePath(id)))) continue;
    problems.push(`${ROLE_DECISIONS_FILE} decides ${JSON.stringify(id)} (${decision}), which is not a role without authored metadata in agents/; correct or remove that entry.`);
  }
  return {file: ROLE_DECISIONS_FILE, roles: roles.map(r => ({...r, decision: recorded.roles[r.id] ?? null})), problems};
}

// The garden's rule and instruction files: AGENTS.md, CLAUDE.md and every project
// addition package.json cadence.projectAdditions loads. Returns each link to one of the
// given roles (a path that starts with agents/<id>), by file and line; an addition whose
// own path is inside the role counts as a link from package.json.
export function roleLinks(root, roles, cadence = null) {
  if (!roles.length) return [];
  const additions = Array.isArray(cadence?.projectAdditions) ? cadence.projectAdditions.filter(x => typeof x?.path === 'string') : [];
  const files = [...new Set(['AGENTS.md', 'CLAUDE.md', ...additions.map(x => x.path.replace(/^\.\//, ''))])];
  const found = [];
  const pattern = r => new RegExp(`(^|[\\s("'\\[<]|\\./)${escapeRe(r.from)}(?=$|[/\\s)"'\\]>#])`);
  for (const r of roles) for (const x of additions) if (pattern(r).test(x.path)) found.push({role: r.id, file: 'package.json', line: null, text: `cadence.projectAdditions ${x.path}`});
  for (const file of files) {
    const target = abs(root, file);
    let text; try { if (!fs.statSync(target).isFile()) continue; text = fs.readFileSync(target, 'utf8'); } catch { continue; }
    text.split(/\r?\n/).forEach((line, i) => { for (const r of roles) if (pattern(r).test(line)) found.push({role: r.id, file, line: i + 1, text: line.trim().slice(0, 120)}); });
  }
  return found;
}

// Pending-regeneration record: a migrate role's open follow-up, written by the bridge in a
// neutral garden path that outlives the bridge and the Gardener swap, so the next Gardener
// reads it. Any Gardener's doctor warns for each listed role until it is authored; a
// writer drops entries whose role is authored and merges, never clobbers.
export const PENDING_FILE = '.cadence/pending/role-regeneration.json';
export const PENDING_SCHEMA = 'cadence-role-regeneration-pending-v1';
export const PENDING_ACTION = 're-author with Assistant Base role-create from its source issue';
const authoredMap = file => { try { const m = readJson(file); return Boolean(m && typeof m === 'object' && m.authored); } catch { return false; } };
// A role counts as authored where the garden keeps it: agents/<id>/ or the custom area.
export const roleAuthored = (root, id) => [`agents/${id}`, `${CUSTOM_ROOT}/agents/${id}`].some(dir => authoredMap(abs(root, `${dir}/context-map.json`)));

export function readPendingRegeneration(root) {
  const file = abs(root, PENDING_FILE);
  if (!exists(file)) return {present: false, roles: [], problems: []};
  let data; try { data = readJson(file); } catch { return {present: true, roles: [], problems: [`${PENDING_FILE} is not valid JSON.`]}; }
  const valid = data && typeof data === 'object' && !Array.isArray(data) && data.schema === PENDING_SCHEMA && Array.isArray(data.roles) && data.roles.every(r => r && typeof r === 'object' && typeof r.id === 'string' && r.id);
  return valid ? {present: true, data, roles: data.roles, problems: []} : {present: true, roles: [], problems: [`${PENDING_FILE} is not a ${PENDING_SCHEMA} record (schema and a roles list of entries with an id).`]};
}

// Merges migrate roles into the record: existing entries are kept, a role listed again is
// replaced, and entries whose role is authored are dropped. Returns the written record.
export function writePendingRegeneration(root, roles, at = now()) {
  const current = readPendingRegeneration(root);
  if (current.problems.length) throw Error(current.problems.join(' '));
  const entries = new Map(current.roles.map(r => [r.id, r]));
  for (const r of roles) entries.set(r.id, {id: r.id, path: `${r.from}/`, decided: 'migrate', reason: 'no authored metadata', action: PENDING_ACTION, recordedAt: at});
  const record = {...(current.data || {}), schema: PENDING_SCHEMA, updatedAt: at, roles: [...entries.values()].filter(r => !roleAuthored(root, r.id))};
  writeJson(abs(root, PENDING_FILE), record);
  return record;
}

function projectSkills(root) {
  const skills = [];
  for (const rel of stateFiles(root)) if (/(^|\/)SKILL\.md$/.test(rel) && !rel.startsWith('.cadence/')) skills.push({path: rel, id: rel.split('/').at(-2)});
  return skills;
}

function unfinished(root) {
  const file = abs(root, '.cadence/work-plan.md');
  if (!exists(file)) return {workPlan: null, open: []};
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const open = lines.map((line, i) => ({line: i + 1, text: line.trim().slice(0, 200)})).filter(l => /^[-*] \[ \]/.test(l.text));
  return {workPlan: '.cadence/work-plan.md', open};
}

function baseCopies(root) {
  return stateFiles(root).filter(rel => /(^|\/)base-assistant\/context-map\.json$/.test(rel) && !rel.startsWith(ARCHIVE_DIR + '/')).map(rel => rel.replace(/\/context-map\.json$/, ''));
}

// Carried Publisher bindings: the garden's existing write knowledge (registered repositories
// and boards, deployment provider actions) as binding records, read only and references only.
const CREDENTIAL_KEY = /(^|_)(token|password|passwd|secret|api_?key|private_?key|cookie|credential|bearer|auth|session)s?($|_)/i;
const CREDENTIAL_VALUE = /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|xox[abprs]-|\bsk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ya29\.|bearer\s+\S{20,}|PRIVATE KEY)/i;
const slug = (...parts) => parts.join('-').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '');
const isScalar = v => v !== null && ['string', 'number', 'boolean'].includes(typeof v);
const AUTHORIZATION = {holder: 'user', how: 'the user’s existing signed-in tools'};
const REPOSITORY_OPERATIONS = {create: 'item.create', update: 'item.update', comment: 'comment.add', push: 'branch.push', review: 'change.review', merge: 'change.merge', release: 'release.create'};
const BOARD_OPERATIONS = {link: 'board.add_item', status: 'item.set_status', update: 'item.update'};
// Provider write actions whose intent is obvious; anything else stays behind provider_actions.
const OBVIOUS_INTENTS = {'item.create': 'create', 'item.update': 'update', 'comment.add': 'comment', 'item.set_status': 'status', 'item.link': 'link', 'branch.push': 'push', 'change.review': 'review', 'change.merge': 'merge', 'release.create': 'release', 'evidence.upload': 'upload'};
const READ_ACTION = /\.(get|list|children|parent|diff|view)$|\.feedback\./;

function carried(id, target, method, source, at, tracker = true) {
  return {schema: 'cadence-publisher-binding-v1', id, target, method, format: {markup: 'markdown', media: tracker ? 'inline-upload' : 'link'}, status: 'carried', learned_from: 'migration', authorization: AUTHORIZATION, evidence: [{at, source}]};
}

export function carriedBindings(root, at = now()) {
  const out = [], seen = new Set();
  const add = b => { if (b.id && !seen.has(b.id)) { seen.add(b.id); out.push(b); } };
  const registryFile = abs(root, '.cadence/projects.yaml');
  if (exists(registryFile)) {
    let registry = {}; try { registry = parseRegistryYaml(fs.readFileSync(registryFile, 'utf8')); } catch {}
    for (const [pid, project] of Object.entries(registry.projects || {})) {
      for (const [key, repo] of Object.entries(project?.repositories || {})) {
        const m = /^https?:\/\/[^/\s]+\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:[/#?].*)?$/i.exec(String(repo?.url || ''));
        if (!m || CREDENTIAL_VALUE.test(repo.url)) continue;
        add(carried(slug('repo', m[1], m[2]), {kind: 'repository', destination: repo.url, description: `${project.name || pid} repository ${key}`},
          {interface: 'cli', operations: REPOSITORY_OPERATIONS, verify: 'item.get', provider_actions: true}, `.cadence/projects.yaml#projects.${pid}.repositories.${key}.url`, at));
      }
      for (const [key, backlog] of Object.entries(project?.backlogs || {})) {
        const m = /^https?:\/\/[^/\s]+\/(?:users|orgs)\/([^/\s]+)\/projects\/(\d+)/i.exec(String(backlog?.board_url || ''));
        if (!m || CREDENTIAL_VALUE.test(backlog.board_url)) continue;
        const fields = Object.fromEntries(Object.entries(backlog).filter(([k, v]) => k !== 'board_url' && isScalar(v) && !CREDENTIAL_KEY.test(k) && !CREDENTIAL_VALUE.test(String(v))).map(([k, v]) => [k, typeof v === "number" ? String(v) : v]));
        add(carried(slug('board', m[1], m[2]), {kind: 'board', destination: backlog.board_url, description: `${project.name || pid} backlog ${key}`, ...(Object.keys(fields).length ? {fields} : {})},
          {interface: 'cli', operations: BOARD_OPERATIONS, verify: 'item.get', provider_actions: true}, `.cadence/projects.yaml#projects.${pid}.backlogs.${key}`, at));
      }
    }
  }
  const deployments = abs(root, '.cadence/deployments');
  if (exists(deployments)) for (const name of fs.readdirSync(deployments).sort()) {
    if (!/\.ya?ml$/.test(name)) continue;
    let doc; try { doc = parseRegistryYaml(fs.readFileSync(path.join(deployments, name), 'utf8')); } catch { continue; }
    const actions = doc?.provider_actions;
    if (!actions || typeof actions !== 'object' || Array.isArray(actions) || !Object.keys(actions).length) continue;
    const stem = name.replace(/\.ya?ml$/, ''), rel = `.cadence/deployments/${name}`;
    const operations = {};
    for (const action of Object.keys(actions)) if (OBVIOUS_INTENTS[action] && !operations[OBVIOUS_INTENTS[action]]) operations[OBVIOUS_INTENTS[action]] = action;
    const verify = 'item.get' in actions ? 'item.get' : Object.keys(actions).find(a => READ_ACTION.test(a)) ?? 'item.get';
    const repo = isScalar(doc.tracker?.repository) && !/[{}]/.test(String(doc.tracker.repository)) ? String(doc.tracker.repository) : null;
    add(carried(slug('deployment', stem), {kind: 'tracker', destination: repo ?? rel, description: `provider actions bound in ${rel}`},
      {interface: 'cli', operations: Object.keys(operations).length ? operations : {create: 'provider_actions'}, verify, provider_actions: true}, `${rel}#provider_actions`, at));
  }
  return out;
}

const existingBindings = root => { try { return fs.readdirSync(abs(root, BINDINGS_DIR)).filter(n => /\.ya?ml$/.test(n)).map(n => n.replace(/\.ya?ml$/, '')).sort(); } catch { return []; } };

// A small YAML emitter for binding records: maps, lists and scalars; strings are quoted.
export function bindingYaml(value, indent = '') {
  const scalar = v => typeof v === 'string' ? JSON.stringify(v) : v === null ? 'null' : String(v);
  const lines = [];
  for (const [k, v] of Object.entries(value)) {
    if (Array.isArray(v)) {
      if (!v.length) { lines.push(`${indent}${k}: []`); continue; }
      lines.push(`${indent}${k}:`);
      for (const item of v) {
        if (item && typeof item === 'object') {
          const [first, ...rest] = bindingYaml(item, indent + '    ').split('\n');
          lines.push(`${indent}  - ${first.trimStart()}`, ...rest);
        } else lines.push(`${indent}  - ${scalar(item)}`);
      }
    } else if (v && typeof v === 'object') {
      if (!Object.keys(v).length) { lines.push(`${indent}${k}: {}`); continue; }
      lines.push(`${indent}${k}:`, bindingYaml(v, indent + '  '));
    } else lines.push(`${indent}${k}: ${scalar(v)}`);
  }
  return lines.join('\n');
}

// Writes each binding whose file does not exist yet. An existing file is never touched:
// the exclusive-create flag makes an overwrite impossible even if a file appears meanwhile.
export function writeCarriedBindings(root, bindings) {
  const written = [], kept = [];
  fs.mkdirSync(abs(root, BINDINGS_DIR), {recursive: true});
  for (const b of bindings) {
    const rel = `${BINDINGS_DIR}/${b.id}.yaml`;
    if (exists(abs(root, rel)) || exists(abs(root, `${BINDINGS_DIR}/${b.id}.yml`))) { kept.push(rel); continue; }
    try { fs.writeFileSync(abs(root, rel), '# Carried by the migration bridge from the garden\'s existing write knowledge.\n' + bindingYaml(b) + '\n', {flag: 'wx'}); written.push(rel); }
    catch (e) { if (e.code === 'EEXIST') kept.push(rel); else throw e; }
  }
  return {written, kept};
}

export function inventory(root) {
  const knownBindings = existingBindings(root);
  const pkg = readJson(abs(root, 'package.json'));
  const files = stateFiles(root).map(rel => ({path: rel, sha256: sha(fs.readFileSync(abs(root, rel)))}));
  const dependents = gardenDependents(root);
  const successors = dependents.filter(d => d.declared && d.bridge?.successor).map(d => d.bridge.successor);
  const installed = Object.fromEntries([...new Set([OLD_GARDENER, ASSISTANT_BASE, NEW_GARDENER, ...dependents.map(d => d.name), ...successors])].map(n => [n, packageInfo(root, n)]));
  const present = n => Boolean(installed[n].declared || installed[n].installed);
  // Declared packages that are not installed cannot be classified as dependents or not.
  const uninstalled = Object.keys({...pkg.dependencies, ...pkg.devDependencies}).filter(n => n !== OLD_GARDENER && !installed[n]?.installed && !installedManifest(root, n));
  return {
    schema: 'cadence-bridge-handoff-v1',
    from: {name: metadata.name, version: metadata.version},
    packages: installed,
    dependents, uninstalled, assistantBase: present(ASSISTANT_BASE),
    gardenPlan: {package: Object.entries(pkg.dependencies ?? {}).find(([name]) => /(?:^|\/)cadence-garden-plan$/.test(name))?.[1] ?? null, files: files.filter(f => /^\.cadence\/(coverage|run-history)\.json$|^\.local\/garden-plan\//.test(f.path)).map(f => f.path)},
    work: unfinished(root),
    config: {cadence: pkg.cadence ?? null, scripts: pkg.scripts ?? null, files: files.filter(f => /^\.cadence\/[^/]+\.(json|ya?ml|md)$/.test(f.path)).map(f => f.path)},
    customAssistants: customAssistants(root),
    alreadyCustom: customAssistants(root, `${CUSTOM_ROOT}/agents`).map(a => a.id),
    ...(({roles, problems}) => ({unauthoredRoles: roles, roleDecisionProblems: problems}))(unauthoredRoleStatus(root)),
    skills: projectSkills(root),
    gardenerSkills: (() => { try { return loadSkills(root).filter(s => s.source === 'project').map(s => s.name).sort(); } catch { return null; } })(),
    baseCopies: baseCopies(root),
    // The Gardener's operating-mode setting; a garden without one gets the default at handoff.
    operatingMode: (s => ({setting: MODE_SETTING, present: s.present, mode: s.mode}))(readSetting(root)),
    publisherBindingsExisting: knownBindings,
    publisherBindings: carriedBindings(root).filter(b => !knownBindings.includes(b.id)),
    files,
  };
}

// The declared dependents whose data the bridge acts on (preflight blocks the others).
const migrating = inv => (inv.dependents || []).filter(d => d.declared && d.bridge);
// The dependent whose successor the new Gardener must select as its Plant: the one the
// garden's cadence.plant names, else the single declared dependent whose data says plant.
function plantDependent(inv) {
  const bound = inv.config?.cadence?.plant;
  const named = migrating(inv).find(d => d.name === bound);
  if (named) return named.bridge.plant ? named : null;
  const plants = migrating(inv).filter(d => d.bridge.plant);
  return plants.length === 1 ? plants[0] : null;
}

// A garden's cadence.plant after the handoff: a dependent's binding moves to the successor
// its bridge data names; Assistant Base is no longer a Plant (it is a Gardener extension),
// so its binding is dropped (undefined); any other binding stays.
export function plantBindingAfter(inv, current) {
  const bound = migrating(inv).find(d => d.name === current);
  if (bound) return bound.bridge.successor;
  return current === ASSISTANT_BASE ? undefined : current;
}
// The packages the archive removes: the old Gardener and every declared dependent that
// builds on it, since they leave together.
export const archiveRemovals = inv => [OLD_GARDENER, ...migrating(inv).map(d => d.name)];

// Target specs: the new Gardener and each declared dependent's successor at the spec its
// bridge data names (always an exact version). A test garden may point the same names at local
// tarballs with CADENCE_BRIDGE_SPECS=<json file> ({"name": "file:..."}).
function targetSpecs(root, inv, env = process.env, assistantBase = gardenerAssistantBase) {
  let local = {};
  if (env.CADENCE_BRIDGE_SPECS) local = readJson(path.resolve(root, env.CADENCE_BRIDGE_SPECS));
  const want = {[NEW_GARDENER]: metadata.version};
  for (const d of migrating(inv)) if (d.bridge.successor && !(d.bridge.successor in want)) want[d.bridge.successor] = d.bridge.spec;
  if (inv.assistantBase) want[ASSISTANT_BASE] = assistantBase().version;
  return Object.fromEntries(Object.entries(want).map(([name, spec]) => [name, local[name] ?? spec]));
}

function npm(root, args, {env = process.env} = {}) {
  const candidates = [env.npm_execpath, path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')];
  const entry = candidates.find(f => typeof f === 'string' && f.endsWith('npm-cli.js') && fs.existsSync(f));
  const r = spawnSync(entry ? process.execPath : 'npm', entry ? [entry, ...args] : args, {cwd: root, encoding: 'utf8', timeout: 15 * 60 * 1000, maxBuffer: 32 * 1024 * 1024, windowsHide: true, shell: !entry, env});
  if (r.error || r.status !== 0) throw Error(`npm ${args[0]} failed: ${(r.stderr || r.error?.message || '').split(/\r?\n/).filter(l => /error/i.test(l)).slice(0, 4).join(' | ') || 'exit ' + r.status}`);
  return r.stdout;
}

function runGardener(root, args) {
  const bin = path.join(root, 'node_modules', ...NEW_GARDENER.split('/'), 'bin', 'cadence-gardener.mjs');
  const r = spawnSync(process.execPath, [bin, ...args], {cwd: root, encoding: 'utf8', timeout: 5 * 60 * 1000, maxBuffer: 32 * 1024 * 1024, windowsHide: true});
  let json = null; try { json = JSON.parse(r.stdout); } catch {}
  return {code: r.status, json, error: json ? null : (r.stdout + r.stderr).slice(0, 300)};
}

// Copies a custom assistant into .cadence/custom through the guarded output path: create only,
// never overwriting; returns the project paths written.
export function copyCustom(root, fromRel, toRel) {
  const written = [];
  const walk = (f, t) => {
    for (const e of fs.readdirSync(abs(root, f), {withFileTypes: true})) {
      if (e.isSymbolicLink()) continue;
      const a = `${f}/${e.name}`, b = `${t}/${e.name}`;
      if (e.isDirectory()) { walk(a, b); continue; }
      const target = guardedOutput(root, b, BRIDGE_MOVE);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.copyFileSync(abs(root, a), target, fs.constants.COPYFILE_EXCL);
      written.push(b);
    }
  };
  walk(fromRel, toRel);
  return written;
}

function copyTree(from, to) {
  fs.mkdirSync(to, {recursive: true});
  for (const e of fs.readdirSync(from, {withFileTypes: true})) {
    if (e.isSymbolicLink()) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyTree(a, b); else fs.copyFileSync(a, b);
  }
}

// The shortest prefix of rel that does not exist yet (null when rel exists): what a run
// that creates rel must remove to leave no empty folders behind.
function firstMissing(root, rel) {
  const parts = rel.split('/');
  for (let i = 1; i <= parts.length; i++) if (!exists(abs(root, parts.slice(0, i).join('/')))) return parts.slice(0, i).join('/');
  return null;
}

function failAt(phase, env) {
  if (env.CADENCE_BRIDGE_FAIL_AT === phase) throw Error(`Injected failure in ${phase} (CADENCE_BRIDGE_FAIL_AT).`);
}

const journalFile = root => abs(root, STATE_DIR + '/journal.json');
function journal(root) { try { return readJson(journalFile(root)); } catch { return {schema: 'cadence-bridge-journal-v1', state: 'not-started', runs: []}; } }

export function bridgeStatus(root) {
  const j = journal(root), last = j.runs.at(-1) ?? null;
  // This Gardener is already the migration target: a garden that never ran the bridge
  // has nothing to move, so conduct offers no bridge run.
  if (OLD_GARDENER === NEW_GARDENER && j.state === 'not-started' && !last) return {ok: true, bridge: metadata.version, state: 'not-needed', final: true, pending: false, lastRun: null, next: null};
  const pending = j.state !== 'archived';
  return {ok: true, bridge: metadata.version, state: j.state, final: true, pending,
    lastRun: last && {id: last.id, phases: last.phases, failed: last.failed ?? null, rolledBack: last.rolledBack ?? null},
    next: pending ? 'This garden still runs an earlier Gardener. With the owner\'s approval run `npm run gardener -- bridge --run` to move this garden to @cadence-garden/gardener; nothing is removed until the new Gardener confirms. Procedure: node_modules/@cadence-garden/gardener/bootstrap/references/bridge.md.' : 'Migrated: the public Gardener runs this garden.'};
}

// Preflight: read only. Stops before any change when the result could not resolve.
export function preflight(root, env = process.env, {assistantBase = gardenerAssistantBase} = {}) {
  const inv = inventory(root), problems = [];
  if (!inv.packages[OLD_GARDENER].declared) problems.push(`${OLD_GARDENER} is not a declared dependency of this project.`);
  // Dependents: the bridge acts only on data each dependent supplies; it never guesses.
  if (inv.uninstalled.length) problems.push(`Declared packages are not installed (${inv.uninstalled.join(', ')}); run npm install so the bridge can read whether they build on the Gardener.`);
  for (const d of inv.dependents.filter(d => d.declared)) {
    if (d.problems.length) problems.push(`${d.name} bridge data (${d.source}) is invalid: ${d.problems.join('; ')}.`);
    else if (!d.bridge) problems.push(`${d.name} builds on the Gardener but provides no bridge data (package.json cadence.bridge or ${BRIDGE_DATA_FILE}); the bridge cannot tell what replaces it. Update ${d.name} to a release that ships its bridge data, then run the preflight again.`);
  }
  const bound = inv.config.cadence?.plant, boundDependent = migrating(inv).find(d => d.name === bound);
  if (boundDependent && !boundDependent.bridge.plant) problems.push(`cadence.plant names ${bound}, whose bridge data names no public Plant successor (plant: true); the bridge cannot move the Plant binding.`);
  if (!bound && migrating(inv).filter(d => d.bridge.plant).length > 1) problems.push(`Several dependents name a public Plant successor (${migrating(inv).filter(d => d.bridge.plant).map(d => d.name).join(', ')}); set cadence.plant to the garden's process Plant first.`);
  const specs = {};
  for (const d of migrating(inv)) if (d.bridge.successor) {
    if (specs[d.bridge.successor] !== undefined && specs[d.bridge.successor] !== d.bridge.spec) problems.push(`Dependents name ${d.bridge.successor} at different specs (${specs[d.bridge.successor]}, ${d.bridge.spec}).`);
    specs[d.bridge.successor] ??= d.bridge.spec;
  }
  if (inv.customAssistants.some(a => inv.alreadyCustom.includes(a.id))) {
    for (const a of inv.customAssistants.filter(a => inv.alreadyCustom.includes(a.id))) {
      const there = customAssistants(root, `${CUSTOM_ROOT}/agents`).find(c => c.id === a.id);
      if (JSON.stringify(there.files) !== JSON.stringify(a.files)) problems.push(`${CUSTOM_ROOT}/agents/${a.id} already exists with different content.`);
    }
  }
  // Every custom assistant's parent must be the Base Assistant or another custom assistant:
  // the old packages that could hold other parents are removed by the archive.
  const ids = new Set([...inv.customAssistants.map(a => a.id), ...inv.alreadyCustom]);
  for (const a of inv.customAssistants) if (a.extends && a.extends.id !== 'base-assistant' && !ids.has(a.extends.id)) problems.push(`Custom assistant ${a.id} extends ${a.extends.id}, which is not a custom assistant; re-author it on the Base Assistant first.`);
  if (inv.customAssistants.length && !inv.assistantBase) problems.push('Custom assistants were authored through Assistant Base, but Assistant Base is not installed; install it first so they keep resolving.');
  // Roles without `authored`: one explicit decision each, no default; fail closed.
  problems.push(...inv.roleDecisionProblems);
  for (const r of inv.unauthoredRoles) {
    if (!r.decision) problems.push(`Role ${r.id} (${r.from}) has no authored metadata${r.unreadable ? ' (its context-map.json does not parse)' : ''} and no decision. Record one in ${ROLE_DECISIONS_FILE}: "migrate" (keep it, marked for re-authoring as an Assistant Base-authored role) or "archive" (move it to ${roleArchivePath(r.id)}, recoverable). No default is applied.`);
    else if (r.decision === 'archive' && exists(abs(root, roleArchivePath(r.id)))) problems.push(`Role ${r.id} is to be archived, but ${roleArchivePath(r.id)} already exists.`);
  }
  if (inv.unauthoredRoles.some(r => r.decision === 'migrate')) problems.push(...readPendingRegeneration(root).problems.map(p => p + ' The bridge merges migrate roles into it and never overwrites it; fix or move it first.'));
  // An archived role that a rule or instruction file still links would leave a dangling link.
  for (const link of roleLinks(root, inv.unauthoredRoles.filter(r => r.decision === 'archive'), inv.config.cadence)) problems.push(`Role ${link.role} is to be archived, but ${link.file}${link.line ? ':' + link.line : ''} still links it (${link.text}); remove or redirect that link first.`);
  if (inv.baseCopies.length) problems.push(`Project copies of the Base Assistant exist (${inv.baseCopies.join(', ')}); the garden must keep only the installed one.`);
  let targets = {};
  try { targets = targetSpecs(root, inv, env, assistantBase); } catch (error) { problems.push(error.message); }
  return {ok: problems.length === 0, problems, specs: targets, inventory: inv};
}

// One full bridge run. Re-running after a failure starts again from the garden as it is.
export function runBridge(root, {env = process.env, assistantBase = gardenerAssistantBase} = {}) {
  const j = journal(root);
  if (j.state === 'archived') return {ok: true, state: 'archived', message: 'Already migrated.'};
  const run = {id: now().replace(/[:.]/g, '-'), startedAt: now(), phases: {}};
  j.runs.push(run); j.state = 'running';
  const save = () => writeJson(journalFile(root), j);
  const backup = `${BACKUP_DIR}/${run.id}`;
  const created = [];
  const customWritten = []; // every file this run writes under .cadence/custom, for the receipt
  const saved = {}; // package.json / package-lock.json bytes before this run
  for (const f of ['package.json', 'package-lock.json']) if (exists(abs(root, f))) saved[f] = fs.readFileSync(abs(root, f));
  let phase = 'preflight', inv, specs, archiveUndo = null;
  const done = (name, extra = {}) => { run.phases[name] = {at: now(), ok: true, ...extra}; save(); };
  try {
    save();
    const pre = preflight(root, env, {assistantBase});
    if (!pre.ok) { run.phases.preflight = {at: now(), ok: false, problems: pre.problems}; j.state = 'blocked'; save(); return {ok: false, state: 'blocked', run: run.id, problems: pre.problems, changed: false}; }
    inv = pre.inventory; specs = pre.specs; done('preflight', {specs});

    phase = 'export';
    for (const f of inv.files) {
      const target = abs(root, `${backup}/files/${f.path}`);
      fs.mkdirSync(path.dirname(target), {recursive: true}); fs.copyFileSync(abs(root, f.path), target);
      if (sha(fs.readFileSync(target)) !== f.sha256) throw Error('Export copy does not match: ' + f.path);
    }
    failAt('export', env);
    writeJson(abs(root, `${backup}/handoff.json`), inv);
    writeJson(abs(root, `${STATE_DIR}/handoff.json`), {...inv, backup, specs});
    done('export', {files: inv.files.length, backup});

    phase = 'install';
    const pkg = readJson(abs(root, 'package.json'));
    pkg.scripts = {...(pkg.scripts || {}), gardener: OLD_SCRIPT, 'gardener-next': NEW_SCRIPT};
    writeJson(abs(root, 'package.json'), pkg);
    npm(root, ['install', '--save-exact', '--no-audit', '--no-fund', ...Object.entries(specs).map(([n, s]) => `${n}@${s}`)], {env});
    for (const n of Object.keys(specs)) if (!exists(path.join(root, 'node_modules', ...n.split('/'), 'package.json'))) throw Error(`${n} did not install.`);
    failAt('install', env);
    done('install', {installed: Object.fromEntries(Object.keys(specs).map(n => [n, packageInfo(root, n).installed]))});

    phase = 'handoff';
    for (const a of inv.customAssistants) {
      const to = abs(root, a.to);
      // A rollback removes the topmost folder this run created, not only the copy.
      if (!exists(to)) { const top = firstMissing(root, a.to); customWritten.push(...copyCustom(root, a.from, a.to)); created.push(top); }
    }
    // Carried Publisher bindings: only new ids; .cadence/publisher is never overwritten.
    const madePublisher = !exists(abs(root, PUBLISHER_ROOT)), madeBindings = !exists(abs(root, BINDINGS_DIR));
    const bindings = (inv.publisherBindings || []).length ? writeCarriedBindings(root, inv.publisherBindings) : {written: [], kept: []};
    if (madePublisher && exists(abs(root, PUBLISHER_ROOT))) created.push(PUBLISHER_ROOT);
    else if (madeBindings && exists(abs(root, BINDINGS_DIR))) created.push(BINDINGS_DIR);
    else created.push(...bindings.written);
    // Operating mode: a garden with no setting runs the default; record it in the protected area.
    const madeCustom = !exists(abs(root, CUSTOM_ROOT)), madeGardener = !exists(abs(root, CUSTOM_ROOT + '/gardener'));
    const mode = createModeSettingIfAbsent(root);
    if (mode.written) customWritten.push(MODE_SETTING);
    if (mode.written) created.push(madeCustom ? CUSTOM_ROOT : madeGardener ? CUSTOM_ROOT + '/gardener' : MODE_SETTING);
    failAt('handoff', env);
    const pkg2 = readJson(abs(root, 'package.json'));
    const additions = [...(pkg2.cadence?.projectAdditions || [])];
    for (const a of inv.customAssistants) if (!additions.some(x => x.path === `${a.to}/core.md`)) additions.push({path: `${a.to}/core.md`, roleId: a.id});
    pkg2.cadence = {...(pkg2.cadence || {}), projectAdditions: additions};
    // A Plant binding follows the packages (see plantBindingAfter).
    if ('plant' in pkg2.cadence) { const plant = plantBindingAfter(inv, pkg2.cadence.plant); if (plant === undefined) delete pkg2.cadence.plant; else pkg2.cadence.plant = plant; }
    writeJson(abs(root, 'package.json'), pkg2);
    let repinned = null;
    if (inv.assistantBase && inv.customAssistants.length) {
      // One Base Assistant: the copies pin @cadence-garden/assistant-base, not Assistant Base's copy.
      const r = runGardener(root, ['custom-repin', ...inv.customAssistants.map(a => a.id)]);
      if (!r.json?.ok) throw Error('Re-pin to the garden Base Assistant failed: ' + JSON.stringify(r.json ?? r.error));
      repinned = {base: r.json.base, changed: r.json.changed};
    }
    done('handoff', {customWritten, customAssistants: inv.customAssistants.map(a => a.to), repinned, publisherBindings: bindings.written, publisherBindingsKept: bindings.kept, operatingMode: {mode: mode.mode, written: mode.written}});

    phase = 'confirm';
    const confirmation = confirm(root, inv, env);
    writeJson(abs(root, `${STATE_DIR}/confirmation.json`), confirmation);
    failAt('confirm', env);
    if (!confirmation.ok) throw Error('The new Gardener did not confirm the handoff: ' + confirmation.checks.filter(c => !c.ok).map(c => c.name).join(', '));
    done('confirm', {by: confirmation.by});

    phase = 'archive';
    archiveUndo = {moved: [], files: {}};
    for (const f of ['package.json', 'package-lock.json', 'AGENTS.md']) if (exists(abs(root, f))) archiveUndo.files[f] = fs.readFileSync(abs(root, f));
    // A rollback removes the archive folders this run created, after moving roles back.
    const madeArchive = firstMissing(root, `${ARCHIVE_DIR}/agents`);
    if (madeArchive) created.push(madeArchive);
    // Roles without `authored` decided archive: moved whole, recoverable, never deleted.
    const archivedRoles = [];
    for (const r of inv.unauthoredRoles.filter(r => r.decision === 'archive')) {
      const dest = roleArchivePath(r.id);
      fs.mkdirSync(path.dirname(abs(root, dest)), {recursive: true});
      fs.renameSync(abs(root, r.from), abs(root, dest)); archiveUndo.moved.push([r.from, dest]); archivedRoles.push({id: r.id, from: r.from, archived: dest});
    }
    // Roles decided migrate stay where they are; the pending-regeneration record, which
    // outlives the bridge, lists them as open follow-ups for the next Gardener.
    const migrate = inv.unauthoredRoles.filter(r => r.decision === 'migrate');
    const followUps = migrate.map(r => ({id: r.id, path: `${r.from}/`, action: PENDING_ACTION, record: PENDING_FILE}));
    if (migrate.length) {
      if (exists(abs(root, PENDING_FILE))) archiveUndo.files[PENDING_FILE] = fs.readFileSync(abs(root, PENDING_FILE));
      else created.push(firstMissing(root, PENDING_FILE));
      writePendingRegeneration(root, migrate);
    }
    // Originals of migrated custom assistants are archived, links follow them to .cadence/custom.
    for (const a of inv.customAssistants) {
      const dest = `${ARCHIVE_DIR}/agents/${a.id}`;
      fs.mkdirSync(path.dirname(abs(root, dest)), {recursive: true});
      fs.renameSync(abs(root, a.from), abs(root, dest)); archiveUndo.moved.push([a.from, dest]);
    }
    const relink = text => relinkText(text, inv.customAssistants.map(a => [a.from, a.to]));
    if (exists(abs(root, 'AGENTS.md'))) fs.writeFileSync(abs(root, 'AGENTS.md'), relink(fs.readFileSync(abs(root, 'AGENTS.md'), 'utf8')));
    const pkg3 = readJson(abs(root, 'package.json'));
    const removed = archiveRemovals(inv);
    for (const n of removed) { delete pkg3.dependencies?.[n]; delete pkg3.devDependencies?.[n]; delete pkg3.overrides?.[n]; }
    pkg3.scripts.gardener = 'cadence-gardener'; delete pkg3.scripts['gardener-next'];
    if (pkg3.cadence?.projectAdditions) pkg3.cadence.projectAdditions = pkg3.cadence.projectAdditions.map(x => ({...x, path: relink(x.path)}))
      .filter((x, i, all) => all.findIndex(y => JSON.stringify(y) === JSON.stringify(x)) === i);
    writeJson(abs(root, 'package.json'), pkg3);
    npm(root, ['install', '--no-audit', '--no-fund'], {env});
    // Both Gardeners shipped the cadence-gardener bin; link the public one explicitly.
    npm(root, ['rebuild', NEW_GARDENER, '--ignore-scripts'], {env});
    failAt('archive', env);
    const after = runGardener(root, ['doctor']);
    if (!after.json?.ok) throw Error('The new Gardener doctor failed after the archive: ' + JSON.stringify(after.json?.problems ?? after.error));
    const receipt = {schema: 'cadence-bridge-archive-v1', archivedAt: now(), run: run.id, from: inv.from, removed: removed.filter(n => inv.packages[n]?.declared), customAssistants: archiveUndo.moved.filter(([from]) => inv.customAssistants.some(a => a.from === from)).map(([from, to]) => ({from, archived: to})), archivedRoles, followUps, backup, confirmation: `${STATE_DIR}/confirmation.json`, doctorAfterArchive: true};
    writeJson(abs(root, `${ARCHIVE_DIR}/receipt.json`), receipt);
    done('archive', {receipt: `${ARCHIVE_DIR}/receipt.json`});
    j.state = 'archived'; save();
    const notes = [...confirmation.notes, ...followUps.map(r => `Open follow-up: role ${r.id} stays in ${r.path}, listed in ${PENDING_FILE}; ${r.action}. The doctor warns until it is authored.`)];
    return {ok: true, state: 'archived', run: run.id, backup, customWritten, confirmation: confirmation.checks.map(c => ({name: c.name, ok: c.ok})), ...(notes.length ? {notes} : {}), ...(archivedRoles.length ? {archivedRoles} : {}), ...(followUps.length ? {followUps} : {}), receipt: `${ARCHIVE_DIR}/receipt.json`};
  } catch (error) {
    run.failed = {phase, error: error.message, at: now()};
    const restored = [];
    try {
      if (archiveUndo) {
        for (const [from, to] of archiveUndo.moved.reverse()) if (exists(abs(root, to)) && !exists(abs(root, from))) { fs.renameSync(abs(root, to), abs(root, from)); restored.push(from); }
        for (const f of ['AGENTS.md', PENDING_FILE]) if (archiveUndo.files[f]) { fs.writeFileSync(abs(root, f), archiveUndo.files[f]); if (f === PENDING_FILE) restored.push(f); }
      }
      for (const rel of created) { fs.rmSync(abs(root, rel), {recursive: true, force: true}); restored.push('removed ' + rel); }
      let changed = false;
      for (const [f, bytes] of Object.entries(saved)) if (!exists(abs(root, f)) || !fs.readFileSync(abs(root, f)).equals(bytes)) { fs.writeFileSync(abs(root, f), bytes); changed = true; restored.push(f); }
      if (changed || ['install', 'handoff', 'confirm', 'archive'].includes(phase)) { npm(root, exists(abs(root, 'package-lock.json')) ? ['ci', '--no-audit', '--no-fund'] : ['install', '--no-audit', '--no-fund'], {env}); restored.push('node_modules'); }
      run.rolledBack = {ok: true, restored};
    } catch (rollbackError) {
      run.rolledBack = {ok: false, restored, error: rollbackError.message, backup};
    }
    j.state = 'failed'; save();
    return {ok: false, state: 'failed', run: run.id, failed: run.failed, rolledBack: run.rolledBack, backup, next: 'The garden was restored; fix the reported problem and run `npm run gardener -- bridge --run` again.'};
  }
}

// The new Gardener's confirmation of the handoff, from its own commands.
export function confirm(root, inv, env = process.env) {
  const checks = [];
  const check = (name, ok, detail) => checks.push({name, ok: Boolean(ok), ...(detail === undefined ? {} : {detail})});
  const version = (() => { try { return readJson(path.join(root, 'node_modules', ...NEW_GARDENER.split('/'), 'package.json')).version; } catch { return null; } })();
  check('new Gardener installed', version, version);
  const doctor = runGardener(root, ['doctor']);
  check('new Gardener doctor', doctor.json?.ok, doctor.json?.problems ?? doctor.error ?? undefined);
  const conduct = runGardener(root, ['conduct', '--profile', 'contextual', '--contexts', 'request.receive', '--full']);
  check('new Gardener conduct', conduct.json?.ok, conduct.json?.error ?? conduct.error ?? undefined);
  const loaded = new Set((conduct.json?.resources || []).map(r => r.path));
  const plant = plantDependent(inv);
  if (plant) check(`public Plant ${plant.bridge.successor} selected`, conduct.json?.mode?.plant === plant.bridge.successor, conduct.json?.mode?.plant);
  // Nothing lost: every exported file is present with the same bytes; a migrated custom
  // assistant's files are present in .cadence/custom (its original stays until the archive).
  const missing = [];
  for (const f of inv.files) {
    const a = inv.customAssistants.find(c => f.path.startsWith(c.from + '/'));
    const where = f.path; // a custom assistant's original stays in place until the archive
    if (a && !exists(abs(root, `${a.to}/${f.path.slice(a.from.length + 1)}`))) missing.push(`${a.to}/${f.path.slice(a.from.length + 1)}`);
    if (['package.json', 'package-lock.json'].includes(f.path)) continue; // changed by design
    const file = abs(root, where);
    if (!exists(file) || sha(fs.readFileSync(file)) !== f.sha256) missing.push(where);
  }
  // Carried bindings: every inventoried id is present; pre-existing Publisher files are unchanged.
  const ids = new Set(existingBindings(root));
  const absent = [...(inv.publisherBindings || []).map(b => b.id), ...(inv.publisherBindingsExisting || [])].filter(id => !ids.has(id));
  const changed = (inv.files || []).filter(f => f.path.startsWith(PUBLISHER_ROOT + '/') && (!exists(abs(root, f.path)) || sha(fs.readFileSync(abs(root, f.path))) !== f.sha256)).map(f => f.path);
  check('publisher bindings carried', absent.length === 0 && changed.length === 0, {carried: (inv.publisherBindings || []).map(b => b.id), existing: inv.publisherBindingsExisting || [], ...(absent.length ? {absent} : {}), ...(changed.length ? {changed} : {})});
  // Operating mode: the setting names a mode; a garden that had none now runs the default.
  const setting = readSetting(root), notes = [];
  check('operating mode set', setting.present && typeof setting.mode === 'string', {setting: MODE_SETTING, mode: setting.mode});
  if (!inv.operatingMode?.present && setting.mode === DEFAULT_MODE) notes.push(`No operating mode was set: the garden now runs the default mode ${DEFAULT_MODE} (${MODE_SETTING}); the user can switch with \`cadence-gardener mode\`.`);
  check('nothing lost', missing.length === 0, missing.length ? missing.slice(0, 20) : {files: inv.files.length});
  if (inv.work.workPlan) check('work plan and unfinished commitments', exists(abs(root, inv.work.workPlan)) && unfinished(root).open.length === inv.work.open.length, {open: inv.work.open.length});
  const pkg = readJson(abs(root, 'package.json'));
  const oldCadence = inv.config.cadence || {};
  check('configuration kept', Object.keys(oldCadence).filter(k => k !== 'plant').every(k => k in (pkg.cadence || {})) && (oldCadence.projectAdditions || []).every(x => (pkg.cadence?.projectAdditions || []).some(y => JSON.stringify(y) === JSON.stringify(x))), {keys: Object.keys(pkg.cadence || {})});
  for (const a of inv.customAssistants) check(`custom assistant ${a.id} registered`, (pkg.cadence?.projectAdditions || []).some(x => x.path === `${a.to}/core.md` && x.roleId === a.id));
  if (inv.assistantBase) {
    const pro = runGardener(root, ['pro']);
    check('Assistant Base extension available', pro.json?.pro === true, pro.json ? {assistantBase: pro.json.assistantBase} : pro.error);
    const pins = (pro.json?.custom || []).filter(c => inv.customAssistants.some(a => a.id === c.id));
    check('custom assistants pin assistant-base', pro.json?.base?.package === NEW_BASE && pins.length === inv.customAssistants.length && pins.every(c => c.pinsGardenBase && c.base?.owner === NEW_BASE), {base: pro.json?.base, custom: pins.map(c => ({id: c.id, pinsGardenBase: c.pinsGardenBase}))});
    for (const a of inv.customAssistants) {
      const r = runGardener(root, ['custom-role', a.id]);
      check(`custom assistant ${a.id} resolves`, r.json?.ok, r.json?.ok ? r.json.chain.map(c => `${c.id}@${(c.revision || '').slice(7, 19)}${c.status ? ' ' + c.status : ''}`) : (r.json?.gaps ?? r.error));
    }
  }
  const baseProviders = [NEW_BASE].filter(n => exists(path.join(root, 'node_modules', ...n.split('/'), 'package.json')));
  const copies = baseCopies(root);
  check('one Base Assistant', baseProviders.length === 1 && copies.length === 0, {catalog: baseProviders, projectCopies: copies});
  const skills = runGardener(root, ['skills', '--full']);
  const names = new Set((skills.json?.skills || []).map(s => s.name));
  const missingSkills = (inv.gardenerSkills || []).filter(n => !names.has(n));
  check('project skills in the new Gardener inventory', skills.code === 0 && missingSkills.length === 0, skills.code === 0 ? {project: inv.gardenerSkills, missing: missingSkills} : skills.error);
  return {schema: 'cadence-bridge-confirmation-v1', ok: checks.every(c => c.ok), by: {name: NEW_GARDENER, version}, at: now(), loadedResources: loaded.size, checks, notes};
}
