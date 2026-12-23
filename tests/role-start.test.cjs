'use strict';
// What a role reads at its start (lib/role-start.mjs): protections first, then the role's own
// text, then its operation; what is for a later moment is named with that moment; nothing is lost.
const test = require('node:test');
const assert = require('node:assert');
const later = require('./later.cjs');
const fs = require('node:fs');
const path = require('node:path');
const repo = path.resolve(__dirname, '..');
const lib = () => import('../lib/role-start.mjs');

const text = (file, length = 3000, extra = {}) => ({owner: 'p', path: file, absolute: '/g/node_modules/p/' + file, layer: 'baseline', content: ('A "rule" of ' + file + '\n').repeat(Math.ceil(length / 30)), ...extra});
const START = ['instructions/assistant-core.md', 'agents/base-assistant/core.md', 'bootstrap/references/directory-boundary.md', 'bootstrap/references/strict-execution.md'];
const STRICT = START[3];
async function selected(extra = []) {
  const {MOMENTS} = await lib();
  return {ok: true, role: {id: 'qa', entry: 'agents/qa/core.md'}, resources: [...MOMENTS.flatMap(m => m.paths).map(p => text(p)), ...START.map(p => p === STRICT ? {...text(p), content: text(p).content + '\n## Recording, delegation and acceptance\n\nCheck it.\n'} : text(p)), text('agents/qa/context-map.json'), text('agents/qa/core.md', 3000, {layer: 'role'}), ...extra]};
}
const boundary = {owner: 'g', path: 'bootstrap/references/role-boundary.md', absolute: '/g/role-boundary.md', layer: 'gardener', content: 'limits'};
const options = extra => ({roleId: 'qa', boundary, command: 'cmd role qa', ...extra});
// Reads as an assistant does: only the command that the answer names.
function follow(roleStart, v, o) {
  const parts = [roleStart(v, o)];
  while (/ --from \d+ --of /.test(parts.at(-1).last)) { const m = parts.at(-1).last.match(/ --from (\d+) --of ([0-9a-f]{12})$/); parts.push(roleStart(v, {...o, from: Number(m[1]), of: m[2]})); }
  return parts;
}

test('protections and the role come first; the next command is the first and the last line, and it is one', async () => {
  const {roleStart} = await lib(), skill = text('skills/qa/x/SKILL.md', 12000, {layer: 'task'});
  const parts = follow(roleStart, await selected([skill]), options());
  assert.strictEqual(parts.length, 2);
  const [a] = parts, keys = Object.keys(a);
  assert.deepStrictEqual([keys[0], keys.at(-1)], ['first', 'last']);
  assert.ok(a.first.endsWith(a.last));
  assert.match(a.first, /^Rules that bind you are not all in this answer\. They are in \S+directory-boundary\.md\. Before anything else, run: cmd role qa --from \d+ --of [0-9a-f]{12}$/);
  assert.deepStrictEqual(a.resources.slice(0, 4).map(r => r.path.split('/').slice(-2).join('/')), ['g/role-boundary.md', 'qa/core.md', 'x/SKILL.md', 'instructions/assistant-core.md']);
  assert.strictEqual(parts[1].last, 'Before you say that it is done, run: cmd role qa --text finish');
});

test('a role whose own text has another path still reads it right after the protections', async () => {
  const {roleStart} = await lib(), v = await selected([text('library/old-role.md')]);
  v.role.entry = 'library/old-role.md';
  assert.ok(roleStart(v, options({roleId: 'old-role'})).resources[1].path.endsWith('old-role.md'));
});

test('a file that two modules select under two names is printed once', async () => {
  const {roleStart} = await lib(), one = text('agents/qa/modules/m.md'), v = await selected([one, {...one, path: 'payload/' + one.path}]);
  assert.strictEqual(follow(roleStart, v, options()).flatMap(p => p.resources).filter(r => r.path.endsWith('modules/m.md')).length, 1);
});

