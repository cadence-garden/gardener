'use strict';
// Layer A: every form of registering a rule of the person that own-rules.md describes, for installed
// roles and for an assistant of the project, with every command that loads it. All rules are registered
// at once, each in a file of its own: a rule that does not arrive and one that arrives wrongly both show.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const later = require('../later.cjs');
const {skip, buildGarden, gardener} = require('./support.cjs');

const DIR = '.cadence/custom/rules/', PREFIX = /^(?:npm run gardener -- |npx --no-install cadence-gardener )/;
const write = (root, file, text) => { const f = path.join(root, file); fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, text); };
const textOf = name => `# ${name}\n\n## First\n\nOne of ${name}.\n\n## Second\n\nTwo of ${name}.\n`;
const MOMENTS = ['human.ask', 'agent.delegate', 'work.finish'];
// The Gardener's own roles and an assistant of the project; then Skills and other operations of a process.
const OWN = [['gardener', 'task.delegate'], ['interpreter', 'request.interpret', ['--caller', 'gardener']], ['tool-keeper', 'tools.lend']];
const PROCESS = [['senior-developer', 'implement-stories'], ['senior-developer', 'senior-developer.bug-repair.requested'], ['process-gardener', 'process.route'], ['publisher', 'publication-draft'], ['publisher', 'publisher.draft.requested'], ['qa', 'question.answer']];

function garden(plant) {
  const root = buildGarden({plant}), at = 'agents/tool-keeper/', dir = '.cadence/custom/';
  write(root, dir + at + 'core.md', '# tool-keeper\n\nYou are tool-keeper.\n');
  write(root, dir + at + 'interface.md', '# tool-keeper\n\n- Responsibility: Lend the tools of the house.\n- Inputs: one ticket.\n');
  write(root, dir + at + 'modules/lend.md', 'Write down who has it.\n'); write(root, dir + at + 'modules/repair.md', 'Oil it.\n');
  write(root, dir + at + 'context-map.json', JSON.stringify({version: 1, core: [at + 'core.md'], modules: [['tools.lend', 'lend'], ['tools.repair', 'repair']].map(([o, f]) => ({id: 'tool-keeper.' + o, triggers: [o], resources: [`${at}modules/${f}.md`], requires: []})), authored: {role: 'tool-keeper', extends: {id: 'base-assistant'}}}));
  const tasks = [...OWN, ...(plant ? PROCESS : [])], rules = [];
  const add = (name, bound) => { const file = `${DIR}${name}.md`; write(root, file, textOf(file)); rules.push({file, bound}); };
  add('all', {}); for (const m of MOMENTS) add('all-' + m, {contexts: [m]});
  for (const role of new Set(tasks.map(t => t[0]))) { add(role, {roleId: role}); for (const m of MOMENTS) add(`${role}-${m}`, {roleId: role, contexts: [m]}); }
  for (const [role, op] of tasks) for (const [who, r] of [['role', {roleId: role}], ['any', {}]]) {
    add(`${role}-${op}-${who}`, {...r, capabilityId: op});
    add(`${role}-${op}-${who}-finish`, {...r, capabilityId: op, contexts: ['work.finish']});
  }
  const file = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  // `required` changes nothing while the file exists: every second entry has it.
  pkg.cadence = {...pkg.cadence, projectAdditions: rules.map(({file: f, bound}, i) => ({path: f, ...bound, ...(i % 2 ? {required: true} : {})}))};
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  return {root, tasks, rules};
}
// One command with all its parts: the rules that arrived whole, and the lines for a later moment.
function load(root, args) {
  const got = new Map(), named = [];
  let call = args, n = 0;
  while (call) {
    assert.ok(n++ < 30, args.join(' ') + ' does not end');
    const r = gardener(root, call);
    assert.strictEqual(r.status, 0, `${call.join(' ')}: ${(r.stdout + r.stderr).slice(0, 400)}`);
    for (const x of r.json.resources || []) if (x.path.startsWith(DIR)) got.set(x.path, (got.get(x.path) || '') + x.content);
    if (r.json.by_need) named.push(...r.json.by_need);
    const next = [r.json.last, r.json.first].find(l => l && / --from \d/.test(l));
    call = next ? / run: (.*)$/.exec(next)[1].replace(PREFIX, '').trim().split(' ') : null;
  }
  for (const [f, content] of got) assert.strictEqual(content, textOf(f), `${args.join(' ')}: ${f} is whole and comes once`);
  return {got: [...got.keys()].sort(), named};
}
const follow = l => l.command.replace(PREFIX, '').split(' ');

