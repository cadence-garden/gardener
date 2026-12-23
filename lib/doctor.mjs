import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {metadata,projectRoot} from './files.mjs';
import {installProblems} from './install-check.mjs';
import {projectMode,layerRoot,integrityError,loadInstalledPlant,PLANT_SOURCE_LAYER} from './plant-package.mjs';
import {knownRoleIds,customDir,customRoleIds,ownRoleIds,readRoleMap,PROJECT,BASE_ROLE} from './role.mjs';
import {customWarnings} from './custom-roles.mjs';
import {hooksReport} from './gardener-hooks.mjs';
import {installedExtensions,isGardenerOnlyGarden,loadSkills,loadInstalledContext} from './registry.mjs';
import {extensionDoctors} from './extensions.mjs';
import {catalogNotes} from './add-extension.mjs';
import {START} from './entry.mjs';
import {lawsWarning} from './laws.mjs';
import {unauthoredRoleStatus,roleArchivePath,roleAuthored,readPendingRegeneration,ROLE_DECISIONS_FILE,PENDING_FILE} from './bridge.mjs';
export const ASSISTANT_BASE='@cadence-garden/assistant-base';
// Read-only health receipt: the Gardener's own Assistant Base dependency and the protocol
// patterns it composes ("public" or "public + internal"). Nothing is written or activated.
// The project mode of the directory the doctor runs in: what the Gardener edits and
// where it reads conduct from. Absent or unreadable projects report no mode.
function projectReport(project){
 let root;try{root=projectRoot(project);}catch{return null;}
 if(!fs.existsSync(path.join(root,'package.json')))return null;
 try{
  const mode=projectMode(root),rel=mode.foundation?path.relative(root,mode.foundation).split(path.sep).join('/'):null;
  let installed=null;if(mode.foundation)try{installed=JSON.parse(fs.readFileSync(path.join(mode.foundation,'package.json'),'utf8')).version;}catch{}
  const report={mode:mode.mode,selectedBy:mode.selectedBy,plant:mode.plant,foundation:rel,foundationInstalled:installed,entryFile:mode.entryFile};
  if(mode.mode==='plant-source'){
   report.projectLayer=PLANT_SOURCE_LAYER;report.projectLayerReady=Boolean(layerRoot(root,mode,{required:false}));report.sourceVersion=mode.sourceVersion;
   let real=null;try{real=fs.realpathSync(mode.foundation);}catch{}
   report.problems=[...(installed?[]:[`The released ${mode.plant} is not installed at ${rel}; run npm install.`]),...(real&&!path.relative(root,real).startsWith('node_modules'+path.sep)?[`${rel} is not a released copy inside node_modules.`]:[])];
   if(!report.problems.length)delete report.problems;
  }
  return report;
 }catch(error){return {mode:'invalid',problems:[error.message]};}
}
// Warnings, never problems: each role without `authored` metadata that has no recorded
// decision, naming its two choices; each role marked for re-authoring (a migrate decision
// or an entry in the pending-regeneration record) until it is authored; and a decisions or
// record file the bridge would reject. Silent once a role is authored or archived. The
// doctor only reads: an authored role's record entry is dropped by the next writer.
export function roleWarnings(project){
 let root;try{root=projectRoot(project);}catch{return [];}
 let status;try{status=unauthoredRoleStatus(root);}catch{return [];}
 const warnings=[...status.problems],pending=readPendingRegeneration(root),listed=new Set(pending.roles.map(r=>r.id));
 for(const r of status.roles){
  // An entry in the pending-regeneration record is a recorded migrate decision.
  if(!r.decision&&!listed.has(r.id))warnings.push(`Role ${r.id} (${r.from}) has no authored metadata and no recorded decision. Choose "migrate" (re-author it as an Assistant Base-authored role) or "archive" (move it to ${roleArchivePath(r.id)}, recoverable) and record it in ${ROLE_DECISIONS_FILE}; the bridge does not run until every such role is decided.`);
  else if(r.decision==='migrate')warnings.push(`Role ${r.id} (${r.from}) is marked for re-authoring (migrate, ${ROLE_DECISIONS_FILE}) and is not authored yet; re-author it with Assistant Base role-create.`);
 }
 const warned=new Set(status.roles.filter(r=>r.decision==='migrate').map(r=>r.id));
 warnings.push(...pending.problems);
 for(const r of pending.roles){
  if(!/^[a-z0-9][a-z0-9-]*$/.test(r.id)){warnings.push(`${PENDING_FILE}: role id ${JSON.stringify(r.id).slice(0,80)} is not a valid role id and is ignored.`);continue;}
  if(warned.has(r.id)||roleAuthored(root,r.id))continue;
  warned.add(r.id);
  warnings.push(`Role ${r.id} (${r.path||'agents/'+r.id+'/'}) is listed in ${PENDING_FILE} (decision: ${r.decided||r.decision||'migrate'}) and is not authored yet; ${r.action||'re-author it with Assistant Base role-create'}.`);
 }
 warnings.push(...additionWarnings(root),...projectAssistantWarnings(root));
 return warnings;
}

