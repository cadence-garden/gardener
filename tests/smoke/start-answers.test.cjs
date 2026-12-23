'use strict';
// Layer A smoke tests for what an assistant reads first: `conduct`, `role` and `brief` from the packed
// Gardener in an installed garden. A test from a checkout does not see a command or a file that is
// missing in the package. Every command here is one that an earlier answer named.
const test = require('node:test');
const assert = require('node:assert');
const later = require('../later.cjs');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {skip, buildGarden, effects, gardener} = require('./support.cjs');

const LIMIT = 24001; // with the line end
const PREFIX = /^(?:npm run gardener -- |npx --no-install cadence-gardener )/;
let root;
test.before(() => {
  if (skip) return;
  root = buildGarden({plant: true});
  const file = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.mkdirSync(path.join(root, 'docs'));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Garden\n');
  fs.writeFileSync(path.join(root, 'docs', 'publishing.md'), '# How this garden publishes\n');
  fs.writeFileSync(path.join(root, 'docs', 'plan.md'), 'One entry of the plan.\n'.repeat(3000));
  pkg.cadence = {projectAdditions: [{path: 'docs/publishing.md', contexts: ['artifact.publish'], required: true}, {path: 'docs/plan.md', contexts: ['gardener.work'], required: true}]};
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
});

// Reads as an assistant does: the call, then every command that an answer names, once each.
function readAll(args, opts) {
  const open = [args.join(' ')], seen = new Set(), answers = new Map();
  while (open.length) {
    const call = open.shift();
    if (seen.has(call)) continue;
    seen.add(call);
    assert.ok(seen.size < 80, 'the answers name no end of commands');
    const r = gardener(root, call.split(' '), opts);
    assert.strictEqual(r.status, 0, `${call}: ${(r.stdout + r.stderr).slice(0, 300)}`);
    assert.ok(r.stdout.length <= LIMIT, `${call}: ${r.stdout.length} characters`);
    answers.set(call, r.json);
    const named = [...later(r.json.by_need).map(l => l.command), ...[...(r.json.last || '').matchAll(/run: (.*?)(?=\. B|$)/g)].map(m => m[1])];
    for (const c of named) {
      assert.match(c, PREFIX, `${call} names ${c}`);
      const next = c.replace(PREFIX, '');
      // The bare command is the index of every operation, not a text of this start.
      if (/--(text|from) /.test(next)) open.push(next);
    }
  }
  return answers;
}
const paths = a => (a.resources || []).map(r => r.path);

test('S1 start of work: every command that the answers name works, and nothing is too long', {skip}, () => {
  const fx = effects(), answers = readAll(['conduct', '--contexts', 'request.receive,work.start'], {env: fx.env}), first = [...answers.values()][0];
  assert.ok(paths(first)[0].endsWith('instructions/assistant-core.md') && paths(first)[1].endsWith('role-boundary.md'), paths(first).slice(0, 2).join(', '));
  assert.ok(first.read_files.some(f => f.startsWith('docs/plan.md ')), 'a long project file is named, not printed');
  for (const id of ['questions', 'helpers', 'publish', 'results', 'finish']) assert.ok([...answers.keys()].includes('conduct --text ' + id), id);
  assert.ok(!paths(first).includes('docs/publishing.md'));
  assert.ok([...answers].some(([c, a]) => c.startsWith('conduct --text publish') && paths(a).includes('docs/publishing.md')), 'a project text for publishing is reached from the start');
  assert.deepStrictEqual(fx.all(), [], 'no git, gh or npm');
});

test('S2 unattended: every named command keeps the mode', {skip}, () => {
  const answers = readAll(['conduct', '--unattended', '--run-id', 'night-s2', '--contexts', 'request.receive,work.start']);
  assert.ok(answers.size > 5);
  for (const call of answers.keys()) assert.match(call, /^conduct --unattended --run-id night-s2 /, call);
});

test('S3 a role reads everything it names, and brief returns the command that loads it', {skip}, () => {
  const b = gardener(root, ['brief', 'senior-developer', '--operation', 'delivery-dev-pr-verify']);
  assert.strictEqual(b.status, 0, b.stdout);
  assert.ok(b.json.paste.startsWith('Cadence delegate: role=senior-developer ') && b.json.paste.split('\n')[1] === 'Before your first action run: ' + b.json.command + ' (in test mode too: it only prints text and changes nothing)' && b.json.paste.split('\n')[2].startsWith('Limit: one attempt'));
  const answers = readAll(b.json.command.replace(PREFIX, '').split(' ')), first = [...answers.values()][0];
  assert.strictEqual(first.role, 'senior-developer');
  assert.ok([...answers.values()].some(a => paths(a).some(p => p.includes('delivery-dev-pr-verify'))), 'the operation comes with it');
  assert.ok([...answers.keys()].some(c => c.endsWith('--text finish')));
  // Asked with a context that is no operation of the role, the answer offers its operations: that command works too.
  const hint = gardener(root, ['role', 'senior-developer', '--caller', 'gardener', '--contexts', 'execution.test']).json.task_commands;
  for (const command of hint) assert.match(command.replace(PREFIX, ''), /^role senior-developer --caller gardener --operation [a-z0-9.-]+ --contexts execution\.test$/);
  const next = gardener(root, hint.at(-1).replace(PREFIX, '').split(' '));
  assert.deepStrictEqual([next.status, next.json.ok], [0, true], next.stdout.slice(0, 300));
});