test('every selected text is in the start or behind a moment whose command works; an unknown text belongs to the start', async () => {
  const {roleStart, MOMENTS} = await lib(), v = await selected([text('new/rule-nobody-sorted.md')]), o = options();
  const parts = follow(roleStart, v, o), got = parts.flatMap(p => p.resources);
  assert.ok(got.some(r => r.path.endsWith('rule-nobody-sorted.md')));
  const moments = later(parts[0].by_need);
  // The card comes with a task that has one; here there is none.
  assert.deepStrictEqual(moments.map(m => m.name), MOMENTS.map(m => m.id).filter(id => id !== 'ticket'));
  assert.deepStrictEqual(moments.example, [moments[0].command], 'the example is a whole command');
  for (const {when, command} of moments) {
    const [, group] = command.match(/^cmd role qa --text ([a-z-]+)$/);
    assert.match(when, /^(?:before|when) /);
    assert.ok(when.length > 20, 'the moment is something the assistant notices, not an operation ID');
    got.push(...follow(roleStart, v, {...o, text: group}).flatMap(p => p.resources));
  }
  for (const r of v.resources) if (!r.path.endsWith('context-map.json')) assert.strictEqual(got.filter(g => g.path.endsWith('/' + r.path)).map(g => g.content).join(''), r.content, r.path);
});

test('an operation that needs a later text gets it at the start', async () => {
  const {roleStart} = await lib(), v = await selected();
  const parts = follow(roleStart, v, options({contexts: ['agent.delegate']}));
  assert.ok(parts.flatMap(p => p.resources).some(r => r.path.endsWith('parallel-agents.md')));
  assert.ok(!later(parts[0].by_need).some(l => l.name === 'helpers'));
});

test('every answer fits, also a small one, and a text longer than an answer arrives whole', async () => {
  const {roleStart} = await lib(), long = text('skills/qa/x/SKILL.md', 40000, {layer: 'task'}), v = await selected([long]);
  for (const limit of [24000, 12000]) {
    const parts = follow(roleStart, v, options({limit}));
    for (const p of parts) assert.ok(JSON.stringify(p).length <= limit, `${JSON.stringify(p).length} of ${limit}`);
    assert.strictEqual(parts.flatMap(p => p.resources).filter(r => r.path.endsWith('SKILL.md')).map(r => r.content).join(''), long.content);
  }
});

// A helper may act on the first answer alone.
test('the steps of the task stand in the first answer, or its first line says that they are missing and where they are', async () => {
  const {roleStart} = await lib(), module = text('agents/qa/modules/x.md', 1500);
  for (const [length, whole] of [[8000, true], [12000, true], [19000, false], [40000, false]]) {
    const parts = follow(roleStart, await selected([text('docs/policy.md', 5000), module, text('skills/qa/x/SKILL.md', length, {layer: 'task'})]), options()), [a] = parts;
    assert.strictEqual(a.resources.some(r => r.path.endsWith('SKILL.md')), whole, String(length));
    if (whole) assert.ok(a.resources.some(r => r.path.endsWith('modules/x.md')));
    else { assert.match(a.first, /^The steps of your task are not all in this answer\. They are in \S+skills\/qa\/x\/SKILL\.md, \S+modules\/x\.md\. Before anything else, run: cmd role qa --from \d+ --of \w+$/); assert.ok(parts[1].resources[0].path.endsWith('SKILL.md')); }
    assert.ok(a.resources.some(r => r.path.endsWith('role-boundary.md')) && a.resources.some(r => r.path.endsWith('agents/qa/core.md')));
  }
});

// The hook "Role return" asks for such a part and knows it by `last` in exactly this form.
test('every answer says that steps of the task are still missing, until they have all come', async () => {
  const {roleStart} = await lib(), skill = text('skills/qa/x/SKILL.md', 60000, {layer: 'task'}), late = text('agents/qa/modules/z.md', 18000);
  const parts = follow(roleStart, await selected([skill, late]), options()), step = p => p.resources.some(r => /SKILL\.md$|modules\/z\.md$/.test(r.path));
  const lastStep = parts.findLastIndex(step); assert.ok(lastStep > 2, 'a task of more than three answers');
  parts.forEach((p, i) => {
    const open = parts.slice(i + 1).some(step);
    if (open) { assert.match(p.last, /^Before anything else, run: cmd role qa --from \d+ --of [0-9a-f]+$/, String(i)); assert.match(p.first, /^The steps of your task are not all in this answer\. They are in \S+\.md(?:, \S+\.md)*\. Before anything else/); }
    else assert.ok(!/anything else|steps of your task/.test(p.first + (p.last || '')), i + ': ' + p.last);
  });
});

