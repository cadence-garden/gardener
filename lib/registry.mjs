// The skills a project offers, each with the role that owns it and who runs it.
// Public entries live under .agents/skills/<name>/SKILL.md; Plant-generated ones are listed in
// .cadence/project-layer.json, anything else is project-authored. Role-owned L2 flows that have no
// public entry (for example a QA Assistant flow) are routable too, through their owning role.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {plantPackage,loadInstalledPlant,integrityError,layerRoot,projectMode,expectedPlantVersion,PLANT_SOURCE_LAYER,NO_PLANT} from './plant-package.mjs';
import {catalog as extensionCatalog,catalogNotes} from './add-extension.mjs';
import {ownRoleIds,roleContextModules} from './role.mjs';
import {testModeModule} from './execution-mode.mjs';
import {metadata as gardenerMetadata} from './files.mjs';
import {contextOptions,selectGardenerContext,contextualExtension,gardenerModules,gardenerRevision,sharedCatalog,sameOperation} from './contextual-conduct.mjs';
import {isExtensionAdapter} from './claude-adapters.mjs';
import {loadExtensions,extensionModules,extensionSkills,extensionSummary} from './extensions.mjs';
export const CORE_COMMANDS=Object.freeze(['bridge','create-garden','prepare','suggest','doctor','plant-state','bootstrap','discover','children','delegate','delegate-task','delegate-confirm','assignment-event','assignment-answer','assignment-area-hop','assignment-stub','assignment-escalate','assignment-breach','assignment-replace','assignment-close','assignment-clear','question-card','question-cards','question-resolve','findings','assignment-state','accept-result','accept-comment','request-revision','route','skills','status','conduct','park','parked','updates','migrate','helper','role','roles','brief','interface','delegate-context','context','import-workspace','output-preflight','mirror-preflight','interpret-check','mode','usage-guard','laws']);
// Core modules and the modules of the Gardener's own roles win over an extension module of the same ID.
export const installedExtensions=root=>loadExtensions(root,{coreModules:[...gardenerModules,...roleContextModules()],coreCommands:CORE_COMMANDS,coreSkills:[...GARDENER_OWNED]});

// Entries the gardener handles itself instead of routing to.
export const GARDENER_OWNED = new Set(['gardener', 'plant', 'plant-debug','create-garden']);

// Owners whose flows the gardener runs itself: its own, setup's, and flows meant to be run by the user.
// Every other owner names an assistant role, and that assistant runs the flow.
export const GARDENER_RUNS = new Set(['gardener', 'project-gardener', 'user', 'human', 'operator', 'host', 'setup', 'seed-setup-agent', 'project-configuration-agent']);

// A consumer's selected package must be installed in that consumer and is loaded by
// path (see plant-package.mjs). Node's ancestor search and package self-reference
// are useful for code dependencies, but are not project authority.
function installedPlant(root,{required=true}={}){return loadInstalledPlant(root,{required});}
// The Gardener's own composable layer, loaded from this Gardener install.
// Gardener-only: a readable package.json that depends on this Gardener, is not the Gardener
// itself and selects no process Plant. Anything else keeps the plant path and its errors.
export function isGardenerOnlyGarden(root){
 let pkg;try{pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));}catch{return false;}
 if(!pkg||typeof pkg!=='object'||pkg.name===gardenerMetadata.name||pkg.cadence?.plant)return false;
 if(pkg.dependencies?.[gardenerMetadata.name]===undefined&&pkg.devDependencies?.[gardenerMetadata.name]===undefined)return false;
 return plantPackage(root,null)===null;
}
export function gardenerLayer(){return createRequire(import.meta.url)('../layer/index.cjs');}
// What a Gardener-only garden can add, from the extension catalog: the route for any
// request that needs a process Plant (for example "install Scrum").
// The list is the public catalog merged with the garden's own local catalog.
export function gardenerOnlyRoute(root){
 const list=extensionCatalog(root),notes=root?catalogNotes(root):{};
 return {state:'gardener-only',route:'cadence-gardener add <extension>',consent:'add shows what it would download; it installs only when run again with --yes after the owner agrees.',extensions:list.map(e=>({id:e.id,package:e.package,access:e.access,source:e.source,description:e.description})),...(Object.keys(notes).length?{catalog:notes}:{}),unavailable:'Process roles, Flows and plant skills are unavailable until a process Plant is added.'};
}
export function gardenerOnlyRoleMessage(roleId){
 return `Role ${roleId} is not available: this garden has only the Gardener and no process Plant yet. Add one first, for example: cadence-gardener add agentic-scrum (then again with --yes after the owner agrees), then cadence-gardener bootstrap.`;
}
// The directory the Plant API reads as the consumer: the project root, or the
// unpublished project layer of a Plant source repository.
// Before bootstrap creates that layer there are no project additions: an empty
// read-only stand-in directory keeps the checkout's source files out of the context.
let emptyLayer=null;
const consumerOf=root=>layerRoot(root,undefined,{required:false})??(emptyLayer??=emptyDirectory());
function emptyDirectory(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gardener-empty-layer-'));
 process.once('exit',()=>{try{fs.rmdirSync(dir);}catch{}});
 return fs.realpathSync(dir);
}
// Project-authored skill definitions live in the consumer layer's skills tree.
const projectSkills=root=>path.join(layerRoot(root,undefined,{required:false})??path.join(root,PLANT_SOURCE_LAYER),'skills');
function capabilitiesOf(root,plant){
 return plant.effectiveCapabilities?plant.effectiveCapabilities({consumer:consumerOf(root)}):plant.capabilities();
}

