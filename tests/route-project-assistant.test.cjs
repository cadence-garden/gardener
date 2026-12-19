'use strict';
// `route` and the project's own assistants: a fitting request goes to one, its ID as an ordinary word
// does not, and a Skill that fits better keeps the request.
const test = require('node:test');
const assert = require('node:assert');

const skill = (name, description) => ({name, description, routable: true, owner: 'dev', run_by: 'assistant', source: 'plant', entry: 'public'});
const skills = [skill('review-pull-request', 'Review a pull request.'), skill('plan-sprint', 'Plan the next sprint.')];
async function ask(request, assistants) {
  const {route} = await import('../lib/route.mjs'), {customEntries, customRoute} = await import('../lib/custom-roles.mjs');
  const list = assistants.map(([id, responsibility, operations]) => ({id, responsibility, operations}));
  return customRoute(route(request, [...skills, ...customEntries(list)]), list, id => 'brief ' + id);
}
const TESTER = ['tester', 'Try the recipes of the cookbook in the kitchen.', ['recipe.try']], TRIPS = ['trip-planner', 'Plan family trips and book nothing.', ['trip.plan']];

test('a fitting request, or one that names it, goes to the assistant with its command', async () => {
  for (const request of ['try the cookbook recipe in the kitchen', 'ask the tester what is open', 'give this to the tester agent', '/tester soup', '@tester soup']) {
    const r = await ask(request, [TESTER, TRIPS]);
    assert.deepStrictEqual([r.action, r.assistant, r.skill, r.command], ['run', 'tester', null, 'brief tester'], request);
  }
  for (const request of ['trip-planner: Berlin in May', 'let the trip planner look at Berlin', 'plan a family trip to Berlin']) assert.strictEqual((await ask(request, [TESTER, TRIPS])).assistant, 'trip-planner', request);
});

test('its ID as an ordinary word, a question and a better Skill do not go to it', async () => {
  for (const request of ['the tester found a crash, look into it', 'what does the tester do?', 'plan the sprint', 'review the pull request']) assert.notStrictEqual((await ask(request, [TESTER, TRIPS])).assistant, 'tester', request);
  assert.strictEqual((await ask('plan the sprint', [TESTER, TRIPS])).skill, 'plan-sprint');
  assert.strictEqual((await ask('review the pull request', [TESTER])).skill, 'review-pull-request');
});

test('items that the request names go with it; without it they are read first', async () => {
  const named = await ask('ask the tester to look at #12', [TESTER]);
  assert.deepStrictEqual([named.action, named.assistant, named.refs.length], ['run', 'tester', 1]);
  assert.strictEqual((await ask('look at #12', [TESTER])).action, 'issue');
});

test('an unclear request names the assistant among the candidates, never as a Skill', async () => {
  const r = await ask('plan something', [TRIPS]);
  for (const c of r.candidates) assert.ok(c.skill !== 'trip-planner');
  assert.ok(r.candidates.some(c => c.assistant === 'trip-planner'));
});
