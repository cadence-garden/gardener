'use strict';
// A request that is nothing but a plain outside write goes to Publisher, never as a question to the
// person. Everything else keeps its own route.
const test = require('node:test');
const assert = require('node:assert');

const SKILLS = [
  {name: 'plan-sprint-scrum', description: 'Create the plan of the next sprint.', routable: true, owner: 'product-owner'},
  {name: 'validation-backlog-bug-file', description: 'File a bug with evidence.', routable: true, owner: 'qa'},
  {name: 'agent-create', description: 'Create an assistant from its issue.', routable: true, owner: 'gardener'},
  {name: 'delivery-story-ship', description: 'Implement an item and ship its pull request.', routable: true, owner: 'senior-developer'},
];
test('a request that is only an outside write goes to Publisher', async () => {
  const {route} = await import('../lib/route.mjs');
  for (const q of ['create a GitHub issue', 'Create an issue.', 'create an issue about the slow login', 'please create an issue about the next sprint plan', 'open a ticket titled "Login is slow"',
    'Post a comment saying thanks', 'post a comment on the PR', 'add a comment to the issue: done', 'add a label to the issue', 'close the ticket', 'update the issue', 'close the PR', 'Please comment on the discussion', 'create an issue in the repository about caching and speed']) {
    for (const skills of [SKILLS, []]) {
      const r = route(q, skills);
      assert.deepStrictEqual([r.action, r.owner, r.skill], ['publish', 'publisher', null], q + ': ' + JSON.stringify(r));
    }
  }
});
test('anything else is never handed to Publisher, nor to a Skill that only shares the verb', async () => {
  const {route} = await import('../lib/route.mjs');
  const other = [
    // work in the project's files
    'create a ticket validator script', 'create an issue template', 'add a label to the login button', 'add a comment field to the form', 'add a unit test for the ticket parser', 'update the README section about labels',
    'set the label color in the CSS', 'delete the comment at the top of main.js', 'add comments to the code', 'add a comment to the function', 'add a label', 'update the comment', 'write a poem',
    // a draft, or reading
    'draft an issue about the login bug, do not post it', "create an issue about the login bug, but don't post it", 'open the ticket and tell me what it says', 'open the ticket',
    // irreversible, or released work
    'delete all issues in the repository', 'delete the issue', 'remove the milestone', 'close all issues', 'close the PR and release the version', 'merge the pull request', 'create a release',
    // shipping, reviewing, more than one request
    'open a PR with my changes', 'open a pull request', 'review a pull request', 'create an issue about caching and then fix it', 'create tickets for the epic',
  ];
  for (const q of other) for (const skills of [SKILLS, []]) {
    const r = route(q, skills);
    assert.notStrictEqual(r.action, 'publish', q);
    if (q !== 'create a release') assert.notStrictEqual(r.skill, 'agent-create', q);
  }
  assert.strictEqual(route('open a PR with my changes', SKILLS).skill, 'delivery-story-ship');
});
test('a fitting Skill, named items and questions keep their routes', async () => {
  const {route} = await import('../lib/route.mjs');
  assert.strictEqual(route('file a bug about the login', SKILLS).skill, 'validation-backlog-bug-file');
  assert.strictEqual(route('plan the sprint', SKILLS).skill, 'plan-sprint-scrum');
  assert.strictEqual(route('create a new agent', SKILLS).skill, 'agent-create');
  assert.strictEqual(route('close #12', SKILLS).action, 'issue');
  assert.strictEqual(route('how do I create an issue?', SKILLS).action, 'answer');
  const own = {name: 'backlog-issue-create', description: 'Write one backlog item.', routable: true, owner: 'product-owner'};
  assert.strictEqual(route('create an issue', [...SKILLS, own]).skill, 'backlog-issue-create', 'a Skill made for this write comes first');
});
