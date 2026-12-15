'use strict';
// The optional extension doctor hook: cadence.gardenerExtension.doctor names one of the
// extension's own commands; doctor runs it from the garden root and reports it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let hasBase = true; try { require.resolve('@cadence-garden/assistant-base'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';

// A garden with fixture extensions. Each bin answers `check` with the given script body.
function garden(list) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ext-doctor-')));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'garden', private: true, dependencies: Object.fromEntries(list.map(e => [e.name, '1.0.0']))}));
  for (const e of list) {
    const dir = path.join(root, 'node_modules', ...e.name.split('/'));
    fs.mkdirSync(path.join(dir, 'bin'), {recursive: true});
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name: e.name, version: '1.0.0', cadence: {gardenerExtension: {id: e.id, bin: 'bin/cli.cjs', commands: ['check', 'other'], ...(e.doctor !== undefined ? {doctor: e.doctor} : {})}}}));
    fs.writeFileSync(path.join(dir, 'bin', 'cli.cjs'), e.script || '');
  }
  return root;
}
const load = async root => {
  const {extensionDoctors} = await import('../lib/extensions.mjs');
  const {installedExtensions} = await import('../lib/registry.mjs');
  return extensionDoctors(root, installedExtensions(root));
};
const MARK = "require('fs').writeFileSync(require('path').join(process.cwd(),'ran-'+process.argv[2]),'');";

test('a passing hook runs from the garden root and its JSON summary is reported', async () => {
  const root = garden([{name: '@example/good-ext', id: 'good', doctor: 'check', script: MARK + "console.log(JSON.stringify({ok:true,summary:'all good'}))"}]);
  const r = await load(root);
  assert.deepStrictEqual(r, [{id: 'good', package: '@example/good-ext', command: 'check', ok: true, exit: 0, summary: 'all good', json: true}]);
  assert.ok(fs.existsSync(path.join(root, 'ran-check')), 'ran in the garden root with the named command');
});

test('a non-zero exit is not ok and names the extension and command', async () => {
  const root = garden([{name: '@example/bad-ext', id: 'bad', doctor: 'check', script: "console.log(JSON.stringify({ok:false,problems:['index missing']}));process.exit(3)"}]);
  const [r] = await load(root);
  assert.deepStrictEqual([r.ok, r.exit, r.summary], [false, 3, 'index missing']);
});

test('a doctor value that is not one of its commands is skipped with a reason; no hook runs nothing', async () => {
  const root = garden([{name: '@example/odd-ext', id: 'odd', doctor: 'nope', script: MARK}, {name: '@example/none-ext', id: 'none', script: MARK}]);
  const r = await load(root);
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].skipped, true);
  assert.match(r[0].reason, /declared commands/);
  assert.ok(!fs.readdirSync(root).some(f => f.startsWith('ran-')), 'nothing ran');
});

test('a hook that runs too long is stopped and reported', async () => {
  const {extensionDoctors} = await import('../lib/extensions.mjs');
  const {installedExtensions} = await import('../lib/registry.mjs');
  const root = garden([{name: '@example/slow-ext', id: 'slow', doctor: 'check', script: 'setTimeout(()=>{},10000)'}]);
  const [r] = extensionDoctors(root, installedExtensions(root), {timeout: 300});
  assert.strictEqual(r.ok, false);
  assert.match(r.summary, /timed out/);
});

test('doctor: a failing hook makes doctor not ok with a problem naming it', {skip: needBase}, async () => {
  const {doctor} = await import('../lib/doctor.mjs');
  const root = garden([{name: '@example/bad-ext', id: 'bad', doctor: 'check', script: 'process.exit(2)'}, {name: '@example/odd-ext', id: 'odd', doctor: 'missing'}]);
  const d = doctor({project: root});
  assert.strictEqual(d.ok, false);
  assert.ok(d.problems.some(p => /Extension bad \(@example\/bad-ext\) doctor command check failed with exit 2/.test(p)), JSON.stringify(d.problems));
  assert.ok(d.warnings.some(w => /Extension odd .*skipped/.test(w)));
  assert.deepStrictEqual(d.extensions.map(x => x.id), ['bad', 'odd']);
});
