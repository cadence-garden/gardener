'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const G = '@cadence-garden/gardener', P = '@cadence-garden/agentic-scrum';
const dest = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-')), 'garden');
const readPkg = root => JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('prepare without a plant makes a Gardener-only garden pinned to this Gardener', async () => {
  const {prepare} = await import('../lib/prepare.mjs');
  const {metadata} = await import('../lib/files.mjs');
  const root = dest();
  const r = prepare({dest: root, create: true});
  assert.strictEqual(r.ok, true); assert.strictEqual(r.gardenerOnly, true);
  const pkg = readPkg(r.dest);
  assert.deepStrictEqual(pkg.dependencies, {[G]: metadata.version});
  assert.strictEqual(pkg.cadence, undefined);
  assert.ok(fs.existsSync(path.join(r.dest, 'AGENTS.md')));
  assert.match(r.next, /cadence-gardener add <extension>/);
});

test('prepare needs both plant options or neither', async () => {
  const {plan} = await import('../lib/prepare.mjs');
  assert.throws(() => plan({dest: dest(), create: true, plantSpec: '0.1.9'}), /both --plant .* or neither/);
  assert.throws(() => plan({dest: dest(), create: true, plantName: P}), /both --plant .* or neither/);
  assert.throws(() => plan({dest: dest(), create: true, plantSpec: '^0.1.9', plantName: P}), /pinned exact versions/);
});

test('the --plant path is unchanged', async () => {
  const {prepare} = await import('../lib/prepare.mjs');
  const r = prepare({dest: dest(), create: true, plantSpec: '0.1.9', plantName: P, gardenerSpec: '0.1.9'});
  assert.strictEqual(r.gardenerOnly, undefined);
  const pkg = readPkg(r.dest);
  assert.deepStrictEqual(pkg.dependencies, {[G]: '0.1.9', [P]: '0.1.9'});
  assert.deepStrictEqual(pkg.cadence, {plant: P});
});

test('a Gardener-only garden from prepare accepts add agentic-scrum', async () => {
  const {prepare} = await import('../lib/prepare.mjs');
  const {addExtension} = await import('../lib/add-extension.mjs');
  const r = prepare({dest: dest(), create: true});
  const calls = [];
  const npm = args => { calls.push(args); return args[0] === 'view' ? {status: 0, stdout: '0.1.9\n', stderr: ''} : {status: 0, stdout: '', stderr: ''}; };
  const asked = addExtension({root: r.dest, name: 'agentic-scrum', npm});
  assert.strictEqual(asked.state, 'consent-required');
  assert.strictEqual(readPkg(r.dest).cadence, undefined);
  const added = addExtension({root: r.dest, name: 'agentic-scrum', yes: true, npm});
  assert.strictEqual(added.state, 'installed');
  assert.deepStrictEqual(calls.at(-1), ['install', '--save-exact', P + '@0.1.9']);
  assert.deepStrictEqual(readPkg(r.dest).cadence, {plant: P});
});

test('bootstrap in a Gardener-only garden points to add', async () => {
  const {NO_PLANT} = await import('../lib/plant-package.mjs');
  assert.match(NO_PLANT, /cadence-gardener add <extension>/);
});

test('the Gardener-only next step lists doctor, add, add --yes, bootstrap in that order', async () => {
  const {prepare} = await import('../lib/prepare.mjs');
  const {next} = prepare({dest: dest(), create: true});
  const at = s => next.indexOf(s);
  assert.ok(at('doctor') >= 0 && at('doctor') < at('add <extension>') && at('add <extension>') < at('--yes') && at('--yes') < at('bootstrap'), next);
});

test('bootstrap on a Gardener-only garden fails with the add hint and writes nothing', async () => {
  const {prepare} = await import('../lib/prepare.mjs');
  const {bootstrap} = await import('../lib/project.mjs');
  const r = prepare({dest: dest(), create: true});
  const before = fs.readdirSync(r.dest).sort();
  assert.throws(() => bootstrap({project: r.dest, dryRun: true}), /cadence-gardener add <extension>/);
  assert.deepStrictEqual(fs.readdirSync(r.dest).sort(), before);
});

test('Gardener-only prepare takes an exact --gardener spec and refuses a range', async () => {
  const {plan, prepare} = await import('../lib/prepare.mjs');
  const r = prepare({dest: dest(), create: true, gardenerSpec: '0.1.8'});
  assert.deepStrictEqual(readPkg(r.dest).dependencies, {[G]: '0.1.8'});
  assert.throws(() => plan({dest: dest(), create: true, gardenerSpec: '^0.1.8'}), /pinned exact versions/);
});

test('in the README the direct --plant block is the first block after Install', () => {
  for (const file of [path.join(__dirname, '..', 'README.md')]) {
    const text = fs.readFileSync(file, 'utf8');
    const install = text.slice(text.indexOf('## Install'));
    const first = install.split('```')[1];
    assert.match(first, /prepare --dest my-garden --create --plant \S+ --plant-package @cadence-garden\/agentic-scrum --install/);
  }
});

