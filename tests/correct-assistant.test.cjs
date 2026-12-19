'use strict';
// A wrong behaviour is corrected in its description; the plain Gardener says what needs the extension.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\s+/g, ' ');

test('behavior.correct selects the correction module, and a greeting does not', async () => {
  const {selectGardenerContext, gardenerModules} = await import('../lib/contextual-conduct.mjs');
  const shared = [{id: 'correction', triggers: ['behavior.correct']}];
  const text = value => JSON.stringify(value);
  assert.match(text(selectGardenerContext(['behavior.correct'], shared)), /gardener\.correct/);
  assert.match(text(selectGardenerContext(['assistant.correct'], shared)), /gardener\.correct/);
  assert.doesNotMatch(text(selectGardenerContext(['request.receive'], shared)), /gardener\.correct/);
  for (const r of gardenerModules.find(m => m.id === 'gardener.correct').resources) assert.ok(fs.existsSync(path.join(root, r)), r);
});

test('the correction covers custom and installed assistants and the case without an authoring extension', () => {
  const body = read('bootstrap/references/correct-assistant.md');
  for (const part of [/A reminder, a line in a brief or a memory entry lasts one chat and corrects nothing/, /An assistant without a description gets one first/, /Without an authoring extension you cannot regenerate an assistant/, /Never edit its generated files/, /without asking the owner/, /a change to the protections is prepared, and the owner puts it into force/]) assert.match(body, part);
});

test('no shipped text invites another mechanism after a denial', () => {
  for (const rel of ['agents/gardener/core.md', 'layer/payload/agents/gardener/core.md']) {
    assert.doesNotMatch(read(rel), /another mechanism after a denial/, rel);
    assert.match(read(rel), /a refusal by a guard or the host ends that step: never reach its effect another way/, rel);
  }
});
