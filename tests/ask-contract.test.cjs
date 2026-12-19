'use strict';
// The Gardener asks the user only for the closed list, once, and work never waits for the answer.
// The startup core, the role core, the default mode and the working patterns must agree.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\s+/g, ' ');
const CLASSES = [/no recorded rule|unsettled decision/i, /undone cheaply|cheap undo/i, /fact (that exists )?in no (reachable )?source/i, /sign-in/i, /payment/i, /physical action/i, /irreversible or outside effect/i, /standing permission/i, /change to (the|a) protections?/i];
const SOURCES = ['bootstrap/core.md', 'agents/gardener/core.md', 'layer/payload/agents/gardener/core.md',
  'bootstrap/references/orient-and-report.md', 'bootstrap/modes/accountable.json', 'bootstrap/skills/operating-modes/SKILL.md'];

test('every Gardener text names the whole closed list', () => {
  for (const f of SOURCES) for (const c of CLASSES) assert.match(read(f), c, `${f} lacks ${c}`);
});

test('the removed stops stay removed', () => {
  const REMOVED = [/Ask before material technical choices/i, /ask one approval question/i, /then ask one focused question/i, /decisions on goals/i];
  for (const f of SOURCES) for (const r of REMOVED) assert.doesNotMatch(read(f), r, f);
});

test('never wait, ask once, answer delegates', () => {
  assert.match(read('bootstrap/core.md'), /Work never waits for an answer/);
  assert.match(read('bootstrap/core.md'), /Answer delegates' questions yourself/);
  for (const f of ['bootstrap/core.md', 'agents/gardener/core.md']) assert.match(read(f), /ask once/i, f);
  assert.match(read('bootstrap/references/orient-and-report.md'), /Do not repeat an open question in later turns/);
});

test('the mode Skill states the same own-decisions rule as the mode file', () => {
  const rule = JSON.parse(fs.readFileSync(path.join(root, 'bootstrap/modes/accountable.json'), 'utf8')).rules.find(r => r.id === 'own-decisions').text;
  assert.ok(read('bootstrap/skills/operating-modes/SKILL.md').includes(rule));
});
