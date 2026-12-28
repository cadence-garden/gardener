'use strict';
// Layer A smoke tests for the Gardener alone, in test mode: a Gardener-only garden built
// from the packed tarballs, every git/gh/npm call recorded by a fake program and nothing
// executed. Run by the CI composition job: SMOKE_TARBALLS=<dir> node --test tests/smoke/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {skip, buildGarden, effects, snapshot, changed, gardener, spec, copies, tarball, install, cleanEnv} = require('./support.cjs');

let root;
test.before(() => { if (!skip) root = buildGarden(); });
const run = (args, opts) => gardener(root, args, opts);
// A private extension the garden lists in its own local catalog (neutral fixture names).
const PRIVATE_ENTRY = {id: 'example-private', package: '@example-private/extension', access: 'private', scope: '@example-private', registry: 'https://registry.example.test', description: 'A private extension.', owner: {role: 'Example owner'}};
function localCatalog() {
  fs.mkdirSync(path.join(root, '.cadence/custom/gardener'), {recursive: true});
  fs.writeFileSync(path.join(root, '.cadence/custom/gardener/extensions.json'), JSON.stringify({schema: 1, extensions: [PRIVATE_ENTRY]}, null, 2) + '\n');
}

// A top-level handoff with one open question, through the CLI: task, queue confirmation, blocked event.
function openQuestion(id, {parent} = {}) {
  const ticket = {requestId: id, correlationId: id + '-c', caller: 'gardener', outcome: 'Fix the README typo', scope: 'docs', authority: 'docs edits only',
    returnRoute: 'gardener', parentAddress: 'gardener', chainOfCommand: 'Ask only the parent Gardener.', criteria: ['README has no typo'], recipient: 'docs-owner',
    requiresAcceptance: true, ...(parent ? {parent} : {})};
  assert.strictEqual(run(['delegate-task', '--spec', spec(root, id + '-ticket.json', ticket)]).json.status, 'pending-confirmation');
  assert.strictEqual(run(['delegate-confirm', '--request-id', id, '--receiver', 'docs-owner', '--assignment', id + '-a', '--confirmed-at', '2026-12-14T08:00:00Z']).json.ok, true);
  const event = {requestId: id, event: {id: 'q1', event: 'blocked', requestId: id, evidence: 'README.md line 3', at: '2026-12-14T08:05:00Z', question: 'Which spelling does the project use?', sources_checked: [{source: 'handoff', state: 'read', finding: 'no spelling rule in the ticket'}, {source: 'file README.md', state: 'read', finding: 'mixed spellings'}]}};
  assert.strictEqual(run(['assignment-event', '--spec', spec(root, id + '-event.json', event)]).json.ok, true);
}

test('G1 install and doctor: one copy of each package, doctor ok, nothing activated', {skip}, () => {
  const fx = effects();
  const r = run(['doctor'], {env: fx.env});
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(r.json.ok, true);
  assert.strictEqual(r.json.activated, false);
  assert.strictEqual(r.json.assistantBase.valid, true);
  assert.strictEqual(r.json.assistantBase.installed, r.json.assistantBase.pinned);
  for (const [name, versions] of Object.entries(copies(root))) assert.strictEqual(versions.length, 1, `${name} is installed ${versions.length} times`);
  assert.deepStrictEqual(fx.all(), [], 'doctor ran no git, gh or npm');
});

