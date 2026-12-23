'use strict';
// Layer A smoke tests for the assistants that a project wrote itself (.cadence/custom/agents/<id>/), in
// installed gardens without and with a process package: written, found, loaded with one operation,
// kept over another Base Assistant, given a rule by the person, written again.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {skip, buildGarden, gardener, snapshot, spec} = require('./support.cjs');

const gardens = {};
test.before(() => { if (!skip) for (const plant of [false, true]) gardens[plant] = buildGarden({plant}); });
const each = fn => { for (const plant of [false, true]) fn(gardens[plant], plant); };
const write = (root, file, text) => { const f = path.join(root, file); fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, text); };
function assistant(root, id, {responsibility, operations = {}, parent = {id: 'base-assistant'}, core = `You are ${id}.`}) {
  const at = `agents/${id}/`, dir = '.cadence/custom/';
  write(root, dir + at + 'core.md', `# ${id}\n\n${core}\n`);
  write(root, dir + at + 'interface.md', `# ${id}\n\n- Responsibility: ${responsibility}\n- Inputs: one ticket.\n`);
  write(root, dir + at + 'definition.md', 'In the words of the person.\n');
  for (const [operation, text] of Object.entries(operations)) write(root, `${dir}${at}modules/${operation.replace('.', '-')}.md`, text);
  write(root, dir + at + 'context-map.json', JSON.stringify({version: 1, core: [at + 'core.md'], modules: Object.keys(operations).map(o => ({id: `${id}.${o}`, triggers: [o], resources: [`${at}modules/${o.replace('.', '-')}.md`], requires: []})), authored: {role: id, extends: parent}}));
}
const bookkeeper = (root, extra) => assistant(root, 'bookkeeper', {responsibility: 'Sort the receipts of the household and prepare the monthly expense report.', operations: {'receipt.sort': 'Sort by date.', 'expense.report': 'One page for each month.'}, ...extra});
const rules = (root, list) => { const f = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(f, 'utf8')); pkg.cadence = {...pkg.cadence, projectAdditions: list}; fs.writeFileSync(f, JSON.stringify(pkg, null, 2)); };
const ok = (root, args, opts) => { const r = gardener(root, args, opts); assert.strictEqual(r.status, 0, `${args.join(' ')}: ${(r.stdout + r.stderr).slice(0, 400)}`); assert.ok(r.stdout.length <= 24001, args.join(' ')); return r.json; };
const refused = (root, args) => { const r = gardener(root, args); assert.strictEqual(r.status, 1, args.join(' ')); return r.json.error; };
// The laws come as a text of their own with the path of the entry file, right after the protections.
const isLaws = r => r.content?.startsWith('# The laws\n');
const ends = (v, file) => v.resources.findIndex(r => r.path.endsWith(file) && !isLaws(r));
const ticket = more => ({requestId: 'c-' + Math.random().toString(36).slice(2), correlationId: 'c', caller: 'gardener', outcome: 'done', scope: 'the receipts', authority: 'read', returnRoute: 'gardener', parentAddress: 'gardener', chainOfCommand: 'Ask only the parent Gardener.', criteria: ['sorted'], ...more});

test('C1 a project without assistants of its own gets no line about them', {skip}, () => each(root => {
  assert.strictEqual(ok(root, ['conduct', '--contexts', 'request.receive,work.start']).project_assistants, undefined);
  assert.deepStrictEqual(ok(root, ['roles']).project_assistants, []);
}));

