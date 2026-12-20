'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const garden = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-')); fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'garden', private: true})); return root; };
test('the migration copies custom assistants through the permit and never overwrites', async () => {
  const {copyCustom} = await import('../lib/bridge.mjs');
  const root = garden();
  fs.mkdirSync(path.join(root, 'agents/helper/modules'), {recursive: true});
  fs.writeFileSync(path.join(root, 'agents/helper/core.md'), 'core');
  fs.writeFileSync(path.join(root, 'agents/helper/modules/a.md'), 'a');
  const written = copyCustom(root, 'agents/helper', '.cadence/custom/agents/helper');
  assert.deepStrictEqual(written.sort(), ['.cadence/custom/agents/helper/core.md', '.cadence/custom/agents/helper/modules/a.md']);
  fs.writeFileSync(path.join(root, '.cadence/custom/agents/helper/core.md'), 'mine');
  assert.throws(() => copyCustom(root, 'agents/helper', '.cadence/custom/agents/helper'), /never overwrites/);
  assert.strictEqual(fs.readFileSync(path.join(root, '.cadence/custom/agents/helper/core.md'), 'utf8'), 'mine');
});
test('the migration records the default mode only when the settings file is absent', async () => {
  const {createModeSettingIfAbsent} = await import('../lib/modes.mjs');
  const root = garden();
  assert.deepStrictEqual(createModeSettingIfAbsent(root), {written: true, mode: 'accountable'});
  const file = path.join(root, '.cadence/custom/gardener/settings.json');
  fs.writeFileSync(file, JSON.stringify({usage_guard: {configured: true}}));
  assert.deepStrictEqual(createModeSettingIfAbsent(root), {written: false});
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {usage_guard: {configured: true}});
});
test('only the mode, usage-guard and migration code holds a custom-folder permit', () => {
  const lib = path.join(__dirname, '../lib');
  const holders = fs.readdirSync(lib).filter(f => /USER_SETTING|BRIDGE_MOVE/.test(fs.readFileSync(path.join(lib, f), 'utf8'))).sort();
  assert.deepStrictEqual(holders, ['bridge.mjs', 'files.mjs', 'modes.mjs', 'usage-guard.mjs']);
  const bridge = fs.readFileSync(path.join(lib, 'bridge.mjs'), 'utf8');
  assert.ok(!/USER_SETTING/.test(bridge), 'the migration never saves user settings through the command permit');
});
test('setup, prepare and doctor leave .cadence/custom unchanged', async () => {
  const {output} = await import('../lib/files.mjs');
  const {roleWarnings} = await import('../lib/doctor.mjs');
  const root = garden();
  for (const rel of ['.cadence/custom/agents/x/core.md', '.cadence/./custom/a.md', '.cadence//custom/a.md', '.cadence/custom/gardener/settings.json']) assert.throws(() => output(root, rel), /never written/);
  fs.mkdirSync(path.join(root, '.cadence/custom/agents/x'), {recursive: true});
  fs.writeFileSync(path.join(root, '.cadence/custom/agents/x/core.md'), 'mine');
  const before = fs.readdirSync(path.join(root, '.cadence/custom'), {recursive: true}).sort();
  roleWarnings(root);
  assert.deepStrictEqual(fs.readdirSync(path.join(root, '.cadence/custom'), {recursive: true}).sort(), before);
  assert.strictEqual(fs.readFileSync(path.join(root, '.cadence/custom/agents/x/core.md'), 'utf8'), 'mine');
});
test('doctor flags missing project additions and ignores invalid pending role ids', async () => {
  const {roleWarnings} = await import('../lib/doctor.mjs');
  const root = garden();
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'garden', cadence: {projectAdditions: [{path: 'gone/core.md', required: true}, {path: '../outside.md'}]}}));
  fs.mkdirSync(path.join(root, '.cadence/pending'), {recursive: true});
  fs.writeFileSync(path.join(root, '.cadence/pending/role-regeneration.json'), JSON.stringify({schema: 'cadence-role-regeneration-pending-v1', roles: [{id: '../escape', decided: 'migrate'}]}));
  const w = roleWarnings(root);
  assert.ok(w.some(x => /gone\/core\.md .*missing; assistants work without it, and their first answer says so/.test(x)), JSON.stringify(w));
  assert.ok(w.some(x => /\.\.\/outside\.md points outside/.test(x)));
  assert.ok(w.some(x => /not a valid role id/.test(x)));
  assert.ok(!w.some(x => /Role \.\.\/escape /.test(x)));
});
