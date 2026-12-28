import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {gardenerModules,selectGardenerContext} from './contextual-conduct.mjs';
import {integrityError} from './plant-package.mjs';
import {loadExtensions,extensionModules as modulesOf} from './extensions.mjs';

// Gardener-owned assistant roles: agents/<id>/ authored by Assistant Base
// role-create. A role declares its parent in its authored context map
// (`authored.extends`). The parent chain resolves from the installed composition:
// a parent that is another Gardener role is read from this package, the root
// (Base Assistant) from the installed Assistant Base. Base rules are never copied.
export const OWNER='@cadence-garden/gardener';
const PACKAGE=OWNER,DIRECTORY='bootstrap/references/directory-boundary.md';
export const ASSISTANT_BASE='@cadence-garden/assistant-base';
export const BASE_ROLE='base-assistant';
// The Assistant Base release this role needs (it ships the Base Assistant).
export const BASE_REQUIREMENT='@cadence-garden/assistant-base 0.1.8 or later (Base Assistant)';
const packageDir=fileURLToPath(new URL('..',import.meta.url));
const ID=/^[a-z][a-z0-9-]*$/;
const REVISION=/^sha256:[0-9a-f]{64}$/;
const sha=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');

function gap(message,detail){return Object.assign(Error('Base Assistant gap: '+message),{gap:detail});}

export function ownRoleIds(dir=packageDir){
 const agents=path.join(dir,'agents');
 if(!fs.existsSync(agents))return [];
 return fs.readdirSync(agents,{withFileTypes:true}).filter(e=>e.isDirectory()&&ID.test(e.name)&&fs.existsSync(path.join(agents,e.name,'context-map.json'))).map(e=>e.name).sort();
}

// The assistants that the project wrote itself: `.cadence/custom/agents/<id>/` in the form of the roles
// above. A folder counts with its context-map.json. The ID of an installed role is refused: that role
// stays what it is, and `doctor` names the folder.
export const CUSTOM='.cadence/custom',PROJECT='project';
export const customDir=root=>path.join(root,...CUSTOM.split('/'));
// `plant` is null when the installed package is damaged: then nobody knows which IDs are taken, and no
// folder of the project may pass for an installed role. The check of the package names the damage.
export function customRoleIds(root,plant){
 if(plant===null)return [];
 const installed=installedRoleIds(plant);
 return ownRoleIds(customDir(root)).filter(id=>!installed.has(id));
}
export const installedRoleIds=plant=>new Set([...ownRoleIds(),...(typeof plant?.roles==='function'?plant.roles().flatMap(r=>[r.id,...(r.aliases||[])]):[])]);

// `owner` is the package, or `project` for an assistant of the project.
const named=(owner,relative)=>owner===PROJECT?`${CUSTOM}/${relative}`:`${owner}:${relative}`;
export function file(dir,relative,role,OWNER=PACKAGE){
 const absolute=path.join(dir,...relative.split('/'));
 let real;
 try{real=fs.realpathSync(absolute);}catch{throw gap(`${named(OWNER,relative)} is unavailable (missing file)`,{role,owner:OWNER,path:relative,reason:'missing file'});}
 const rel=path.relative(fs.realpathSync(dir),real);
 if(rel.startsWith('..')||path.isAbsolute(rel)||!fs.statSync(real).isFile())throw gap(`${named(OWNER,relative)} escapes the package`,{role,owner:OWNER,path:relative,reason:'invalid path'});
 const bytes=fs.readFileSync(real);
 return {owner:OWNER,path:relative,absolute,revision:sha(bytes),content:bytes.toString('utf8')};
}

