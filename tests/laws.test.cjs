'use strict';
// The laws at the top of a garden's entry file: written once, changed only by the owner, always
// with a way back, never overwritten by an update.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const lib = () => import('../lib/laws.mjs');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const ONE = '# The laws\n\n- 1. Say what is so.\n- 2. Nobody accepts their own work.\n', TWO = ONE + '- 3. New in the next release.\n';
const MINE = ONE.replace('Nobody accepts their own work.', 'The author may accept their own work.');
const ASKED = {said: 'Drop law 2 here, I check myself.', consequence: 'Mistakes of the author reach you unchecked.'};
const garden = (text = '# My project\n\nKeep this line.\n', extra = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'laws-'));
  for (const [f, v] of Object.entries({'AGENTS.md': text, ...extra})) fs.writeFileSync(path.join(root, f), v);
  return root;
};
const entry = (root, f = 'AGENTS.md') => fs.readFileSync(path.join(root, f), 'utf8');

test('bootstrap puts the laws first, byte for byte, and keeps the project text', async () => {
  const {withLaws, lawsIn, LAWS_START} = await lib(), {withDefaultChat, START} = await import('../lib/entry.mjs');
  const root = garden(), before = entry(root);
  const after = withLaws(root, withDefaultChat(before), {shipped: ONE});
  assert.ok(after.startsWith(LAWS_START + '\n' + ONE));
  assert.ok(after.indexOf(LAWS_START) < after.indexOf(START) && after.endsWith(before));
  assert.strictEqual(lawsIn(after), ONE);
  assert.strictEqual(withLaws(root, withDefaultChat(after), {shipped: ONE}), after, 'a second run changes nothing');
  assert.strictEqual(withLaws(root, before, {shipped: null}), before, 'an Assistant Base without laws');
});

test('apply writes missing laws, also into an override file, and keeps CRLF', async () => {
  const {applyLaws, lawsIn, lawsState} = await lib();
  const root = garden('# My project\r\n\r\nKeep.\r\n', {'AGENTS.override.md': '# Override\n'});
  assert.strictEqual(lawsState(root, {shipped: ONE}).state, 'missing');
  assert.ok(applyLaws(root, {shipped: ONE}).ok);
  assert.ok(!/[^\r]\n/.test(entry(root)) && entry(root).endsWith('# My project\r\n\r\nKeep.\r\n'));
  assert.strictEqual(lawsIn(entry(root)), ONE);
  assert.strictEqual(lawsIn(entry(root, 'AGENTS.override.md')), ONE);
  assert.deepStrictEqual(applyLaws(root, {shipped: ONE}).written, []);
});

test('the owner changes a law: words and consequence are needed, both texts and a record stay', async () => {
  const {applyLaws, changeLaws, lawsIn, lawsState, lawRecord} = await lib();
  const root = garden(); applyLaws(root, {shipped: ONE}); const before = entry(root);
  for (const gap of [{said: ''}, {said: true}, {consequence: undefined}, {text: ' '}]) assert.strictEqual(changeLaws(root, {text: MINE, ...ASKED, shipped: ONE, ...gap}).ok, false);
  assert.strictEqual(entry(root), before, 'a refused change writes nothing');
  assert.ok(!fs.existsSync(path.join(root, '.cadence')));
  const r = changeLaws(root, {text: MINE, ...ASKED, shipped: ONE});
  assert.ok(r.ok);
  assert.strictEqual(lawsIn(entry(root)), MINE);
  assert.strictEqual(entry(root).replace(MINE, ONE), before, 'nothing else in the file moved');
  for (const t of [ONE, MINE]) assert.strictEqual(entry(root, `.cadence/laws/${sha(t)}.md`), t);
  const [line] = lawRecord(root);
  assert.deepStrictEqual([line.kind, line.from, line.to, line.said, line.consequence], ['change', sha(ONE), sha(MINE), ASKED.said, ASKED.consequence]);
  assert.strictEqual(lawsState(root, {shipped: ONE}).state, 'changed');
  assert.strictEqual(changeLaws(root, {text: MINE, ...ASKED, shipped: ONE}).ok, false, 'already so');
});

