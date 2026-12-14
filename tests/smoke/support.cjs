'use strict';
// Smoke-test support: gardens built from packed tarballs, fake effect programs and a
// file snapshot. Test mode means the assistant code runs as installed, but every effect
// (git, gh, npm) reaches a fake program that records it and executes nothing.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');

const TOOLS = ['git', 'gh', 'npm'];
const SECRETS = /^(GH_TOKEN|GITHUB_TOKEN|NPM_TOKEN|NODE_AUTH_TOKEN|NPM_CONFIG__AUTH.*|ANTHROPIC_API_KEY)$/i;
const tarballs = process.env.SMOKE_TARBALLS ? path.resolve(process.env.SMOKE_TARBALLS) : null;
const skip = tarballs ? false : 'set SMOKE_TARBALLS to a folder with the four packed tarballs (the CI composition job does)';
const temp = prefix => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const tarball = name => {
  const file = fs.readdirSync(tarballs).find(f => f.startsWith(`cadence-garden-${name}-`) && f.endsWith('.tgz'));
  if (!file) throw Error(`No ${name} tarball in ${tarballs}`);
  return 'file:' + path.join(tarballs, file).split(path.sep).join('/');
};

// A fresh garden installed from the tarballs, with the real npm (before any fake).
function buildGarden({plant = false} = {}) {
  const root = temp('smoke-garden-');
  const deps = {'@cadence-garden/gardener': tarball('gardener')};
  const overrides = {'@cadence-garden/assistant-base': tarball('assistant-base'), '@cadence-garden/gardener': tarball('gardener')};
  if (plant) { deps['@cadence-garden/agentic-scrum'] = tarball('agentic-scrum'); overrides['@cadence-garden/scrum-core'] = tarball('scrum-core'); }
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'smoke-garden', private: true, dependencies: deps, overrides}, null, 2) + '\n');
  install(root);
  return root;
}
function install(root) {
  const npm = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], {cwd: root, encoding: 'utf8', shell: process.platform === 'win32', env: cleanEnv()});
  if (npm.status !== 0) throw Error('Garden install failed: ' + (npm.stderr || npm.stdout).slice(-800));
}

function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!SECRETS.test(k) && !/^CADENCE_/.test(k)) env[k] = v;
  return {...env, ...extra};
}

// Fake programs on PATH. Returns the environment to run with and a reader for the effect logs.
function effects(table = []) {
  const dir = temp('smoke-effects-'), bin = path.join(dir, 'bin'), logs = path.join(dir, 'logs');
  fs.mkdirSync(bin); fs.mkdirSync(logs);
  const shim = path.join(__dirname, 'shim.cjs');
  for (const tool of TOOLS) {
    fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\nexec "${process.execPath}" "${shim}" ${tool} "$@"\n`, {mode: 0o755});
    fs.writeFileSync(path.join(bin, tool + '.cmd'), `@"${process.execPath}" "${shim}" ${tool} %*\r\n`);
  }
  fs.writeFileSync(path.join(dir, 'table.json'), JSON.stringify(table));
  const env = cleanEnv({SMOKE_EFFECTS: logs, SMOKE_TABLE: path.join(dir, 'table.json')});
  const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  env[key] = bin + path.delimiter + (env[key] || '');
  const read = tool => { const f = path.join(logs, tool + '.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []; };
  const bytes = tool => { const f = path.join(logs, tool + '.jsonl'); return fs.existsSync(f) ? fs.statSync(f).size : 0; };
  return {env, read, bytes, all: () => TOOLS.flatMap(read)};
}

// Every project file except installed dependencies, by sha256.
function snapshot(root) {
  const out = {};
  const walk = dir => {
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, e.name), rel = path.relative(root, full).split(path.sep).join('/');
      if (rel === 'node_modules' || rel === 'package-lock.json') continue;
      if (e.isDirectory()) walk(full);
      else out[rel] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    }
  };
  walk(root);
  return out;
}
const changed = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => before[k] !== after[k]).sort();

// Runs the installed Gardener CLI in the garden and parses its one JSON line.
function gardener(root, args, {env = cleanEnv(), extra = {}} = {}) {
  const bin = path.join(root, 'node_modules', '@cadence-garden', 'gardener', 'bin', 'cadence-gardener.mjs');
  const r = spawnSync(process.execPath, [bin, ...args], {cwd: root, encoding: 'utf8', env: {...env, ...extra}, windowsHide: true});
  let json = null;
  try { json = JSON.parse(r.stdout.trim().split('\n').pop()); } catch {}
  return {status: r.status, json, stdout: r.stdout, stderr: r.stderr};
}

// A JSON spec file inside the garden, for commands that take --spec.
function spec(root, name, value) {
  fs.mkdirSync(path.join(root, 'smoke'), {recursive: true});
  fs.writeFileSync(path.join(root, 'smoke', name), JSON.stringify(value, null, 2));
  return 'smoke/' + name;
}

// Every copy of each @cadence-garden package in the install tree.
function copies(root) {
  const found = {};
  const walk = nm => {
    const scope = path.join(nm, '@cadence-garden');
    if (fs.existsSync(scope)) for (const name of fs.readdirSync(scope)) {
      const dir = path.join(scope, name);
      (found['@cadence-garden/' + name] ??= []).push(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version);
      if (fs.existsSync(path.join(dir, 'node_modules'))) walk(path.join(dir, 'node_modules'));
    }
  };
  walk(path.join(root, 'node_modules'));
  return found;
}

module.exports = {skip, tarballs, tarball, temp, install, buildGarden, effects, snapshot, changed, gardener, spec, copies, cleanEnv};