const texts=list=>Array.isArray(list)&&list.every(x=>typeof x==='string');
// Reads and checks one Gardener role map: v1 core/modules inside agents/<id>/,
// every resource present, an `extends` pin with an exact revision.
export function readRoleMap(id,dir=packageDir,OWNER=PACKAGE){
 if(!ID.test(id||''))throw Error('Invalid Gardener role ID: '+id);
 const prefix=`agents/${id}/`,mapPath=prefix+'context-map.json';
 const mapFile=file(dir,mapPath,id,OWNER);
 let map;try{map=JSON.parse(mapFile.content);}catch{throw gap(`${named(OWNER,mapPath)} is not valid JSON`,{role:id,path:mapPath,reason:'invalid map'});}
 if(map.version!==1||!Array.isArray(map.core)||map.core.length!==1||map.core[0]!==prefix+'core.md'||!Array.isArray(map.modules))throw gap(`${named(OWNER,mapPath)} is not a v1 role map for ${id}`,{role:id,path:mapPath,reason:'invalid map'});
 for(const m of map.modules){
  if(!m||typeof m.id!=='string'||!m.id.startsWith(id+'.')||!texts(m.triggers)||!m.triggers.length||!texts(m.resources)||!texts(m.requires))throw gap(`${named(OWNER,mapPath)} module ${m?.id} is invalid`,{role:id,path:mapPath,reason:'invalid module'});
  for(const r of m.resources)if(!r.startsWith(prefix))throw gap(`${named(OWNER,mapPath)} module ${m.id} references ${r} outside ${prefix}`,{role:id,path:r,reason:'invalid module'});
  for(const r of m.requires)if(!map.modules.some(x=>x.id===r))throw gap(`${named(OWNER,mapPath)} module ${m.id} requires unknown ${r}`,{role:id,path:mapPath,reason:'invalid module'});
 }
 const ext=map.authored?.extends;
 // The project's own assistant names its parent by ID; the revision only says what it was last checked with.
 if(OWNER===PROJECT){if(!ext||!ID.test(ext.id||''))throw gap(`${named(OWNER,mapPath)} names no parent: add "authored": {"extends": {"id": "${BASE_ROLE}"}}`,{role:id,path:mapPath,reason:'missing extends'});}
 else if(!ext||!ID.test(ext.id||'')||!REVISION.test(ext.revision||''))throw gap(`${id} declares no exact extends pin in ${mapPath}`,{role:id,path:mapPath,reason:'missing extends'});
 return {id,prefix,map,mapFile,extends:ext};
}

// The modules of this package's own roles in the conduct catalog shape. Conduct
// uses them for a context only a role declares (for example question.answer).
export function roleContextModules(dir=packageDir){
 return ownRoleIds(dir).flatMap(id=>readRoleMap(id,dir).map.modules.map(m=>({id:m.id,triggers:[...m.triggers],extends:[],requires:[...m.requires],shared:[],resources:[...m.resources],owner:OWNER,base:dir,role:id})));
}

// The installed extensions' modules, as conduct loads them (core and role modules win on ID clashes).
export function installedExtensionModules(root,dir=packageDir){
 return modulesOf(loadExtensions(root,{coreModules:[...gardenerModules,...roleContextModules(dir)]}));
}

// One extension resource, read inside its own package (same checks as conduct).
function extensionFile(m,relative,role){
 const absolute=path.join(m.base,...relative.split('/'));
 let real;
 try{real=fs.realpathSync(absolute);}catch{throw roleGap(`${m.owner}:${relative} is unavailable (missing file)`,{role,owner:m.owner,path:relative,reason:'missing file'});}
 const rel=path.relative(fs.realpathSync(m.base),real);
 if(!rel||rel.startsWith('..')||path.isAbsolute(rel)||!fs.statSync(real).isFile())throw roleGap(`${m.owner}:${relative} escapes the package`,{role,owner:m.owner,path:relative,reason:'invalid path'});
 const bytes=fs.readFileSync(real);
 return {owner:m.owner,path:relative,absolute,revision:sha(bytes),content:bytes.toString('utf8')};
}

// Revision of the role definition itself: the role-create candidate revision
// framing (path LF length LF bytes, role-relative paths in order).
export function roleRevision(id,dir=packageDir,owner=PACKAGE){
 const root=path.join(dir,'agents',id),files=[];
 const walk=rel=>{for(const e of fs.readdirSync(path.join(root,rel),{withFileTypes:true})){const r=rel?rel+'/'+e.name:e.name;if(e.isDirectory())walk(r);else files.push(r);}};
 walk('');
 // What the project wrote the assistant from is not a part of it.
 if(owner===PROJECT)files.splice(0,files.length,...files.filter(f=>['core.md','context-map.json','interface.md'].includes(f)||f.startsWith('modules/')));
 const hash=createHash('sha256');
 for(const r of files.sort((a,b)=>a<b?-1:a>b?1:0)){const bytes=fs.readFileSync(path.join(root,...r.split('/')));hash.update(r+'\n'+bytes.length+'\n');hash.update(bytes);}
 return 'sha256:'+hash.digest('hex');
}