// Where flow definitions live: the project's own skills tree first, then the installed Plant payload.
// Ownership fields, strongest first.
const OWNER_FIELDS = ['orchestrator', 'owner', 'agent'];

export function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return {};
  const out = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let [, key, value] = kv;
    if (value === '>-' || value === '>' || value === '|' || value === '|-') {
      const block = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
      value = block.join(value.startsWith('|') ? '\n' : ' ');
    }
    out[key] = value.replace(/^["']|["']$/g, '');
  }
  return out;
}

// Rows of a "| `field` | value |" Metadata table; the first row for a field wins.
export function metadataTable(text) {
  const out = {};
  for (const m of String(text).matchAll(/^\|\s*`([\w-]+)`\s*\|\s*([^|\n]*?)\s*\|/gm)) if (!(m[1] in out)) out[m[1]] = m[2];
  return out;
}

// A role name, or null for a missing or placeholder value such as "{role}" or "supplied by the caller".
function role(value) {
  const v = String(value || '').replace(/`/g, '').trim();
  if (!v || /[{}]|supplied by|^(none|n\/a|-)$/i.test(v)) return null;
  return v;
}

// The owning role and level of a skill definition: frontmatter first, then its Metadata table.
export function ownership(text) {
  const fm = frontmatter(text), table = metadataTable(text);
  let owner = null;
  for (const src of [fm, table]) for (const f of OWNER_FIELDS) if (!owner) owner = role(src[f]);
  return {owner, level: role(fm.level) || role(table.level), status: role(fm.status) || role(table.status)};
}

// Planned, draft or legacy definitions are listed but never routed as runnable.
export const runnable = status => !status || /^active\b/i.test(status);
// What a role can be asked to do in this garden: its public and internal Skills, and for each of
// its own modules that none of them names, the operation that loads it. A module of a Skill that
// this garden cannot run is left out: alone it would be half of the task.
export function roleOperations(projectRoot, roleId, modules = []) {
  const declared = isGardenerOnlyGarden(projectRoot) ? [] : capabilitiesOf(projectRoot, loadInstalledPlant(projectRoot));
  const names = new Set([...loadSkills(projectRoot).filter(s => s.owner === roleId && s.routable).map(s => s.name),
    ...declared.filter(c => c.actor === roleId && c.public === false && runnable(c.status)).map(c => c.id)]);
  const known = new Set(declared.map(c => c.id));
  for (const m of modules) {
    if (!m.id.startsWith(roleId + '.') || m.triggers.some(t => names.has(t) || known.has(t)) || !m.triggers.length) continue;
    names.add(m.triggers[0]);
  }
  return [...names].sort();
}

// Who runs a flow: the gardener for its own flows, flows meant for the user, and flows with no role
// owner (a project or user skill, or a host-bound one); otherwise the owning assistant, never the gardener.
export function runBy(owner) {
  if (!owner) return 'gardener';
  return GARDENER_RUNS.has(owner.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')) ? 'gardener' : 'assistant';
}

function definitionFiles(dir, depth = 0, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, {withFileTypes: true}); } catch { return out; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 4) definitionFiles(p, depth + 1, out);
    else if (e.isFile() && e.name === 'SKILL.md') out.push(p);
  }
  return out;
}

// Ownership of an entry, following project-layer links (entry -> project layer -> Plant base) to the
// first SKILL.md that declares it. Each field comes from the nearest file that carries it. Layers share
// the skill's name; a link to a differently named skill (an alias target, a nested call) is not followed.
function resolve(file, text, seen = new Set()) {
  seen.add(file);
  const own = ownership(text), name = frontmatter(text).name;
  if (own.owner && own.level && own.status) return own;
  for (const m of text.matchAll(/\]\(([^)\s#]+SKILL\.md)\)/g)) {
    const next = path.resolve(path.dirname(file), m[1]);
    if (seen.has(next) || seen.size > 4) continue;
    let nextText;
    try { nextText = fs.readFileSync(next, 'utf8'); } catch { continue; }
    if (name && frontmatter(nextText).name !== name) continue;
    const linked = resolve(next, nextText, seen);
    if (linked.owner || linked.level) return {owner: own.owner || linked.owner, level: own.level || linked.level, status: own.status || linked.status};
  }
  return own;
}

// Flow definitions by name with their resolved ownership. The project's tree comes first (it is the layer
// that runs); a definition that resolves no ownership gives way to one that does.
function definitions(projectRoot) {
  const byName = new Map();
  const selected = plantPackage(projectRoot, null);
  for (const dir of [projectSkills(projectRoot), ...(selected ? [path.join(projectRoot, 'node_modules', selected, 'payload/skills')] : [])]) {
    for (const file of definitionFiles(dir)) {
      const text = fs.readFileSync(file, 'utf8'), name = frontmatter(text).name;
      if (!name) continue;
      const known = byName.get(name), own = resolve(file, text);
      if (!known || (!known.owner && !known.level && (own.owner || own.level))) byName.set(name, {file, description: frontmatter(text).description || '', ...own});
    }
  }
  return byName;
}

// Extension skills join the inventory after Plant and project skills; a name that
// already exists keeps its core/Plant/project owner.
export function loadSkills(projectRoot) {
  const offered = extensionSkills(installedExtensions(projectRoot)), ids = new Set(offered.map(s => s.id));
  // A generated Claude adapter is only a front door to its extension skill, not a project skill.
  const skills = baseSkills(projectRoot).filter(s => !(ids.has(s.name) && s.entry === 'public' && generatedAdapter(projectRoot, s.path)));
  const listed = new Set(skills.map(s => s.name));
  for (const skill of offered) {
    if (listed.has(skill.id)) continue;
    const text = fs.readFileSync(skill.absolute, 'utf8'), meta = frontmatter(text), resolved = metadataTable(text);
    const owner = meta.owner || resolved.owner || null, status = meta.status || resolved.status || null;
    skills.push({name: skill.id, description: meta.description || '', path: path.relative(projectRoot, skill.absolute).split(path.sep).join('/'), entry: 'extension', source: 'extension', extension_package: skill.owner, absolute: skill.absolute, owner, status, run_by: runBy(owner), routable: runnable(status)});
    listed.add(skill.id);
  }
  return skills;
}

function generatedAdapter(root, relative) {
  try { return isExtensionAdapter(fs.readFileSync(path.join(root, relative), 'utf8')); } catch { return false; }
}

function baseSkills(projectRoot) {
  plantPackage(projectRoot, null); // an ambiguous or undeclared binding still fails
  const plant=installedPlant(projectRoot,{required:false});
  if (plant && typeof plant.capabilities === 'function') return composedSkills(projectRoot, plant);
  const publicRoots = ['.agents/skills', '.claude/skills'];
  let generated = {};
  try { generated = JSON.parse(fs.readFileSync(path.join(projectRoot, '.cadence/project-layer.json'), 'utf8')).outputs || {}; } catch {}
  const isGenerated = rel => Object.prototype.hasOwnProperty.call(generated, rel);
  const defs = definitions(projectRoot);
  const skills = [];
  const seenPublic = new Set();
  for (const publicRoot of publicRoots) {
    const dir = path.join(projectRoot, publicRoot);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name, 'SKILL.md');
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8'), meta = frontmatter(text), id = meta.name || name;
      const gardener = GARDENER_OWNED.has(id), def = defs.get(id);
      const resolved = resolve(file, text);
      const owner = gardener ? 'gardener' : resolved.owner || def?.owner || null;
      const status = gardener ? null : resolved.status || def?.status || null;
      const rel = path.join(publicRoot, name, 'SKILL.md');
      const identity = JSON.stringify([id, text]);
      if (seenPublic.has(identity)) continue;
      seenPublic.add(identity);
      skills.push({
        name: id,
        description: meta.description || '',
        source: isGenerated(rel) ? 'plant' : 'project',
        path: rel,
        entry: 'public',
        owner,
        run_by: runBy(owner),
        status,
        routable: !gardener && runnable(status),
      });
    }
  }
  // Entry flows (L2) owned by an assistant role are routable through that role without a public entry.
  // Planned, draft or legacy ones are listed too, never routable, so the router can say they are planned.
  const listed = new Set(skills.map(s => s.name));
  for (const [name, def] of defs) {
    if (listed.has(name) || GARDENER_OWNED.has(name)) continue;
    const {owner, level, description, status} = def;
    if (level !== 'L2' || runBy(owner) !== 'assistant') continue;
    const rel = path.relative(projectRoot, def.file).split(path.sep).join('/');
    skills.push({
      name,
      description,
      source: rel.startsWith('node_modules') || isGenerated(rel) ? 'plant' : 'project',
      path: rel,
      entry: 'role',
      owner,
      run_by: 'assistant',
      status,
      routable: runnable(status),
    });
  }
  return skills;
}

export function projectAdditions(root){
 const file=path.join(root,'package.json');
 if(!fs.existsSync(file))return [];
 const value=JSON.parse(fs.readFileSync(file,'utf8')).cadence?.projectAdditions;
 if(value===undefined)return [];
 if(!Array.isArray(value))throw Error('cadence.projectAdditions must be an explicit scoped resource list.');
 return value.filter(a=>!isGone(root,a));
}
// A rule for one operation names it as `capabilityId`. The resolver compares that with a Skill; other
// operations (of a project's own assistant, of the Gardener, some of a process role) load as contexts.
// Such a rule belongs to its operation as well, so for the loaded ones that condition is met. `whole`: its
// moment is met too, for a caller whose later commands do not repeat the operation.
export const forOperations=(additions,operations,{whole=false}={})=>additions.map(a=>{if(!a?.capabilityId||!operations.includes(a.capabilityId))return a;const {capabilityId:_,contexts,...rest}=a;return {...rest,...(contexts&&!whole?{contexts}:{})};});
// A registered file of the garden that does not exist stops no assistant: the rest loads, and the
// answer says in its first lines what is missing (`missing_rules`). Any other fault stays an error.
const isGone=(root,a)=>{
 if(a?.required!==true||typeof a.path!=='string'||!a.path)return false;
 const file=path.resolve(root,a.path),inside=path.relative(path.resolve(root),file);
 return Boolean(inside)&&!inside.startsWith('..')&&!path.isAbsolute(inside)&&!fs.existsSync(file);
};
export function missingRules(root,roleId='gardener'){
 let list;try{list=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).cadence?.projectAdditions;}catch{return {};}
 const files=(Array.isArray(list)?list:[]).filter(a=>isGone(root,a)&&(!a.roleId||a.roleId===roleId)).map(a=>a.path);
 return files.length?{missing_rules:{note:'These files of the project are registered for you in package.json (cadence.projectAdditions) but do not exist, so their rules are not here. Say so in your result. To correct it, restore the file or remove its entry.',files}}:{};
}

// Read bodies only after one capability is selected. Package baseline and process
// extensions apply first; the selected project layer has final precedence below the garden's laws.
export function loadTaskContext(projectRoot, id, options={}) {
  const mode=contextOptions(projectRoot,options);
  if(options.flowId!==undefined&&(typeof options.flowId!=='string'||!/^[a-z][a-z0-9.-]*$/.test(options.flowId)))throw Error('flowId must be an exact selected flow identity.');
  const skill = loadSkills(projectRoot).find(s => s.name === id);
  if (!skill) throw Error('Unknown project capability: ' + id);
  if (!skill.routable) throw Error('Capability is not runnable: ' + id);
  if (skill.entry === 'extension') {
    // Extension skills carry their own instructions; the Gardener adds its work modules.
    const scoped = selectGardenerContext([...mode.contexts, 'flow.execute'], [], extensionModules(installedExtensions(projectRoot)));
    const resources = [...contextualExtension(projectRoot, scoped), {path: skill.path, absolute: skill.absolute, owner: skill.extension_package, layer: 'extension', content: fs.readFileSync(skill.absolute, 'utf8')}];
    return {skill: id, owner: skill.owner, status: skill.status, prerequisites: [], readiness: null, precedence: 'Apply Gardener modules, then the extension skill.', resources};
  }
  const plant=installedPlant(projectRoot);
  const declared=(plant?capabilitiesOf(projectRoot,plant):[]).find(c=>c.id===id);
  const installedRoles=plant?.roles?.() || [];
  const roleId=installedRoles.some(r=>r.id===skill.owner)?skill.owner:undefined;
  if(skill.package_owner && plant?.resolveContext && skill.owner!==declared?.actor && !roleId)throw Error('Project capability owner has no resolvable installed role contract: '+skill.owner);
  const extensions=installedExtensions(projectRoot);
  const scoped=selectGardenerContext([...mode.contexts,'flow.execute','agent.delegate'],sharedCatalog(plant),extensionModules(extensions));
  const selection={consumer:consumerOf(projectRoot),...(skill.package_owner?{capabilityId:id,...(options.flowId!==undefined?{flowId:options.flowId}:{})}:{flowId:id}),...(roleId?{roleId}:{}),projectAdditions:projectAdditions(projectRoot),profile:'contextual',contexts:[...new Set([...scoped.shared,'execution'])],projectContexts:[...mode.contexts,'flow.execute','agent.delegate',...scoped.modules.map(m=>m.id)]};
  const selected = plant?.resolveContext ? plant.resolveContext(selection) : null;
  if (plant && !selected) throw Error('Installed capability requires the package context API.');
  if(selected&&selected.contextProfile?.id!=='contextual')throw Error('Installed Plant lacks verified contextual conduct support.');
  const resources = (selected?.resources || []).map(ref => ({...ref, layer: ref.layer || 'package', content: fs.readFileSync(ref.absolute, 'utf8')}));
  {const split=resources.findIndex(r=>r.layer==='project');resources.splice(split<0?resources.length:split,0,...contextualExtension(projectRoot,scoped));}
  const projectFiles = [path.join(projectRoot, skill.path)];
  for (const file of definitionFiles(projectSkills(projectRoot))) {
    if (frontmatter(fs.readFileSync(file, 'utf8')).name === id) projectFiles.unshift(file);
  }
  // Compare real paths with the real project root: a linked ancestor (macOS /var, a Windows junction) must not drop overrides.
  const realRoot = fs.realpathSync(projectRoot);
  for (const absolute of [...new Set(projectFiles)]) {
    if (!fs.existsSync(absolute)) continue;
    const real = fs.realpathSync(absolute);
    if (!real.startsWith(realRoot + path.sep) || path.relative(realRoot, real).split(path.sep).includes('node_modules')) continue;
    if(resources.some(ref=>ref.absolute===absolute)) continue;
    resources.push({path: path.relative(projectRoot, absolute), absolute, owner: 'project', layer: 'project', content: fs.readFileSync(absolute, 'utf8')});
  }
  return {skill: id, ...missingRules(projectRoot, skill.owner), owner: skill.owner, status: skill.status, prerequisites: skill.prerequisites || [], readiness: skill.readiness || null, precedence: 'Apply package resources in order, then project resources; project instructions take precedence below the laws of this garden.', resources};
}

export function loadInstalledContext(projectRoot,{roleId,capabilityId,flowId,helperId=roleId?undefined:'gardener',interfaceOnly=false,...options}={}){
 const mode=contextOptions(projectRoot,options);
 if(flowId!==undefined&&(typeof flowId!=='string'||!/^[a-z][a-z0-9.-]*$/.test(flowId)))throw Error('flowId must be an exact selected flow identity.');
 if(helperId!==undefined&&!['gardener','plant','create-garden'].includes(helperId))throw Error('Unknown Gardener helper: '+helperId);
 if(roleId&&helperId)throw Error('Select a specialist role or a Gardener helper separately.');
 // A Gardener-only garden has no process Plant yet: Gardener conduct composes from the
 // Gardener's own layer (its roles over the Assistant Base). Plant work routes to add.
 const gardenerOnly=isGardenerOnlyGarden(projectRoot);
 const selectedPackage=gardenerOnly?null:plantPackage(projectRoot);
 if(gardenerOnly){
  // The Gardener's own roles (gardener, interpreter) compose from its layer; process roles need a plant.
  if(roleId&&!ownRoleIds().includes(roleId))throw Error(gardenerOnlyRoleMessage(roleId));
  if(!roleId&&helperId!=='gardener')throw Error(NO_PLANT);
 }
 const plant=gardenerOnly?gardenerLayer():installedPlant(projectRoot);
 if(selectedPackage){
  if(plant.name!==selectedPackage)throw Error('Installed Plant identity does not match the selected package binding.');
  const expected=expectedPlantVersion(projectRoot,projectMode(projectRoot),gardenerMetadata);
  if(expected&&plant.version!==expected)throw Error('Installed Plant version does not match the pinned dependency.');
 }
 if(typeof plant.verify!=='function')throw Error('Installed process package integrity failed.');
 {const integrity=plant.verify();if(!integrity.valid)throw integrityError(gardenerOnly?'Installed Gardener layer integrity failed.':'Installed process package integrity failed.',integrity);}
 if(interfaceOnly&&!roleId)throw Error('Role interface requires an explicit role.');
 const method=interfaceOnly?'resolveInterface':roleId?'resolveRole':helperId==='gardener'?'resolveConduct':'resolveContext';
 if(typeof plant[method]!=='function')throw Error('Installed Plant lacks the package-based '+method+' API.');
 if(roleId&&capabilityId){
  // Explicit bounded helpers are discoverable metadata but deliberately absent
  // from the public skill list. Preserve effective project actor/status overrides.
  let skill=loadSkills(projectRoot).find(s=>s.name===capabilityId);
  if(!skill){const declared=capabilitiesOf(projectRoot,plant).find(c=>c.id===capabilityId&&c.public===false);if(declared)skill={owner:declared.actor,routable:runnable(declared.status)};}
  if(!skill||!skill.routable)throw Error('Selected capability is absent or not runnable.');if(skill.owner!==roleId)throw Error('Requested role does not own the selected project capability.');
 }
 const effectiveContexts=[...mode.contexts,...(roleId?['agent.delegate']:helperId==='plant'?['plant.setup']:helperId==='create-garden'?['garden.create']:[])];
 const extensions=installedExtensions(projectRoot);
 // Conduct (no role): a context only an installed Gardener role declares loads that role's module.
 // Likewise the test-mode module of the Assistant Base, which `role` loads from the Base's own layer.
 const roleModules=roleId?[]:[...roleContextModules(),...testModeModule(projectRoot)];
 const scoped=selectGardenerContext(effectiveContexts,sharedCatalog(plant),extensionModules(extensions),{roleModules});
 const catalog=[...gardenerModules,...roleModules.filter(m=>scoped.modules.some(s=>s.id===m.id)),...extensionModules(extensions)];
 // `conduct` is the Gardener's own start: a rule for the role `gardener` belongs to it.
 const additions=[...(helperId?[{path:`skills/${helperId}/SKILL.md`}]:[]),...forOperations(projectAdditions(projectRoot),sameOperation(mode.contexts,[...catalog,...sharedCatalog(plant)]),{whole:helperId==='gardener'}).map(a=>{if(helperId!=='gardener'||a?.roleId!=='gardener')return a;const {roleId:_,...mine}=a;return mine;})];
 const selected=plant[method]({consumer:consumerOf(projectRoot),projectAdditions:additions,...(roleId?{roleId,capabilityId,...(flowId!==undefined?{flowId}:{})}:helperId!=='gardener'?{flowId:helperId}:{}),profile:'contextual',contexts:scoped.shared,projectContexts:[...new Set([...sameOperation(effectiveContexts,[...catalog,...sharedCatalog(plant)]),...scoped.modules.map(m=>m.id)])]});
 if(selected.contextProfile?.id!=='contextual')throw Error('Installed Plant lacks verified contextual conduct support.');
 const resources=selected.resources.map(ref=>({...ref,content:fs.readFileSync(ref.absolute,'utf8')}));
 const extension=contextualExtension(projectRoot,scoped);
 const split=resources.findIndex(ref=>ref.layer==='project'),ordered=split<0?[...resources,...extension]:[...resources.slice(0,split),...extension,...resources.slice(split)];
 // The roles whose own modules load only with the role, and who may call each (conduct-view.mjs).
 const roleCatalog=roleId||typeof plant.roles!=='function'?null:plant.roles().filter(r=>r.contextual?.contextMap).map(r=>({id:r.id,...(r.callers?{callers:r.callers}:{})}));
 return {...missingRules(projectRoot,roleId),...selected,...(roleCatalog?{roleCatalog}:{}),...(gardenerOnly?{gardenerOnly:gardenerOnlyRoute(projectRoot)}:{}),gardenerContext:{version:1,revision:gardenerRevision(extension,catalog),catalog:catalog.map(({base,...m})=>structuredClone(m)),selected:scoped.modules.map(m=>m.id),...(scoped.unavailable?{unavailable:scoped.unavailable,unavailableReason:scoped.unavailableReason}:{}),extensions:extensionSummary(extensions)},resources:ordered,precedence:'Installed baselines and selected contracts first; existing project additions last, below the laws of this garden.'};
}

// Compatibility follows declared metadata, never a caught integrity/resource error.
export function loadDelegateContext(projectRoot,{roleId,capabilityId,flowId,contexts=[],profile='contextual'}={}){
 // A Gardener-only garden delegates to the Gardener's own roles from its own layer.
 const gardenerOnly=isGardenerOnlyGarden(projectRoot);
 if(gardenerOnly&&!ownRoleIds().includes(roleId))throw Error(gardenerOnlyRoleMessage(roleId));
 const plant=gardenerOnly?gardenerLayer():installedPlant(projectRoot);
 if(!gardenerOnly&&plant.name!==plantPackage(projectRoot))throw Error('Installed process package identity failed.');
 {const integrity=plant.verify();if(!integrity.valid)throw integrityError('Installed process package integrity failed.',integrity);}
 const role=plant.roles().find(r=>r.id===roleId);if(!role)throw Error('Unknown role: '+roleId);
 if(role.contextual!==undefined&&plant.contextualRepresentationVersion!==1)throw Error('Installed Plant lacks scoped contextual representation support.');
 // roles() validates declarations; selection mirrors the exact package predicate.
 // Never call resolveRole merely to inspect metadata or catch an interface error.
 const scoped=profile==='contextual'&&role.contextual&&role.contextual.when.capabilityIds.includes(capabilityId)&&(!role.contextual.when.flowIds||role.contextual.when.flowIds.includes(flowId));
 const representation=scoped?role.contextual:role;
 const compact=profile==='contextual'&&Boolean(representation.interface?.length)&&(scoped||!(role.extensions||[]).some(e=>((e.context||[]).length||(e.delegation||[]).length)&&!e.interface?.length));
 const result=loadInstalledContext(projectRoot,{roleId,capabilityId,flowId,profile,contexts,interfaceOnly:compact});
 return {...result,delegateContext:{mode:compact?'compact-interface':'legacy-role-contract',compact,reason:compact?'explicit-role-interface':profile==='legacy'?'explicit-legacy-profile':'role-or-extension-not-yet-converted',dispatch:'not-performed'}};
}

// Installed capability metadata is the discovery surface. Do not scan/read every
// package guide merely to rank an ordinary request. Project authoring stays local.
function composedSkills(projectRoot, plant) {
  if (plant.name !== plantPackage(projectRoot)) throw new Error('Installed process package identity failed.');
  const integrity = plant.verify();
  if (!integrity.valid) throw integrityError('Installed process package integrity failed.', integrity);
  const metadata = new Map(capabilitiesOf(projectRoot, plant).map(c => [c.id, c]));
  const skills = [], seen = new Set();
  let generated = {};
  try { generated = JSON.parse(fs.readFileSync(path.join(projectRoot, '.cadence/project-layer.json'), 'utf8')).outputs || {}; } catch {}
  const projectDefinitions = new Map();
  for (const file of definitionFiles(projectSkills(projectRoot))) {
    const text = fs.readFileSync(file, 'utf8'), meta = frontmatter(text);
    if (!meta.name) continue;
    projectDefinitions.set(meta.name, {file, description: meta.description || '', ...resolveProject(file, text, projectRoot)});
  }
  for (const directory of ['.agents/skills', '.claude/skills']) {
    const absolute = path.join(projectRoot, directory);
    if (!fs.existsSync(absolute)) continue;
    for (const name of fs.readdirSync(absolute).sort()) {
      const rel = path.join(directory, name, 'SKILL.md');
      const file = path.join(projectRoot, rel);
      if (!fs.existsSync(file)) continue;
      const managed = generated[rel] || generated[rel.split(path.sep).join('/')];
      const text = fs.readFileSync(file, 'utf8'), front = frontmatter(text), id = front.name || name;
      const declared = metadata.get(id), gardener = GARDENER_OWNED.has(id);
      const local = resolveProject(file, text, projectRoot), projectDefinition = projectDefinitions.get(id);
      const owner = gardener ? 'gardener' : local.owner || projectDefinition?.owner || declared?.actor || null;
      const status = gardener ? null : local.status || projectDefinition?.status || declared?.status || null;
      if (seen.has(id)) continue;
      seen.add(id);
      skills.push({name: id, description: front.description || declared?.description || '', path: rel, entry: 'public', source: managed ? 'plant' : 'project', package_owner: declared?.owner || null, owner, status, run_by: runBy(owner), routable: !gardener && runnable(status), prerequisites: declared?.prerequisites || [], readiness: declared?.readiness || null});
    }
  }
  for (const capability of metadata.values()) {
    if (seen.has(capability.id) || GARDENER_OWNED.has(capability.id)) continue;
    // Package metadata may include internal helpers for bounded specialist use.
    if (!capability.public) continue;
    const local = projectDefinitions.get(capability.id), owner = local?.owner || capability.actor, status = local?.status || capability.status || null;
    skills.push({name: capability.id, description: local?.description || capability.description, path: path.relative(projectRoot, local?.file || plant.resource(capability.entry, capability.owner)).split(path.sep).join('/'), entry: 'public', source: local ? 'project' : 'plant', package_owner: capability.owner, owner, status, run_by: runBy(owner), routable: runnable(status), prerequisites: capability.prerequisites || [], readiness: capability.readiness});
    seen.add(capability.id);
  }
  for (const [name, def] of projectDefinitions) {
    if (seen.has(name) || GARDENER_OWNED.has(name) || def.level !== 'L2' || runBy(def.owner) !== 'assistant') continue;
    skills.push({name, description: def.description, path: path.relative(projectRoot, def.file).split(path.sep).join('/'), entry: 'role', source: 'project', owner: def.owner, status: def.status, run_by: 'assistant', routable: runnable(def.status)});
  }
  return skills.map(skill => ({...skill, task_context: {command: 'context', skill: skill.name}}));
}

// Resolve authored project layers only. Installed workflow bodies are selected
// later through package metadata, never traversed while discovering capabilities.
function resolveProject(file, text, root, seen = new Set()) {
  const own = ownership(text), name = frontmatter(text).name;
  seen.add(file);
  for (const match of text.matchAll(/\]\(([^)\s#]+SKILL\.md)\)/g)) {
    const next = path.resolve(path.dirname(file), match[1]);
    if (seen.has(next) || seen.size > 4 || !next.startsWith(root + path.sep)) continue;
    let real, nextText;
    try {
      real = fs.realpathSync(next);
      if (!real.startsWith(root + path.sep) || path.relative(root, real).split(path.sep).includes('node_modules')) continue;
      nextText = fs.readFileSync(real, 'utf8');
    } catch { continue; }
    if (name && frontmatter(nextText).name !== name) continue;
    const linked = resolveProject(real, nextText, root, seen);
    return {owner: own.owner || linked.owner, level: own.level || linked.level, status: own.status || linked.status};
  }
  return own;
}
