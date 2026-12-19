'use strict';
// Answers an assistant can read whole (lib/readable.mjs): below the limit at which a host stores a
// command output in a file, and when something does not fit, the first lines say how to read it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const repo = path.resolve(__dirname, '..');
const HOST_LIMIT = 30000; // Claude Code stores a longer command output in a file

let hasBase = true; try { require.resolve('@cadence-garden/assistant-base/python'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';
const lib = () => import('../lib/readable.mjs');

const text = (name, length, layer = 'gardener') => ({path: name, layer, absolute: '/x/' + name, content: ('A "rule" of ' + name + ' \u{1F33F}\\\n').repeat(Math.ceil(length / 20))});
const value = (resources, extra = {}) => ({identity: 'You are X.', route: 'Route first.', ok: true, resources, catalog: [], ...extra});
// Every part, found only through what the answers themselves name.
const follow = (readable, v, options) => {
  const one = readable(v, options), parts = [one];
  for (const c of one.read_next || []) { const [, from, of] = c.match(/^cmd --from (\d+) --of ([0-9a-f]{12})$/); parts.push(readable(v, {...options, from: Number(from), of})); }
  return parts;
};
const joined = parts => {
  const got = [];
  for (const e of parts.flatMap(p => p.resources)) { const last = got.at(-1); if (e.piece && last?.path === e.path) last.content += e.content; else { const {piece, ...rest} = e; got.push(rest); } }
  return got;
};

test('an answer within the limit is unchanged', async () => {
  const {readable} = await lib(), v = value([text('a.md', 500)]);
  assert.strictEqual(readable(v, {key: 'resources', command: 'cmd'}), v);
});

test('a long answer says so first, every part fits, and the parts hold every text in order', async () => {
  const {readable, ANSWER_LIMIT} = await lib();
  for (const limit of [ANSWER_LIMIT, 12000, 6000]) {
    const texts = Array.from({length: 30}, (_, i) => text(`t${i}.md`, 300 + i * 170)), v = value(texts);
    const parts = follow(readable, v, {key: 'resources', command: 'cmd', limit});
    assert.ok(parts.length > 2);
    for (const p of parts) assert.ok(JSON.stringify(p).length <= limit, `${JSON.stringify(p).length} of ${limit}`);
    assert.deepStrictEqual(Object.keys(parts[0]).slice(0, 4), ['identity', 'incomplete', 'route', 'read_next'], 'the note comes before any text');
    assert.match(parts[0].incomplete, /^INCOMPLETE: \d+ of \d+ entries are here\. Before you act, run every command in read_next and read its answer, or read the files in later\./);
    assert.deepStrictEqual(joined(parts), texts);
    assert.deepStrictEqual([...new Set([...parts[0].resources.map(r => r.path), ...parts[0].later.map(n => n.split(' ')[0].replace('/x/', ''))])], texts.map(t => t.path), 'the texts that come later are named');
    for (const p of parts.slice(1, -1)) assert.match(p.incomplete, /Read on before you act: cmd --from/);
    assert.match(parts.at(-1).complete, /the last part/);
  }
});

test('later parts do not move when a status field of the first part changes', async () => {
  const {readable} = await lib(), texts = Array.from({length: 20}, (_, i) => text(`t${i}.md`, 4000));
  const o = {key: 'resources', command: 'cmd'}, first = readable(value(texts), o);
  const [, from, of] = first.read_next[0].match(/--from (\d+) --of (\w+)/);
  assert.deepStrictEqual(readable(value(texts, {status: 'x'.repeat(5000)}), {...o, from: Number(from), of}), readable(value(texts), {...o, from: Number(from), of}));
});

test('changed texts and a wrong number are an error that names the command, never a wrong part', async () => {
  const {readable} = await lib(), texts = Array.from({length: 20}, (_, i) => text(`t${i}.md`, 4000));
  const o = {key: 'resources', command: 'cmd'}, of = readable(value(texts), o).read_next[0].match(/--of (\w+)/)[1];
  const changed = readable(value([...texts.slice(1), text('new.md', 100)]), {...o, from: 5, of});
  assert.deepStrictEqual([changed.ok, changed.resources], [false, undefined]);
  assert.match(changed.error, /changed .* Start again: cmd$/);
  for (const from of [NaN, -1, 20, 1.5]) assert.match(readable(value(texts), {...o, from}).error, /--from takes a number from 0 to 19/);
});

test('a long project file is named for reading; a long package text is split and nothing is lost', async () => {
  const {readable} = await lib();
  const plan = text('plan.md', 400000, 'project'), big = text('big.md', 70000), v = value([text('a.md', 900), plan, big]);
  const parts = follow(readable, v, {key: 'resources', command: 'cmd'}), got = joined(parts);
  for (const p of parts) assert.ok(JSON.stringify(p).length <= 24000);
  assert.deepStrictEqual(parts[0].read_files, ['/x/plan.md']);
  assert.deepStrictEqual(readable(v, {key: 'resources', command: 'cmd', root: '/x'}).read_files, ['plan.md']);
  assert.match(got[1].omitted, new RegExp(`^${plan.content.length} characters, left out .* read this file before you act\\.$`));
  assert.strictEqual(got[1].absolute, plan.absolute);
  assert.strictEqual(got[2].content, big.content);
});

test('a text without a known file is never named as a path', async () => {
  const {readable} = await lib(), {absolute, ...bare} = text('b.md', 20000);
  const r = readable(value([text('a.md', 11000), {...bare, owner: 'base', layer: 'base', content: bare.content.slice(0, 9000)}, text('c.md', 9000)]), {key: 'resources', command: 'cmd', root: '/x'});
  assert.ok(r.later.includes('b.md of base, with read_next only'), JSON.stringify(r.later));
});

test('a long file that is only named shows its headings and their lines', async () => {
  const {readable} = await lib();
  const plan = {...text('plan.md', 100, 'project'), content: '# Plan\n' + 'x\n'.repeat(30000) + '## Now\nact\n### Detail\n## Historical section index\n'};
  const [e] = readable(value([plan]), {key: 'resources', command: 'cmd', pointers: true}).resources;
  assert.deepStrictEqual(e.sections, ['line 1: Plan', 'line 30002: Now', 'line 30005: Historical section index']);
  const many = {...plan, content: plan.content + '## More\n'.repeat(40)};
  assert.strictEqual(readable(value([many]), {key: 'resources', command: 'cmd', pointers: true}).resources[0].sections.at(-1), '31 more');
});

test('a list without texts, such as a catalog, is delivered in parts too', async () => {
  const {readable} = await lib(), catalog = Array.from({length: 400}, (_, i) => ({id: 'module.' + i, triggers: ['x'.repeat(100)]}));
  const o = {key: 'catalog', command: 'cmd'}, parts = follow(readable, {ok: true, catalog}, o);
  assert.ok(parts.length > 1);
  assert.deepStrictEqual(parts.flatMap(p => p.catalog), catalog);
});

test('a host with a lower limit gets shorter answers, never longer ones', async () => {
  const {answerLimit, ANSWER_LIMIT} = await lib();
  assert.ok(ANSWER_LIMIT <= HOST_LIMIT * 0.8);
  assert.strictEqual(answerLimit({}), ANSWER_LIMIT);
  assert.strictEqual(answerLimit({CADENCE_OUTPUT_LIMIT: '10000'}), 10000);
  assert.strictEqual(answerLimit({BASH_MAX_OUTPUT_LENGTH: '20000'}), 16000);
  for (const env of [{BASH_MAX_OUTPUT_LENGTH: '150000'}, {CADENCE_OUTPUT_LIMIT: '90000'}, {CADENCE_OUTPUT_LIMIT: 'many'}, {CADENCE_OUTPUT_LIMIT: '0'}]) assert.strictEqual(answerLimit(env), ANSWER_LIMIT);
  assert.strictEqual(answerLimit({CADENCE_OUTPUT_LIMIT: '10'}), 6000);
});

test('a role answer puts its texts before the catalogs and lists no module of another role', async () => {
  const {textsFirst} = await lib();
  const full = m => ({...m, resources: ['x.md'], requires: []});
  const r = textsFirst({ok: true, role: {id: 'dev'}, contextProfile: {revision: 'r', selected: ['work'], catalog: [full({id: 'work', triggers: ['work.start']}), full({id: 'dev.build', triggers: ['build']}), full({id: 'qa.test', triggers: ['test']})]}, resources: [{path: 'a.md'}], gardenerContext: {revision: 'g', catalog: []}}, {roleId: 'dev', roleIds: ['dev', 'qa']});
  assert.deepStrictEqual(Object.keys(r), ['ok', 'role', 'resources', 'contextProfile', 'gardenerContext']);
  assert.deepStrictEqual(r.contextProfile.catalog, [{id: 'work', triggers: ['work.start']}, {id: 'dev.build', triggers: ['build']}]);
  assert.deepStrictEqual([r.contextProfile.revision, r.contextProfile.selected, r.contextProfile.full], ['r', ['work'], 'npm run gardener -- conduct --catalog [<role or module id>]']);
});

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

test('conduct with contexts, in a garden with its own texts: every named command works and the parts equal --full', {skip: needBase}, t => {
  const root = garden(t);
  const run = args => { const r = spawnSync(process.execPath, [path.join(repo, 'bin', 'cadence-gardener.mjs'), ...args], {cwd: root, encoding: 'utf8', maxBuffer: 1e8}); return {s: r.stdout, code: r.status, j: JSON.parse(r.stdout)}; };
  for (const args of [['conduct', '--contexts', 'request.receive,work.start']]) { // `role` has its own test: role-start.test.cjs
    const full = run([...args, '--full']).j, one = run(args), parts = [one];
    for (const c of one.j.read_next) { assert.ok(c.startsWith('npm run gardener -- ' + args[0])); parts.push(run(c.replace('npm run gardener -- ', '').split(' '))); }
    for (const p of parts) { assert.strictEqual(p.code, 0); assert.ok(p.s.length <= 24001, `${p.s.length} characters`); }
    assert.ok(one.s.indexOf('INCOMPLETE') < 400);
    const got = joined(parts.map(p => p.j));
    assert.deepStrictEqual(got.map(r => [r.path, r.omitted ? fs.readFileSync(r.absolute, 'utf8') : r.content]), full.resources.map(r => [r.path, r.content]));
    assert.deepStrictEqual(Object.keys(full).filter(k => !(k in one.j)), []);
    for (const name of one.j.later) { const file = path.resolve(root, name); assert.strictEqual(fs.readFileSync(file, 'utf8'), full.resources.find(r => path.resolve(r.absolute) === file).content, name + ' is the text it names'); }
    if (args[0] === 'conduct') assert.deepStrictEqual(one.j.read_files, ['docs/plan.md']);
  }
  const wrong = run(['conduct', '--contexts', 'work.start', '--from', '3', '--of', '000000000000']);
  assert.deepStrictEqual([wrong.code, wrong.j.ok], [1, false]);
});