function selectModules(map,contexts){
 const byId=new Map(map.modules.map(m=>[m.id,m])),selected=new Set();
 const visit=id=>{if(selected.has(id))return;const m=byId.get(id);m.requires.forEach(visit);selected.add(id);};
 for(const c of contexts)map.modules.filter(m=>m.id===c||m.triggers.includes(c)).forEach(m=>visit(m.id));
 return map.modules.filter(m=>selected.has(m.id));
}

function assistantBaseVersion(plant){try{return plant.manifest().version??null;}catch{return null;}}

// What the consumer actually has at node_modules/@cadence-garden/assistant-base,
// and whether the consumer declares it or it arrived transitively.
export function assistantBaseInstall(root){
 let pkg=null,consumer={};
 try{pkg=JSON.parse(fs.readFileSync(path.join(root,'node_modules',...ASSISTANT_BASE.split('/'),'package.json'),'utf8'));}catch{}
 try{consumer=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));}catch{}
 const declared=consumer.dependencies?.[ASSISTANT_BASE]!==undefined||consumer.devDependencies?.[ASSISTANT_BASE]!==undefined;
 return pkg?{version:pkg.version??null,declared,describe:`${pkg.version} (${declared?'declared by the consumer':'transitive, not declared by the consumer'})`}:{version:null,declared,describe:'not installed in the consumer'};
}

// Recorded earlier candidate revisions of this package's own roles, so a child
// that pins an earlier parent revision loads as `older` instead of unavailable.
export function priorRoleRevisions(id,dir=packageDir){
 let data=null;
 try{data=JSON.parse(fs.readFileSync(path.join(dir,'agents','role-revisions.json'),'utf8'));}
 catch(error){if(error.code==='ENOENT')return [];throw roleGap(`${OWNER}:agents/role-revisions.json is not valid JSON`,{role:id,path:'agents/role-revisions.json',reason:'invalid revisions'});}
 const prior=data?.roles?.[id]?.prior??[];
 if(!Array.isArray(prior)||prior.some(p=>!REVISION.test(p?.revision||'')))throw roleGap(`${OWNER}:agents/role-revisions.json has an invalid prior revision for ${id}`,{role:id,path:'agents/role-revisions.json',reason:'invalid revisions'});
 return prior.map(p=>p.revision);
}

function roleGap(message,detail){return Object.assign(Error('Gardener role gap: '+message),{gap:detail});}

// Catalog role traits (`mindset`) of this package's roles, from
// agents/role-traits.json. A role's own value wins, else the nearest Gardener
// parent's; unset resolves `leaf`. role-create emits no trait, so the trait
// source sits beside the authored roles and build-layer copies it to the catalog.
export const TRAITS=Object.freeze({mindset:['senior','leaf']});
export function ownRoleTraits(id,dir=packageDir){
 let data=null;
 try{data=JSON.parse(fs.readFileSync(path.join(dir,'agents','role-traits.json'),'utf8'));}
 catch(error){if(error.code==='ENOENT')return {};throw roleGap(`${OWNER}:agents/role-traits.json is not valid JSON`,{role:id,path:'agents/role-traits.json',reason:'invalid traits'});}
 const own=data?.roles?.[id]??{},traits={};
 for(const [trait,values] of Object.entries(TRAITS)){
  if(own[trait]===undefined)continue;
  if(!values.includes(own[trait]))throw roleGap(`${OWNER}:agents/role-traits.json has an invalid ${trait} for ${id}`,{role:id,path:'agents/role-traits.json',reason:'invalid traits'});
  traits[trait]=own[trait];
 }
 return traits;
}
// The trait a role resolves through its Gardener parents (leaf first).
export function roleTrait(id,trait,dir=packageDir){
 const seen=new Set();
 for(let at=id;at&&!seen.has(at)&&ownRoleIds(dir).includes(at);at=readRoleMap(at,dir).extends.id){
  seen.add(at);
  const value=ownRoleTraits(at,dir)[trait];
  if(value!==undefined)return {value,from:at};
 }
 return {value:null,from:null};
}