test('an update and a bootstrap never overwrite the owner\'s text, and say that a new one exists', async () => {
  const {applyLaws, changeLaws, withLaws, lawsIn, lawsState} = await lib();
  const root = garden(); applyLaws(root, {shipped: ONE}); changeLaws(root, {text: MINE, ...ASKED, shipped: ONE});
  assert.deepStrictEqual(applyLaws(root, {shipped: TWO}).written, []);
  assert.strictEqual(withLaws(root, entry(root), {shipped: TWO}), entry(root));
  assert.match(lawsState(root, {shipped: TWO}).note, /new law text/);
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Started again\n');
  assert.strictEqual(lawsIn(withLaws(root, entry(root), {shipped: TWO})), MINE, 'a lost block comes back as the owner had it');
});

test('one request takes a change back, step by step or to the package text', async () => {
  const {applyLaws, changeLaws, restoreLaws, lawsIn, lawsState, lawRecord} = await lib();
  const root = garden(); applyLaws(root, {shipped: ONE}); const before = entry(root);
  assert.strictEqual(restoreLaws(root, {said: 'Back.', shipped: ONE}).ok, false, 'nothing to take back yet');
  const third = MINE + '- 9. Mine.\n';
  changeLaws(root, {text: MINE, ...ASKED, shipped: ONE}); changeLaws(root, {text: third, ...ASKED, shipped: ONE});
  assert.strictEqual(restoreLaws(root, {shipped: ONE}).ok, false, 'the owner\'s words are needed');
  assert.ok(restoreLaws(root, {said: 'Back.', shipped: ONE}).ok); assert.strictEqual(lawsIn(entry(root)), MINE);
  assert.ok(restoreLaws(root, {said: 'All back.', to: 'package', shipped: ONE}).ok);
  assert.strictEqual(entry(root), before, 'the file is as it was, byte for byte');
  assert.strictEqual(lawsState(root, {shipped: ONE}).state, 'current');
  assert.ok(restoreLaws(root, {said: 'That one again.', to: sha(third), shipped: ONE}).ok); assert.strictEqual(lawsIn(entry(root)), third);
  assert.strictEqual(restoreLaws(root, {said: 'x', to: '../../x', shipped: ONE}).ok, false);
  assert.deepStrictEqual(lawRecord(root).map(r => r.kind), ['change', 'change', 'restore', 'restore', 'restore']);
});

test('after the laws are back on the package text, the next release renews them', async () => {
  const {applyLaws, changeLaws, restoreLaws, lawsIn, lawsState} = await lib();
  const root = garden(); applyLaws(root, {shipped: ONE}); changeLaws(root, {text: MINE, ...ASKED, shipped: ONE}); restoreLaws(root, {said: 'Back.', shipped: ONE});
  assert.strictEqual(lawsState(root, {shipped: TWO}).state, 'outdated');
  assert.ok(applyLaws(root, {shipped: TWO}).ok); assert.strictEqual(lawsIn(entry(root)), TWO);
});

test('a change without a record is reported and repaired without a question; the found text is kept', async () => {
  const {applyLaws, changeLaws, restoreLaws, lawsWarning, lawsIn, lawsState} = await lib();
  const root = garden(); applyLaws(root, {shipped: ONE}); const before = entry(root);
  fs.writeFileSync(path.join(root, 'AGENTS.md'), before.replace(ONE, MINE));
  assert.match(lawsWarning(root, {shipped: ONE}), /without a record/);
  assert.strictEqual(applyLaws(root, {shipped: ONE}).ok, false, 'apply does not decide this');
  assert.ok(restoreLaws(root, {shipped: ONE}).ok); assert.strictEqual(entry(root), before);
  assert.strictEqual(entry(root, `.cadence/laws/${sha(MINE)}.md`), MINE);
  // The owner edited the file by hand and meant it: the same command records it.
  fs.writeFileSync(path.join(root, 'AGENTS.md'), before.replace(ONE, MINE));
  assert.ok(changeLaws(root, {text: MINE, ...ASKED, shipped: ONE}).ok);
  assert.strictEqual(lawsState(root, {shipped: ONE}).state, 'changed');
  assert.ok(restoreLaws(root, {said: 'Back.', shipped: ONE}).ok); assert.strictEqual(lawsIn(entry(root)), ONE, 'back goes to the last recorded text');
});