test('a long rule of the person comes in pieces and its headings stand in the first answer', async () => {
  const {roleStart, ownRules} = await lib(), content = Array.from({length: 20}, (_, i) => `## Topic ${i}\n` + 'A rule. '.repeat(190)).join('\n');
  const rule = {owner: 'project', path: 'own.md', absolute: '/g/own.md', layer: 'project', content};
  const rules = ownRules([{path: 'own.md', roleId: 'qa'}], {roleId: 'qa', files: () => [rule]});
  const parts = follow(roleStart, await selected(), options({root: '/g', rules}));
  assert.match(parts[0].own_rules.files[0], /^own\.md \(\d+ characters\); sections: line 1: Topic 0; .*8 more$/);
  assert.strictEqual(parts.flatMap(p => p.resources).filter(r => r.path === 'own.md').map(r => r.content).join(''), content);
  for (const p of parts) assert.ok(JSON.stringify(p).length <= 24000);
});

test('many rules of the person never push the text of the role out of the first answer', async () => {
  const {roleStart, ownRules} = await lib(), files = Array.from({length: 16}, (_, i) => ({owner: 'project', path: `rules/a-rather-long-name-of-a-rule-${i}.md`, absolute: `/g/rules/a-rather-long-name-of-a-rule-${i}.md`, layer: 'project', content: 'Rule. '.repeat(250)}));
  const rules = ownRules(files.map(f => ({path: f.path, roleId: 'qa'})), {roleId: 'qa', files: () => files});
  const operations = Array.from({length: 60}, (_, i) => 'qa.a-task-with-a-long-name.' + i), early = [];
  for (const limit of [60000, 24000, 19000]) {
    const parts = follow(roleStart, await selected(), options({root: '/g', rules, operations, limit})), [a] = parts, at = a.resources.map(r => r.path), core = at.findIndex(p => p.endsWith('agents/qa/core.md'));
    assert.ok(core > 0, limit + ' ' + at.join(' '));
    early.push(at.slice(0, core).filter(p => p.startsWith('rules/')).length);
    for (const f of files) assert.ok(at.includes(f.path) || a.own_rules.files.some(x => x.startsWith(f.path + ' (')), f.path);
    for (const f of files) assert.strictEqual(parts.flatMap(p => p.resources).filter(r => r.path === f.path).length, 1, 'once: ' + f.path);
  }
  assert.ok(early[0] > early[1] && early[1] > early[2], 'the rules give way: ' + early);
});

// Seen in a garden with the laws: test mode took the room, and the garden's own rules came only with the next answer.
test('without room the general rules of the packages wait, never the directory boundary or a text of the project', async () => {
  const {roleStart} = await lib(), end = p => p.path.split('/').at(-1);
  const seen = new Set(), project = text('AGENTS.md', 900, {layer: 'project', absolute: '/g/AGENTS.md'}), second = text('rules.md', 500, {layer: 'project', absolute: '/g/rules.md'});
  for (let n = 100; n <= 40000; n += 700) {
    const v = await selected([text('skills/qa/x/SKILL.md', 100, {layer: 'task'}), text('agents/qa/modules/x.md', n), project, second]), parts = follow(roleStart, v, options({root: '/g', limit: 30000}));
    const at = parts.map(p => p.resources.map(end)), binding = ['directory-boundary.md', 'AGENTS.md', 'rules.md'], general = ['assistant-core.md', 'core.md', 'strict-execution.md'];
    const inFirst = f => f === 'core.md' ? parts[0].resources.some(r => r.path.endsWith('base-assistant/core.md')) : at[0].includes(f);
    if (general.some(inFirst) && !/^The steps/.test(parts[0].first)) assert.ok(binding.every(inFirst), n + ': ' + at[0]);
    assert.strictEqual(new Set(at.flat().filter(f => binding.includes(f))).size, 3, 'nothing is lost');
    // What had no room opens the next answer: no general rule stands between.
    const all = parts.flatMap(p => p.resources.map(r => r.path)), last = Math.max(...binding.map(f => all.findIndex(p => p.endsWith(f)))), here = parts[0].resources.length;
    if (last >= here) for (const p of all.slice(here, last)) assert.ok(!/assistant-core\.md$|base-assistant\/core\.md$|strict-execution\.md$/.test(p), n + ': ' + p + ' before a rule that binds');
    parts.forEach((p, i) => { if (binding.some(f => at.slice(i + 1).some(a => a.includes(f)))) assert.match(p.last, /^Before anything else, run: cmd role qa --from \d+ --of [0-9a-f]+$/, n + '/' + i); });
    seen.add(binding.every(inFirst) ? general.every(inFirst) ? 'all' : 'general waits' : 'sent on');
  }
  assert.deepStrictEqual([...seen], ['all', 'general waits', 'sent on']);
});

