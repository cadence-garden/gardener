// The Gardener layer's hook sets: Assistant Base (the communication contract) and the Gardener
// package itself. A plant's Gardener layer calls the same installer API (hook-sets.mjs) for its
// own family; this layer does not know them.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {PACKAGE_ROOT,metadata} from './files.mjs';
import {installHookSet,removeHookSet,checkHookSet,planHookSet} from './hook-sets.mjs';

export const LAYER = 'gardener';
export const GARDENER_HOOK_PACKAGES = ['@cadence-garden/assistant-base', metadata.name];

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

export function gardenerHooks(root, {action = 'status', yes = false, unattended = null, park = null} = {}) {
  if (action === 'install') {
    const sets = each(root, dir => installHookSet({project: root, packageDir: dir, layer: LAYER, yes, unattended, park}));
    const state = sets.every(s => s.state === 'installed') ? 'installed' : sets.some(s => s.state === 'consent-parked') ? 'consent-parked' : sets.some(s => s.state === 'consent-required') ? 'consent-required' : 'partial';
    return {ok: true, layer: LAYER, state, sets};
  }
  if (action === 'remove') return {ok: true, layer: LAYER, sets: each(root, dir => removeHookSet({project: root, packageDir: dir, layer: LAYER, yes}))};
  if (action === 'plan') return {ok: true, layer: LAYER, sets: each(root, dir => planHookSet({project: root, packageDir: dir, layer: LAYER}) || {state: 'none'})};
  const sets = each(root, dir => checkHookSet({project: root, packageDir: dir, layer: LAYER}) || {state: 'none'});
  return {ok: true, layer: LAYER, state: sets.every(s => s.state === 'ok') ? 'ok' : 'attention', sets};
}

// Doctor section: each layer's hook sets under that layer; warnings only, never problems.
export function hooksReport(root) {
  if (!fs.existsSync(path.join(root, 'package.json'))) return null;
  const r = gardenerHooks(root, {action: 'status'});
  return {[LAYER]: r.sets, warnings: r.sets.flatMap(s => s.warnings || [])};
}