// The laws in the entry file of a garden that is set up: missing, outdated or changed without a record.
// A garden with only the Gardener has no bootstrap, so it is told as well.
export function gardenLawsWarning(project,options){
 let root,entryFile;try{root=projectRoot(project);entryFile=projectMode(root).entryFile||'AGENTS.md';if(!fs.readFileSync(path.join(root,...entryFile.split('/')),'utf8').includes(START)&&!isGardenerOnlyGarden(root))return null;}catch{return null;}
 return lawsWarning(root,{...options,entryFile});
}

// The project's own assistants (.cadence/custom/agents): folders that are not used, assistants that cannot
// load, and those last checked with other texts of their parent. A damaged process package comes first:
// with it no role and no assistant loads.
export function projectAssistantWarnings(root){
 let plant=null,damage=null;
 try{plant=loadInstalledPlant(root,{required:false})??undefined;const v=typeof plant?.verify==='function'?plant.verify():null;if(v?.valid===false)throw integrityError('Its files are not the released ones.',v);}catch(error){damage=error.message;}
 const damaged=damage?[`The installed process package is damaged. Its roles and the project's own assistants do not load until it is installed again. ${damage}`]:[];
 const base=id=>{try{return id===BASE_ROLE?createRequire(import.meta.url)(ASSISTANT_BASE).resolveContext({consumer:root,roleId:id,profile:'contextual',contexts:[]}).inheritance.chain.find(l=>l.id===id).definition.revision:null;}catch{return null;}};
 try{return [...damaged,...customWarnings(root,plant,base)];}catch(error){return [`The project's own assistants could not be checked: ${error.message}`];}
}

