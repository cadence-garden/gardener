// Owner preferences at the garden level ("Remember owner
// preferences"). The garden coordinator owns `.cadence/owner-preferences.md` in its
// own workspace. It passes the applicable preferences to each child in every
// delegated ticket (`preferences`), and the child's plant setup writes them as the
// read-only copy `.cadence/owner-preferences.garden.md` inside the child root. A
// Gardener reads only inside its own root: the garden copy, overridden per
// preference by its own `.cadence/owner-preferences.md`.
import fs from 'node:fs';
import path from 'node:path';
import {output,stat} from './files.mjs';

export const OWN='.cadence/owner-preferences.md';
export const GARDEN='.cadence/owner-preferences.garden.md';
const MARKER='<!-- generator: cadence-gardener-garden-preferences-v1 -->';
const KEY=/^[a-z0-9][a-z0-9.-]*$/;
// One line per preference: "- <preference>: <value> (confirmed by <who>, <when>)".
const LINE=/^- ([^:\s]+): (.+) \(confirmed by ([^,()]+), ([^()]+)\)$/;
const text=v=>typeof v==='string'&&v.trim().length>0&&!/[\r\n]/.test(v);
const when=v=>text(v)&&!Number.isNaN(Date.parse(v));

export function parsePreferences(content){
 const entries=[],invalid=[];
 for(const [i,raw] of content.split(/\r?\n/).entries()){
  const line=raw.trimEnd();if(!line.startsWith('- '))continue;
  const m=LINE.exec(line);
  if(!m||!KEY.test(m[1])||!when(m[4].trim())){invalid.push({line:i+1,text:line});continue;}
  entries.push({preference:m[1],value:m[2].trim(),confirmedBy:m[3].trim(),confirmedAt:m[4].trim()});
 }
 return {entries,invalid};
}

// Ticket field shape: {source, entries:[{preference, value, confirmedBy, confirmedAt}]}.
export function validatePreferences(p){
 const invalid=[];
 if(!p||typeof p!=='object'||Array.isArray(p))return ['preferences: {source, entries}'];
 if(!text(p.source))invalid.push('preferences.source');
 if(!Array.isArray(p.entries)||!p.entries.length)invalid.push('preferences.entries');
 const seen=new Set();
 for(const [i,e] of (Array.isArray(p.entries)?p.entries:[]).entries()){
  if(!e||typeof e!=='object'||!KEY.test(e.preference||'')||!text(e.value)||!text(e.confirmedBy)||/[,()]/.test(e.confirmedBy)||!when(e.confirmedAt)||/[()]/.test(e.value)||/[()]/.test(e.confirmedAt)||Object.keys(e).some(k=>!['preference','value','confirmedBy','confirmedAt'].includes(k)))invalid.push(`preferences.entries[${i}]: {preference, value, confirmedBy, confirmedAt (ISO time)}`);
  else if(seen.has(e.preference))invalid.push(`preferences.entries[${i}]: duplicate ${e.preference}`);
  else seen.add(e.preference);
 }
 if(Object.keys(p).some(k=>!['source','entries'].includes(k)))invalid.push('preferences: only source and entries');
 return invalid;
}

function readFile(root,relative){
 const file=output(root,relative),s=stat(file);
 if(!s)return null;
 if(!s.isFile())throw new Error(relative+' is not a regular file.');
 return fs.readFileSync(file,'utf8');
}

// The preferences that apply in this root: the garden copy, then this project's own
// file, which replaces single preferences. Reads nothing outside the root. With an
// incoming ticket's `preferences`, the ticket's entries replace the garden copy (they
// are the caller's current values); the project's own file still wins.
export function effectivePreferences(root,{ticket}={}){
 const sources=[],invalid=[],byKey=new Map();
 const layers=[[GARDEN,'garden'],[OWN,'project']];
 for(const [relative,scope] of layers){
  if(scope==='garden'&&ticket){
   sources.push({path:'ticket.preferences',scope:'ticket',source:ticket.source,entries:ticket.entries.length});
   for(const e of ticket.entries)byKey.set(e.preference,{...e,scope:'ticket'});
   continue;
  }
  const content=readFile(root,relative);if(content===null)continue;
  const parsed=parsePreferences(content);sources.push({path:relative,scope,entries:parsed.entries.length});
  for(const x of parsed.invalid)invalid.push({path:relative,...x});
  for(const e of parsed.entries)byKey.set(e.preference,{...e,scope});
 }
 const entries=[...byKey.values()].sort((a,b)=>a.preference.localeCompare(b.preference));
 return {entries,sources,invalid,defaults:!entries.length};
}

// The sending Gardener's identity: its workspace package name, else the root folder name.
export function gardenerId(root){
 try{const name=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).name;if(text(name))return name;}catch{}
 return path.basename(root);
}

// The ticket field this Gardener passes to a child, or null when it has none.
export function ticketPreferences(root){
 const e=effectivePreferences(root);
 if(!e.entries.length)return null;
 return {source:`${gardenerId(root)}: ${e.sources.map(s=>s.path).join(' + ')}`,entries:e.entries.map(({scope,...x})=>x)};
}

// Request receipt with an incoming ticket that carries `preferences`: refresh a
// missing or stale garden copy from the ticket, then return the effective set with the
// ticket's entries. A conflicting (not generated) file is left unchanged and reported;
// the ticket's values still apply to this request.
export function receivePreferences(root,preferences){
 const invalid=validatePreferences(preferences);
 if(invalid.length)return {ok:false,status:'returned-unexecuted',invalid,writes:[]};
 const checked=gardenCopy(root,preferences,{check:true});
 const copy=checked.status==='missing'||checked.status==='stale'?gardenCopy(root,preferences):checked;
 const effective=effectivePreferences(root,{ticket:preferences});
 return {ok:true,...effective,gardenCopy:{status:copy.status,path:GARDEN,...(copy.detail?{detail:copy.detail}:{})},...(copy.status==='conflict'?{conflict:{path:GARDEN,detail:copy.detail,applied:'ticket preferences for this request'}}:{}),writes:copy.writes||[]};
}

export function renderGardenCopy(p){
 const lines=p.entries.map(e=>`- ${e.preference}: ${e.value} (confirmed by ${e.confirmedBy}, ${e.confirmedAt})`);
 return `${MARKER}\n# Garden owner preferences (read-only copy)\n\nSource: ${p.source}. Written by plant setup from the coordinator's ticket; do not edit.\nOverride a single preference in \`${OWN}\`. Propose a garden-level change by a ticket\nto your immediate caller.\n\n${lines.join('\n')}\n`;
}

// Write or refresh the garden copy from a ticket's `preferences`. A file at that path
// without the generator marker is project-owned and is never overwritten.
export function gardenCopy(root,preferences,{check=false}={}){
 const invalid=validatePreferences(preferences);
 if(invalid.length)return {ok:false,status:'returned-unexecuted',invalid,writes:[]};
 const content=renderGardenCopy(preferences),current=readFile(root,GARDEN);
 if(current!==null&&!current.startsWith(MARKER))return {ok:false,status:'conflict',path:GARDEN,detail:'The file is not a generated garden copy; it is left unchanged.',writes:[]};
 const state=current===null?'missing':current===content?'current':'stale';
 if(check||state==='current')return {ok:true,status:state,path:GARDEN,check:Boolean(check),writes:[]};
 const file=output(root,GARDEN);fs.mkdirSync(output(root,'.cadence'),{recursive:true});fs.writeFileSync(file,content);
 return {ok:true,status:state==='missing'?'written':'refreshed',path:GARDEN,entries:preferences.entries.length,writes:[file]};
}
