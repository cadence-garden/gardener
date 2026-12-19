'use strict';
// The Gardener asks the user only for the closed list, once, and work never waits for the answer.
// The working patterns carry the whole list; the startup core points to the shared core, which names it.
// The role core and the operating mode come from their own descriptions and are checked there.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8').replace(/\s+/g, ' ');
const CLASSES = [/no recorded rule|unsettled decision/i, /undone cheaply|cheap undo/i, /fact (that exists )?in no (reachable )?source/i, /sign-in/i, /payment/i, /physical action/i, /irreversible or outside effect/i, /standing permission/i, /change to (the|a) protections?/i];
const SOURCES = ['bootstrap/core.md', 'bootstrap/references/orient-and-report.md'];

test('the working patterns name the whole closed list and the startup core points to it', () => {
  for (const c of CLASSES) assert.match(read('bootstrap/references/orient-and-report.md'), c);
  assert.match(read('bootstrap/core.md'), /only for the five cases the shared core names/);
});

test('the removed stops stay removed', () => {
  const REMOVED = [/Ask before material technical choices/i, /ask one approval question/i, /then ask one focused question/i, /decisions on goals/i];
  for (const f of SOURCES) for (const r of REMOVED) assert.doesNotMatch(read(f), r, f);
});

test('never wait, ask once, answer delegates', () => {
  assert.match(read('bootstrap/core.md'), /Work never waits for an answer, only for its checks/);
  assert.match(read('bootstrap/core.md'), /Answer delegates' questions yourself/);
  assert.match(read('bootstrap/core.md'), /ask once/i);
  assert.match(read('bootstrap/references/orient-and-report.md'), /Do not repeat an open question in later turns/);
});
