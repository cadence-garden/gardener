'use strict';
// Outflow guard (git pre-push), machine-local and opt-in: `cadence-gardener guard install` copies it
// to <garden>/.cadence/guard/hooks and points the global core.hooksPath there, with the owner's consent.
// A leak is irreversible and a blocked push is retryable, so this hook blocks; on its own error it
// fails CLOSED with a clear message and a log line.
// It scans exactly the outgoing commits (stdin ref ranges minus what the remote already has):
//   - never-anywhere terms and secret-shaped values block in every repo;
//   - not-public terms block only on public remotes (GitHub visibility, cached; unknown = public);
//   - optional: author and committer must equal config.identity; config.noTrailers forbids trailers.
// The terms come from the garden's own config (.cadence/guard/config.json); the package ships none.
// Messages name file:line and category, never the term. Then it chains to a repo-local .git/hooks/pre-push.
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const HOOK = 'outflow-guard';
const ZERO = /^0+$/;
// Installed at <garden>/.cadence/guard/hooks/.
const gardenDir = () => process.env.CADENCE_GARDEN || path.resolve(__dirname, '..', '..', '..');
const guardDir = () => path.join(gardenDir(), '.cadence', 'guard');
const hooksDir = () => path.join(gardenDir(), '.cadence', 'hooks');

function log(decision, reason, extra = {}) {
  try {
    fs.mkdirSync(hooksDir(), {recursive: true});
    fs.appendFileSync(path.join(hooksDir(), 'events.jsonl'), JSON.stringify({time: new Date().toISOString(), hook: HOOK,
      session: process.env.CLAUDE_CODE_SESSION_ID || null, decision, reason, ...extra}) + '\n');
  } catch { /* the push decision does not depend on the log */ }
}

function git(args, opts = {}) {
  const r = spawnSync('git', args, {encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, ...opts});
  if (r.error) throw r.error;
  if (r.status !== 0 && !opts.allowFail) throw new Error(`git ${args[0]} failed: ${(r.stderr || '').trim().split('\n')[0]}`);
  return r;
}

// Secret-shaped values (never-anywhere), independent of the private term list: real tokens and keys,
// not the names of the variables that hold them.
const SECRETS = {
  'secret/github-token': /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/,
  'secret/npm-token': /\bnpm_[A-Za-z0-9]{36}\b/,
  'secret/private-key': /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/,
  'secret/aws-key': /\bAKIA[0-9A-Z]{16}\b/,
  'secret/anthropic-key': /\bsk-ant-[A-Za-z0-9_-]{20,}/,
};

// .cadence/guard/config.json: {terms: [{id, pattern, flags?, allowIn?}] or termsFile: "<garden-relative path>",
// classes: {"never-anywhere": [ids], "not-public": [ids], default}, identity?, noTrailers?, allowlist?, visibilityTtlHours?}
function loadConfig() {
  const classes = JSON.parse(fs.readFileSync(path.join(guardDir(), 'config.json'), 'utf8'));
  const allow = {...(classes.allowlist || {})};
  const terms = classes.termsFile ? JSON.parse(fs.readFileSync(path.resolve(gardenDir(), classes.termsFile), 'utf8')) : (classes.terms || []);
  if (!Array.isArray(terms)) throw new Error('the guard terms are not a list');
  const never = new Set((classes.classes || {})['never-anywhere'] || []), notPublic = new Set((classes.classes || {})['not-public'] || []);
  classes.default = (classes.classes || {}).default;
  const unclassified = [];
  const rules = terms.map(t => {
    let cls = never.has(t.id) ? 'never-anywhere' : notPublic.has(t.id) ? 'not-public' : null;
    if (!cls) { cls = classes.default === 'never-anywhere' ? 'never-anywhere' : 'not-public'; unclassified.push(t.id); }
    return {id: t.id, cls, re: new RegExp(t.pattern, t.flags ?? 'i'), allowIn: t.allowIn || []};
  });
  for (const [id, re] of Object.entries(SECRETS)) rules.push({id, cls: 'never-anywhere', re, allowIn: []});
  delete allow._comment;
  return {rules, allow, identity: classes.identity || null, noTrailers: Boolean(classes.noTrailers), ttl: (classes.visibilityTtlHours || 24) * 3600e3, unclassified};
}

