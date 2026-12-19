// What a role reads at its start (`role <id>`). The resolver selects the texts; this file only
// orders them, so nothing it selected can get lost: the protections and the role's own text
// first, then the texts of the operation, and every text for a later moment is named in one line
// with that moment and the command that prints it. A text this file does not know is never
// dropped or put off: it belongs to the operation.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {ANSWER_LIMIT,units} from './readable.mjs';
import {take} from './sections.mjs';

const BOUNDARY='bootstrap/references/role-boundary.md';
const CORE='instructions/assistant-core.md';
const DIRECTORY='bootstrap/references/directory-boundary.md';
const RULES='bootstrap/references/own-rules.md';
const STRICT='bootstrap/references/strict-execution.md';

// Texts for a later moment. `when` is something the assistant notices itself. `contexts`: asking
// for one of these operations makes its texts part of the start.
export const MOMENTS=Object.freeze([
 {id:'cards',when:'before you send a result, a question or a request to another assistant',contexts:['request.receive','base-assistant.cards'],paths:['agents/base-assistant/modules/cards-and-callbacks.md','instructions/delegation-status.md']},
 {id:'questions',when:'before you ask anyone a question',contexts:['human.ask','question.send'],paths:['cadence-patterns/patterns/19-ask-only-what-the-human-holds.md','cadence-patterns/patterns/20-question-climbs-the-owner-chain.md']},
 {id:'helpers',when:'before you start another helper or hand work to one',contexts:['agent.delegate','task.delegate','temporary.prepare'],paths:['bootstrap/references/coordination.md','instructions/parallel-agents.md','docs/process/assistant-execution.md','instructions/compute-budget.md']},
 {id:'rules',when:'when the person tells you how to work from now on',contexts:[],paths:[RULES]},
 {id:'plan',when:'before you record, change or finish an entry of the work plan',contexts:[],paths:['bootstrap/references/work-plan.md']},
 {id:'finish',when:'before you say that it is done',contexts:['work.finish'],sections:[{path:STRICT,sections:['Recording, delegation and acceptance']}],paths:[]},
 {id:'run-log',when:'before you write a run log, or when the task says it is a test',contexts:['run.record','execution.test'],paths:['instructions/skill-execution-log.md','instructions/execution-context.md']},
 {id:'services',when:'before you use an outside service, or when the host lacks a tool you need',contexts:[],paths:['instructions/deployment-bindings.md','instructions/runtime-compatibility.md']},
 {id:'assistants',when:'before you write or change the definition of an assistant, or adopt a release',contexts:['assistant.author','release.adopt'],paths:['cadence-patterns/concepts/assistant.md','cadence-patterns/templates/assistant.md','agents/base-assistant/modules/startup-and-rollout.md']},
 {id:'gardener',when:'when you need to know how the Gardener of this project works',contexts:[],paths:['bootstrap/core.md']},
]);

const isMap=r=>/(^|[/.])context-map\.json$/.test(r.path);
const size=v=>JSON.stringify(v).length;
const idOf=list=>createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0,12);

const packageRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
// `absolute` is the file in the project, so that the answer names a path its reader can open.
const ownText=file=>root=>({owner:'@cadence-garden/gardener',path:file,absolute:path.join(root,'node_modules/@cadence-garden/gardener',file),layer:'gardener',content:fs.readFileSync(path.join(packageRoot,file),'utf8')});
export const boundaryText=ownText(BOUNDARY),rulesText=ownText(RULES);

// The rules that the person registered for this project (cadence.projectAdditions), as far as this
// role has them: `now` belongs to the start, `moments` to a later moment, `elsewhere` names the rest
// with the command that shows it. `files(contexts)` returns the texts of the project for them.
const START=['request.receive','work.start','work.resume'];
export function ownRules(additions,{roleId,contexts=[],operation,ownsOperation=()=>false,files}){
 const mine=additions.filter(a=>(!a.roleId||a.roleId===roleId)&&a.path!=='AGENTS.md'),asked=new Set(contexts),now=[],moments=new Map(),elsewhere=[];
 const here=a=>files(a.contexts??[]).find(f=>f.path===a.path);
 for(const a of mine){
  if(a.flowId)continue; // a Flow loads its own rules
  if(a.capabilityId&&a.capabilityId!==operation){if(operation===undefined&&(a.roleId||ownsOperation(a.capabilityId)))elsewhere.push({path:a.path,operation:a.capabilityId});continue;}
  const bound=a.contexts??[],moment=MOMENTS.filter(m=>bound.some(c=>m.contexts.includes(c)));
  if(!bound.length||bound.some(c=>asked.has(c))||moment.some(m=>m.contexts.some(c=>asked.has(c)))||(a.roleId&&bound.some(c=>START.includes(c)))){const f=here(a);if(f)now.push(f);}
  else if(moment.length){const f=here(a);if(f)for(const m of moment)moments.set(m.id,[...(moments.get(m.id)||[]),f]);}
  else if(a.roleId)elsewhere.push({path:a.path,context:bound[0]});
 }
 return {now,moments,elsewhere};
}