// A rule file above this size has no room in the first answer of a role.
const LONG_RULE=8000;
// Every operation of this garden: the Skills and declared operations of the installed packages, the
// operations of every installed role, of the Gardener's own roles and of the project's own assistants.
// Null when they cannot all be read: then no rule is called unknown.
function operationNames(root,plant){
 try{
  const names=new Set([...(plant?.capabilities?.()??[]).map(c=>c.id),...loadSkills(root).map(s=>s.name)]);
  for(const m of loadInstalledContext(root,{}).contextProfile?.catalog??[])for(const t of m.triggers)names.add(t);
  const maps=[...ownRoleIds().map(id=>()=>readRoleMap(id).map),...customRoleIds(root,plant).map(id=>()=>readRoleMap(id,customDir(root),PROJECT).map)];
  for(const map of maps)for(const m of map().modules)for(const t of m.triggers)names.add(t); // an assistant that does not load has its own line, and then no rule is called unknown
  return names;
 }catch{return null;}
}
// Edit distance of two names, for "Did you mean".
function distance(a,b){
 let row=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(row[j]+1,next[j-1]+1,row[j-1]+(a[i-1]===b[j-1]?0:1));row=next;}
 return row[b.length];
}
// The known operation closest to a name, when it is close enough to be a slip.
function closest(name,names){
 let best=null,d=Infinity;for(const n of names){const x=distance(name,n);if(x<d||(x===d&&n<best)){best=n;d=x;}}
 return best!==null&&d<=Math.max(2,Math.floor(name.length/4))?best:null;
}
// Project additions registered in package.json that are missing, point outside the garden, or name
// a role that the garden does not have.
export function additionWarnings(root){
 let pkg;try{pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));}catch{return [];}
 const list=pkg?.cadence?.projectAdditions;if(!Array.isArray(list))return [];
 const out=[],folder=id=>/^[A-Za-z0-9._-]+$/.test(id)&&fs.existsSync(path.join(customDir(root),'agents',id));let roles=null,skills=[],plant,names;
 try{plant=loadInstalledPlant(root,{required:false})??undefined;roles=knownRoleIds(root,plant);skills=(plant?.capabilities?.()??[]).filter(c=>c.entry&&!/^planned\b/i.test(c.status||'')).map(c=>c.id);}catch{} // a damaged package is reported by its own check
 const known=id=>{if(names===undefined)names=roles?operationNames(root,plant):null;return !names||names.has(id);};
 for(const a of list){
  const rel=typeof a==='string'?a:a?.path;
  if(typeof rel!=='string'||!rel){out.push('package.json cadence.projectAdditions has an entry without a path.');continue;}
  const file=path.resolve(root,rel),inside=path.relative(root,file);
  if(!inside||inside.startsWith('..')||path.isAbsolute(inside)){out.push(`Project addition ${rel} points outside the garden and is ignored.`);continue;}
  if(!fs.existsSync(file))out.push(`Project addition ${rel} (package.json cadence.projectAdditions) is missing; ${a?.required?'assistants work without it, and their first answer says so, until it is restored or the entry is removed':'conduct skips it until it is restored or the entry is removed'}.`);
  else if(a?.roleId&&fs.statSync(file).size>LONG_RULE)out.push(`Project addition ${rel} for role ${a.roleId} is long (${fs.statSync(file).size} bytes): the first answer of the role shows only its headings. Put the rules that always apply into a short file of their own.`);
  const skill=(Array.isArray(a?.contexts)?a.contexts:[]).find(c=>skills.includes(c));
  if(skill)out.push(`Project addition ${rel} (package.json cadence.projectAdditions) names the Skill ${skill} under "contexts", which is for moments, so its rule does not come with that Skill. Write "capabilityId": "${skill}" instead.`);
  // A rule for an operation that no role has never loads: most often a slip in its name.
  const op=a?.capabilityId;
  if(typeof op==='string'&&op&&!known(op)){const near=closest(op,names);out.push(`Project addition ${rel} (package.json cadence.projectAdditions) is for the operation ${op}, which no role of this garden has, so its rule never loads.${near?` Did you mean ${near}?`:''} Correct its capabilityId (npx cadence-gardener role <role> lists the operations of a role), or remove the entry.`);}
  // An assistant of the project that is not complete: its own line says what is missing.
  if(a?.roleId&&roles&&!roles.has(a.roleId)&&!folder(a.roleId))out.push(`Project addition ${rel} (package.json cadence.projectAdditions) is for role ${a.roleId}, which this garden does not have, so nobody reads it. Correct its roleId (npx cadence-gardener roles lists them), install the package with that role, or remove the entry.`);
 }
 return out;
}
// The Python the Publisher's scripts need (3.11+ with PyYAML), found by Assistant Base's resolver.
// A problem when none fits, naming the install steps for this system.
export function pythonReport(findPython){
 if(typeof findPython!=='function')return {report:{ok:null,reason:'Installed Assistant Base does not check Python.'},problem:null};
 let r;try{r=findPython();}catch(error){return {report:{ok:false,kind:'error',problem:error.message},problem:'Python could not be checked: '+error.message};}
 if(r.ok)return {report:{ok:true,command:r.command,version:r.version,executable:r.executable,pyyaml:r.pyyaml},problem:null};
 return {report:{ok:false,kind:r.kind,problem:r.problem,install:r.install,tried:r.tried},problem:`Python: ${r.problem} Install: ${r.install.join('; ')}`};
}
export function doctor({load=createRequire(import.meta.url),project,findPython}={}){
 const projectInfo=project===undefined?null:projectReport(project);
 const warnings=project===undefined?[]:roleWarnings(project);
 // Host hook sets, reported under the layer that owns them; warnings, never problems.
 let hooks=null;if(project!==undefined){try{hooks=hooksReport(projectRoot(project));}catch(error){warnings.push('Hook sets could not be checked: '+error.message);}}
 if(hooks){warnings.push(...hooks.warnings);delete hooks.warnings;}
 // Extension doctor hooks (cadence.gardenerExtension.doctor): a failing hook is a problem.
 let extensions=[];if(project!==undefined){try{extensions=extensionDoctors(projectRoot(project),installedExtensions(projectRoot(project)));}catch(error){warnings.push('Extension doctor hooks could not run: '+error.message);}}
 // The garden's own extension catalog: entries left out (clash with a public entry, invalid).
 if(project!==undefined){try{const n=catalogNotes(projectRoot(project));for(const c of n.clashes||[])warnings.push(`Local extension catalog entry ${c.id} (${c.package}) is ignored: ${c.reason}.`);warnings.push(...(n.problems||[]));}catch{}}
 if(project!==undefined){const w=gardenLawsWarning(project);if(w)warnings.push(w);}
 for(const x of extensions)if(x.skipped)warnings.push(`Extension ${x.id} (${x.package}) doctor hook ${JSON.stringify(x.command)} is skipped: ${x.reason}.`);
 const extensionProblems=extensions.filter(x=>!x.skipped&&!x.ok).map(x=>`Extension ${x.id} (${x.package}) doctor command ${x.command} failed${x.exit===null?'':' with exit '+x.exit}${x.summary?': '+x.summary:''}.`);
 const warned={...(warnings.length?{warnings}:{}),...(hooks?{hooks}:{}),...(extensions.length?{extensions}:{})};
 const pinned=metadata.dependencies?.[ASSISTANT_BASE]??null;
 let assistantBase;
 try{assistantBase=load(ASSISTANT_BASE);}
 catch(error){return {ok:false,...(extensionProblems.length?{problems:extensionProblems}:{}),gardener:{name:metadata.name,version:metadata.version},...(projectInfo?{project:projectInfo}:{}),assistantBase:{pinned,installed:null,error:error.code==='MODULE_NOT_FOUND'?'Assistant Base is not installed; run npm install with package-read access.':error.message},patterns:{mode:'unavailable'},...warned,activated:false};}
 const verified=assistantBase.verify();
 const patterns=typeof assistantBase.patterns==='function'?assistantBase.patterns():{mode:'unavailable',reason:'Installed Assistant Base does not report patterns.'};
 const problems=[];
 if(pinned&&assistantBase.version!==pinned)problems.push(`Installed Assistant Base ${assistantBase.version} differs from the pinned ${pinned}.`);
 if(!verified.valid)problems.push(integrityError('Installed resources failed verification.',verified).message);
 if(patterns.mode==='unavailable')problems.push(patterns.reason);
 let finder=findPython;if(!finder){try{finder=load(ASSISTANT_BASE+'/python').findPython;}catch{}}
 const python=pythonReport(finder);if(python.problem)problems.push(python.problem);
 for(const problem of projectInfo?.problems||[])problems.push(problem);
 problems.push(...extensionProblems);
 if(project!==undefined){let root=null;try{root=projectRoot(project);}catch{}if(root)for(const problem of installProblems(root,projectInfo?.plant))problems.push(problem);}
 return {ok:problems.length===0,gardener:{name:metadata.name,version:metadata.version},...(projectInfo?{project:projectInfo}:{}),assistantBase:{pinned,installed:assistantBase.version,valid:verified.valid,files:verified.files,...(verified.valid?{}:{problems:verified.problems})},patterns,python:python.report,...(problems.length?{problems}:{}),...warned,activated:false};
}
