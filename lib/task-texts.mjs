// Which texts the procedure of one task rests on. The catalog of a package names one entry for each
// Skill. A variant holds only what differs from its base, and a Flow holds what to do around the
// Skill that the role carries out in it. Without those texts an assistant works from half of a
// procedure and does not notice it, so they are found here and loaded with the task.
import fs from 'node:fs';
import path from 'node:path';

const isFlow=c=>/(^|\/)flows\//.test(c.entry||'');
const runs=c=>!/^(planned|draft|deprecated|retired)\b/i.test(c.status||'');
const key=file=>path.normalize(file);

export function skillIndex(plant){
 const caps=plant.capabilities().filter(c=>c.entry),files=new Map(),byFile=new Map();
 for(const c of caps)try{const f=plant.resource(c.entry,c.owner);files.set(c.id,f);byFile.set(key(f),c);}catch{/* a Skill without its file is named by whoever needs it */}
 const text=c=>files.has(c.id)?fs.readFileSync(files.get(c.id),'utf8'):'';
 const byPath=(folder,near)=>{const found=caps.filter(c=>c.entry===folder+'/SKILL.md');return found.find(c=>c.owner===near?.owner)||found[0];};
 // The Skills that a text names, in its order: by a link, by `skills/…` in brackets or by their ID.
 const named=(content,dir,near)=>{
  const at=new Map(),add=(c,i)=>{if(c&&c.id!==near?.id&&!(at.get(c.id)?.i<=i))at.set(c.id,{c,i});};
  for(const m of content.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g))if(!/^[a-z-]+:/.test(m[1]))add(byFile.get(key(path.resolve(dir,m[1]))),m.index);
  for(const m of content.matchAll(/\((skills\/[a-z0-9/-]+)\)/g))add(byPath(m[1],near),m.index);
  for(const m of content.matchAll(/`([a-z][a-z0-9-]+)\b/g))add(caps.find(c=>c.id===m[1]),m.index);
  return [...at.values()].sort((a,b)=>a.i-b.i).map(x=>x.c);
 };
 return {caps,files,text,byPath,named};
}

// The base that a variant names itself: `Parent: … (skills/…)` or "base Skill `… (skills/…)`". Without
// such a line: the Skill of another package and the same role whose ID the variant's ID extends.
function baseOf(index,c){
 const line=/\bParent:[^\n]*?\((skills\/[a-z0-9/-]+)\)/.exec(index.text(c))||/\bbase\s+Skill\s[^(]{0,120}\((skills\/[a-z0-9/-]+)\)/.exec(index.text(c));
 if(line){const base=index.byPath(line[1]);return base?.id===c.id?{}:base?{base}:{missing:line[1]};}
 return {base:index.caps.filter(x=>x.owner!==c.owner&&x.actor===c.actor&&c.id.startsWith(x.id+'-')).sort((a,b)=>b.id.length-a.id.length)[0]};
}

// `steps`: the Skills whose texts belong to the task, in reading order. `missing`: what a text names
// as its base and no installed package has.
export function taskSteps(index,operation){
 const steps=[],missing=[],start=index.caps.find(c=>c.id===operation);
 const add=(c,kind)=>{
  if(steps.some(s=>s.id===c.id))return;
  const {base,missing:gone}=baseOf(index,c),own=base?.actor===c.actor;
  if(gone)missing.push({text:gone,of:c.id});
  if(base&&!own)missing.push({text:base.id,of:c.id,role:base.actor});
  if(base&&own)add(base,kind==='task'?'base':kind);
  steps.push({id:c.id,kind,...(base&&own?{base:base.id}:{})});
  // A Flow: the first Skill of the same role that the Flow, or else its base, names.
  if(isFlow(c)&&kind==='task'){
   const flows=[c,...(own?[base]:[])],mine=x=>x.actor===c.actor&&!isFlow(x)&&runs(x);
   const next=flows.flatMap(x=>index.named(index.text(x),path.dirname(index.files.get(x.id)||'.'),x)).find(mine)
    // Some Flows write only its title, in the line of the role that they start.
    ||index.caps.filter(mine).find(x=>{const title=/^# +([A-Z][^\n(:·]{7,}?) *$/m.exec(index.text(x))?.[1];return title&&flows.some(f=>index.text(f).split('\n').some(l=>l.includes('runs the entry Skill')&&l.toLowerCase().includes(title.toLowerCase())));});
   if(next)add(next,'run');
  }
 };
 if(start)add(start,'task');
 return {steps,missing};
}

// One sentence that says which text is what; nothing for a task with one text.
export function readingOrder({steps}){
 if(steps.length<2)return undefined;
 const say=(s,i)=>`${i+1}. ${s.id}: ${s.base?`the variant of ${s.base}. Where the two differ, the variant applies`:steps.some(x=>x.base===s.id)?'the base procedure':s.kind==='run'?'the Skill that you carry out in this task':'the task'}.`;
 return 'The procedure of your task has more than one text. All of them belong to it; read them before you change anything. '+steps.map(say).join(' ');
}

// Other Skills of this role that the given texts name, and that are not loaded with them.
export function otherSkills(index,{roleId,resources,loaded}){
 const out=[];
 for(const r of resources)for(const c of index.named(r.content,path.dirname(r.absolute),index.caps.find(x=>index.files.get(x.id)&&key(index.files.get(x.id))===key(r.absolute))))
  if(c.actor===roleId&&runs(c)&&!loaded.includes(c.id)&&!out.includes(c.id))out.push(c.id);
 return out;
}

// The card forms (`ticket.md`) of the Skills of other roles that the given texts name. A text often
// names such a card only by an ID; whoever searches the packages for it lands in the other role's texts.
// `closed(role)`: a role that this one may not call. A variant has a form of its own that holds only its
// values and rests on the form of the base, so both are named, whichever of the two the text names.
export function otherForms(index,{roleId,resources,closed=()=>false}){
 const out=[];
 const add=(c,of)=>{
  if(c.actor===roleId||!runs(c)||closed(c.actor)||!index.files.has(c.id)||out.some(f=>f.skill===c.id))return;
  const absolute=path.join(path.dirname(index.files.get(c.id)),'ticket.md');
  if(fs.existsSync(absolute))out.push({skill:c.id,absolute,...(of?{variantOf:of.id}:{})});
 };
 for(const r of resources)for(const c of index.named(r.content,path.dirname(r.absolute),index.caps.find(x=>index.files.get(x.id)&&key(index.files.get(x.id))===key(r.absolute)))){
  const own=baseOf(index,c).base,base=own?.actor===c.actor?own:c;
  add(base);
  for(const v of index.caps)if(v.id!==base.id&&v.actor===base.actor&&baseOf(index,v).base?.id===base.id)add(v,base);
 }
 return out;
}

// The card of a Skill lies beside it (`ticket.md`): its fields are checked before the work starts.
export function ownTickets(resources){
 const have=new Set(resources.map(r=>key(r.absolute))),out=[];
 for(const r of resources){
  if(!/(^|\/)SKILL\.md$/.test(r.path))continue;
  const absolute=path.join(path.dirname(r.absolute),'ticket.md');
  if(have.has(key(absolute))||!fs.existsSync(absolute))continue;
  have.add(key(absolute));out.push({owner:r.owner,path:r.path.replace(/SKILL\.md$/,'ticket.md'),absolute,layer:'task',content:fs.readFileSync(absolute,'utf8')});
 }
 return out;
}

export const LINKS='A link of the form cadence-resource:<package>:<path> means the file node_modules/<package>/payload/<path>.';