for (const plant of [false, true]) test(`O${plant ? 2 : 1} every documented form arrives with every command that loads it, ${plant ? 'with' : 'without'} a process package`, {skip}, () => {
  const {root, tasks, rules} = garden(plant), pick = f => rules.filter(r => f(r.bound)).map(r => r.file).sort();
  for (const [role, op, caller = []] of tasks) {
    const say = `${role} ${op}: `, base = ['role', role, ...caller], mine = b => !b.roleId || b.roleId === role, here = b => mine(b) && (!b.capabilityId || b.capabilityId === op);
    const withTask = pick(b => here(b) && !b.contexts);
    for (const args of [['--operation', op], ['--operation', op, '--contexts', 'execution.test'], ...(op.includes('.') ? [['--contexts', op]] : [])]) {
      const start = load(root, [...base, ...args]), what = say + args.join(' '), early = start.got.filter(f => !withTask.includes(f)), moments = later(start.named);
      assert.deepStrictEqual(start.got.filter(f => withTask.includes(f)), withTask, what);
      // Where the operation is itself such a moment (task.delegate), the rules of the moment come at once.
      assert.deepStrictEqual(early.filter(f => !pick(b => here(b) && b.contexts).includes(f)), [], what + ': nothing else');
      for (const m of MOMENTS) {
        const want = pick(b => here(b) && b.contexts?.includes(m)).filter(f => !early.includes(f));
        if (!want.length) continue;
        const line = moments.find(l => l.when.includes(want[0]));
        assert.ok(line, `${what}: the moment ${m} names ${want[0]}`);
        for (const f of want) assert.ok(line.when.includes(f), `${what}: the moment ${m} names ${f}`);
        if (args.length === 2) assert.deepStrictEqual(load(root, follow(line)).got, want, `${what}: the texts of ${m}`);
      }
    }
    const full = gardener(root, [...base, '--operation', op, '--full']).json.resources.map(r => r.path);
    assert.deepStrictEqual([...new Set(full)].filter(p => withTask.includes(p)).sort(), withTask, say + '--full');
    // Without the operation: what always holds is there, and each rule for the operation is named with it.
    const open = load(root, base);
    // An installed role gets the rules for handing on work at once; that is early, not lost.
    const handOn = pick(b => mine(b) && !b.capabilityId && b.contexts?.[0] === 'agent.delegate');
    assert.deepStrictEqual(open.got.filter(f => !handOn.includes(f)), pick(b => mine(b) && !b.contexts && !b.capabilityId), say + 'without the operation');
    for (const f of pick(b => mine(b) && b.capabilityId === op)) {
      const line = later(open.named).find(l => l.when.includes(f));
      assert.ok(line, `${say}${f} is named without the operation`);
      assert.ok(follow(line).join(' ').endsWith('--operation ' + op), `${say}${line.command}`);
    }
  }
  // Another operation of the same assistant brings no rule of this one.
  assert.deepStrictEqual(load(root, ['role', 'tool-keeper', '--operation', 'tools.repair']).got, pick(b => (!b.roleId || b.roleId === 'tool-keeper') && !b.contexts && !b.capabilityId));
  // `conduct` is the Gardener's own way to load.
  const mine = b => !b.roleId || b.roleId === 'gardener';
  assert.deepStrictEqual(load(root, ['conduct', '--contexts', 'request.receive,work.start']).got, pick(b => mine(b) && !b.contexts && !b.capabilityId));
  const task = load(root, ['conduct', '--contexts', 'task.delegate']).got;
  for (const f of pick(b => mine(b) && b.capabilityId === 'task.delegate')) assert.ok(task.includes(f), 'conduct --contexts task.delegate: ' + f);
  for (const [group, m] of [['questions', 'human.ask'], ['helpers', 'agent.delegate'], ['finish', 'work.finish']]) {
    const got = load(root, ['conduct', '--text', group]).got;
    for (const f of pick(b => mine(b) && b.contexts?.includes(m) && !b.capabilityId)) assert.ok(got.includes(f), `conduct --text ${group}: ${f}`);
  }
  assert.deepStrictEqual(gardener(root, ['doctor']).json.warnings.filter(w => w.includes(DIR)), [], 'doctor has nothing against a documented form');
});