// Every selected text has one place: in the start, at a moment, or as an index that is not a
// text to act on (a context map). `maps` is returned so that a check can account for all texts.
// `entry`: the file of the role's own text as its catalog names it.
export function orderRole(resources,{roleId,entry,contexts=[],boundary,keep=[],rules,first=0}){
 const asked=new Set(contexts),moments=MOMENTS.filter(m=>!keep.includes(m.id)&&!m.contexts.some(c=>asked.has(c)));
 const parts=moments.filter(m=>m.sections).map(m=>({id:m.id,texts:m.sections}));
 const later=new Map(),maps=[],start=[],seen=new Set();
 for(const r of resources){
  const key=r.absolute||(r.owner||'')+'\0'+r.path;if(seen.has(key))continue;seen.add(key);
  if(isMap(r)){maps.push(r);continue;}
  const moment=r.layer==='project'?null:moments.find(m=>m.paths.includes(r.path));
  if(moment){if(!later.has(moment.id))later.set(moment.id,[]);later.get(moment.id).push(r);}
  else{
   const {kept,taken}=r.layer==='project'?{kept:r,taken:[]}:take(r,parts);
   for(const [id,piece] of taken)later.set(id,[...(later.get(id)||[]),piece]);
   if(kept)start.push(kept);
  }
 }
 const own=`agents/${roleId}/`;
 // The order in which the start is read.
 const rank=r=>{
  if(r.path===CORE)return 0;
  if(r.path===(entry||own+'core.md'))return 2;
  if(r.layer==='parent')return 3;
  if(r.path==='agents/base-assistant/core.md')return 4;
  if(r.path===DIRECTORY)return 5;
  if(r.path.startsWith(own))return 6;
  if(r.layer==='project')return early.has(r)?1.5:9; // a rule of the person right after the protections, as far as there is room
  return r.path===STRICT?8:7;
 };
 const early=new Set();let room=first;
 if(rules){
  for(const f of rules.now)if(!start.some(r=>r.absolute===f.absolute))start.push(f);
  const given=new Set(rules.now.map(f=>f.absolute));
  for(const r of start)if(given.has(r.absolute)&&size(r.content)<=room){early.add(r);room-=size(r.content);}
  for(const [id,list] of rules.moments)later.set(id,[...(later.get(id)||[]),...list.filter(f=>!start.some(r=>r.absolute===f.absolute))]);
 }
 const ranked=[...(boundary?[[boundary,1]]:[]),...start.map(r=>[r,rank(r)])].map(([r,n],i)=>({r,n,i}));
 return {start:ranked.sort((a,b)=>a.n-b.n||a.i-b.i).map(x=>x.r),later:new Map(MOMENTS.filter(m=>later.has(m.id)).map(m=>[m.id,later.get(m.id)])),maps};
}

