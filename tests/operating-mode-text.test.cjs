'use strict';
// The mode Skill, the mode file and the role core say the same about what reaches the user.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\s+/g, ' ');
const mode = JSON.parse(fs.readFileSync(path.join(root, 'bootstrap/modes/accountable.json'), 'utf8'));

test('the mode Skill states the own-decisions rule and the lists of the mode file', () => {
  const skill = read('bootstrap/skills/operating-modes/SKILL.md');
  assert.ok(skill.includes(mode.rules.find(r => r.id === 'own-decisions').text));
  for (const item of [...mode.asked, ...mode.notAsked]) assert.ok(skill.includes(item), item);
});

test('the role core names every case in which the user is asked', () => {
  const core = read('agents/gardener/core.md');
  for (const item of mode.asked) assert.ok(core.includes(item), item);
});

test('work waits only for its checks, and the irreversible steps are listed', () => {
  const rule = mode.rules.find(r => r.id === 'own-decisions').text, core = read('agents/gardener/core.md');
  assert.match(rule, /Work never waits for a person, only for its checks/);
  assert.match(core, /work never waits for a person, only for its checks/);
  for (const step of ['deleting without a backup', 'sending messages', 'publishing or releasing', 'paying', 'accepting terms', 'rewriting shared history', 'changing access or security', 'exposing personal data', 'in doubt, a step counts as irreversible', 'permits exactly what it names', 'a task to prepare it permits no publishing']) assert.ok(rule.includes(step), step);
  assert.match(core, /`own-decisions` rule lists the irreversible steps/);
});
