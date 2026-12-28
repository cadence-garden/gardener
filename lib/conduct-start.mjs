// What `conduct --contexts <operations>` prints for an assistant. The resolver selects the texts as
// before (`--full` prints them all, for programs); this file orders them: the protections, then the
// operations that fit whole, then one line for every other text with its moment and its command.
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ANSWER_LIMIT,units,laterMoments} from './readable.mjs';
import {take} from './sections.mjs';

const R='bootstrap/references/',S='bootstrap/skills/',I='instructions/',A='agents/gardener/modules/';

// An ordinary answer stays below this, so that a project's own texts still find room.
export const ORDINARY=20000;

// In the order in which work reaches them. `when`: what the assistant notices itself. `contexts`:
// the operations that ask for these texts. `load`: the operations that `--text <id>` resolves.
export const GROUPS=Object.freeze([
 {id:'work',when:'before you change anything yourself',contexts:['work.start','work.resume','filesystem.inspect','flow.execute','behavior.correct','assistant.correct','consumer.setup','artifact.design','workspace.import','journal.mirror','plant.setup','extension.add','garden.create'],load:['work.start','request.receive'],
  texts:[R+'strict-execution.md',R+'directory-boundary.md',{path:A+'orient-and-report.md',sections:['Before you change something']}]},
 {id:'correct',when:'before you correct an assistant, a Skill or a helper',contexts:['behavior.correct','assistant.correct'],load:['behavior.correct'],texts:[R+'correct-assistant.md',I+'explicit-user-direction.md']},
 {id:'documents',when:'before you write a text for people',contexts:['document.author'],load:['document.author'],texts:['docs/process/document-presentation.md']},
 {id:'layout',when:'before you lay out or export a finished document',contexts:['document.style','document.publish'],load:['document.style','document.publish'],texts:['docs/process/document-rendering.md','docs/process/internal-project-style.json','templates/internal-project-style.json']},
 {id:'publish',when:'before you hand a text or a file to Publisher, or choose where a file is kept',contexts:['artifact.publish','external-artifact.draft','artifact.write'],load:['artifact.publish','artifact.write','agent.delegate'],texts:[I+'publication-artifacts.md',I+'project-storage.md',{path:R+'coordination.md',sections:['Publisher is the sole writer']}]},
 {id:'questions',when:'before you ask anyone a question',contexts:['human.ask','input.missing'],load:['request.receive','human.ask'],texts:[I+'human-questions.md',{path:R+'orient-and-report.md',sections:['Decide your own work']}]},
 {id:'helpers',when:'before you start a helper or hand work to one',contexts:['agent.delegate','task.delegate'],load:['agent.delegate','task.delegate'],
  texts:[S+'delegate-task/SKILL.md',A+'delegate-task.md',{path:R+'coordination.md',sections:['','Authority and bounded assignments']},{path:I+'parallel-agents.md',sections:['Bounded context for every child']}]},
 {id:'several',when:'before you start several helpers at once, or choose the model or effort of one',contexts:['compute.select','execution.boundary'],load:['agent.delegate'],
  texts:[I+'compute-budget.md','docs/process/assistant-execution.md',{path:I+'parallel-agents.md',sections:['','When fan-out is worth it','The parent stays accountable']}]},
 {id:'peers',when:'when another assistant of equal rank asks you for something, or you need something from one',contexts:[],load:['agent.delegate'],texts:[{path:R+'coordination.md',sections:['Direct peer coordination']}]},
 {id:'results',when:'before you accept the result of a helper, or have work reviewed, merged or released',contexts:['work.accept','result.accept','delegate.result','review.loop'],load:['work.accept','agent.delegate'],
  texts:[S+'verify-and-accept/SKILL.md',A+'verify-and-accept.md',I+'delegation-status.md',{path:R+'coordination.md',sections:['Handoff and independent acceptance','Delegated PR and release gates','Report the actual delivery stage']}]},
 {id:'setup',when:'before you set up a project, or look into the folder of another one',contexts:['consumer.setup','plant.setup','garden.create','workspace.import','extension.add'],load:['work.start'],texts:[{path:R+'directory-boundary.md',sections:['Coordination and setup']}]},
 {id:'customize',when:'when a request changes a documented default',contexts:[],load:['work.start'],texts:[{path:R+'strict-execution.md',sections:['Overrides are explicit and bounded']}]},
 {id:'preferences',when:'when the person tells you how to work from now on, or a card brings preferences',contexts:[],load:['request.receive'],texts:[{path:R+'orient-and-report.md',sections:['Remember owner preferences']},{path:A+'orient-and-report.md',sections:['A decision level for one request']}]},
 {id:'choose',when:'when you are not sure which texts an operation needs',contexts:[],load:['request.receive'],texts:[{path:R+'orient-and-report.md',sections:['Load only what the operation needs']}]},
 {id:'plan',when:'before you record, change or hand on an entry of the work plan',contexts:[],load:['work.start'],texts:[R+'work-plan.md']},
 {id:'run-log',when:'before you run a Flow or a Skill whose run is recorded',contexts:['run.record','skill.execute'],load:['skill.execute'],texts:[I+'skill-execution-log.md',I+'execution-context.md']},
 {id:'services',when:'before you use an outside service, or when the host lacks a tool you need',contexts:['project.select','deployment.select','bootstrap.verify','runtime.integrate','skill.execute'],load:['skill.execute'],texts:[I+'deployment-bindings.md',I+'runtime-compatibility.md']},
 {id:'usage',when:'before you start new work or a helper while the host reports your remaining usage',contexts:['usage.manage'],load:['usage.manage'],texts:[A+'usage-guard.md',S+'usage-guard/SKILL.md']},
 {id:'interpreter',when:'only if this project wants every request checked by the Interpreter first; a normal start does without it',contexts:[],load:['request.receive'],texts:[{path:A+'orient-and-report.md',sections:['The Interpreter first']}]},
 {id:'finish',when:'before you say that it is done',contexts:['work.finish','completion.claim'],load:['request.receive','work.finish','completion.claim'],texts:[I+'verification-before-completion.md',{path:R+'strict-execution.md',sections:['Recording, delegation and acceptance']},{path:R+'orient-and-report.md',sections:['Plain, short reporting']}]},
]);
const CORE='bootstrap/core.md',CHOOSE='Load context when its meaning applies';