test('O3 doctor says why a form that is not documented brings no rule, and how to write it', {skip}, () => {
  const {root} = garden(true), file = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(file, 'utf8')), old = '.cadence/custom/agents/old-form/core.md';
  write(root, DIR + 'x.md', textOf('x')); write(root, old, '# old-form\n');
  pkg.cadence.projectAdditions = [{path: DIR + 'x.md', roleId: 'senior-developer', contexts: ['implement-stories']}, {path: DIR + 'x.md#first', roleId: 'qa'}, {path: old, roleId: 'old-form', required: true}, {path: DIR + 'x.md', roleId: 'old-form'}];
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  const warnings = gardener(root, ['doctor']).json.warnings, about = s => warnings.filter(w => w.includes(s));
  assert.match(about('implement-stories')[0] || '', /names the Skill implement-stories under "contexts".*Write "capabilityId": "implement-stories" instead\./);
  assert.match(about('x.md#first')[0] || '', /is missing/);
  // An assistant of the old form: one line, with the true reason, and no advice to remove its entries.
  assert.strictEqual(about('old-form').length, 1, warnings.join('\n'));
  assert.match(about('old-form')[0], /it has no context-map\.json.*custom-team\.md\. Entries for it in package\.json can stay\./);
});

// A rule for an operation that no role has never loads. doctor names it, with the closest name when one is
// near, with and without a process package. Rules for operations that exist get no line (O1 and O2).
for (const plant of [false, true]) test(`O4 doctor names a rule for an operation that no role has${plant ? ', with a process package' : ''}`, {skip}, () => {
  const {root} = garden(plant), file = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  write(root, DIR + 'y.md', textOf('y'));
  const slips = [['tools.lned', 'tools.lend'], ['nothing-like-this-at-all', null], ...(plant ? [['implement-storys', 'implement-stories'], ['publisher.draft.requestd', 'publisher.draft.requested']] : [['task.delegat', 'task.delegate']])];
  pkg.cadence.projectAdditions.push(...slips.map(([op], i) => ({path: DIR + 'y.md', ...(i % 2 ? {roleId: 'tool-keeper'} : {}), capabilityId: op})));
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  const warnings = gardener(root, ['doctor']).json.warnings || [], about = s => warnings.filter(w => w.includes(`the operation ${s},`));
  for (const [op, near] of slips) {
    assert.strictEqual(about(op).length, 1, `${op}:\n${warnings.join('\n')}`);
    assert.match(about(op)[0], /which no role of this garden has, so its rule never loads\./);
    if (near) assert.ok(about(op)[0].includes(` Did you mean ${near}? `), about(op)[0]); else assert.doesNotMatch(about(op)[0], /Did you mean/);
    assert.match(about(op)[0], /Correct its capabilityId .*or remove the entry\.$/);
  }
  assert.strictEqual(warnings.filter(w => w.includes('which no role of this garden has')).length, slips.length, warnings.join('\n'));
  // When an assistant of the project does not load, its operations cannot be known: then no rule is called unknown.
  write(root, '.cadence/custom/agents/broken/core.md', '# broken\n'); write(root, '.cadence/custom/agents/broken/context-map.json', '{');
  pkg.cadence.projectAdditions.push({path: DIR + 'y.md', roleId: 'broken', capabilityId: 'broken.fix'});
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  const after = gardener(root, ['doctor']).json.warnings || [];
  assert.ok(after.some(w => w.includes('broken')), after.join('\n'));
  assert.deepStrictEqual(after.filter(w => w.includes('which no role of this garden has')), [], after.join('\n'));
});
