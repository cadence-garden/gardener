'use strict';
// layer/ is generated from agents/ by scripts/build-layer.mjs and committed. A role edit
// without a rebuild ships a layer whose role revision differs from what plants pin.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const walk = (dir, base = dir) => fs.existsSync(dir) ? fs.readdirSync(dir, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')]) : [];
// CADENCE_REQUIRE_BASE=1 (the CI composition job) turns a missing Assistant Base into a failure.
let hasBase = true; try { require.resolve('@cadence-garden/assistant-base/build', {paths: [root]}); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';

test('role files under agents/ and layer/payload/agents/ match both ways', () => {
  const roles = fs.readdirSync(path.join(root, 'agents'), {withFileTypes: true}).filter(e => e.isDirectory()).map(e => e.name);
  const src = roles.flatMap(r => walk(path.join(root, 'agents', r)).map(f => r + '/' + f)).sort();
  const out = walk(path.join(root, 'layer', 'payload', 'agents')).sort();
  assert.deepStrictEqual(out, src, 'layer/payload/agents/ has a different file set (run npm run build)');
  const drift = src.filter(f => !fs.readFileSync(path.join(root, 'layer', 'payload', 'agents', f)).equals(fs.readFileSync(path.join(root, 'agents', f))));
  assert.deepStrictEqual(drift, []);
});

test('a fresh build of the layer equals the committed layer/ (traits, prior revisions, manifest)', {skip: needBase}, async () => {
  const {buildLayer} = await import('../scripts/build-layer.mjs');
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'layer-sync-')), 'layer');
  buildLayer({out});
  const committed = path.join(root, 'layer');
  assert.deepStrictEqual(walk(out).sort(), walk(committed).sort());
  const drift = walk(out).filter(f => !fs.readFileSync(path.join(out, f)).equals(fs.readFileSync(path.join(committed, f))));
  assert.deepStrictEqual(drift, [], 'layer/ differs from a fresh build (run npm run build)');
});