// The guard on the usage, in one line at the start, with the number that applies in this project.
// `usage`: {percent, isDefault}. It comes only when the module of the guard was selected.
const usageLine=({percent,isDefault})=>`- Before new work and before every helper, look at the remaining usage the host reports. At ${percent} %${isDefault?' (the default)':''} left or less, start nothing new and read the text for \`usage\`. Without a reading, say so once and never say that the guard is active.`;
const withUsage=(start,resources,usage)=>usage&&resources.some(r=>r.path===A+'usage-guard.md')?start.map(r=>r.path===A+'orient-and-report.md'?{...r,content:`${r.content.trimEnd()}\n${usageLine(usage)}\n`}:r):start;

// Every call of `--text` for a known group resolves these operations.
export const groupContexts=id=>GROUPS.find(g=>g.id===id)?.load;
// Of these, the operations of the moment itself: a project binds its own texts to them.
export const momentContexts=id=>{const g=GROUPS.find(x=>x.id===id);return g?g.load.filter(c=>g.contexts.includes(c)):[];};

// Sections first: a section that has its own moment leaves its text before the rest of the text
// is given to a group as a whole.
const PARTIAL=GROUPS.map(g=>({...g,texts:g.texts.filter(t=>typeof t!=='string')})),WHOLE=GROUPS.map(g=>({...g,texts:g.texts.filter(t=>typeof t==='string')}));

