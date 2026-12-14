'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {decide} = require('../bootstrap/hooks/delegate-ask-guard.cjs');
const hook = path.join(__dirname, '..', 'bootstrap', 'hooks', 'delegate-ask-guard.cjs');

test('a delegate session cannot ask the person; the top Gardener can', () => {
  const ask = {tool_name: 'AskUserQuestion', tool_input: {}};
  for (const env of [{CADENCE_ROLE: 'product-owner'}, {CADENCE_ROLE: 'qa'}, {CADENCE_DELEGATE: '1'}, {CADENCE_ROLE: 'gardener', CADENCE_DELEGATE: 'true'}])
    assert.strictEqual(decide(ask, env)?.hookSpecificOutput.permissionDecision, 'deny', JSON.stringify(env));
  for (const env of [{}, {CADENCE_ROLE: 'gardener'}, {CADENCE_ROLE: ' '}]) assert.strictEqual(decide(ask, env), null, JSON.stringify(env));
  assert.strictEqual(decide({tool_name: 'Read'}, {CADENCE_ROLE: 'product-owner'}), null, 'other tools follow the normal rules');
});

test('as a hook process it denies by stdout and stays silent otherwise', () => {
  const run = env => spawnSync(process.execPath, [hook], {input: JSON.stringify({tool_name: 'AskUserQuestion'}), env: {...process.env, CADENCE_ROLE: '', CADENCE_DELEGATE: '', ...env}, encoding: 'utf8'});
  assert.match(run({CADENCE_ROLE: 'senior-developer'}).stdout, /"permissionDecision":"deny"/);
  assert.strictEqual(run({}).stdout, '');
});