// `command`: the command that was run, without --from, --of and --text.
// `operations`: the Skills of the role, when the call named no operation. `plain`: the command
// without its contexts, because an operation stands alone.
export function roleStart(value,{roleId,contexts=[],operations=[],boundary,keep=[],rules,command,plain=command,bare=plain,from,of,text,root,limit=ANSWER_LIMIT}){
 // The person's rules take at most a third of an answer before the role's own text.
 const {start,later}=orderRole(value.resources,{roleId,entry:value.role?.entry,contexts,boundary,keep,rules,first:limit/3});
 // A path as the reader opens it from the project; a file outside it keeps its full path.
 const file=r=>{if(!r.absolute)return r.path;const rel=root?path.relative(root,r.absolute):null;return rel&&!rel.startsWith('..')&&!path.isAbsolute(rel)?rel.split(path.sep).join('/'):r.absolute;};
 const entry=({path:_,absolute,owner,layer,revision,inheritedFrom,module,sections,later_sections,...rest},full)=>({path:file(full),...(sections?{sections}:{}),...(layer==='project'?{layer}:{}),...rest});
 if(text!==undefined&&!later.has(text))return {ok:false,error:`No text group "${text}" for this call. It has: ${[...later.keys()].join(', ')}.`};
 const self=text===undefined?command:`${command} --text ${text}`;
 // Only a text that alone is longer than an answer is split; a long project file is named.
 const most=Math.max(2000,limit-1500);
 const entries=list=>list.flatMap(r=>units([r],r.layer==='project'?limit:most*2)).map(r=>entry(r,r));
 const withRules=list=>list?.length?` (with the project's own rules: ${list.map(file).join(', ')})`:'';
 const by_need=text===undefined?[...[...later.keys()].map(g=>`${MOMENTS.find(m=>m.id===g).when}${withRules(rules?.moments.get(g))}: ${command} --text ${g}`),
  ...(rules?.elsewhere||[]).map(x=>x.operation?`for the operation ${x.operation}${withRules([x])}: ${plain} --operation ${x.operation}`:`when ${x.context} applies${withRules([x])}: ${bare} --contexts ${x.context}`)]:[];
 const ruled=new Map((text===undefined&&rules?.now||[]).map(f=>[file(f),f.content.length]));
 // Nobody looks for a text when the work seems done: the last answer of the start ends with it.
 const ending=text===undefined&&later.has('finish')?`Before you say that it is done, run: ${command} --text finish`:null;
 const answer=(list,id,at,end)=>{
  const total=list.length,opening=at===0&&text===undefined;
  const next=end<total?`${text===undefined?'Before you change anything':'Before you go on'}, run: ${self} --from ${end} --of ${id}`:null;
  const files=list.slice(at,end).filter(e=>e.omitted).map(e=>e.path);
  // A rule of the person that has no room in the first answer is named there.
  const waiting=opening?list.filter((e,i)=>ruled.has(e.path)&&(i>=end||e.omitted)).map(e=>`${e.path} (${ruled.get(e.path)} characters)${e.omitted?': read this file':''}`):[];
  return {
   first:next??(text===undefined?'These are the last texts for your start.':'This is the whole text for this moment.'),
   ok:true,
   ...(opening?{role:roleId,...(value.callerCheck?{callerCheck:value.callerCheck}:{})}:{}),
   ...(opening&&operations.length?{operations:`Is your task one of these? Then run this instead, with its name: ${plain} --operation <name>. Names: ${operations.join(', ')}`}:{}),
   ...(waiting.length?{own_rules:{note:'Rules of the project for you that had no room here. They apply from your first action on; they come with the next command, or are files to read.',files:waiting}}:{}),
   ...(files.length?{read_files:files}:{}),
   ...(opening&&(list.some(e=>e.layer==='project')||rules?.moments.size||rules?.elsewhere.length)?{precedence:'A text with layer "project" is the project\'s own: where it differs from a package text, it applies, except that it never grants what the protections forbid.'}:{}),
   resources:list.slice(at,end),
   ...(opening&&by_need.length?{by_need}:{}),
   ...(next?{last:next}:ending?{last:ending}:{}),
  };
 };
 const stop=(list,id,at)=>{let end=at+1;while(end<list.length&&size(answer(list,id,at,end+1))<=limit)end++;return end;};
 const count=list=>{let n=0;for(let at=0;at<list.length;n++)at=stop(list,'0'.repeat(12),at);return n;};
 // The order may change only where it saves an answer: strict execution then comes before the Skill.
 let list=entries(text===undefined?start:later.get(text));
 if(text===undefined){const strict=start.find(r=>r.path===STRICT),task=start.findIndex(r=>/SKILL\.md$/.test(r.path));
  if(strict&&task>0){const rest=start.filter(r=>r!==strict),other=entries([...rest.slice(0,task),strict,...rest.slice(task)]);if(count(other)<count(list))list=other;}}
 const id=idOf(list),total=list.length;
 if(from!==undefined){
  if(of!==undefined&&of!==id)return {ok:false,error:'The texts changed since the first answer. Start again: '+self};
  if(!Number.isInteger(from)||from<1||from>=total)return {ok:false,error:`--from takes a number from 1 to ${total-1}. Start again: ${self}`};
 }
 const at=from??0;
 return answer(list,id,at,stop(list,id,at));
}