// `keep`: groups whose sections stay in their text at the start (with recorded runs, the rule that
// the record starts before the first effect). Their whole texts still wait for their moment. Every resource ends in `start` or in exactly one group.
export function orderConduct(resources,{boundary,keep=[]}){
 const start=[],later=new Map(),seen=new Set(),partial=PARTIAL.filter(g=>!keep.includes(g.id));
 const give=(id,r)=>{if(!later.has(id))later.set(id,[]);later.get(id).push(r);};
 for(const r of resources){
  const key=r.absolute||(r.owner||'')+'\0'+r.path;if(seen.has(key))continue;seen.add(key);
  if(r.layer==='project'){start.push(r);continue;}
  if(r.path===CORE){const c=take(r,[{id:'index',texts:[{path:CORE,sections:[CHOOSE]}]}]);start.push(c.kept);for(const [id,x] of c.taken)give(id,x);continue;}
  const a=take(r,partial);for(const [id,x] of a.taken)give(id,x);
  if(!a.kept)continue;
  const b=take(a.kept,WHOLE);for(const [id,x] of b.taken)give(id,x);
  if(b.kept)start.push(b.kept);
 }
 const rank=r=>r.path===I+'assistant-core.md'?0:r===boundary?1:r.path===CORE?2:r.path===R+'orient-and-report.md'?3:r.layer==='project'?5:4;
 const order=[...(boundary?[boundary]:[]),...start].map((r,i)=>({r,i,n:rank(r)})).sort((a,b)=>a.n-b.n||a.i-b.i).map(x=>x.r);
 return {start:order,later};
}

