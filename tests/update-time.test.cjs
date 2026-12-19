'use strict';
// How long the update check waits for npm, with a stand-in for npm that needs seconds to start.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PACKAGES = ['gardener', 'assistant-base', 'scrum-core', 'agentic-scrum'].map(n => '@cadence-garden/' + n);
// `seconds`: how long npm needs to start. `fail`: the registry cannot be reached.
const garden = (t, {seconds, fail = false}) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'update-time-'))), log = path.join(root, 'calls.txt');
  const write = (file, value) => { fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true}); fs.writeFileSync(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value)); };
  const row = (name, version) => ({name, version, engines: {node: '>=20'}, dist: {integrity: 'sha512-AAAA'}});
  write('package.json', {name: 'garden', dependencies: Object.fromEntries(PACKAGES.map(n => [n, '0.1.0']))});
  write('package-lock.json', {packages: Object.fromEntries(PACKAGES.map(n => ['node_modules/' + n, {version: '0.1.0', integrity: 'sha512-AAAA'}]))});
  for (const name of PACKAGES) write(`node_modules/${name}/package.json`, row(name, '0.1.0'));
  write('npm/npm-cli.js', `const fs = require('fs'), args = process.argv.slice(2); fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n');
setTimeout(() => { if (${fail}) process.exit(1); const name = args[1].slice(0, args[1].lastIndexOf('@'));
console.log(JSON.stringify(['0.1.0', '0.1.1', '0.2.0'].map(version => ({name, version, engines: {node: '>=20'}, dist: {integrity: 'sha512-AAAA'}})))); }, ${seconds * 1000});`);
  const was = process.env.npm_execpath; process.env.npm_execpath = path.join(root, 'npm', 'npm-cli.js');
  t.after(() => { if (was === undefined) delete process.env.npm_execpath; else process.env.npm_execpath = was; fs.rmSync(root, {recursive: true, force: true, maxRetries: 5}); });
  return {root, calls: () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []};
};
const lib = () => import('../lib/daily-updates.mjs');
const timed = work => { const from = Date.now(), value = work(); return {value, ms: Date.now() - from}; };

test('npm that needs 6 seconds to start: the daily check finds the newer versions, asks once for each package and installs nothing', async t => {
  const {checkDaily, DAILY_MS} = await lib(), g = garden(t, {seconds: 6}), before = fs.readFileSync(path.join(g.root, 'package.json'), 'utf8');
  const {value: r, ms} = timed(() => checkDaily(g.root));
  assert.strictEqual(r.state, 'updates-available', JSON.stringify(r.problems));
  assert.deepStrictEqual(r.updates.map(u => u.available), PACKAGES.map(() => '0.1.1'), 'the compatible version');
  assert.deepStrictEqual(r.major.notices.map(n => n.available), PACKAGES.map(() => '0.2.0'), 'the next one is a separate notice');
  assert.match(r.message, /Nothing will be installed until you agree/);
  assert.ok(ms < 16000, `${ms} ms: no longer than the 16 seconds before`);
  assert.ok(DAILY_MS + 2000 < 16000);
  assert.strictEqual(g.calls().length, PACKAGES.length);
  assert.ok(g.calls().every(c => c.startsWith('view ')), 'it only asks');
  assert.strictEqual(fs.readFileSync(path.join(g.root, 'package.json'), 'utf8'), before);
});

test('a registry that cannot be reached: the check ends and says so', async t => {
  const {checkAsked, checkDaily} = await lib(), g = garden(t, {seconds: 0, fail: true});
  assert.strictEqual(checkAsked(g.root).state, 'check-unavailable');
  assert.match(checkDaily(g.root).message, /Cadence update check unavailable today/);
});

test('npm that never answers: the check stops it and ends within its limit', async t => {
  const {checkCandidates} = await lib(), g = garden(t, {seconds: 120});
  const {value: r, ms} = timed(() => checkCandidates(g.root, {waitMs: 3000}));
  assert.strictEqual(r.state, 'check-unavailable');
  assert.ok(ms < 8000, ms + ' ms');
});
