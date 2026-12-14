// The Gardener owns the work: a delegate's question card comes to it, never to the person.
// It answers from what it already holds before anything goes up. The handoff it gave comes
// first, then what it read itself (a file, the tracker, history). Only a question the person
// alone can answer goes up, and all of those go in one ask. An answer that was already in the
// handoff is a delegate defect, recorded as a `handoff-not-read` finding.
import fs from 'node:fs';
import path from 'node:path';
import {projectRoot,output,stat} from './files.mjs';
import {readAssignment,saveAssignment,relayAnswer,assignmentState,recordEvent,HANDOFF_REASON,HANDOFF_RULE} from './assignment.mjs';
import {RUN_ID_ENV} from './unattended.mjs';

const text=v=>typeof v==='string'&&v.trim().length>0;
const RUN_ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const FINDING_HANDOFF_NOT_READ='handoff-not-read';
export const findingsPath=runId=>'.cadence/runs/'+runId+'/findings.jsonl';
// Ticket envelope fields: routing and identity, never an answer to a delegate's question.
const ENVELOPE=new Set(['requestId','correlationId','caller','returnRoute','parentAddress','chainOfCommand','recipient','callbacks','transport','parent','preferences','checkpoint','requiresAcceptance','authority','scope']);
const words=s=>String(s).replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(w=>w.length>3&&w.endsWith('s')?w.slice(0,-1):w);
const norm=s=>String(s).toLowerCase().replace(/[^a-z0-9]/g,'');

// Every scalar in the handoff ticket with its path, envelope fields left out.
function fields(value,at=[]){
 if(value===null||value===undefined)return [];
 if(typeof value!=='object')return [{path:at.join('.'),leaf:at.at(-1),value}];
 if(Array.isArray(value))return value.every(v=>v===null||typeof v!=='object')?[{path:at.join('.'),leaf:at.at(-1),value:value.join(', ')}]:value.flatMap((v,i)=>fields(v,[...at,String(i)]));
 return Object.entries(value).flatMap(([k,v])=>at.length===0&&ENVELOPE.has(k)?[]:fields(v,[...at,k]));
}

// The words naming what a question asks for: the phrase after its question word ("What
// velocity should I plan with?" asks for velocity). A who-question asks for a person, so only
// a field named for one matches it. With no question word the whole question is the phrase.
const STOP=new Set(['is','are','was','were','the','a','an','our','my','your','their','this','that','team','s','do','does','we','should','i','to','use','of']);
export function askedPhrase(question){
 const all=words(question),at=all.findIndex(w=>['what','which','how','where','when','who','whom','whose'].includes(w));
 if(at<0)return all;
 if(['who','whom','whose'].includes(all[at]))return ['owner','approver','person','who'];
 const after=all.slice(at+1).filter(w=>!STOP.has(w)&&!['many','much'].includes(w));
 return after.slice(0,2);
}

// The handoff field that answers the question. A card's structured `asks_for` names the
// field exactly; otherwise a field matches when every word of its name is in the question.
// More than one match at the same specificity is no answer: the Gardener reads further.
export function fromHandoff(ticket,{question,asksFor}={}){
 const all=fields(ticket).filter(f=>text(f.leaf)&&!/^\d+$/.test(f.leaf));
 if(text(asksFor)){const hit=all.filter(f=>norm(f.leaf)===norm(asksFor)||norm(f.path)===norm(asksFor));return hit.length===1?{found:hit[0]}:{candidates:hit.map(f=>f.path)};}
 const asked=new Set(askedPhrase(question));
 // A field whose value the question already states is context the asker has, not what it asks.
 const stated=f=>norm(f.value).length>0&&norm(question).includes(norm(f.value));
 const hit=all.map(f=>({...f,name:words(f.leaf)})).filter(f=>f.name.length&&f.name.every(w=>asked.has(w))&&!stated(f));
 if(!hit.length)return {candidates:[]};
 const best=Math.max(...hit.map(f=>f.name.length)),top=hit.filter(f=>f.name.length===best);
 return top.length===1?{found:top[0]}:{candidates:top.map(f=>f.path)};
}