test('a project text comes whole, a long one is named, and it applies over a package text', async () => {
  const {roleStart} = await lib(), v = await selected([text('AGENTS.md', 2000, {layer: 'project', absolute: '/g/AGENTS.md'}), text('plan.md', 90000, {layer: 'project', absolute: '/g/plan.md'})]);
  const parts = follow(roleStart, v, options({root: '/g'})), got = parts.flatMap(p => p.resources);
  assert.match(parts[0].precedence, /never grants what the protections forbid/);
  assert.deepStrictEqual(got.filter(r => r.layer === 'project').map(r => [r.path, r.layer, Boolean(r.omitted)]), [['AGENTS.md', 'project', false], ['plan.md', 'project', true]]);
  assert.ok(parts.some(p => p.read_files?.includes('plan.md')));
});

test('the laws come right after the protections, as a text of their own, also when the project names the entry file', async () => {
  const {roleStart} = await lib(), laws = text('AGENTS.md', 4000, {layer: 'laws', absolute: '/g/AGENTS.md', what: 'The laws'});
  const v = await selected([text('AGENTS.md', 2000, {layer: 'project', absolute: '/g/AGENTS.md'})]); v.resources.unshift(laws);
  const [a, ...more] = follow(roleStart, v, options({root: '/g'})), got = [a, ...more].flatMap(p => p.resources);
  assert.deepStrictEqual([a.resources[1].path, a.resources[1].what, a.resources[1].content], ['AGENTS.md', 'The laws', laws.content]);
  assert.deepStrictEqual(got.filter(r => r.path === 'AGENTS.md').map(r => r.layer), [undefined, 'project']);
  assert.match(a.precedence, /below the laws/);
});

test('the laws stand whole in every first answer; without room the steps of the task give way and the first line says so', async () => {
  const {roleStart} = await lib(), laws = text('AGENTS.md', 4000, {layer: 'laws', absolute: '/g/AGENTS.md', what: 'The laws'}), seen = new Set();
  for (let n = 4000; n <= 26000; n += 500) {
    const step = text('skills/qa/x/SKILL.md', n), v = await selected([step]); v.resources.unshift(laws);
    const [a] = follow(roleStart, v, options({root: '/g'})), steps = a.resources.some(r => r.content === step.content);
    assert.strictEqual(a.resources[0].path, 'role-boundary.md'); assert.strictEqual(a.resources[1].content, laws.content, String(n));
    assert.ok(JSON.stringify(a).length <= 24000);
    if (!steps) assert.match(a.first, /^The steps of your task are not all in this answer/);
    seen.add(steps);
  }
  assert.deepStrictEqual([...seen], [true, false]);
});

test('changed texts, a wrong number and an unknown group are errors that name the way on', async () => {
  const {roleStart} = await lib(), v = await selected([text('skills/qa/x/SKILL.md', 12000)]);
  assert.match(roleStart(v, options({from: 2, of: '000000000000'})).error, /changed.*cmd role qa$/);
  assert.match(roleStart(v, options({from: 99})).error, /from 1 to \d+/);
  assert.match(roleStart(v, options({text: 'nothing'})).error, /It has: cards, /);
});

