'use strict';
// The laws and the project's own rules stand in one file, AGENTS.md. Every role gets both, once each:
// also for a task whose procedure is put together from several texts.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {skip, buildGarden, gardener} = require('./support.cjs');

const OWN = 'Ask before you change the budget.', LAW = /Purpose: a person can hand over/;

test('every role gets the laws in its first answer and the project\'s own rules, once each', {skip}, () => {
  const root = buildGarden({plant: true}), file = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(path.join(root, 'AGENTS.md'), `# Garden\n\n${OWN}\n`);
  pkg.cadence = {...pkg.cadence, projectAdditions: [{path: 'AGENTS.md', required: true}]}; fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  assert.strictEqual(gardener(root, ['laws', 'apply']).status, 0);
  for (const call of [['role', 'publisher'], ['role', 'refinement-coordinator', '--operation', 'refine-backlog'], ['role', 'refinement-coordinator', '--operation', 'refine-backlog-scrum']]) {
    const parts = [];
    for (let next = []; next;) {
      const r = gardener(root, [...call, ...next]); assert.strictEqual(r.status, 0, call.join(' ')); parts.push(r.json);
      const m = /--from (\d+) --of (\w+)/.exec(r.json.last || ''); next = m && ['--from', m[1], '--of', m[2]];
    }
    const count = (list, has) => list.flatMap(p => p.resources).filter(has).length, law = r => LAW.test(r.content || ''), name = call.at(-1);
    assert.strictEqual(count(parts.slice(0, 1), law), 1, `${name}: the laws in the first answer`);
    assert.strictEqual(count(parts, law), 1, `${name}: the laws once`);
    assert.strictEqual(count(parts, r => (r.content || '').includes(OWN)), 1, `${name}: the project's own rules`);
  }
});
