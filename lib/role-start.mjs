// What a role reads at its start (`role <id>`). The resolver selects the texts; this file only
// orders them, so nothing it selected can get lost: the protections, the person's rules and the
// role's own text first, then the steps of the operation, because a helper may act on the first
// answer alone; then the general rules, and every text for a later moment is named in one line
// with that moment and the command that prints it. A text this file does not know is never
// dropped or put off: it belongs to the operation.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {ANSWER_LIMIT,headings,laterMoments,units} from './readable.mjs';
import {take} from './sections.mjs';

const BOUNDARY='bootstrap/references/role-boundary.md';
const CORE='instructions/assistant-core.md';
const DIRECTORY='bootstrap/references/directory-boundary.md';
const RULES='bootstrap/references/own-rules.md';
const STRICT='bootstrap/references/strict-execution.md';
export const HELPER='agents/base-assistant/modules/temporary-work.md';

// Texts for a later moment. `when` is something the assistant notices itself. `contexts`: asking
// for one of these operations makes its texts part of the start.
export const MOMENTS=Object.freeze([
 {id:'ticket',when:'when you check the card of your task, or fill in its result',contexts:[],paths:[]}, // the texts come with the task (`tickets`)
 {id:'cards',when:'before you send a result, a question or a request to another assistant',contexts:['request.receive','base-assistant.cards'],paths:['agents/base-assistant/modules/cards-and-callbacks.md','instructions/delegation-status.md']},
 {id:'questions',when:'before you ask anyone a question',contexts:['human.ask','question.send'],paths:['cadence-patterns/patterns/19-ask-only-what-the-human-holds.md','cadence-patterns/patterns/20-question-climbs-the-owner-chain.md']},
 {id:'helpers',when:'before you start another helper or hand work to one',contexts:['agent.delegate','task.delegate','temporary.prepare'],paths:[HELPER,'bootstrap/references/coordination.md','instructions/parallel-agents.md','docs/process/assistant-execution.md','instructions/compute-budget.md']},
 {id:'rules',when:'when the person tells you how to work from now on',contexts:[],paths:[RULES]},
 {id:'plan',when:'before you record, change or finish an entry of the work plan',contexts:[],paths:['bootstrap/references/work-plan.md']},
 {id:'finish',when:'before you say that it is done',contexts:['work.finish'],sections:[{path:STRICT,sections:['Recording, delegation and acceptance']}],paths:[]},
 {id:'run-log',when:'before you write a run log',contexts:['run.record'],paths:['instructions/skill-execution-log.md','instructions/execution-context.md']},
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
// The module of Assistant Base on starting a helper. The resolver selects it only for the operation
// `temporary.prepare`, but the start names that moment to every role, so its text has to come with it.
export function helperText(root,resources){
 const absolute=path.join(root,'node_modules/@cadence-garden/assistant-base/payload',HELPER);
 return resources.some(r=>r.path===HELPER)||!fs.existsSync(absolute)?[]:[{owner:'@cadence-garden/assistant-base',path:HELPER,absolute,layer:'baseline',content:fs.readFileSync(absolute,'utf8')}];
}

// The rules that the person registered for this project (cadence.projectAdditions), as far as this
// role has them: `now` belongs to the start, `moments` to a later moment, `elsewhere` names the rest
// with the command that shows it. `files(contexts)` returns the texts of the project for them.
const START=['request.receive','work.start','work.resume'];
export function ownRules(additions,{roleId,contexts=[],operation,flow,ownsOperation=()=>false,files}){
 const loaded=[operation??[]].flat(); // the task, with the Skills whose texts belong to it
 const mine=additions.filter(a=>(!a.roleId||a.roleId===roleId)&&a.path!=='AGENTS.md'),asked=new Set(contexts),now=[],moments=new Map(),elsewhere=[],bound=new Set(mine.filter(a=>a.roleId||a.capabilityId).map(a=>a.path));
 const here=a=>files(a.contexts??[]).find(f=>f.path===a.path);
 for(const a of mine){
  // A rule for a Flow comes with that Flow (`--flow`); a role without it says where its rule is.
  if(a.flowId&&a.flowId!==flow){if(a.roleId&&flow===undefined&&(!a.capabilityId||loaded.includes(a.capabilityId)))elsewhere.push({path:a.path,flow:a.flowId});continue;}
  if(a.capabilityId&&!loaded.includes(a.capabilityId)){if(!loaded.length&&(a.roleId||ownsOperation(a.capabilityId)))elsewhere.push({path:a.path,operation:a.capabilityId});continue;}
  const when=a.contexts??[],moment=MOMENTS.filter(m=>when.some(c=>m.contexts.includes(c)));
  if(!when.length||when.some(c=>asked.has(c))||moment.some(m=>m.contexts.some(c=>asked.has(c)))||(a.roleId&&when.some(c=>START.includes(c)))){const f=here(a);if(f)now.push(f);}
  else if(moment.length){const f=here(a);if(f)for(const m of moment)moments.set(m.id,[...(moments.get(m.id)||[]),f]);}
  else if(a.roleId)elsewhere.push({path:a.path,context:when[0]});
 }
 return {now,moments,elsewhere,bound};
}

// Every selected text has one place: in the start, at a moment, or as an index that is not a
// text to act on (a context map). `maps` is returned so that a check can account for all texts.
// `entry`: the file of the role's own text as its catalog names it.
export function orderRole(resources,{roleId,entry,contexts=[],boundary,keep=[],rules,first=0,task=false,tickets=[]}){
 const asked=new Set(contexts),moments=MOMENTS.filter(m=>!keep.includes(m.id)&&!m.contexts.some(c=>asked.has(c)));
 const parts=moments.filter(m=>m.sections).map(m=>({id:m.id,texts:m.sections}));
 const later=new Map(),maps=[],start=[],seen=new Set();
 for(const r of resources){
  const key=(r.layer==='laws'?'laws\0':'')+(r.absolute||(r.owner||'')+'\0'+r.path);if(seen.has(key))continue;seen.add(key);
  if(isMap(r)){maps.push(r);continue;}
  const moment=r.layer==='project'?null:moments.find(m=>m.paths.includes(r.path));
  if(moment){if(!later.has(moment.id))later.set(moment.id,[]);later.get(moment.id)[r.path===HELPER?'unshift':'push'](r);}
  else{
   const {kept,taken}=r.layer==='project'?{kept:r,taken:[]}:take(r,parts);
   for(const [id,piece] of taken)later.set(id,[...(later.get(id)||[]),piece]);
   if(kept)start.push(kept);
  }
 }
 if(tickets.length)later.set('ticket',tickets);
 const own=`agents/${roleId}/`;
 // The order in which the start is read.
 const rank=r=>{
  if(r.layer==='laws')return 1.2; // right after the protections (lib/laws.mjs): a host may not show a helper the entry file
  if(r.path===CORE)return task?2.65:2.9; // general rules: behind the steps of the task
  if(r.path===(entry||own+'core.md'))return 2;
  if(r.layer==='parent')return 3;
  if(r.path.startsWith('agents/base-assistant/'))return 4;
  if(r.path===DIRECTORY)return 5;
  if(r.path.startsWith(own)&&!/SKILL\.md$/.test(r.path))return task?2.6:6;
  if(r.layer==='project')return early.has(r)?1.5:9; // a rule of the person right after the protections, as far as there is room
  return r.path===STRICT?8:!task?7:/SKILL\.md$/.test(r.path)?2.5:2.7;
 };
 const early=new Set();let room=first;
 if(rules){
  for(const f of rules.now)if(!start.some(r=>r.absolute===f.absolute))start.push(f);
  const given=new Set(rules.now.map(f=>f.absolute));
  for(const r of start)if(given.has(r.absolute)&&size(r.content)<=room){early.add(r);room-=size(r.content);}
  for(const [id,list] of rules.moments)later.set(id,[...(later.get(id)||[]),...list.filter(f=>!start.some(r=>r.absolute===f.absolute))]);
 }
 const ranked=[...(boundary?[[boundary,1]]:[]),...start.map(r=>[r,rank(r)])].map(([r,n],i)=>({r,n,i}));
 ranked.sort((a,b)=>a.n-b.n||a.i-b.i);
 return {start:ranked.map(x=>x.r),task:new Set(ranked.filter(x=>x.n===2.5||x.n===2.6).map(x=>x.r)),later:new Map(MOMENTS.filter(m=>later.has(m.id)).map(m=>[m.id,later.get(m.id)])),maps};
}

// `command`: the command that was run, without --from, --of and --text.
// `operations`: what the role can be asked to do, when the call named no operation. The answer then
// opens with them, each with its command: its own texts do not say that the text of the task is missing. `plain`: the command
// without its contexts, because an operation stands alone. `notice`: the text or the line about test mode
// (execution-mode.mjs); it opens the first answer. `testing`: the command asked for a test, so every command named here does too.
export function roleStart(value,options){
 const {roleId,contexts=[],operations=[],boundary,keep=[],rules,missing:lost={},command,plain=command,bare=plain,from,of,text,root,limit=ANSWER_LIMIT,share=limit/3,notice={},testing=false,tickets=[],skills=[],forms=[],procedure={}}=options;
 const tested=testing?' --contexts execution.test':'';
 // The person's rules take at most a third of an answer before the role's own text (`share`).
 const {start,later,task}=orderRole(value.resources,{roleId,entry:value.role?.entry,contexts,boundary,keep,rules,first:share,task:!operations.length,tickets});
 // A path as the reader opens it from the project; a file outside it keeps its full path.
 const file=r=>{if(!r.absolute)return r.path;const rel=root?path.relative(root,r.absolute):null;return rel&&!rel.startsWith('..')&&!path.isAbsolute(rel)?rel.split(path.sep).join('/'):r.absolute;};
 const entry=({path:_,absolute,owner,layer,revision,inheritedFrom,module,sections,later_sections,...rest},full)=>({path:file(full),...(sections?{sections}:{}),...(layer==='project'?{layer}:{}),...rest});
 if(text!==undefined&&!later.has(text))return {ok:false,error:`No text group "${text}" for this call. It has: ${[...later.keys()].join(', ')}.`};
 const self=text===undefined?command:`${command} --text ${text}`;
 // Only a text that alone is longer than an answer is split. A long project file is named, but a rule
 // that the person registered for this role or its operation comes in pieces: an assistant runs the
 // next command more reliably than it opens a file. Far longer than two answers, it is named too.
 const most=Math.max(2000,limit-1500),bound=rules?.bound??new Set();
 const pieces=r=>r.layer!=='project'?units([r],most*2):bound.has(r.path)&&size(r.content)<=limit*2?units([r],most*2,{split:true}):units([r],limit);
 const entries=list=>list.flatMap(r=>pieces(r).map(p=>{const e=entry(p,r);if(task.has(r))tasks.add(e);source.set(e,r);return e;}));
 const tasks=new Set(),source=new Map();
 // These bind from the first action on and never wait behind the general rules of the packages.
 const binds=r=>r.path===DIRECTORY||r.layer==='project';
 const withRules=list=>list?.length?` (with the project's own rules: ${list.map(file).join(', ')})`:'';
 const by_need=text===undefined?[...laterMoments(command,[...later.keys()].map(g=>[g,MOMENTS.find(m=>m.id===g).when+withRules(rules?.moments.get(g))])),
  ...(skills.length?[`When a text here sends you to another Skill of yours, run this command with its name: ${bare} --operation <name>${tested}, for example: ${bare} --operation ${skills[0]}${tested}`,`Skills: ${skills.join(', ')}`]:[]),
  ...(rules?.elsewhere||[]).map(x=>x.flow?`for the Flow ${x.flow}${withRules([x])}: ${command} --flow ${x.flow}`:x.operation?`for the operation ${x.operation}${withRules([x])}: ${plain} --operation ${x.operation}${tested}`:`when ${x.context} applies${withRules([x])}: ${bare} --contexts ${x.context}${testing?',execution.test':''}`)]:[];
 // Only files of the project and its installed packages. In the first answer the lines never cost a text its
 // place: they give way to one line with the command, or to nothing; `--text cards` always has them.
 const inside=f=>{const rel=root?path.relative(root,f.absolute):'';return !rel.startsWith('..')&&!path.isAbsolute(rel);},given=forms.filter(inside);
 const allForms=given.length?{note:'To hand work to another role, fill the card form of its Skill. These are the forms for the Skills of other roles that your task names. Open only the form: the other texts of that role are for that role.',files:given.map(f=>`${f.skill}${f.variantOf?` (the variant of ${f.variantOf} in this project: read both forms, and where they differ this one applies)`:''}: ${file(f)}`)}:undefined,formsAt=['cards','helpers'].find(g=>later.has(g));
 let card_forms=text===undefined?undefined:allForms;
 const texts=new Map((text===undefined?start:[]).filter(r=>r.layer==='project').map(r=>[file(r),r.content]));
 const named=opening=>opening&&operations.length?{task:'Is your task one of these? Then run its command now, instead of reading on here: its answer has these texts too, and the text of the task. If none fits, go on with this answer.',task_commands:operations.map(o=>`${plain} --operation ${o}${tested}`)}:{};
 // Nobody looks for a text when the work seems done: the last answer of the start ends with it.
 const ending=text===undefined&&later.has('finish')?`Before you say that it is done, run: ${command} --text finish`:null;
 const answer=(list,id,at,end)=>{
  const total=list.length,opening=at===0&&text===undefined;
  // Steps of the task are missing after this answer, the first or a further one: its first line says so, with
  // the files that hold them. The hook "Role return" (Assistant Base) reads `last` in exactly this form.
  const missing=text===undefined?[...new Set(list.slice(end).filter(e=>tasks.has(e)).map(e=>e.path))]:[];
  // The same for the directory boundary and the project's own texts, unless the answer opens with tasks to choose from.
  const unread=text===undefined&&!operations.length?[...new Set(list.slice(end).filter(e=>binds(source.get(e))&&!e.omitted).map(e=>e.path))]:[];
  const run=`${self} --from ${end} --of ${id}`;
  const next=end>=total?null:missing.length?`The steps of your task are not all in this answer. They are in ${missing.join(', ')}. Before anything else, run: ${run}`
   :unread.length?`Rules that bind you are not all in this answer. They are in ${unread.join(', ')}. Before anything else, run: ${run}`
   :opening&&operations.length?`If no task in task_commands fits: before you change anything, run: ${run}`
   // A second start, for another Skill of the role, begins with texts that it has read: its rest was left out.
   :opening&&skills.length?`Before you go on, even if known, run: ${run}`
   :`${text===undefined?'Before you change anything':'Before you go on'}, run: ${run}`;
  const files=list.slice(at,end).filter(e=>e.omitted).map(e=>e.path);
  // A text of the project that has no room in the first answer is named there, with its headings.
  const waiting=opening?[...new Set(list.filter((e,i)=>texts.has(e.path)&&(i>=end||e.omitted)).map(e=>e.path))].map(p=>{
   const content=texts.get(p),sections=content.length>3000?headings(content):[];
   return `${p} (${content.length} characters)${list.some(e=>e.path===p&&e.omitted)?': read this file':''}${sections.length>1?'; sections: '+sections.join('; '):''}`;}):[];
  return {
   ...(opening?notice:{}),
   ...named(opening),
   ...(opening?procedure:{}),
   first:next??(text===undefined?'These are the last texts for your start.':'This is the whole text for this moment.'),
   ok:true,
   ...(opening?lost:{}),
   ...(opening?{role:roleId,...(value.callerCheck?{callerCheck:value.callerCheck}:{})}:{}),
   ...(waiting.length?{own_rules:{note:'Rules of this project for you that are not in this answer. They apply from your first action on. Read them with the next command, or open the file; of a long one at least the section for your work.',files:waiting}}:{}),
   ...(files.length?{read_files:files}:{}),
   ...(opening&&(list.some(e=>e.layer==='project')||rules?.moments.size||rules?.elsewhere.length)?{precedence:'A text with layer "project" is the project\'s own: where it differs from a package text, it applies, below the laws, except that it never grants what the protections forbid.'}:{}),
   ...(card_forms&&at===0&&(opening||text==='cards'||text==='helpers')?{card_forms}:{}),
   resources:list.slice(at,end),
   ...(opening&&by_need.length?{by_need}:{}),
   ...(next?{last:missing.length||unread.length?`Before anything else, run: ${run}`:next}:ending?{last:ending}:{}),
  };
 };
 const stop=(list,id,at)=>{let end=at+1;while(end<list.length&&size(answer(list,id,at,end+1))<=limit)end++;return end;};
 let order=text===undefined?start:later.get(text),list=entries(order);
 // The role's own text always stands in the first answer: many rules then take less room before it.
 const core=value.role?.entry||`agents/${roleId}/core.md`;
 if(text===undefined&&rules?.now.length&&share>0&&start.some(r=>r.path===core)){
  const own=file(start.find(r=>r.path===core));
  if(!list.slice(0,stop(list,'0'.repeat(12),0)).some(e=>e.path===own))return roleStart(value,{...options,share:share<1000?0:share/2});
 }
 // A task too long for the first answer gives its room to the other texts; the first line then says so.
 if(text===undefined&&task.size){
  const first=start.findIndex(r=>task.has(r)),fits=list.slice(0,stop(list,'0'.repeat(12),0)).some(e=>tasks.has(e));
  if(!fits){const short=start.slice(first).filter(r=>r.path===CORE||r.path==='agents/base-assistant/core.md'||r.path===DIRECTORY||r.layer==='parent');order=[...start.slice(0,first),...short,...start.slice(first).filter(r=>!short.includes(r))];list=entries(order);}
 }
 // Without room for everything, the general rules of the packages wait, not what binds: each such text
 // that has room before them moves there. One that has none opens the next answer, and this one sends on to it.
 if(text===undefined){
  const general=x=>x!==boundary&&x.layer!=='laws'&&file(x)!==core&&x.path!==core&&!task.has(x)&&!binds(x);
  const inFirst=(l,r)=>{const end=stop(l,'0'.repeat(12),0);return l.every((e,i)=>i<end||source.get(e)!==r);};
  const put=(r,fixed)=>{
   const rest=order.filter(x=>x!==r),l=entries(rest),at=rest.findIndex(x=>general(x)&&!(fixed&&inFirst(l,x)));
   if(at<0)return;
   const moved=[...rest.slice(0,at),r,...rest.slice(at)],next=entries(moved);
   if(fixed||inFirst(next,r)){order=moved;list=next;}
  };
  const behind=start.filter(r=>binds(r)&&order.slice(0,order.indexOf(r)).some(general));
  if(!behind.every(r=>inFirst(list,r))){
   for(const r of behind)put(r,false);
   for(const r of behind)if(!inFirst(list,r))put(r,true);
  }
 }
 const id=idOf(list),total=list.length;
 if(text===undefined&&allForms){
  const end=stop(list,id,0);
  for(const lines of [allForms,...(formsAt?[`The files of the card forms for the Skills of other roles that your task names: run ${command} --text ${formsAt}`]:[]),undefined]){card_forms=lines;if(stop(list,id,0)===end&&size(answer(list,id,0,end))<=limit)break;}
 }
 if(from!==undefined){
  if(of!==undefined&&of!==id)return {ok:false,error:'The texts changed since the first answer. Start again: '+self};
  if(!Number.isInteger(from)||from<1||from>=total)return {ok:false,error:`--from takes a number from 1 to ${total-1}. Start again: ${self}`};
 }
 const at=from??0;
 return answer(list,id,at,stop(list,id,at));
}
