// Optional Gardener extensions: packages the project declares as dependencies whose
// package.json carries cadence.gardenerExtension. Absent extension = feature unavailable,
// never a setup defect. Extensions add modules, skills and commands; core always wins.
import fs from 'node:fs';
import path from 'node:path';

const ID = /^[a-z][a-z0-9-]*$/;
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function insidePackage(dir, relative) {
 if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)) throw Error('Extension paths must be package-relative: ' + relative);
 const real = fs.realpathSync(path.join(dir, relative)), rel = path.relative(fs.realpathSync(dir), real);
 if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.statSync(real).isFile()) throw Error('Extension file is outside its package or missing: ' + relative);
 return real;
}

function declaredNames(root) {
 let manifest;
 try { manifest = readJson(path.join(root, 'package.json')); } catch { return []; }
 return [...new Set(['dependencies', 'devDependencies', 'optionalDependencies'].flatMap(k => Object.keys(manifest[k] || {})))].sort();
}

export function loadExtensions(root, {coreModules = [], coreCommands = [], coreSkills = []} = {}) {
 const extensions = [], skipped = [];
 const moduleOwner = new Map(coreModules.map(m => [m.id, 'core']));
 const commandOwner = new Map(coreCommands.map(c => [c, 'core']));
 const skillOwner = new Map(coreSkills.map(s => [s, 'core']));
 const ids = new Set();
 for (const name of declaredNames(root)) {
  const dir = path.join(root, 'node_modules', ...name.split('/'));
  let pkg;
  try { pkg = readJson(path.join(dir, 'package.json')); } catch { continue; }
  const ext = pkg.cadence?.gardenerExtension;
  if (!ext) continue;
  try {
   if (pkg.name !== name) throw Error('Installed package identity does not match the declared dependency.');
   if (!ID.test(ext.id || '') || ids.has(ext.id)) throw Error('Extension id must be unique and lowercase: ' + ext.id);
   const entry = {id: ext.id, package: name, version: pkg.version, dir, modules: [], skills: [], commands: [], skippedItems: []};
   for (const m of ext.modules || []) {
    if (typeof m.id !== 'string' || !m.id.startsWith(ext.id + '.')) { entry.skippedItems.push({module: m.id, reason: 'module id must start with ' + ext.id + '.'}); continue; }
    if (moduleOwner.has(m.id)) { entry.skippedItems.push({module: m.id, reason: 'already owned by ' + moduleOwner.get(m.id)}); continue; }
    const resources = (m.resources || []).map(r => ({path: r, absolute: insidePackage(dir, r)}));
    if (!resources.length) throw Error('Module ' + m.id + ' declares no resources.');
    entry.modules.push({id: m.id, triggers: [...(m.triggers || [])], extends: [...(m.extends || [])], requires: [...(m.requires || [])], shared: [...(m.shared || [])], resources: resources.map(r => r.path), owner: name, base: dir});
   }
   for (const s of ext.skills || []) {
    if (!ID.test(s.id || '')) { entry.skippedItems.push({skill: s.id, reason: 'invalid skill id'}); continue; }
    if (skillOwner.has(s.id)) { entry.skippedItems.push({skill: s.id, reason: 'already owned by ' + skillOwner.get(s.id)}); continue; }
    insidePackage(dir, s.path);
    entry.skills.push({id: s.id, path: s.path, owner: name, absolute: path.join(dir, s.path)});
   }
   const commands = ext.commands || [];
   const bin = commands.length ? insidePackage(dir, ext.bin) : null;
   for (const c of commands) {
    if (commandOwner.has(c)) { entry.skippedItems.push({command: c, reason: 'already owned by ' + commandOwner.get(c)}); continue; }
    entry.commands.push(c);
   }
   entry.bin = bin;
   ids.add(ext.id);
   for (const m of entry.modules) moduleOwner.set(m.id, name);
   for (const s of entry.skills) skillOwner.set(s.id, name);
   for (const c of entry.commands) commandOwner.set(c, name);
   extensions.push(entry);
  } catch (error) {
   skipped.push({package: name, reason: error.message});
  }
 }
 return {extensions, skipped};
}

export const extensionModules = loaded => loaded.extensions.flatMap(e => e.modules);
export const extensionSkills = loaded => loaded.extensions.flatMap(e => e.skills);
export function extensionCommand(loaded, command) {
 const owner = loaded.extensions.find(e => e.commands.includes(command));
 return owner ? {package: owner.package, bin: owner.bin} : null;
}
export const extensionSummary = loaded => ({
 installed: loaded.extensions.map(e => ({id: e.id, package: e.package, version: e.version, modules: e.modules.map(m => m.id), skills: e.skills.map(s => s.id), commands: e.commands, ...(e.skippedItems.length ? {skipped: e.skippedItems} : {})})),
 ...(loaded.skipped.length ? {skipped: loaded.skipped} : {}),
});
