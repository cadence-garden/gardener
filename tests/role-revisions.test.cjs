'use strict';
// A role that pins the last released Gardener must stay usable after an update:
// when the role changes, its released revision belongs into agents/role-revisions.json.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path'), {execFileSync} = require('node:child_process');
const root = path.join(__dirname, '..'), map = 'layer/payload/layers/gardener.context-map.json';
const git = (...args) => {
  try { return execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim(); }
  catch { return null; }
};
const tag = git('describe', '--tags', '--abbrev=0', '--match', 'v*');

test('the last released Gardener revision is the current one or a listed prior one', {skip: tag ? false : 'no release tag in this checkout'}, () => {
  const released = JSON.parse(git('show', `${tag}:${map}`)).layer.definition.revision;
  const {definition, priorRevisions} = require(path.join(root, map)).layer;
  assert.ok([definition.revision, ...priorRevisions.map(p => p.revision)].includes(released),
    `add ${released} (${tag}) to agents/role-revisions.json, then run npm run build`);
});
