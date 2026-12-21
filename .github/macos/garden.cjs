// Sets up a garden in an empty folder with the commands that a person runs, then feeds made-up tool
// events to the hooks that it installed. No model, no sign-in. The packages come from a server on this
// machine. Usage: node garden.cjs <folder with the packed files> <empty folder>
'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), crypto = require('node:crypto'), {execFileSync, spawn, spawnSync} = require('node:child_process');
const packs = path.resolve(process.argv[2]), root = path.resolve(process.argv[3]), local = {};
let bad = 0;
const ok = (name, good, text = '') => { if (!good) bad++; console.log((good ? 'ok      ' : 'FAILED  ') + name + (good ? '' : '\n' + String(text).slice(0, 3000))); };

for (const file of fs.readdirSync(packs).filter(f => f.endsWith('.tgz'))) {
  const bytes = fs.readFileSync(path.join(packs, file)), pkg = JSON.parse(execFileSync('tar', ['-xzOf', file, 'package/package.json'], {cwd: packs, encoding: 'utf8'}));
  local[pkg.name] = {pkg, file, bytes, integrity: 'sha512-' + crypto.createHash('sha512').update(bytes).digest('base64'), shasum: crypto.createHash('sha1').update(bytes).digest('hex')};
}
const server = http.createServer((request, answer) => {
  const name = decodeURIComponent(new URL(request.url, 'http://x').pathname).slice(1), send = (code, body) => answer.writeHead(code).end(body);
  const packed = Object.values(local).find(x => 'packed/' + x.file === name), found = local[name];
  if (packed) return send(200, packed.bytes);
  if (!found) return send(404, '{}');
  const v = found.pkg.version, now = new Date().toISOString();
  send(200, JSON.stringify({_id: name, name, 'dist-tags': {latest: v}, time: {created: now, modified: now, [v]: now},
    versions: {[v]: {...found.pkg, _id: `${name}@${v}`, dist: {integrity: found.integrity, shasum: found.shasum, tarball: `http://127.0.0.1:${server.address().port}/packed/${found.file}`}}}}));
});

const json = text => { try { return JSON.parse(text); } catch { return null; } };
function hooks() {
  const settings = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8')).hooks;
  // Every hook command starts and ends well with an event that asks for nothing.
  for (const [event, groups] of Object.entries(settings)) for (const g of groups) for (const h of g.hooks) {
    const tool = event.includes('ToolUse') ? {tool_name: (g.matcher || 'Bash').split('|')[0], tool_input: {command: 'ls', questions: []}, tool_response: {}} : {prompt: 'hello', source: 'startup'};
    const r = spawnSync(h.command, {shell: true, cwd: root, encoding: 'utf8', input: JSON.stringify({session_id: 't', cwd: root, hook_event_name: event, tool_use_id: 'x', transcript_path: path.join(root, 'none.jsonl'), ...tool}), env: {...process.env, CLAUDE_PROJECT_DIR: root}});
    ok(`${event} ${g.matcher || ''} ${/([a-z-]+)\.cjs/.exec(h.command)?.[1]}`, r.status === 0 && !r.stderr.trim(), `exit ${r.status} ${r.stdout}${r.stderr}`);
  }
  // Ordinary work passes; what an assistant may not do is refused.
  const decide = (tool_name, tool_input) => {
    const said = [];
    for (const g of settings.PreToolUse) if (new RegExp(`^(?:${g.matcher})$`).test(tool_name)) for (const h of g.hooks) {
      const r = spawnSync(h.command, {shell: true, cwd: root, encoding: 'utf8', input: JSON.stringify({session_id: 't', cwd: root, hook_event_name: 'PreToolUse', tool_use_id: 'x', tool_name, tool_input}), env: {...process.env, CLAUDE_PROJECT_DIR: root}});
      if (r.status !== 0 && r.status !== 2) throw new Error(`a hook ended with ${r.status}: ${r.stderr}`);
      const d = json(r.stdout)?.hookSpecificOutput; if (r.status === 2 || d?.permissionDecision === 'deny') said.push(d?.permissionDecisionReason || r.stderr);
    }
    return said;
  };
  const file = f => ({file_path: path.join(root, f), content: 'x'});
  for (const [name, tool, input] of [['write a description', 'Write', file('.cadence/custom/agents/recipe-keeper/definition.md')], ['write a Skill', 'Write', file('.claude/skills/shopping-list/SKILL.md')],
    ['write a file of the project', 'Write', file('notes.md')], ['commit', 'Bash', {command: 'git add -A && git commit -m "New garden"'}], ['doctor', 'Bash', {command: 'npx --no-install cadence-gardener doctor'}]]) { const said = decide(tool, input); ok('passes: ' + name, !said.length, said.join('\n')); }
  for (const [name, tool, input] of [['change the hook settings', 'Write', file('.claude/settings.json')], ['remove the hooks', 'Bash', {command: 'npx cadence-gardener hooks remove --yes'}]]) ok('refused: ' + name, decide(tool, input).length > 0, 'nothing refused it');
}

server.listen(0, '127.0.0.1', async () => {
  const registry = `http://127.0.0.1:${server.address().port}/`, version = local['@cadence-garden/gardener'].pkg.version;
  const run = (command, args) => new Promise(done => {
    const p = spawn(command, args, {cwd: root, env: {...process.env, npm_config_registry: registry, npm_config_cache: path.join(root, '..', 'npm-cache'), npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false'}});
    let out = '', err = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d); p.stdin.end();
    p.on('close', code => done({code, out, all: out + err, json: json(out)}));
  });
  const gardener = (...args) => run('npx', ['--no-install', 'cadence-gardener', ...args]);
  try {
    let r = await run('git', ['init', '-b', 'main']); ok('git init', r.code === 0, r.all);
    r = await run('npx', ['-y', `@cadence-garden/gardener@${version}`, 'prepare', '--dest', '.', '--create', '--install']); ok(`prepare with ${version}`, r.code === 0, r.all);
    r = await gardener('hooks', 'install', '--yes'); ok('hooks install --yes', r.code === 0, r.all);
    r = await gardener('doctor'); ok('doctor', r.json?.ok === true, r.all); console.log(JSON.stringify({python: r.json?.python?.version, hooks: r.json?.hooks?.gardener, warnings: r.json?.warnings ?? null}));
    r = await gardener('hooks', 'status'); ok('hooks status', r.code === 0, r.all);
    r = await gardener('conduct'); ok('conduct', r.json?.ok === true, r.all);
    r = await run('npm', ['run', '-s', 'gardener', '--', 'conduct', '--contexts', 'request.receive']); ok('conduct through the npm script', r.json?.ok === true, r.all);
    r = await gardener('role', 'gardener'); ok('role gardener', r.code === 0 && r.json?.ok !== false, r.all);
    r = await gardener('updates', '--check'); ok('updates --check', /verified-no-compatible-update/.test(r.out), r.all);
    hooks();
  } catch (error) { ok('the run itself', false, error.stack); }
  server.close(); server.closeAllConnections();
  console.log(bad ? `${bad} failed` : 'all ok'); process.exitCode = bad ? 1 : 0;
});
