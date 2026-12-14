'use strict';
const test = require('node:test');
const assert = require('node:assert');

test('execution mode: test only with CADENCE_EXECUTION_MODE=test; the run ID is required, never guessed', async () => {
  const {executionModeState, testHandoff} = await import('../lib/execution-mode.mjs');
  assert.deepStrictEqual(executionModeState({env: {}}), {active: false});
  assert.deepStrictEqual(executionModeState({env: {CADENCE_EXECUTION_MODE: 'full'}}), {active: false});
  const on = executionModeState({env: {CADENCE_EXECUTION_MODE: 'Test', CADENCE_TEST_RUN: 'r1'}});
  assert.deepStrictEqual([on.active, on.mode, on.runId, on.module, on.trigger, on.blocked], [true, 'test', 'r1', 'base-assistant.test-mode', 'execution.test', undefined]);
  const missing = executionModeState({env: {CADENCE_EXECUTION_MODE: 'test', CADENCE_TEST_RUN: 'bad id'}});
  assert.deepStrictEqual([missing.active, missing.runId], [true, null]);
  assert.match(missing.blocked, /do not guess/);
  const h = testHandoff(on, {requestId: 'q 1', skill: 'plan-sprint', outcome: 'x', caller: 'gardener'}, 'product-owner');
  assert.deepStrictEqual(h, {to_role: 'product-owner', skill_id: 'plan-sprint', ticket: 'skill', inputs: ['caller', 'outcome', 'requestId', 'skill'], call_id: 'r1.q-1'});
});

test('execution mode: an unattended test run traces a parked question in would, never as a handoff to a person', async () => {
  const {executionModeState} = await import('../lib/execution-mode.mjs');
  const env = {CADENCE_EXECUTION_MODE: 'test', CADENCE_TEST_RUN: 'r1'};
  assert.doesNotMatch(executionModeState({env}).rule, /parked/);
  assert.match(executionModeState({env, unattended: true}).rule, /parked, not handed off; trace the park in `would`/);
});
