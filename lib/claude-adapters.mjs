// Claude Code front doors for installed extension skills. The Plant renders adapters for
// its own capabilities and the Gardener entries; extension skills live in extension
// packages, so `bootstrap --runtimes claude` asks this module for their native entries.
// A generated adapter only points back to the Gardener; it never copies the skill body,
// and a file the consumer already owns is preserved as a conflict.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {extensionSkills} from './extensions.mjs';

export const ADAPTER_GENERATOR = 'cadence-gardener-extension-adapter-v1';
const MARK = `<!-- generator: ${ADAPTER_GENERATOR} -->`;
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const adapterPath = id => `.claude/skills/${id}/SKILL.md`;

export const isExtensionAdapter = text => String(text).includes(MARK);

function description(file) {
 const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(file, 'utf8'));
 const line = m && /^description:\s*(.+)$/m.exec(m[1]);
 const value = line ? line[1].trim().replace(/^["']|["']$/g, '') : '';
 return value && !/[\r\n]/.test(value) ? value : null;
}

export function adapterBody(skill, entry = 'AGENTS.md') {
 const summary = description(skill.absolute) || `Run the installed ${skill.id} extension task.`;
 return `---\nname: ${skill.id}\ndescription: ${JSON.stringify(summary)}\n---\n${MARK}\n\n# Extension task: ${skill.id}\n\nRead ${entry === 'AGENTS.md' ? 'the consumer AGENTS.md' : 'the project entry ' + entry} first. This task comes from the optional Gardener extension \`${skill.owner}\`. Load it only through the Gardener: run \`npm run gardener -- context ${skill.id}\` and apply the returned resources in order (Gardener modules first, then the extension skill). Check the owner and status it returns; do not run a planned task. This adapter does not enable a role or prove native dispatch.\n`;
}

// Plan (check) or write Claude adapters for every installed extension skill.
export function renderClaudeAdapters(root, loaded, {check = false, entry = 'AGENTS.md'} = {}) {
 const planned = [], unchanged = [], conflicts = [];
 for (const skill of extensionSkills(loaded)) {
  const relative = adapterPath(skill.id), absolute = path.join(root, relative), bytes = adapterBody(skill, entry);
  let existing = null;
  try { const s = fs.lstatSync(absolute); existing = s.isFile() && !s.isSymbolicLink() ? fs.readFileSync(absolute, 'utf8') : ''; } catch {}
  if (existing === bytes) unchanged.push(relative);
  else if (existing !== null) conflicts.push({path: relative, reason: 'Existing Claude skill belongs to the consumer; preserve it'});
  else planned.push({path: relative, absolute, bytes, skill: skill.id, owner: skill.owner});
 }
 const receipts = planned.map(p => ({path: p.path, fullFileSha256: hash(p.bytes), skill: p.skill, owner: p.owner, generator: ADAPTER_GENERATOR}));
 if (check || conflicts.length) return {planned: planned.map(p => p.path), created: [], unchanged, conflicts, receipts: check ? receipts : [], activated: false};
 for (const p of planned) {
  fs.mkdirSync(path.dirname(p.absolute), {recursive: true});
  fs.writeFileSync(p.absolute, p.bytes, {flag: 'wx'});
 }
 return {planned: [], created: planned.map(p => p.path), unchanged, conflicts, receipts, activated: false};
}
