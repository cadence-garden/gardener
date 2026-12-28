import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const owner='@cadence-garden/gardener';
// Assistant-specific source regression guard, not tokenizer/provider accounting.
export const gardenerCoreBudget=Object.freeze({maxBytes:4096,maxResources:1});
// These are semantic operation identifiers, not a natural-language classifier.
// The conversational caller selects them from meaning in any input language.
export const gardenerModules = [
 {id:'gardener.boundary',triggers:['filesystem.inspect'],resources:['bootstrap/references/directory-boundary.md'],requires:[],shared:[]},
 {id:'gardener.orient',triggers:['request.receive','report.summary'],resources:['bootstrap/references/orient-and-report.md'],requires:[],shared:[]},
 {id:'gardener.orientation',triggers:['project.orient'],resources:['bootstrap/skills/gardener/SKILL.md'],requires:[],shared:[]},
 {id:'gardener.work',triggers:['work.start','work.resume','work.finish'],resources:['bootstrap/references/strict-execution.md','bootstrap/references/work-plan.md'],requires:['gardener.boundary'],shared:[]},
 {id:'gardener.coordination',triggers:['agent.delegate','work.accept'],resources:['bootstrap/references/coordination.md'],requires:['gardener.work'],shared:['delegation']},
 {id:'gardener.delegate',triggers:['task.delegate'],resources:['bootstrap/skills/delegate-task/SKILL.md'],requires:['gardener.coordination'],shared:[]},
 {id:'gardener.track',triggers:['task.track'],resources:['bootstrap/skills/track-delegated-task/SKILL.md'],requires:['gardener.coordination'],shared:[]},
 {id:'gardener.accept',triggers:['work.accept'],resources:['bootstrap/skills/verify-and-accept/SKILL.md'],requires:['gardener.coordination'],shared:[]},
 // The request-interpret Skill: loaded by the Interpreter role's request.interpret module.
 {id:'gardener.interpret',triggers:['request.interpret'],resources:['bootstrap/skills/request-interpret/SKILL.md'],requires:[],shared:[]},
 {id:'gardener.modes',triggers:['mode.manage'],resources:['bootstrap/skills/operating-modes/SKILL.md'],requires:[],shared:[]},
 // The usage-guard Skill: shows and changes the usage_guard setting. The guard reaches every
 // request by one line at the start of `conduct` (lib/conduct-start.mjs); the role module
 // gardener.usage-guard and this Skill come with the moment `usage`.
 {id:'gardener.usage',triggers:['usage.manage'],resources:['bootstrap/skills/usage-guard/SKILL.md'],requires:[],shared:[]},
 {id:'gardener.delivery',triggers:['delivery.coordinate'],resources:['bootstrap/references/delivery-loop.md'],requires:['gardener.orient'],shared:[]},
 {id:'gardener.correct',triggers:['behavior.correct','assistant.correct'],resources:['bootstrap/references/correct-assistant.md'],requires:['gardener.work'],shared:[]},
 {id:'gardener.project-assistant',triggers:['assistant.propose'],resources:['bootstrap/skills/gardener/custom-team.md'],requires:['gardener.work'],shared:[]},
 {id:'gardener.flow',triggers:['flow.execute'],resources:[],requires:['gardener.work'],shared:['execution']},
 {id:'gardener.consumer',triggers:['consumer.setup','artifact.design','workspace.import','journal.mirror'],resources:['bootstrap/references/consumer-operations.md'],requires:['gardener.work'],shared:[]},
 {id:'gardener.setup',triggers:['plant.setup','extension.add'],resources:['bootstrap/skills/plant/SKILL.md'],requires:['gardener.consumer'],shared:['bindings']},
 {id:'gardener.create-garden',triggers:['garden.create'],resources:['bootstrap/skills/create-garden/SKILL.md'],requires:['gardener.consumer'],shared:['bindings']},
 {id:'gardener.updates',triggers:['updates.offer','updates.apply','updates.migrate'],resources:['bootstrap/references/daily-updates.md'],requires:[],shared:[]},
];
for(const module of gardenerModules){for(const value of Object.values(module))if(Array.isArray(value))Object.freeze(value);Object.freeze(module);}
Object.freeze(gardenerModules);

// The role whose modules are the Gardener's own. The field `role` says so, not the ID: core modules begin with `gardener.` too.
export const OWN_ROLE='gardener';
// A text that an own module builds on and that `conduct` cannot load, because it belongs to a role.
const BUILDS_ON={'gardener.question-card':{module:'base-assistant.senior',context:'question.answer'}};

// Triggers that only an optional extension can serve. Without that extension they
// select nothing: the feature is unavailable, not an error.
export const extensionTriggers=Object.freeze(['run.record','telemetry.setup','telemetry.diagnose','telemetry.collect','issue.intake','assistant.author','assistant.dispatch','assistant.accept','assistant.resolve']);

// Why a context is unavailable, and what the assistant does about it: it reports the
// capability as not installed and never hands the work to a role that is not installed.
export const unavailableReason=context=>'no installed extension serves '+context+'; report this capability as unavailable to the requester; do not hand the work to a role that is not installed';