test('C2 conduct, roles, route and delegate-context know it by name, responsibility and operations', {skip}, () => each(root => {
  write(root, 'AGENTS.md', '# Household\n');
  bookkeeper(root);
  const before = snapshot(root), said = /^bookkeeper: Sort the receipts of the household .* report\. Operations: receipt\.sort, expense\.report\.$/;
  assert.match(ok(root, ['conduct', '--contexts', 'request.receive,work.start']).project_assistants.assistants[0], said);
  const [entry] = ok(root, ['roles']).project_assistants;
  assert.deepStrictEqual([entry.id, entry.operations, entry.parent], ['bookkeeper', ['receipt.sort', 'expense.report'], 'base-assistant']);
  for (const command of ['delegate-context', 'interface']) {
    const v = ok(root, [command, 'bookkeeper']);
    assert.deepStrictEqual([v.operations, v.resources.length], [entry.operations, 1]);
    assert.match(v.resources[0].content, /Responsibility: Sort the receipts/);
  }
  for (const request of ['prepare the monthly expense report', 'ask the bookkeeper about March']) {
    const v = ok(root, ['route', request]);
    assert.deepStrictEqual([v.action, v.assistant, v.skill, v.run_by], ['run', 'bookkeeper', null, 'assistant'], request);
    assert.match(v.command, /brief bookkeeper --operation <operation>$/);
  }
  assert.notStrictEqual(ok(root, ['route', 'review the pull request']).assistant, 'bookkeeper');
  // `conduct` writes its daily check; nothing here touches the project's assistants.
  const after = snapshot(root);
  for (const f of Object.keys(before).filter(f => f.startsWith('.cadence/custom/'))) assert.strictEqual(after[f], before[f], f);
}));

test('C3 role loads one operation, in the agreed order, with the installed Base Assistant', {skip}, () => each(root => {
  const v = ok(root, ['role', 'bookkeeper', '--operation', 'receipt.sort']);
  const order = ['role-boundary.md', 'agents/bookkeeper/core.md', 'modules/receipt-sort.md', 'instructions/assistant-core.md', 'agents/base-assistant/core.md', 'directory-boundary.md', 'AGENTS.md'].map(f => ends(v, f));
  assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), order.join());
  assert.deepStrictEqual(v.resources.flatMap((r, i) => isLaws(r) ? [i] : []), [1], 'the laws once, right after the protections');
  assert.ok(!JSON.stringify(v).includes('One page for each month'), 'not the text of the other operation');
  assert.ok(!('card_forms' in v), 'a garden without cards of other roles says nothing about them');
  assert.match(ok(root, ['role', 'bookkeeper', '--text', 'helpers']).resources[0].path, /assistant-base\/payload\/agents\/base-assistant\/modules\/temporary-work\.md$/, 'the moment `helpers` brings the module that it is about');
  const open = ok(root, ['role', 'bookkeeper']);
  assert.ok(open.task_commands.some(c => /role bookkeeper --operation receipt\.sort$/.test(c)));
  assert.match(refused(root, ['role', 'bookkeeper', '--operation', 'sort.nothing']), /^Unknown operation of bookkeeper: sort\.nothing\. Run /);
  assert.match(ok(root, ['brief', 'bookkeeper', '--operation', 'receipt.sort']).paste, /role=bookkeeper parent=gardener operation=receipt\.sort\nBefore your first action run: .*role bookkeeper --operation receipt\.sort /);
}));

test('C4 a ticket for it brings the command that loads it', {skip}, () => each(root => {
  const v = ok(root, ['delegate-task', '--spec', spec(root, 'book.json', ticket({recipient: 'Bookkeeper', operation: 'receipt.sort'}))]);
  assert.match(v.firstAction, /role bookkeeper --operation receipt\.sort /);
  const bad = gardener(root, ['delegate-task', '--spec', spec(root, 'bad.json', ticket({recipient: 'Bookkeeper', operation: 'no.such'}))]);
  assert.deepStrictEqual([bad.status, bad.json.status, bad.json.writes], [1, 'returned-unexecuted', []]);
}));

