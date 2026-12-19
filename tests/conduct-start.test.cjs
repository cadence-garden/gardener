'use strict';
// What `conduct --contexts` prints for an assistant (lib/conduct-start.mjs): protections first, then
// whole operations, then one command per later moment; nothing is lost. `--full` is for programs.
const test = require('node:test');
const assert = require('node:assert');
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

test('the protections come first, and the answer ends with the checks at the end of the work', {skip: needBase}, t => {
  const run = runner(garden(t)), one = run(START);
  assert.ok(one.s.length <= 24001, `${one.s.length} characters`);
  assert.deepStrictEqual(one.j.resources.slice(0, 3).map(base), ['assistant-core.md', 'role-boundary.md', 'core.md']);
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
    const lines = [...(one.by_need || []).map(l => l.split(': ').at(-1)), ...[...(parts.at(-1).j.last || '').matchAll(/run: (.*?--text [a-z-]+)/g)].map(m => m[1])];
    for (const l of new Set(lines)) for (const p of follow(run, words(l))) { assert.strictEqual(p.code, 0, p.s.slice(0, 200)); assert.ok(p.s.length <= 24001); got.push(...p.j.resources.filter(r => r.content)); }
    for (const p of parts) assert.ok(p.s.length <= 24001, `${p.s.length} characters`);
    for (const r of full.resources) {
      if ((one.read_files || []).some(f => f.startsWith(r.path + ' '))) continue;
      const mine = got.filter(g => base(g) === base(r)).map(g => g.content).join('\n');
      for (const s of r.content.split(/^(?=## )/m)) assert.ok(mine.includes(s.trim()), `${c}: ${r.path} ${s.slice(0, 50)}`);
    }
  }
});

test('an operation is printed whole or named with its command, never cut', {skip: needBase}, t => {
  const one = runner(garden(t))(['conduct', '--contexts', 'request.receive,work.start,artifact.publish']).j;
  assert.notStrictEqual(one.resources.some(r => base(r) === 'publication-artifacts.md'), one.by_need.some(l => l.endsWith('--text publish')));
  assert.ok(one.resources.every(r => !r.piece));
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
