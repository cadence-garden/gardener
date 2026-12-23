#!/usr/bin/env node
process.stdout.on('error',error=>{if(error.code==='EPIPE')process.exit(0);throw error;});
import {plantPackage} from '../lib/plant-package.mjs';
// Installed project Gardener. Commands emit receipts, never imply provider or role activation.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {prepare,suggestDest} from '../lib/prepare.mjs';
import {createGarden,spawnNpm} from '../lib/garden.mjs';
import {bootstrap,discover,children,delegate,modeReceipt} from '../lib/project.mjs';
import {projectMode} from '../lib/plant-package.mjs';
import {loadSkills,roleOperations,loadTaskContext,loadInstalledContext,loadDelegateContext,projectAdditions,forOperations,missingRules} from '../lib/registry.mjs';
import {notLoaded,sameOperation} from '../lib/contextual-conduct.mjs';
import {route,extensionIntent} from '../lib/route.mjs';
import {outputPreflight} from '../lib/output-preflight.mjs';
import {previewWorkspaceImport,applyWorkspaceImport} from '../lib/workspace-import.mjs';
import {preflightJournalMirror} from '../lib/journal-mirror.mjs';
import {projectRoot,output} from '../lib/files.mjs';
import {LINKS,otherForms,otherSkills,ownTickets,readingOrder,skillIndex,taskSteps} from '../lib/task-texts.mjs';
import {checkDaily,checkAsked,approveUpdate,approveMajorUpgrade} from '../lib/daily-updates.mjs';
import {planMigration,applyMigration} from '../lib/migration-map.mjs';
import {extensionCommand,extensionModules,extensionSummary} from '../lib/extensions.mjs';
import {installedExtensions,CORE_COMMANDS,gardenerLayer,isGardenerOnlyGarden} from '../lib/registry.mjs';
import {doctor,gardenLawsWarning} from '../lib/doctor.mjs';
import {lawsState,applyLaws,changeLaws,restoreLaws,withLawText,withoutLaws,lawsLine} from '../lib/laws.mjs';
import {commandPrefix,gardenerHooks,packageDir,refreshRoleCommand} from '../lib/gardener-hooks.mjs';
import {hookConfig} from '../lib/hook-config.mjs';
import {guardCommand} from '../lib/guard.mjs';
import {IDENTITY,CONDUCT_NEXT} from '../lib/identity.mjs';
import {checkCaller} from '../lib/callers.mjs';
import {BOUNDARIES,ROUTE,activeRules,conductIndex,fullCatalog} from '../lib/conduct-view.mjs';
import {answerLimit,readable,textsFirst} from '../lib/readable.mjs';
import {boundaryText,helperText,ownRules,roleStart,rulesText} from '../lib/role-start.mjs';
import {conductStart,groupContexts,momentContexts} from '../lib/conduct-start.mjs';
import {addExtension,catalog as extensionCatalog} from '../lib/add-extension.mjs';
import {bridgeStatus,preflight,runBridge,PENDING_ACTION,PENDING_FILE,OLD_GARDENER,NEW_GARDENER} from '../lib/bridge.mjs';
import {plantState,plantDrift} from '../lib/plant-state.mjs';
import {effectivePreferences,gardenCopy,receivePreferences} from '../lib/preferences.mjs';
import {delegateMarker,delegateTask,chooseRecipient,confirmQueued,recordEvent,relayAnswer,trackedState,rebuildState,forwardAreaHop,resumeOnStub,escalateToHuman,listOpenQuestionCards,clearHumanMark,closeQuestionCard,getQuestionCard,recordBreach,replacementTicket,limitLine} from '../lib/assignment.mjs';
import {verifyResult,recordCommentLink,requestRevision,answerAcceptanceQuestion} from '../lib/acceptance.mjs';
import {file as roleFile,ownRoleIds,installedRoleIds,customRoleIds,customDir,CUSTOM,PROJECT,resolveGardenerRole,assistantBaseInstall,projectFiles,basePlant,readRoleMap} from '../lib/role.mjs';
import {customAssistants,customEntries,customIndex,customRoute,refusedAssistants} from '../lib/custom-roles.mjs';
import {loadInstalledPlant} from '../lib/plant-package.mjs';
import {interpretCheckCli} from '../lib/interpret-check.mjs';
import {unattendedState,park,parkedReport} from '../lib/unattended.mjs';
import {executionModeState,isTestText,testModuleResource,testNotice,TEST_TRIGGER} from '../lib/execution-mode.mjs';
import {resolveQuestion,listFindings,intakeEvent} from '../lib/question-resolve.mjs';
import {showMode,listModes,createMode,editMode,switchMode,resetMode} from '../lib/modes.mjs';
import {showUsageGuard,configureUsageGuard,checkUsage,parseRemaining} from '../lib/usage-guard.mjs';
function extensionList(dir){try{return installedExtensions(projectRoot(dir)).extensions.flatMap(e=>e.commands).join(', ')||'none installed';}catch{return 'none installed';}}
const [command,...rest]=process.argv.slice(2),flags={},positional=[];
// Flags that never take a value, so `route --unattended "plan the sprint"` keeps the request.
const BOOLEAN_FLAGS=new Set(['unattended','yes','replace','add','clear','clear-dirs','full']);
for(let i=0;i<rest.length;i++){const a=rest[i];if(a.startsWith('--')){const key=a.slice(2),next=rest[i+1];if(next===undefined||next.startsWith('--')||BOOLEAN_FLAGS.has(key))flags[key]=true;else{flags[key]=next;i++;}}else positional.push(a);}
const out=(value,code=0)=>{process.stdout.write(JSON.stringify(value)+'\n');process.exitCode=code;};
// The command that was run, without the flags that choose one part of its answer.
const sameCommand=(root,without=[])=>{const args=process.argv.slice(2);for(const flag of ['--from','--of','--text',...without]){const at=args.indexOf(flag);if(at>=0)args.splice(at,2);}return commandPrefix(root)+args.map(a=>/^[\w./,:@=-]+$/.test(a)?a:JSON.stringify(a)).join(' ');};
const partFlags=()=>({...(flags.from!==undefined?{from:/^\d+$/.test(flags.from)?Number(flags.from):NaN}:{}),...(flags.of!==undefined?{of:String(flags.of)}:{})});
// An answer an assistant reads: within the size a host shows, or with its first lines naming what
// is missing and how to read it (lib/readable.mjs). --full prints it whole, for a program.
const read=(root,value,{key='resources',pointers=false}={})=>{
 if(flags.full===true||!Array.isArray(value[key]))return out(value);
 const r=readable(value,{key,command:sameCommand(root),pointers,root,limit:answerLimit(),...partFlags()});
 out(r,r.ok===false?1:0);
};
const view=(root,value,roleId)=>flags.full===true?value:textsFirst(value,{roleId,roleIds:isGardenerOnlyGarden(root)?[]:loadInstalledPlant(root).roles().filter(r=>r.contextual?.contextMap).map(r=>r.id)});
const requested=typeof flags.project==='string'?flags.project:process.cwd();
// A short receipt of what `conduct --contexts` loaded, near the top: the requested contexts and
// the module IDs selected for them (process profile first, then the Gardener's own and its
// installed extensions'), so a report names modules without searching the full output.
const conductLoaded=c=>({contexts:contextFlags().contexts??[],modules:[...new Set([...(c.contextProfile?.selected||[]),...(c.gardenerContext?.selected||[])])],...(c.gardenerContext?.unavailable?.length?{unavailable:c.gardenerContext.unavailable}:{})});
const contextFlags=()=>({...(flags.profile!==undefined?{profile:flags.profile}:{}),...(flags.contexts!==undefined?{contexts:typeof flags.contexts==='string'?flags.contexts.split(','):null}:{})});
// The installed roles come from the process package, or from the Gardener's own layer. A damaged package
// is reported by the command that needs it.
let installedPlantMemo;
const plantOrNull=root=>{if(installedPlantMemo===undefined)try{installedPlantMemo=isGardenerOnlyGarden(root)?gardenerLayer():loadInstalledPlant(root);}catch{installedPlantMemo=null;}return installedPlantMemo;};
// An assistant that the project wrote itself (.cadence/custom/agents/<id>/) resolves as the Gardener's
// own roles do: its texts with its parents and the installed Base Assistant.
const isCustom=(root,id)=>typeof id==='string'&&customRoleIds(root,plantOrNull(root)).includes(id);
const byMap=(root,id)=>ownRoleIds().includes(id)||isCustom(root,id);
const additionsFor=(root,roleId)=>projectAdditions(root).filter(a=>!(String(a?.path).startsWith(`${CUSTOM}/agents/${roleId}/`)&&isCustom(root,roleId)));
const loadByMap=(root,roleId,contexts=[])=>{
 let plant=null,plantError=null;try{plant=basePlant(isGardenerOnlyGarden(root)?gardenerLayer():loadInstalledPlant(root),gardenerLayer);}catch(error){plantError=error.message;}
 try{return resolveGardenerRole(root,{roleId,contexts,plant,plantError,assistantBase:assistantBaseInstall(root),additions:forOperations(additionsFor(root,roleId),contexts)});}
 catch(error){if(flags.operation!==undefined&&/^Unknown contextual operation/.test(error.message))throw unknownOperation(root,roleId,flags.operation);throw error;}
};
const unknownOperation=(root,roleId,operation)=>Error(`Unknown operation of ${roleId}: ${operation}. Run ${commandPrefix(root)}role ${roleId}: its answer lists the tasks of this role.`);
const briefCommand=(root,id='<id>')=>`${commandPrefix(root)}brief ${id} --operation <operation>`;
const projectAssistants=root=>customIndex(customAssistants(root,plantOrNull(root)),{brief:briefCommand(root),roles:commandPrefix(root)+'roles'});
// What a caller reads about an assistant of the project: its interface, or its own text if it has none.
const customInterface=(root,id)=>{
 const role=loadByMap(root,id),own=role.resources.filter(r=>r.owner===PROJECT&&r.path.startsWith(`agents/${id}/`)),found=fs.existsSync(path.join(customDir(root),'agents',id,'interface.md'));
 return {role:{id,owner:PROJECT,entry:`${CUSTOM}/agents/${id}/core.md`,extends:readRoleMap(id,customDir(root),PROJECT).extends.id},...(({responsibility,operations})=>({responsibility,operations}))(customAssistants(root,plantOrNull(root)).find(a=>a.id===id)),start:briefCommand(root,id),
  resources:found?[{owner:PROJECT,path:`${CUSTOM}/agents/${id}/interface.md`,layer:'interface',...(({absolute,content})=>({absolute,content}))(roleFile(customDir(root),`agents/${id}/interface.md`,id,PROJECT))}]:own.filter(r=>r.path.endsWith('/core.md')),
  delegateContext:{mode:found?'compact-interface':'core',compact:found,dispatch:'not-performed'},writes:[],activated:false};
};
// A role whose catalog entry names its callers (lib/callers.mjs): the answer for anyone else, or
// the receipt line for an accepted caller. Roles of a garden without a process Plant have none.
const callerOf=(root,roleId)=>{
 if(typeof roleId!=='string')return null;
 const plant=plantOrNull(root),unfinished=installedRoleIds(plant).has(roleId)?null:refusedAssistants(root,plant).find(r=>r.id===roleId);if(unfinished)throw Error(unfinished.message);
 if(isGardenerOnlyGarden(root)||byMap(root,roleId))return null;
 return checkCaller(root,loadInstalledPlant(root).roles().find(r=>r.id===roleId),{caller:flags.caller});
};
// The role a ticket really goes to: the named recipient, or the owner its document, resource or
// path resolves to. Names are compared as people write them ("Instance CRUD", "InstanceCRUD Assistant").
const roleKey=name=>String(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'').replace(/(?<=.)assistant$/,'');
const recipientRole=(root,ticket)=>{
 if(!ticket||typeof ticket!=='object')return null;
 let r;try{r=chooseRecipient(root,ticket).recipient;}catch{return null;} // delegateTask reports it
 const names=[r?.name,r?.id,r?.gardener].filter(n=>typeof n==='string'||typeof n==='number').map(roleKey);
 const ids=[...(isGardenerOnlyGarden(root)?[]:loadInstalledPlant(root).roles().map(x=>x.id)),...customRoleIds(root,plantOrNull(root))];
 return ids.find(id=>names.includes(roleKey(id)))??null;
};
// `route` answers `publish` for a plain outside write. A garden without that role says so.
const withPublisher=(root,r)=>{
 if(r.action!=='publish')return r;
 const installed=!isGardenerOnlyGarden(root)&&loadInstalledPlant(root).roles().some(x=>x.id===r.owner);
 return installed?{...r,command:'npm run gardener -- delegate-context '+r.owner}:{...r,owner:'gardener',run_by:'gardener',unavailable:r.owner,meta:{why:`${r.owner} is not installed in this garden: prepare the exact text and its target, say that the write needs ${r.owner}, and do not write it yourself`}};
};
const withCaller=(root,roleId,load,show=(value)=>read(root,view(root,value,roleId)))=>{const c=callerOf(root,roleId);if(c&&!c.ok)out(c,1);else show({ok:true,...(c?{callerCheck:c.callerCheck}:{}),...load()});};
// With an extension that records runs, the record starts before the first effect.
const recordsRuns=root=>extensionModules(installedExtensions(root)).some(m=>m.triggers.includes('run.record'));
// A Skill that its package marks as planned loads like any other, as a guide: the answer says so and
// has its text. A ticket for it is accepted with the same note; `route` still says that it is planned.
const plannedSkill=(root,roleId,ids)=>isGardenerOnlyGarden(root)?undefined:loadInstalledPlant(root).capabilities().find(c=>ids.includes(c.id)&&c.actor===roleId&&/^planned\b/i.test(c.status||''));
const withPlanned=(root,roleId,contexts,value)=>{
 const skill=plannedSkill(root,roleId,[...contexts,...(typeof flags.operation==='string'?[flags.operation]:[])]);if(!skill)return {value,planned:{},skill:null};
 const resources=[...value.resources];
 if(skill.entry&&!resources.some(r=>r.path===skill.entry)){const absolute=loadInstalledPlant(root).resource(skill.entry,skill.owner);resources.push({owner:skill.owner,path:skill.entry,absolute,layer:'task',content:fs.readFileSync(absolute,'utf8')});}
 return {skill:skill.id,value:{...value,resources},planned:{planned:plannedNote(skill.id)}};
};
const plannedNote=id=>`${id} is planned and not released. Its text may serve as a guide. The rules of your role decide whether you do this work or return the card. Nothing counts as verified by this Skill. Say in your result what was missing.`;
// The texts that the procedure of the task rests on come with it (lib/task-texts.mjs): the base of a
// variant and the Skill that a Flow has the role carry out, each as if it were loaded itself. A text
// that cannot be loaded is named. `skills`, `tickets`, `forms`: what the texts name for a later step.
const wholeTask=(root,roleId,value,operation)=>{
 const none={value,ids:operation?[operation]:[],skills:[],tickets:[],forms:[],procedure:{}};
 if(byMap(root,roleId)||isGardenerOnlyGarden(root))return none;
 const plant=loadInstalledPlant(root),index=skillIndex(plant),{steps,missing}=operation?taskSteps(index,operation):{steps:[],missing:[]};
 const lost=missing.map(m=>`${m.of} names ${m.text} as its base, and ${m.role?`that Skill belongs to ${m.role}`:'no installed package has it'}.`),resources=[],seen=new Set(),read=[];
 for(const s of steps.length?steps:[{id:operation}]){
  let own=value;
  if(s.id!==operation)try{own=loadInstalledContext(root,{...roleFlags(),roleId,capabilityId:s.id});}catch(error){lost.push(`${s.id} belongs to this task and did not load: ${error.message}`);continue;}
  read.push(s);for(const r of own.resources)if(!seen.has(r.absolute)){seen.add(r.absolute);resources.push(r);}
 }
 const texts=resources.filter(r=>/(^|\/)SKILL\.md$/.test(r.path)||(r.path.startsWith(`agents/${roleId}/`)&&!/(^|\/)(core|interface|context-map)\.(md|json)$/.test(r.path))),tickets=ownTickets(texts),ids=read.map(s=>s.id).filter(Boolean),order=readingOrder({steps:read});
 return {value:{...value,resources},ids,tickets,skills:otherSkills(index,{roleId,resources:[...texts,...tickets],loaded:ids}),
  forms:otherForms(index,{roleId,resources:texts,closed:id=>{const only=plant.roles().find(r=>r.id===id)?.callers;return Boolean(only?.length)&&!only.includes(roleId);}}),
  procedure:{...(order?{procedure:order}:{}),...(lost.length?{missing_texts:{note:'Texts that your task rests on are not here. Do not guess what they say: name them in your result.',texts:lost}}:{}),...([...texts,...tickets].some(r=>r.content.includes('cadence-resource:@'))?{links:LINKS}:{})}};
};
// What a role reads at its start (lib/role-start.mjs). --full prints everything, for a program.
let testAsked=false; // `role … --contexts execution.test`
const showRole=(root,roleId)=>loaded=>{
 const asTest=testAsked,testing=asTest||executionModeState({root}).active,contexts=[...(contextFlags().contexts??[]),...(testing?[TEST_TRIGGER]:[])],{value:first,planned,skill}=withPlanned(root,roleId,contexts,loaded),refused=refusedAssistants(root,plantOrNull(root)).find(r=>r.id===roleId),missing={...missingRules(root,roleId),...(refused?{not_used:refused.message}:{}),...planned};
 if(flags.full===true)return out({...first,resources:withLawText(root,first.resources),...missing});
 const {value:whole,ids,...task}=wholeTask(root,roleId,first,first.capability?.id??skill??undefined);
 // After wholeTask: it keeps one text of a file, and the laws stand in the entry file beside the project's own rules.
 const value={...whole,resources:withLawText(root,whole.resources)};
 const map=ownRoleIds().includes(roleId)?readRoleMap(roleId).map:isCustom(root,roleId)?readRoleMap(roleId,customDir(root),PROJECT).map:null;
 const own=map?map.modules.flatMap(m=>m.triggers):(value.contextProfile?.catalog||[]).filter(m=>m.id.startsWith(roleId+'.')).flatMap(m=>m.triggers);
 const named=typeof flags.skill==='string'||planned.planned!==undefined||contexts.some(c=>own.includes(c)||c.startsWith(roleId+'.'));
 // The text of test mode opens the first answer; everything else is as for the real work.
 const asked=flags.operation===undefined?contextFlags().contexts??[]:[],notice=testNotice(root,{testing,command:`${sameCommand(root,['--contexts'])} --contexts ${[...asked,TEST_TRIGGER].join(',')}`});
 // The operations of this call, under each of their names. A moment or test mode is none: then the rules for an operation are named.
 const taken=[...ids,...sameOperation(contexts.filter(c=>c===flags.operation||own.includes(c)||c.startsWith(roleId+'.')),map?map.modules:value.contextProfile?.catalog||[])];
 const role={...value,resources:[...value.resources.filter(r=>!isTestText(r)),rulesText(root),...helperText(root,value.resources)]},additions=additionsFor(root,roleId),operation=taken.length?taken:undefined,flow=typeof flags.flow==='string'?flags.flow:undefined;
 const rules=ownRules(additions,{roleId,contexts,operation,ownsOperation:id=>own.includes(id)||loadSkills(root).some(s=>s.name===id&&s.owner===roleId)||Boolean(plantOrNull(root)?.capabilities?.().some(c=>c.id===id&&c.actor===roleId)),flow,files:wanted=>projectFiles(root,additions.map(({capabilityId,flowId,...a})=>({...a,...(taken.includes(capabilityId)?{}:{capabilityId}),...(flowId===flow?{}:{flowId})})),{roleId,contexts:wanted})});
 const r=roleStart(role,{...task,roleId,rules,notice,testing:asTest,missing,bare:sameCommand(root,['--contexts','--operation','--skill']),contexts,operations:named?[]:map?[...new Set(own)]:roleOperations(root,roleId,value.contextProfile?.catalog),boundary:boundaryText(root),keep:recordsRuns(root)?['finish']:[],command:sameCommand(root),plain:sameCommand(root,['--contexts']),root,limit:answerLimit(),...partFlags(),...(flags.text!==undefined?{text:String(flags.text)}:{})});
 out(r,r.ok?0:1);
};
// `--operation <id>` is the one form for the operation of a task: a Skill of the role is loaded
// with its own text, any other operation as a context.
const operationFlags=(root,roleId,operation)=>{
 if(operation===undefined)return {};
 if(typeof operation!=='string'||!/^[a-z][a-z0-9.-]*$/.test(operation))throw Error('An operation is one ID of the role.');
 if(byMap(root,roleId))return {contexts:operation};
 // The resolver decides, not the public list: a role also has internal Skills.
 try{loadInstalledContext(root,{roleId,capabilityId:operation});return {skill:operation};}
 catch(error){
  if(/does not own the selected/.test(error.message))throw Error(`${operation} is not an operation of ${roleId}: another role owns it.`);
  if(/^Selected capability is absent/.test(error.message)){
   const known=id=>{try{loadInstalledContext(root,{roleId,contexts:[id]});return true;}catch(e){if(/^Unknown contextual operation/.test(e.message))return false;throw e;}};
   // A planned Skill loads with its module, if it has one; withPlanned adds its text.
   if(plannedSkill(root,roleId,[operation]))return known(operation)?{contexts:operation}:{};
   const skill=isGardenerOnlyGarden(root)?undefined:loadInstalledPlant(root).capabilities().find(c=>c.id===operation);
   if(skill&&skill.actor!==roleId)throw Error(`${operation} is not an operation of ${roleId}: another role owns it.`);
   // A Skill that this garden has not enabled is an error; its module alone would be half of it.
   if(skill)throw Error(`${operation} is not runnable in this garden.`);
   if(!known(operation))throw unknownOperation(root,roleId,operation);
   return {contexts:operation};
  }
  throw error;
 }
};
// The command a helper runs first. An unknown role or operation is an error here, before the
// helper starts, and not a surprise for the helper.
const firstAction=(root,roleId,operation)=>{
 const own=byMap(root,roleId),plant=isGardenerOnlyGarden(root)?null:loadInstalledPlant(root);
 if(!own&&!plant?.roles().some(r=>r.id===roleId))throw Error('Unknown role: '+roleId);
 const {contexts}=operationFlags(root,roleId,operation);
 if(own&&(contexts||isCustom(root,roleId)))loadByMap(root,roleId,contexts?[contexts]:[]);
 else if(contexts)loadInstalledContext(root,{roleId,contexts:[contexts]});
 return `${commandPrefix(root)}role ${roleId}${operation===undefined?'':' --operation '+operation}${typeof flags.caller==='string'?' --caller '+flags.caller:''}`;
};
const roleFlags=()=>({...contextFlags(),capabilityId:typeof flags.skill==='string'?flags.skill:undefined,...(flags.flow!==undefined?{flowId:flags.flow}:{})});
function selectedJson(root,relative){
 if(typeof relative!=='string'||!relative.endsWith('.json'))throw Error('Select a consumer-relative JSON specification or reviewed plan.');
 const file=output(root,relative),s=fs.lstatSync(file);
 if(!s.isFile()||s.nlink!==1||s.size>1024*1024)throw Error('Specification must be an exclusively owned regular JSON file under 1 MiB.');
 try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{throw Error('Specification is not valid JSON; content was not included in this diagnostic.');}
}
// Last in the marker line, so that a hook that knows only role and parent still reads it.
const markedOperation=operation=>operation?` operation=${operation}`:'';
const FIRST=run=>`Before your first action run: ${run} (in test mode too: it only prints text and changes nothing)`;
// The opening lines of a helper's task: the marker and the one command that loads its role.
function brief(root,[roleId,...more]){
 if(!roleId||more.length)throw Error('brief requires one installed role ID.');
 const c=callerOf(root,roleId);if(c&&!c.ok)return out(c,1);
 const operation=typeof flags.operation==='string'?flags.operation:undefined,run=firstAction(root,roleId,operation);
 const marker=delegateMarker(roleId,typeof flags.parent==='string'?flags.parent:undefined)+markedOperation(operation);
 out({ok:true,paste:`${marker}\n${FIRST(run)}\n${limitLine()}`,command:run,writes:[],next:'Put paste at the top of the first message to the helper, then the Request card. It works the same for a new session and for a helper tool. In a message to a running session leave out the first line.'});
}
// A new helper gets the command that loads its role with the ticket. A ticket whose `operation`
// the role does not have goes back before anything is recorded.
function sendTicket(root){
 const ticket=selectedJson(root,flags.spec),role=recipientRole(root,ticket),c=callerOf(root,role);
 if(c&&!c.ok)return out({...c,requestId:ticket.requestId},1);
 let load=null,planned=null;if(role)try{if(ticket.operation!==undefined)flags.operation=ticket.operation;if(typeof ticket.operation==='string')planned=plannedSkill(root,role,[ticket.operation]);load=firstAction(root,role,ticket.operation);}catch(error){return out({ok:false,status:'returned-unexecuted',requestId:ticket.requestId,error:error.message,responsibility:'sender',writes:[]},1);}
 const r=delegateTask({project:root,ticket,testMode:executionModeState(),...(typeof flags.parent==='string'?{parent:selectedJson(root,flags.parent)}:{})});
 out({...r,...(load&&r.status==='pending-confirmation'?{delegateMarker:r.delegateMarker&&r.delegateMarker+markedOperation(ticket.operation),firstAction:FIRST(load)}:{}),...(r.status==='pending-confirmation'?{limit:limitLine(ticket.limit),...(planned?{planned:plannedNote(planned.id)}:{})}:{}),...(c?.ok?{callerCheck:c.callerCheck}:{})},r.ok?0:1);
}
function setup(root){
 const deployments=output(root,'.cadence/deployments');
 const configured=fs.existsSync(deployments)&&fs.readdirSync(deployments).some(f=>f.endsWith('.yaml')&&!f.includes('example'));
 let plant=null,ui=null;
 try{plant=JSON.parse(fs.readFileSync(path.join(root,'node_modules',plantPackage(root),'package.json'),'utf8')).version;}catch{}
 try{ui=JSON.parse(fs.readFileSync(output(root,'.cadence/live-runs-view.json'),'utf8')).enabled;}catch{}
 return {configured,plantInstalled:plant,uiEnabled:ui,knowledge:fs.existsSync(output(root,'docs/project-knowledge/index.md'))};
}
// Unattended run (lib/unattended.mjs): --unattended or CADENCE_UNATTENDED=1; --run-id or CADENCE_RUN_ID names the report.
const unattended=()=>unattendedState({flag:flags.unattended===true,runId:typeof flags['run-id']==='string'?flags['run-id']:undefined});
const MODE_USAGE='mode [show|list] | mode create (--extend|--duplicate) --spec <mode.json> | mode edit --spec <mode.json> | mode switch <id> | mode reset (flag forms: --create, --edit, --set <id>, --reset)';
// The active operating mode for this turn; an unresolvable one reports the fallback note.
function operatingMode(root){try{const s=showMode(root);return {active:s.active,rules:s.rules.map(r=>r.id),...(s.fallback?{fallback:true,selected:s.selected,note:s.note}:{})};}catch(error){return {active:'accountable',fallback:true,note:'Operating modes could not be read ('+error.message+'); running accountable.'};}}
function modeCommand(root){
 const verb=flags.create?'create':flags.edit?'edit':flags.set!==undefined?'switch':flags.reset?'reset':positional[0]??'show';
 const usage=error=>out({ok:false,usage:MODE_USAGE,...(error?{error}:{})},2);
 if(verb==='show'){if(positional.length>1)return usage('show takes no argument');return out(showMode(root));}
 if(verb==='list')return out(listModes(root));
 if(verb==='create'||verb==='edit'){
  if(flags.extend&&flags.duplicate)return usage('choose --extend or --duplicate, not both');
  if(typeof flags.spec!=='string')return usage('--spec <mode.json> is required');
  let spec;try{spec=selectedJson(root,flags.spec);}catch(error){return usage(error.message);}
  const r=verb==='create'?createMode(root,spec,{how:flags.extend?'extend':flags.duplicate?'duplicate':undefined}):editMode(root,spec);
  return out(r,r.ok?0:1);
 }
 if(verb==='switch'){const id=typeof flags.set==='string'?flags.set:positional[1];if(typeof id!=='string'||!id)return usage('switch needs a mode ID');const r=switchMode(root,id);return out(r,r.ok?0:1);}
 if(verb==='reset')return out(resetMode(root));
 return usage('unknown mode subcommand: '+verb);
}
const USAGE_GUARD_USAGE='usage-guard [show] | usage-guard [check] --check [--remaining <window>=<percent> ...] | usage-guard [configure] --set threshold_percent=<n> | --set resume=offer|scheduled | --configured';
// Usage-limit guard: the setting usage_guard sits next to the mode in
// .cadence/custom/gardener/settings.json. --remaining and --set repeat, so they are
// read from the raw arguments.
function usageGuardCommand(root){
 const usage=error=>out({ok:false,usage:USAGE_GUARD_USAGE,...(error?{error}:{})},2);
 const remaining=[],set=[],words=[];let check=false,configured=false;
 for(let i=0;i<rest.length;i++){
  const a=rest[i];
  if(a==='--remaining'||a==='--set'){const v=rest[i+1];if(v===undefined||v.startsWith('--'))return usage(a+' needs a value');(a==='--set'?set:remaining).push(v);i++;}
  else if(a==='--check')check=true;
  else if(a==='--configured')configured=true;
  else if(a==='--project')i++;
  else if(a.startsWith('--'))return usage('unknown flag '+a);
  else words.push(a);
 }
 if(words.length>1)return usage('one subcommand only');
 const verb=words[0]??(check?'check':set.length||configured?'configure':'show');
 if(verb==='check'){
  if(set.length||configured)return usage('--check takes only --remaining');
  const r=parseRemaining(remaining);if(r.errors.length)return usage(r.errors.join('; '));
  return out(checkUsage(root,r.reading));
 }
 if(check||remaining.length)return usage('--check and --remaining belong to the check');
 if(verb==='show'){if(set.length||configured)return usage('show takes no change');return out(showUsageGuard(root));}
 if(verb==='configure'){
  const changes={};
  for(const item of set){const at=item.indexOf('=');if(at<=0)return usage('--set takes <key>=<value>');changes[item.slice(0,at)]=item.slice(at+1);}
  const r=configureUsageGuard(root,{set:changes,configured});return out(r,r.ok?0:1);
 }
 return usage('unknown usage-guard subcommand: '+verb);
}
try{
 const external=!CORE_COMMANDS.includes(command)&&command?extensionCommand(installedExtensions(projectRoot(requested)),command):null;
 if(external){
  // Extension command: run the extension's own entry with the same arguments.
  const result=spawnSync(process.execPath,[external.bin,command,...rest],{stdio:'inherit',windowsHide:true});
  if(result.error)throw Error('Extension command failed to start: '+(result.error.code||result.error.message));
  process.exitCode=result.status??1;
 }else if(command==='create-garden'){
  out(createGarden({dest:flags.dest,repository:flags.repo,name:flags.name,plantSpec:flags.plant,plantName:flags['plant-package'],gardenerSpec:flags.gardener,caller:requested,runtimes:typeof flags.runtimes==='string'?flags.runtimes.split(','):[],dryRun:Boolean(flags['dry-run'])}));
 }else if(command==='prepare'){
  const result=prepare({from:flags.from,dest:flags.dest,plantSpec:flags.plant,plantName:flags['plant-package'],gardenerSpec:flags.gardener,uiSpec:flags.ui,project:typeof flags.name==='string'?flags.name:undefined,create:Boolean(flags.create),dryRun:Boolean(flags['dry-run'])});
  if(flags.install&&!flags['dry-run']){
   const npm=spawnNpm(['install','--ignore-scripts','--no-audit','--no-fund'],{cwd:result.dest,encoding:'utf8'});
   result.install=npm.status===0?'installed':{failed:'Dependency installation failed.',fix:'Check package-read authentication and pinned versions, then retry npm install in the project. No token was copied or displayed.'};
   out(result,npm.status===0?0:1);
  }else out(result);
 }else if(command==='suggest')out(suggestDest({parent:flags.parent,name:flags.name,from:flags.from}));
 else if(command==='plant-state'){const r=flags.drift?plantDrift({project:requested}):plantState({project:requested});out(r,r.ok?0:1);}
 else if(command==='doctor'){const r=doctor({project:requested});out(r,r.ok?0:1);}
 // Reads the named files only: no project root, no writes (request-interpret).
 else if(command==='interpret-check'){const r=interpretCheckCli(rest);out(r.result,r.code);}
 else{
  const root=projectRoot(requested);
  if(command==='output-preflight')out(outputPreflight(selectedJson(root,flags.spec)));
  else if(command==='mirror-preflight')out(preflightJournalMirror(selectedJson(root,flags.spec)));
  else if(command==='import-workspace'){
   if(flags.apply){
    if(flags.spec)throw Error('Apply uses the reviewed --plan, not a new --spec.');
    out(await applyWorkspaceImport(selectedJson(root,flags.plan)));
   }else{
    if(flags.plan)throw Error('Preview requires --spec; --plan is only for reviewed apply.');
    out(await previewWorkspaceImport(selectedJson(root,flags.spec)));
   }
  }
  else if(command==='add'){if(positional.length!==1)throw Error('add requires one extension name, for example: add agentic-scrum');const r=addExtension({root,name:positional[0],version:typeof flags.version==='string'?flags.version:undefined,yes:flags.yes===true});const u=unattended();
   // Unattended: the consent question is parked, never asked; nothing is installed.
   if(u.active&&r.state==='consent-required'){const p=park(root,u,{question:r.message,item:r.package+'@'+r.version,owner:'user',options:['install','do not install'],source:'add'});out({...r,state:'consent-parked',asked:false,parked:p.entry,report:u.report,writes:p.writes},0);}
   else out(r,r.ok?0:1);}
  else if(command==='bootstrap'){
   const runtimes=typeof flags.runtimes==='string'?flags.runtimes.split(','):[],check=Boolean(flags.check),dryRun=Boolean(flags['dry-run']);
   const r=bootstrap({project:root,runtimes,check,dryRun});
   // Claude Code hooks of this layer's packages: registered only with the owner's consent (--yes);
   // otherwise the exact plan is shown, or parked in an unattended run.
   if(runtimes.includes('claude')){const u=unattended();r.hooks=check||dryRun?gardenerHooks(root,{action:'plan'}):gardenerHooks(root,{action:'install',yes:flags.yes===true,unattended:u,park:spec=>park(root,u,spec)});}
   if(!check&&!dryRun)refreshRoleCommand(root);
   out(r);}
  else if(command==='hooks'){
   // hooks [status|plan|install|remove] [--yes]: this layer's Claude Code hook sets.
   // hooks config ...: the person's own changes to the hook config (writer, waivers); see lib/hook-config.mjs.
   const action=positional[0]||'status';if(!['status','plan','install','remove','config'].includes(action))throw Error('hooks takes status, plan, install, remove or config');
   if(action==='config'){const r=hookConfig(root,packageDir,{args:positional.slice(1),flags});out(r,r.ok?0:1);}
   else{const u=unattended();out(gardenerHooks(root,{action,yes:flags.yes===true,unattended:u,park:spec=>park(root,u,spec)}));}}
  else if(command==='guard'){const r=guardCommand(root,{action:positional[0]||'status',yes:flags.yes===true,replace:flags.replace===true});out(r,r.ok?0:1);}
  // Identity first, then one line per active mode (test, unattended), the boundaries and the route command; the full mode rules follow, before any module or status.
  // The hard boundaries and the route command follow within the first part of the output; the
  // texts come before the module index (lib/conduct-view.mjs).
  else if(command==='conduct')(()=>{
   // The daily update check belongs to the start of ordinary work. Test mode, set by the host or asked for
   // with execution.test, and reading on only print text: they write no file and ask no registry.
   const asTest=Boolean(contextFlags().contexts?.includes(TEST_TRIGGER)),printOnly=executionModeState({root}).active||asTest||flags.text!==undefined||flags.from!==undefined;
   // `--text <group>`: the texts of one later moment, whatever was loaded before or is asked with it.
   if(flags.text!==undefined)flags.contexts=(groupContexts(String(flags.text))??['request.receive']).join(',');
   const u=unattended(),x=executionModeState({root,unattended:u.active}),c=loadInstalledContext(root,contextFlags());
   if(flags.catalog!==undefined)return read(root,{ok:true,boundaries:BOUNDARIES,catalog:fullCatalog(c,flags.catalog)},{key:'catalog'});
   const bare=flags.contexts===undefined,laws=gardenLawsWarning(root),missing=bare?[]:notLoaded(contextFlags().contexts,c.contextProfile.catalog,c.contextProfile.selected||[],(c.roleCatalog||[]).map(r=>r.id));
   const value={identity:IDENTITY,...missingRules(root),...projectAssistants(root),...(x.active||u.active?{active_rules:activeRules(x,u)}:{}),boundaries:BOUNDARIES,...(laws?{laws}:{}),route:ROUTE,...(x.active?{execution_mode:x}:{}),...(u.active?{unattended:u}:{}),...(bare?{next:CONDUCT_NEXT}:{...(missing.length?{not_loaded:missing}:{}),loaded:conductLoaded(c)}),ok:true,mode:modeReceipt(root,projectMode(root)),operatingMode:operatingMode(root),...(u.active?{}:{unattended:u}),...conductIndex(c),...(printOnly?{}:{update_check:checkDaily(root,{timeZone:typeof flags.timezone==='string'?flags.timezone:undefined})}),bridge:bridgeStatus(root)};
   const testing=asTest||x.active,notice=testNotice(root,{testing,command:`${sameCommand(root,['--contexts'])} --contexts ${[...(contextFlags().contexts??['request.receive','work.start']),TEST_TRIGGER].join(',')}`});
   if(bare){const {identity,active_rules,boundaries,route,execution_mode,...rest}=value;return read(root,{identity,...(active_rules?{active_rules}:{}),...(notice.test?notice:{}),boundaries,route,...(execution_mode?{execution_mode}:{}),...(rest.unattended?.active?{unattended:rest.unattended}:{}),...(notice.test_mode?notice:{}),...rest},{pointers:bare});}
   if(flags.full===true)return read(root,value,{pointers:bare});
   // An assistant gets what it acts on; the status and receipt fields stay in --full, for programs.
   const {identity,active_rules,boundaries,route,execution_mode,unattended:night,not_loaded,update_check,bridge,gardenerOnly,operatingMode:mode}=value,gone=c.gardenerContext.unavailable;
   const records=recordsRuns(root),lawLine=lawsLine(root);
   // Texts of the project that belong to this moment, and not already to the start of work.
   const texts=contexts=>loadInstalledContext(root,{profile:'contextual',contexts}).resources.filter(x=>x.layer==='project'),mine=flags.text===undefined?[]:momentContexts(String(flags.text));
   const started=mine.length?new Set(texts(['request.receive','work.start']).map(x=>x.absolute)):null,own=[...(flags.text==='preferences'?[rulesText(root)]:[]),...(started?withoutLaws(texts(mine).filter(x=>!started.has(x.absolute))):[])];
   const r=conductStart({...value,resources:withoutLaws(value.resources.filter(t=>!isTestText(t)))},{head:{identity:{identity,...(active_rules?{active_rules}:{}),...(notice.test?notice:{})},rest:{...missingRules(root),boundaries,...(lawLine?{laws:lawLine}:{}),route,...projectAssistants(root),...(execution_mode?{execution_mode}:{}),...(notice.test_mode?notice:{}),...(u.active?{unattended:night}:{}),...(mode.fallback||mode.active!=='accountable'?{operatingMode:mode}:{}),...(not_loaded?{not_loaded}:{}),...(gone?.length?{gardenerContext:{unavailable:gone,unavailableReason:c.gardenerContext.unavailableReason}}:{}),...(gardenerOnly?{gardenerOnly}:{}),...(bridge?.next?{bridge}:{})}},
    once:{...(update_check?.prompt?{update_check}:update_check?.state==='check-unavailable'?{update_check:`Today's update check could not finish, so it is unknown whether a newer version exists. Say so briefly and go on. To try again when the person wants it, run: ${commandPrefix(root)}updates --check`}:{})},
    asked:sameOperation(contextFlags().contexts,[...c.gardenerContext.catalog,...c.contextProfile.catalog]),boundary:boundaryText(root),own,rules:new Set(projectAdditions(root).map(a=>a.path).filter(p=>p!=='AGENTS.md')),keep:records?['finish']:[],...(asTest?{run:`${sameCommand(root,['--contexts'])} --contexts ${TEST_TRIGGER}`,index:`${sameCommand(root,['--contexts'])} --contexts ${TEST_TRIGGER} --catalog`}:{run:sameCommand(root,['--contexts'])}),command:sameCommand(root),root,limit:answerLimit(),...partFlags(),...(flags.text!==undefined?{text:String(flags.text)}:{})});
   return out(r,r.ok?0:1);
  })();
  // Migration: move this garden to @cadence-garden/gardener (lib/bridge.mjs).
  else if(command==='bridge'&&OLD_GARDENER===NEW_GARDENER)out({ok:true,state:'not-needed',message:'This garden already runs '+NEW_GARDENER+'; there is nothing to migrate. The migration runs from an earlier Gardener.'});
  else if(command==='bridge'){if(flags.run){const r=runBridge(root);out(r,r.ok?0:1);}else if(flags.preflight){const {inventory,...r}=preflight(root);out({...r,summary:{customAssistants:inventory.customAssistants.map(a=>a.id),skills:inventory.skills.length,files:inventory.files.length,dependents:inventory.dependents.map(d=>({name:d.name,declared:Boolean(d.declared),bridgeData:d.source,successor:d.bridge?.successor??null})),assistantBase:inventory.assistantBase,unauthoredRoles:inventory.unauthoredRoles.map(r=>({id:r.id,decision:r.decision})),followUps:inventory.unauthoredRoles.filter(r=>r.decision==='migrate').map(r=>({id:r.id,path:r.from+'/',action:PENDING_ACTION,record:PENDING_FILE})),unfinished:inventory.work.open.length}},r.ok?0:1);}else out(bridgeStatus(root));}
  // Operating modes: the built-in mode is read-only; custom modes and the setting live in .cadence/custom/gardener.
  else if(command==='mode')modeCommand(root);
  // The laws in the entry file: show, write after an update, change by the owner, take back.
  else if(command==='laws'){
   const verb=positional[0]??'show',options={entryFile:projectMode(root).entryFile||'AGENTS.md'},said=flags.said;
   if(positional.length>1||!['show','apply','change','restore'].includes(verb))out({ok:false,usage:'laws [show] | laws apply | laws change --file <new text> --said "<owner\'s words>" --consequence "<what they were told>" | laws restore [--to package|<id>] [--said "<owner\'s words>"]'},2);
   else if(verb==='show'){const r=lawsState(root,options);out({ok:['current','changed','none'].includes(r.state),...r});}
   else if(verb==='apply'){const r=applyLaws(root,options);out(r,r.ok?0:1);}
   else if(verb==='change'){if(typeof flags.file!=='string')throw Error('laws change needs --file with the complete new law text.');const r=changeLaws(root,{...options,text:fs.readFileSync(output(root,flags.file),'utf8'),said,consequence:flags.consequence});out(r,r.ok?0:1);}
   else{const r=restoreLaws(root,{...options,to:flags.to,said});out(r,r.ok?0:1);}
  }
  // Usage-limit guard: show, check a host reading, or change the setting (the user only).
  else if(command==='usage-guard')usageGuardCommand(root);
  else if(command==='updates'){
   if(typeof flags.approve==='string')out(approveUpdate(root,flags.approve));
   else if(typeof flags['approve-major']==='string')out(approveMajorUpgrade(root,flags['approve-major']));
   else out(checkDaily(root,{timeZone:typeof flags.timezone==='string'?flags.timezone:undefined,force:Boolean(flags.check),check:checkAsked}));
  }
  else if(command==='migrate'){
   // Default is a reviewable plan; only --apply PLAN_ID writes, after explicit approval.
   if(flags.apply!==undefined){
    if(typeof flags.apply!=='string')throw Error('migrate --apply requires the reviewed plan ID.');
    const r=applyMigration(root,flags.apply,typeof flags.files==='string'?{files:flags.files.split(',')}:{});out({ok:r.state==='applied',...r},r.state==='applied'?0:1);
   }else{
    let from;
    if(typeof flags.from==='string')from=Object.fromEntries(flags.from.split(',').map(item=>{const at=item.lastIndexOf('@');if(at<=0)throw Error('--from takes package@version items, comma separated.');return [item.slice(0,at),item.slice(at+1)];}));
    out({ok:true,...planMigration(root,from===undefined?{}:{from})});
   }
  }
  else if(command==='helper'){if(positional.length!==1)throw Error('helper requires gardener, plant or create-garden.');read(root,view(root,{ok:true,...loadInstalledContext(root,{helperId:positional[0],...contextFlags()})}));}
  else if(command==='role'){
   if(positional.length!==1)throw Error('role requires one installed role ID.');
   // The Gardener brings the text of test mode itself (showRole), for every role: the package of a role
   // need not know this context.
   {const asked=contextFlags().contexts;if(asked?.includes(TEST_TRIGGER)&&flags.full!==true&&testModuleResource(root)){const rest=asked.filter(c=>c!==TEST_TRIGGER);testAsked=true;if(rest.length)flags.contexts=rest.join(',');else delete flags.contexts;}}
   if(flags.operation!==undefined){if(flags.skill!==undefined||flags.contexts!==undefined)throw Error(`Use --operation alone or with --contexts ${TEST_TRIGGER}, or --skill and --contexts.`);Object.assign(flags,operationFlags(root,positional[0],flags.operation));}
   // Gardener-owned roles (agents/<id>) resolve with their Base layer from the installed Assistant Base.
   // So do the assistants that the project wrote itself.
   if(byMap(root,positional[0]))showRole(root,positional[0])({ok:true,...loadByMap(root,positional[0],contextFlags().contexts??[])});
   else withCaller(root,positional[0],()=>loadInstalledContext(root,{roleId:positional[0],...roleFlags()}),showRole(root,positional[0]));
  }
  else if(command==='brief')brief(root,positional);
  else if(command==='interface'){if(positional.length!==1)throw Error('interface requires one installed role ID.');if(isCustom(root,positional[0]))read(root,{ok:true,...customInterface(root,positional[0])});else withCaller(root,positional[0],()=>loadInstalledContext(root,{roleId:positional[0],...roleFlags(),profile:'contextual',interfaceOnly:true}));}
  else if(command==='delegate-context'){if(positional.length!==1)throw Error('delegate-context requires one installed role ID.');if(isCustom(root,positional[0]))read(root,{ok:true,...customInterface(root,positional[0])});else withCaller(root,positional[0],()=>loadDelegateContext(root,{roleId:positional[0],...roleFlags()}));}
  else if(command==='preferences'){
   // With --spec, the incoming ticket's preferences refresh a missing/stale garden copy and apply to this request.
   if(flags.spec===undefined)out({ok:true,...effectivePreferences(root)});
   else{const ticket=selectedJson(root,flags.spec);const r=ticket?.preferences===undefined?{ok:true,...effectivePreferences(root),gardenCopy:{status:'not-in-ticket'}}:receivePreferences(root,ticket.preferences);out(r,r.ok?0:1);}
  }
  else if(command==='garden-preferences'){const ticket=selectedJson(root,flags.spec);const r=ticket?.preferences===undefined?{ok:false,status:'returned-unexecuted',missing:['preferences'],writes:[]}:gardenCopy(root,ticket.preferences,{check:Boolean(flags.check)});out(r,r.ok?0:1);}
  else if(command==='delegate-task')sendTicket(root);
  else if(command==='delegate-confirm'){const r=confirmQueued({project:root,requestId:flags['request-id'],receiver:flags.receiver,assignment:flags.assignment,confirmedAt:flags['confirmed-at'],evidence:typeof flags.evidence==='string'?flags.evidence:undefined});out(r,r.ok?0:1);}
  // Intake as code: a delegate's question needs sources_checked with the handoff read; the handoff answers what it holds.
  else if(command==='assignment-event'){const spec=selectedJson(root,flags.spec),r=intakeEvent({project:root,requestId:spec.requestId,event:spec.event,...(typeof flags['run-id']==='string'?{runId:flags['run-id']}:{})});out(r,r.ok?0:1);}
  else if(command==='assignment-answer'){const r=relayAnswer({project:root,...selectedJson(root,flags.spec)});out(r,r.ok?0:1);}
  else if(command==='assignment-area-hop'){const r=forwardAreaHop({project:root,...selectedJson(root,flags.spec)});out(r,r.ok?0:1);}
  else if(command==='assignment-stub'){const r=resumeOnStub({project:root,...selectedJson(root,flags.spec)});out(r,r.ok?0:1);}
  else if(command==='assignment-escalate'){const r=escalateToHuman({project:root,...selectedJson(root,flags.spec)});out(r,r.ok?0:1);}
  // Chain of command: record a delegate addressing the user; after a second breach, the successor ticket.
  else if(command==='assignment-breach'){const spec=selectedJson(root,flags.spec),r=recordBreach({project:root,requestId:spec.requestId,breach:spec.breach});out(r,r.ok?0:1);}
  else if(command==='assignment-replace'){const r=replacementTicket({project:root,...selectedJson(root,flags.spec)});out(r,r.ok?0:1);}
  else if(command==='assignment-close'){const r=closeQuestionCard({project:root,...selectedJson(root,flags.spec)});out(r,r.ok?0:1);}
  else if(command==='assignment-clear'){const r=clearHumanMark({project:root,...selectedJson(root,flags.spec)});out(r,r.ok?0:1);}
  // A delegate's question is answered from the handoff and the sources first; an answer already in the handoff records a handoff-not-read finding.
  else if(command==='question-resolve'){const r=resolveQuestion({project:root,...selectedJson(root,flags.spec),...(typeof flags['run-id']==='string'?{runId:flags['run-id']}:{})});out(r,r.ok?0:1);}
  else if(command==='findings'){const r=listFindings({project:root,runId:typeof flags['run-id']==='string'?flags['run-id']:undefined});out(r,r.ok?0:1);}
  else if(command==='question-card'){const r=getQuestionCard({project:root,request_id:flags['request-id']});out(r,r.ok?0:1);}
  else if(command==='question-cards'){const r=listOpenQuestionCards({project:root,escalatedItem:flags['escalated-item']});out(r,r.ok?0:1);}
  else if(command==='assignment-state'){const r=flags.history?{ok:true,...rebuildState(selectedJson(root,flags.history))}:trackedState({project:root,requestId:flags['request-id']});out(r,r.ok?0:1);}
  else if(command==='accept-result'){const r=verifyResult({project:root,...selectedJson(root,flags.spec)});out(r,r.ok?0:1);}
  else if(command==='request-revision'){const r=requestRevision({project:root,...selectedJson(root,flags.spec)});out(r,r.ok?0:1);}
  else if(command==='accept-answer'){const r=answerAcceptanceQuestion({project:root,...selectedJson(root,flags.spec)});out(r,r.ok?0:1);}
  else if(command==='accept-comment'){const r=recordCommentLink({project:root,requestId:flags['request-id'],revision:flags.revision,link:flags.link});out(r,r.ok?0:1);}
  // Unattended runs park questions instead of asking; `parked` is the end-of-run report.
  // The question goes inline (`park "<question>" [--item --owner --why --options a,b]`) or in a --spec file.
  else if(command==='park'){const spec=flags.spec!==undefined?selectedJson(root,flags.spec):{question:positional.join(' ')||(typeof flags.question==='string'?flags.question:''),...(typeof flags.item==='string'?{item:flags.item}:{}),...(typeof flags.owner==='string'?{owner:flags.owner}:{}),...(typeof flags.why==='string'?{why:flags.why}:{}),...(typeof flags.recommendation==='string'?{recommendation:flags.recommendation}:{}),...(typeof flags.options==='string'?{options:flags.options.split(',').map(o=>o.trim()).filter(Boolean)}:{})};const r=park(root,unattended(),spec);out(r,r.ok?0:1);}
  else if(command==='parked'){const r=parkedReport(root,unattended());out(r,r.ok?0:1);}
  else if(command==='discover')out(discover({project:root}));
  else if(command==='children')out(children({project:root}));
  else if(command==='delegate')out(delegate({project:root,child:flags.child,request:typeof flags.request==='string'?flags.request:positional.join(' ')}));
  else if(command==='route'){
   const request=positional.join(' ');
   if(!request)out({ok:false,error:'Give the request to route, in quotes.'},2);
   else{
    const u=unattended(),ext=isGardenerOnlyGarden(root)?extensionIntent(request,extensionCatalog(root)):null;
    // Unattended: every route answer carries the run's rule, so an assistant that skipped conduct still parks.
    const routeOut=body=>out(u.active?{...body,unattended:u}:body);
    // Gardener-only garden: adding a catalogued extension is `add`, which needs the owner's yes.
    // Unattended, that consent question is parked; nothing is looked up or installed here.
    if(ext){
     const r={action:'add',skill:null,confidence:'confident',owner:'gardener',run_by:'gardener',candidates:[],extension:ext.id,package:ext.package,access:ext.access,command:'cadence-gardener add '+ext.id,consent:'required',
      meta:{why:'this garden has only the Gardener; '+ext.id+' is added with add, which shows what it downloads and installs only after the owner agrees'}};
     if(u.active){const p=park(root,u,{question:'Add '+ext.id+' ('+ext.package+')? It downloads and installs code; run cadence-gardener add '+ext.id+' --yes to agree.',item:ext.package,owner:'user',options:['add','do not add'],source:'route'});routeOut({ok:true,request,...r,consent:'parked',asked:false,parked:p.entry,report:u.report,writes:p.writes,setup:setup(root)});}
     else routeOut({ok:true,request,...r,setup:setup(root)});
    }else{
    const custom=customAssistants(root,plantOrNull(root)),r=customRoute(withPublisher(root,route(request,[...loadSkills(root),...customEntries(custom)])),custom,id=>briefCommand(root,id));
    // Unattended: the router's question is parked in the run report; the run goes on without it.
    if(u.active&&r.action==='ask'){const question=r.meta?.question||'Which flow should handle this request: '+JSON.stringify(request)+'?';const p=park(root,u,{question,item:r.refs?.map(x=>x.key||x.item||'#'+x.number).join(', ')||null,owner:'user',options:(r.candidates||[]).map(c=>c.skill??c.assistant),source:'route'});routeOut({ok:true,request,...r,action:'park',asked:false,parked:p.entry,report:u.report,writes:p.writes,setup:setup(root)});}
    else routeOut({ok:true,request,...r,setup:setup(root)});
    }
   }
  }else if(command==='context'){
   if(positional.length!==1)throw Error('context requires one selected capability ID.');
   read(root,{ok:true,...loadTaskContext(root,positional[0],{...contextFlags(),...(flags.flow!==undefined?{flowId:flags.flow}:{})})});
  }else if(command==='roles'){
   // Who works here: the installed roles by ID, and the project's own assistants with their operations.
   const plant=plantOrNull(root),refused=refusedAssistants(root,plant).map(r=>r.message);
   read(root,{ok:true,roles:[...new Set([...ownRoleIds(),...(plant?.roles?.()||[]).map(r=>r.id)])].sort(),...(plant===null?{not_loaded:`The installed process package cannot load, so its roles and the project's own assistants are not listed here. Run: ${commandPrefix(root)}doctor`}:{}),...(refused.length?{not_used:refused}:{}),project_assistants:customAssistants(root,plant).map(({checkedWith,...a})=>({...a,...(a.problem?{}:{start:briefCommand(root,a.id)})}))},{key:'project_assistants'});
  }else if(command==='skills'){
   const s=setup(root);read(root,{ok:true,setup:s,skills:loadSkills(root).map(k=>({name:k.name,entry:k.entry,path:k.path,source:k.source,routable:k.routable,owner:k.owner,run_by:k.run_by,ready:k.routable?(k.readiness?.status || 'check the skill own prerequisites'):'gardener',description:k.description,status:k.status,prerequisites:k.prerequisites||[],readiness:k.readiness||null,task_context:k.task_context||null}))},{key:'skills'});
  }else if(command==='status'){
   let state=null;try{state=JSON.parse(fs.readFileSync(output(root,'.cadence/bootstrap.json'),'utf8'));}catch{}
   out({ok:true,project:root,mode:modeReceipt(root,projectMode(root)),bootstrap:state,setup:setup(root),skills:loadSkills(root).length,gardeners:children({project:root}),orientation:discover({project:root}),extensions:extensionSummary(installedExtensions(root)),activated:false});
  }else out({ok:false,error:'Commands: bridge, create-garden, prepare, suggest, doctor, hooks, guard, interpret-check, plant-state, bootstrap, discover, children, delegate, delegate-task, preferences, garden-preferences, delegate-confirm, assignment-event, assignment-answer, assignment-area-hop, assignment-stub, assignment-escalate, assignment-breach, assignment-replace, assignment-close, assignment-clear, question-card, question-cards, question-resolve, findings, assignment-state, accept-result, accept-answer, accept-comment, request-revision, route, skills, status, conduct, park, parked, updates, migrate, helper, role, roles, import-workspace, output-preflight, mirror-preflight, mode, usage-guard; extension commands: '+extensionList(requested)+'.'},2);
 }
}catch(error){out({ok:false,error:error.message,...(error.phase?{phase:error.phase,partial:error.partial}:{}),...(error.conflicts?{conflicts:error.conflicts}: {})},1);}
