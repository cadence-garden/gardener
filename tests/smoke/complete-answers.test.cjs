'use strict';
// An answer may rest only on texts that it brings, or whose command it names. This follows, for every
// role and every task that is offered, only the commands of the answers, as a helper does, and
// compares what arrives with what the definitions need: the files that the resolver selects, the
// base of a variant, the Skill that a Flow has the role carry out, the card, and other own Skills.
// CADENCE_COMPLETE=full also walks test mode, every later moment and every context of `conduct`.
// CADENCE_CHECK_ROOT checks an existing garden instead of a new one.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {execFile} = require('node:child_process');
const {skip, buildGarden, effects} = require('./support.cjs');

const given = process.env.CADENCE_CHECK_ROOT, full = process.env.CADENCE_COMPLETE === 'full', off = given ? false : skip;
let root, env, plant, caps, files;
const norm = file => path.resolve(root, file);
const at = file => import(pathToFileURL(path.join(root, 'node_modules', '@cadence-garden', 'gardener', 'lib', file)).href);
const cache = new Map();
const run = (command, mode = {}) => {
  const id = JSON.stringify([command, mode]);
  if (!cache.has(id)) cache.set(id, new Promise(end => execFile(process.execPath, [path.join(root, 'node_modules', '@cadence-garden', 'gardener', 'bin', 'cadence-gardener.mjs'), ...command.split(' ')], {cwd: root, env: {...env, ...mode}, maxBuffer: 1 << 27, windowsHide: true}, (error, stdout) => { let json; try { json = JSON.parse(stdout); } catch { json = {ok: false, error: 'no JSON: ' + stdout.slice(0, 200)}; } end({size: stdout.length, json}); })));
  return cache.get(id);
};
const COMMAND = /(?:cadence-gardener|npm run gardener --) ((?:role|conduct)\b[^\n`"()]*?)(?=[.,:]?(?:\s[A-Z(]|$|\n|, for example))/;
const command = line => COMMAND.exec(line)?.[1].trim();
const inParallel = async (list, work) => { const queue = [...list]; await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length) await work(queue.shift()); })); };

// Every text of the start (first answer and the parts that it names), and what is named for later.
async function walk(start, mode) {
  const texts = new Map(), first = await run(start, mode);
  if (first.json.ok === false) return {error: first.json.error, texts};
  for (let j = first.json, n = 0; ; n++) {
    assert.ok(n < 30, start + ' does not end');
    for (const r of j.resources || []) { const f = norm(r.path); texts.set(f, (texts.get(f) || '') + r.content); }
    // `last` first: there the next part stands alone; `first` can go on after it.
    const next = [j.last, j.first].filter(Boolean).map(l => / --from \d/.test(l) ? / run: (?:.*?)(?:cadence-gardener|npm run gardener --) (.*)$/.exec(l)?.[1] : null).find(Boolean);
    if (!next) break;
    const r = await run(next.trim(), mode); assert.strictEqual(r.json.ok, true, next + ': ' + r.json.error); assert.ok(r.size <= 24100, next + ': ' + r.size); j = r.json;
  }
  assert.ok(first.size <= 24100, start + ': ' + first.size);
  const list = first.json.by_need || [], shown = list.find(l => / --text <name>/.test(l)), names = shown ? list.slice(1).map(l => /^([a-z-]+): /.exec(l)?.[1]).filter(Boolean) : [];
  const skills = list.find(l => l.startsWith('Skills: '))?.slice(8).split(', ') || [], other = list.find(l => / --operation <name>/.test(l));
  // The example is a whole command, and the line with the place for a name is the same command.
  const form = (line, flag) => { const c = new RegExp(`(?:cadence-gardener|npm run gardener --) (role [^<]*|conduct[^<]*)--${flag} <name>([^,]*), for example: .*?(?:cadence-gardener|npm run gardener --) (.*)$`).exec(line); assert.ok(c, line); return {make: name => `${c[1]}--${flag} ${name}${c[2]}`, example: c[3]}; };
  const text = shown && form(shown, 'text'), skill = other && form(other, 'operation');
  if (text) assert.strictEqual(text.example, text.make(names[0]), start);
  if (skill) assert.strictEqual(skill.example, skill.make(skills[0]), start);
  return {first: first.json, texts, names, skills, text: n => text.make(n), skill: n => skill.make(n)};
}
const moment = async (w, name, mode) => { const out = await walk(w.text(name), mode); assert.ok(!out.error, name + ': ' + out.error); return out.texts; };

test.before(async () => {
  if (off) return;
  root = given ? path.resolve(given) : buildGarden({plant: true}); env = {...effects().env}; delete env.CADENCE_EXECUTION_MODE;
  const {loadInstalledPlant} = await at('plant-package.mjs');
  try { plant = loadInstalledPlant(root); } catch { plant = null; } // a garden with the Gardener only
  caps = plant ? plant.capabilities().filter(c => c.entry) : []; files = new Map();
  for (const c of caps) try { files.set(path.normalize(plant.resource(c.entry, c.owner)), c); } catch { /* named where it is needed */ }
});

test('K1 every offered task brings or names each text that it rests on', {skip: off}, async t => {
  const faults = [], tasks = [], moments = new Set(), report = {steps: [], split: []};
  const own = ['gardener', 'interpreter', ...((await run('roles --full')).json.project_assistants || []).filter(a => !a.problem).map(a => a.id)]; // their definitions are not in the package
  const roles = [...new Set([...own, ...(plant ? plant.roles().map(r => r.id) : [])])];
  await inParallel(roles, async role => {
    let start = 'role ' + role, w = await walk(start); const caller = /^Only ([a-z-]+) calls /.exec(w.error || '');
    if (caller) w = await walk(start += ' --caller ' + caller[1]);
    if (w.error) return faults.push(start + ': ' + w.error);
    for (const c of w.first.task_commands || []) tasks.push([role, command(c)]);
    // The command that the first answer names for a test works for every role.
    const said = command(w.first.test), x = await walk(said); if (!x.first?.test_mode) faults.push(`${said}: ${x.error || 'no text of test mode'}`);
    for (const name of w.names) { const got = await moment(w, name); if (!got.size) faults.push(`${start}: the moment ${name} brings nothing`); }
  });
  const fileOf = id => [...files].find(([, c]) => c.id === id)?.[0];
  const byPath = p => [...files].find(([, c]) => c.entry === p + '/SKILL.md')?.[0];
  await inParallel(tasks, async ([role, start]) => {
    const w = await walk(start), say = text => faults.push(`${start}: ${text}`);
    if (w.error) return say(w.error);
    const operation = / --operation ([a-z0-9.-]+)/.exec(start)[1], has = f => w.texts.has(path.normalize(f));
    (Object.keys(w.first.missing_texts || {}).length ? report.split : report.steps).push(start);
    if (w.first.missing_texts) say(JSON.stringify(w.first.missing_texts.texts));
    // What the definitions of the package select for it, at the start or at a named moment.
    let want = null; if (plant && !own.includes(role)) for (const o of [{capabilityId: operation}, {contexts: [operation]}]) try { want = plant.resolveRole({consumer: root, profile: 'contextual', roleId: role, ...o}); break; } catch { /* the other form */ }
    const late = full ? new Set() : null; if (full) for (const n of w.names) for (const f of (await moment(w, n)).keys()) late.add(f);
    for (const r of want?.resources || []) if (!/context-map\.json$/.test(r.path) && !has(r.absolute) && (full ? !late.has(path.normalize(r.absolute)) : /skills\/.*SKILL\.md$|agents\/(?!base-assistant)/.test(r.path))) say('not here: ' + r.path);
    for (const [f, content] of w.texts) {
      if (f.includes(path.sep + 'base-assistant' + path.sep) || /[\\/](core|interface)\.md$/.test(f) || !/[\\/](skills|agents)[\\/]/.test(f)) continue;
      const own = files.get(f), dir = path.dirname(f);
      // The base of a variant, and everything that the base brings when it is loaded itself.
      const line = /\bParent:[^\n]*?\((skills\/[a-z0-9/-]+)\)/.exec(content) || /base Skill\s+`[^(`]*\((skills\/[a-z0-9/-]+)\)/.exec(content);
      if (own && line) {
        const base = byPath(line[1]), c = files.get(base);
        if (!base || !has(base)) say(`${own.id} rests on ${line[1]}`);
        else { if (!w.first.procedure?.includes(`${own.id}: the variant of ${c.id}`)) say(`does not say that ${own.id} is the variant of ${c.id}`); const direct = await walk(start.replace(operation, c.id)); for (const g of direct.texts.keys()) if (!w.texts.has(g)) say(`${c.id} alone also brings ${path.basename(dir)}: ${path.relative(root, g)}`); }
      }
      // The Skill that the role carries out: the variant and its Flow say "runs" or name it as entry Skill.
      if (own && /[\\/]flows[\\/]/.test(f)) for (const m of content.matchAll(/\bRuns `([a-z0-9-]+)`|Skill: `([a-z0-9-]+)`|executor of `([a-z0-9-]+)/g)) { const id = m[1] || m[2] || m[3], c = caps.find(x => x.id === id); if (c?.actor === role && !has(fileOf(id))) say(`carries out ${id}`); }
      // Another Skill of the same role: here, or its command is named.
      const named = new Set();
      for (const m of content.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
        if (/^cadence-resource:/.test(m[1])) { const [, pkg, rest] = /^cadence-resource:([^:]+):(.+)$/.exec(m[1]); if (!fs.existsSync(path.join(root, 'node_modules', pkg, 'payload', rest))) say('no file for ' + m[1]); if (!w.first.links) say('does not explain ' + m[1]); continue; }
        if (/^[a-z-]+:/.test(m[1])) continue;
        const target = path.resolve(dir, m[1]); if (!fs.existsSync(target)) say(`${path.basename(dir)} links to a file that is not there: ${m[1]}`);
        if (files.has(target)) named.add(files.get(target));
      }
      for (const m of content.matchAll(/\((skills\/[a-z0-9/-]+)\)/g)) if (byPath(m[1])) named.add(files.get(byPath(m[1])));
      for (const c of named) if (c.actor === role && !/^planned/i.test(c.status || '') && !has(fileOf(c.id)) && !w.skills.includes(c.id)) say(`names ${c.id} and gives no command for it`);
      if (own && fs.existsSync(path.join(dir, 'ticket.md')) && !has(path.join(dir, 'ticket.md')) && !w.names.includes('ticket')) say(`does not name the card of ${own.id}`);
    }
    if (w.names.includes('ticket')) { const got = await moment(w, 'ticket'); for (const f of w.texts.keys()) if (files.has(f) && fs.existsSync(path.join(path.dirname(f), 'ticket.md')) && !got.has(path.join(path.dirname(f), 'ticket.md')) && !has(path.join(path.dirname(f), 'ticket.md'))) say('the moment `ticket` leaves out the card of ' + files.get(f).id); }
    for (const id of w.skills) moments.add(w.skill(id));
    if (full) for (const mode of [{CADENCE_EXECUTION_MODE: 'test', CADENCE_TEST_RUN: 'k1'}, 'line']) {
      const x = mode === 'line' ? await walk(start + ' --contexts execution.test') : await walk(start, mode);
      if (x.error) { say('in a test: ' + x.error); continue; }
      if (!x.first.test_mode) say('in a test without its text');
      const a = [...w.texts.keys()].sort().join(), b = [...x.texts.keys()].sort().join(); if (a !== b) say('in a test other texts');
      if (x.names.join() !== w.names.join() || x.skills.join() !== w.skills.join()) say('in a test other later moments');
    }
  });
  await inParallel(moments, async c => { const w = await walk(c); if (w.error) faults.push(c + ': ' + w.error); });
  t.diagnostic(`${roles.length} roles, ${tasks.length} tasks, ${moments.size} commands for another own Skill, ${cache.size} answers`);
  if (!given) assert.ok(tasks.length > 20, tasks.length + ' tasks');
  assert.deepStrictEqual(faults.sort(), []);
});

