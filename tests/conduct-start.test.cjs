'use strict';
// What `conduct --contexts` prints for an assistant (lib/conduct-start.mjs): protections first, then
// whole operations, then one command per later moment; nothing is lost. `--full` is for programs.
const test = require('node:test');
const assert = require('node:assert');
const later = require('./later.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const repo = path.resolve(__dirname, '..');

let hasBase = true; try { require.resolve('@cadence-garden/assistant-base/python'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';

function garden(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readable-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const scope = path.join(root, 'node_modules', '@cadence-garden');
  fs.mkdirSync(scope, {recursive: true}); fs.mkdirSync(path.join(root, 'docs'));
  fs.symlinkSync(repo, path.join(scope, 'gardener'), 'junction');
  fs.symlinkSync(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')), path.join(scope, 'assistant-base'), 'junction');
  const add = (name, length) => { fs.writeFileSync(path.join(root, 'docs', name), 'A rule of "this" garden.\n'.repeat(length / 25)); return {path: 'docs/' + name, contexts: ['gardener.work'], required: true}; };
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'garden', private: true, scripts: {gardener: 'cadence-gardener'}, dependencies: {'@cadence-garden/gardener': JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version},
    cadence: {projectAdditions: [add('plan.md', 300000), add('policy.md', 5000)]}}));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Garden\n');
  return root;
}

const runner = root => args => {
  const r = spawnSync(process.execPath, [path.join(repo, 'bin', 'cadence-gardener.mjs'), ...args], {cwd: root, encoding: 'utf8', maxBuffer: 1e8});
  return {s: r.stdout, code: r.status, j: JSON.parse(r.stdout)};
};
const words = c => c.replace('npm run gardener -- ', '').split(' ');
// Reads as an assistant does: only the commands that the answers name.
const follow = (run, args) => {
  const parts = [run(args)];
  for (;;) { const m = (parts.at(-1).j.last || '').match(/run: (.* --from \d+ --of [0-9a-f]{12})$/); if (!m) return parts; parts.push(run(words(m[1]))); }
};
const START = ['conduct', '--contexts', 'request.receive,work.start'];
const base = r => r.path.split(/[\\/]/).at(-1);

test('sections: the pieces of a text are the text, and an unknown heading moves nothing', async () => {
  const {sectionsOf, take} = await import('../lib/sections.mjs'), content = '# T\n\nintro\n\n## A\n\na\n\n## B\n\nb\n', r = {path: 'x.md', content};
  assert.strictEqual(sectionsOf(content).map(s => s.text).join(''), content);
  const {kept, taken} = take(r, [{id: 'later', texts: [{path: 'x.md', sections: ['A']}]}]);
  assert.deepStrictEqual([kept.content, taken.get('later').content], ['# T\n\nintro\n\n## B\n\nb\n', '## A\n\na\n\n']);
  assert.strictEqual(take(r, [{id: 'later', texts: [{path: 'x.md', sections: ['A', 'Gone']}]}]).kept, r);
});

test('every heading that the map names exists in the installed text', {skip: needBase}, async () => {
  const {GROUPS} = await import('../lib/conduct-start.mjs'), {sectionsOf} = await import('../lib/sections.mjs');
  const baseRoot = path.dirname(require.resolve('@cadence-garden/assistant-base/package.json'));
  for (const g of GROUPS) for (const t of g.texts) if (t.sections) {
    const file = [path.join(repo, t.path), path.join(baseRoot, 'payload', t.path)].find(f => fs.existsSync(f));
    assert.ok(file, t.path);
    const have = sectionsOf(fs.readFileSync(file, 'utf8')).map(s => s.heading);
    for (const h of t.sections) assert.ok(have.includes(h), `${t.path}: ${h}`);
  }
});

test('hubs: the hub and lane cards open with a marker that the installed hooks recognise; a pool card has none', {skip: needBase}, () => {
  const {markerOf} = require(path.join(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')), 'hooks', 'hook-lib.cjs'));
  const card = f => fs.readFileSync(path.join(__dirname, '..', 'bootstrap', 'templates', f), 'utf8');
  for (const f of ['hub-card.md', 'lane-card.md']) {
    const brief = card(f).replace('role=<' + /role=<([^>]*)>/.exec(card(f))[1] + '>', 'role=lane-a').replace(/parent=<[^>]*>/, 'parent=local_1');
    assert.deepStrictEqual(markerOf(brief), {role: 'lane-a', parent: 'local_1'}, f);
    assert.deepStrictEqual(markerOf('Background (from the session that started this one):\nctx\n\nTask:\n' + brief), {role: 'lane-a', parent: 'local_1'}, f + ' in a started chat');
  }
  assert.ok(!card('pool-card.md').includes('Cadence delegate:'));
  // Without a role of its own the chat gets its rules from the second line: both cores, at their installed place.
  const base = path.dirname(require.resolve('@cadence-garden/assistant-base/package.json'));
  for (const f of ['hub-card.md', 'lane-card.md']) {
    const named = [...card(f).split('\n')[1].matchAll(/`node_modules\/@cadence-garden\/assistant-base\/([^`]+)`/g)].map(m => m[1]);
    assert.deepStrictEqual(named.map(p => path.basename(p)), ['assistant-core.md', 'core.md'], f);
    for (const p of named) assert.ok(fs.existsSync(path.join(base, p)), p);
  }
});
test('hubs: a pool names its current item, and the hub reports it before its status', () => {
  const [request, callback] = fs.readFileSync(path.join(__dirname, '..', 'bootstrap', 'templates', 'pool-card.md'), 'utf8').split('# Callback:');
  assert.match(request, /^\| Current item \|/m);
  const at = s => callback.indexOf(s);
  assert.ok(at('**Finishing:**') > 0 && at('**Finishing:**') < at('**Status:**') && at('**Status:**') < at('**Queue:**'));
});
test('hubs: the catalog lists them, and setting them up reaches the hub module and the hub-setup Skill', {skip: needBase}, t => {
  const run = runner(garden(t)), want = ['bootstrap/references/hubs.md', 'bootstrap/skills/hub-setup/SKILL.md'];
  const paths = rs => (rs || []).filter(r => r.content).map(r => r.path.replaceAll('\\', '/'));
  const catalog = run(['conduct']).s;
  for (const s of ['gardener.hubs', 'hubs.setup']) assert.ok(catalog.includes(s), `catalog: ${s}`);
  const text = paths(run(['conduct', '--text', 'hubs']).j.resources);
  for (const f of want) assert.ok(text.some(p => p.endsWith(f)), `--text hubs: ${f}`);
  const parts = follow(run, ['conduct', '--contexts', 'hubs.setup']), got = parts.flatMap(p => paths(p.j.resources));
  for (const l of later(parts[0].j.by_need).map(l => l.command)) for (const p of follow(run, words(l))) got.push(...paths(p.j.resources));
  for (const f of want) assert.ok(got.some(p => p.endsWith(f)), `--contexts hubs.setup: ${f}`);
});

test('the protections come first, and the answer ends with the checks at the end of the work', {skip: needBase}, t => {
  const run = runner(garden(t)), one = run(START);
  assert.ok(one.s.length <= 24001, `${one.s.length} characters`);
  assert.deepStrictEqual(one.j.resources.filter(r => r.layer !== 'project').slice(0, 3).map(base), ['assistant-core.md', 'role-boundary.md', 'core.md']);
  assert.deepStrictEqual([Object.keys(one.j)[0], Object.keys(one.j).at(-1)], ['identity', 'last']);
  assert.strictEqual(one.j.last, 'Before you ask anyone a question, run: npm run gardener -- conduct --text questions. Before you say that it is done, run: npm run gardener -- conduct --text finish');
  const here = one.j.resources.map(r => r.content).join('\n');
  for (const s of ['Read before overwrite', 'External paths require the user\'s explicit direction', 'Fail on gaps instead of inventing a result']) assert.ok(here.includes('## ' + s), s);
  for (const s of ['Always irreversible', 'is not its only']) assert.ok(one.j.resources[1].content.includes(s), s);
  assert.ok(one.j.read_files.includes('docs/plan.md (300000 characters)'), 'a long text of the project is named as a file to read');
  assert.ok(one.j.read_files.some(f => f.startsWith('docs/policy.md ')) || one.j.resources.some(r => r.path === 'docs/policy.md' && r.layer === 'project'));
});

test('every text of --full is in the answer or behind a command that it names', {skip: needBase}, t => {
  const run = runner(garden(t));
  for (const c of ['request.receive,work.start', 'request.receive,work.start,artifact.publish,agent.delegate,task.delegate', 'work.accept', 'human.ask']) {
    const full = run(['conduct', '--contexts', c, '--full']).j, parts = follow(run, ['conduct', '--contexts', c]), got = parts.flatMap(p => p.j.resources), one = parts[0].j;
    const lines = [...later(one.by_need).map(l => l.command), ...[...(parts.at(-1).j.last || '').matchAll(/run: (.*?--text [a-z-]+)/g)].map(m => m[1])];
    for (const l of new Set(lines)) for (const p of follow(run, words(l))) { assert.strictEqual(p.code, 0, p.s.slice(0, 200)); assert.ok(p.s.length <= 24001); got.push(...p.j.resources.filter(r => r.content)); }
    for (const p of parts) assert.ok(p.s.length <= 24001, `${p.s.length} characters`);
    for (const r of full.resources) {
      if ((one.read_files || []).some(f => f.startsWith(r.path + ' '))) continue;
      const mine = got.filter(g => base(g) === base(r)).map(g => g.content).join('\n');
      for (const s of r.content.split(/^(?=## )/m)) assert.ok(mine.includes(s.trim()), `${c}: ${r.path} ${s.slice(0, 50)}`);
    }
  }
});

test('conduct names the laws in one line, also when they need work, and stays at one answer', {skip: needBase}, t => {
  const root = garden(t), run = runner(root), start = ['conduct', '--contexts', 'request.receive,work.start'];
  assert.match(run(start).j.laws, /laws apply/);
  assert.strictEqual(run(['laws', 'apply']).j.ok, true);
  const parts = follow(run, start);
  assert.strictEqual(parts.length, 1);
  assert.match(parts[0].j.laws, /top of AGENTS\.md, above every text here\. If you cannot see their text now, read it first/);
  assert.strictEqual(run(['conduct']).j.laws, undefined);
  // The block with the laws makes the entry file longer; its own rules stay in the answer, the laws do not come twice.
  const json = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(json, 'utf8'));
  pkg.cadence.projectAdditions = [{path: 'AGENTS.md', required: true}]; fs.writeFileSync(json, JSON.stringify(pkg));
  fs.appendFileSync(path.join(root, 'AGENTS.md'), '\nAsk before you change the budget.\n');
  const again = follow(run, start), entry = again[0].j.resources.find(r => r.path === 'AGENTS.md'), file = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  assert.strictEqual(again.length, 1); assert.strictEqual(again[0].j.read_files, undefined);
  assert.match(file, /cadence-gardener:laws/);
  assert.ok(entry, 'the entry file is in the answer');
  assert.doesNotMatch(entry.content, /cadence-gardener:laws|Purpose: a person can hand over/);
  assert.ok(entry.content.includes(file.split('<!-- /cadence-gardener:laws -->')[1].trim()));
});

test('an operation is printed whole or named with its command, never cut', {skip: needBase}, t => {
  const one = runner(garden(t))(['conduct', '--contexts', 'request.receive,work.start,artifact.publish']).j;
  assert.notStrictEqual(one.resources.some(r => base(r) === 'publication-artifacts.md'), later(one.by_need).some(l => l.command.endsWith('--text publish')));
  assert.ok(one.resources.every(r => !r.piece));
});

test('texts that were asked for and have no room are announced at the beginning and at the end, with their commands', {skip: needBase}, t => {
  const run = runner(garden(t)), print = 'npm run gardener -- conduct --text ', ends = ['Before you ask anyone a question, run: ' + print + 'questions', 'Before you say that it is done, run: ' + print + 'finish'];
  const commands = groups => groups.map(([when, id]) => `${when}, run: ${print}${id}`), say = groups => 'Not all texts of the operations you named are in this answer. ' + commands(groups).join('. ');
  const short = 'Not all texts of the operations you named are in this answer: missing_texts has the commands for them';
  const work = ['Before you change anything yourself', 'work'], helpers = ['Before you start a helper or hand work to one', 'helpers'], results = ['Before you accept the result of a helper, or have work reviewed, merged or released', 'results'], next = /^Before you change anything, run: npm run gardener -- conduct --contexts \S+ --from \d+ --of [0-9a-f]{12}$/;
  // [operations, the groups that have no room, more than one part]
  for (const [contexts, left, several] of [
    ['request.receive,delivery.coordinate,work.start', [work], false],
    ['request.receive,task.delegate', [helpers], false],
    ['request.receive,delivery.coordinate,work.start,task.delegate', [work, helpers], false],
    ['request.receive,report.summary,work.start,project.orient', [work], true],
    ['request.receive,mode.manage,work.start', [work], true],
    // The resolver selects none of these texts for this operation; the map of the moments asks for them.
    ['result.accept', [results], false],
    ['request.receive,work.start,result.accept', [results], false],
  ]) {
    const parts = follow(run, ['conduct', '--contexts', contexts]), first = parts[0].j.first, last = parts.at(-1).j, message = say(left), working = contexts.includes('work.start');
    for (const p of parts) assert.ok(p.s.length <= 24001, `${contexts}: ${p.s.length} characters`);
    assert.strictEqual(parts.length > 1, several, contexts);
    assert.deepStrictEqual(parts[0].j.missing_texts, commands(left), contexts);
    // The command for the next part ends the first line, so that a reader can take it from there.
    if (several) { assert.ok(first.startsWith(short + '. '), contexts); assert.match(first.slice(short.length + 2), next, contexts); assert.strictEqual(last.first, message, contexts); }
    else assert.strictEqual(first, short, contexts);
    assert.strictEqual(last.last, [message, ...(working ? ends : [])].join('. '), contexts);
    // Each command prints the texts of its group, and none of them was in the answer.
    const here = parts.flatMap(p => p.j.resources.map(base));
    for (const [, id] of left) {
      const texts = follow(run, ['conduct', '--text', id]).flatMap(p => p.j.resources);
      assert.ok(texts.length && texts.some(r => !here.includes(base(r))), `${contexts}: ${id}`);
      if (id === 'work') assert.deepStrictEqual(['directory-boundary.md', 'strict-execution.md'].filter(f => !texts.some(r => base(r) === f)), []);
    }
  }
  const whole = run(START);
  assert.ok(!/Not all texts of the operations|missing_texts/.test(whole.s), 'an answer with every text says nothing');
});

test('an unknown group and changed texts are errors that name the way on', {skip: needBase}, t => {
  const run = runner(garden(t));
  assert.match(run(['conduct', '--text', 'nothing']).j.error, /^No text group "nothing"\. Groups: work, /);
  const wrong = run(['conduct', '--contexts', 'work.start', '--from', '1', '--of', '000000000000']);
  assert.deepStrictEqual([wrong.code, wrong.j.ok], [1, false]);
  assert.match(wrong.j.error, /Start again: npm run gardener -- conduct --contexts work\.start$/);
});

test('a text of the project for a later moment comes with that moment', {skip: needBase}, t => {
  const root = garden(t), file = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(file, 'utf8')), run = runner(root);
  fs.writeFileSync(path.join(root, 'docs', 'asking.md'), '# How we ask\n');
  pkg.cadence.projectAdditions.push({path: 'docs/asking.md', contexts: ['questions'], required: true});
  fs.writeFileSync(file, JSON.stringify(pkg));
  assert.ok(!JSON.stringify(run(START).j).includes('asking.md'));
  const asked = run(['conduct', '--text', 'questions']).j;
  assert.ok(asked.resources.some(r => r.path === 'docs/asking.md' && r.content === '# How we ask\n'));
  assert.ok(!JSON.stringify(asked).includes('policy.md'), 'a text of the start is not repeated');
});

test('long texts of the project push out no protection and no part of an operation', {skip: needBase}, t => {
  const root = garden(t), file = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(file, 'utf8')), run = runner(root);
  const calls = [START, ['conduct', '--contexts', 'request.receive,work.start,artifact.publish,agent.delegate,task.delegate'], ['conduct', '--text', 'helpers']];
  const own = args => follow(run, args).map(p => p.j.resources.filter(r => r.layer !== 'project').map(r => [r.path, r.content]));
  const read = () => calls.map(a => own(a)), set = list => { pkg.cadence.projectAdditions = list.map(([name, length]) => {
    fs.writeFileSync(path.join(root, 'docs', name), 'A rule of "this" garden.\n'.repeat(length / 25));
    return {path: 'docs/' + name, contexts: ['gardener.work', 'gardener.delegate'], required: true};
  }); fs.writeFileSync(file, JSON.stringify(pkg)); };
  set([]); const before = read();
  // One long text, and the same amount in many short ones.
  for (const list of [[['long.md', 50000]], Array.from({length: 20}, (_, i) => [`short-${i}.md`, 2500])]) {
    set(list);
    assert.deepStrictEqual(read().map(x => x.flat()), before.map(x => x.flat()), 'the texts of the packages are the same, whole and in the same order');
    const parts = follow(run, START), one = parts[0].j;
    assert.deepStrictEqual(parts.map(p => p.s.length).filter(n => n > 24001), []);
    assert.deepStrictEqual(parts[0].j.resources.filter(r => r.layer !== 'project').map(r => [r.path, r.content]), before[0][0], 'the first answer holds what it held without them');
    assert.strictEqual(parts.at(-1).j.last, 'Before you ask anyone a question, run: npm run gardener -- conduct --text questions. Before you say that it is done, run: npm run gardener -- conduct --text finish');
    for (const [name] of list) assert.ok((one.read_files || []).some(f => f.startsWith(`docs/${name} `)) || parts.some(p => p.j.resources.some(r => r.path === 'docs/' + name)), name + ' is printed or named');
  }
});

test('the named commands keep the flags of the call, and the moments every work meets are named', {skip: needBase}, t => {
  const run = runner(garden(t)), parts = follow(run, ['conduct', '--unattended', '--run-id', 'night', '--contexts', 'request.receive,work.start']).map(p => p.j), one = parts[0];
  assert.ok(parts.length <= 2, 'one answer, or a second one that the first names');
  const lines = [...later(one.by_need).map(l => l.command), ...later(one.by_need).example, ...parts.flatMap(p => p.last.split('. '))];
  for (const l of lines) assert.match(l, /conduct --unattended --run-id night( --|$)/, l);
  for (const id of ['publish', 'results', 'helpers', 'questions', 'finish']) assert.ok(lines.some(l => l.endsWith('--text ' + id)), id);
  assert.strictEqual(run(words(later(one.by_need).find(l => l.name === 'results').command)).code, 0);
});

test('a daily update check that could not finish says so once, with the command that repeats it', {skip: needBase}, t => {
  // This garden has no lock file, so its check cannot finish, like one without a reachable registry.
  const run = runner(garden(t)), first = run(START);
  assert.match(first.j.update_check, /could not finish, so it is unknown whether a newer version exists\..* run: npm run gardener -- updates --check$/);
  assert.ok(first.s.length <= 24001, first.s.length + ' characters');
  const again = run(words(first.j.update_check.split('run: ')[1]));
  assert.deepStrictEqual([again.code, again.j.state], [0, 'check-unavailable']);
  assert.ok(!('update_check' in run(START).j), 'later on the same day nothing is said again');
});

test('the notice of an available update changes no text and no later part, however long it is', async () => {
  const {conductStart} = await import('../lib/conduct-start.mjs'), file = (name, length) => ({path: name, layer: 'base', content: `# ${name}\n\n` + 'A rule of this text.\n\n'.repeat(length / 22)});
  const value = {resources: [file('role-boundary.md', 2000), file('a.md', 9000), file('b.md', 14000), file('c.md', 20000)]}, options = {head: {identity: {identity: 'x'}, rest: {}}, asked: ['work.start'], boundary: value.resources[0], run: 'cmd', command: 'cmd --contexts work.start'};
  const read = once => { const parts = [conductStart(value, {...options, once})]; for (let m; (m = /--from (\d+) --of (\w+)$/.exec(parts.at(-1).last || ''));) parts.push(conductStart(value, {...options, from: Number(m[1]), of: m[2]})); return parts; };
  const texts = parts => parts.flatMap(p => p.resources).map(r => r.content).join('');
  for (const length of [300, 4000, 9000]) { const parts = read({update_check: 'x'.repeat(length)}); for (const p of parts) assert.ok(p.ok && JSON.stringify(p).length <= 24000, `${length}: ${p.error || JSON.stringify(p).length}`); assert.strictEqual(texts(parts), texts(read({}))); }
});

test('a broken mode of the project shows at the start, and the default says nothing', {skip: needBase}, t => {
  const root = garden(t), run = runner(root);
  assert.ok(!('operatingMode' in run(START).j));
  const file = path.join(root, '.cadence', 'custom', 'gardener', 'settings.json');
  fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, '{"mode":"gone"}');
  const mode = run(START).j.operatingMode;
  assert.deepStrictEqual([mode?.fallback, typeof mode?.note], [true, 'string']);
});

test('a group asked together with operations comes, and a low limit of the host is kept', {skip: needBase}, t => {
  const root = garden(t), run = runner(root);
  assert.deepStrictEqual(run(['conduct', '--contexts', 'work.start', '--text', 'publish']).j, run(['conduct', '--text', 'publish']).j);
  const low = args => { const r = spawnSync(process.execPath, [path.join(repo, 'bin', 'cadence-gardener.mjs'), ...args], {cwd: root, encoding: 'utf8', env: {...process.env, CADENCE_OUTPUT_LIMIT: '6000'}}); return {s: r.stdout, code: r.status, j: JSON.parse(r.stdout)}; };
  const parts = follow(low, START), full = run([...START, '--full']).j.resources;
  assert.deepStrictEqual(parts.map(p => p.s.length).filter(n => n > 6001), []);
  const got = parts.flatMap(p => p.j.resources.filter(r => r.layer !== 'project')).map(r => r.content).join('');
  assert.ok(got.includes(full.find(r => base(r) === 'assistant-core.md').content), 'the pieces join to the whole text');
  for (const {command: l} of later(parts[0].j.by_need).filter(x => x.name)) for (const p of follow(low, words(l))) assert.ok(p.s.length <= 6001, `${l}: ${p.s.length}`);
});

// Bridge 0.6.14 (lib/bridge.mjs, confirm) makes exactly this call and reads ok, error,
// resources[].path and mode.plant.
test('conduct --full keeps what the migration bridge reads', {skip: needBase}, t => {
  const r = runner(garden(t))(['conduct', '--profile', 'contextual', '--contexts', 'request.receive', '--full']);
  assert.deepStrictEqual([r.code, r.j.ok], [0, true]);
  assert.ok('plant' in r.j.mode);
  const paths = r.j.resources.map(x => x.path);
  for (const p of ['bootstrap/core.md', 'bootstrap/references/orient-and-report.md']) assert.ok(paths.includes(p), p);
  for (const x of r.j.resources) assert.ok(typeof x.content === 'string' && x.absolute && (x.owner || x.layer === 'project'), x.path);
  for (const k of ['identity', 'boundaries', 'route', 'loaded', 'operatingMode', 'unattended', 'consumer', 'precedence', 'gardenerContext', 'contextProfile', 'update_check', 'bridge']) assert.ok(k in r.j, k);
});