// Every handoff-not-read finding this role has in the run (no run ID: those recorded without one).
function roleFindings(root,role,runId){
 const dir=output(root,'.local/gardener/assignments'),all=[];
 if(stat(dir)?.isDirectory())for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.json')))all.push(...(JSON.parse(fs.readFileSync(path.join(dir,f),'utf8')).findings||[]));
 return all.filter(x=>x.kind===FINDING_HANDOFF_NOT_READ&&x.role===role&&(x.runId??null)===(runId??null));
}

// Records the finding; the second one for the same role in a run cancels this assignment for
// replacement (assignment-replace), by code and with no model turn.
function recordFinding(root,record,finding,runId){
 const writes=[];
 const fresh=readAssignment(root,record.requestId);
 fresh.findings=[...(fresh.findings||[]),finding];
 writes.push(saveAssignment(root,fresh));
 if(runId){const file=output(root,findingsPath(runId));fs.mkdirSync(path.dirname(file),{recursive:true});fs.appendFileSync(file,JSON.stringify(finding)+'\n');writes.push(findingsPath(runId));}
 const count=roleFindings(root,finding.role,runId).length;
 if(count<2||assignmentState(fresh).closed)return {writes,count,replace:null};
 fresh.history.push({id:`${HANDOFF_REASON}:${count}:cancelled`,event:'cancelled',requestId:fresh.requestId,at:finding.at,evidence:`${count} handoff-not-read findings for ${finding.role}`,reason:HANDOFF_REASON});
 saveAssignment(root,fresh);
 return {writes,count,replace:{requestId:fresh.requestId,role:finding.role,reason:HANDOFF_REASON,findings:count,rule:HANDOFF_RULE,
  next:'Replace the session: assignment-replace with a new request ID and a curated handoff (task state, decisions, evidence, open questions, next step), never the predecessor\'s transcript; then delegate-task. The successor\'s ticket carries intakeRule.'}};
}

// spec: {requestId, question (the blocked event ID), at, found?: {source: file|tracker|history, where, value}, runId?}
export function resolveQuestion({project,requestId,question,at,found,runId,env=process.env}){
 const root=projectRoot(project);
 const missing=[['requestId',requestId],['question',question],['at',at]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const run=text(runId)?runId:text(env[RUN_ID_ENV])?env[RUN_ID_ENV]:null;
 if(run&&!RUN_ID.test(run))return {ok:false,status:'returned-unexecuted',invalid:['runId'],writes:[]};
 const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.event==='blocked');
 const open=assignmentState(record).openQuestion;
 if(!entry||!open||open.eventId!==question)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 const card=entry.questionCard||null,asked=card?.question||entry.question,role=record.confirmation?.receiver||record.recipient?.id||record.ticket.recipient||null;
 const fromTicket=fromHandoff(record.ticket,{question:asked,asksFor:card?.asks_for});
 let source=null,where=null,value=null;
 if(fromTicket.found){source='handoff';where='handoff.'+fromTicket.found.path;value=fromTicket.found.value;}
 else if(found&&typeof found==='object'&&['file','tracker','history'].includes(found.source)&&text(found.where)&&found.value!==undefined&&found.value!==null){source=found.source;where=found.where;value=found.value;}
 if(!source)return {ok:true,status:'not-in-sources',requestId,question,asked,role,handoffCandidates:fromTicket.candidates,asked_person:false,writes:[],
  next:'Read the files, the tracker and the history this Gardener can reach, then run question-resolve again with found: {source, where, value}. Only a question whose answer the person alone holds goes up, together with every other such question in one ask (assignment-escalate; in an unattended run, park).'};
 const answer=`It's in the ${source}: ${source==='handoff'?where.slice('handoff.'.length):where} = ${typeof value==='string'?value:JSON.stringify(value)}`;
 const holder=record.ticket.caller,revision=(card?.answer?.revision||0)+1;
 const relayed=card?relayAnswer({project:root,requestId,question,at,answer,answeredBy:holder,note:`answered from the ${source}`,
  cardAnswer:{text:answer,decided_by:holder,level:'green',basis:`${source} ${where}`,authority_source:source,reversible:true,how_to_undo:'answer again with the next revision',answered_at:at,revision,...(revision>1?{supersedes:`${card.request_id}#r${revision-1}`}:{})}})
  :relayAnswer({project:root,requestId,question,answer,answeredBy:holder,at});
 if(!relayed.ok)return relayed;
 const finding=source==='handoff'?{kind:FINDING_HANDOFF_NOT_READ,role,requestId,question:asked,where,at,...(run?{runId:run}:{})}:null;
 const counted=finding?recordFinding(root,record,finding,run):{writes:[],replace:null};
 const writes=[...(relayed.writes||[]),...counted.writes];
 return {ok:true,status:'answered-from-'+source,requestId,question,answer,pointer:where,asked_person:false,relay:relayed.relay,finding,...(finding?{findings:counted.count}:{}),...(counted.replace?{replace:counted.replace}:{}),writes:[...new Set(writes)]};
}

