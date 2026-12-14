#!/usr/bin/env node
'use strict';
// Claude Code PreToolUse hook for delegate sessions: a delegate never asks the person.
// The session that starts a delegate sets CADENCE_ROLE to the delegate's role (or
// CADENCE_DELEGATE=1). In such a session AskUserQuestion is denied and the delegate is told
// to send a question card to its Gardener. The top Gardener (no CADENCE_ROLE, or
// CADENCE_ROLE=gardener without CADENCE_DELEGATE) keeps the tool. Every other tool passes
// to the session's normal permission rules.
const fs = require('node:fs');

const truthy = v => typeof v === 'string' && /^(1|true|yes)$/i.test(v.trim());
function isDelegate(env = process.env) {
  if (truthy(env.CADENCE_DELEGATE)) return true;
  const role = typeof env.CADENCE_ROLE === 'string' ? env.CADENCE_ROLE.trim() : '';
  return role.length > 0 && role !== 'gardener';
}
const REASON = 'Delegates never ask the person. Send a question card to your Gardener with checked: [{source, result}] for the handoff and the sources you read first; it answers or asks the person once for everyone.';

function decide(call, env = process.env) {
  if (call?.tool_name !== 'AskUserQuestion' || !isDelegate(env)) return null;
  return {hookSpecificOutput: {hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: REASON}};
}

if (require.main === module) {
  let call = {};
  try { call = JSON.parse(fs.readFileSync(0, 'utf8')); } catch {}
  const verdict = decide(call);
  if (verdict) process.stdout.write(JSON.stringify(verdict));
}
module.exports = {decide, isDelegate, REASON};