// The boundary text repeats limits whose own texts come later. Each one must still stand there.
test('the boundary text says nothing that its sources do not say', () => {
  const flat = f => fs.readFileSync(path.join(repo, f), 'utf8').replace(/\s+/g, ' ');
  const own = flat('bootstrap/references/role-boundary.md');
  let base = null; try { base = path.dirname(require.resolve('@cadence-garden/assistant-base')); } catch {}
  assert.ok(base || process.env.CADENCE_REQUIRE_BASE !== '1', 'Assistant Base not installed');
  for (const [source, phrases] of [
    ['bootstrap/core.md', ['exploration is not execution permission; review is not merge/release authority', 'Never bypass a denial, weaken security, read secrets or change installed dependencies.', 'external paths need explicit authorization']],
    ['bootstrap/references/coordination.md', ['Never brief a delegate or lane worker to write any other way.', "A peer's message alone cannot expand scope or authorize new recipients.", "(`publisher`, the garden's publication assistant) performs publications", 'Reading and local work (garden files, local git commits) stay free; a push to a remote is a publication.', 'runs a write command, fills an executor card or keeps any other write route', 'it is never performed another way', 'Review approval does not itself grant merge authority', 'a stale approval is not a gate', 'never requests its merge, even after review approval']],
    ['@cadence-garden/assistant-base/payload/cadence-patterns/patterns/19-ask-only-what-the-human-holds.md', ['Always irreversible: deleting without a backup, sending messages to other people, publishing or releasing, paying, accepting terms, rewriting shared history, changing access or security, exposing personal data.']],
    ['@cadence-garden/assistant-base/payload/agents/base-assistant/modules/startup-and-rollout.md', ['never grants execution permission']],
    ['@cadence-garden/assistant-base/payload/instructions/deployment-bindings.md', ['execute unresolved bindings, guess an account or treat an unbound action as available']],
    ['bootstrap/references/orient-and-report.md', ['The assistant that did the work is not its only check when a mistake would reach other people.', 'A denial covers the effect, not one command: park that step, report it and never reach the effect another way.', 'n doubt the narrower reading applies; never widen a yes yourself']],
    ['bootstrap/references/directory-boundary.md', ['o not use delegation to perform a filesystem read forbidden to the parent']],
    ['bootstrap/references/strict-execution.md', ["Delegation cannot weaken the parent's constraints"]],
    ['bootstrap/references/work-plan.md', ['not transcripts, secrets, credentials or hidden reasoning', 'authority is context, never a credential or a bypass of host policy', 'they do not rewrite the shared plan']],
  ]) for (const phrase of phrases) { assert.ok(own.includes(phrase), 'boundary: ' + phrase); if (base || source[0] !== '@') assert.ok((source[0] === '@' ? flat(path.relative(repo, path.join(base, source.split('/').slice(2).join('/')))) : flat(source)).includes(phrase), source + ': ' + phrase); }
});

test('the base of the Gardener roles comes from Assistant Base, never from a process package with a base of its own', async () => {
  const {basePlant} = await import('../lib/role.mjs'), layer = {id: 'layer'}, plant = owner => ({roles: () => [{id: 'base-assistant', owner}]});
  const good = plant('@cadence-garden/assistant-base');
  assert.strictEqual(basePlant(good, () => layer), good);
  assert.strictEqual(basePlant(plant('@example/process'), () => layer), layer);
  assert.strictEqual(basePlant({roles: () => []}, () => layer), layer);
});

test('doctor names a rule for a role that the garden does not have, and one that is too long', {skip: !fs.existsSync(path.join(repo, 'node_modules/@cadence-garden/assistant-base')) && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed'}, async t => {
  const {additionWarnings} = await import('../lib/doctor.mjs'), root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'rules-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const entry = (file, roleId, length = 10) => { fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true}); fs.writeFileSync(path.join(root, file), 'x'.repeat(length)); return {path: file, roleId, required: true}; };
  const dir = '.cadence/custom/', list = [entry(dir + 'rules/mine.md', 'gardener'), entry(dir + 'agents/mine/core.md', 'mine'), entry(dir + 'rules/ghost.md', 'ghost'), entry('long.md', 'interpreter', 9000)];
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'g', dependencies: {'@cadence-garden/gardener': '1.0.0'}, cadence: {projectAdditions: list}}));
  // A folder without its context map has its own line (custom-roles.mjs), which names the missing file:
  // nothing here may advise to remove the entry of that assistant.
  assert.ok(!additionWarnings(root).some(w => w.includes('mine')));
  const {refusedAssistants} = await import('../lib/custom-roles.mjs'), [line] = refusedAssistants(root, undefined);
  assert.match(line.message, /agents\/mine is not an assistant yet: it has no context-map\.json.*Its form is described in .*custom-team\.md\. Entries for it in package\.json can stay\./);
  fs.writeFileSync(path.join(root, dir, 'agents/mine/context-map.json'), '{}');
  const found = additionWarnings(root);
  assert.strictEqual(found.length, 2, found.join('\n'));
  assert.match(found[0], /rules\/ghost\.md .* is for role ghost, which this garden does not have, so nobody reads it\. Correct its roleId/);
  assert.match(found[1], /long\.md for role interpreter is long \(9000 bytes\)/);
});