// Findings: from the run report when a run ID is given, otherwise from every assignment record.
export function listFindings({project,runId,env=process.env}){
 const root=projectRoot(project),run=text(runId)?runId:text(env[RUN_ID_ENV])?env[RUN_ID_ENV]:null;
 if(run){
  if(!RUN_ID.test(run))return {ok:false,status:'returned-unexecuted',invalid:['runId'],writes:[]};
  const file=output(root,findingsPath(run)),findings=stat(file)?fs.readFileSync(file,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)):[];
  return {ok:true,runId:run,report:findingsPath(run),count:findings.length,findings,writes:[]};
 }
 const dir=output(root,'.local/gardener/assignments'),findings=[];
 if(stat(dir)?.isDirectory())for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.json')).sort())findings.push(...(JSON.parse(fs.readFileSync(path.join(dir,f),'utf8')).findings||[]));
 return {ok:true,count:findings.length,findings,writes:[]};
}

// Card intake, as code before any model turn. A delegate's question (a blocked event with a
// question, or a question card) must carry sources_checked, the base question card's field
// [{source, state: read | absent | inaccessible, finding, result?}], with the handoff read
// among it; `result` is an optional extension for what the read showed. Without that the
// question is returned unexecuted and nothing is recorded. A question the handoff answers is
// answered here with a pointer and counted.
export const CHECK_FIRST='read the handoff and sources first';
const SOURCE_STATES=['read','absent','inaccessible'];
export function sourcesCheckedProblems(list){
 if(!Array.isArray(list)||!list.length)return ['sources_checked'];
 if(list.some(c=>!c||typeof c!=='object'||!text(c.source)||!SOURCE_STATES.includes(c.state)||!text(c.finding)||(c.result!==undefined&&typeof c.result!=='string')))return ['sources_checked: [{source, state, finding, result?}]'];
 if(!list.some(c=>/^handoff\b/i.test(c.source.trim())&&c.state==='read'))return ['sources_checked: the handoff, read'];
 return [];
}
export function intakeEvent({project,requestId,event,runId,env=process.env}){
 const e=event&&typeof event==='object'?event:{};
 const asks=e.event==='blocked'&&(e.questionCard!==undefined||text(e.question));
 if(asks){
  const problems=sourcesCheckedProblems(e.questionCard!==undefined?e.questionCard?.sources_checked:e.sources_checked);
  if(problems.length)return {ok:false,status:'returned-unexecuted',reason:'not-checked',detail:CHECK_FIRST,missing:problems,responsibility:'sender',changed:false,writes:[]};
 }
 const recorded=recordEvent({project,requestId,event:e});
 if(!asks||!recorded.ok||recorded.status!=='applied')return recorded;
 const root=projectRoot(project),record=readAssignment(root,requestId),entry=record?.history.find(h=>h.id===e.id);
 if(!entry||!fromHandoff(record.ticket,{question:entry.questionCard?.question||entry.question,asksFor:entry.questionCard?.asks_for}).found)return recorded;
 const resolved=resolveQuestion({project:root,requestId,question:e.id,at:e.at,runId,env});
 return resolved.ok?{...resolved,intake:'answered-at-intake',writes:[...new Set([...(recorded.writes||[]),...resolved.writes])]}:{...recorded,intakeAnswer:resolved};
}
