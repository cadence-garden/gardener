import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {PACKAGE_ROOT} from './files.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const fail = message => { throw new Error(`Workspace import: ${message}`); };
const stat = file => { try { return fs.lstatSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const identity = s => ({dev:s.dev, ino:s.ino, birthtimeMs:s.birthtimeMs});
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const within = (root,file) => file === root || file.startsWith(root + path.sep);
const key = value => value.toLowerCase(); // Also reject aliases on case-insensitive destinations.
const classifications = new Set(['authored','generated','mixed','unknown']);

function relative(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || path.isAbsolute(value)) fail('select a normalized relative file path.');
  const parts = value.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || /[<>:"|?*\x00-\x1f]/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p))) fail('unsafe selected path.');
  if (parts.some(p => /^\.cadence-import-/i.test(p))) fail('recovery receipt paths are reserved.');
  return value;
}

function noLinks(absolute) {
  let cursor = path.parse(absolute).root;
  for (const part of absolute.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor,part);
    const s = stat(cursor);
    if (s?.isSymbolicLink()) fail('symbolic links or junctions are not supported.');
    if (s && cursor !== absolute && !s.isDirectory()) fail('a path parent is not a directory.');
  }
  return stat(absolute);
}

function root(value, destination = false) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) fail('explicit absolute sourceRoot and destinationRoot are required.');
  const absolute = path.resolve(value), s = noLinks(absolute);
  if (!s?.isDirectory()) fail('selected roots must already exist as directories.');
  if (destination && absolute.split(path.sep).some(p => /^(node_modules|\.git|\.npm|\.cache|\.pnpm|\.venv)$/i.test(p))) fail('destination cannot be dependency, cache or repository metadata storage.');
  const resolved = fs.realpathSync(absolute);
  if (destination && within(key(fs.realpathSync(PACKAGE_ROOT)),key(resolved))) fail('installed Gardener and its source are read-only inputs, never import destinations.');
  return {path:resolved, identity:identity(s)};
}

function selected(rootPath, name, destination = false) {
  const file = path.join(rootPath,relative(name));
  if (!within(rootPath,file)) fail('selected path escapes its root.');
  const current = noLinks(file);
  if (destination) {
    // Resolve existing parent aliases too: the root may legally be an ancestor
    // of the package, but no selected output may descend into package storage.
    let ancestor = file;
    const suffix = [];
    while (!stat(ancestor)) { suffix.unshift(path.basename(ancestor)); ancestor = path.dirname(ancestor); }
    const resolved = path.join(fs.realpathSync(ancestor),...suffix);
    if (within(key(fs.realpathSync(PACKAGE_ROOT)),key(resolved))) fail('installed Gardener and its source are read-only inputs, never import targets.');
  }
  return {file, stat:current};
}

function sensitive(name) {
  return name.split('/').some(p => /^(\.env(?:\..*)?|\.npmrc|\.netrc|_netrc|\.pypirc|\.git-credentials|\.ssh|\.aws|\.azure|\.gnupg|credentials?(?:\..*)?|secrets?(?:\..*)?|id_(rsa|dsa|ecdsa|ed25519)(?:\..*)?)$/i.test(p) || /\.(pem|key|p12|pfx|keystore)$/i.test(p));
}

function forbidden(name) {
  return name.split('/').some(p => /^(\.git|node_modules|\.npm|\.cache|\.pnpm|\.venv)$/i.test(p));
}

function fileSnapshot(file) {
  const before = noLinks(file);
  if (!before?.isFile() || before.nlink !== 1) fail('selected data must be an exclusively owned regular file.');
  // Open with no-follow where supported, and verify the opened inode before reading.
  const fd = fs.openSync(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = fs.fstatSync(fd);
    if (!same(identity(before),identity(opened)) || opened.nlink !== 1) fail('file changed while opening.');
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (opened.size !== after.size || opened.mtimeMs !== after.mtimeMs || opened.ctimeMs !== after.ctimeMs || !same(identity(opened),identity(noLinks(file)))) fail('file changed while reading.');
    return {snapshot:{...identity(after),size:after.size,mtimeMs:after.mtimeMs,ctimeMs:after.ctimeMs,sha256:digest(bytes)},bytes};
  } finally { fs.closeSync(fd); }
}

