'use strict';
// Smoke test in a composed Agentic Scrum garden: a role that only Publisher calls answers every
// other caller with the handoff to Publisher, and Publisher's own path still works end to end.
const test = require('node:test');
const assert = require('node:assert');
const {skip, buildGarden, gardener, spec, snapshot, changed, cleanEnv} = require('./support.cjs');

let root;
test.before(() => { if (!skip) root = buildGarden({plant: true}); });
const env = () => { const e = cleanEnv(); delete e.CLAUDE_CODE_HOST_SESSION_ID; delete e.CLAUDE_PROJECT_DIR; return e; };
const run = args => gardener(root, args, {env: env()});
const ticket = (id, recipient) => spec(root, id + '.json', {requestId: id, correlationId: id + '-c', caller: 'gardener', outcome: 'Comment on item 12', scope: 'one comment', authority: 'one comment',
  returnRoute: 'gardener', parentAddress: 'gardener', chainOfCommand: 'Ask only the parent Gardener.', criteria: ['comment exists'], recipient});

test('role, interface, delegate-context and delegate-task refuse any other caller alike and write nothing', {skip}, () => {
  const file = ticket('direct', 'instance-crud'), before = snapshot(root);
  for (const args of [['role', 'instance-crud'], ['interface', 'instance-crud'], ['delegate-context', 'instance-crud'], ['delegate-task', '--spec', file]]) {
    const {status, json} = run(args);
    assert.strictEqual(status, 1, args[0]);
    assert.strictEqual(json.status, 'wrong-caller', args[0]);
    assert.strictEqual(json.next.command, 'npm run gardener -- delegate-context publisher', args[0]);
    assert.strictEqual(json.resources, undefined, args[0]);
  }
  assert.deepStrictEqual(changed(before, snapshot(root)), []);
});

test('the way on works: Publisher loads, takes the handoff, and calls the role itself', {skip}, () => {
  const next = run(['role', 'instance-crud']).json.next.command.replace('npm run gardener -- ', '').split(' ');
  assert.strictEqual(run(next).json.ok, true, 'the suggested command runs');
  const handed = run(['delegate-task', '--spec', ticket('via-publisher', 'publisher')]).json;
  assert.strictEqual(handed.status, 'pending-confirmation', JSON.stringify(handed));
  assert.strictEqual(run(['role', 'publisher', '--contexts', 'publication-execute']).json.ok, true);
  for (const args of [['interface', 'instance-crud'], ['delegate-context', 'instance-crud'], ['role', 'instance-crud', '--contexts', 'crud-comment'], ['delegate-task', '--spec', ticket('from-publisher', 'instance-crud')]]) {
    const {json} = run([...args, '--caller', 'publisher']);
    assert.strictEqual(json.ok, true, args[0] + ': ' + json.error);
    assert.strictEqual(json.callerCheck.status, 'declared, not verified', args[0]);
  }
  const loaded = run(['role', 'instance-crud', '--contexts', 'crud-comment', '--caller', 'publisher']).json;
  assert.ok(loaded.resources.some(r => r.path === 'agents/instance-crud/modules/crud-comment.md'), 'its module is loaded');
});

test('conduct marks the role, and other roles need no caller', {skip}, () => {
  assert.deepStrictEqual(run(['conduct']).json.contextProfile.roleModules.restricted, {'instance-crud': 'called only by publisher'});
  const qa = run(['interface', 'qa']).json;
  assert.strictEqual(qa.ok, true, qa.error);
  assert.strictEqual(qa.callerCheck, undefined);
});