test('C5 another Base Assistant, a rule of the person and a new version of the assistant', {skip}, () => each(root => {
  // Checked with an older Base Assistant: it works, and only `doctor` says so.
  bookkeeper(root, {parent: {id: 'base-assistant', revision: 'sha256:' + '0'.repeat(64), patterns: 'installed'}});
  ok(root, ['role', 'bookkeeper', '--operation', 'receipt.sort']);
  assert.ok(gardener(root, ['doctor']).json.warnings.some(w => /^The assistant bookkeeper of this project was last checked with other texts of base-assistant\. It works/.test(w)));
  write(root, '.cadence/custom/rules/receipts.md', 'Keep every receipt for ten years.\n');
  write(root, '.cadence/custom/rules/year.md', 'Only at the end of the year.\n');
  rules(root, [{path: '.cadence/custom/rules/receipts.md', roleId: 'bookkeeper', required: true}, {path: '.cadence/custom/rules/year.md', roleId: 'bookkeeper', flowId: 'year.end', required: true}]);
  for (const core of ['You are bookkeeper.', 'You are the new bookkeeper.']) {
    bookkeeper(root, {core});
    const v = ok(root, ['role', 'bookkeeper', '--operation', 'receipt.sort']);
    assert.ok(isLaws(v.resources[1]), 'the laws right after the protections');
    assert.ok(ends(v, 'rules/receipts.md') === 2 && ends(v, 'agents/bookkeeper/core.md') === 3, 'the rule stands right after the protections and the laws');
    assert.ok(v.resources[3].content.includes(core));
    assert.match(v.precedence, /where it differs from a package text, it applies, below the laws, except that it never grants what the protections forbid/);
    assert.ok(ends(v, 'rules/year.md') < 0 && v.by_need.some(l => /^for the Flow year\.end .*rules\/year\.md.*: .* --flow year\.end$/.test(l)), 'a rule for a Flow is named with its command');
  }
  const flow = ok(root, ['role', 'bookkeeper', '--operation', 'receipt.sort', '--flow', 'year.end']);
  assert.strictEqual(ends(flow, 'rules/year.md'), 3, 'after the rule without a Flow');
  assert.ok(!(gardener(root, ['doctor']).json.warnings || []).some(w => /bookkeeper/.test(w)), 'a parent named without a revision needs no check');
}));

test('C6 it may build on another assistant of the project', {skip}, () => each(root => {
  assistant(root, 'tax-helper', {responsibility: 'Prepare the papers for the yearly tax return.', operations: {'tax.prepare': 'Collect the yearly sums.'}, parent: {id: 'bookkeeper'}});
  const v = ok(root, ['role', 'tax-helper', '--operation', 'tax.prepare']), order = ['agents/tax-helper/core.md', 'modules/tax-prepare.md', 'agents/bookkeeper/core.md', 'agents/base-assistant/core.md'].map(f => ends(v, f));
  assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), order.join());
  assistant(root, 'tax-helper', {responsibility: 'x', parent: {id: 'tax-helper'}});
  assert.match(refused(root, ['role', 'tax-helper']), /cycle at tax-helper/);
  fs.rmSync(path.join(root, '.cadence/custom/agents/tax-helper'), {recursive: true});
}));

test('C7 the ID of an installed role is refused, and a broken one stops nobody else', {skip}, () => each((root, plant) => {
  const taken = plant ? 'qa' : 'interpreter';
  assistant(root, taken, {responsibility: 'Not this one.', core: 'WRONG'});
  fs.mkdirSync(path.join(root, '.cadence/custom/agents/half'), {recursive: true});
  assistant(root, 'lost', {responsibility: 'Its file is gone.', operations: {'lost.find': 'x'}});
  fs.unlinkSync(path.join(root, '.cadence/custom/agents/lost/modules/lost-find.md'));
  const v = ok(root, ['role', taken]);
  assert.match(v.not_used, new RegExp(`^\\.cadence/custom/agents/${taken} is not used: ${taken} is an installed role\\.`));
  assert.ok(!JSON.stringify(v).includes('WRONG'));
  for (const command of ['role', 'brief', 'delegate-context']) assert.match(refused(root, [command, 'half']), /agents\/half is not an assistant yet: it has no context-map\.json/);
  write(root, '.cadence/custom/agents/half/definition.md', 'A gardener for the balcony.');
  for (const command of ['role', 'brief', 'delegate-context']) assert.match(refused(root, [command, 'half']), /agents\/half is described but not built yet/);
  assert.match(refused(root, ['role', 'lost', '--operation', 'lost.find']), /agents\/lost\/modules\/lost-find\.md is unavailable/);
  const all = ok(root, ['roles']);
  assert.ok(!all.project_assistants.some(a => a.id === taken) && all.not_used.length === 2);
  assert.match(all.project_assistants.find(a => a.id === 'lost').problem, /lost-find\.md is unavailable/);
  const warnings = gardener(root, ['doctor']).json.warnings.join('\n');
  for (const id of [taken, 'half', 'lost']) assert.match(warnings, new RegExp(`(agents/| assistant )${id} `), id);
  ok(root, ['role', 'bookkeeper']);
  ok(root, ['conduct', '--contexts', 'request.receive,work.start']);
}));