// The roles that an entry of cadence.projectAdditions can name in this garden: those of the process
// package, the Gardener's own, and the project's own assistants.
export const knownRoleIds=(root,plant)=>new Set([...installedRoleIds(plant),...customRoleIds(root,plant)]);

// Where the Gardener's own roles get their Base Assistant: from a package that is built on Assistant
// Base, else from the Assistant Base that the Gardener itself depends on (`layer`). A process package
// with a Base Assistant of its own has other revisions than the ones these roles pin.
export const basePlant=(plant,layer)=>plant&&plant.roles?.().find(r=>r.id===BASE_ROLE)?.owner!==ASSISTANT_BASE?layer():plant;

// The Base role and its map from the installed Assistant Base, before any resolution.
function baseRole(plant,pin,by,{plantError,assistantBase}){
 const installed=assistantBase?.describe??'unknown';
 if(!plant)throw gap(`installed Assistant Base cannot load (${plantError||'no Plant was loaded'}); installed ${ASSISTANT_BASE} ${installed}; ${by} requires ${BASE_REQUIREMENT}`,{role:by,parent:pin.id,reason:'assistantBase load failed',installed:assistantBase??null,requires:BASE_REQUIREMENT});
 if(typeof plant.verify==='function'){const v=plant.verify();if(v&&v.valid===false)throw integrityError('Installed process package identity or integrity failed.',v);}
 const role=typeof plant.roles==='function'?plant.roles().find(r=>r.id===pin.id):null;
 if(!role&&pin.id!==BASE_ROLE)throw roleGap(`${by} extends ${pin.id}, which is neither ${BASE_ROLE} nor another assistant that it can build on here`,{role:by,parent:pin.id,reason:'missing parent'});
 if(!role)throw gap(`${by} extends ${pin.id}, which is not installed (installed ${ASSISTANT_BASE} ${assistantBase?.version?installed:assistantBaseVersion(plant)??'unknown'}; requires ${BASE_REQUIREMENT})`,{role:by,parent:pin.id,reason:'missing parent',installed:assistantBase??null,requires:BASE_REQUIREMENT});
 let map=null;
 try{map=JSON.parse(fs.readFileSync(plant.resource(role.contextMap,role.owner),'utf8'));}
 catch(error){throw gap(`${role.owner}:${role.contextMap} is unavailable (${error.message})`,{role:pin.id,owner:role.owner,path:role.contextMap,reason:error.message});}
 return {role,map,operations:new Set((map.modules||[]).flatMap(m=>[m.id,...m.triggers]))};
}