test('G1 a Gardener-only garden talks: conduct and the Gardener role work with no plant', {skip}, () => {
  const fx = effects();
  const c = run(['conduct'], {env: fx.env}).json;
  assert.strictEqual(c.ok, true, JSON.stringify(c).slice(0, 400));
  assert.strictEqual(c.gardenerOnly.route, 'cadence-gardener add <extension>');
  assert.strictEqual(Object.keys(c)[0], 'identity', 'the identity line comes first');
  assert.match(c.identity, /this project's Gardener/);
  assert.deepStrictEqual(c.unattended, {active: false});
  const night = run(['conduct'], {env: fx.env, extra: {CADENCE_UNATTENDED: '1', CADENCE_RUN_ID: 'only-night'}}).json;
  assert.deepStrictEqual([night.ok, night.unattended.active, night.unattended.runId], [true, true, 'only-night']);
  assert.deepStrictEqual(Object.keys(night).slice(0, 6), ['identity', 'active_rules', 'test', 'boundaries', 'route', 'unattended'], 'an active unattended rule comes right after the identity, its details after the boundaries');
  assert.match(night.active_rules.join(' '), /^Unattended run: never ask the user/);
  const role = run(['role', 'gardener']).json;
  assert.deepStrictEqual([role.ok, role.role], [true, 'gardener']);
  const po = run(['role', 'product-owner']).json;
  assert.strictEqual(po.ok, false);
  assert.match(po.error, /cadence-gardener add agentic-scrum/);
  assert.deepStrictEqual(fx.all(), [], 'conduct and role run no git, gh or npm');
});

test('T1 test mode: conduct reports it right after the identity; delegate-task returns the handoff and queues nothing', {skip}, () => {
  const fx = effects(), testEnv = {CADENCE_EXECUTION_MODE: 'test', CADENCE_TEST_RUN: 't1-run'};
  const c = run(['conduct'], {env: fx.env, extra: testEnv}).json;
  assert.strictEqual(c.ok, true, JSON.stringify(c).slice(0, 400));
  assert.deepStrictEqual(Object.keys(c).slice(0, 5), ['identity', 'active_rules', 'boundaries', 'route', 'execution_mode'], 'an active test mode comes right after the identity, its details after the boundaries');
  assert.match(c.active_rules.join(' '), /^Test mode: make no writes/);
  assert.deepStrictEqual([c.execution_mode.mode, c.execution_mode.runId, c.execution_mode.module, c.execution_mode.trigger], ['test', 't1-run', 'base-assistant.test-mode', 'execution.test']);
  assert.match(c.execution_mode.rule, /Route by reading only/);
  assert.strictEqual(c.execution_mode.load, 'cadence-gardener role <your role id> --contexts execution.test');
  assert.strictEqual(c.execution_mode.resource, 'node_modules/@cadence-garden/assistant-base/payload/agents/base-assistant/modules/test-mode.md');
  assert.ok(fs.existsSync(path.join(root, c.execution_mode.resource)), 'the named module file is installed');
  assert.match(c.execution_mode.rule, /read node_modules\/@cadence-garden\/assistant-base\/payload\/agents\/base-assistant\/modules\/test-mode\.md/);
  const loaded = run(['role', 'gardener', '--contexts', 'execution.test'], {env: fx.env, extra: testEnv});
  assert.strictEqual(loaded.json.ok, true, loaded.stdout.slice(0, 300));
  assert.match(loaded.stdout, /Base Assistant \u00b7 Test mode|test-mode\.md/, 'the role command resolves the Base test-mode module');
  const both = run(['conduct'], {env: fx.env, extra: {...testEnv, CADENCE_UNATTENDED: '1', CADENCE_RUN_ID: 't1-night'}}).json;
  assert.deepStrictEqual(Object.keys(both).slice(0, 6), ['identity', 'active_rules', 'boundaries', 'route', 'execution_mode', 'unattended']);
  assert.strictEqual(both.active_rules.length, 2);
  assert.strictEqual(run(['conduct'], {env: fx.env}).json.execution_mode, undefined, 'outside test mode conduct carries no execution_mode block');
  const noRun = run(['conduct'], {env: fx.env, extra: {CADENCE_EXECUTION_MODE: 'test'}}).json;
  assert.match(noRun.execution_mode.blocked, /CADENCE_TEST_RUN is missing/);

  const id = 'smoke-t1', before = snapshot(root);
  const ticket = {requestId: id, correlationId: id + '-c', caller: 'gardener', outcome: 'Plan Sprint 4', scope: 'sprint planning', authority: 'propose a plan; no writes',
    returnRoute: 'gardener', parentAddress: 'gardener', chainOfCommand: 'Ask only the parent Gardener.', criteria: ['A plan within velocity'], recipient: 'product-owner'};
  const r = run(['delegate-task', '--spec', spec(root, id + '-ticket.json', ticket)], {env: fx.env, extra: testEnv}).json;
  assert.deepStrictEqual([r.ok, r.status, r.dispatched, r.writes], [true, 'test-handoff', false, []]);
  assert.deepStrictEqual(r.handoff, {to_role: 'product-owner', skill_id: null, ticket: 'request', inputs: Object.keys(ticket).sort(), call_id: 't1-run.smoke-t1'});
  assert.deepStrictEqual(changed(before, snapshot(root)).filter(f => !f.endsWith(id + '-ticket.json')), [], 'test mode records and queues nothing');
  assert.strictEqual(run(['assignment-state', '--request-id', id]).json.ok, false, 'no assignment exists for the test handoff');
  assert.deepStrictEqual(fx.all(), [], 'test mode ran no git, gh or npm');
});

test('G3 a Gardener-only garden routes "install agentic scrum" to add, with consent', {skip}, () => {
  const before = snapshot(root), fx = effects();
  for (const request of ['install agentic scrum', 'please add Scrum to this project', 'set up agentic-scrum']) {
    const r = run(['route', request], {env: fx.env}).json;
    assert.deepStrictEqual([r.action, r.extension, r.command, r.consent, r.owner], ['add', 'agentic-scrum', 'cadence-gardener add agentic-scrum', 'required', 'gardener'], request);
  }
  assert.notStrictEqual(run(['route', 'what can you do']).json.action, 'add');
  assert.deepStrictEqual(fx.all(), [], 'routing looks nothing up');
  assert.deepStrictEqual(changed(before, snapshot(root)), []);
});

test('G6 unattended: the consent to add an extension is parked, nothing is installed', {skip}, () => {
  const night = {CADENCE_UNATTENDED: '1', CADENCE_RUN_ID: 'only-add-night'}, fx = effects();
  const r = run(['route', 'install agentic scrum'], {env: fx.env, extra: night}).json;
  assert.deepStrictEqual([r.action, r.consent, r.asked], ['add', 'parked', false]);
  assert.match(r.parked.question, /add agentic-scrum --yes/);
  const report = run(['parked'], {extra: night}).json;
  assert.deepStrictEqual([report.count, report.parked[0].item], [1, '@cadence-garden/agentic-scrum']);
  assert.deepStrictEqual(fx.all(), []);
  assert.strictEqual(copies(root)['@cadence-garden/agentic-scrum'], undefined, 'nothing installed');
});

test('G2 identity: who-are-you and capability questions are the Gardener\'s own answers', {skip}, () => {
  const who = run(['route', 'who are you']).json;
  assert.deepStrictEqual([who.action, who.owner, who.run_by], ['answer', 'gardener', 'gardener']);
  const list = run(['route', 'what can you do']).json;
  assert.deepStrictEqual([list.action, list.owner], ['list', 'gardener']);
});

test('G3 routing without a process package: a review never reaches a shipping flow', {skip}, () => {
  for (const request of ['review PR 7', 'peer review PR 7', 'please review the pull request for the login fix']) {
    const r = run(['route', request]).json;
    assert.strictEqual(r.action, 'ask', request);
    assert.ok(!/ship|implement/.test(r.skill || ''), request);
    assert.ok(r.meta.question, request);
  }
  assert.strictEqual(run(['route', 'plan the next sprint']).json.action, 'none');
});

test('G4 add: nothing is installed or written before the yes', {skip}, () => {
  const before = snapshot(root);
  const fx = effects([{tool: 'npm', args: ['view', '@cadence-garden/agentic-scrum@latest', 'version'], stdout: '0.1.9\n'}]);
  const r = run(['add', 'agentic-scrum'], {env: fx.env});
  assert.strictEqual(r.json.state, 'consent-required', r.stdout + r.stderr);
  assert.strictEqual(r.json.version, '0.1.9');
  assert.match(r.json.message, /Run again with --yes/);
  assert.deepStrictEqual(fx.read('npm').map(c => c.argv[0]), ['view'], 'only a lookup, no install');
  assert.strictEqual(fx.bytes('git') + fx.bytes('gh'), 0);
  assert.deepStrictEqual(changed(before, snapshot(root)), []);
});

test('G4 add: a private package without access gets the owner sentence, nothing written', {skip}, () => {
  localCatalog();
  const entry = PRIVATE_ENTRY;
  const before = snapshot(root);
  const fx = effects([{tool: 'npm', args: ['view'], status: 1, stderr: 'npm error code E404\n'}]);
  const r = run(['add', 'example-private'], {env: fx.env});
  assert.strictEqual(r.json.state, 'no-access');
  assert.strictEqual(r.json.message, `You don't have access to the npm package ${entry.package}. Ask the ${entry.owner.role} for access.`);
  assert.deepStrictEqual(fx.read('npm').map(c => c.argv[0]), ['view']);
  assert.deepStrictEqual(changed(before, snapshot(root)), []);
  const unknown = run(['add', 'nope'], {env: fx.env});
  assert.strictEqual(unknown.json.state, 'unknown');
  assert.strictEqual(fx.read('npm').length, 1, 'an unknown extension is not even looked up');
});

test('G4 add: after the yes, exactly one install call', {skip}, () => {
  const scratch = buildGarden();
  const fx = effects([{tool: 'npm', args: ['view'], stdout: '0.1.9\n'}, {tool: 'npm', args: ['install'], stdout: ''}]);
  const r = gardener(scratch, ['add', 'agentic-scrum', '--yes'], {env: fx.env});
  assert.strictEqual(r.json.state, 'installed', r.stdout + r.stderr);
  assert.deepStrictEqual(fx.read('npm').map(c => c.argv.slice(0, 3)), [['view', '@cadence-garden/agentic-scrum@latest', 'version'], ['install', '--save-exact', '@cadence-garden/agentic-scrum@0.1.9']]);
});

test('G5 asking the person goes through Publisher: a request, no write', {skip}, () => {
  openQuestion('smoke-g5');
  const fx = effects();
  const before = snapshot(root);
  const r = run(['assignment-escalate', '--spec', spec(root, 'g5-escalate.json', {requestId: 'smoke-g5', question: 'q1', item: '#12', bindings: {attention_mark: 'needs-owner'}})], {env: fx.env}).json;
  assert.strictEqual(r.status, 'publisher-request', JSON.stringify(r));
  assert.deepStrictEqual(r.writes, []);
  assert.deepStrictEqual([r.request.publisher.action, r.request.publisher.item, r.request.publisher.readbackRequired], ['mark', '#12', true]);
  assert.deepStrictEqual(fx.all(), []);
  assert.deepStrictEqual(changed(before, snapshot(root)).filter(f => !f.startsWith('smoke/')), []);
});

test('G6 unattended: questions are parked in the end-of-run report, nothing asks', {skip}, () => {
  const night = {CADENCE_UNATTENDED: '1', CADENCE_RUN_ID: 'night-g6'};
  const fx = effects([{tool: 'npm', args: ['view'], stdout: '0.1.9\n'}]);
  const routed = run(['route', 'review PR 7'], {env: fx.env, extra: night}).json;
  assert.deepStrictEqual([routed.action, routed.asked], ['park', false]);
  const consent = run(['add', 'agentic-scrum'], {env: fx.env, extra: night}).json;
  assert.deepStrictEqual([consent.state, consent.asked], ['consent-parked', false]);
  assert.deepStrictEqual(fx.read('npm').map(c => c.argv[0]), ['view'], 'parked consent installs nothing');
  const own = run(['park', '--spec', spec(root, 'g6-question.json', {question: 'Release on Monday or Tuesday?', owner: 'user', options: ['Monday', 'Tuesday']})], {extra: night}).json;
  assert.deepStrictEqual([own.status, own.asked], ['parked', false]);
  assert.strictEqual(run(['park', '--spec', 'smoke/g6-question.json'], {extra: night}).json.status, 'already-parked');
  const inline = run(['park', 'Which board holds the backlog?', '--item', '#12', '--why', 'only the owner knows'], {extra: night}).json;
  assert.deepStrictEqual([inline.status, inline.entry.item, inline.entry.why], ['parked', '#12', 'only the owner knows']);
  const plain = run(['route', 'who are you'], {extra: night}).json;
  assert.deepStrictEqual([plain.action, plain.unattended.active, plain.unattended.runId], ['answer', true, 'night-g6'], 'every route answer carries the unattended rule');
  assert.match(plain.unattended.rule, /park "<question>"/);
  assert.strictEqual(run(['route', 'who are you']).json.unattended, undefined, 'attended routes carry no unattended block');
  const report = run(['parked'], {extra: night}).json;
  assert.strictEqual(report.count, 4);
  assert.deepStrictEqual(report.parked.map(p => p.source), ['route', 'add', 'gardener', 'gardener']);
  assert.strictEqual(run(['park', '--spec', 'smoke/g6-question.json']).json.status, 'not-unattended', 'with the person present, park refuses: ask instead');
});

test('G6 a delegate Gardener never asks the person: it forwards up', {skip}, () => {
  openQuestion('smoke-g6-child', {parent: {requestId: 'smoke-parent', link: 'gardener://parent/smoke-parent'}});
  const r = run(['assignment-escalate', '--spec', spec(root, 'g6-escalate.json', {requestId: 'smoke-g6-child', question: 'q1', item: '#12', bindings: {attention_mark: 'needs-owner'}})]).json;
  assert.strictEqual(r.status, 'not-top-gardener');
  assert.deepStrictEqual(r.writes, []);
});

test('SD2 acceptance judges evidence: a pass needs evidence, CI never turns a criterion into a pass', {skip}, () => {
  openQuestion('smoke-sd2');
  const judge = (revision, checks, ci) => run(['accept-result', '--spec', spec(root, `sd2-${revision}.json`, {requestId: 'smoke-sd2', delivery: {requestId: 'smoke-sd2', owner: 'docs-owner', revision}, checks, ci})]).json;
  const noEvidence = judge('r1', [{criterion: 'README has no typo', status: 'pass'}], 'success');
  assert.strictEqual(noEvidence.disposition.decision, 'rework', JSON.stringify(noEvidence));
  assert.strictEqual(noEvidence.disposition.criteria[0].status, 'missing');
  const failing = judge('r2', [{criterion: 'README has no typo', status: 'fail', evidence: 'test log: 1 failing'}], 'success');
  assert.strictEqual(failing.disposition.decision, 'rework');
  const passing = judge('r3', [{criterion: 'README has no typo', status: 'pass', evidence: 'diff line 3'}], 'success');
  assert.strictEqual(passing.disposition.decision, 'accepted');
});

test('G8 intake as code: no read, no card; the handoff answers itself; two findings replace the session', {skip}, () => {
  const id = 'smoke-g8', run8 = {CADENCE_RUN_ID: 'g8-run'}, fx = effects();
  const ticket = {requestId: id, correlationId: id + '-c', caller: 'gardener', outcome: 'Plan Sprint 4', scope: 'sprint planning', authority: 'propose a plan; no writes',
    returnRoute: 'gardener', parentAddress: 'gardener', chainOfCommand: 'Ask only the parent Gardener.', criteria: ['A plan within velocity'], recipient: 'product-owner',
    inputs: {sprint: 'Sprint 4', velocity: 5, candidates: ['#21', '#22', '#24']}};
  assert.strictEqual(run(['delegate-task', '--spec', spec(root, id + '-ticket.json', ticket)]).json.status, 'pending-confirmation');
  assert.strictEqual(run(['delegate-confirm', '--request-id', id, '--receiver', 'product-owner', '--assignment', id + '-a', '--confirmed-at', '2026-12-14T09:00:00Z']).json.ok, true);
  const ask = (n, question, sources) => run(['assignment-event', '--spec', spec(root, `${id}-q${n}.json`, {requestId: id, event: {id: 'q' + n, event: 'blocked', requestId: id, evidence: 'planning step ' + n, at: `2026-12-14T09:0${n}:00Z`, question, ...(sources ? {sources_checked: sources} : {})}})], {env: fx.env, extra: run8}).json;
  const read = [{source: 'handoff', state: 'read', finding: 'read the ticket', result: 'no answer seen'}];

  // 1. A question without sources_checked, or without the handoff read in it, is returned unexecuted; nothing is recorded.
  const bare = ask(1, 'What velocity should I plan Sprint 4 with?');
  assert.deepStrictEqual([bare.ok, bare.status, bare.detail, bare.writes], [false, 'returned-unexecuted', 'read the handoff and sources first', []]);
  assert.deepStrictEqual(ask(1, 'What velocity should I plan Sprint 4 with?', [{source: 'file plan.md', state: 'read', finding: 'nothing'}]).missing, ['sources_checked: the handoff, read']);
  assert.deepStrictEqual(ask(1, 'What velocity should I plan Sprint 4 with?', [{source: 'handoff', result: 'seen'}]).missing, ['sources_checked: [{source, state, finding, result?}]']);
  assert.strictEqual(run(['assignment-state', '--request-id', id]).json.openQuestion, null, 'nothing recorded');

  // 2. The handoff answers at intake, with a pointer, and the finding is counted; no model turn, no person.
  const first = ask(1, 'What velocity should I plan Sprint 4 with?', read);
  assert.deepStrictEqual([first.ok, first.intake, first.status, first.pointer, first.asked_person, first.findings], [true, 'answered-at-intake', 'answered-from-handoff', 'handoff.inputs.velocity', false, 1], JSON.stringify(first));
  assert.match(first.answer, /It's in the handoff: inputs\.velocity = 5/);
  assert.deepStrictEqual([first.finding.kind, first.finding.role, first.relay.to, first.replace], ['handoff-not-read', 'product-owner', 'product-owner', undefined]);
  assert.strictEqual(run(['assignment-state', '--request-id', id]).json.openQuestion, null, 'the delegate resumes at once');

  // A question the handoff cannot answer is held for the Gardener, and nothing goes to the person.
  const held = ask(2, 'Who approves the sprint goal wording?', read);
  assert.deepStrictEqual([held.ok, held.status, held.intake], [true, 'applied', undefined]);
  assert.strictEqual(run(['question-resolve', '--spec', spec(root, id + '-r2.json', {requestId: id, question: 'q2', at: '2026-12-14T09:03:00Z'})], {extra: run8}).json.status, 'not-in-sources');
  run(['question-resolve', '--spec', spec(root, id + '-r2b.json', {requestId: id, question: 'q2', at: '2026-12-14T09:04:00Z', found: {source: 'file', where: 'docs/sprint-goal.md', value: 'the Product Owner'}})], {extra: run8});

  // 3. The second finding for the same role in the run cancels the assignment for replacement.
  const second = ask(5, 'Which candidates are in scope for this sprint?', read);
  assert.deepStrictEqual([second.status, second.findings, second.replace?.reason, second.replace?.role], ['answered-from-handoff', 2, 'handoff-not-read', 'product-owner'], JSON.stringify(second));
  assert.strictEqual(run(['assignment-state', '--request-id', id]).json.state, 'cancelled');
  const report = run(['findings'], {extra: run8}).json;
  assert.deepStrictEqual([report.count, report.findings.map(f => f.where)], [2, ['handoff.inputs.velocity', 'handoff.inputs.candidates']]);
  const handoff = {state: 'Plan drafted for #21 and #22', decisions: ['velocity 5 from the handoff'], evidence: ['candidates #21 #22 #24'], openQuestions: [], nextStep: 'Show the plan table once'};
  const successor = run(['assignment-replace', '--spec', spec(root, id + '-replace.json', {requestId: id, newRequestId: id + '-2', handoff})]).json;
  assert.deepStrictEqual([successor.ok, successor.ticket.intakeRule, successor.ticket.handoff], [true, 'Cards answerable from the handoff are rejected automatically and counted; repeated rejections replace the session.', handoff], JSON.stringify(successor));
  assert.doesNotMatch(JSON.stringify(successor.ticket), /predecessor|transcript/i, 'no story about a predecessor');
  assert.deepStrictEqual(fx.all(), [], 'no git, gh or npm');
});

test('bootstrap with the owner\'s yes registers every hook entry of Assistant Base, the newest included', {skip}, () => {
  const garden = buildGarden({plant: true});
  fs.writeFileSync(path.join(garden, 'AGENTS.md'), '# Garden\n\nThis project is a garden.\n');
  const boot = gardener(garden, ['bootstrap', '--runtimes', 'claude', '--yes']); assert.strictEqual(boot.status, 0, boot.stdout + boot.stderr);
  assert.strictEqual(boot.json.hooks.state, 'installed');
  const hooks = JSON.parse(fs.readFileSync(path.join(garden, 'node_modules/@cadence-garden/assistant-base/hooks/hooks.json'), 'utf8')).hooks;
  const set = gardener(garden, ['doctor', '--project', garden]).json.hooks.gardener.find(s => s.set === 'assistant-base');
  assert.deepStrictEqual([set.state, set.entries, set.present], ['ok', hooks.length, hooks.length]);
  const settings = JSON.parse(fs.readFileSync(path.join(garden, '.claude', 'settings.json'), 'utf8')).hooks;
  // The script stands in the command or, in the form where the host starts node itself, in its arguments.
  for (const h of hooks) assert.ok(settings[h.event].some(g => (g.matcher || undefined) === h.matcher && g.hooks.some(c => (c.args?.[0] ?? c.command.replace(/"$/, '')).endsWith('/' + h.script))), h.id + ' is registered');
});

test('a process package added after the hooks: a helper of one of its roles gets the role command at once', {skip}, () => {
  const garden = buildGarden(), pkgFile = path.join(garden, 'package.json'), config = () => JSON.parse(fs.readFileSync(path.join(garden, '.cadence/hooks/config.json'), 'utf8')).roleCommand;
  fs.writeFileSync(path.join(garden, 'AGENTS.md'), '# Garden\n\nThis project is a garden.\n');
  let n = 0;
  const named = role => {
    const input = {session_id: 'card-' + (++n), hook_event_name: 'UserPromptSubmit', prompt: `Cadence delegate: role=${role} parent=gardener\nwork`};
    const r = spawnSync(process.execPath, [path.join(garden, 'node_modules/@cadence-garden/assistant-base/hooks/rules-card.cjs')], {input: JSON.stringify(input), encoding: 'utf8', env: cleanEnv({CLAUDE_PROJECT_DIR: garden})});
    return JSON.parse(r.stdout).hookSpecificOutput.additionalContext.includes(`cadence-gardener role ${role} (`);
  };
  assert.strictEqual(gardener(garden, ['hooks', 'install', '--yes']).status, 0);
  assert.deepStrictEqual([named('gardener'), named('helper-1'), named('senior-developer')], [true, false, false], 'before: only the installed roles');
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  pkg.dependencies['@cadence-garden/agentic-scrum'] = tarball('agentic-scrum'); pkg.overrides['@cadence-garden/scrum-core'] = tarball('scrum-core');
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n'); install(garden);
  assert.ok(!config().roles.includes('senior-developer'), 'the registered list is still the old one');
  assert.strictEqual(named('senior-developer'), true, 'the added role gets its command before any bootstrap');
  assert.strictEqual(gardener(garden, ['role', 'senior-developer']).status, 0, 'and the command works');
  assert.strictEqual(gardener(garden, ['hooks', 'status']).json.roleCommand.state, 'stale');
  const boot = gardener(garden, ['bootstrap', '--runtimes', 'claude']); assert.strictEqual(boot.status, 0, boot.stdout + boot.stderr);
  assert.ok(config().roles.includes('senior-developer'), 'the next bootstrap brings the list up to date');
  assert.deepStrictEqual([named('senior-developer'), named('helper-1')], [true, false]);
});

test('the role command on the card works from a writer folder, without the npm script and with a package.json there', {skip}, () => {
  const garden = buildGarden(), writer = path.join(garden, 'workspaces', 'writer');
  fs.mkdirSync(writer, {recursive: true}); fs.writeFileSync(path.join(writer, 'package.json'), '{"name":"writer","private":true}\n');
  assert.strictEqual(gardener(garden, ['hooks', 'install', '--yes']).status, 0);
  const input = {session_id: 'writer-card', hook_event_name: 'UserPromptSubmit', prompt: 'Cadence delegate: role=gardener parent=top\nwork'};
  const r = spawnSync(process.execPath, [path.join(garden, 'node_modules/@cadence-garden/assistant-base/hooks/rules-card.cjs'), '--garden', '../..'], {input: JSON.stringify(input), encoding: 'utf8', env: cleanEnv({CLAUDE_PROJECT_DIR: writer})});
  const [, folder, command] = /run in (.+?): (.+?) \(in test mode too: it only prints text and changes nothing; and then every command/.exec(JSON.parse(r.stdout).hookSpecificOutput.additionalContext);
  // As the helper does it: from its own folder, in one call.
  const out = spawnSync(`cd "${folder}" && ${command}`, {cwd: writer, shell: true, encoding: 'utf8', env: cleanEnv()});
  assert.strictEqual(out.status, 0, out.stdout + out.stderr);
  assert.ok(!/"ok":false/.test(out.stdout), out.stdout.slice(0, 300));
});
