'use strict';
const test = require('node:test');
const assert = require('node:assert');

const load = () => import('../lib/question-resolve.mjs');
const handoff = {requestId: 'r1', caller: 'gardener', scope: 'sprint planning', inputs: {sprint: 'Sprint 4', velocity: 5, candidates: ['#21', '#22']}};

test('the handoff field that answers a question is found by what the question asks for', async () => {
  const {fromHandoff} = await load();
  for (const q of ['What velocity should I plan Sprint 4 with?', 'What is the team velocity?', 'Velocity?'])
    assert.strictEqual(fromHandoff(handoff, {question: q}).found?.path, 'inputs.velocity', q);
  assert.strictEqual(fromHandoff(handoff, {question: 'Which candidates are in scope?'}).found?.path, 'inputs.candidates');
  assert.strictEqual(fromHandoff(handoff, {question: 'x', asksFor: 'velocity'}).found?.value, 5, 'a structured asks_for names the field exactly');
});

test('no answer is invented: a who-question, an unknown field, envelope fields and stated values stay unanswered', async () => {
  const {fromHandoff} = await load();
  assert.strictEqual(fromHandoff(handoff, {question: 'Who approves the sprint goal wording?'}).found, undefined);
  assert.strictEqual(fromHandoff(handoff, {question: 'What is the release date?'}).found, undefined);
  assert.strictEqual(fromHandoff(handoff, {question: 'What scope do I have?'}).found, undefined, 'scope is envelope, not an answer');
  assert.strictEqual(fromHandoff({inputs: {sprint: 'Sprint 4'}}, {question: 'Sprint 4 sprint?'}).found, undefined, 'the asker already states the value');
});
