// Changes to the hook config (.cadence/hooks/config.json): the sole writer (a writer folder or
// pinned session ids), waivers, which carry an expiry date and a reason, approved model-session
// runners, and plain settings (rulesCard, parentChannel, ticketChannel, soleWriter.channel,
// soleWriter.mcpServers).
//
// Two ways in. An assistant proposes a change (`hooks config propose ...`); the person approves it
// with one word in chat, and Assistant Base's owner-approval hook applies it (it checks that the
// host recorded the word as typed by the person, right after the change was shown). The person
// can also make the change from their own terminal (`hooks config writer|waiver|runner|set|unset`),
// which Assistant Base's config guard keeps assistants from running. Rules and validation come
// from Assistant Base (hooks/config-rules.cjs, hooks/owner-approval.cjs).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {HOOK_CONFIG} from './hook-sets.mjs';

export const OWNER_COMMAND = 'npx cadence-gardener hooks config';
const EVENTS = '.cadence/hooks/events.jsonl';

// An Assistant Base hook module as the garden resolves it; null when it is not installed.
function baseModule(root, packageDir, name) {
  const dir = packageDir(root, '@cadence-garden/assistant-base');
  const file = dir && path.join(dir, 'hooks', name);
  return file && fs.existsSync(file) ? createRequire(import.meta.url)(file) : null;
}
export const configRules = (root, packageDir) => baseModule(root, packageDir, 'config-rules.cjs');
const approvals = (root, packageDir) => baseModule(root, packageDir, 'owner-approval.cjs');