// --- remote visibility -------------------------------------------------------------------------
function githubSlug(url) {
  const m = /github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(url || ''));
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}
// Cache: .cadence/hooks/visibility-cache.json  {key: {visibility, checked}}; key = owner/repo or the raw URL.
// Unknown (no GitHub slug, lookup failed, no cache entry) is treated as public.
function visibilityOf(url, ttl, lookup = ghLookup) {
  const file = path.join(guardDir(), 'visibility-cache.json');
  let cache = {}; try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  const slug = githubSlug(url);
  const key = slug || String(url);
  const hit = cache[key];
  if (hit && (hit.pinned || Date.now() - Date.parse(hit.checked) < ttl)) return {visibility: hit.visibility, source: 'cache'};
  if (!slug) return {visibility: 'public', source: 'unknown-host-default'};
  const v = lookup(slug);
  if (v !== 'private' && v !== 'internal' && v !== 'public') return {visibility: 'public', source: 'lookup-failed-default'};
  cache[key] = {visibility: v, checked: new Date().toISOString()};
  try { fs.mkdirSync(guardDir(), {recursive: true}); fs.writeFileSync(file, JSON.stringify(cache, null, 1)); } catch { /* cache is best effort */ }
  return {visibility: v, source: 'gh'};
}
function ghLookup(slug) {
  // CADENCE_GH may name another gh binary, or a .cjs stand-in run with node (test harness).
  const gh = process.env.CADENCE_GH || 'gh', args = ['api', `repos/${slug}`, '--jq', '.visibility'];
  const r = /\.c?js$/.test(gh) ? spawnSync(process.execPath, [gh, ...args], {encoding: 'utf8', timeout: 15000})
    : spawnSync(gh, args, {encoding: 'utf8', timeout: 15000});
  return r.status === 0 ? r.stdout.trim().toLowerCase() : null;
}

// --- outgoing commits ----------------------------------------------------------------------------
function outgoing(stdinText, remoteName) {
  const tips = [], excl = new Set();
  for (const line of stdinText.split('\n').map(l => l.trim()).filter(Boolean)) {
    const [, localSha, , remoteSha] = line.split(/\s+/);
    if (!localSha || ZERO.test(localSha)) continue; // deletion
    tips.push(localSha);
    if (remoteSha && !ZERO.test(remoteSha) && git(['cat-file', '-e', `${remoteSha}^{commit}`], {allowFail: true}).status === 0) excl.add(remoteSha);
  }
  if (!tips.length) return {tips, args: null};
  const not = [...excl];
  if (remoteName && !/[:/\\]/.test(remoteName)) not.push(`--remotes=${remoteName}`);
  return {tips, args: [...tips, '--not', ...not]};
}

// One git log call: header with identity and trailers, then a -U0 patch (first-parent for merges).
const SEP = '\x1eCOMMIT\x1f';
function readCommits(revArgs) {
  const fmt = `${SEP}%H%x1f%an <%ae>%x1f%cn <%ce>%x1f%(trailers:only,unfold)%x1f%B%x1e`;
  const out = git(['-c', 'core.quotepath=off', 'log', '--no-color', '--no-ext-diff', '--no-renames', '-U0', '--diff-merges=first-parent', '-p', `--format=${fmt}`, ...revArgs]).stdout;
  return out.split(SEP).slice(1).map(chunk => {
    const end = chunk.indexOf('\x1e');
    const [sha, author, committer, trailers, message] = chunk.slice(0, end).split('\x1f');
    return {sha, author, committer, trailers: trailers.trim(), message, patch: chunk.slice(end + 1)};
  });
}