test('C8 many assistants: the first answer of conduct stays within its size and names where the rest is', {skip}, () => each(root => {
  for (let i = 0; i < 40; i++) assistant(root, `helper-${i}`, {responsibility: `Helper number ${i}. `.repeat(20), operations: {[`work.n${i}`]: 'x'}});
  const v = ok(root, ['conduct', '--contexts', 'request.receive,work.start']).project_assistants;
  assert.match(v.more, /^\d+ more: .* Run .*roles to read what each is for\.$/);
  let seen = 0, next = ['roles'];
  while (next) { const r = ok(root, next); seen += r.project_assistants.length; const more = (r.last || r.first || r.next || '').match(/(roles --from \d+(?: --of \w+)?)/); next = more ? more[1].split(' ') : null; }
  assert.ok(seen >= 42, seen + ' assistants listed');
}));

test('C9 a ticket for a planned Skill is accepted with the note; the receiving role decides', {skip}, () => {
  const v = ok(gardens[true], ['delegate-task', '--spec', spec(gardens[true], 'planned.json', ticket({recipient: 'QA', operation: 'validation-story-qa-verify'}))]);
  assert.strictEqual(v.status, 'pending-confirmation');
  assert.match(v.planned, /^validation-story-qa-verify is planned and not released\. .*The rules of your role decide whether you do this work or return the card\. Nothing counts as verified by this Skill\./);
  assert.match(v.firstAction, /role qa --operation validation-story-qa-verify /);
});

test('C10 an assistant written from the text of the package alone is found and loads', {skip}, () => each(root => {
  const text = ok(root, ['conduct', '--contexts', 'assistant.propose']).resources.find(r => r.path.endsWith('/custom-team.md')).content;
  const fill = s => s.replaceAll('<id>', 'plant-waterer').replaceAll('<name>', 'water-plan').replaceAll('<operation>', 'water.plan');
  const map = fill(text.match(/```json\n([\s\S]*?)```/)[1]), line = fill(text.match(/`(- Responsibility: )<what it does>\.`/)[1]);
  const dir = '.cadence/custom/agents/plant-waterer/';
  write(root, dir + 'context-map.json', map);
  write(root, dir + 'core.md', '# Plant waterer\n\nNever water at noon.\n');
  write(root, dir + 'interface.md', `# Plant waterer\n\n${line}Say which flowers on the balcony need water today.\n`);
  write(root, dir + 'modules/water-plan.md', 'Look at the weather first.\n');
  const v = ok(root, ['role', 'plant-waterer', '--operation', 'water.plan']);
  assert.ok(v.resources.some(r => r.content.includes('Never water at noon')) && v.resources.some(r => r.content.includes('Look at the weather first')));
  assert.strictEqual(ok(root, ['route', 'which flowers on the balcony need water']).assistant, undefined, 'a question is answered, not handed over');
  assert.strictEqual(ok(root, ['route', 'water the flowers on the balcony']).assistant, 'plant-waterer');
  assert.ok(!(gardener(root, ['doctor']).json.warnings || []).some(w => /plant-waterer/.test(w)));
}));

test('C11 an entry that the migration registered for the core of an assistant changes nothing', {skip}, () => each(root => {
  const before = ok(root, ['role', 'bookkeeper']).resources.map(r => r.path), file = path.join(root, 'package.json'), was = fs.readFileSync(file);
  rules(root, [...JSON.parse(was).cadence.projectAdditions, {path: '.cadence/custom/agents/bookkeeper/core.md', roleId: 'bookkeeper'}]);
  try { assert.deepStrictEqual(ok(root, ['role', 'bookkeeper']).resources.map(r => r.path), before); } finally { fs.writeFileSync(file, was); }
}));