// roleModules: modules of the Gardener's own roles (agents/<id>/context-map.json). Those of the
// role `gardener` always come with the others: `conduct` is its own start. The modules of every
// other role serve only a context that no core module and no shared module serves, so a context
// an installed role declares is never an unknown operation.
export function selectGardenerContext(contexts=[],sharedCatalog=[],extensionModules=[],{roleModules=[]}={}){
 if(!Array.isArray(contexts)||contexts.some(x=>typeof x!=='string'||!x))throw Error('contexts must be semantic context IDs.');
 const catalog=[...gardenerModules,...roleModules,...extensionModules];
 const selected=new Set(),shared=new Set(),unavailable=new Set();
 const hit=context=>m=>m.id===context||m.triggers.includes(context);
 const add=id=>{const m=catalog.find(m=>m.id===id);if(!m)throw Error('Unknown required Gardener module: '+id);if(selected.has(id))return;selected.add(id);for(const dep of m.requires)add(dep);for(const value of m.shared)shared.add(value);for(const e of extensionModules)if(e.extends?.includes(id))add(e.id);};
 for(const context of contexts){
  const core=gardenerModules.filter(hit(context)),inShared=sharedCatalog.some(hit(context));
  const matches=[...core,...roleModules.filter(m=>hit(context)(m)&&(m.role===OWN_ROLE||!(core.length||inShared))),...extensionModules.filter(hit(context))];
  if(matches.length)for(const m of matches)add(m.id);
  else if(context.startsWith('gardener.'))throw Error('Unknown Gardener context: '+context);
  else if(extensionTriggers.includes(context))unavailable.add(context);
  else shared.add(context); // Shared resolver rejects unknown semantic IDs.
  if(inShared)shared.add(context);
 }
 return {modules:structuredClone(catalog.filter(m=>selected.has(m.id))),shared:[...shared],...(unavailable.size?{unavailable:[...unavailable],unavailableReason:Object.fromEntries([...unavailable].map(c=>[c,unavailableReason(c)]))}:{})};
}

// A module can be asked for by its ID or by one of its triggers. A project file tied to either
// name belongs to it, so the names that mean the requested modules are matched together.
export function sameOperation(contexts,catalog){
 const asked=catalog.filter(m=>contexts.some(c=>m.id===c||m.triggers.includes(c)));
 return [...new Set([...contexts,...asked.map(m=>m.id),...asked.filter(m=>contexts.includes(m.id)).flatMap(m=>m.triggers)])];
}

// `conduct` loads no module of another role. A requested context that only such a module serves
// is named with the command that loads it: an answer without it must not look complete.
// `own`: the selected modules of the role `gardener`. Where one serves the context, no other role is
// named for it, only the text that this module builds on.
export function notLoaded(contexts,catalog,selected,roleIds,own=[]){
 const roles=new Set(roleIds);
 return contexts.flatMap(c=>{
  const mine=own.filter(m=>m.id===c||m.triggers.includes(c));
  if(mine.length)return mine.flatMap(m=>BUILDS_ON[m.id]?[{context:c,module:BUILDS_ON[m.id].module,load:`npm run gardener -- role gardener --contexts ${BUILDS_ON[m.id].context}`}]:[]);
  const hits=catalog.filter(m=>m.id===c||m.triggers.includes(c));
  if(hits.some(m=>selected.includes(m.id)&&!roles.has(m.id.split('.')[0])))return [];
  return [...new Set(hits.filter(m=>!selected.includes(m.id)).map(m=>m.id.split('.')[0]).filter(r=>roles.has(r)))].map(role=>({context:c,role,load:`npm run gardener -- role ${role} --contexts ${c}`}));
 });
}

export const sharedCatalog=plant=>typeof plant?.manifest==='function'?(plant.manifest().contextualOwners||[]).flatMap(owner=>owner.profile?.modules||[]):[];

export function contextualExtension(root,selection){
 const base=path.join(root,'node_modules',owner);
 const files=[{owner,base,relative:'bootstrap/core.md'},...selection.modules.flatMap(m=>m.resources.map(relative=>({owner:m.owner||owner,base:m.base||base,relative})))];
 const seen=new Set();
 return files.filter(f=>{const key=f.owner+'\0'+f.relative;if(seen.has(key))return false;seen.add(key);return true;}).map(({owner:from,base:dir,relative})=>{
  const absolute=path.join(dir,relative),real=fs.realpathSync(absolute),rel=path.relative(fs.realpathSync(dir),real);
  if(rel.startsWith('..')||path.isAbsolute(rel)||!fs.statSync(real).isFile())throw Error('Invalid required Gardener resource: '+relative);
  return {owner:from,path:relative,absolute,layer:'gardener',content:fs.readFileSync(real,'utf8')};
 });
}

export function contextOptions(root,{profile,contexts=[]}={}){
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 const selected=profile??manifest.cadence?.conductProfile??'contextual';
 if(selected==='legacy')throw Error('The legacy conduct profile was removed in Gardener 0.3.0; remove cadence.conductProfile or set it to contextual.');
 if(selected!=='contextual')throw Error('Unknown conduct profile: '+selected);
 if(!Array.isArray(contexts)||contexts.some(c=>typeof c!=='string'||!c))throw Error('contexts must be semantic context IDs.');
 return {profile:selected,contexts};
}

export const gardenerRevision=(resources,catalog=gardenerModules)=>createHash('sha256').update(JSON.stringify({catalog:catalog.map(({base,...m})=>m),budget:gardenerCoreBudget,resources:resources.map(r=>[r.path,r.content])})).digest('hex');