export const readConfig = root => { try { return JSON.parse(fs.readFileSync(path.join(root, HOOK_CONFIG), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw Error(`${HOOK_CONFIG}: ${e.message}`); } };

// The writer folders as written in the config (relative to the garden).
export const writerFolders = root => { const sw = readConfig(root).soleWriter || {}; return Array.isArray(sw.writerDirs) ? sw.writerDirs : []; };

// The governed part of the config, the waivers in force, the entries the hooks ignore and the
// changes waiting for the person's word.
export function configReport(root, packageDir, now = new Date()) {
  const rules = configRules(root, packageDir);
  if (!rules) return {state: 'unknown', warnings: ['Assistant Base is not installed; the hook config rules could not be checked.']};
  const cfg = readConfig(root);
  const problems = rules.configProblems(cfg, now);
  const sw = cfg.soleWriter || {};
  const a = approvals(root, packageDir);
  const pending = a ? a.readPending(root, now).map(p => ({code: p.code, summary: p.summary, expires: p.expires})) : [];
  return {
    state: problems.length ? 'attention' : 'ok', writer: sw.writerSessions || [], writerDirs: sw.writerDirs || [], waivers: rules.activeWaivers(cfg, now), pending, problems,
    ...(problems.length ? {warnings: problems.map(p => `${HOOK_CONFIG} ${p.key} is ${p.problem}; propose the fix with ${OWNER_COMMAND} propose (waiver or writer) for the person's approval.`)} : {}),
  };
}

const list = v => typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : [];
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// The change that args and flags describe (the same words for propose and for the owner's terminal).
function changeFrom(root, args, flags) {
  const [sub, a1, a2] = args;
  if (sub === 'writer' && typeof flags.dir === 'string') return {op: 'writer-dirs', dirs: list(flags.dir), add: flags.add === true, remove: [], clear: false};
  if (sub === 'writer' && typeof flags['remove-dir'] === 'string') return {op: 'writer-dirs', dirs: [], remove: list(flags['remove-dir'])};
  if (sub === 'writer' && flags['clear-dirs'] === true) return {op: 'writer-dirs', clear: true};
  if (sub === 'writer') return {op: 'writer', sessions: list(flags.session), add: flags.add === true, remove: list(flags.remove), clear: flags.clear === true};
  if (sub === 'waiver' && (a1 === 'add' || a1 === 'remove') && a2) {
    const pattern = typeof flags.pattern === 'string' ? flags.pattern : undefined;
    return a1 === 'add' ? {op: 'waiver-add', key: a2, ...(pattern ? {pattern} : {}), expires: flags.expires, reason: flags.reason} : {op: 'waiver-remove', key: a2, ...(pattern ? {pattern} : {})};
  }
  // runner <file>: the file that starts model sessions, approved by its exact content.
  if (sub === 'runner' && a1) {
    const file = path.resolve(root, a1);
    if (!fs.existsSync(file)) throw Error(`no runner file ${a1}`);
    return {op: 'waiver-add', key: 'claudeRunners.allow', pattern: sha256(file), expires: flags.expires, reason: `${typeof flags.reason === 'string' ? flags.reason : ''} (${path.relative(root, file).split(path.sep).join('/')})`.trim()};
  }
  if (sub === 'set' && a1 && a2 !== undefined) { let value; try { value = JSON.parse(a2); } catch { value = a2; } return {op: 'set', key: a1, value}; }
  if (sub === 'unset' && a1) return {op: 'unset', key: a1};
  return null;
}

const USAGE = 'hooks config takes show, check, pending, propose <change>, withdraw <code>, or (from your own terminal) <change>; <change> is one of: '
  + 'writer --session <id>[,<id>] [--add] [--remove <id>] [--clear] | writer --dir <folder> [--add] | writer --remove-dir <folder> | writer --clear-dirs | '
  + 'waiver add <key> [--pattern <re>] --expires <YYYY-MM-DD> --reason <text> | waiver remove <key> [--pattern <re>] | '
  + 'runner <file> --expires <YYYY-MM-DD> --reason <text> | set <key> <json or text> | unset <key>';

// hooks config ... with flags.
export function hookConfig(root, packageDir, options = {}) {
  try { return changeConfig(root, packageDir, options); } catch (e) { return {ok: false, error: e.message}; }
}

function changeConfig(root, packageDir, {args = [], flags = {}, now = new Date()} = {}) {
  const sub = args[0] || 'show';
  const rules = configRules(root, packageDir);
  if (!rules) return {ok: false, error: 'Assistant Base is not installed; install the hooks first.'};
  if (sub === 'show' || sub === 'check') {
    const r = configReport(root, packageDir, now);
    return {ok: sub === 'show' || r.problems.length === 0, ownerCommand: OWNER_COMMAND, ...r};
  }
  const a = approvals(root, packageDir);
  if (sub === 'pending') return {ok: true, pending: a ? a.readPending(root, now) : []};
  if (sub === 'withdraw') return a && args[1] && a.withdraw(root, args[1]) ? {ok: true, state: 'withdrawn', code: args[1]} : {ok: false, error: `no pending change ${args[1] || ''}`.trim()};
  if (sub === 'propose') {
    if (!a) return {ok: false, error: 'This Assistant Base has no owner approval; ask the person to run the change from their own terminal.'};
    const change = changeFrom(root, args.slice(1), flags);
    if (!change) return {ok: false, error: USAGE};
    const p = a.propose(root, change, {now, proposer: process.env.CLAUDE_CODE_HOST_SESSION_ID || null});
    const reply = p.reply || `\u0414\u0430 ${p.code}`;
    return {ok: true, state: 'proposed', code: p.code, summary: p.summary, question: p.question, reply, expires: p.expires,
      next: `As the top assistant, put this question in your wrap-up box as its ask, with one reply button labelled "\u0414\u0430" (one tap from the phone or the desktop counts as the person's word), and say nothing else after it; without a wrap-up box, make it the last paragraph of your message. Show no code. A delegate sends the question to its parent in a card instead. Only when the person wants to answer from another session, name "${reply}": it counts in any session.`};
  }
  const change = changeFrom(root, args, flags);
  if (!change) return {ok: false, error: USAGE};
  const cfg = rules.applyChange(readConfig(root), change, now);
  const file = path.join(root, HOOK_CONFIG);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  const summary = rules.describe(change);
  try { fs.appendFileSync(path.join(root, EVENTS), JSON.stringify({time: now.toISOString(), hook: 'hooks-config', session: null, decision: 'set', reason: summary, change}) + '\n'); } catch { /* the log is best effort */ }
  return {ok: true, ...configReport(root, packageDir, now), state: 'set', change: summary, writes: [HOOK_CONFIG]};
}
