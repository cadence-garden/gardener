'use strict';
// Outflow guard (git pre-push), machine-local and opt-in: `cadence-gardener guard install` copies it
// to <garden>/.cadence/guard/hooks and points core.hooksPath there, with the owner's consent.
// It judges only the new commits of this push, and only in the repositories the garden names
// (config.repositories; every repository when none are named). It stops what is certainly wrong:
//   - secret-shaped values and never-anywhere terms, in each of those repositories;
//   - not-public terms, in a public one (GitHub visibility, cached; unknown = public);
//   - optional: author and committer must equal config.identity; config.noTrailers forbids trailers.
// A term that is only part of a longer word, and the terms listed in config.warn, give a warning line.
// Each stop names the commit, file and line, never the term, and gives the command that corrects it.
// When the guard itself fails it tries once more. Then a push waits, as it cannot be taken back, unless the
// repository is known to be private; that push goes on with a warning and a log line.
// The terms come from the garden's own config (.cadence/guard/config.json); the package ships none.
// Then it chains to a repo-local .git/hooks/pre-push. `cadence-gardener guard check` runs the same check early.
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

let at = null; // the repository to look at; the current folder when null
let limit = 30000; // milliseconds for one git call (config.timeoutSeconds)
function git(args, opts = {}) {
  const r = spawnSync('git', args, {encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: limit, ...(at ? {cwd: at} : {}), ...opts});
  if (r.error) throw r.error.code === 'ETIMEDOUT' ? new Error(`git ${args.find(a => !a.startsWith('-') && !a.includes('='))} took longer than ${limit / 1000} s`) : r.error;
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

// .cadence/guard/config.json: {terms: [{id, pattern, flags?, allowIn?, allowRepos?, allowFiles?, allowExact?}] or
// termsFile: "<garden-relative path>" or a list of them (.json: such a list; .yaml: entries of id, term, regex),
// repositories?: ["owner/name", "owner/prefix-*"], public?: [the same, known to be public],
// classes: {"never-anywhere": [ids], "not-public": [ids], default}, warn?: [ids],
// warnMatches?: [patterns: a match that fits one only warns, such as a folder name in an example path], identity?, noTrailers?,
// allowlist?, visibilityTtlHours?, timeoutSeconds?}
function yamlTerms(text, file) {
  const out = [];
  const value = v => { const q = /^"(.*)"$|^'(.*)'$/.exec(v); return q ? (q[1] !== undefined ? JSON.parse(v) : q[2].replace(/''/g, "'")) : v.replace(/\s+#.*$/, ''); };
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(-\s+)?([A-Za-z_]+):\s*(.+?)\s*$/.exec(line);
    if (!m) continue;
    if (m[1]) out.push({});
    if (out.length) out[out.length - 1][m[2]] = value(m[3]);
  }
  return out.map((e, i) => {
    if (!e.term) throw new Error(`${file}: entry ${i + 1} has no term`);
    return {id: e.id || `${path.basename(file)}#${i + 1}`, pattern: e.regex === 'true' ? e.term : e.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')};
  });
}
function loadConfig() {
  const classes = JSON.parse(fs.readFileSync(path.join(guardDir(), 'config.json'), 'utf8'));
  const allow = {...(classes.allowlist || {})};
  const read = f => { const text = fs.readFileSync(path.resolve(gardenDir(), f), 'utf8'); return /\.ya?ml$/i.test(f) ? yamlTerms(text, f) : JSON.parse(text); };
  const terms = classes.termsFile ? [].concat(...[].concat(classes.termsFile).map(f => { const t = read(f); if (!Array.isArray(t)) throw new Error('the guard terms are not a list'); return t; })) : (classes.terms || []);
  if (!Array.isArray(terms)) throw new Error('the guard terms are not a list');
  const never = new Set((classes.classes || {})['never-anywhere'] || []), notPublic = new Set((classes.classes || {})['not-public'] || []), warn = new Set(classes.warn || []);
  classes.default = (classes.classes || {}).default;
  const unclassified = [], soft = (classes.warnMatches || []).map(x => new RegExp(x, 'i'));
  const rules = terms.map(t => {
    let cls = never.has(t.id) ? 'never-anywhere' : notPublic.has(t.id) ? 'not-public' : null;
    if (!cls) { cls = classes.default === 'never-anywhere' ? 'never-anywhere' : 'not-public'; if (!classes.default) unclassified.push(t.id); }
    const flags = new Set((t.flags ?? 'i') + 'g');
    return {id: t.id, cls, warn: warn.has(t.id), soft, re: new RegExp(t.pattern, [...flags].join('')), allowIn: t.allowIn || [], allowRepos: (t.allowRepos || []).map(x => x.toLowerCase()), allowFiles: t.allowFiles || {}, allowExact: t.allowExact || []};
  });
  for (const [id, re] of Object.entries(SECRETS)) rules.push({id, cls: 'never-anywhere', re: new RegExp(re.source, 'g'), allowIn: [], allowRepos: [], allowFiles: {}, allowExact: []});
  delete allow._comment;
  return {rules, allow, repositories: classes.repositories || null, public: classes.public || [], identity: classes.identity || null, noTrailers: Boolean(classes.noTrailers), ttl: (classes.visibilityTtlHours || 24) * 3600e3, timeout: (classes.timeoutSeconds || 30) * 1000, unclassified};
}

// --- which repositories ---------------------------------------------------------------------------
const globRe = g => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$', 'i');
// Does one of the patterns name the repository at url? "*" names every one.
function named(patterns, url) {
  const slug = githubSlug(url), raw = String(url || '').replaceAll('\\', '/').replace(/\.git\/?$/, '');
  return (patterns || []).some(g => g === '*' || (slug && globRe(g).test(slug)) || globRe(g).test(raw));
}
const inScope = (cfg, url) => !cfg.repositories || named(cfg.repositories, url);
// .cadence/guard/known-remotes, for the time when the guard cannot check: "in <pattern>" for each pattern of
// config.repositories, "private <name>" for each of those repositories that GitHub called private. A push
// to one that is in and not private waits. Plain lower-case text: the shell hook reads it without node.
const knownFile = () => path.join(guardDir(), 'known-remotes');
function knownLines(cfg, dir = guardDir()) {
  let cache = {}; try { cache = JSON.parse(fs.readFileSync(path.join(dir, 'visibility-cache.json'), 'utf8')); } catch { /* none yet */ }
  const closed = Object.entries(cache).filter(([k, v]) => ['private', 'internal'].includes(v.visibility) && !named(cfg.public, k) && !named(cfg.public, 'github.com/' + k)).map(([k]) => 'private ' + k.replaceAll('\\', '/').replace(/\.git\/?$/, ''));
  return [...(cfg.repositories || ['*']).map(g => 'in ' + g), ...closed.sort()].map(l => l.toLowerCase());
}
function keepKnown(cfg) {
  try { const text = knownLines(cfg).join('\n') + '\n'; let old = null; try { old = fs.readFileSync(knownFile(), 'utf8'); } catch { /* none yet */ } if (old !== text) fs.writeFileSync(knownFile(), text); } catch { /* best effort */ }
}
function mustWait(url) {
  let lines; try { lines = fs.readFileSync(knownFile(), 'utf8').split(/\r?\n/); } catch { return true; }
  const list = word => lines.filter(l => l.startsWith(word + ' ')).map(l => l.slice(word.length + 1)), all = list('in');
  return (!all.length || named(all, url)) && !named(list('private'), url);
}

// --- remote visibility -------------------------------------------------------------------------
function githubSlug(url) {
  const m = /github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(url || ''));
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}
// Cache: .cadence/guard/visibility-cache.json  {key: {visibility, checked}}; key = owner/repo or the raw URL.
// Unknown (no GitHub slug, lookup failed, no cache entry) is treated as public.
function visibilityOf(url, ttl, lookup = ghLookup, known = () => false, again = false) {
  const file = path.join(guardDir(), 'visibility-cache.json');
  let cache = {}; try { cache = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  const slug = githubSlug(url);
  const key = slug || String(url);
  const hit = cache[key];
  if (known(url)) return {visibility: 'public', source: 'config'};
  if (hit && (hit.pinned || !again && Date.now() - Date.parse(hit.checked) < ttl)) return {visibility: hit.visibility, source: 'cache'};
  if (!slug) return {visibility: 'public', source: 'unknown-host-default'};
  const v = lookup(slug);
  if (v !== 'private' && v !== 'internal' && v !== 'public') return hit ? {visibility: hit.visibility, source: 'old-cache'} : {visibility: 'public', source: 'lookup-failed-default'};
  cache[key] = {visibility: v, checked: new Date().toISOString()};
  try { fs.mkdirSync(guardDir(), {recursive: true}); fs.writeFileSync(file, JSON.stringify(cache, null, 1)); } catch { /* cache is best effort */ }
  return {visibility: v, source: 'gh'};
}
function ghLookup(slug) {
  // CADENCE_GH may name another gh binary, or a .cjs file run with node (for tests).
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
    if (remoteSha && !ZERO.test(remoteSha)) excl.add(remoteSha);
  }
  if (!tips.length) return {tips, args: null};
  const not = [...excl];
  if (remoteName && !/[:/\\]/.test(remoteName)) not.push(`--remotes=${remoteName}`);
  // The server's commit may be unknown here; asked only then.
  return {tips, args: [...tips, '--not', ...not], known: () => [...tips, '--not', ...not.filter(x => x.startsWith('--') || git(['cat-file', '-e', `${x}^{commit}`], {allowFail: true}).status === 0)]};
}
// Commits that are on the server already are never judged again, also when this clone has not heard of
// them (a new branch, a push to a bare URL). Asked only when something was found.
function onServer(url) {
  const r = git(['ls-remote', url], {allowFail: true});
  if (r.status !== 0) return [];
  const shas = [...new Set(r.stdout.split('\n').map(l => l.slice(0, 40)).filter(x => /^[0-9a-f]{40}$/.test(x)))];
  const have = git(['cat-file', '--batch-check=%(objectname) %(objecttype)'], {input: shas.join('\n') + '\n', allowFail: true}).stdout;
  return have.split('\n').filter(l => / commit$/.test(l)).map(l => l.slice(0, 40));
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

// Is the match a word of its own? AcmeThing, acme_thing and acme-thing carry the word "acme"; "acmeists" does not.
function ownWord(text, from, to) {
  const part = (a, b) => /[A-Za-z0-9]/.test(a) && /[A-Za-z0-9]/.test(b) && !(/[a-z0-9]/.test(a) && /[A-Z]/.test(b)) && /\d/.test(a) === /\d/.test(b);
  return !(from > 0 && part(text[from - 1], text[from])) && !(to < text.length && part(text[to - 1], text[to]));
}

// Findings: {kind, commit, where, detail, sure}. Only sure ones stop a push.
function scan(commits, cfg, isPublic, slug = null) {
  const findings = [];
  const active = cfg.rules.filter(r => (r.cls === 'never-anywhere' || isPublic) && !(slug && r.allowRepos && r.allowRepos.includes(slug)));
  for (const c of commits) {
    const short = c.sha.slice(0, 8);
    if (cfg.identity && c.author !== cfg.identity) findings.push({kind: 'identity', sure: true, full: c.sha, commit: short, where: 'author', detail: 'author is not the required identity'});
    if (cfg.identity && c.committer !== cfg.identity) findings.push({kind: 'identity', sure: true, full: c.sha, commit: short, where: 'committer', detail: 'committer is not the required identity'});
    if (cfg.noTrailers && c.trailers) findings.push({kind: 'trailer', sure: true, full: c.sha, keys: [...new Set(c.trailers.split('\n').map(t => t.split(':')[0]).filter(k => /^[\w-]+$/.test(k)))], commit: short, where: 'message', detail: `${c.trailers.split('\n').length} trailer line(s) such as ${c.trailers.split(':')[0]}`});
    const units = c.message.split('\n').map((t, i) => ({file: `<commit message ${short}>`, line: i + 1, text: t, msg: true}));
    for (const u of [...units, ...addedLines(c.patch)]) {
      for (const r of active) {
        if (r.allowIn.some(a => ('/' + u.file).includes('/' + a))) continue;
        if (!u.msg && allowed(cfg.allow, u.file, u.text)) continue;
        let text = u.text;
        const here = slug && r.allowFiles ? Object.keys(r.allowFiles).find(k => k.toLowerCase() === slug) : null;
        if (here && r.allowFiles[here].includes(u.file)) for (const x of r.allowExact) text = text.split(x).join(' ');
        r.re.lastIndex = 0;
        const hits = r.re.global ? [...text.matchAll(r.re)].filter(m => m[0]) : [r.re.exec(text)].filter(Boolean);
        if (!hits.length) continue;
        const sure = !r.warn && (r.id.startsWith('secret/') || hits.some(m => !(r.soft || []).some(x => x.test(m[0])) && ownWord(text, m.index, m.index + m[0].length)));
        findings.push({kind: 'term', sure, full: c.sha, file: u.msg ? null : u.file, commit: short, where: `${u.file}:${u.line === 0 ? 'path' : u.line}`, detail: `${r.cls}/${r.id}`});
      }
    }
  }
  return findings;
}

// The commands that correct the stops, ready to run in the repository.
function fixes(findings, ctx) {
  const out = [], q = s => `"${String(s).replace(/(["\\$`])/g, '\\$1')}"`;
  const who = /^(.*) <(.*)>$/.exec(ctx.identity || ''), me = who ? `git -c user.name=${q(who[1])} -c user.email=${q(who[2])}` : 'git';
  const order = ctx.order || [], rank = f => order.indexOf(f.full); // newest first
  const oldest = list => list.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  // The first commit of a repository has none before it.
  const before = f => git(['rev-parse', '--verify', '-q', f.commit + '~1'], {allowFail: true}).status === 0 ? f.commit + '~1' : '--root';
  const onlyTip = list => list.every(f => rank(f) === 0);
  const form = findings.filter(f => f.kind !== 'term'), terms = findings.filter(f => f.kind === 'term');
  if (form.length) {
    const keys = [...new Set(form.flatMap(f => f.keys || []))], named = form.some(f => f.kind === 'identity');
    const amend = keys.length ? `git log -1 --format=%B | grep -viE '^(${keys.join('|')}):' | git commit --amend -q${named ? ' --reset-author' : ''} -F -` : 'git commit --amend -q --no-edit --reset-author';
    out.push(`${named ? `The commits must be by ${ctx.identity}` : 'The commits must carry no trailers'}${named && keys.length ? ', without trailers' : ''}. This corrects them${keys.length ? ' (in a Bash shell)' : ''}:`,
      onlyTip(form) ? `  ${amend.replaceAll('git commit', me + ' commit')}` : `  ${me} rebase -r ${before(oldest(form))} --exec "${amend}"`);
  }
  const files = terms.filter(f => f.file), messages = terms.filter(f => !f.file);
  if (files.length) {
    const names = [...new Set(files.map(f => f.file))], old = oldest(files);
    out.push(`Reword ${files.length === 1 ? 'the line' : 'the lines'} above${files.some(f => /\/secret\//.test(f.detail)) ? ', and replace the key itself: treat it as known' : ''}. Then put the change into the commit it came from:`,
      onlyTip(files) ? `  git add ${names.map(q).join(' ')} && git commit --amend -q --no-edit`
        : `  git add ${names.map(q).join(' ')} && git commit -q --fixup=${old.commit} && GIT_SEQUENCE_EDITOR=: git rebase -i -r --autosquash ${before(old)}`);
    if (files.some(f => f.where.endsWith(':path'))) out.push('  A finding at ":path" is in the file name: use git mv.');
  }
  if (messages.length) out.push('A commit message holds a listed term. Write it again without that word:',
    onlyTip(messages) ? '  git commit --amend -m "<new message>"' : `  GIT_SEQUENCE_EDITOR="sed -i '1s/^pick/reword/'" GIT_EDITOR="<command that writes the new message>" git rebase -i -r ${before(oldest(messages))}`);
  out.push('Then push again. To check without pushing: cadence-gardener guard check');
  return out;
}