// The Base layer from the installed Assistant Base. The abstract base role resolves as
// itself; the leaf's pin is then compared with its current or prior revisions.
// When a role module is selected the role is invoked for a capability, so the
// Base layer's capability invocation contexts load too (request receipt, cards).
function resolveBase(plant,root,pin,by,contexts,{role,map,operations},invoked,traitOf=()=>({value:null,from:null}),lax=false){
 let requested=[...new Set([...contexts.filter(c=>operations.has(c)),...(invoked?map.layer?.invocation?.capability||[]:[])])];
 // The abstract Base resolves without the role's traits, so a gated Base module
 // (e.g. `base-assistant.senior`, `mindset: senior`) is selected here for the
 // Gardener role that holds the trait, also beside an open module that serves the same
 // context. For any other role it is an exact gap where no open module serves the context.
 const gated=(map.modules||[]).filter(m=>m?.when?.roleTrait),open=new Set((map.modules||[]).filter(m=>!m?.when?.roleTrait).flatMap(m=>[m.id,...m.triggers]));
 const extra=[];
 for(const c of requested){
  const hit=gated.find(m=>m.id===c||m.triggers.includes(c));
  if(!hit)continue;
  const [trait,value]=hit.when.roleTrait.split(':'),resolved=traitOf(trait);
  if(resolved.value!==value&&open.has(c))continue;
  if(resolved.value!==value)throw Object.assign(Error(`unknown-module: ${hit.id} (${c}) requires ${trait}: ${value}; role ${by} resolves ${trait} ${resolved.value??'unset'}`),{code:'unknown-module',gap:{code:'unknown-module',module:hit.id,context:c,role:by,requires:hit.when.roleTrait,resolved:resolved.value,from:resolved.from}});
  if(!extra.includes(hit))extra.push(hit);
 }
 requested=requested.filter(c=>!extra.some(m=>m.id===c||m.triggers.includes(c))||open.has(c));
 let context;
 try{context=plant.resolveContext({consumer:root,roleId:pin.id,profile:'contextual',contexts:requested});}
 catch(error){throw error.message?.startsWith('Base Assistant gap')?error:gap(`${pin.id} did not resolve (${error.message})`,{role:pin.id,reason:error.message});}
 const layer=context.inheritance?.chain?.find(l=>l.id===pin.id);
 const current=layer?.definition?.revision??null;
 let status;
 if(!current)throw gap(`${pin.id} has no versioned definition`,{role:by,parent:pin.id,reason:'unversioned'});
 if(pin.revision===current)status='current';
 else if((map.layer?.priorRevisions||[]).some(p=>p.revision===pin.revision))status='older';
 else if(lax)status='other';
 else throw gap(`${by} pins ${pin.id} at ${pin.revision}, which is not available (current ${current})`,{role:by,parent:pin.id,declared:pin.revision,current,reason:'unavailable revision'});
 const report=typeof plant.patterns==='function'?plant.patterns():null;
 if(pin.patterns==='installed'&&!report?.public)throw gap(`${by} requires the installed public Patterns layer, which is not installed`,{role:by,reason:'missing patterns'});
 const resources=context.resources.filter(r=>r.layer!=='project').map(r=>({owner:r.owner,path:r.path,absolute:r.absolute,layer:r.layer==='role'?'base':r.layer,revision:r.revision,inheritedFrom:pin.id,...(r.module?{module:r.module}:{}),content:fs.readFileSync(r.absolute,'utf8')}));
 for(const m of extra)for(const ref of m.resources){
  if(resources.some(r=>r.owner===role.owner&&r.path===ref))continue;
  let bytes,absolute;
  try{absolute=plant.resource(ref,role.owner);bytes=fs.readFileSync(absolute);}
  catch(error){throw gap(`${role.owner}:${ref} is unavailable (${error.message})`,{role:by,owner:role.owner,path:ref,reason:error.message});}
  resources.push({owner:role.owner,path:ref,absolute,layer:'base',revision:sha(bytes),inheritedFrom:pin.id,module:m.id,content:bytes.toString('utf8')});
 }
 // The abstract Base resolves without its Patterns resources, so a leaf that
 // requires the installed Patterns loads the Base map's pinned pattern texts
 // (e.g. Patterns 19) for each installed layer at the pinned version.
 if(pin.patterns==='installed')for(const entry of map.layer?.patterns||[]){
  const installed=entry.layer==='public'?report?.public:report?.internal;
  if(!installed||installed.version!==entry.version)continue;
  for(const ref of entry.resources||[]){
   if(resources.some(r=>r.owner===entry.owner&&r.path===ref))continue;
   let bytes,absolute;
   try{absolute=plant.resource(ref,entry.owner);bytes=fs.readFileSync(absolute);}
   catch(error){throw gap(`${entry.owner}:${ref} is unavailable (${error.message})`,{role:by,owner:entry.owner,path:ref,reason:error.message});}
   resources.push({owner:entry.owner,path:ref,absolute,layer:'patterns',revision:sha(bytes),inheritedFrom:pin.id,content:bytes.toString('utf8')});
  }
 }
 return {resources,link:{id:pin.id,owner:role.owner,layer:'base',definition:layer.definition,pin:{declared:pin.revision??null,current,status},selected:[...(layer.selected||[]),...extra.map(m=>m.id)],patterns:(layer.patterns||[]).map(({resources,...p})=>p),assistantBase:assistantBaseVersion(plant)}};
}