// Needs the Assistant Base installed. The CI test job has none (its 0.1.x pin is unpublished
// during a release); the composition job installs the packed Base and sets CADENCE_REQUIRE_BASE=1,
// which turns this skip into a failure.
// A real garden: this Gardener and the installed Assistant Base under node_modules.
function linkGarden(dest) {
  const scope = path.join(dest, 'node_modules', '@cadence-garden'); fs.mkdirSync(scope, {recursive: true});
  fs.symlinkSync(path.resolve(__dirname, '..'), path.join(scope, 'gardener'), 'junction');
  fs.symlinkSync(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')), path.join(scope, 'assistant-base'), 'junction');
}
let hasBase = true; try { require.resolve('@cadence-garden/assistant-base'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';
test('conduct in a Gardener-only garden returns Gardener core and the add route', {skip: needBase}, async () => {
  const {prepare} = await import('../lib/prepare.mjs');
  const {loadInstalledContext} = await import('../lib/registry.mjs');
  const r = prepare({dest: dest(), create: true});
  linkGarden(r.dest);
  const c = loadInstalledContext(r.dest, {profile: 'contextual', contexts: ['extension.add']});
  assert.strictEqual(c.gardenerOnly.route, 'cadence-gardener add <extension>');
  assert.deepStrictEqual(c.gardenerOnly.extensions.map(e => e.id), ['agentic-scrum']);
  assert.ok(c.gardenerContext.selected.includes('gardener.setup'));
  assert.ok(c.resources.some(x => /skills\/plant\/SKILL\.md$/.test(x.path || x.absolute)));
});

test('a Scrum role request in a Gardener-only garden gets the add hint', async () => {
  const {prepare} = await import('../lib/prepare.mjs');
  const {loadInstalledContext} = await import('../lib/registry.mjs');
  const r = prepare({dest: dest(), create: true});
  assert.throws(() => loadInstalledContext(r.dest, {roleId: 'product-owner', profile: 'contextual'}), /Role product-owner is not available: this garden has only the Gardener.*cadence-gardener add agentic-scrum/);
});

test('the Gardener own role resolves its interface in a Gardener-only garden', {skip: needBase}, async () => {
  const {prepare} = await import('../lib/prepare.mjs');
  const {loadInstalledContext} = await import('../lib/registry.mjs');
  const r = prepare({dest: dest(), create: true});
  linkGarden(r.dest);
  const c = loadInstalledContext(r.dest, {roleId: 'gardener', profile: 'contextual', interfaceOnly: true});
  assert.ok(c.resources.length > 0);
  assert.ok(c.gardenerOnly);
});

test('a folder without package.json, or the Gardener itself, is not a Gardener-only garden', async () => {
  const {isGardenerOnlyGarden} = await import('../lib/registry.mjs');
  assert.strictEqual(isGardenerOnlyGarden(fs.mkdtempSync(path.join(os.tmpdir(), 'nopkg-'))), false);
  assert.strictEqual(isGardenerOnlyGarden(path.resolve(__dirname, '..')), false);
});

test('Git ignores what the hooks write in a created garden, and keeps the files a project shares', async () => {
  const {planGardenFiles} = await import('../lib/garden.mjs'), {spawnSync} = require('node:child_process');
  const ignored = ['asks/release-1.json', 'hooks/asks.jsonl', 'hooks/events.jsonl', 'hooks/approvals.jsonl', 'hooks/input-targets.json', 'hooks/pending/a1b2.json', 'hooks/sessions/s.json', 'hooks/sessions/s.timeouts'];
  const shared = ['hooks/config.json', 'hooks/installed.json', 'work-plan.md', 'custom/rules/mine.md'];
  for (const before of [null, 'dist/', '# mine\ndist/\n.cadence/asks/\n']) {
    const root = dest(); fs.mkdirSync(root);
    if (before !== null) fs.writeFileSync(path.join(root, '.gitignore'), before);
    const plan = () => planGardenFiles({dest: root, name: 'Garden', repository: 'https://github.com/example/garden', plantSpec: '0.1.9', plantName: P, gardenerSpec: '0.1.9'}).actions.find(a => a.path === '.gitignore');
    const text = plan().content;
    if (before !== null) assert.ok(text.startsWith(before), 'the lines of the project stay first');
    assert.strictEqual(text.split('\n').filter(l => l === '.cadence/asks/').length, 1);
    fs.writeFileSync(path.join(root, '.gitignore'), text);
    assert.notStrictEqual(plan().action, 'update', 'a second setup adds nothing');
    assert.strictEqual(spawnSync('git', ['init', '-q'], {cwd: root}).status, 0);
    const check = f => spawnSync('git', ['check-ignore', '-q', '.cadence/' + f], {cwd: root}).status;
    for (const f of ignored) assert.strictEqual(check(f), 0, f);
    for (const f of shared) assert.strictEqual(check(f), 1, f);
  }
});

test('conduct offers no bridge run in a new garden of this Gardener', async () => {
  const {prepare} = await import('../lib/prepare.mjs');
  const {bridgeStatus} = await import('../lib/bridge.mjs');
  const r = prepare({dest: dest(), create: true});
  const b = bridgeStatus(r.dest);
  assert.strictEqual(b.pending, false);
  assert.strictEqual(b.state, 'not-needed');
});