const line = f => `  ${f.commit}  ${f.where}  ${f.kind === 'term' ? 'term ' + f.detail : f.kind + ': ' + f.detail}`;
function report(findings, ctx) {
  return [`\n\u2716 Cadence outflow guard stopped this push to ${ctx.remote} (${ctx.visibility} repository, ${ctx.count} new commit(s)). Nothing was sent.`,
    ...findings.slice(0, 40).map(line), ...(findings.length > 40 ? [`  and ${findings.length - 40} more`] : []), 'You can correct this yourself:', ...fixes(findings, ctx)].join('\n') + '\n';
}
const warnText = warnings => ['Cadence outflow guard: the push goes on. These places only look like a listed term; check them when you can:', ...warnings.slice(0, 5).map(line), ...(warnings.length > 5 ? [`  and ${warnings.length - 5} more`] : [])].join('\n') + '\n';

// Judges what a push would send. spec: {url, remoteName, args} (the revisions) and/or staged: true.
function judge(cfg, spec) {
  const ask = again => cfg.rules.some(r => r.cls === 'not-public') ? visibilityOf(spec.url, cfg.ttl, ghLookup, u => named(cfg.public, u), again) : {visibility: 'unchecked', source: 'no not-public terms'};
  const slug = githubSlug(spec.url), closed = v => v.visibility === 'private' || v.visibility === 'internal', notPublic = f => f.kind === 'term' && f.detail.startsWith('not-public/');
  let vis = ask(false), note = null, asked = vis.source === 'gh';
  // A private repository may have become public since it was asked about: before a term passes for that
  // reason, GitHub is asked again. Without an answer the last one counts, and the push says so.
  const visible = list => {
    if (!asked && closed(vis) && list.some(f => f.sure && notPublic(f))) { vis = ask(true); asked = true; }
    if (!closed(vis)) return list;
    if (vis.source === 'old-cache' && list.some(f => f.sure && notPublic(f))) note = `GitHub did not answer whether ${slug || 'the repository'} is still private. It was at the last answer, so that counts.`;
    return list.filter(f => !notPublic(f));
  };
  let commits = spec.args ? readCommits(spec.args) : [], findings = visible(scan(commits, cfg, true, slug));
  if (findings.length && spec.args && spec.url) {
    const there = onServer(spec.url);
    if (there.length) {
      const left = new Set(git(['rev-list', '--stdin'], {input: [...commits.map(c => c.sha), ...there.map(x => '^' + x)].join('\n') + '\n'}).stdout.split('\n').filter(Boolean));
      commits = commits.filter(c => left.has(c.sha)); findings = findings.filter(f => left.has(f.full));
    }
  }
  if (spec.staged) {
    const ident = k => git(['var', k]).stdout.trim().replace(/ \d+ [+-]\d+$/, '');
    findings.push(...scan([{sha: 'staged', author: ident('GIT_AUTHOR_IDENT'), committer: ident('GIT_COMMITTER_IDENT'), trailers: '', message: '', patch: git(['-c', 'core.quotepath=off', 'diff', '--cached', '--no-color', '--no-ext-diff', '--no-renames', '-U0']).stdout}], cfg, true, slug));
    findings = visible(findings);
  }
  return {stops: findings.filter(f => f.sure), warnings: findings.filter(f => !f.sure), commits, visibility: vis.visibility, source: vis.source, note};
}