// The project's own files for a role of this package, last and as every other role gets them
// (cadence.projectAdditions): those tied to nothing, to this role, or to an operation it loads.
// A required file that is missing is an error, never a silent gap.
export function projectFiles(root,additions,{roleId,contexts}){
 const files=[],real=fs.realpathSync(root);
 for(const a of additions){
  if(a.capabilityId||a.flowId||(a.roleId&&a.roleId!==roleId)||(a.contexts&&!a.contexts.some(c=>contexts.includes(c))))continue;
  const absolute=path.resolve(root,a.path);
  if(!fs.existsSync(absolute)){if(a.required)throw Error('Missing required project addition: '+a.path);continue;}
  const inside=path.relative(real,fs.realpathSync(absolute));
  if(inside.startsWith('..')||path.isAbsolute(inside)||inside.split(path.sep).includes('node_modules'))throw Error('A project addition must be a file of this project: '+a.path);
  if(files.some(f=>f.path===a.path))continue;
  const content=fs.readFileSync(absolute,'utf8');
  files.push({owner:'project',path:a.path,absolute,layer:'project',revision:sha(content),content});
 }
 return files;
}

// The role with its parents, the one on the Base Assistant first. `role` loads by it, and `roles` and
// `doctor` check an assistant of the project by it, so all three name the same problem.
export function roleChain(root,roleId,{plant,dir=packageDir}={}){
 // Where a role of the chain lives: in this package, or among the project's own assistants.
 const own=ownRoleIds(dir),custom=customRoleIds(root,plant);
 const home=id=>own.includes(id)?{dir,owner:OWNER}:custom.includes(id)?{dir:customDir(root),owner:PROJECT}:null;
 const chain=[],seen=new Set();
 let id=roleId;
 while(true){
  if(seen.has(id))throw roleGap(`inheritance cycle at ${id}`,{role:roleId,parent:id,reason:'cycle'});
  seen.add(id);
  const at=home(id);
  if(!at)throw roleGap(`${chain.at(-1)?.id??roleId} extends ${id}, which is not a Gardener role`,{role:roleId,parent:id,reason:'missing parent'});
  const role={...readRoleMap(id,at.dir,at.owner),...at};
  chain.unshift(role);
  if(!home(role.extends.id))break;
  id=role.extends.id;
 }
 const [first]=chain;
 if(first.owner===PROJECT&&first.extends.id!==BASE_ROLE)throw roleGap(`${first.id} extends ${first.extends.id}, which is neither ${BASE_ROLE} nor another assistant that it can build on here`,{role:first.id,parent:first.extends.id,reason:'missing parent'});
 return chain;
}
// Every file of an assistant of the project and of its parents, read as `role` reads them.
export function checkProjectRole(root,roleId,plant){
 const chain=roleChain(root,roleId,{plant});
 for(const r of chain)for(const f of [...r.map.core,...r.map.modules.flatMap(m=>m.resources)])file(r.dir,f,r.id,r.owner);
 return chain.at(-1);
}