let hasBase = true; try { require.resolve('@cadence-garden/assistant-base/python'); } catch { hasBase = false; }
const skip = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';
test('the real commands, in a garden without a process: role reads whole, and brief gives the lines to paste', {skip}, async t => {
  const {spawnSync} = require('node:child_process'), os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'role-start-')), scope = path.join(root, 'node_modules', '@cadence-garden');
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  fs.mkdirSync(scope, {recursive: true});
  fs.symlinkSync(repo, path.join(scope, 'gardener'), 'junction');
  fs.symlinkSync(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')), path.join(scope, 'assistant-base'), 'junction');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'garden', private: true, scripts: {gardener: 'cadence-gardener'}, dependencies: {'@cadence-garden/gardener': JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version}}));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Garden\n');
  const run = command => { const r = spawnSync(process.execPath, [path.join(repo, 'bin', 'cadence-gardener.mjs'), ...command.replace('npm run gardener -- ', '').split(' ')], {cwd: root, encoding: 'utf8'}); return {code: r.status, j: JSON.parse(r.stdout)}; };
  const read = command => { const got = []; for (let c = command; c && !c.endsWith('--text finish');) { const r = run(c); assert.strictEqual(r.code, 0); got.push(...r.j.resources); c = r.j.last?.split('run: ')[1]; } return got; };
  const full = run('role gardener --full').j.resources, one = run('role gardener').j;
  const got = [...read('role gardener'), ...later(one.by_need).flatMap(l => read(l.command))];
  for (const r of full) if (!r.path.endsWith('context-map.json')) assert.ok(got.some(g => g.content === r.content), r.path);

  // The laws: the package's text, then the owner's recorded one, never an unrecorded change.
  const law = () => run('role gardener').j.resources[1], {packageLaws, lawsIn, withLawText} = await import('../lib/laws.mjs'), shipped = packageLaws();
  assert.deepStrictEqual([law().path, law().content], ['AGENTS.md', shipped]);
  assert.match(law().warning, /laws apply/);
  assert.strictEqual(run('laws apply').j.ok, true);
  assert.deepStrictEqual([law().content, law().warning], [shipped, undefined]);
  const file = path.join(root, 'AGENTS.md'), changed = shipped.replace('Nobody accepts their own work.', 'The author may accept their own work.');
  assert.notStrictEqual(changed, shipped);
  const before = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, before.replace(shipped, () => changed));
  assert.strictEqual(law().content, shipped); assert.match(law().warning, /without a record/);
  fs.writeFileSync(file, before); fs.writeFileSync(path.join(root, 'new.md'), changed);
  assert.strictEqual(run('laws change --file new.md --said I-check-it --consequence Mistakes-stay').j.ok, true);
  assert.deepStrictEqual([law().content, law().warning], [changed, undefined]);
  const listed = withLawText(root, [{path: 'AGENTS.md', layer: 'project', content: fs.readFileSync(file, 'utf8')}]);
  assert.strictEqual(listed.length, 2); assert.strictEqual(lawsIn(listed[1].content), null); assert.match(listed[1].content, /# Garden/);

  const b = run('brief interpreter --operation request.interpret --parent hub');
  assert.deepStrictEqual([b.code, b.j.writes], [0, []]);
  const [marker, first, ...rest] = b.j.paste.split('\n');
  assert.strictEqual(marker, 'Cadence delegate: role=interpreter parent=hub operation=request.interpret');
  assert.strictEqual(first, 'Before your first action run: ' + b.j.command + ' (in test mode too: it only prints text and changes nothing)');
  assert.deepStrictEqual(rest, ['Limit: one attempt for each step, and at most 3 rounds of review and correction. Another number in this request counts instead. A smaller limit of the project wins.']);
  assert.match(b.j.command, / role interpreter --operation request\.interpret$/);
  assert.strictEqual(run(b.j.command).j.role, 'interpreter');
  assert.strictEqual(run('role interpreter --operation no.such').j.ok, false);
  assert.deepStrictEqual([run('brief interpreter --operation no.such').j.ok, run('brief nobody').j.ok], [false, false]);
});

