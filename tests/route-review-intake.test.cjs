'use strict';
const test = require('node:test');
const assert = require('node:assert');

const load = () => import('../lib/route.mjs');
const skill = (name, owner, description) => ({name, owner, run_by: 'assistant', routable: true, status: 'active', source: 'plant', path: `skills/${name}/SKILL.md`, description});
const SHIP = skill('dev-story-ship', 'developer', 'Ships one story to a pull request and readies it for review.');
const REVIEW = skill('peer-review', 'reviewer', 'Peer Review: sends the PR review card to the reviewer and returns the reviewed revision.');
const REFINE = skill('refine-backlog', 'refinement-coordinator', 'Refines open backlog issues ready for refinement.');
const BREAKDOWN = skill('break-down-stories', 'developer', 'Breaks a story down into Dev tasks.');

test('a review request goes to the review flow, never to a flow that ships', async () => {
  const {route} = await load();
  for (const request of ['review PR 7', 'peer review PR 7', 'please review the pull request']) {
    const r = route(request, [SHIP, REVIEW]);
    assert.deepStrictEqual([r.action, r.skill, r.owner], ['run', 'peer-review', 'reviewer'], request);
    assert.ok(!r.candidates.some(c => c.skill === 'dev-story-ship'), request);
  }
});

test('without a review flow, a review request is a question, never a shipping flow', async () => {
  const {route} = await load();
  for (const request of ['review PR 7', 'peer review PR 7']) {
    const r = route(request, [SHIP, REFINE]);
    assert.strictEqual(r.action, 'ask', request);
    assert.strictEqual(r.skill, null);
    assert.ok(!r.candidates.some(c => /ship/.test(c.skill)), request);
    assert.match(r.meta.question, /review/);
  }
});

test('shipping requests still reach the shipping flow', async () => {
  const {route} = await load();
  assert.strictEqual(route('ship the login fix', [SHIP, REVIEW]).skill, 'dev-story-ship');
});

test('named items always go to intake: their state decides, a named flow is only requested', async () => {
  const {route} = await load();
  const refine = route('refine issue #12', [REFINE, BREAKDOWN]);
  assert.deepStrictEqual([refine.action, refine.skill, refine.confidence, refine.owner], ['issue', null, 'from-item-state', 'gardener']);
  assert.deepStrictEqual([refine.requested, refine.hint], ['refine-backlog', 'refine-backlog']);
  assert.match(refine.meta.why, /route nowhere/);
  assert.deepStrictEqual(refine.refs, [{number: 12}]);
  const breakdown = route('break down story #5', [REFINE, BREAKDOWN]);
  assert.deepStrictEqual([breakdown.action, breakdown.confidence], ['issue', 'from-item-state']);
  const several = route('refine issues 5 and 6', [REFINE, BREAKDOWN]);
  assert.deepStrictEqual([several.action, several.refs.map(r => r.number)], ['issue', [5, 6]]);
});

test('a request without items keeps routing to its flow', async () => {
  const {route} = await load();
  const r = route('refine the backlog', [REFINE, BREAKDOWN]);
  assert.deepStrictEqual([r.action, r.skill], ['run', 'refine-backlog']);
});

test('an add request names one catalogued extension, or none', async () => {
  const {extensionIntent} = await load();
  const catalog = [{id: 'agentic-scrum', package: '@cadence-garden/agentic-scrum'}, {id: 'example-private', package: '@example-private/extension'}];
  for (const r of ['install agentic scrum', 'add Scrum', 'set up agentic-scrum please', 'get @cadence-garden/agentic-scrum']) assert.strictEqual(extensionIntent(r, catalog)?.id, 'agentic-scrum', r);
  assert.strictEqual(extensionIntent('install example-private', catalog)?.id, 'example-private');
  assert.strictEqual(extensionIntent('plan the scrum sprint', catalog), null, 'no add verb');
  assert.strictEqual(extensionIntent('install something', catalog), null);
  assert.strictEqual(extensionIntent('add scrum and example-private', catalog), null, 'two extensions: no guess');
});
