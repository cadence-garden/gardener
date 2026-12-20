// Answers an assistant can read whole. A host moves a long command output into a file and shows
// only its first part, and an assistant then works without the texts it asked for. So every
// answer that carries texts or a long list stays below one limit: what does not fit is named at
// the top, with the commands and files that hold it. Nothing is cut silently.
import path from 'node:path';
import {createHash} from 'node:crypto';

// Claude Code shows up to about 30,000 characters of a command output, and 2,000 of a longer one
// (code.claude.com/docs/en/tools-reference, "Output limits"). The default keeps a reserve for the
// lines npm prints around it.
export const ANSWER_LIMIT=24000;
const SMALLEST=6000;

// The limit in this environment: never above the default. A lower one comes from
// CADENCE_OUTPUT_LIMIT, or from the host's own BASH_MAX_OUTPUT_LENGTH with the same reserve.
export function answerLimit(env=process.env){
 const number=v=>/^\d+$/.test(v??'')&&Number(v)>0?Number(v):Infinity;
 return Math.max(SMALLEST,Math.min(ANSWER_LIMIT,number(env.CADENCE_OUTPUT_LIMIT),Math.floor(number(env.BASH_MAX_OUTPUT_LENGTH)*0.8)));
}

const size=v=>JSON.stringify(v).length;
// A text that gives way to its file: how long it is and, for a long one, its headings with their
// lines, so that a reader opens the section it needs and not the whole file.
const SECTIONS=12;
export function headings(content){
 const sections=content.split('\n').flatMap((line,i)=>/^#{1,2} /.test(line)?[`line ${i+1}: ${line.replace(/^#+ /,'').slice(0,80)}`]:[]);
 return sections.length>SECTIONS?[...sections.slice(0,SECTIONS),`${sections.length-SECTIONS} more`]:sections;
}
function pointer({content,...rest}){
 const sections=headings(content);
 return {...rest,omitted:`${content.length} characters, left out to keep this answer short; read this file before you act.`,...(sections.length>1?{sections}:{})};
}

// The longest project texts give way to a pointer, largest first, until the answer fits.
// Package texts always stay.
export function fit(value,limit=ANSWER_LIMIT){
 const resources=value.resources.map(r=>({...r}));
 const result={...value,resources};
 if(size(result)<=limit)return result;
 const room=limit-1000; // for the note that names what was left out
 const project=resources.filter(r=>r.layer==='project'&&typeof r.content==='string').sort((a,b)=>b.content.length-a.content.length);
 for(const r of project){
  if(size(result)<=room)break;
  resources[resources.indexOf(r)]=pointer(r);
 }
 return result;
}

// The entries as they are delivered in parts. A project text longer than half an answer is named,
// not pasted: the file is in the project, and some are far longer than any answer. A package text
// that long is split, and its pieces join to exactly the original. `split`: a project text too.
export function units(entries,limit=ANSWER_LIMIT,{split=false}={}){
 const most=Math.floor(limit/2);
 return entries.flatMap(entry=>{
  if(typeof entry?.content!=='string'||size(entry)<=most)return [entry];
  const {content,...rest}=entry;
  if(entry.layer==='project'&&!split)return [pointer(entry)];
  const room=most-size(rest)-60,pieces=[];
  for(let at=0;at<content.length;){
   let end=Math.min(content.length,at+room);
   while(size(content.slice(at,end))>room)end=at+Math.floor((end-at)*0.9);
   if(end<content.length){const line=content.lastIndexOf('\n',end-1);if(line>at)end=line+1;else if(/[\uD800-\uDBFF]/.test(content[end-1]))end--;}
   pieces.push(content.slice(at,end));at=end;
  }
  return pieces.map((text,i)=>({...rest,piece:`${i+1} of ${pieces.length}`,content:text}));
 });
}

const idOf=list=>createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0,12);
const PART_HEAD=3000; // the fields around the entries of a later part: the note and its files
// Where the entries from `at` stop fitting into `room`; at least one, so every command makes progress.
const take=(list,at,room)=>{let end=at,used=0;while(end<list.length){used+=size(list[end])+1;if(used>room&&end>at)break;end++;}return end;};

// The first answer: its fields in their order, with the note right after the identity and the
// commands before the long list (in `conduct` after the boundaries and the route).
function first(value,key,shown,{note,more,later}){
 const entries=Object.entries(value),at=entries.findIndex(([k])=>k===key);
 const lead=value.identity===undefined?0:1,head=entries.slice(lead,at),stop=head.findIndex(([k])=>k==='route')+1;
 return Object.fromEntries([...entries.slice(0,lead),['incomplete',note],...head.slice(0,stop),...Object.entries(more),...head.slice(stop),[key,shown],...(later?.length?[['later',later]]:[]),...entries.slice(at+1)]);
}