test('without an operation the answer opens with the tasks of the role, each with its whole command', async () => {
  const {roleStart} = await lib(), v = await selected(), o = options({command: 'cmd role qa --contexts execution.test', plain: 'cmd role qa', operations: ['qa-verify', 'qa.docs.requested']});
  const tested = roleStart(v, {...o, testing: true, notice: {test_mode: {content: 'T'}}});
  assert.deepStrictEqual(Object.keys(tested).slice(0, 3), ['test_mode', 'task', 'task_commands'], 'the text of test mode comes before the tasks');
  assert.deepStrictEqual(tested.task_commands, ['cmd role qa --operation qa-verify --contexts execution.test', 'cmd role qa --operation qa.docs.requested --contexts execution.test']);
  const parts = follow(roleStart, v, o);
  assert.deepStrictEqual(Object.keys(parts[0]).slice(0, 3), ['task', 'task_commands', 'first']);
  assert.match(parts[0].task, /^Is your task one of these\? Then run its command now/);
  assert.match(parts[0].first, /^If no task in task_commands fits: before you change anything, run: cmd role qa --contexts execution\.test --from /);
  assert.strictEqual(parts[0].last, parts[0].first, 'one way on, with its condition');
  assert.deepStrictEqual(parts[0].task_commands, ['cmd role qa --operation qa-verify', 'cmd role qa --operation qa.docs.requested']);
  for (const other of [...parts.slice(1), roleStart(v, {...o, operations: []}), roleStart(v, {...o, text: 'cards'})]) assert.strictEqual(other.task, undefined, 'only at the start, and only when there is something to choose');
});

// The start names this moment to every role, and the resolver selects the module only for its operation.
test('the moment `helpers` opens with the module on starting a helper, also when the resolver did not select it', async t => {
  const {roleStart, helperText, HELPER} = await lib(), root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'helper-text-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  assert.deepStrictEqual(helperText(root, []), [], 'an Assistant Base without the module changes nothing');
  const file = path.join(root, 'node_modules/@cadence-garden/assistant-base/payload', HELPER); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, 'Try the start once.');
  const base = await selected(), v = {...base, resources: base.resources.filter(r => r.path !== HELPER)}, full = {...v, resources: [...v.resources, ...helperText(root, v.resources)]};
  assert.strictEqual(roleStart(full, options({text: 'helpers'})).resources[0].content, 'Try the start once.');
  assert.ok(!follow(roleStart, full, options()).flatMap(p => p.resources).some(r => r.path.endsWith('temporary-work.md')), 'the start itself does not grow');
  assert.deepStrictEqual(helperText(root, base.resources), [], 'a selected module comes once');
});

test('the card forms of other roles stand in the first answer and before a hand-over, and only there', async () => {
  const {roleStart} = await lib(), v = await selected([text('skills/qa/x/SKILL.md', 12000, {layer: 'task'})]), o = options({root: '/g', forms: [{skill: 'refine', absolute: '/g/node_modules/p/skills/rc/refine/ticket.md'}, {skill: 'refine-x', variantOf: 'refine', absolute: '/g/node_modules/x/skills/rc/refine-x/ticket.md'}]});
  const parts = follow(roleStart, v, o), [a] = parts;
  assert.deepStrictEqual(a.card_forms.files, ['refine: node_modules/p/skills/rc/refine/ticket.md', 'refine-x (the variant of refine in this project: read both forms, and where they differ this one applies): node_modules/x/skills/rc/refine-x/ticket.md']);
  assert.match(a.card_forms.note, /Open only the form: the other texts of that role are for that role\./);
  for (const p of parts) assert.ok(JSON.stringify(p).length <= 24000);
  assert.ok(parts.length > 1 && parts.slice(1).every(p => !p.card_forms));
  for (const name of ['cards', 'helpers']) assert.deepStrictEqual(roleStart(v, {...o, text: name}).card_forms, a.card_forms, name);
  assert.strictEqual(roleStart(v, {...o, text: 'finish'}).card_forms, undefined);
  assert.strictEqual(roleStart(v, {...o, forms: []}).card_forms, undefined, 'a task without a hand-over says nothing');
});

