'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {decide, guarded, REASON} = require('../bootstrap/hooks/delegate-ask-guard.cjs');
const hook = path.join(__dirname, '..', 'bootstrap', 'hooks', 'delegate-ask-guard.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-guard-'));
const transcript = (name, firstPrompt) => {
  const file = path.join(dir, name);
  const content = Array.isArray(firstPrompt) ? firstPrompt : firstPrompt;
  fs.writeFileSync(file, [JSON.stringify({type: 'summary', summary: 'x'}), JSON.stringify({type: 'user', message: {role: 'user', content}}), JSON.stringify({type: 'user', message: {role: 'user', content: 'Cadence delegate: role=qa parent=gardener'}})].join('\n') + '\n');
  return file;
};
const ask = transcript_path => ({tool_name: 'AskUserQuestion', tool_input: {}, ...(transcript_path ? {transcript_path} : {})});
const denied = v => v?.hookSpecificOutput.permissionDecision === 'deny';

test('a) the delegate marker at the top of the first prompt redirects the question to the Gardener', () => {
  const marked = transcript('marked.jsonl', 'Cadence delegate: role=product-owner parent=gardener\n\nPlan Sprint 4 from your handoff.');
  const v = decide(ask(marked), {});
  assert.ok(denied(v));
  assert.strictEqual(v.hookSpecificOutput.permissionDecisionReason, 'Send this question to the Gardener as a question card with sources_checked; never ask the person.');
  assert.strictEqual(REASON, v.hookSpecificOutput.permissionDecisionReason);
  assert.ok(denied(decide(ask(transcript('parts.jsonl', [{type: 'text', text: 'Cadence delegate: role=qa parent=gardener\nFile the bug.'}])), {})), 'content as text parts');
  assert.strictEqual(decide(ask(transcript('later.jsonl', 'Hello, plan the sprint.')), {}), null, 'only the first prompt counts, and only its first line');
  assert.strictEqual(decide(ask(transcript('inline.jsonl', 'Please plan. Cadence delegate: role=qa parent=gardener')), {}), null);
  assert.strictEqual(decide({tool_name: 'Read', transcript_path: marked}, {}), null, 'other tools follow the normal rules');
});

test('b) CADENCE_ROLE or CADENCE_DELEGATE is the fallback', () => {
  for (const env of [{CADENCE_ROLE: 'product-owner'}, {CADENCE_ROLE: 'qa'}, {CADENCE_DELEGATE: '1'}, {CADENCE_ROLE: 'gardener', CADENCE_DELEGATE: 'true'}])
    assert.ok(denied(decide(ask(), env)), JSON.stringify(env));
  assert.ok(denied(decide(ask(transcript('plain.jsonl', 'Plan the sprint.')), {CADENCE_ROLE: 'senior-developer'})));
});

test('neither marker nor environment: everything is allowed, as before', () => {
  for (const env of [{}, {CADENCE_ROLE: 'gardener'}, {CADENCE_ROLE: ' '}]) assert.strictEqual(decide(ask(transcript('none.jsonl', 'Who are you?')), env), null, JSON.stringify(env));
  assert.strictEqual(decide(ask(), {}), null, 'no transcript path');
});

test('a malformed or missing transcript never blocks: the call is allowed and the error logged', () => {
  const broken = path.join(dir, 'broken.jsonl');
  fs.writeFileSync(broken, '{"type":"user","message":\n');
  const logged = [];
  assert.strictEqual(guarded(ask(broken), {}, e => logged.push(String(e.message))), null);
  assert.strictEqual(guarded(ask(path.join(dir, 'missing.jsonl')), {CADENCE_ROLE: 'qa'}, e => logged.push(String(e.message))), null, 'the guard\'s own failure allows even a delegate');
  assert.strictEqual(logged.length, 2);
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-guard-project-'));
  const r = spawnSync(process.execPath, [hook], {input: JSON.stringify(ask(broken)), env: {...process.env, CADENCE_ROLE: '', CADENCE_DELEGATE: '', CLAUDE_PROJECT_DIR: project}, encoding: 'utf8'});
  assert.deepStrictEqual([r.status, r.stdout], [0, '']);
  assert.match(fs.readFileSync(path.join(project, '.local', 'gardener', 'delegate-ask-guard.log'), 'utf8'), /error/);
  const bad = spawnSync(process.execPath, [hook], {input: 'not json', env: {...process.env, CADENCE_ROLE: 'qa', CLAUDE_PROJECT_DIR: project}, encoding: 'utf8'});
  assert.deepStrictEqual([bad.status, bad.stdout], [0, ''], 'unreadable hook input allows');
});

test('as a hook process it denies by stdout for a marked session', () => {
  const marked = transcript('proc.jsonl', 'Cadence delegate: role=senior-developer parent=gardener\nShip it.');
  const r = spawnSync(process.execPath, [hook], {input: JSON.stringify(ask(marked)), env: {...process.env, CADENCE_ROLE: '', CADENCE_DELEGATE: ''}, encoding: 'utf8'});
  assert.match(r.stdout, /"permissionDecision":"deny"/);
});
