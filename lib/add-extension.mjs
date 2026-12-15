import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import semver from 'semver';

// `cadence-gardener add <extension>`: adds a catalogued extension to this garden.
// The catalog is data: the public catalog/extensions.json, then the garden's own
// .cadence/custom/gardener/extensions.json (same schema), which can list further extensions,
// including private ones. A local entry never replaces a public one: that clash is reported
// and the public entry wins. Nothing is written before the package is
// confirmed reachable and the person has agreed to download code (--yes). Access to a
// private package is checked with npm's own configured authentication: no token is ever
// read, printed or copied here, and the scope line is written to the project .npmrc only
// when installing after a successful check.
const CATALOG = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog', 'extensions.json');
export const LOCAL_CATALOG = '.cadence/custom/gardener/extensions.json';
const publicCatalog = () => JSON.parse(fs.readFileSync(CATALOG, 'utf8')).extensions.map(e => ({...e, source: 'public'}));
const ID = /^[a-z][a-z0-9-]*$/, PACKAGE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
function localProblem(e) {
  if (!e || typeof e !== 'object') return 'an entry is not an object';
  if (!ID.test(e.id || '')) return 'id must be lowercase letters, digits and dashes';
  if (typeof e.package !== 'string' || !PACKAGE.test(e.package)) return 'package must be an npm package name';
  if (!['public', 'private'].includes(e.access)) return 'access must be public or private';
  if (e.access === 'private' && (!/^@[a-z0-9][a-z0-9._-]*$/.test(e.scope || '') || !/^https:\/\/[^\s"']+$/.test(e.registry || '') || !e.package.startsWith(e.scope + '/'))) return 'a private entry needs its scope (the package scope) and an https registry';
  return null;
}
// The merged catalog with what was left out of the local file and why.
export function catalogReport(root) {
  const extensions = publicCatalog(), clashes = [], problems = [];
  if (!root) return {extensions, clashes, problems};
  const file = path.join(root, ...LOCAL_CATALOG.split('/'));
  if (!fs.existsSync(file)) return {extensions, clashes, problems};
  let local;
  try { local = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {extensions, clashes, problems: [LOCAL_CATALOG + ' is not valid JSON; it was ignored.']}; }
  if (!Array.isArray(local?.extensions)) return {extensions, clashes, problems: [LOCAL_CATALOG + ' has no extensions list; it was ignored.']};
  for (const e of local.extensions) {
    const problem = localProblem(e);
    if (problem) { problems.push(`${LOCAL_CATALOG}: entry ${JSON.stringify(e?.id ?? null).slice(0, 80)} is ignored: ${problem}.`); continue; }
    const taken = extensions.find(x => x.id === e.id || x.package === e.package);
    if (taken) { clashes.push({id: e.id, package: e.package, kept: {id: taken.id, package: taken.package, source: taken.source}, reason: `${taken.source === 'public' ? 'a public' : 'an earlier local'} catalog entry already uses this ${taken.id === e.id ? 'id' : 'package'}; it wins`}); continue; }
    extensions.push({...e, source: 'local'});
  }
  return {extensions, clashes, problems};
}
export const catalog = root => catalogReport(root).extensions;
// What a listing shows about the local catalog: only present when something was left out.
export const catalogNotes = root => { const {clashes, problems} = catalogReport(root); return {...(clashes.length ? {clashes} : {}), ...(problems.length ? {problems} : {})}; };
export const noAccessMessage = entry => `You don't have access to the npm package ${entry.package}. Ask the ${entry.owner?.role || 'package owner'} for access.`;

const defaultNpm = (args, cwd) => {
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {cwd, encoding: 'utf8', shell: process.platform === 'win32'});
  return {status: r.status, stdout: r.stdout || '', stderr: r.stderr || ''};
};
const registryFlags = entry => entry.access === 'private' ? [`--${entry.scope}:registry=${entry.registry}`] : [];
const scopeLine = entry => `${entry.scope}:registry=${entry.registry}`;

export function addExtension({root, name, version, yes = false, npm = defaultNpm}) {
  const report = catalogReport(root), list = report.extensions, entry = list.find(e => e.id === name || e.package === name);
  const notes = catalogNotes(root), noted = Object.keys(notes).length ? {catalog: notes} : {};
  if (!entry) return {ok: false, state: 'unknown', ...noted, error: `Unknown extension ${JSON.stringify(name)}. Known extensions: ${list.map(e => e.id).join(', ')}. Nothing was installed.`};
  // Only an exact version or a dist-tag reaches npm (on Windows npm runs through a shell).
  if (version !== undefined && !(semver.valid(version) || /^[a-z][a-z0-9-]{0,63}$/.test(version))) return {ok: false, state: 'invalid-version', error: `--version must be an exact version or a dist-tag, not ${JSON.stringify(String(version)).slice(0, 80)}. Nothing was installed.`};
  const spec = version || 'latest';
  const view = npm(['view', `${entry.package}@${spec}`, 'version', ...registryFlags(entry)], root);
  const answer = view.status === 0 ? view.stdout.trim().split(/\s+/).pop().replace(/['"]/g, '') : '';
  const resolved = semver.valid(answer) ? answer : '';
  const about = {extension: entry.id, package: entry.package, access: entry.access, source: entry.source, repository: entry.repository, description: entry.description, ...noted};
  if (!resolved) {
    const denied = /\bE(401|403|404)\b/.test(view.stderr + view.stdout);
    if (!denied) return {ok: false, state: 'check-failed', ...about, error: `Could not check ${entry.package}@${spec}: ${(view.stderr || view.stdout || 'no answer').trim().split(/\r?\n/).slice(-3).join(' ')}. Nothing was installed.`};
    if (entry.access === 'private') return {ok: false, state: 'no-access', ...about, message: noAccessMessage(entry), owner: entry.owner};
    return {ok: false, state: 'not-found', ...about, error: `${entry.package}@${spec} was not found on the npm registry. Nothing was installed.`};
  }
  const target = {...about, version: resolved, registry: entry.registry || 'https://registry.npmjs.org'};
  if (!yes) return {ok: true, state: 'consent-required', ...target, message: `Adding ${entry.id} downloads and installs code: ${entry.package}@${resolved} from ${target.registry}. Run again with --yes to install it.`};
  const written = [];
  if (entry.access === 'private') {
    const file = path.join(root, '.npmrc'), line = scopeLine(entry);
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (!current.split(/\r?\n/).includes(line)) { fs.writeFileSync(file, current + (current && !current.endsWith('\n') ? '\n' : '') + line + '\n'); written.push('.npmrc'); }
  }
  const install = npm(['install', '--save-exact', `${entry.package}@${resolved}`, ...registryFlags(entry)], root);
  if (install.status !== 0) return {ok: false, state: 'install-failed', ...target, written, ...(written.includes('.npmrc') ? {note: 'The .npmrc scope line stays; it holds no credentials.'} : {}), error: (install.stderr || install.stdout).trim().split(/\r?\n/).slice(-5).join('\n')};
  written.push('package.json', 'package-lock.json', 'node_modules');
  const pkgFile = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  let plant = pkg.cadence?.plant || null;
  if (!plant) { pkg.cadence = {...pkg.cadence, plant: entry.package}; fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n'); plant = entry.package; }
  return {ok: true, state: 'installed', ...target, plant, written, next: 'Run npx cadence-gardener bootstrap, then npx cadence-gardener doctor.'};
}
