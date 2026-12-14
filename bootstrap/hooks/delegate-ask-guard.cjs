#!/usr/bin/env node
'use strict';
// Claude Code PreToolUse hook: a delegate never asks the person. In a delegate session
// AskUserQuestion is denied with a redirect: the question goes to the Gardener as a question
// card. A session is a delegate session when, in this order:
//   a) the first line of its first prompt is the marker the Gardener writes into every
//      delegate brief, `Cadence delegate: role=<role> parent=<gardener>`, read from the
//      hook input's transcript_path;
//   b) CADENCE_ROLE (any role but gardener) or CADENCE_DELEGATE=1 is set.
// With neither, everything is allowed, so other sessions behave as before. A failure of the
// guard itself allows the call and is logged; the guard never blocks on its own error.
const fs = require('node:fs');
const path = require('node:path');

const MARKER = /^Cadence delegate: role=(\S+) parent=(\S+)\s*$/;
const REASON = 'Send this question to the Gardener as a question card with sources_checked; never ask the person.';
const truthy = v => typeof v === 'string' && /^(1|true|yes)$/i.test(v.trim());

// The first user prompt's text in a Claude Code transcript (JSON lines).
function firstPrompt(transcriptPath) {
  if (typeof transcriptPath !== 'string' || !transcriptPath) return null;
  for (const line of fs.readFileSync(transcriptPath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line);
    const message = entry?.type === 'user' ? entry.message : null;
    if (!message || message.role !== 'user') continue;
    const content = message.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) { const t = content.find(c => c?.type === 'text' && typeof c.text === 'string'); if (t) return t.text; }
  }
  return null;
}

// {role, parent, source} for a delegate session, or null.
function delegateOf(call, env = process.env) {
  const prompt = firstPrompt(call?.transcript_path);
  const first = typeof prompt === 'string' ? (prompt.split(/\r?\n/).find(l => l.trim()) || '').trim() : '';
  const m = MARKER.exec(first);
  if (m) return {role: m[1], parent: m[2], source: 'marker'};
  if (truthy(env.CADENCE_DELEGATE)) return {role: env.CADENCE_ROLE || 'delegate', parent: null, source: 'env'};
  const role = typeof env.CADENCE_ROLE === 'string' ? env.CADENCE_ROLE.trim() : '';
  if (role && role !== 'gardener') return {role, parent: null, source: 'env'};
  return null;
}

function decide(call, env = process.env) {
  if (call?.tool_name !== 'AskUserQuestion') return null;
  const delegate = delegateOf(call, env);
  if (!delegate) return null;
  return {hookSpecificOutput: {hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: REASON}};
}

// Never block on the guard's own failure: allow (no output) and log it.
function guarded(call, env = process.env, log = defaultLog) {
  try { return decide(call, env); } catch (error) { try { log(error); } catch {} return null; }
}
function defaultLog(error) {
  const dir = path.join(process.env.CLAUDE_PROJECT_DIR || process.cwd(), '.local', 'gardener');
  fs.mkdirSync(dir, {recursive: true});
  fs.appendFileSync(path.join(dir, 'delegate-ask-guard.log'), JSON.stringify({at: new Date().toISOString(), error: String(error?.message || error)}) + '\n');
}

if (require.main === module) {
  let call = null;
  try { call = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (error) { try { defaultLog(error); } catch {} }
  const verdict = call ? guarded(call) : null;
  if (verdict) process.stdout.write(JSON.stringify(verdict));
}
module.exports = {decide, guarded, delegateOf, firstPrompt, MARKER, REASON};