test('S3 every task that a role offers loads, and each own module it can run is offered', {skip}, async () => {
  const at = file => import(require('node:url').pathToFileURL(path.join(root, 'node_modules', '@cadence-garden', 'gardener', 'lib', file)).href);
  const {loadInstalledPlant} = await at('plant-package.mjs'), {roleOperations} = await at('registry.mjs'), {roleStart, boundaryText, ownRules} = await at('role-start.mjs');
  const plant = loadInstalledPlant(root), skills = new Map(plant.capabilities().map(c => [c.id, c]));
  // The packages are checked once; `role` checks them again for every call.
  assert.ok(plant.verify().valid);
  const load = o => plant.resolveRole({consumer: root, profile: 'contextual', ...o});
  // With and without a rule of the person, the first answer has the steps of the task whole, or its first line names their file.
  const first = (roleId, name, c, steps) => {
    const value = {...c, resources: c.resources.map(r => ({...r, content: fs.readFileSync(r.absolute, 'utf8')}))};
    for (const length of [0, 4000]) {
      const mine = {owner: 'project', path: 'rule.md', absolute: path.join(root, 'rule.md'), layer: 'project', content: 'x'.repeat(length)};
      const rules = length ? ownRules([{path: mine.path, roleId}], {roleId, files: () => [mine]}) : undefined;
      const a = roleStart(value, {roleId, contexts: [name], boundary: boundaryText(root), rules, root, command: 'npx --no-install cadence-gardener role ' + roleId + ' --operation ' + name});
      assert.ok(JSON.stringify(a).length < LIMIT);
      assert.ok(!length || paths(a)[1] === 'rule.md', roleId + ' ' + name + ': the rule right after the protections');
      for (const step of steps) {
        const r = value.resources.find(r => r.path === step), shown = a.resources.filter(x => x.path.endsWith('/' + step)).map(x => x.content).join('');
        assert.ok(shown === r.content || a.first.startsWith('The steps of your task are not all in this answer. They are in ') && a.first.includes(step), `${roleId} ${name} ${length}: ${step}`);
      }
    }
  };
  let offered = 0;
  for (const {id: roleId} of plant.roles()) {
    const modules = load({roleId}).contextProfile.catalog.filter(m => m.id.startsWith(roleId + '.'));
    const names = roleOperations(root, roleId, modules);
    for (const name of names) {
      const c = load(skills.has(name) ? {roleId, capabilityId: name} : {roleId, contexts: [name]});
      const own = modules.filter(m => m.triggers.includes(name)).map(m => m.id);
      assert.ok(skills.has(name) ? c.resources.some(r => r.path === skills.get(name).entry) : own.some(m => c.contextProfile.selected.includes(m)), roleId + ' ' + name);
      first(roleId, name, c, c.resources.map(r => r.path).filter(p => skills.get(name)?.entry === p || modules.some(m => m.triggers.includes(name) && m.resources.includes(p))));
      offered++;
    }
    for (const m of modules) if (!m.triggers.some(t => names.includes(t))) assert.ok(m.triggers.some(t => skills.has(t)), roleId + ' does not offer ' + m.id);
  }
  assert.ok(offered > 40, offered + ' tasks offered');
  assert.ok(roleOperations(root, 'senior-developer').includes('delivery-dev-story-implement'), 'an internal Skill is offered too');
});