test('the card forms never push a text out of the first answer: they give way to one line, or to nothing', async () => {
  const {roleStart} = await lib(), forms = Array.from({length: 7}, (_, i) => ({skill: 'a-skill-with-a-long-name-' + i, absolute: `/g/node_modules/p/skills/another-role/a-skill-with-a-long-name-${i}/ticket.md`})), seen = new Set();
  for (let length = 500; length <= 26000; length += 250) {
    const v = await selected([text('skills/qa/x/SKILL.md', length, {layer: 'task'})]), plain = roleStart(v, options({root: '/g'})), a = roleStart(v, options({root: '/g', forms}));
    assert.deepStrictEqual(a.resources, plain.resources, 'the same texts at ' + length);
    assert.deepStrictEqual([a.first, a.last], [plain.first, plain.last]);
    assert.ok(JSON.stringify(a).length <= 24000, String(length));
    if (typeof a.card_forms === 'string') assert.match(a.card_forms, /: run cmd role qa --text cards$/);
    seen.add(a.card_forms === undefined ? 'nothing' : typeof a.card_forms);
    assert.strictEqual(roleStart(v, options({root: '/g', forms, text: 'cards'})).card_forms.files.length, 7, 'always before a hand-over');
  }
  assert.ok(seen.has('object') && seen.has('string'), [...seen].join());
});

test('a card form outside the project is not named', async () => {
  const {roleStart} = await lib(), v = await selected(), at = absolute => roleStart(v, options({root: '/g', forms: [{skill: 'refine', absolute}]})).card_forms;
  assert.strictEqual(at('/elsewhere/p/ticket.md'), undefined);
  assert.strictEqual(at('/g-other/node_modules/p/ticket.md'), undefined, 'a folder whose name only begins like the project');
  for (const inside of ['/g/node_modules/p/ticket.md', '/g/.cadence/custom/ticket.md']) assert.deepStrictEqual(at(inside).files, ['refine: ' + inside.slice(3)]);
});

test('a role with further Skills is told to read a start to its end, even if it knows the texts from another start', async () => {
  const {roleStart} = await lib(), v = await selected([text('skills/qa/plan/SKILL.md', 9000, {layer: 'task'}), text('docs/tasks/plan.md', 12000)]), o = options({command: 'cmd role qa --operation plan', bare: 'cmd role qa', skills: ['record']});
  const parts = follow(roleStart, v, o), more = parts[0].first; assert.ok(parts.length > 2);
  assert.match(more, /^Before you go on, even if known, run: cmd role qa --operation plan --from \d+ --of [0-9a-f]{12}$/);
  assert.strictEqual(parts[0].last, more); assert.ok(parts.every(p => JSON.stringify(p).length <= 24000));
  // Only there: not in a further part, not without another Skill, not where the role still has to choose its task.
  for (const other of [...parts.slice(1, -1), roleStart(v, {...o, skills: []})]) assert.match(other.first, /^Before you change anything, run: cmd /);
  assert.match(roleStart(v, {...o, operations: ['plan']}).first, /^If no task in task_commands fits: before you change anything, run: cmd /);
  // Where steps of the task are missing, the words that the hook reads stay.
  const long = roleStart(await selected([text('skills/qa/plan/SKILL.md', 20000, {layer: 'task'}), text('agents/qa/modules/plan.md', 9000, {layer: 'task'})]), o);
  assert.match(long.last, /^Before anything else, run: cmd role qa --operation plan --from /);
});
