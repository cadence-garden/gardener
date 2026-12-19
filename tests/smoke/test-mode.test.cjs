'use strict';
// The commands that stay allowed in test mode only load instructions. This runs every one of them
// in an installed garden, also each that their answers name for reading the rest, and watches the
// files, the programs that are started and the network.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync, execFile} = require('node:child_process');
const {skip, buildGarden, effects, changed, gardener, temp} = require('./support.cjs');

let root, log, env;
const watch = (logFile) => `'use strict';
const fs = require('node:fs'), cp = require('node:child_process'), net = require('node:net'), dns = require('node:dns'), dgram = require('node:dgram');
const note = text => fs.appendFileSync(${JSON.stringify(logFile)}, text + '\\n');
for (const k of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) { const was = cp[k]; cp[k] = function (...a) { note('program ' + [a[0], ...(Array.isArray(a[1]) ? a[1] : [])].join(' ')); return was.apply(this, a); }; }
const connect = net.Socket.prototype.connect; net.Socket.prototype.connect = function (...a) { note('network connect'); return connect.apply(this, a); };
const lookup = dns.lookup; dns.lookup = function (...a) { note('network lookup ' + a[0]); return lookup.apply(this, a); };
const send = dgram.Socket.prototype.send; dgram.Socket.prototype.send = function (...a) { note('network send'); return send.apply(this, a); };
require('node:module').syncBuiltinESMExports();
`;
// Every file of the garden, installed packages too: size and time of the last change.
const files = () => {
  const out = {};
  const walk = dir => { for (const e of fs.readdirSync(dir, {withFileTypes: true})) { const full = path.join(dir, e.name); if (e.isDirectory()) { out[full + '/'] = 'folder'; walk(full); } else { const s = fs.lstatSync(full); out[full] = s.size + ' ' + s.mtimeMs; } } };
  walk(root);
  return out;
};
const seen = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];

test.before(() => {
  if (skip) return;
  root = buildGarden({plant: true});
  const dir = temp('smoke-watch-'), preload = path.join(dir, 'watch.cjs'); log = path.join(dir, 'log.txt');
  fs.writeFileSync(preload, watch(log));
  env = {...effects().env, NODE_OPTIONS: '--require ' + JSON.stringify(preload.split(path.sep).join('/'))};
});

test('M1 the watch works: it sees a program, the network and a new file', {skip}, () => {
  const before = files();
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', "import {spawnSync} from 'node:child_process'; import net from 'node:net'; import fs from 'node:fs'; spawnSync(process.execPath, ['--version']); fs.writeFileSync('watched.txt', 'x'); net.connect(9, '127.0.0.1').on('error', () => {});"], {cwd: root, env, encoding: 'utf8'});
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(seen().some(l => l.startsWith('program ')) && seen().includes('network connect'), seen().join('\n'));
  assert.deepStrictEqual(changed(before, files()).map(f => path.basename(f)), ['watched.txt']);
  fs.rmSync(path.join(root, 'watched.txt')); fs.rmSync(log);
});

test('M2 every command that loads instructions, and every one that its answer names, writes no file, starts no program and uses no network', {skip}, async () => {
  const before = files(), done = new Set(), plain = {}, host = {CADENCE_EXECUTION_MODE: 'test', CADENCE_TEST_RUN: 'm2'};
  // Only the two commands, with the options that choose what is read.
  const ALLOWED = /^(role [a-z0-9-]+|conduct)( --(contexts|operation|text|from|of|caller|profile) [A-Za-z0-9.,_-]+| --catalog)*$/;
  const bin = path.join(root, 'node_modules', '@cadence-garden', 'gardener', 'bin', 'cadence-gardener.mjs');
  const run = (command, extra) => new Promise(end => execFile(process.execPath, [bin, ...command.split(' ')], {cwd: root, env: {...env, ...extra}, maxBuffer: 1 << 26, windowsHide: true}, (error, stdout) => end({status: error ? error.code : 0, stdout, json: JSON.parse(stdout)})));
  // They only read, so they can run side by side.
  const queue = [], answers = new Map(), follow = (command, extra) => queue.push([command, extra]);
  const step = async (command, extra) => {
    const key = JSON.stringify([command, extra]); if (done.has(key)) return; done.add(key);
    assert.match(command, ALLOWED);
    const r = await run(command, extra);
    assert.strictEqual(r.status, 0, command + ': ' + r.stdout.slice(0, 300));
    const j = r.json, lines = [j.first, j.last, ...(j.by_need || [])].filter(Boolean).join('\n');
    for (const [, next] of lines.matchAll(/(?:cadence-gardener|npm run gardener --) ((?:role|conduct)\b[^\n`"()]*)/g)) follow(next.trim().replace(/[.;,]$/, ''), extra);
    answers.set(key, j);
  };
  // Only the first line of the prompt says "Cadence test", or the host has set the variable.
  for (const extra of [plain, host]) {
    for (const command of ['role senior-developer', 'role senior-developer --operation delivery-dev-pr-verify', 'role qa --contexts execution.test', 'role gardener']) follow(command, extra);
    follow('conduct --profile contextual --contexts execution.test', extra);
  }
  follow('conduct', host);
  let busy = 0;
  await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length || busy) { if (!queue.length) { await new Promise(r => setTimeout(r, 20)); continue; } busy++; try { await step(...queue.shift()); } finally { busy--; } } }));
  assert.ok([...answers.values()].every(j => j.update_check === undefined));
  assert.ok(done.size > 20, done.size + ' commands');
  assert.deepStrictEqual(changed(before, files()), [], 'no file and no folder');
  assert.deepStrictEqual(seen(), [], 'no program and no network');
});

test('M3 outside test mode `conduct` keeps its daily check', {skip}, () => {
  const before = files(), r = gardener(root, ['conduct'], {env});
  assert.strictEqual(r.status, 0);
  assert.ok(changed(before, files()).some(f => /[\\/]updates[\\/]days[\\/]/.test(f)), 'the check of the day is recorded, and M2 would have seen it');
});
