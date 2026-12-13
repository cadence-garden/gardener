'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
test('new projects get no registry token file', async () => {
  const {plan} = await import('../lib/prepare.mjs');
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-'));
  const p = plan({dest, plantSpec: '1.0.0', plantName: '@cadence-garden/agentic-scrum', gardenerSpec: '1.0.0'});
  assert.ok(!p.actions.some(a => a.path === '.npmrc'));
  assert.ok(!JSON.stringify(p.actions).includes('_authToken'));
});
test('the custom assistants folder is never a Gardener output', async () => {
  const {output, CUSTOM_ROOT} = await import('../lib/files.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-'));
  for (const rel of [CUSTOM_ROOT, CUSTOM_ROOT + '/agents/x/core.md', '.cadence/Custom/skills/y/SKILL.md', './.cadence/custom/a.md']) assert.throws(() => output(root, rel), /never written/);
  assert.doesNotThrow(() => output(root, '.cadence/work-plan.md'));
});
test('an optional UI is never added', async () => {
  const {plan} = await import('../lib/prepare.mjs');
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-'));
  assert.throws(() => plan({dest, plantSpec: '1.0.0', plantName: '@cadence-garden/agentic-scrum', gardenerSpec: '1.0.0', uiSpec: '1.0.0'}), /optional UI is not included/);
  assert.throws(() => plan({dest, plantSpec: '1.0.0', plantName: '@cadence-garden/agentic-scrum', gardenerSpec: '1.0.0', uiSpec: 'file:ui.tgz'}), /optional UI is not included/);
});
const pendingGarden = record => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'garden', private: true}));
  if (record !== undefined) {
    fs.mkdirSync(path.join(root, '.cadence/pending'), {recursive: true});
    fs.writeFileSync(path.join(root, '.cadence/pending/role-regeneration.json'), JSON.stringify(record));
  }
  return root;
};
test('mode and usage-guard commands may save only their own files under .cadence/custom', async () => {
  const {switchMode, createMode, customModes} = await import('../lib/modes.mjs');
  const {writeUsageGuard} = await import('../lib/usage-guard.mjs');
  const root = pendingGarden();
  const sw = switchMode(root, 'accountable');
  assert.ok(sw.ok, JSON.stringify(sw));
  assert.ok(fs.existsSync(path.join(root, '.cadence/custom/gardener/settings.json')));
  const cm = createMode(root, {id: 'my-mode', extends: 'accountable', add: [{id: 'short-replies', text: 'Keep replies short.'}]}, {how: 'extends'});
  assert.ok(cm.ok, JSON.stringify(cm));
  assert.ok(fs.existsSync(path.join(root, '.cadence/custom/gardener/modes/my-mode.json')));
  assert.ok(customModes(root).has ? customModes(root).has('my-mode') : JSON.stringify(customModes(root)).includes('my-mode'));
  assert.doesNotThrow(() => writeUsageGuard(root, {}));
});
test('setup, migration and prepare paths never write under .cadence/custom', async () => {
  const {output, readPath, USER_SETTING} = await import('../lib/files.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-'));
  for (const rel of ['.cadence/custom/gardener/settings.json', '.cadence/custom/gardener/modes/x.json']) {
    assert.throws(() => output(root, rel), /never written/);
    assert.doesNotThrow(() => output(root, rel, USER_SETTING));
    assert.doesNotThrow(() => readPath(root, rel));
  }
  for (const rel of ['.cadence/custom/agents/x/core.md', '.cadence/custom/skills/y/SKILL.md', '.cadence/custom/gardener/other.json', '.cadence/custom/gardener/modes/sub/x.json', '.cadence/custom/notes.md']) {
    assert.throws(() => output(root, rel), /never written/);
    assert.throws(() => output(root, rel, USER_SETTING), /never written/);
  }
  assert.throws(() => output(root, '.cadence/custom/gardener/settings.json', 'user-recorded-setting'), /never written/);
});
test('doctor warns once per role listed for regeneration, with decision and action', async () => {
  const {roleWarnings} = await import('../lib/doctor.mjs');
  const root = pendingGarden({schema: 'cadence-role-regeneration-pending-v1', roles: [
    {id: 'map-coordinator', path: 'agents/map-coordinator/', decided: 'migrate', action: 're-author it with role-create'},
    {id: 'notes-helper', decided: 'migrate', action: 're-author it with role-create'},
  ]});
  const w = roleWarnings(root).filter(x => x.includes('role-regeneration.json'));
  assert.strictEqual(w.length, 2);
  for (const id of ['map-coordinator', 'notes-helper']) {
    const mine = w.filter(x => x.includes('Role ' + id + ' '));
    assert.strictEqual(mine.length, 1);
    assert.match(mine[0], /decision: migrate/);
    assert.match(mine[0], /re-author it with role-create/);
  }
});
test('doctor gives no regeneration warning without a record or with an empty one', async () => {
  const {roleWarnings} = await import('../lib/doctor.mjs');
  for (const record of [undefined, {schema: 'cadence-role-regeneration-pending-v1', roles: []}]) {
    assert.deepStrictEqual(roleWarnings(pendingGarden(record)).filter(x => x.includes('role-regeneration')), []);
  }
});
