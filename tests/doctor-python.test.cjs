'use strict';
// doctor reports the Python the Publisher's scripts need (3.11+ with PyYAML), found by Assistant
// Base's resolver: found, missing, too old and without PyYAML; a problem names the install steps.
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

let hasBase = true; try { require.resolve('@cadence-garden/assistant-base/python'); } catch { hasBase = false; }
const needBase = !hasBase && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base 0.1.20 or later not installed';
const STEPS = ['macOS: brew install python pyyaml', 'Or set CADENCE_PYTHON to an interpreter (3.11+, with PyYAML) to use that one.'];
const states = {
  found: () => ({ok: true, command: 'python3', argv: ['python3'], version: '3.12.1', executable: '/usr/bin/python3', pyyaml: '6.0.1', tried: []}),
  missing: () => ({ok: false, kind: 'missing', problem: 'No Python interpreter found (tried python3, python); the Publisher\'s scripts need Python 3.11 or later with PyYAML.', install: STEPS, tried: []}),
  'too-old': () => ({ok: false, kind: 'too-old', problem: 'python3 is Python 3.9.6 at /usr/bin/python3, older than 3.11; the Publisher\'s scripts need Python 3.11 or later with PyYAML.', install: STEPS, tried: []}),
  'no-pyyaml': () => ({ok: false, kind: 'no-pyyaml', problem: 'python3 is Python 3.12.3 at /usr/bin/python3 but has no PyYAML; the Publisher\'s scripts need Python 3.11 or later with PyYAML.', install: STEPS, tried: []}),
};

test('pythonReport: found is no problem; missing, too old and no PyYAML are problems naming the install steps', async () => {
  const {pythonReport} = await import('../lib/doctor.mjs');
  const ok = pythonReport(states.found);
  assert.strictEqual(ok.problem, null);
  assert.deepStrictEqual(ok.report, {ok: true, command: 'python3', version: '3.12.1', executable: '/usr/bin/python3', pyyaml: '6.0.1'});
  for (const kind of ['missing', 'too-old', 'no-pyyaml']) {
    const r = pythonReport(states[kind]);
    assert.strictEqual(r.report.ok, false);
    assert.strictEqual(r.report.kind, kind);
    assert.match(r.problem, /^Python: .*need Python 3\.11 or later with PyYAML\. Install: macOS: brew install python pyyaml; Or set CADENCE_PYTHON/);
  }
  assert.strictEqual(pythonReport(undefined).report.ok, null, 'an older Assistant Base without the resolver is reported, not a problem');
  assert.match(pythonReport(() => { throw new Error('boom'); }).problem, /Python could not be checked: boom/);
});

test('doctor: the Python state decides ok and is reported under python', {skip: needBase}, async () => {
  const {doctor} = await import('../lib/doctor.mjs');
  const good = doctor({findPython: states.found});
  assert.strictEqual(good.python.ok, true);
  assert.ok(!(good.problems || []).some(p => /^Python/.test(p)), JSON.stringify(good.problems));
  for (const kind of ['missing', 'too-old', 'no-pyyaml']) {
    const bad = doctor({findPython: states[kind]});
    assert.strictEqual(bad.ok, false, kind);
    assert.strictEqual(bad.python.kind, kind);
    assert.ok(bad.problems.some(p => /^Python: .*Install: /.test(p)), JSON.stringify(bad.problems));
  }
});

test('doctor CLI: with no usable interpreter it exits 1 and names the install steps for this system', {skip: needBase}, () => {
  const env = {...process.env, CADENCE_PYTHON: path.join(os.tmpdir(), 'no-such-python-' + process.pid)};
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'cadence-gardener.mjs'), 'doctor'], {encoding: 'utf8', env});
  assert.strictEqual(r.status, 1, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.python.kind, 'missing');
  const step = {darwin: /brew install/, win32: /winget install/}[process.platform] || /apt install/;
  assert.ok(out.problems.some(p => /^Python: No Python interpreter found \(CADENCE_PYTHON=/.test(p) && step.test(p)), JSON.stringify(out.problems));
});