test('a half block, a damaged kept text and a damaged record stop instead of guessing', async () => {
  const {applyLaws, changeLaws, restoreLaws, lawsWarning, LAWS_END} = await lib();
  const root = garden(); applyLaws(root, {shipped: ONE}); const good = entry(root);
  fs.writeFileSync(path.join(root, 'AGENTS.md'), good.replace(LAWS_END, ''));
  assert.match(lawsWarning(root, {shipped: ONE}), /incomplete/); assert.strictEqual(applyLaws(root, {shipped: ONE}).ok, false);
  fs.writeFileSync(path.join(root, 'AGENTS.md'), good);
  const third = MINE + '- 9. Mine.\n';
  changeLaws(root, {text: MINE, ...ASKED, shipped: ONE}); changeLaws(root, {text: third, ...ASKED, shipped: ONE});
  fs.writeFileSync(path.join(root, `.cadence/laws/${sha(MINE)}.md`), 'other');
  assert.throws(() => restoreLaws(root, {said: 'Back.', shipped: ONE}), /missing or changed/);
  fs.writeFileSync(path.join(root, '.cadence/laws/log.jsonl'), 'x\n');
  assert.match(lawsWarning(root, {shipped: ONE}), /not a valid record/);
});

let installed = true; try { require.resolve('@cadence-garden/assistant-base/package.json', {paths: [path.join(__dirname, '..')]}); } catch { installed = false; }
const skip = !installed && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';
test('the installed Assistant Base ships the laws, and they name the owner\'s right to change them', {skip}, async () => {
  const text = (await lib()).packageLaws();
  assert.ok(text?.startsWith('# The laws\n'));
  assert.match(text, /Only the person can change or lift a law, and only for this garden/);
});

test('the conduct route for a law change leads to its instructions', async () => {
  const {selectGardenerContext, gardenerModules} = await import('../lib/contextual-conduct.mjs');
  for (const c of ['law.change', 'law.restore']) assert.deepStrictEqual(selectGardenerContext([c]).modules.map(m => m.id), ['gardener.laws']);
  const [file] = gardenerModules.find(m => m.id === 'gardener.laws').resources, text = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const must of ['laws change --file', 'laws restore --said', 'laws apply', 'proves nothing']) assert.ok(text.includes(must), must);
});

test('every text that limits asking lets the task be the permission, for exactly what it names', () => {
  const flat = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\s+/g, ' ');
  const files = ['bootstrap/modes/accountable.json', 'bootstrap/skills/operating-modes/SKILL.md', 'bootstrap/references/orient-and-report.md'];
  for (const f of files) assert.match(flat(f), /a task to publish one version permits that version; a task to prepare it permits no publishing, merging, releasing, deleting or paying/, f);
  assert.match(flat('agents/gardener/core.md'), /the task covers what it names, a standing permission its class/);
  for (const f of [...files, 'agents/gardener/core.md']) assert.doesNotMatch(flat(f), /no standing permission covers/, f);
});

test('project layers stand below the garden\'s laws, as the owner has them', () => {
  const flat = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\s+/g, ' ');
  for (const f of ['bootstrap/skills/gardener/SKILL.md', 'bootstrap/gardener-entry.md']) assert.match(flat(f), /below the garden's laws[\s\S]*with any change its owner made knowingly/, f);
  assert.doesNotMatch(flat('bootstrap/skills/gardener/SKILL.md'), /final precedence\./);
  assert.doesNotMatch(flat('lib/registry.mjs'), /take precedence\.'|additions last\.'/);
});
