// The laws of a garden: the text Assistant Base ships, at the top of the garden's own entry file.
// The garden's owner may change it knowingly, only here. Every change keeps the text before and
// after it and a record line, so it can always be taken back. An update never overwrites it.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {output,planFiles,applyFiles,stat,metadata} from './files.mjs';
export const LAWS_START='<!-- cadence-gardener:laws -->',LAWS_END='<!-- /cadence-gardener:laws -->';
export const LAWS_DIR='.cadence/laws',LAWS_LOG=LAWS_DIR+'/log.jsonl';
// sha256 of the texts that earlier releases shipped. A garden that still has one gets the new text.
export const PRIOR_TEXTS=Object.freeze([]);
const lf=s=>s.replace(/\r\n/g,'\n'),sha=s=>createHash('sha256').update(lf(s)).digest('hex');

// The text of the Assistant Base this Gardener depends on; null when it ships none.
export function packageLaws(load=createRequire(import.meta.url)){
 let dir;try{dir=path.dirname(load.resolve('@cadence-garden/assistant-base/package.json'));}catch{return null;}
 const file=path.join(dir,'payload/instructions/laws.md');
 return fs.existsSync(file)?lf(fs.readFileSync(file,'utf8')):null;
}
// The law text in an entry file; null without one. A half or doubled block is an error.
export function lawsIn(content){
 const text=lf(content),starts=text.split(LAWS_START).length-1,ends=text.split(LAWS_END).length-1;
 if(!starts&&!ends)return null;
 const at=text.indexOf(LAWS_START+'\n'),end=text.indexOf(LAWS_END);
 if(starts!==1||ends!==1||at<0||end<at)throw new Error('The block with the laws is incomplete or doubled; repair its two marker lines first.');
 return text.slice(at+LAWS_START.length+1,end);
}
export function putLaws(content,text){
 const crlf=content.includes('\r\n'),body=lf(content),old=lawsIn(body),whole=t=>LAWS_START+'\n'+t+LAWS_END;
 const next=old===null?whole(text)+'\n\n'+body:body.replace(whole(old),()=>whole(text));
 if(lawsIn(next)!==text)throw new Error('The laws could not be written into the entry file.');
 return crlf?next.replace(/\n/g,'\r\n'):next;
}
const read=(root,relative)=>{const f=output(root,relative);return stat(f)?.isFile()?fs.readFileSync(f,'utf8'):null;};
export function lawRecord(root){
 const text=read(root,LAWS_LOG);
 if(text===null)return [];
 return lf(text).split('\n').filter(Boolean).map((line,i)=>{try{const r=JSON.parse(line);if(/^[0-9a-f]{64}$/.test(r.to)&&/^[0-9a-f]{64}$/.test(r.from))return r;}catch{}throw new Error(`${LAWS_LOG} line ${i+1} is not a valid record.`);});
}
const snapshotPath=id=>`${LAWS_DIR}/${id}.md`;
function snapshot(root,id){
 const text=read(root,snapshotPath(id));
 if(text===null||sha(text)!==id)throw new Error(`The kept law text ${snapshotPath(id)} is missing or changed.`);
 return lf(text);
}
// The text this garden should have: the owner's last recorded one, otherwise the package's.
function expected(root,shipped){
 const last=lawRecord(root).at(-1);
 return last&&last.source!=='package'?{text:snapshot(root,last.to),owner:true,last}:{text:shipped,owner:false,last};
}
const earlier=(want,now)=>!want.owner&&(PRIOR_TEXTS.includes(sha(now))||want.last?.package===sha(now));
// For the entry plan: adds missing laws and renews an earlier package text. It changes nothing else.
export function withLaws(root,content,{shipped=packageLaws()}={}){
 if(shipped===null)return content;
 const now=lawsIn(content),want=expected(root,shipped);
 return now===null||(now!==want.text&&earlier(want,now))?putLaws(content,want.text):content;
}
const files=(root,entryFile)=>[entryFile,...(entryFile==='AGENTS.md'&&stat(output(root,'AGENTS.override.md'))?['AGENTS.override.md']:[])];
const HELP={
 missing:'The laws are not in the entry file. Run `npm run gardener -- laws apply`.',
 outdated:'The entry file has the laws of an earlier release. Run `npm run gardener -- laws apply`.',
 unrecorded:'The laws were changed without a record. If the owner meant it, record it with `laws change`; otherwise run `npm run gardener -- laws restore`.',
};
// States: none (no laws in the package), no-entry, missing, current, changed (by the owner),
// outdated, unrecorded, broken. With two entry files the one that needs work decides.
export function lawsState(root,{entryFile='AGENTS.md',shipped=packageLaws()}={}){
 if(shipped===null)return {state:'none'};
 const result=files(root,entryFile).map(file=>{
  const content=read(root,file);if(content===null)return {state:'no-entry',file};
  let now;try{now=lawsIn(content);}catch(error){return {state:'broken',file,help:error.message};}
  const want=expected(root,shipped);
  if(now===null)return {state:'missing',file};
  if(now!==want.text)return {state:earlier(want,now)?'outdated':'unrecorded',file};
  if(!want.owner)return {state:'current',file};
  return {state:'changed',file,changedAt:want.last.at,...(want.last.package!==sha(shipped)?{note:'The package has a new law text since this change. The owner\'s text stays; `laws restore --to package` takes the new one.'}:{})};
 });
 const pick=s=>result.find(r=>r.state===s);
 const worst=pick('broken')||pick('unrecorded')||result.find(r=>!['current','changed'].includes(r.state))||result[0];
 return {...worst,...(HELP[worst.state]?{help:HELP[worst.state]}:{})};
}
// One warning line for doctor and conduct; null when all is well.
export function lawsWarning(root,options){
 let s;try{s=lawsState(root,options);}catch(error){return 'Laws: '+error.message;}
 return ['missing','outdated','unrecorded','broken'].includes(s.state)?`Laws (${s.file}): ${s.help}`:null;
}
// For `conduct`. Whoever runs it was told so by the entry file, or by a role that carries the laws,
// so one line is enough; it sends back an assistant that has not seen them.
export function lawsLine(root,{entryFile='AGENTS.md',shipped=packageLaws()}={}){
 if(shipped===null)return null;
 return lawsWarning(root,{entryFile,shipped})??`The laws of this garden stand at the top of ${entryFile}, above every text here. If you cannot see their text now, read it first.`;
}
// The entry file as a project text of an answer, without its law block: there the laws would come twice
// and leave no room for the project's own rules.
export function withoutLaws(resources,note='(The laws of this garden stand here. They are above every text of this answer.)'){
 return resources.map(r=>{
  if(r.layer!=='project'||typeof r.content!=='string')return r;
  let old;try{old=lawsIn(r.content);}catch{return r;}
  return old===null?r:{...r,content:lf(r.content).replace(LAWS_START+'\n'+old+LAWS_END,()=>note)};
 });
}
// Some hosts do not show a helper the entry file, so the answer a role reads carries the laws as a
// text of its own: the text this garden should have, never one that was changed without a record.
// A project file in the same answer is printed without its block, or the laws would come twice.
export function withLawText(root,resources,{entryFile='AGENTS.md',shipped=packageLaws()}={}){
 if(shipped===null)return resources;
 let content=shipped;try{content=expected(root,shipped).text;}catch{/* the warning names it */}
 const warning=lawsWarning(root,{entryFile,shipped});
 return [{owner:'garden',path:entryFile,absolute:output(root,entryFile),layer:'laws',what:'The laws of this garden. They stand above every other text.',...(warning?{warning}:{}),content},...withoutLaws(resources,'(The laws of this garden stand here; this command prints them as their own text.)')];
}
function write(root,entryFile,text,extra=[]){
 const actions=[...extra.slice(0,-1),...files(root,entryFile).map(relative=>{
  const previousContent=read(root,relative);if(previousContent===null)throw new Error(`The project has no ${relative}; run bootstrap first.`);
  const content=putLaws(previousContent,text);
  return content===previousContent?{path:relative,action:'same'}:{path:relative,action:'update',previousContent,content};
 }),...extra.slice(-1)];
 const r=applyFiles(root,actions);
 for(const f of files(root,entryFile))if(lawsIn(read(root,f))!==text)throw new Error(`${f} does not hold the new law text after writing.`);
 return r.planned;
}
// After an update: writes missing laws, renews an earlier package text, leaves everything else.
export function applyLaws(root,{entryFile='AGENTS.md',shipped=packageLaws()}={}){
 const s=lawsState(root,{entryFile,shipped});
 if(['current','changed'].includes(s.state))return {ok:true,...s,written:[]};
 if(!['missing','outdated'].includes(s.state))return {ok:false,...s};
 const written=write(root,entryFile,expected(root,shipped).text);
 return {ok:true,...lawsState(root,{entryFile,shipped}),written};
}
// `from` is the last recorded text, also after an edit by hand; a repair records what it found.
// Keeps every text first, then writes the entry files, then the record line.
function replace(root,{entryFile,shipped,to,source,kind,said,consequence}){
 const texts=files(root,entryFile).map(f=>lawsIn(read(root,f)??''));
 if(texts.includes(null))return {ok:false,state:'missing',help:HELP.missing};
 const want=expected(root,shipped),log=read(root,LAWS_LOG),from=kind==='repair'?texts.find(t=>t!==want.text):want.text;
 const keep=[...new Set([...texts,from,to])].flatMap(t=>planFiles(root,new Map([[snapshotPath(sha(t)),t]])));
 const entry={at:new Date().toISOString(),kind,from:sha(from),to:sha(to),source,fromSource:kind!=='repair'&&!want.owner?'package':'garden',said:said??null,...(consequence?{consequence}:{}),package:sha(shipped),gardener:metadata.version};
 const content=(log??'')+JSON.stringify(entry)+'\n';
 const written=write(root,entryFile,to,[...keep,log===null?{path:LAWS_LOG,action:'create',content}:{path:LAWS_LOG,action:'update',previousContent:log,content}]);
 return {ok:true,kind,from:entry.from,to:entry.to,source,written,undo:'npm run gardener -- laws restore --said "<the owner\'s words>"'};
}
const words=v=>typeof v==='string'&&v.trim().length>0;
const holds=(root,entryFile,text)=>files(root,entryFile).every(f=>lawsIn(read(root,f)??'')===text);
const NONE={ok:false,state:'none',help:'The installed Assistant Base ships no laws.'};
const SAME={ok:false,help:'This is already the law text of this garden.'};
export function changeLaws(root,{text,said,consequence,entryFile='AGENTS.md',shipped=packageLaws()}={}){
 if(shipped===null)return NONE;
 if(!words(said))return {ok:false,help:'A law is changed only with the owner\'s own words: pass them with --said.'};
 if(!words(consequence))return {ok:false,help:'Name the consequence to the owner once, then pass it with --consequence.'};
 if(!words(text)||text.includes(LAWS_START)||text.includes(LAWS_END))return {ok:false,help:'Pass the complete new law text, without the marker lines.'};
 const to=lf(text).trimEnd()+'\n';
 // A text the owner wrote by hand is in place already; then only its record is missing.
 if(holds(root,entryFile,to)&&lawsState(root,{entryFile,shipped}).state!=='unrecorded')return SAME;
 return replace(root,{entryFile,shipped,to,source:to===shipped?'package':'garden',kind:'change',said,consequence});
}
// Without --to: repairs an unrecorded change, otherwise takes the last recorded change back.
export function restoreLaws(root,{to,said,entryFile='AGENTS.md',shipped=packageLaws()}={}){
 if(shipped===null)return NONE;
 const unrecorded=lawsState(root,{entryFile,shipped}).state==='unrecorded',want=expected(root,shipped),last=want.last;
 if(to===undefined&&unrecorded)return replace(root,{entryFile,shipped,to:want.text,source:want.owner?'garden':'package',kind:'repair'});
 if(!words(said))return {ok:false,help:'The owner decides this: pass their own words with --said.'};
 let text,source='garden';
 if(to===undefined&&!last)return {ok:false,help:'No change of the laws is recorded; nothing to take back.'};
 if(to==='package'||(to===undefined&&last.fromSource==='package')){text=shipped;source='package';}
 else if(to===undefined)text=snapshot(root,last.from);
 else if(/^[0-9a-f]{64}$/.test(to))text=snapshot(root,to);
 else return {ok:false,help:'--to takes `package` or the id of a kept text in '+LAWS_DIR+'.'};
 if(!unrecorded&&holds(root,entryFile,text))return SAME;
 return replace(root,{entryFile,shipped,to:text,source,kind:'restore',said});
}
