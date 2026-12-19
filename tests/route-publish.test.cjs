'use strict';
// A plain outside write is a request for Publisher, never a question to the person.
const test = require('node:test');
const assert = require('node:assert');

const SKILLS = [
  {name: 'plan-sprint-scrum', description: 'Create the plan of the next sprint.', routable: true, owner: 'product-owner'},
  {name: 'validation-backlog-bug-file', description: 'File a bug with evidence.', routable: true, owner: 'qa'},
  {name: 'agent-create', description: 'Create an assistant from its issue.', routable: true, owner: 'gardener'},
  {name: 'epic-breakdown', description: 'Break an epic down into items.', routable: true, owner: 'architect'},
  {name: 'senior-dev-ship-pr', description: 'Implement an item and ship its pull request.', routable: true, owner: 'senior-developer'},
];
test('outside writes without a fitting Skill go to Publisher', async () => {
  const {route} = await import('../lib/route.mjs');
  for (const q of ['create a GitHub issue', 'create an issue about the slow login', 'Post a comment saying thanks', 'add a label to the issue', 'Post a comment on the PR', 'open a pull request for this branch', 'please create an issue about the next sprint plan', 'close the ticket', 'Please comment on the discussion']) {
    for (const skills of [SKILLS, []]) {
      const r = route(q, skills);
      assert.deepStrictEqual([r.action, r.owner, r.skill], ['publish', 'publisher', null], q + ': ' + JSON.stringify(r));
    }
  }
});
test('a fitting Skill, named items, questions and work in files keep their routes', async () => {
  const {route} = await import('../lib/route.mjs');
  assert.strictEqual(route('file a bug about the login', SKILLS).skill, 'validation-backlog-bug-file');
  assert.strictEqual(route('plan the sprint', SKILLS).skill, 'plan-sprint-scrum');
  assert.strictEqual(route('close #12', SKILLS).action, 'issue');
  assert.strictEqual(route('how do I create an issue?', SKILLS).action, 'answer');
  assert.strictEqual(route('create tickets to break down the epic', SKILLS).skill, 'epic-breakdown');
  const near = route('create tickets for the epic', SKILLS);
  assert.deepStrictEqual([near.action, near.candidates[0].skill], ['publish', 'epic-breakdown'], 'a weaker match is named, not hidden');
  assert.strictEqual(route('create an agent from the issue', SKILLS).skill, 'agent-create');
  const own = {name: 'backlog-issue-create', description: 'Write one backlog item.', routable: true, owner: 'product-owner'};
  assert.strictEqual(route('create an issue', [...SKILLS, own]).action === 'publish', false, 'a Skill made for this write is considered');
  for (const q of ['add comments to the code', 'write a poem', 'merge the pull request', 'review a pull request']) assert.notStrictEqual(route(q, SKILLS).action, 'publish', q);
});
