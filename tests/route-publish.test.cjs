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
    // more than the deletion, or released work
    'delete all issues in the repository and close the milestone', 'delete the issue template', 'delete the ticket parser', 'close the PR and release the version', 'merge the pull request', 'create a release',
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
test('a deletion goes to Publisher with the remark that it cannot be undone', async () => {
  const {route} = await import('../lib/route.mjs');
  for (const q of ['delete all issues in the repository', 'delete the issue', 'remove the milestone', 'please delete the comment on the PR']) {
    const r = route(q, SKILLS);
    assert.strictEqual(r.action, 'publish', q);
    assert.match(r.irreversible, /^cannot be undone: it needs the permission of the user that covers exactly these items/, q);
  }
  for (const q of ['close all issues', 'remove the label from the issue', 'create an issue']) assert.strictEqual(route(q, SKILLS).irreversible, undefined, q);
});
test('an unclear request returns its candidates and a reason, and asks nothing', async () => {
  const {route} = await import('../lib/route.mjs');
  for (const q of ['add a label to the login button', 'create tickets for the epic', 'open a pull request', 'write a poem']) {
    const r = route(q, SKILLS);
    assert.ok(['ask', 'none'].includes(r.action), q + ': ' + r.action);
    assert.match(r.meta.why, /not a question for the user/, q);
    assert.strictEqual(r.meta.question, undefined, q);
  }
});
test('a Russian request is never guessed from a shared word: route asks for it in English', async () => {
  const {route} = await import('../lib/route.mjs');
  // "create an issue on GitHub", "close the PR", "post a comment on the PR", "delete all issues"
  for (const q of ['\u0441\u043e\u0437\u0434\u0430\u0439 issue \u0432 GitHub', '\u0437\u0430\u043a\u0440\u043e\u0439 PR', '\u043d\u0430\u043f\u0438\u0448\u0438 \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0439 \u043a PR', '\u0443\u0434\u0430\u043b\u0438 \u0432\u0441\u0435 issues']) {
    const r = route(q, SKILLS);
    assert.deepStrictEqual([r.action, r.skill], ['none', null], q);
    assert.match(r.meta.why, /again with the request in English/);
  }
  assert.strictEqual(route('/plan-sprint-scrum \u0441\u0435\u0433\u043e\u0434\u043d\u044f', SKILLS).skill, 'plan-sprint-scrum', 'a Skill named outright still runs');
  assert.strictEqual(route('\u0437\u0430\u043a\u0440\u043e\u0439 #12', SKILLS).action, 'issue', 'a named item is still read first');
  assert.strictEqual(route('create an issue about the caf\u00e9 page', SKILLS).action, 'publish', 'accents are Latin letters');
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
