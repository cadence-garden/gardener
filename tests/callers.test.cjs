'use strict';
// Who may call a role whose catalog entry names its callers, from what a command can know.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROLE = {id: 'tool', callers: ['publisher']};
function project(t, config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'callers-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  if (config !== undefined) { fs.mkdirSync(path.join(root, '.cadence/hooks'), {recursive: true}); fs.writeFileSync(path.join(root, '.cadence/hooks/config.json'), typeof config === 'string' ? config : JSON.stringify(config)); }
  return root;
}
const check = async (...args) => (await import('../lib/callers.mjs')).checkCaller(...args);
const DECLARED = 'declared, not verified';

test('a role without declared callers is open', async t => {
  assert.strictEqual(await check(project(t), {id: 'free'}, {env: {}}), null);
  assert.strictEqual(await check(project(t), undefined, {env: {}}), null);
});

test('without a configured writer: refused with the next step, and the declared caller passes unverified', async t => {
  const root = project(t), r = await check(root, ROLE, {env: {}});
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.next.recipient, 'publisher');
  assert.strictEqual(r.next.command, 'npm run gardener -- delegate-context publisher');
  assert.match(r.next.handoff, /^Send publisher a request .* continue with its result/);
  assert.match(r.error, /go on; this is not a question for the user/);
  assert.strictEqual((await check(root, ROLE, {caller: 'qa', env: {}})).ok, false);
  assert.strictEqual((await check(root, ROLE, {caller: true, env: {}})).ok, false);
  assert.deepStrictEqual((await check(root, ROLE, {caller: 'publisher', env: {}})).callerCheck, {role: 'tool', caller: 'publisher', status: DECLARED});
});

test('a pinned writer session is verified; any other session is refused, with the flag too', async t => {
  const root = project(t, {soleWriter: {writerSessions: ['w1']}});
  assert.match((await check(root, ROLE, {env: {CLAUDE_CODE_HOST_SESSION_ID: 'w1'}})).callerCheck.status, /^verified/);
  const other = await check(root, ROLE, {caller: 'publisher', env: {CLAUDE_CODE_HOST_SESSION_ID: 'x'}});
  assert.strictEqual(other.ok, false);
  assert.strictEqual(other.next.only_if_you_are, undefined, 'the flag would not help, so it is not offered');
  assert.strictEqual((await check(root, ROLE, {caller: 'publisher', env: {}})).callerCheck.status, DECLARED, 'a host that gives no session id proves nothing');
});

test('a writer folder: verified when the host gives the start folder, declared only when it does not', async t => {
  const root = project(t, {soleWriter: {writerDirs: ['writer']}}), id = {CLAUDE_CODE_HOST_SESSION_ID: 'x'};
  assert.match((await check(root, ROLE, {env: {...id, CLAUDE_PROJECT_DIR: path.join(root, 'writer')}})).callerCheck.status, /^verified/);
  assert.strictEqual((await check(root, ROLE, {caller: 'publisher', env: {...id, CLAUDE_PROJECT_DIR: root}})).ok, false);
  assert.strictEqual((await check(root, ROLE, {caller: 'publisher', env: id})).callerCheck.status, DECLARED);
  assert.strictEqual((await check(root, ROLE, {env: id})).ok, false);
});

test('the writer setting is evidence for the sole writer only, and a broken config is reported', async t => {
  const root = project(t, {soleWriter: {writerSessions: ['w1']}}), role = {id: 'tool', callers: ['qa']};
  assert.strictEqual((await check(root, role, {env: {CLAUDE_CODE_HOST_SESSION_ID: 'w1'}})).ok, false);
  assert.strictEqual((await check(root, role, {caller: 'qa', env: {CLAUDE_CODE_HOST_SESSION_ID: 'x'}})).callerCheck.status, DECLARED);
  await assert.rejects(check(project(t, '{'), ROLE, {caller: 'publisher', env: {}}), /hooks\/config\.json/);
});