// The answer, or its part that starts at entry `from`. `key` names the list that may be long
// (resources, catalog, skills); `command` is the command that was run, without --from and --of.
// `root`: the project, for file paths a reader can open.
// `pointers`: prefer one answer that names long project files over an answer in parts.
// A later part starts at an entry and depends on the entries alone: the first part also carries
// status fields, which may change between two runs.
// The later moments of an answer: the command once, then each name with its moment.
export const laterMoments=(command,list)=>list.length?[`When one of these moments comes, run this command with its name: ${command} --text <name>, for example: ${command} --text ${list[0][0]}`,...list.map(([name,when])=>`${name}: ${when}`)]:[];

export function readable(value,{key,command,from,of,pointers=false,root,limit=ANSWER_LIMIT}){
 if(from===undefined&&size(value)<=limit)return value;
 const list=units(value[key],limit),id=idOf(list),total=list.length;
 // A path as the reader opens it from the project; a file outside it keeps its full path.
 const file=e=>{const rel=root&&e.absolute?path.relative(root,e.absolute):null;return rel&&!rel.startsWith('..')&&!path.isAbsolute(rel)?rel.split(path.sep).join('/'):e.absolute??e.path;};
 const filesOf=entries=>entries.filter(e=>e?.omitted).map(file);
 // Without a known file the text is reachable by command only, and its name must not look like a path.
 const nameOf=e=>e.path?(e.absolute||!root?file(e):`${e.path} of ${e.owner??'this answer'}, with read_next only`)+(e.piece?` (piece ${e.piece})`:''):e.id??e.name??'entry';
 const next=at=>`${command} --from ${at} --of ${id}`;
 if(from!==undefined){
  if(of!==undefined&&of!==id)return {ok:false,error:'The texts changed since the first part of this answer. Start again: '+command};
  if(!Number.isInteger(from)||from<0||from>=total)return {ok:false,error:`--from takes a number from 0 to ${total-1}. Start again: ${command}`};
  const end=take(list,from,limit-PART_HEAD),shown=list.slice(from,end),files=filesOf(shown);
  return {ok:true,...(end<total?{incomplete:`Entries ${from+1} to ${end} of ${total}. Read on before you act: ${next(end)}`}:{complete:`Entries ${from+1} to ${total} of ${total}, the last part. Act only when you have read every part.`}),...(files.length?{read_files:files}:{}),[key]:shown};
 }
 const own=' Read the files in read_files yourself; in a long one, the sections you need.';
 if(pointers){
  const short=fit(value,limit),files=filesOf(short[key]);
  const answer=first(value,key,short[key],{note:`INCOMPLETE: ${files.length} long project ${files.length===1?'file is':'files are'} not in this answer.${own}`,more:{read_files:files}});
  if(files.length&&size(answer)<=limit)return answer;
 }
 const files=filesOf(list);
 const build=end=>{
  const read_next=[];for(let i=end;i<total;i=take(list,i,limit-PART_HEAD))read_next.push(next(i));
  return first(value,key,list.slice(0,end),{
   note:`INCOMPLETE: ${end} of ${total} entries are here.${read_next.length?` Before you act, run every command in read_next and read its answer${key==='resources'?', or read the files in later':''}.`:''}${files.length?own:''}`,
   more:{...(read_next.length?{read_next}:{}),...(files.length?{read_files:files}:{})},later:list.slice(end).map(nameOf)});
 };
 let end=0;while(end<total&&size(build(end+1))<=limit)end++;
 return build(end);
}

// What the other answers with texts share: the texts come before the module catalogs, and a
// catalog is an index. A role's answer lists its own modules and those any role can load; the
// modules of other roles load only with them. `roleIds`: the roles that have their own modules.
export function textsFirst(value,{roleId,roleIds=[]}={}){
 const others=new Set(roleIds.filter(id=>id!==roleId));
 const {contextProfile,gardenerContext,roleCatalog,resources,...head}=value;
 const index=c=>({...c,...(Array.isArray(c.catalog)?{catalog:c.catalog.filter(m=>!others.has(m.id.split('.')[0])).map(({id,triggers,owner})=>({id,triggers,...(owner&&owner!=='@cadence-garden/gardener'?{owner}:{})})),full:'npm run gardener -- conduct --catalog [<role or module id>]'}:{})});
 return {...head,resources,...(contextProfile?{contextProfile:index(contextProfile)}:{}),...(gardenerContext?{gardenerContext:index(gardenerContext)}:{})};
}