// Added lines with their new line numbers; file paths themselves are scanned at line 0.
function addedLines(patch) {
  const out = []; let file = null, ln = 0;
  for (const l of patch.split('\n')) {
    if (l.startsWith('+++ ')) { file = l === '+++ /dev/null' ? null : l.slice(4).replace(/^b\//, ''); if (file) out.push({file, line: 0, text: file}); continue; }
    if (l.startsWith('--- ') || l.startsWith('diff --git')) continue;
    const h = /^@@ -\S+ \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { ln = Number(h[1]); continue; }
    if (file && l.startsWith('+')) { out.push({file, line: ln, text: l.slice(1)}); ln++; }
  }
  return out;
}

function allowed(allow, file, text) {
  const norm = '/' + file.replaceAll('\\', '/');
  return Object.entries(allow).some(([suffix, lines]) => norm.endsWith('/' + suffix.replace(/^\/+/, '')) && lines.includes(text.trim()));
}

function scan(commits, cfg, isPublic) {
  const findings = [];
  const active = cfg.rules.filter(r => r.cls === 'never-anywhere' || isPublic);
  for (const c of commits) {
    const short = c.sha.slice(0, 8);
    if (cfg.identity && c.author !== cfg.identity) findings.push({kind: 'identity', commit: short, where: 'author', detail: 'author is not the required identity'});
    if (cfg.identity && c.committer !== cfg.identity) findings.push({kind: 'identity', commit: short, where: 'committer', detail: 'committer is not the required identity'});
    if (cfg.noTrailers && c.trailers) findings.push({kind: 'trailer', commit: short, where: 'message', detail: `${c.trailers.split('\n').length} trailer line(s) such as ${c.trailers.split(':')[0]}`});
    const units = c.message.split('\n').map((t, i) => ({file: `<commit message ${short}>`, line: i + 1, text: t, msg: true}));
    for (const u of [...units, ...addedLines(c.patch)]) {
      for (const r of active) {
        if (r.allowIn.some(a => ('/' + u.file).includes('/' + a))) continue;
        r.re.lastIndex = 0;
        if (!r.re.test(u.text)) continue;
        if (!u.msg && allowed(cfg.allow, u.file, u.text)) continue;
        findings.push({kind: 'term', commit: short, where: `${u.file}:${u.line === 0 ? 'path' : u.line}`, detail: `${r.cls}/${r.id}`});
      }
    }
  }
  return findings;
}

function report(findings, ctx) {
  const lines = [`\n\u2716 Cadence outflow guard blocked this push to ${ctx.remote} (${ctx.visibility} remote, ${ctx.count} outgoing commit(s)).`];
  for (const f of findings) lines.push(`  ${f.commit}  ${f.where}  ${f.kind === 'term' ? 'term ' + f.detail : f.kind + ': ' + f.detail}`);
  lines.push('How to continue:');
  if (findings.some(f => f.kind === 'term')) lines.push('  \u2022 term: remove or rewrite the text in the listed file:line (amend or rebase the listed commit), then push again.',
    '    A false positive: add the exact line for that file to allowlist in .cadence/guard/config.json (the garden owner reviews it).');
  if (findings.some(f => f.kind === 'identity')) lines.push(`  \u2022 identity: commits must be authored and committed as ${ctx.identity}.`,
    '    Set user.name and user.email to that identity, then: git rebase -r <base> --exec "git commit --amend --no-edit --reset-author"');
  if (findings.some(f => f.kind === 'trailer')) lines.push('  \u2022 trailer: remove the trailer; configure your agent not to add attribution trailers.',
    '    Remove it from the listed commit message with git commit --amend (or reword it in a rebase), then push again.');
  return lines.join('\n') + '\n';
}

function chain(args, stdinText) {
  const common = git(['rev-parse', '--git-common-dir']).stdout.trim();
  const local = path.resolve(common, 'hooks', 'pre-push');
  if (!fs.existsSync(local) || path.resolve(local) === path.resolve(__dirname, 'pre-push')) return 0;
  // Git runs a hook only when it is executable, and so does the guard: a non-executable local hook
  // is skipped and logged, as git would skip it, instead of blocking the push. (On Windows git does
  // not use the mode bits, so there the hook always runs.)
  if (process.platform !== 'win32') {
    try { fs.accessSync(local, fs.constants.X_OK); } catch {
      log('chain-skipped', 'the repository\'s own pre-push hook is not executable; git would not run it', {hookFile: local});
      return 0;
    }
  }
  // A hook file written a moment ago can still be held open by a process forked meanwhile; Linux
  // then refuses to run it (ETXTBSY) for a few milliseconds. Retry that briefly instead of failing.
  let r;
  for (let i = 0; i < 20; i++) {
    r = spawnSync(process.platform === 'win32' ? 'sh' : local, process.platform === 'win32' ? [local, ...args] : args, {input: stdinText, stdio: ['pipe', 'inherit', 'inherit']});
    if (!(r.error && r.error.code === 'ETXTBSY')) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  // A hook that exits without reading the pushed refs from stdin breaks the pipe (EPIPE; EOF on Windows) while the
  // refs are still being written. Git ignores that and goes by the hook's exit status; so does the
  // guard. Only a hook that never ran (no exit status) fails closed.
  if (r.error && (r.error.code === 'EPIPE' || r.error.code === 'EOF') && typeof r.status === 'number') return r.status;
  if (r.error) throw new Error(`chained hook failed to start: ${r.error.message}`);
  return r.status ?? 1;
}

function main() {
  const [remoteName, remoteUrl] = process.argv.slice(2);
  let stdinText = '', repo = null;
  try {
    stdinText = fs.readFileSync(0, 'utf8');
    repo = path.basename(git(['rev-parse', '--show-toplevel']).stdout.trim());
    if (process.env.CADENCE_HOOK_FORCE_ERROR === HOOK) throw new Error('forced test error');
    const cfg = loadConfig();
    const {args} = outgoing(stdinText, remoteName);
    const vis = cfg.rules.some(r => r.cls === 'not-public') ? visibilityOf(remoteUrl, cfg.ttl) : {visibility: 'unchecked', source: 'no not-public terms'};
    const isPublic = vis.visibility !== 'private' && vis.visibility !== 'internal';
    const commits = args ? readCommits(args) : [];
    const findings = scan(commits, cfg, isPublic);
    const base = {repo, remote: remoteName, visibility: vis.visibility, visibilitySource: vis.source, commits: commits.length};
    if (cfg.unclassified.length) base.unclassified = cfg.unclassified;
    if (findings.length) {
      process.stderr.write(report(findings, {remote: remoteName, visibility: vis.visibility, count: commits.length, identity: cfg.identity}));
      log('block', `${findings.length} finding(s)`, {...base, findings: findings.map(f => ({commit: f.commit, where: f.where, kind: f.kind, detail: f.detail}))});
      return 1;
    }
    log('pass', 'clean', base);
    return chain(process.argv.slice(2), stdinText);
  } catch (e) {
    process.stderr.write(`\n\u2716 Cadence outflow guard could not check this push and blocked it (fails closed): ${e.message}\n` +
      '  The push is retryable. Fix the guard (cadence-gardener guard status in the garden) or report this line to the garden owner.\n');
    log('error-closed', String(e.message), {repo, remote: remoteName});
    return 1;
  }
}

if (require.main === module) process.exitCode = main();
module.exports = {githubSlug, addedLines, allowed, scan, outgoing, visibilityOf, loadConfig};
