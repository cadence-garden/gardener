'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const load = () => import('../lib/unattended.mjs');
const garden = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'unattended-')));
const now = new Date('2026-12-14T03:00:00Z');

test('unattended is off unless the flag or the environment turns it on', async () => {
  const {unattendedState} = await load();
  assert.deepStrictEqual(unattendedState({env: {}}), {active: false});
  assert.deepStrictEqual(unattendedState({env: {CADENCE_UNATTENDED: '0'}}), {active: false});
  const env = unattendedState({env: {CADENCE_UNATTENDED: 'true'}, now});
  assert.deepStrictEqual([env.active, env.source, env.runId, env.report], [true, 'env', 'unattended-2026-12-14', '.cadence/runs/unattended-2026-12-14/parked.jsonl']);
  const flag = unattendedState({flag: true, runId: 'night-7', env: {}});
  assert.deepStrictEqual([flag.source, flag.runId], ['flag', 'night-7']);
  assert.match(flag.rule, /Never ask the person and never wait/);
  assert.match(flag.rule, /never a handoff to a person/);
  assert.throws(() => unattendedState({flag: true, runId: '../escape', env: {}}), /run ID/);
});

test('park records a question once and the report lists it; nothing asks', async () => {
  const {unattendedState, park, parkedReport} = await load();
  const root = garden(), state = unattendedState({flag: true, runId: 'night-1', env: {}});
  const first = park(root, state, {question: 'Monday or Tuesday?', owner: 'user', options: ['Monday', 'Tuesday'], at: '2026-12-14T03:00:00Z'});
  assert.deepStrictEqual([first.status, first.asked, first.writes], ['parked', false, ['.cadence/runs/night-1/parked.jsonl']]);
  const again = park(root, state, {question: 'Monday or Tuesday?', options: ['Monday', 'Tuesday']});
  assert.deepStrictEqual([again.status, again.writes], ['already-parked', []]);
  park(root, state, {question: 'Monday or Tuesday?', item: '#12'});
  const report = parkedReport(root, state);
  assert.strictEqual(report.count, 2);
  assert.deepStrictEqual(report.parked.map(p => p.item), [null, '#12']);
});

test('park refuses outside an unattended run and returns an incomplete question unexecuted', async () => {
  const {unattendedState, park, parkedReport} = await load();
  const root = garden();
  assert.strictEqual(park(root, {active: false}, {question: 'x'}).status, 'not-unattended');
  assert.strictEqual(parkedReport(root, {active: false}).status, 'not-unattended');
  const state = unattendedState({flag: true, runId: 'night-2', env: {}});
  assert.deepStrictEqual(park(root, state, {}).missing, ['question']);
  assert.strictEqual(park(root, state, {question: 'x', options: [1]}).status, 'returned-unexecuted');
  assert.deepStrictEqual(fs.readdirSync(root), [], 'nothing written');
});

test('park keeps an optional reason with the question', async () => {
  const {unattendedState, park} = await load();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'park-why-'));
  const state = unattendedState({flag: true, runId: 'why-1'});
  assert.strictEqual(park(root, state, {question: 'Which board?', why: ' only the owner knows '}).entry.why, 'only the owner knows');
  assert.strictEqual('why' in park(root, state, {question: 'Other?'}).entry, false);
});
