'use strict';
// The 0.1.9 delegate guard path is a one-release shim over Assistant Base's parent-channel hook.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const hook = path.join(__dirname, '..', 'bootstrap', 'hooks', 'delegate-ask-guard.cjs');
const {compatEnv, baseHooks} = require(hook);
let hasBase = true; try { require.resolve('@cadence-garden/assistant-base/package.json'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-guard-'));
const transcript = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify({type: 'user', message: {role: 'user', content: text}}) + '\n'); return f; };
const call = (input, env = {}) => spawnSync(process.execPath, [hook], {input: JSON.stringify(input), encoding: 'utf8', env: {...process.env, CLAUDE_PROJECT_DIR: dir, CADENCE_DELEGATE: '', CADENCE_ROLE: '', ...env}});
const denied = r => r.status === 0 && r.stdout && JSON.parse(r.stdout).hookSpecificOutput.permissionDecision === 'deny';

test('the shim runs the Assistant Base parent-channel hook', {skip: needBase}, () => {
  assert.ok(fs.existsSync(path.join(baseHooks(), 'parent-channel.cjs')));
  const marked = transcript('m.jsonl', 'Cadence delegate: role=product-owner parent=gardener\n\nPlan Sprint 4.');
  const r = call({session_id: 's1', transcript_path: marked, tool_name: 'AskUserQuestion', tool_input: {}});
  assert.ok(denied(r));
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, /parent gardener as a Request card/);
  assert.strictEqual(call({session_id: 's2', transcript_path: transcript('u.jsonl', 'Plan the sprint.'), tool_name: 'AskUserQuestion'}).stdout, '');
});

test('the 0.1.9 environment rule holds for one release', {skip: needBase}, () => {
  assert.strictEqual(compatEnv({CADENCE_ROLE: 'qa'}).CADENCE_DELEGATE, '1');
  assert.strictEqual(compatEnv({CADENCE_ROLE: 'gardener'}).CADENCE_DELEGATE, undefined);
  assert.ok(denied(call({session_id: 's3', tool_name: 'AskUserQuestion'}, {CADENCE_ROLE: 'qa', CADENCE_DELEGATE: undefined})));
});