// Resolves a Gardener role with its parent chain: base resources first, then each
// Gardener role layer (core, map, selected modules) and the owned Skills the
// selected modules route to (the existing bootstrap/skills entries).
// Installed extensions join as conduct adds them: a module whose trigger or ID matches a
// requested or routed context, a module that extends a selected conduct module, and their
// requires. Their resources come last, owned by the extension package.
export function resolveGardenerRole(root,{roleId,contexts=[],plant,plantError=null,assistantBase=null,dir=packageDir,extensionModules,additions=[]}={}){
 if(!Array.isArray(contexts)||contexts.some(c=>typeof c!=='string'||!c))throw Error('contexts must be semantic context IDs.');
 const extensions=extensionModules??installedExtensionModules(root,dir);
 const chain=roleChain(root,roleId,{plant,dir});
 const root0=chain[0];
 const base=baseRole(plant,root0.extends,root0.id,{plantError,assistantBase});
 // Every requested operation must be one this chain or its Base layer declares.
 const known=new Set([...base.operations,...chain.flatMap(r=>r.map.modules.flatMap(m=>[m.id,...m.triggers])),...extensions.flatMap(m=>[m.id,...m.triggers])]);
 for(const c of contexts)if(!known.has(c))throw Error('Unknown contextual operation: '+c);
 // Leaf first: a selected module's triggers also apply to every ancestor, so a
 // derived module that declares an inherited operation loads the parent's module.
 const selected=new Array(chain.length);let inherited=[...contexts];
 for(let i=chain.length-1;i>=0;i--){selected[i]=selectModules(chain[i].map,inherited);inherited=[...new Set([...inherited,...selected[i].flatMap(m=>m.triggers)])];}
 const resolved=resolveBase(plant,root,root0.extends,root0.id,inherited,base,selected.some(m=>m.length),trait=>roleTrait(roleId,trait,dir),root0.owner===PROJECT);
 const resources=[...resolved.resources],layers=[resolved.link],routed=new Set();
 for(const [index,role] of chain.entries()){
  const parent=index?chain[index-1]:null,kind=index===chain.length-1?'role':'parent';
  let pin={declared:role.extends.revision,parent:role.extends.id};
  if(parent){
   const current=roleRevision(parent.id,parent.dir,parent.owner);
   const status=role.extends.revision===current?'current':role.owner===PROJECT?'other':priorRoleRevisions(parent.id,dir).includes(role.extends.revision)?'older':null;
   if(!status)throw roleGap(`${role.id} pins ${parent.id} at ${role.extends.revision}, which is not available (current ${current})`,{role:role.id,parent:parent.id,declared:role.extends.revision,current,reason:'unavailable revision'});
   pin={...pin,current,status};
  }
  const modules=selected[index];
  resources.push({...file(role.dir,role.prefix+'core.md',role.id,role.owner),layer:kind,inheritedFrom:role.id});
  resources.push({...role.mapFile,layer:kind,inheritedFrom:role.id});
  for(const m of modules)for(const r of m.resources)resources.push({...file(role.dir,r,role.id,role.owner),layer:kind,inheritedFrom:role.id,module:m.id});
  layers.push({id:role.id,owner:role.owner,layer:kind,revision:roleRevision(role.id,role.dir,role.owner),pin,selected:modules.map(m=>m.id)});
  for(const m of modules)for(const t of m.triggers)routed.add(t);
 }
 // Owned Skills: the conduct catalog modules serving the selected operations.
 const served=c=>extensions.some(m=>m.id===c||m.triggers.includes(c));
 const selection=selectGardenerContext([...new Set([...[...routed].filter(t=>gardenerModules.some(m=>m.triggers.includes(t))),...[...new Set([...contexts,...routed])].filter(served)])],[],extensions);
 const seenPaths=new Set(resources.map(r=>r.owner+'\0'+r.path)),added=[];
 for(const m of selection.modules)for(const r of m.resources){
  const owner=m.owner||OWNER;
  if(seenPaths.has(owner+'\0'+r))continue;seenPaths.add(owner+'\0'+r);
  if(m.owner&&m.owner!==OWNER){const x={...extensionFile(m,r,roleId),layer:'extension',module:m.id};resources.push(x);added.push(x);}
  else resources.push({...file(dir,r,roleId),layer:'gardener',module:m.id});
 }
 // An assistant of the project works in its files: where it may write, and the project's entry file.
 if(chain.at(-1).owner===PROJECT){
  if(!seenPaths.has(OWNER+'\0'+DIRECTORY))resources.push({...file(dir,DIRECTORY,roleId),layer:'gardener'});
  resources.push(...projectFiles(root,[{path:'AGENTS.md'}],{roleId,contexts:[]}));
 }
 resources.push(...projectFiles(root,additions.filter(a=>chain.at(-1).owner!==PROJECT||a.path!=='AGENTS.md'),{roleId,contexts:[...new Set([...contexts,...routed,...selected.flat().map(m=>m.id),...selection.modules.map(m=>m.id)])]}));
 const selectedExtensions=selection.modules.filter(m=>m.owner&&m.owner!==OWNER);
 // Receipt of the extension resources this role loads: module IDs, owners and a revision over them.
 const extensionReceipt=selectedExtensions.length?{extensions:{selected:selectedExtensions.map(m=>m.id),modules:selectedExtensions.map(m=>({id:m.id,owner:m.owner})),revision:sha(JSON.stringify(added.map(r=>[r.owner,r.path,r.revision])))}}:{};
 return {role:roleId,inheritance:{version:1,chain:layers,traits:{mindset:roleTrait(roleId,'mindset',dir).value??'leaf'}},resources,...extensionReceipt,writes:[],activated:false};
}
