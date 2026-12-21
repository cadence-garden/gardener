'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Skills as a package declares them: [ID, role, package, folder, text].
const plant = (t, list) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'task-texts-')); t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const caps = list.map(([id, actor, owner, folder, text, status = 'active']) => { const entry = `skills/${folder}/SKILL.md`, file = path.join(root, owner, entry); if (text !== null) { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); } return {id, actor, owner, entry, status}; });
  return {capabilities: () => caps, resource: (entry, owner) => { const f = path.join(root, owner, entry); if (!fs.existsSync(f)) throw Error('Missing ' + entry); return f; }};
};
const steps = async (p, id) => { const {skillIndex, taskSteps, readingOrder} = await import('../lib/task-texts.mjs'), r = taskSteps(skillIndex(p), id); return {ids: r.steps.map(s => s.id), missing: r.missing, order: readingOrder(r)}; };

test('a variant brings its base first, then the Skill that the Flow has the role carry out', async t => {
  const p = plant(t, [
    ['ship', 'dev', 'core', 'flows/ship', '# Ship\nThe owner of the next step is [review](../../rev/review/SKILL.md).\n| Dev | runs the entry Skill | [do](../../dev/do/SKILL.md) |'],
    ['ship-x', 'dev', 'x', 'flows/ship-x', 'Issue: Ship · Parent: Ship (skills/flows/ship) · Entry: Dev'],
    ['do', 'dev', 'core', 'dev/do', '# Do it'], ['review', 'rev', 'core', 'rev/review', '# Review'],
  ]);
  const r = await steps(p, 'ship-x');
  assert.deepStrictEqual([r.ids, r.missing], [['ship', 'ship-x', 'do'], []]);
  assert.match(r.order, /1\. ship: the base procedure\. 2\. ship-x: the variant of ship\. Where the two differ, the variant applies\. 3\. do: the Skill that you carry out in this task\./);
  assert.deepStrictEqual((await steps(p, 'ship')).ids, ['ship', 'do']);
  const one = await steps(p, 'do'); assert.deepStrictEqual([one.ids, one.order], [['do'], undefined], 'a task with one text stays as it is');
});

test('a base without a line in the variant is found by its ID; a Flow that writes only a title finds its Skill', async t => {
  const p = plant(t, [
    ['plan', 'dev', 'core', 'flows/plan', '# Plan\n| Dev | Receives the card; runs the entry Skill | Technical Breakdown · card |\n| Dev (inside the entry Skill) | Plans | Engineering plan |'],
    ['plan-x', 'dev', 'x', 'flows/plan-x', '# Plan for X'], ['planner', 'dev', 'core', 'dev/planner', '# Engineering plan'], ['breakdown', 'dev', 'core', 'dev/breakdown', '# Technical Breakdown'],
    ['plan-x-same', 'dev', 'x', 'dev/same', '# Same package'], ['plan-y', 'rev', 'y', 'rev/plan', '# Another role'],
  ]);
  assert.deepStrictEqual((await steps(p, 'plan-x')).ids, ['plan', 'plan-x', 'breakdown']);
  assert.deepStrictEqual((await steps(p, 'plan-y')).ids, ['plan-y'], 'the Skill of another role is no base');
});

test('a base that no package has, or that belongs to another role, is named', async t => {
  const p = plant(t, [
    ['a-x', 'dev', 'x', 'flows/a-x', 'Parent: A (skills/flows/a) · Entry: Dev'], ['b-x', 'dev', 'x', 'dev/b-x', 'comes from the base Skill `b (skills/rev/b)` and is not repeated'], ['b', 'rev', 'core', 'rev/b', '# B'],
  ]);
  assert.deepStrictEqual((await steps(p, 'a-x')).missing, [{text: 'skills/flows/a', of: 'a-x'}]);
  assert.deepStrictEqual((await steps(p, 'b-x')).missing, [{text: 'b', of: 'b-x', role: 'rev'}]);
});

test('a text that names Skills of other roles brings the files of their card forms, and no other text of those roles', async t => {
  const p = plant(t, [
    ['lead', 'po', 'core', 'po/lead', 'Send it via `refine` on `refine-card`, `own`, `later`, `bare` or `write`; then `refine` again.'],
    ['refine', 'rc', 'core', 'rc/refine', '# Refine'], ['refine-x', 'rc', 'x', 'rc/refine-x', 'Parent: Refine (skills/rc/refine)'], ['refine-old', 'rc', 'x', 'rc/refine-old', 'Parent: Refine (skills/rc/refine)', 'retired'], ['own', 'po', 'core', 'po/own', '# Own'], ['later', 'rc', 'core', 'rc/later', '# Later', 'planned'],
    ['bare', 'rc', 'core', 'rc/bare', '# No card'], ['write', 'crud', 'core', 'crud/write', '# Only for one caller'], ['unnamed', 'rc', 'core', 'rc/unnamed', '# Not named'],
  ]);
  for (const c of p.capabilities()) if (c.id !== 'bare') fs.writeFileSync(path.join(path.dirname(p.resource(c.entry, c.owner)), 'ticket.md'), 'card');
  const {skillIndex, otherForms} = await import('../lib/task-texts.mjs'), index = skillIndex(p), absolute = index.files.get('lead');
  const forms = (roleId, resources = [{absolute, content: fs.readFileSync(absolute, 'utf8')}]) => otherForms(index, {roleId, resources, closed: id => id === 'crud'});
  const form = id => path.join(path.dirname(index.files.get(id)), 'ticket.md'), both = [{skill: 'refine', absolute: form('refine')}, {skill: 'refine-x', absolute: form('refine-x'), variantOf: 'refine'}];
  assert.deepStrictEqual(forms('po'), both);
  // A text that names only the variant: its form rests on the form of the base.
  assert.deepStrictEqual(forms('po', [{absolute, content: 'Send it via `refine-x`.'}]), both);
  assert.deepStrictEqual(forms('po', []), []);
});