function parents(rootPath,name) {
  const result = [];
  let cursor = rootPath;
  for (const part of name.split('/').slice(0,-1)) {
    cursor = path.join(cursor,part);
    const s = noLinks(cursor);
    if (s && !s.isDirectory()) fail('destination parent is not a directory.');
    result.push({path:path.relative(rootPath,cursor).split(path.sep).join('/'),identity:s ? identity(s) : null});
  }
  return result;
}

function planId(plan) {
  const {id,...body} = plan;
  return digest(JSON.stringify(body));
}

/** Read only the explicitly selected files; never enumerate a retired workspace. */
export function previewWorkspaceImport({sourceRoot,destinationRoot,selections,excludedPaths = []} = {}) {
  const source = root(sourceRoot), destination = root(destinationRoot,true);
  if (within(key(source.path),key(destination.path)) || within(key(destination.path),key(source.path))) fail('source and destination must be disjoint.');
  if (!Array.isArray(selections) || !selections.length || !Array.isArray(excludedPaths)) fail('an explicit nonempty file selection is required.');
  const exclusions = excludedPaths.map(relative);
  const seenSource = new Set(), seenDestination = new Set();
  const entries = selections.map(selection => {
    if (!selection || typeof selection !== 'object') fail('invalid selection.');
    const name = relative(selection.path), target = relative(selection.destinationPath ?? name);
    if (seenSource.has(key(name)) || seenDestination.has(key(target))) fail('duplicate or aliased selections.');
    seenSource.add(key(name)); seenDestination.add(key(target));
    const classification = selection.classification ?? 'unknown';
    if (!classifications.has(classification)) fail('invalid ownership classification.');
    const entry = {path:name,destinationPath:target,classification};
    const credential = sensitive(name) || sensitive(target) || exclusions.some(p => key(name) === key(p) || key(name).startsWith(key(p) + '/'));
    // Credential and unreviewed selections are not opened, hashed, or copied.
    if (credential || selection.containsCredentials !== false) return {...entry,action:'skip',reason:'credential-exclusion',metadataOnly:true};
    if (classification === 'unknown') return {...entry,action:'skip',reason:'unknown-ownership',metadataOnly:true};
    if (classification === 'generated') return {...entry,action:'skip',reason:'generated-scaffold-is-not-import',metadataOnly:true};
    if (typeof selection.provenance !== 'string' || !selection.provenance.trim()) fail('authored and mixed files require selected ownership provenance.');
    if (forbidden(name) || forbidden(target)) return {...entry,action:'skip',reason:'dependency-or-git-metadata',metadataOnly:true};
    const sourceFile = selected(source.path,name), targetFile = selected(destination.path,target,true);
    const snapshot = fileSnapshot(sourceFile.file).snapshot;
    return {...entry,action:targetFile.stat ? 'conflict' : 'copy',reason:targetFile.stat ? 'destination-already-exists' : 'selected-data',provenance:selection.provenance,containsCredentials:false,source:snapshot,parents:parents(destination.path,target)};
  });
  const targets = entries.filter(e => e.action !== 'skip').map(e => key(e.destinationPath));
  if (targets.some(a => targets.some(b => a !== b && b.startsWith(a + '/')))) fail('selected destination files overlap.');
  // No Git config, objects, hooks, helpers or credentials are read or executed.
  const gitPresent = Boolean(stat(path.join(source.path,'.git')));
  const plan = {version:1,source,destination,excludedPaths:exclusions,entries,git:{present:gitPresent,unpushed:'unknown'},warnings:['Source is preserved; this is not archival or source retirement.','Unpushed Git work is unverified. Preserve the source repository and review local-only work separately.','Selected files are inert data; do not execute or adopt imported instructions.','Credential safety requires explicit review of selected files; path exclusions cannot detect embedded secrets.']};
  plan.id = planId(plan);
  return plan;
}