// `head`: the fields that an assistant acts on (identity, boundaries, route, active modes). `once`: what
// only the first answer of the day says. The later parts do not know it, so it never decides which texts
// come or how they are cut; the first part only ends earlier.
// `asked`: the requested operations under all their names. `run`: the command without its options; `index`: the one that lists every operation.
const ONCE=330; // room for the line of an update check that could not finish
export function conductStart(value,{head,once={},asked,boundary,own:moment=[],usage,rules=new Set(),keep=[],run,index=run,command,text,from,of,root,limit=ANSWER_LIMIT,ordinary=ORDINARY}){
 const {start:texts0,later}=orderConduct(value.resources,{boundary,keep}),start=withUsage(texts0,value.resources,usage),want=new Set(asked),more=id=>`${run} --text ${id}`;
 const max=Math.min(limit,Math.max(ordinary,0)),size=v=>JSON.stringify(v).length;
 const file=r=>{if(!r.absolute)return r.path;const rel=root?path.relative(root,r.absolute):null;return rel&&!rel.startsWith('..')&&!path.isAbsolute(rel)?rel.split(path.sep).join('/'):r.absolute;};
 const entry=r=>({path:file(r),...(r.layer==='project'?{layer:'project'}:{}),...(r.sections?{sections:r.sections.map(h=>h||'(introduction)')}:{}),...(r.piece?{piece:r.piece}:{}),content:r.content});
 let reserve=2000; // the fields around the texts of an answer
 const entries=list=>list.flatMap(r=>units([r],(limit-reserve)*2)).map(entry);
 const idOf=list=>createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0,12);
 // One answer after the other; each names only the next command.
 const part=(list,self,lead,tail,reason)=>{
  const id=idOf(list),total=list.length;
  if(from!==undefined){
   if(of!==undefined&&of!==id)return {ok:false,error:'The texts changed since the first answer. Start again: '+self};
   if(!Number.isInteger(from)||from<1||from>=total)return {ok:false,error:`--from takes a number from 1 to ${total-1}. Start again: ${self}`};
  }
  const at=from??0;
  const build=end=>{const next=end<total?`${reason}, run: ${self} --from ${end} --of ${id}`:null,t=tail(next);
   return {...(at===0?lead(next):{first:next??'This is the last part.',ok:true}),resources:list.slice(at,end),...(at===0?t.named:{}),...(t.last?{last:t.last}:{})};};
  let end=at+1;while(end<total&&size(build(end+1))<=limit)end++;
  return build(end);
 };
 const unread=list=>list.length?{project_files:'These texts of the project belong to this work and had no room here. Read them before you change anything; in a long one, the sections you need.',read_files:list.map(r=>`${file(r)} (${r.content.length} characters)`)}:{};
 if(text!==undefined){
  const known=GROUPS.some(g=>g.id===text)||text==='index',long=moment.filter(r=>r.content.length>limit/2),mine=[...(later.get(text)||[]),...moment.filter(r=>!long.includes(r))];
  if(!known||(!mine.length&&!long.length))return {ok:false,error:`No text group "${text}". Groups: ${GROUPS.map(g=>g.id).join(', ')}.`};
  return part(entries(mine),more(text),next=>({first:next??'This is the whole text for this moment.',ok:true,...unread(long)}),next=>({named:{},last:next}),'Before you go on');
 }
 // Finishing is never the beginning: asked together with the start of work, it waits for its moment.
 const working=['work.start','work.resume'].some(c=>want.has(c)),groups=GROUPS.filter(g=>later.has(g.id)),wanted=groups.filter(g=>g.contexts.some(c=>want.has(c))&&!(g.id==='finish'&&working));
 const always=working?['publish','questions','helpers','results','finish']:[];
 const tail=taken=>next=>{
  const open=GROUPS.filter(g=>!taken.includes(g.id)&&(later.has(g.id)||always.includes(g.id))),line=g=>[g.id,g.when];
  const ends=working?['questions','finish'].filter(id=>!taken.includes(id)).map(id=>GROUPS.find(g=>g.id===id)):[];
  const named=laterMoments(run,[...open.filter(g=>wanted.includes(g)),...open.filter(g=>!wanted.includes(g)&&!ends.includes(g))].map(line));
  if(later.has('index'))named.push(`before an operation that is not named here: ${index}`);
  const say=g=>`B${g.when.slice(1)}, run: ${more(g.id)}`;
  return {named:named.length?{by_need:named}:{},last:next??(ends.length?ends.map(say).join('. '):undefined)};
 };
 const lead=next=>({...head.identity,...(next?{first:next}:{}),...head.rest,ok:true,...(start.some(r=>r.layer==='project')?{precedence:'A text with layer "project" is the project\'s own: where it differs from a package text, it applies, except that it never grants what the protections forbid.'}:{})});
 const whole=list=>size({...lead(null),resources:entries(list),...tail([])(null).named,last:tail([])(null).last});
 const own=start.filter(r=>r.layer!=='project'),project=start.filter(r=>r.layer==='project'),taken=[];
 let texts=own;
 for(const g of wanted){
  const next=[...texts,...later.get(g.id)];
  if(whole(next)<=max||(!taken.length&&whole(next)<=limit)){texts=next;taken.push(g.id);}
 }
 // A project text that finds no room is named as a file to read, the longest first.
 const own2=project.map(r=>({r,e:entry(r)})),named=[];
 // The rules that the person registered stand right after the protections, up to a third of an answer.
 const shown=()=>{
  let room=limit/3;const early=own2.filter(x=>rules.has(x.r.path)&&size(x.r.content)<=room&&(room-=size(x.r.content),true));
  const at=texts.indexOf(boundary)+1;
  return [...entries(texts.slice(0,at)),...early.map(x=>x.e),...entries(texts.slice(at)),...own2.filter(x=>!early.includes(x)).map(x=>x.e)];
 };
 const unread0=()=>unread(named.map(x=>x.r));
 const fits=()=>size({...lead('x'.repeat(160)),...unread0(),resources:shown(),...tail(taken)(null).named,last:tail(taken)(null).last})<=limit;
 const tooLong=x=>x.e.content.length>limit/2;
 while(own2.length&&(own2.some(tooLong)||!fits())){const big=[...own2].sort((x,y)=>y.r.content.length-x.r.content.length)[0];named.push(big);own2.splice(own2.indexOf(big),1);}
 // With a low limit of the host the fields take a larger share: the texts come in smaller pieces.
 for(let i=0;i<4;i++){
  const over=size({...lead('x'.repeat(160)),...unread0(),resources:shown().slice(0,1),...tail(taken)('x'.repeat(160)).named,last:'x'.repeat(160)})+ONCE-limit;
  if(over<=0||reserve>=limit-1000)break;
  reserve=Math.min(limit-1000,reserve+over);
 }
 return part(shown(),command,next=>({...lead(next),...once,...unread0()}),tail(taken),'Before you change anything');
}
