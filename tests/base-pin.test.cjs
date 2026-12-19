'use strict';
// The rule that only Publisher calls the CRUD roles comes from Assistant Base (`callers`). With an
// older Base every caller passes without a word, so the pinned version must be one that names them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PKG = '@cadence-garden/assistant-base', FIRST = [0, 1, 21];
const pin = require('../package.json').dependencies[PKG];
let dir = null;
try { dir = path.dirname(require.resolve(PKG + '/package.json')); } catch {}

test('the pinned Assistant Base is exact and names the callers of its roles', () => {
  assert.match(pin, /^\d+\.\d+\.\d+$/);
  const v = pin.split('.').map(Number), i = v.findIndex((n, k) => n !== FIRST[k]);
  assert.ok(i < 0 || v[i] > FIRST[i], pin + ' has no callers; ' + FIRST.join('.') + ' is the first version that does');
});

test('the installed Assistant Base is the pinned one and Publisher alone calls instance-crud', {skip: !dir && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed'}, () => {
  assert.ok(dir, 'Assistant Base is not installed');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version, pin);
  const role = JSON.parse(fs.readFileSync(path.join(dir, 'toolshed/package-manifest.json'), 'utf8')).roles.find(r => r.id === 'instance-crud');
  assert.deepStrictEqual(role && role.callers, ['publisher']);
});
