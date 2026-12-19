'use strict';
// How long the update check may wait for npm: short at the start of a chat, longer when a person asks.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PACKAGES = ['gardener', 'assistant-base', 'scrum-core', 'agentic-scrum'].map(n => '@cadence-garden/' + n);
const garden = t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'update-time-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const write = (file, value) => { fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true}); fs.writeFileSync(path.join(root, file), JSON.stringify(value)); };
  write('package.json', {name: 'garden', dependencies: Object.fromEntries(PACKAGES.map(n => [n, '0.1.0']))});
  write('package-lock.json', {packages: Object.fromEntries(PACKAGES.map(n => ['node_modules/' + n, {version: '0.1.0', integrity: 'sha512-AAAA'}]))});
  for (const name of PACKAGES) write(`node_modules/${name}/package.json`, {name, version: '0.1.0', engines: {node: '>=22'}});
  return root;
};
// npm that needs `seconds` for an answer; a call that may not wait that long fails, as a real one does.
const npm = seconds => {
  let clock = 0; const waits = [];
  return {waits, now: () => clock, spent: () => clock, runNpm: (args, {timeout}) => {
    waits.push(timeout); clock += Math.min(seconds * 1000, timeout);
    if (timeout < seconds * 1000) throw Error('Configured npm operation unavailable.');
    const name = args[1].slice(0, args[1].lastIndexOf('@')), major = args[1].includes('@>=0.2.0');
    return major ? '' : JSON.stringify([{name, version: '0.1.0', engines: {node: '>=22'}, dist: {integrity: 'sha512-AAAA'}}]);
  }};
};
const lib = () => import('../lib/daily-updates.mjs');

test('a check that a person asked for waits for a busy computer', async t => {
  const {checkCandidates, ASKED} = await lib(), root = garden(t), slow = npm(7);
  const r = checkCandidates(root, {runNpm: slow.runNpm, now: slow.now, ...ASKED});
  assert.strictEqual(r.state, 'verified-no-compatible-update', JSON.stringify(r.problems));
  const daily = npm(7);
  assert.strictEqual(checkCandidates(root, {runNpm: daily.runNpm, now: daily.now}).state, 'check-unavailable');
});

test('both checks end within their limit when npm never answers', async t => {
  const {checkCandidates, ASKED} = await lib(), root = garden(t);
  for (const [options, most, call] of [[ASKED, 80000, 20000], [{}, 16000, 4000]]) {
    const dead = npm(3600), r = checkCandidates(root, {runNpm: dead.runNpm, now: dead.now, ...options});
    assert.strictEqual(r.state, 'check-unavailable');
    assert.ok(dead.spent() <= most, dead.spent() + ' of ' + most);
    assert.ok(dead.waits.every(w => w <= call), dead.waits.join());
  }
});