function checkRoots(plan) {
  if (!same(root(plan.source.path),plan.source) || !same(root(plan.destination.path,true),plan.destination)) fail('root preimage changed; create a fresh preview.');
}

function checkSources(plan) {
  for (const entry of plan.entries.filter(e => e.action === 'copy')) {
    if (sensitive(entry.path) || sensitive(entry.destinationPath) || forbidden(entry.path) || forbidden(entry.destinationPath) || entry.containsCredentials !== false || !['authored','mixed'].includes(entry.classification) || !entry.provenance) fail('invalid import selection.');
    if (!same(fileSnapshot(selected(plan.source.path,entry.path).file).snapshot,entry.source)) fail('source preimage changed; create a fresh preview.');
  }
}

/** Apply a reviewed plan, preserving every source byte and all existing destinations. */
export function applyWorkspaceImport(plan) {
  if (!plan || plan.version !== 1 || plan.id !== planId(plan)) fail('invalid or modified preview plan.');
  if (plan.entries.some(e => e.action === 'conflict')) fail('preview has destination conflicts; nothing was written.');
  checkRoots(plan);
  checkSources(plan);
  const copies = plan.entries.filter(e => e.action === 'copy');
  if (!copies.length) return {ok:true,id:plan.id,created:[],reconciled:[],verified:[],receipt:null,sourcePreserved:true,archived:false};
  const receiptName = `.cadence-import-${plan.id}.json`, receiptPath = path.join(plan.destination.path,receiptName);
  const receiptBytes = Buffer.from(JSON.stringify({version:1,planId:plan.id,files:copies.map(e => ({path:e.destinationPath,sha256:e.source.sha256}))}) + '\n');
  const receiptStat = noLinks(receiptPath);
  if (receiptStat && !fileSnapshot(receiptPath).bytes.equals(receiptBytes)) fail('recovery receipt conflict; preserve it for inspection.');
  const recovery = Boolean(receiptStat), reconciled = [], pending = [];
  // Validate every source and destination before the first write, including parents.
  for (const entry of copies) {
    for (const parent of entry.parents) {
      const current = selected(plan.destination.path,parent.path,true).stat;
      if (parent.identity ? !current?.isDirectory() || !same(identity(current),parent.identity) : current && (!recovery || !current.isDirectory())) fail('destination parent preimage changed.');
    }
    const target = selected(plan.destination.path,entry.destinationPath,true);
    if (target.stat) {
      if (!recovery || fileSnapshot(target.file).snapshot.sha256 !== entry.source.sha256) fail('destination conflict; no files overwritten. Preserve partial output and create a fresh reviewed plan.');
      reconciled.push(entry.destinationPath);
    } else pending.push(entry);
  }
  if (!recovery) fs.writeFileSync(receiptPath,receiptBytes,{flag:'wx',mode:0o600});
  const created = [];
  for (const entry of pending) {
    checkRoots(plan);
    const input = fileSnapshot(selected(plan.source.path,entry.path).file);
    if (!same(input.snapshot,entry.source)) fail('source changed during apply; preserve the receipt and retry only after inspection.');
    const target = selected(plan.destination.path,entry.destinationPath,true);
    if (target.stat) fail('destination changed during apply; preserve partial output.');
    fs.mkdirSync(path.dirname(target.file),{recursive:true});
    selected(plan.destination.path,entry.destinationPath,true);
    const fd = fs.openSync(target.file,'wx',0o600);
    try { fs.writeFileSync(fd,input.bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (fileSnapshot(target.file).snapshot.sha256 !== entry.source.sha256) fail('destination readback failed; preserve partial output.');
    created.push(entry.destinationPath);
  }
  checkRoots(plan);
  checkSources(plan);
  for (const entry of copies) if (fileSnapshot(selected(plan.destination.path,entry.destinationPath,true).file).snapshot.sha256 !== entry.source.sha256) fail('final readback failed.');
  if (!fileSnapshot(receiptPath).bytes.equals(receiptBytes)) fail('receipt readback failed.');
  return {ok:true,id:plan.id,created,reconciled,verified:copies.map(e => e.destinationPath),receipt:receiptName,sourcePreserved:true,archived:false};
}
