'use strict';
// Layer A smoke tests for what an assistant reads first: `conduct`, `role` and `brief` from the packed
// Gardener in an installed garden. A test from a checkout does not see a command or a file that is
// missing in the package. Every command here is one that an earlier answer named.
const test = require('node:test');
const assert = require('node:assert');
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
    const named = [...(r.json.by_need || []).map(l => l.split(': ').at(-1)), ...[...(r.json.last || '').matchAll(/run: (.*?)(?=\. B|$)/g)].map(m => m[1])];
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
  assert.ok(b.json.paste.startsWith('Cadence delegate: role=senior-developer ') && b.json.paste.endsWith('Before your first action run: ' + b.json.command));
  const answers = readAll(b.json.command.replace(PREFIX, '').split(' ')), first = [...answers.values()][0];
  assert.strictEqual(first.role, 'senior-developer');
  assert.ok([...answers.values()].some(a => paths(a).some(p => p.includes('delivery-dev-pr-verify'))), 'the operation comes with it');
  assert.ok([...answers.keys()].some(c => c.endsWith('--text finish')));
  // Asked with a context that is no operation of the role, the answer offers its operations: that command works too.
  const hint = gardener(root, ['role', 'senior-developer', '--caller', 'gardener', '--contexts', 'execution.test']).json.task_commands;
  for (const command of hint) assert.match(command.replace(PREFIX, ''), /^role senior-developer --caller gardener --operation [a-z0-9.-]+$/);
  const next = gardener(root, hint.at(-1).replace(PREFIX, '').split(' '));
  assert.deepStrictEqual([next.status, next.json.ok], [0, true], next.stdout.slice(0, 300));
});

test('S3 every task that a role offers loads, and each own module it can run is offered', {skip}, async () => {
  const at = file => import(require('node:url').pathToFileURL(path.join(root, 'node_modules', '@cadence-garden', 'gardener', 'lib', file)).href);
  const {loadInstalledPlant} = await at('plant-package.mjs'), {roleOperations} = await at('registry.mjs');
  const plant = loadInstalledPlant(root), skills = new Map(plant.capabilities().map(c => [c.id, c]));
  // The packages are checked once; `role` checks them again for every call.
  assert.ok(plant.verify().valid);
  const load = o => plant.resolveRole({consumer: root, profile: 'contextual', ...o});
  let offered = 0;
  for (const {id: roleId} of plant.roles()) {
    const modules = load({roleId}).contextProfile.catalog.filter(m => m.id.startsWith(roleId + '.'));
    const names = roleOperations(root, roleId, modules);
    for (const name of names) {
      const c = load(skills.has(name) ? {roleId, capabilityId: name} : {roleId, contexts: [name]});
      const own = modules.filter(m => m.triggers.includes(name)).map(m => m.id);
      assert.ok(skills.has(name) ? c.resources.some(r => r.path === skills.get(name).entry) : own.some(m => c.contextProfile.selected.includes(m)), roleId + ' ' + name);
      offered++;
    }
    for (const m of modules) if (!m.triggers.some(t => names.includes(t))) assert.ok(m.triggers.some(t => skills.has(t)), roleId + ' does not offer ' + m.id);
  }
  assert.ok(offered > 40, offered + ' tasks offered');
  assert.ok(roleOperations(root, 'senior-developer').includes('delivery-dev-story-implement'), 'an internal Skill is offered too');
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