test('C12 one that cannot load says so in roles and doctor, with the reason that role gives', {skip}, () => each((root, plant) => {
  const dir = '.cadence/custom/agents/', map = (id, change) => { const f = path.join(root, dir, id, 'context-map.json'), m = JSON.parse(fs.readFileSync(f, 'utf8')); change(m); fs.writeFileSync(f, JSON.stringify(m)); };
  const broken = {'bad-parent': {id: 'bookeeper'}, 'circle-a': {id: 'circle-b'}, 'circle-b': {id: 'circle-a'}, 'bad-path': undefined, 'bad-number': undefined, 'below-bad': {id: 'bad-parent'}, ...(plant ? {'on-process-role': {id: 'qa'}} : {})};
  for (const [id, parent] of Object.entries(broken)) assistant(root, id, {responsibility: 'Something.', operations: {[id.replace(/-/g, '') + '.go']: 'x'}, ...(parent ? {parent} : {})});
  write(root, '.cadence/secret.md', 'SECRET\n');
  map('bad-path', m => { m.modules[0].resources = ['agents/bad-path/../../../secret.md']; });
  map('bad-number', m => { m.modules[0].resources = [7]; });
  try {
    const listed = ok(root, ['roles']).project_assistants, warnings = gardener(root, ['doctor']).json.warnings;
    for (const id of Object.keys(broken)) {
      const said = refused(root, ['role', id, ...(id === 'bad-path' ? ['--operation', 'badpath.go'] : [])]), problem = listed.find(a => a.id === id).problem;
      assert.strictEqual(problem, said, id);
      assert.ok(!/undefined|is not a function|SECRET/.test(said) && said.length > 30, `${id}: ${said}`);
      assert.ok(warnings.includes(`The assistant ${id} of this project cannot load: ${said}`), id);
      assert.notStrictEqual(ok(root, ['route', 'ask the ' + id.replace(/-/g, ' ') + ' for something']).assistant, id);
    }
    assert.match(listed.find(a => a.id === 'bad-parent').problem, /bad-parent extends bookeeper, which is neither base-assistant nor another assistant/);
    assert.ok(!listed.find(a => a.id === 'bookkeeper').problem, 'the others go on');
  } finally { for (const id of Object.keys(broken)) fs.rmSync(path.join(root, dir, id), {recursive: true}); }
}));

test('C15 a rule of the person for one operation comes with it, and is named without it', {skip}, () => each((root, plant) => {
  bookkeeper(root); const was = fs.readFileSync(path.join(root, 'package.json'), 'utf8'), rule = '.cadence/custom/rules/op.md', text = '# Rule\n\n## First\n\nOne.\n\n## Second\n\nTwo.\n';
  write(root, rule, text);
  const of = v => v.resources.filter(r => r.path === rule).map(r => r.content), named = v => (v.by_need || []).filter(l => l.includes(rule));
  try {
    for (const [roleId, op, other] of [['bookkeeper', 'receipt.sort', 'expense.report'], ['interpreter', 'request.interpret'], ...(plant ? [['qa', 'question.answer']] : [])]) for (const bound of [{roleId}, {}]) {
      rules(root, [...(JSON.parse(was).cadence?.projectAdditions || []), {path: rule, capabilityId: op, ...bound, required: true}]);
      const say = [roleId, JSON.stringify(bound)].join(' '), caller = roleId === 'interpreter' ? ['--caller', 'gardener'] : [], role = (...more) => ok(root, ['role', roleId, ...caller, ...more]);
      const v = role('--operation', op);
      assert.deepStrictEqual([of(v), named(v)], [[text], []], say);
      assert.deepStrictEqual(of(gardener(root, ['role', roleId, ...caller, '--operation', op, '--full']).json), [text], say + ' --full');
      assert.deepStrictEqual(of(role('--operation', op, '--contexts', 'execution.test')), [text], say + ' in a test');
      // Without the operation the answer names it with its command, also in a test.
      for (const more of [[], ['--contexts', 'execution.test']]) {
        const start = role(...more); assert.deepStrictEqual(of(start), [], say);
        assert.match(named(start)[0], new RegExp(`^for the operation ${op.replace('.', '\\.')} .* --operation ${op.replace('.', '\\.')}`), say + ' ' + more);
      }
      if (other) assert.deepStrictEqual(of(role('--operation', other)), [], say + ': not with another operation');
    }
    // One file registered more than once is one whole text.
    rules(root, [{path: rule, roleId: 'bookkeeper'}, {path: rule, capabilityId: 'receipt.sort'}, {path: rule, contexts: ['receipt.sort']}, {path: 'AGENTS.md', roleId: 'bookkeeper'}]);
    write(root, 'AGENTS.md', text);
    const all = ok(root, ['role', 'bookkeeper', '--operation', 'receipt.sort']);
    for (const file of [rule, 'AGENTS.md']) assert.deepStrictEqual(all.resources.filter(r => r.path === file && !isLaws(r)).map(r => r.content), [text], file);
  } finally { fs.writeFileSync(path.join(root, 'package.json'), was); fs.rmSync(path.join(root, rule)); }
}));

