import fs from 'node:fs';
import path from 'node:path';
import semver from 'semver';

// A garden needs exactly one copy of the Gardener and of the Assistant Base, at versions
// the installed plant accepts (its peerDependencies). Read-only: it walks node_modules
// and reports problems that name the command which aligns the garden.
export const SHARED = ['@cadence-garden/gardener', '@cadence-garden/assistant-base'];
const GARDENER = SHARED[0];

const safe = fn => { try { return fn(); } catch { return null; } };
const readPackage = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return null; } };

// Every installed copy of each shared package, nested ones included.
export function installedCopies(root) {
  const found = Object.fromEntries(SHARED.map(n => [n, []]));
  const seen = new Set();
  const visit = (modules, depth) => {
    if (depth > 12 || !fs.existsSync(modules)) return;
    let real; try { real = fs.realpathSync(modules); } catch { return; }
    if (seen.has(real)) return; seen.add(real);
    let entries; try { entries = fs.readdirSync(modules, {withFileTypes: true}); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || !(entry.isDirectory() || entry.isSymbolicLink())) continue;
      const base = path.join(modules, entry.name);
      let dirs = [base];
      if (entry.name.startsWith('@')) { try { dirs = fs.readdirSync(base, {withFileTypes: true}).filter(e => e.isDirectory() || e.isSymbolicLink()).map(e => path.join(base, e.name)); } catch { continue; } }
      for (const dir of dirs) {
        const pkg = readPackage(dir);
        if (pkg && found[pkg.name]) found[pkg.name].push({path: path.relative(root, dir).split(path.sep).join('/'), version: pkg.version});
        visit(path.join(dir, 'node_modules'), depth + 1);
      }
    }
  };
  visit(path.join(root, 'node_modules'), 0);
  return found;
}

// Problems for a garden at root with the given plant package name (or none).
export function installProblems(root, plant) {
  if (!fs.existsSync(path.join(root, 'node_modules'))) return [];
  const copies = installedCopies(root);
  const plantPkg = plant ? readPackage(path.join(root, 'node_modules', plant)) : null;
  const peers = plantPkg?.peerDependencies || {};
  const top = name => copies[name].find(c => c.path === 'node_modules/' + name) || null;
  // The Gardener pins its Assistant Base exactly, so aligning the Gardener aligns both.
  const range = peers[GARDENER];
  const current = top(GARDENER)?.version;
  // A plant without peer ranges (before 0.1.8) pins its own Gardener: align on that pin.
  const pinned = plantPkg?.dependencies?.[GARDENER];
  const target = range ? (current && safe(() => semver.satisfies(current, range)) ? current : safe(() => semver.minVersion(range)?.version)) : (pinned || current);
  const fix = 'Run `npm install --save-exact ' + [plantPkg ? plant + '@' + plantPkg.version : null, target ? GARDENER + '@' + target : null].filter(Boolean).join(' ') + '`, then `npm dedupe`.';
  const problems = [];
  for (const name of SHARED) {
    const list = copies[name];
    if (list.length > 1) problems.push(`${name} is installed ${list.length} times (${list.map(c => c.path + '@' + c.version).join(', ')}); a garden needs exactly one copy. ${fix}`);
    const installed = top(name);
    if (installed && peers[name] && !safe(() => semver.satisfies(installed.version, peers[name]))) problems.push(`${plant} ${plantPkg.version} needs ${name} ${peers[name]}, but ${installed.version} is installed. ${fix}`);
  }
  return problems;
}