// {top, common}: asked once. A bare repository has no top folder.
let place = null;
function where() {
  if (place) return place;
  const top = git(['rev-parse', '--git-common-dir', '--show-toplevel'], {allowFail: true}).stdout.trim().split('\n');
  return (place = {common: path.resolve(top[0] || '.'), top: top[1] || null});
}
// The repository's own hooks that do not run, because core.hooksPath points here and the garden's
// config leaves them out (config.passThrough).
function skipped() {
  try { return fs.readdirSync(path.join(where().common, 'hooks')).filter(f => !/\.|^pre-push$/.test(f) && HOOK_NAMES.test(f) && !fs.existsSync(path.join(__dirname, f))); } catch { return []; }
}
const HOOK_NAMES = /^(?:(?:pre|post)-[a-z-]+|prepare-commit-msg|commit-msg|applypatch-msg|reference-transaction|sendemail-validate|push-to-checkout)$/;

function chain(args, stdinText) {
  const common = where().common;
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

const plain = f => ({commit: f.commit, where: f.where, kind: f.kind, detail: f.detail});

// One attempt. {stop} or {pass}; a failure throws.
function attempt(remoteName, remoteUrl, stdinText) {
  if (process.env.CADENCE_HOOK_FORCE_ERROR === HOOK) throw new Error('forced test error');
  const cfg = loadConfig();
  limit = cfg.timeout;
  if (!inScope(cfg, remoteUrl)) return {untouched: true};
  const {args, known} = outgoing(stdinText, remoteName);
  if (!args) return {untouched: true}; // only deletions
  let r;
  try { r = judge(cfg, {url: remoteUrl, remoteName, args}); } catch (e) { if (/longer than/.test(e.message)) throw e; r = judge(cfg, {url: remoteUrl, remoteName, args: known()}); }
  keepKnown(cfg);
  return {...r, cfg};
}

function main() {
  const [remoteName, remoteUrl] = process.argv.slice(2), t0 = Date.now();
  let stdinText = '';
  try { stdinText = fs.readFileSync(0, 'utf8'); } catch { /* nothing to send */ }
  const repo = () => { try { return path.basename(where().top || where().common); } catch { return null; } };
  let r = null, failure = null;
  for (let k = 0; k < 2 && !r; k++) try { r = attempt(remoteName, remoteUrl, stdinText); } catch (e) { failure = e; }
  if (!r) {
    const wait = mustWait(remoteUrl), why = String(failure.message);
    log(wait ? 'error-closed' : 'error-open', why, {repo: repo(), remote: remoteName, attempts: 2});
    if (wait) {
      process.stderr.write(`\n\u2716 Cadence outflow guard could not check this push, twice: ${why}\n  This repository is not known to be private, and a push to a public one cannot be taken back, so nothing was sent.\n` +
        '  Push again; go on with other work meanwhile. If it fails again, cadence-gardener guard status and guard check (in the garden) say what is wrong.\n');
      return 1;
    }
    process.stderr.write(`Cadence outflow guard: the push goes on unchecked, as the guard failed twice (${why}).\n`);
  } else if (!r.untouched) {
    const base = {repo: repo(), remote: remoteName, visibility: r.visibility, visibilitySource: r.source, commits: r.commits.length, ms: Date.now() - t0};
    if (r.cfg.unclassified.length) base.unclassified = r.cfg.unclassified;
    if (r.warnings.length) base.warnings = r.warnings.slice(0, 40).map(plain);
    if (r.stops.length) {
      process.stderr.write(report(r.stops, {remote: remoteName, visibility: r.visibility, count: r.commits.length, identity: r.cfg.identity, order: r.commits.map(c => c.sha)}));
      log('block', `${r.stops.length} finding(s)`, {...base, findings: r.stops.slice(0, 40).map(plain)});
      return 1;
    }
    const quiet = skipped();
    if (quiet.length) { base.skippedHooks = quiet; process.stderr.write(`Cadence outflow guard: this repository's own ${quiet.join(', ')} hook does not run while the guard is on. Add it to passThrough in .cadence/guard/config.json and run cadence-gardener guard install --yes.\n`); }
    if (r.note) process.stderr.write(`Cadence outflow guard: ${r.note}\n`);
    if (r.warnings.length) process.stderr.write(warnText(r.warnings));
    log('pass', r.warnings.length ? 'warnings only' : 'clean', base);
  }
  try { return chain(process.argv.slice(2), stdinText); } catch (e) {
    process.stderr.write(`Cadence outflow guard: the repository's own pre-push hook could not run: ${e.message}\n`);
    log('chain-failed', e.message, {remote: remoteName});
    return 1; // git, too, stops a push when the repository's own hook cannot run
  }
}

// The same check before a commit or before a hand-over: the staged change and the commits the remote
// does not have. {ok, stops, warnings, how}.
function early({cwd, remote = 'origin', base = null, head = 'HEAD'} = {}) {
  at = cwd || null;
  try {
    const cfg = loadConfig();
    limit = cfg.timeout;
    const named = !/[:/\\]/.test(remote) && git(['remote', 'get-url', '--push', remote], {allowFail: true});
    const url = named ? (named.status === 0 ? named.stdout.trim() : null) : remote;
    if (!url) return {ok: true, checked: false, reason: `this repository has no remote ${remote}; name one with --remote`};
    if (!inScope(cfg, url)) return {ok: true, checked: false, reason: 'not one of the repositories this garden guards'};
    const has = git(['rev-parse', '--verify', '-q', head + '^{commit}'], {allowFail: true}).status === 0;
    const args = !has ? null : [head, '--not', ...(base ? [base] : named ? [`--remotes=${remote}`] : [])];
    const staged = !base && git(['rev-parse', '--is-bare-repository']).stdout.trim() === 'false' && git(['diff', '--cached', '--quiet'], {allowFail: true}).status === 1;
    const r = judge(cfg, {url, args, staged});
    const how = r.stops.length ? fixes(r.stops, {identity: cfg.identity, order: [...(staged ? ['staged'] : []), ...r.commits.map(c => c.sha)]}) : [];
    const inStage = staged && r.stops.some(f => f.commit === 'staged');
    return {ok: !r.stops.length, checked: true, visibility: r.visibility, commits: r.commits.length, staged, ...(r.note ? {note: r.note} : {}), stops: r.stops.map(plain), warnings: r.warnings.map(plain), ...(how.length ? {how: inStage ? [`Not committed yet: correct the staged change${cfg.identity ? ` and commit as ${cfg.identity}` : ''}.`, ...(r.stops.some(f => f.commit !== 'staged') ? how : [])] : how} : {})};
  } finally { at = null; }
}

if (require.main === module) process.exitCode = main() && 9; // 9: stop (the shell hook tells it from a crash)
module.exports = {githubSlug, readCommits, addedLines, allowed, scan, outgoing, visibilityOf, loadConfig, judge, early, named, knownLines, mustWait, fixes, ownWord, setRepository: d => { at = d; }};