test('S3 every planned Skill of an installed role loads with --operation, as a guide; an unknown one is refused with the way on', {skip}, async () => {
  const {loadInstalledPlant} = await import(require('node:url').pathToFileURL(path.join(root, 'node_modules', '@cadence-garden', 'gardener', 'lib', 'plant-package.mjs')).href);
  const plant = loadInstalledPlant(root), roles = new Map(plant.roles().map(r => [r.id, r]));
  const planned = plant.capabilities().filter(c => /^planned\b/i.test(c.status || '') && roles.has(c.actor));
  assert.ok(planned.length > 30, planned.length + ' planned Skills');
  for (const c of planned) {
    const caller = roles.get(c.actor).callers?.[0], by = caller ? ['--caller', caller] : [], ask = [c.actor, '--operation', c.id];
    if (caller) for (const command of ['role', 'brief']) assert.notStrictEqual(gardener(root, [command, ...ask]).status, 0, c.id + ': only its callers');
    const b = gardener(root, ['brief', ...ask, ...by]);
    assert.deepStrictEqual([b.status, b.json.writes], [0, []], c.id + ': ' + b.stdout.slice(0, 300));
    const r = gardener(root, b.json.command.replace(PREFIX, '').split(' '));
    assert.strictEqual(r.status, 0, c.id + ': ' + r.stdout.slice(0, 300));
    assert.ok(r.stdout.length <= LIMIT);
    assert.strictEqual(r.json.planned, c.id + ' is planned and not released. Its text may serve as a guide. The rules of your role decide whether you do this work or return the card. Nothing counts as verified by this Skill. Say in your result what was missing.');
    assert.ok(Object.keys(r.json).indexOf('planned') < 5, 'near the top');
    assert.ok(paths(r.json).some(p => p.endsWith('/' + c.entry)) || r.json.first.startsWith('The steps of your task are not all in this answer. ') && r.json.first.includes(c.entry), c.id + ': its text, or where it is');
  }
  // QA returns such a card by its own rules: they are in the same answer, and the line leaves the decision to them.
  const qa = gardener(root, ['role', 'qa', '--operation', 'validation-story-qa-verify']).json;
  assert.match(qa.resources.find(r => r.path.endsWith('/agents/qa/core.md')).content, /Planned Skills \(`validation-story-qa-verify`.*return `planned \/ not active`.*claim no verification/);
  assert.match(qa.planned, /The rules of your role decide whether you do this work or return the card\. Nothing counts as verified/);
  for (const command of ['role', 'brief']) {
    const none = gardener(root, [command, 'qa', '--operation', 'no-such-task']);
    assert.strictEqual(none.status, 1);
    assert.match(none.json.error, /^Unknown operation of qa: no-such-task\. Run .*role qa: its answer lists the tasks of this role\.$/);
  }
  assert.strictEqual(gardener(root, ['role', 'senior-developer', '--operation', 'delivery-dev-pr-verify']).json.planned, undefined);
});

test('S3 a rule of the person for a planned Skill comes with that task, as text', {skip}, () => {
  const file = path.join(root, 'package.json'), was = fs.readFileSync(file, 'utf8');
  try {
    for (const [roleId, op] of [['backlog-curator', 'promote-spikes'], ['senior-developer', 'delivery-dev-design-tokens']]) for (const bound of [{}, {roleId}]) {
      const pkg = JSON.parse(was), rule = '.cadence/custom/rules/planned.md';
      fs.mkdirSync(path.join(root, path.dirname(rule)), {recursive: true}); fs.writeFileSync(path.join(root, rule), 'Rule for ' + op);
      pkg.cadence.projectAdditions.push({path: rule, capabilityId: op, ...bound, required: true});
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
      const {json} = gardener(root, ['role', roleId, '--operation', op]);
      assert.ok(json.resources.some(r => r.content === 'Rule for ' + op), op + ' ' + JSON.stringify(bound) + ': its text is in the first answer');
      const plain = gardener(root, ['role', roleId]);
      assert.ok(plain.json.resources.every(r => r.content !== 'Rule for ' + op));
      assert.ok(plain.stdout.includes('for the operation ' + op), 'without the operation it is named with its command');
    }
  } finally { fs.writeFileSync(file, was); }
});

test('S4 the command on the rules card of a helper loads its role with exactly the operation of the brief', {skip}, () => {
  const op = 'delivery-dev-pr-verify', fx = effects();
  const installed = gardener(root, ['hooks', 'install', '--yes'], {env: fx.env});
  assert.strictEqual(installed.json.state, 'installed', installed.stdout.slice(0, 300));
  const b = gardener(root, ['brief', 'senior-developer', '--operation', op]).json;
  // The installed hook of the packed Assistant Base, with the first message that a helper gets.
  const hook = path.join(root, 'node_modules', '@cadence-garden', 'assistant-base', 'hooks', 'rules-card.cjs');
  const card = prompt => JSON.parse(spawnSync(process.execPath, [hook], {encoding: 'utf8', env: {...fx.env, CLAUDE_PROJECT_DIR: root}, input: JSON.stringify({session_id: prompt.length + 'S4', hook_event_name: 'UserPromptSubmit', prompt})}).stdout).hookSpecificOutput.additionalContext;
  const commandOf = text => text.match(/Before your first action run: (.*?) \(/)[1];
  const named = commandOf(card(b.paste + '\nThe task.'));
  assert.match(named, PREFIX);
  assert.strictEqual(named.replace(PREFIX, ''), 'role senior-developer --operation ' + op);
  const texts = [...readAll(named.replace(PREFIX, '').split(' ')).values()].flatMap(paths);
  const skills = new Set(texts.flatMap(p => /\/skills\/(?:.*\/)?([^/]+)\/SKILL\.md$/.exec(p)?.[1] || []));
  assert.deepStrictEqual([...skills], [op], 'this operation and no other');
  assert.strictEqual(commandOf(card('Cadence delegate: role=senior-developer parent=gardener\nThe task.')).replace(PREFIX, ''), 'role senior-developer');
  assert.deepStrictEqual(fx.all(), [], 'no git, gh or npm');
});

test('S5 a rule of the person reaches its role: at the start, with its operation or at its moment', {skip}, () => {
  const file = path.join(root, 'package.json'), was = fs.readFileSync(file, 'utf8'), pkg = JSON.parse(was), op = 'delivery-dev-pr-verify', dir = '.cadence/custom/rules/';
  const add = (name, bound, length = 40) => { fs.mkdirSync(path.dirname(path.join(root, dir + name)), {recursive: true}); fs.writeFileSync(path.join(root, dir + name), 'Rule.'.padEnd(length, 'x')); pkg.cadence.projectAdditions.push({path: dir + name, ...bound, required: true}); };
  const roleId = 'senior-developer', role = (...args) => { const r = gardener(root, ['role', roleId, ...args]); assert.strictEqual(r.status, 0, r.stdout.slice(0, 300)); return r.json; };
  const follow = line => role(...line.command.replace(PREFIX, '').split(' ').slice(2));
  try {
    add('always.md', {roleId}); add('ask.md', {roleId, contexts: ['human.ask']}); add('verify.md', {roleId, capabilityId: op}); add('other-role.md', {roleId: 'qa'});
    fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
    const one = role(), at = paths(one);
    assert.deepStrictEqual(one.resources.flatMap((r, i) => r.content?.startsWith('# The laws\n') ? [i] : []), [1], 'the laws once, right after the protections');
    assert.strictEqual(at.indexOf(dir + 'always.md'), 2, 'right after the protections and the laws');
    assert.ok(at.some(p => p.endsWith('agents/senior-developer/core.md')), 'the role itself keeps its place in the first answer');
    assert.match(one.precedence, /where it differs from a package text, it applies, below the laws, except/);
    const line = name => later(one.by_need).find(l => l.when.includes(dir + name));
    assert.match(line('ask.md').when, /^before you ask anyone a question \(with the project's own rules: /);
    assert.ok(paths(follow(line('ask.md'))).includes(dir + 'ask.md'));
    assert.match(line('verify.md').when, /^for the operation delivery-dev-pr-verify /);
    assert.ok(paths(follow(line('verify.md'))).includes(dir + 'verify.md'));
    assert.ok(!JSON.stringify(one).includes('other-role.md'), 'a rule of another role stays there');
    const how = later(one.by_need).find(l => l.when.startsWith('when the person tells you how to work from now on'));
    assert.ok(paths(follow(how)).some(p => p.endsWith('own-rules.md')));
    assert.ok(paths(gardener(root, ['conduct', '--text', 'preferences']).json).some(p => p.endsWith('own-rules.md')), 'the Gardener gets it as well');
    // Many and long rules: what has no room is named in the first answer, and nothing is lost.
    for (let i = 0; i < 12; i++) add(`many-${i}.md`, {roleId}, 1500);
    add('long.md', {roleId}, 30000);
    fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
    const many = role(), first = paths(many), named = many.own_rules.files.join('\n');
    assert.ok(first.some(p => p.endsWith('agents/senior-developer/core.md')));
    for (const a of pkg.cadence.projectAdditions.filter(a => a.roleId === roleId && !a.contexts && !a.capabilityId)) assert.ok(first.includes(a.path) || named.includes(a.path), a.path);
    assert.match(named, /long\.md \(30000 characters\)/);
  } finally { fs.writeFileSync(file, was); fs.rmSync(path.join(root, dir), {recursive: true, force: true}); }
});

test('S6 a helper that reads only the first answer has the steps of its task, or is told first where they are', {skip}, () => {
  const tasks = gardener(root, ['role', 'senior-developer']).json.task_commands.map(c => c.split(' --operation ')[1]);
  assert.ok(tasks.includes('delivery-dev-pr-verify') && tasks.length > 10, 'also the tasks that only a helper gets');
  for (const op of ['delivery-dev-pr-verify', 'delivery-dev-story-implement', 'delivery-dev-story-ship']) {
    const r = gardener(root, ['role', 'senior-developer', '--operation', op]);
    assert.strictEqual(r.status, 0, r.stdout.slice(0, 300));
    assert.ok(paths(r.json).some(p => p.endsWith(`/${op}/SKILL.md`)) || r.json.first.startsWith('The steps of your task are not all in this answer. They are in ') && r.json.first.includes(`/${op}/SKILL.md`), op);
  }
});