test('K2 `conduct` brings or names every text that it selected', {skip: off || !full && 'only with CADENCE_COMPLETE=full'}, async t => {
  const index = (await run('conduct --catalog')).json, triggers = [...new Set(JSON.stringify(index.catalog ?? index).match(/"triggers":\[[^\]]*\]/g)?.flatMap(x => JSON.parse(x.slice(11))) || [])], faults = [];
  let tried = 0;
  await inParallel([['request.receive', 'work.start'], ...triggers.map(x => [x])], async contexts => {
    const start = 'conduct --contexts ' + contexts.join(','), all = await run(start + ' --full'); if (all.json.ok === false) return; tried++;
    const w = await walk(start); if (w.error) return faults.push(start + ': ' + w.error);
    const got = new Set(w.texts.keys()); for (const n of w.names) for (const f of (await moment(w, n)).keys()) got.add(f);
    for (const n of w.names) { const direct = await run(w.text(n)); for (const f of direct.json.read_files || []) got.add(norm(f.replace(/ \(\d+ characters\)$/, ''))); }
    for (const f of w.first.read_files || []) got.add(norm(f.replace(/ \(\d+ characters\)$/, '')));
    for (const r of all.json.resources || []) if (!got.has(path.normalize(r.absolute ?? norm(r.path)))) faults.push(`${start}: not here and not named: ${r.path}`);
  });
  t.diagnostic(tried + ' contexts');
  assert.deepStrictEqual(faults.sort(), []);
});