// Every text of the start, in order: the first answer and those that its `last` line leads to.
const wholeStart = (root, v, opts) => {
  const seen = v.resources.map(r => [r.path, r.content]);
  for (let next = v; (next = / run: .*?(role .* --from \d+ --of \w+)/.exec(next.last || '')?.[1]);) seen.push(...(next = ok(root, next.split(' '), opts)).resources.map(r => [r.path, r.content]));
  return seen;
};
test('C13 in a test it gets the whole text of test mode first, and the texts of the real work', {skip}, () => each(root => {
  const args = ['role', 'bookkeeper', '--operation', 'receipt.sort'], plain = ok(root, args), command = /(role bookkeeper --operation receipt\.sort --contexts execution\.test)/.exec(plain.test)[1].split(' ');
  const whole = fs.readFileSync(path.join(root, 'node_modules/@cadence-garden/assistant-base/payload/agents/base-assistant/modules/test-mode.md'), 'utf8');
  const byEnvironment = {env: {CADENCE_EXECUTION_MODE: 'test', CADENCE_TEST_RUN: 'c13'}};
  for (const [v, opts] of [[ok(root, command)], [ok(root, args, byEnvironment), byEnvironment]]) {
    assert.strictEqual(v.test_mode.content, whole);
    // The text of test mode takes room: general rules of the packages give way, the directory boundary and the garden's own rules do not.
    for (const file of ['modules/receipt-sort.md', 'directory-boundary.md', 'AGENTS.md']) assert.ok(ends(v, file) > 0, file + ' in the first answer');
    const inOrder = list => list.map(x => x.join('\n')).sort();
    assert.deepStrictEqual(inOrder(wholeStart(root, v, opts)), inOrder(wholeStart(root, plain)));
  }
}));

test('C14 with a damaged process package no folder of the project passes for an installed role, and doctor names the damage', {skip}, () => {
  const root = gardens[true], at = path.join(root, 'node_modules/@cadence-garden/scrum-core'), files = ['package.json', 'payload/agents/qa/core.md'].map(f => path.join(at, f)), was = files.map(f => fs.readFileSync(f));
  const damage = () => (gardener(root, ['doctor']).json.warnings || []).filter(w => /process package is damaged/.test(w));
  assistant(root, 'qa', {responsibility: 'Not this one.', core: 'WRONG'});
  try {
    assert.deepStrictEqual(damage(), []);
    for (const [i, text] of ['{', 'changed'].entries()) {
      fs.writeFileSync(files[i], text);
      const r = gardener(root, ['role', 'qa']), listed = ok(root, ['roles']);
      assert.ok(r.status === 1 && !r.stdout.includes('WRONG'));
      assert.ok(!listed.project_assistants.some(a => a.id === 'qa'));
      assert.strictEqual(damage().length, 1);
      fs.writeFileSync(files[i], was[i]);
    }
  } finally { files.forEach((f, i) => fs.writeFileSync(f, was[i])); fs.rmSync(path.join(root, '.cadence/custom/agents/qa'), {recursive: true}); }
});
