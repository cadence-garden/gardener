// Owner-run changes to the hook config (.cadence/hooks/config.json): pin the sole writer, add or
// remove waivers, which carry an expiry date and a reason, and set plain settings (rulesCard,
// parentChannel, ticketChannel, soleWriter.channel, soleWriter.mcpServers). Assistant Base's config guard keeps
// assistants from running the changing subcommands or editing the file, so the person runs them
// from their own terminal. Rules and validation come from Assistant Base (hooks/config-rules.cjs).
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {HOOK_CONFIG} from './hook-sets.mjs';

export const OWNER_COMMAND = 'npx cadence-gardener hooks config';
const EVENTS = '.cadence/hooks/events.jsonl';

// Assistant Base's config rules as the garden resolves them; null when it is not installed.
export function configRules(root, packageDir) {
  const dir = packageDir(root, '@cadence-garden/assistant-base');
  const file = dir && path.join(dir, 'hooks', 'config-rules.cjs');
  return file && fs.existsSync(file) ? createRequire(import.meta.url)(file) : null;
}

const readConfig = root => { try { return JSON.parse(fs.readFileSync(path.join(root, HOOK_CONFIG), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw Error(`${HOOK_CONFIG}: ${e.message}`); } };

// The governed part of the config, the waivers in force and the entries the hooks ignore.
export function configReport(root, packageDir, now = new Date()) {
  const rules = configRules(root, packageDir);
  if (!rules) return {state: 'unknown', warnings: ['Assistant Base is not installed; the hook config rules could not be checked.']};
  const cfg = readConfig(root);
  const problems = rules.configProblems(cfg, now);
  const writer = (cfg.soleWriter && cfg.soleWriter.writerSessions) || [];
  return {
    state: problems.length ? 'attention' : 'ok', writer, waivers: rules.activeWaivers(cfg, now), problems,
    ...(problems.length ? {warnings: problems.map(p => `${HOOK_CONFIG} ${p.key} is ${p.problem}; fix it with ${OWNER_COMMAND} (waiver or writer).`)} : {}),
  };
}

const list = v => typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : [];

// hooks config [show|check|writer|waiver add|waiver remove] with flags.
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
  let cfg = readConfig(root), change;
  if (sub === 'writer') {
    cfg = rules.setWriter(cfg, {sessions: list(flags.session), add: flags.add === true, remove: list(flags.remove), clear: flags.clear === true});
    change = `writer ${JSON.stringify(cfg.soleWriter.writerSessions)}`;
  } else if (sub === 'waiver' && (args[1] === 'add' || args[1] === 'remove') && args[2]) {
    const entry = {pattern: typeof flags.pattern === 'string' ? flags.pattern : undefined, expires: flags.expires, reason: flags.reason};
    cfg = args[1] === 'add' ? rules.addWaiver(cfg, args[2], entry, now) : rules.removeWaiver(cfg, args[2], {pattern: entry.pattern});
    change = `waiver ${args[1]} ${args[2]}${entry.pattern ? ' ' + entry.pattern : ''}${args[1] === 'add' ? ` until ${entry.expires}: ${entry.reason}` : ''}`;
  } else if ((sub === 'set' && args[1] && args[2] !== undefined) || (sub === 'unset' && args[1])) {
    let value;
    if (sub === 'set') { try { value = JSON.parse(args[2]); } catch { value = args[2]; } }
    cfg = rules.setKey(cfg, args[1], value);
    change = sub === 'set' ? `set ${args[1]} ${JSON.stringify(value)}` : `unset ${args[1]}`;
  } else {
    return {ok: false, error: 'hooks config takes show, check, set <key> <json or text>, unset <key>, writer --session <id>[,<id>] [--add] [--remove <id>] [--clear], waiver add <key> [--pattern <re>] --expires <YYYY-MM-DD> --reason <text>, or waiver remove <key> [--pattern <re>]; keys: ' + Object.keys(rules.WAIVERS).join(', ')};
  }
  const file = path.join(root, HOOK_CONFIG);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  try { fs.appendFileSync(path.join(root, EVENTS), JSON.stringify({time: now.toISOString(), hook: 'hooks-config', session: null, decision: 'set', reason: change}) + '\n'); } catch { /* the log is best effort */ }
  return {ok: true, ...configReport(root, packageDir, now), state: 'set', change, writes: [HOOK_CONFIG]};
}
