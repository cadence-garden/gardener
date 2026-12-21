// The assistants that the project wrote itself (.cadence/custom/agents/<id>/): what `roles`, `conduct`,
// `route`, `delegate-context` and `doctor` say about them. Their texts load with `role <id>` (role.mjs).
import fs from 'node:fs';
import path from 'node:path';
import {CUSTOM,PROJECT,checkProjectRole,customDir,customRoleIds,installedRoleIds,ownRoleIds,roleRevision} from './role.mjs';

const line=(text,max=240)=>{const t=String(text||'').replace(/\s+/g,' ').trim();return t.length>max?t.slice(0,max-3).trimEnd()+'...':t;};
const textOf=file=>{try{return fs.readFileSync(file,'utf8');}catch{return '';}};
// One sentence on what it is for: from its map, else its interface, else the first text of its core.
function responsibilityOf(dir,map){
 const stated=map.authored?.responsibility;if(typeof stated==='string'&&stated.trim())return line(stated);
 const given=textOf(path.join(dir,'interface.md')).match(/^[-*]?\s*\**Responsibility:?\**:?\s*(.+(?:\r?\n[ \t]+\S.*)*)/mi);if(given)return line(given[1]);
 return line(textOf(path.join(dir,'core.md')).replace(/^---\r?\n[\s\S]*?\r?\n---/,'').split(/\r?\n\s*\r?\n/).map(t=>t.trim()).find(t=>t&&!t.startsWith('#')));
}
// Every assistant of the project by ID, with its operations; one that cannot load has `problem`, in the
// words of `role`.
export function customAssistants(root,plant){
 return customRoleIds(root,plant).map(id=>{
  const base=customDir(root),dir=path.join(base,'agents',id);
  try{
   const {map,extends:parent}=checkProjectRole(root,id,plant);
   return {id,responsibility:responsibilityOf(dir,map),operations:[...new Set(map.modules.map(m=>m.triggers[0]))],parent:parent.id,checkedWith:parent.revision??null};
  }catch(error){return {id,responsibility:'',operations:[],problem:error.message};}
 });
}
// Where a person reads the form of such an assistant.
const FORM='Its form is described in node_modules/@cadence-garden/gardener/bootstrap/skills/gardener/custom-team.md. Entries for it in package.json can stay.';
// Folders under .cadence/custom/agents that are not an assistant here, each with the reason.
export function refusedAssistants(root,plant){
 const base=customDir(root),installed=installedRoleIds(plant),complete=new Set(ownRoleIds(base));
 let names;try{names=fs.readdirSync(path.join(base,'agents'),{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name).sort();}catch{return [];}
 const unbuilt=id=>fs.existsSync(path.join(base,'agents',id,'definition.md'))&&!fs.existsSync(path.join(base,'agents',id,'context-map.json'));
 return names.flatMap(id=>unbuilt(id)&&!installed.has(id)?[{id,message:`${CUSTOM}/agents/${id} is described but not built yet: it has a definition.md and no context-map.json. Write its other files from definition.md first. ${FORM}`}]:!complete.has(id)?[{id,message:`${CUSTOM}/agents/${id} is not an assistant yet: it has no context-map.json, or its name is not lowercase letters, digits and dashes. ${FORM}`}]
  :installed.has(id)?[{id,message:`${CUSTOM}/agents/${id} is not used: ${id} is an installed role. Rename the folder and the IDs in it. Rules that change the installed role belong in ${CUSTOM}/rules/.`}]:[]);
}
// What `doctor` says. An assistant last checked with other texts of its parent works on.
// `baseRevision(id)`: the revision of an installed parent, or null.
export function customWarnings(root,plant,baseRevision=()=>null){
 const ids=customRoleIds(root,plant);
 return [...refusedAssistants(root,plant).map(r=>r.message),...customAssistants(root,plant).flatMap(a=>{
  if(a.problem)return [`The assistant ${a.id} of this project cannot load: ${a.problem}`];
  const now=!a.checkedWith?null:ids.includes(a.parent)?roleRevision(a.parent,customDir(root),PROJECT):ownRoleIds().includes(a.parent)?roleRevision(a.parent):baseRevision(a.parent);
  return !now||now===a.checkedWith?[]:[`The assistant ${a.id} of this project was last checked with other texts of ${a.parent}. It works with the installed ones; check it again when convenient.`];
 })];
}
const sentence=t=>t&&!/[.!?]$/.test(t)?t+'.':t;
const describe=a=>a.problem?`${a.id}: cannot load (${a.problem})`:`${a.id}: ${sentence(a.responsibility)}${a.operations.length?` Operations: ${a.operations.join(', ')}.`:''}`;
// The lines of `conduct`: its first answer has room for a few; `roles` prints them all.
export function customIndex(list,{brief,roles},most=2400){
 if(!list.length)return {};
 const shown=[];let room=most;
 for(const a of list){const t=describe(a);if(t.length>room)break;room-=t.length;shown.push(t);}
 const rest=list.slice(shown.length).map(a=>a.id),names=rest.slice(0,20);
 return {project_assistants:{note:`This project's own assistants. Work that one of them is responsible for goes to it: ${brief} prints the first lines of its task.`,assistants:shown,...(rest.length?{more:`${rest.length} more: ${names.join(', ')}${rest.length>names.length?', ...':''}. Run ${roles} to read what each is for.`}:{})}};
}
// As `route` compares requests: one entry for each assistant that can load.
export const customEntries=list=>list.filter(a=>!a.problem).map(a=>({name:a.id,description:`${a.responsibility} ${a.operations.join(' ').replace(/[.-]/g,' ')}`,source:PROJECT,entry:'custom',owner:a.id,run_by:'assistant',status:null,routable:true,operations:a.operations}));
// The answer of `route` for such an entry names an assistant, not a Skill.
export function customRoute(result,list,brief){
 const byId=new Map(list.map(a=>[a.id,a])),candidates=(result.candidates||[]).map(c=>byId.has(c.skill)&&c.owner===c.skill?{assistant:c.skill,operations:byId.get(c.skill).operations,...c,skill:null}:c);
 const chosen=result.action==='run'&&result.owner===result.skill?byId.get(result.skill):null;
 if(!chosen)return {...result,...(result.candidates?{candidates}:{})};
 return {...result,skill:null,assistant:chosen.id,operations:chosen.operations,candidates,command:brief(chosen.id),meta:{...result.meta,why:`${chosen.id} is an assistant of this project and is responsible for this: give it the task, with --operation when one of its operations fits`}};
}
