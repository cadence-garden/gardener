// Delegated assignments: Delegate a task.
// One record per request ID, kept as a local run checkpoint at
// .local/gardener/assignments/<digest>.json. The authoritative copy is the linked
// ticket history; every record field can be rebuilt from it. Nothing here sends,
// wakes or executes anything: transport is a project binding.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {projectRoot,output,stat,inside} from './files.mjs';
import {frontmatter} from './registry.mjs';
import {children} from './project.mjs';
import {validatePreferences,ticketPreferences} from './preferences.mjs';
import {testHandoff} from './execution-mode.mjs';
import {delegationTrace,validDelegation,queueBinding,historyBinding,boundCheckpoint,DEFAULT_REWORK_LIMIT} from './delegation-unit.mjs';
export {routingQuestion} from './delegation-unit.mjs';

export const EVENTS=Object.freeze(['queued','started','blocked','result-ready','cancelled']);
// Chain of command: every ticket names its parent's address (the return route for the
// delegate's questions and start requests) and carries this rule. The sending Gardener
// fills both; a ticket missing either is returned unexecuted naming the field.
export const CHAIN_OF_COMMAND='Send your questions and start requests only to your parent, the Gardener that briefed you, at parentAddress. Never address the user: ask the user no question, offer no buttons or offers to start work, and never wait on the user.';
// Without any limit a role that coordinates others starts no helper. Every request therefore names one,
// where its receiver and a person can see and change it.
export const limitLine=(own,reworkLimit)=>{
 const given=reworkLimit!==undefined,rounds=given?reworkLimit:DEFAULT_REWORK_LIMIT;
 return 'Limit: '+(text(own)?own.trim().replace(/\s+/g,' ').replace(/\.$/,'')+'.'+(given?` Correction relay limit: ${rounds}.`:''):
  `one attempt for each step, and at most ${rounds} round${rounds===1?'':'s'} of review and correction.`+(given?'':' Another number in this request counts instead.'))+' A smaller limit of the project wins.';
};
export const CHAIN_FIELDS=Object.freeze(['parentAddress','chainOfCommand']);
const BASE='.local/gardener/assignments';
const ID=/^[A-Za-z0-9][A-Za-z0-9._:#/-]{0,159}$/;
const digest=value=>crypto.createHash('sha256').update(value).digest('hex').slice(0,24);
const text=v=>typeof v==='string'&&v.trim().length>0;
const recordPath=requestId=>`${BASE}/${digest(requestId)}.json`;

// Intent fields v2 (Communication Ticket): camelCase key -> the
// cards/intent-card.md field it carries. authorityEnvelope, notGranted and
// decisionLevel together carry authority_envelope. Any other key is a violation, so the
// raw turn and the fidelity report never travel.
export const INTENT_FIELDS=Object.freeze({objective:'objective',constraintsVerbatim:'constraints_verbatim',authorityEnvelope:'authority_envelope',notGranted:'authority_envelope',decisionLevel:'authority_envelope',nonGoals:'non_goals',verificationRequired:'verification_required',ambiguities:'ambiguities',originalReference:'original_reference'});
export const DECISION_LEVELS=Object.freeze(['strict','ownership','autonomous']);
const EQUAL_INTENT=['objective','constraintsVerbatim','nonGoals','verificationRequired','originalReference'];
// Exact comparison: same UTF-8 strings, same order; object keys are compared by name.
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
const list=v=>v===undefined?[]:v;
const rank=d=>d&&typeof d==='object'?DECISION_LEVELS.indexOf(d.level):-1;

// The parent intent a sender holds: the received upstream ticket (onward hop), a task
// record with or without its Intent card, or an Intent card itself (snake_case,
// ). Returns the camelCase intent, or null when the parent carries none.
export function parentIntentFrom(source){
 if(!source||typeof source!=='object')return null;
 if('intent' in source||'templateVersion' in source||'requestId' in source)return source.intent??null;
 const card='intentCard' in source?source.intentCard:source;
 if(!card||typeof card!=='object'||!('objective' in card))return null;
 const env=card.authority_envelope&&typeof card.authority_envelope==='object'&&!Array.isArray(card.authority_envelope)?card.authority_envelope:{allowed:card.authority_envelope};
 const level=env.decision_level;
 const out={objective:card.objective,constraintsVerbatim:card.constraints_verbatim,authorityEnvelope:env.allowed,notGranted:env.not_granted,
  decisionLevel:level&&typeof level==='object'?{level:level.level,...(level.override!==undefined?{override:level.override}:{})}:level,
  nonGoals:card.non_goals,verificationRequired:card.verification_required,
  ambiguities:Array.isArray(card.ambiguities)?card.ambiguities.map(a=>a&&typeof a==='object'?{point:a.point,sourceToCheck:a.source_to_check}:a):card.ambiguities,
  originalReference:card.original_reference};
 for(const k of Object.keys(out))if(out[k]===undefined)delete out[k];
 return out;
}

// Validate the ticket's intent against the parent's (v2). parentIntent:
// undefined = not supplied by the sender, null = the parent carries no intent.
function intentViolations(t,parentIntent){
 const missing=[],invalid=[],has=t.intent!==undefined;
 if(t.templateVersion!==undefined&&t.templateVersion!=='v2')invalid.push('templateVersion');
 if(!has){
  if(t.templateVersion==='v2'||parentIntent)missing.push('intent');
  return {missing,invalid};
 }
 if(t.templateVersion!=='v2'&&!invalid.includes('templateVersion'))missing.push('templateVersion');
 const i=t.intent;
 if(!i||typeof i!=='object'||Array.isArray(i)){invalid.push('intent');return {missing,invalid};}
 for(const k of Object.keys(i))if(!Object.hasOwn(INTENT_FIELDS,k))invalid.push('intent.'+k);
 if(!text(i.objective))missing.push('intent.objective');else if(i.objective.trim().toLowerCase()==='unknown')invalid.push('intent.objective');
 if(i.originalReference===undefined)missing.push('intent.originalReference');
 else if(!i.originalReference||typeof i.originalReference!=='object'||!text(i.originalReference.ref)||!/^[0-9a-f]{64}$/i.test(String(i.originalReference.sha256||''))||Object.keys(i.originalReference).some(k=>!['ref','sha256'].includes(k)))invalid.push('intent.originalReference');
 for(const k of ['constraintsVerbatim','nonGoals','verificationRequired','notGranted'])if(i[k]!==undefined&&(!Array.isArray(i[k])||!i[k].every(x=>typeof x==='string')))invalid.push('intent.'+k);
 if(i.authorityEnvelope!==undefined&&(!Array.isArray(i.authorityEnvelope)||!i.authorityEnvelope.every(e=>e&&typeof e==='object'&&text(e.item)&&text(e.source))))invalid.push('intent.authorityEnvelope');
 if(i.ambiguities!==undefined&&(!Array.isArray(i.ambiguities)||!i.ambiguities.every(a=>a&&typeof a==='object'&&text(a.point)&&text(a.sourceToCheck))))invalid.push('intent.ambiguities');
 if(i.decisionLevel!==undefined&&rank(i.decisionLevel)<0)invalid.push('intent.decisionLevel');
 // Against the parent, on every hop. The sender must hold it to send intent at all.
 if(parentIntent===undefined){missing.push('parentIntent');return {missing,invalid};}
 if(parentIntent===null){invalid.push('intent');return {missing,invalid};}
 const p=parentIntent,flag=k=>{if(!invalid.includes('intent.'+k)&&!missing.includes('intent.'+k))invalid.push('intent.'+k);};
 const one=k=>k==='objective'||k==='originalReference';
 for(const k of EQUAL_INTENT)if(canonical(one(k)?i[k]:list(i[k]))!==canonical(one(k)?p[k]:list(p[k])))flag(k);
 // Narrowing only removes entries and never rewrites them.
 const within=(child,parent)=>{const keys=new Set(list(parent).map(canonical));return list(child).every(x=>keys.has(canonical(x)));};
 if(!within(i.authorityEnvelope,p.authorityEnvelope))flag('authorityEnvelope');
 if(!within(p.notGranted,i.notGranted))flag('notGranted');
 if(!within(i.ambiguities,p.ambiguities))flag('ambiguities');
 // Decision level: never raised; an override is never added or changed and is removed
 // only when the resulting level is not higher than the parent's.
 const dc=i.decisionLevel,dp=p.decisionLevel;
 if(dp!==undefined&&dc===undefined)flag('decisionLevel');
 else if(dc!==undefined&&(dp===undefined||rank(dc)>rank(dp)||(dc.override!==undefined&&canonical(dc.override)!==canonical(dp.override))))flag('decisionLevel');
 return {missing,invalid};
}

// The chain-of-command fields of a child ticket on an onward hop: the receiving
// Gardener's own address and the rule carried unchanged from the upstream ticket.
export function onwardChain(upstream,ownAddress){
 if(!text(ownAddress))throw Error('onwardChain: the receiving Gardener\'s own address is required.');
 return {parentAddress:ownAddress.trim(),chainOfCommand:text(upstream?.chainOfCommand)?upstream.chainOfCommand:CHAIN_OF_COMMAND};
}

// Required ticket fields (Communication Ticket). An incomplete ticket is returned
// unexecuted with the missing names; nothing is resolved or written. parentIntent is
// the intent the sender holds for the parent (parentIntentFrom): undefined when not
// supplied, null when the parent carries none.
// upstream: the received upstream ticket on an onward hop, when the sender holds it.
export function validateDelegation(ticket,{parentIntent,upstream}={}){
 const t=ticket&&typeof ticket==='object'?ticket:{},missing=[];
 for(const key of ['requestId','correlationId','caller','outcome','scope','authority','returnRoute',...CHAIN_FIELDS])if(!text(t[key]))missing.push(key);
 if(!Array.isArray(t.criteria)||!t.criteria.length||!t.criteria.every(text))missing.push('criteria');
 if(!t.recipient&&!t.document&&!t.resource&&!t.workPath)missing.push('recipient or ownership evidence (document, resource or workPath)');
 if(t.callbacks!==undefined){
  if(!Array.isArray(t.callbacks?.events)||!t.callbacks.events.length)missing.push('callbacks.events');
  if(!text(t.callbacks?.route))missing.push('callbacks.route');
 }
 if(t.parent!==undefined&&(!text(t.parent?.requestId)||!text(t.parent?.link)))missing.push('parent.requestId and parent.link');
 const invalid=[];
 if(t.reworkLimit!==undefined&&(!Number.isInteger(t.reworkLimit)||t.reworkLimit<0))
  invalid.push('reworkLimit');
 // An explicitly agreed checkpoint: when, the one action then, and who agreed it.
 if(t.checkpoint!==undefined&&(!t.checkpoint||typeof t.checkpoint!=='object'||!text(t.checkpoint.action)||!text(t.checkpoint.agreedBy)||!text(t.checkpoint.at)||Number.isNaN(Date.parse(t.checkpoint.at))||Object.keys(t.checkpoint).some(k=>!['at','action','agreedBy'].includes(k))))invalid.push('checkpoint: {at (ISO time), action, agreedBy}');
 // Owner preferences the sender passes down; absent means the sender's own are attached.
 if(t.preferences!==undefined)invalid.push(...validatePreferences(t.preferences));
 // A curated handoff to a successor delegate: the five parts only, no user-addressed text.
 if(t.handoff!==undefined)invalid.push(...checkHandoff(t.handoff).problems);
 if(text(t.requestId)&&!ID.test(t.requestId))invalid.push('requestId');
 // On an onward hop the receiving Gardener is the parent of its child: it puts its own
 // address in the child ticket, never the upstream parent's.
 if(t.parent!==undefined&&upstream&&Object.hasOwn(upstream,'requestId')&&upstream.requestId!==t.parent?.requestId)
  invalid.push('parent.requestId');
 if(t.parent!==undefined&&text(t.parentAddress)&&upstream&&typeof upstream==='object'&&text(upstream.parentAddress)&&upstream.parentAddress.trim()===t.parentAddress.trim())invalid.push("parentAddress: an onward hop carries the receiving Gardener's own address, not the upstream parent's");
 for(const e of t.callbacks?.events||[])if(!EVENTS.includes(e))invalid.push('callbacks.events: '+e);
 // Intent fields v2: absent = v1 unless the parent carries intent.
 const intent=intentViolations(t,parentIntent);missing.push(...intent.missing);invalid.push(...intent.invalid);
 return {ok:!missing.length&&!invalid.length,missing,invalid};
}

// A small YAML subset (nested maps, scalars, [] / {} and "- scalar" lists): enough
// for .cadence/projects.yaml. Anything else is a malformed registry, never "absent".
export function parseRegistryYaml(source){
 const root={},stack=[{indent:-1,value:root}];
 const scalar=raw=>{const v=raw.replace(/\s+#.*$/,'').trim();if(v==='null'||v==='~'||v==='')return null;if(v==='[]')return [];if(v==='{}')return {};if(/^\[[^\[\]{}]*\]$/.test(v))return v.slice(1,-1).split(',').map(x=>scalar(x));if(/^[\[{]/.test(v))throw Error('Malformed registry: unsupported flow collection.');if(v==='true'||v==='false')return v==='true';if(/^-?\d+(\.\d+)?$/.test(v))return Number(v);return v.replace(/^(["'])(.*)\1$/,'$2');};
 const lines=String(source).split(/\r?\n/);
 for(let i=0;i<lines.length;i++){
  const line=lines[i];if(!line.trim()||/^\s*#/.test(line))continue;
  const indent=line.length-line.trimStart().length,body=line.trim();
  while(stack.length>1&&indent<=stack.at(-1).indent)stack.pop();
  const parent=stack.at(-1);
  const item=/^-\s+(.*)$/.exec(body);
  if(item){if(!Array.isArray(parent.value))throw Error(`Malformed registry at line ${i+1}.`);parent.value.push(scalar(item[1]));continue;}
  const kv=/^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(body);
  if(!kv||Array.isArray(parent.value))throw Error(`Malformed registry at line ${i+1}.`);
  const [,key,rest]=kv;
  if(rest!==undefined&&rest.replace(/\s+#.*$/,'').trim()!==''){parent.value[key]=scalar(rest);continue;}
  const next=lines.slice(i+1).find(l=>l.trim()&&!/^\s*#/.test(l));
  const child=next&&/^\s*-\s/.test(next)&&next.length-next.trimStart().length>indent?[]:{};
  parent.value[key]=child;stack.push({indent,value:child});
 }
 return root;
}
const repoKey=url=>{const m=/^https?:\/\/([^/\s]+)\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:[/#?].*)?$/i.exec(String(url||''));return m?`${m[1]}/${m[2]}/${m[3]}`.toLowerCase():null;};
const boardKey=url=>{const m=/^https?:\/\/([^/\s]+)\/(?:users|orgs)\/([^/\s]+)\/projects\/(\d+)/i.exec(String(url||''));return m?`${m[1]}/${m[2]}/projects/${m[3]}`.toLowerCase():null;};

function documentOwners(root,relative){
 const file=output(root,relative),info=stat(file);
 if(!info?.isFile())return {gap:`Document ${relative} is not readable.`};
 const meta=frontmatter(fs.readFileSync(file,'utf8'));
 const owners=[...(meta.owner?[meta.owner]:[]),...String(meta.owners||'').replace(/^\[|\]$/g,'').split(',')].map(s=>s.trim().replace(/^["']|["']$/g,'')).filter(Boolean);
 return {owners:[...new Set(owners)]};
}
function projectOwners(root,resource){
 const file=output(root,'.cadence/projects.yaml');if(!stat(file))return [];
 const registry=parseRegistryYaml(fs.readFileSync(file,'utf8')),key=repoKey(resource),board=boardKey(resource),found=[];
 for(const [id,project] of Object.entries(registry.projects||{})){
  const repos=Object.values(project?.repositories||{}).map(r=>repoKey(r?.url)),backlogs=Object.values(project?.backlogs||{});
  const match=(board&&backlogs.some(b=>boardKey(b?.board_url)===board))||(key&&(repos.includes(key)||backlogs.some(b=>repoKey(b?.repository_url)===key)));
  if(match)found.push({kind:'project',id,name:project.name||id,gardener:project.gardener||project.owner||'this workspace Gardener'});
 }
 return found;
}
function childOwners(root,workPath){
 const registry=children({project:root}),target=path.resolve(root,workPath);
 return registry.children.filter(c=>inside(c.root,target)).map(c=>({kind:'child',id:c.id,name:c.name,root:c.root,ready:Boolean(c.available&&c.entry),...(c.chat?{transport:c.chat}:{})}));
}

// Recipient order (decision): document owner field, then the project from
// .cadence/projects.yaml, then the child Gardener whose scope contains the work.
// The first tier that applies decides; none or several in that tier is a gap.
export function chooseRecipient(root,{recipient,document,resource,workPath}={}){
 if(recipient)return {recipient:{kind:'named',name:String(recipient)},source:'named'};
 const tiers=[];
 if(document){const d=documentOwners(root,document);if(d.gap)return {gap:'no-owner',detail:d.gap};if(d.owners.length)tiers.push({source:'document',candidates:d.owners.map(name=>({kind:'owner',name,document}))});else return {gap:'no-owner',detail:`Document ${document} has no owner or owners field.`};}
 if(resource){const p=projectOwners(root,resource);if(p.length)tiers.push({source:'projects.yaml',candidates:p});}
 if(workPath){const c=childOwners(root,workPath);if(c.length)tiers.push({source:'gardener.json',candidates:c});}
 const first=tiers[0];
 if(!first)return {gap:'no-owner',detail:'No document owner, registered project or child Gardener scope applies.'};
 if(first.candidates.length>1)return {gap:'ambiguous-owner',detail:`Several ${first.source} owners apply.`,candidates:first.candidates};
 return {recipient:first.candidates[0],source:first.source};
}

export function readAssignment(root,requestId){
 const file=output(root,recordPath(requestId));
 if(!stat(file))return null;
 const source=fs.readFileSync(file,'utf8'),stop=problem=>Object.assign(Error(`Assignment record ${requestId}: ${problem}`),{code:'DELEGATION_CHANGED'});
 let record;try{record=JSON.parse(source);}catch{throw stop('the file is not valid JSON.');}
 if(record?.requestId!==requestId)throw stop('the file does not match its request ID.');
 if(!validDelegation(record))throw stop('the recorded delegation binding changed.');
 return record;
}
export function checkedAssignment(root,requestId){
 try{return {record:readAssignment(root,requestId)};}
 catch(error){
  if(error.code!=='DELEGATION_CHANGED')throw error;
  return {failure:{ok:false,status:'binding-mismatch',requestId,detail:error.message,responsibility:'sender',writes:[]}};
 }
}
export function saveAssignment(root,record){
 if(record.schemaVersion===2)record.historyBinding=historyBinding(record);
 const file=output(root,recordPath(record.requestId));fs.mkdirSync(path.dirname(file),{recursive:true});
 const temporary=file+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(temporary,JSON.stringify(record,null,2)+'\n',{flag:'wx'});fs.renameSync(temporary,file);
 return file;
}
const comparable=ticket=>JSON.stringify(Object.keys(ticket).sort().map(k=>[k,ticket[k]]));

// The ticket to deliver: the sender's ticket plus the attached owner preferences.
const delivered=record=>record.preferences?{...record.ticket,preferences:record.preferences}:record.ticket;

// Prepare the handoff. Retry looks the request ID up first and never queues a
// duplicate: a confirmed record is returned as is; a pending one is resent unchanged.
// parent: what the sender holds for the parent intent (parentIntentFrom): the received
// upstream ticket on an onward hop, or the task record / its Intent card on the first hop.
export function delegateTask({project,ticket,parent,routingJudgment,testMode,now=new Date()}){
 const upstream=parent&&typeof parent==='object'&&ticket?.parent&&Object.hasOwn(parent,'requestId')?parent:undefined;
 const parentIntent=parent===undefined?undefined:parentIntentFrom(parent);
 const root=projectRoot(project),check=validateDelegation(ticket,{parentIntent,upstream});
 if(!check.ok)return {ok:false,status:'returned-unexecuted',...check,responsibility:'sender',writes:[]};
 const {record:existing,failure}=checkedAssignment(root,ticket.requestId);
 if(failure)return failure;
 const mismatch={ok:false,status:'binding-mismatch',requestId:ticket.requestId,responsibility:'sender',writes:[]};
 if(existing){
  if(comparable(existing.ticket)!==comparable(ticket))return {ok:false,status:'request-id-conflict',requestId:ticket.requestId,detail:'This request ID already carries a different ticket; use the recorded one or a new request ID.',responsibility:'sender',writes:[]};
  const trace=existing.trace;
  if(trace){
   const again=delegationTrace(existing,parentIntent,routingJudgment);
   if(!again||again.judgment.inputDigest!==trace.judgment.inputDigest)return mismatch;
  }else if(routingJudgment!==undefined)return mismatch;
  if(existing.confirmation)return {ok:true,status:'already-queued',retry:true,duplicate:false,requestId:ticket.requestId,confirmation:existing.confirmation,record:output(root,recordPath(ticket.requestId)),responsibility:'receiver',writes:[],...(trace?{trace}:{})};
  existing.attempts.push({at:now.toISOString()});const file=saveAssignment(root,existing);
  return {ok:true,status:'pending-confirmation',retry:true,duplicate:false,requestId:ticket.requestId,recipient:existing.recipient,ticket:delivered(existing),record:file,responsibility:'sender',writes:[file],...(trace?{trace}:{}),next:'Resend this same ticket through the bound transport and wait for its queue confirmation. No new ticket is queued.'};
 }
 const choice=chooseRecipient(root,ticket);
 if(choice.gap)return {ok:false,status:'blocked',gap:choice.gap,detail:choice.detail,...(choice.candidates?{candidates:choice.candidates}:{}),requestId:ticket.requestId,responsibility:'sender',dispatched:false,writes:[]};
 if(choice.recipient.kind==='child'&&!choice.recipient.ready)return {ok:false,status:'blocked',gap:'recipient-not-ready',detail:`Child Gardener ${choice.recipient.id} has no workspace or entry.`,requestId:ticket.requestId,responsibility:'sender',dispatched:false,writes:[]};
 // Test mode: the recipient is resolved and the handoff returned for the trace; nothing is
 // recorded or queued, and the launcher starts the child with its own envelope.
 if(testMode?.active){
  if(testMode.blocked)return {ok:false,status:'blocked',gap:'test-envelope',detail:testMode.blocked,requestId:ticket.requestId,writes:[]};
  const decision=delegationTrace({ticket,recipient:choice.recipient,recipientSource:choice.source},parentIntent,routingJudgment);
  if(!decision)return mismatch;
  const to=typeof ticket.recipient==='string'?ticket.recipient:choice.recipient.id;
  return {ok:true,status:'test-handoff',trace:decision,requestId:ticket.requestId,handoff:testHandoff(testMode,ticket,to),recipient:choice.recipient,recipientSource:choice.source,dispatched:false,writes:[],
   next:'Test mode: list this handoff in your trace with its order. Nothing was queued; the launcher decides whether to start the child.'};
 }
 const internal=ticket.requiresAcceptance?['result-ready']:[];
 // The sender's applicable owner preferences travel with every delegated ticket
 // unless the ticket already carries its own.
 const preferences=ticket.preferences===undefined?ticketPreferences(root):null;
 const record={schemaVersion:2,requestId:ticket.requestId,correlationId:ticket.correlationId,ticket,...(preferences?{preferences}:{}),recipient:choice.recipient,recipientSource:choice.source,
  ...(ticket.parent?{parent:ticket.parent}:{}),callbacks:{user:ticket.callbacks?.events||[],internal,route:ticket.callbacks?.route||ticket.returnRoute},
  transport:ticket.transport||choice.recipient.transport||'project-binding',wake:false,attempts:[{at:now.toISOString()}],confirmation:null,history:[]};
 record.trace=delegationTrace(record,parentIntent,routingJudgment);
 if(!record.trace)return mismatch;
 record.attempts[0].delegation=record.trace.binding;
 const file=saveAssignment(root,record);
 const marker=delegateMarker(typeof ticket.recipient==='string'?ticket.recipient:record.recipient?.id,ticket.parentAddress||ticket.caller);
 return {ok:true,status:'pending-confirmation',trace:record.trace,retry:false,requestId:ticket.requestId,ticket:delivered(record),delegateMarker:marker,recipient:record.recipient,recipientSource:record.recipientSource,callbacks:record.callbacks,transport:record.transport,wake:false,record:file,responsibility:'sender',writes:[file],
  next:'Deliver this ticket through the bound transport for ordinary queue processing (no wake-up); a new delegate session\'s first prompt starts with delegateMarker as its own first line. The handoff counts only after the receiver confirms queue placement for this request ID.'};
}

// Record the receiver's queue confirmation: request ID, receiving Gardener, linked
// assignment ticket and confirmation time. It is the first tracked event.
export function confirmQueued({project,requestId,receiver,assignment,confirmedAt,evidence}){
 const root=projectRoot(project),missing=[['requestId',requestId],['receiver',receiver],['assignment',assignment],['confirmedAt',confirmedAt]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const {record,failure}=checkedAssignment(root,requestId);
 if(failure)return failure;
 if(!record)return {ok:false,status:'unknown-request',requestId,detail:'No handoff with this request ID was prepared here.',writes:[]};
 const expected=record.recipient.id||record.recipient.name;
 if(receiver!==expected)return {ok:false,status:'receiver-mismatch',requestId,expected,received:receiver,responsibility:'sender',writes:[]};
 const confirmation={requestId,receiver,assignment,confirmedAt};
 if(record.confirmation){
  const same=JSON.stringify(record.confirmation)===JSON.stringify(confirmation);
  return same?{ok:true,status:'already-confirmed',confirmation,responsibility:'receiver',writes:[],...(record.trace?{trace:record.trace}:{})}:{ok:false,status:'confirmation-mismatch',requestId,recorded:record.confirmation,writes:[]};
 }
 record.confirmation=confirmation;
 record.history.push({id:`${requestId}:queued`,event:'queued',requestId,at:confirmedAt,evidence:evidence||assignment,owner:receiver});
 if(record.trace)record.queueBinding=queueBinding(record);
 const file=saveAssignment(root,record);
 return {ok:true,status:'queued',confirmation,responsibility:'receiver',record:file,writes:[file],...(record.trace?{trace:record.trace}:{}),next:'Track this assignment from the queue confirmation (track-delegated-task).'};
}

// Track a delegated task. State is derived only from the
// recorded history (queue confirmation, then observed events and relayed answers),
// so a new context rebuilds it from the ticket history alone. Nothing polls.
const TERMINAL=new Set(['cancelled']);
export function assignmentState(record){
 const history=Array.isArray(record?.history)?record.history:[];
 const ready=history.findLast(e=>e.event==='result-ready'&&text(e.revision));
 let state=null,last=null,open=null,openCard=null,resumed=false,owner=record?.confirmation?.receiver||null,working=null;
 for(const entry of history){
  // Answers resume the open question once (an asker's stub resume counts as its one
  // resume); later answer revisions (kind answer-revision) never resume again.
  if(entry.kind){if(entry.kind==='answer'&&open&&entry.question===open.eventId){open=null;openCard=null;state=working||'queued';resumed=true;}continue;}
  last=entry;if(entry.owner)owner=entry.owner;
  if(entry.event==='blocked'){working=state==='blocked'?working:state;state='blocked';open={eventId:entry.id,question:entry.question||null};openCard=cardSummary(entry);resumed=false;}
  else{state=entry.event;resumed=false;open=null;openCard=null;}
 }
 const acceptance=Boolean(record?.callbacks?.internal?.includes('result-ready'));
 // The latest acceptance disposition. An accepted one closes the assignment
 // unless a new revision was requested after it.
 const disposition=(record?.dispositions||[]).at(-1)||null;
 const reopened=Boolean(disposition&&(record?.revisionRequests||[]).some(r=>r.afterRevision===disposition.revision));
 const accepted=disposition?.decision==='accepted'&&!reopened,closed=TERMINAL.has(state)||accepted;
 // A result is newer than the disposition by its revision; without one, by its time.
 const newer=Boolean(disposition)&&(ready?ready.revision!==disposition.revision:state==='result-ready'&&!(Date.parse(disposition.at)>=Date.parse(last.at)));
 const decided=state==='result-ready'&&disposition&&!reopened&&!newer;
 // An agreed checkpoint stays outstanding until an event is observed at or after its time.
 const checkpoint=record?.ticket?.checkpoint||null,finished=closed||state==='result-ready';
 const outstanding=Boolean(checkpoint&&!finished&&!history.some(h=>!h.kind&&h.event!=='queued'&&Date.parse(h.at)>=Date.parse(checkpoint.at)));
 const waiting=outstanding?`at ${checkpoint.at}: ${checkpoint.action} (agreed by ${checkpoint.agreedBy}); otherwise wait for the next observed event`:'wait for the next observed event';
 const next=accepted?'none: the result is accepted':decided?{rework:'rework with the same owner for the named gaps','blocked-decision':'decide upstream; the owner keeps the assignment'}[disposition.decision]:reopened&&state==='result-ready'&&Date.parse(record.revisionRequests.at(-1).at)>=Date.parse(last?.at)?'wait for the requested new revision from the same owner':!state?'wait for the queue confirmation':state==='blocked'?'answer the open question through the caller chain':state==='result-ready'?(acceptance?'verify and accept the result (verify-and-accept)':'report the result to the caller'):TERMINAL.has(state)?'none: the assignment is closed':waiting;
 return {requestId:record?.requestId??null,correlationId:record?.correlationId??null,owner,state,
  ...(ready?{resultReady:{eventId:ready.id,owner:ready.owner,revision:ready.revision,evidence:ready.evidence}}:{}),
  disposition:disposition?{decision:disposition.decision,revision:disposition.revision,nextOwner:disposition.nextOwner}:null,open:!closed,closed,...(reopened?{revisionRequested:true}:{}),lastEvent:last?{id:last.id,event:last.event,at:last.at,evidence:last.evidence}:null,
  openQuestion:open,openQuestionCard:openCard,resumed,checkpoint:checkpoint?{...checkpoint,outstanding}:null,callbackChain:{route:record?.callbacks?.route??null,parent:record?.parent??null,user:record?.callbacks?.user||[],internal:record?.callbacks?.internal||[]},
  ...(disposition?.progress?{progress:disposition.progress}:{}),
  next:!closed&&disposition?.progress?.state==='hold'&&!newer&&state!=='blocked'?disposition.next:next,polling:false};
}

// Apply one observed event. It applies only with evidence and the matching request
// ID; a duplicate event ID is ignored; a foreign request ID is a reported mismatch.
// A `blocked` event may carry a question card (`questionCard`); a v1 sender's
// free-text `question` is wrapped into a card by this (receiving) Gardener.
export function recordEvent({project,requestId,event}){
 const root=projectRoot(project),e=event&&typeof event==='object'?event:{};
 const missing=[['requestId',requestId],['event.id',e.id],['event.event',e.event],['event.requestId',e.requestId],['event.evidence',e.evidence],['event.at',e.at]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,changed:false,writes:[]};
 if(!EVENTS.includes(e.event))return {ok:false,status:'unknown-event',event:e.event,allowed:EVENTS,changed:false,writes:[]};
 if(e.questionCard!==undefined&&e.event!=='blocked')return {ok:false,status:'returned-unexecuted',missing:[],invalid:['questionCard: only a blocked event carries a question card'],changed:false,writes:[]};
 const record=readAssignment(root,requestId);
 if(!record)return {ok:false,status:'unknown-request',requestId,changed:false,writes:[]};
 if(e.requestId!==requestId)return {ok:false,status:'request-id-mismatch',expected:requestId,received:e.requestId,changed:false,state:assignmentState(record),writes:[]};
 const prior=record.history.find(h=>h.id===e.id);
 const pinned=e.event==='result-ready'&&e.revision!==undefined;
 if(pinned&&(!text(e.revision)||e.revision!==e.revision.trim()||(e.owner!==undefined&&!text(e.owner))))
  return {ok:false,status:'returned-unexecuted',invalid:['event.revision or event.owner'],changed:false,writes:[]};
 if(prior){
  if((pinned||prior.event==='result-ready'&&prior.revision!==undefined)&&
     (e.event!==prior.event||e.revision!==prior.revision||e.evidence!==prior.evidence||
      (e.owner!==undefined&&e.owner!==prior.owner)))
   return {ok:false,status:'event-conflict',eventId:e.id,changed:false,writes:[]};
  return {ok:true,status:'duplicate-ignored',eventId:e.id,changed:false,state:assignmentState(record),writes:[]};
 }
 if(!record.confirmation)return {ok:false,status:'not-queued',detail:'No queue confirmation is recorded for this request ID.',changed:false,writes:[]};
 const before=assignmentState(record);
 if(e.event==='result-ready'&&before.resultReady&&!pinned)
  return {ok:false,status:'returned-unexecuted',missing:['event.revision'],
   detail:'This job already has a result with a revision. Give the revision that its own worker delivered, never the reportedRevision of a relay from a lower job.',changed:false,writes:[]};
 if(before.closed)return {ok:false,status:'assignment-closed',detail:TERMINAL.has(before.state)?'The assignment was cancelled.':'The result is accepted; request a new revision first.',event:e.event,eventId:e.id,changed:false,state:before,writes:[]};
 // Transport redelivery may have a new event ID. It cannot move the current
 // result back to a previous revision or change the owner or evidence of a pin.
 if(pinned){
  const seen=record.history.findLast(h=>h.event==='result-ready'&&h.revision===e.revision);
  if(seen){
   if(before.resultReady?.revision!==e.revision||seen.owner!==(e.owner??before.owner)||seen.evidence!==e.evidence)
    return {ok:false,status:'event-conflict',eventId:e.id,changed:false,writes:[]};
   return {ok:true,status:'duplicate-ignored',eventId:e.id,changed:false,state:before,writes:[]};
  }
 }
 if(e.event==='queued')return {ok:true,status:'duplicate-ignored',detail:'The queue confirmation is already the queued event.',changed:false,state:before,writes:[]};
 const carded=e.event==='blocked'&&(e.questionCard!==undefined||text(e.question));
 const received=carded?receiveCard(root,record,e):null;
 if(received?.result)return received.result;
 const entry={id:e.id,event:e.event,requestId,at:e.at,evidence:e.evidence,...(text(e.owner)?{owner:e.owner}:{}),...(received?{question:received.card.question,...received.entry}:text(e.question)?{question:e.question}:{})};
 if(pinned){entry.revision=e.revision;entry.owner=e.owner??before.owner;}
 record.history.push(entry);
 if(received?.mode==='reused')record.history.push({id:`${e.id}:answer`,kind:'answer',requestId,question:e.id,answer:received.card.answer.text??null,answeredBy:received.card.answer.decided_by,at:e.at,revision:received.card.answer.revision,reused:true});
 const file=saveAssignment(root,record),state=assignmentState(record);
 if(received?.linkedRecord)saveAssignment(root,received.linkedRecord);
 const writes=[file,...(received?.linkedRecord?[output(root,recordPath(received.linkedRecord.requestId))]:[])];
 // Relay one hop: to the immediate caller's route, addressed to the upstream ticket.
 // A question card adds the holder's additions[] entry and keeps the plain question
 // for v1 callers; request_id and correlationId stay unchanged. The worker and revision
 // of this hop are named as reported: on the upstream ticket they set no owner and no pin.
 const upstream={to:record.callbacks.route,requestId:record.parent?.requestId||null,correlationId:record.correlationId,event:e.event,eventId:e.id,evidence:e.evidence,...(entry.question?{question:entry.question}:{}),
  ...(pinned?{reportedRevision:entry.revision,reportedBy:entry.owner}:{}),
  ...(received?{questionCard:{...entry.questionCard,additions:[...entry.questionCard.additions,{by:entry.holder,at:e.at,context:text(e.addition)?e.addition:'forwarded as received',sources_checked_added:[],recommendation:entry.questionCard.recommendation}]}}:{})};
 // A blocked question is held here first: this Gardener answers it within its own
 // authority (assignment-answer) and sends the relay up only when it cannot. A
 // question card is always held and answered back (callback on by default),
 // whatever user notification events were selected.
 const holdBlocked=e.event==='blocked'&&(Boolean(received)||!record.callbacks.user.includes('blocked'));
 const quiet=received&&received.mode!=='held';
 const relay=quiet?null:holdBlocked?{...upstream,forwardIfBeyondAuthority:true}:record.callbacks.user.includes(e.event)?upstream:null;
 const top=!record.parent;
 const decision=e.event==='blocked'&&!quiet?{holder:record.ticket.caller,question:e.id,answer:'npm run gardener -- assignment-answer',forward:holdBlocked?(received&&top?'only if beyond this Gardener\'s authority: as the top Gardener escalate to the person (npm run gardener -- assignment-escalate)':'only if the decision is beyond this Gardener\'s authority'):'relayed upstream as a selected event; the holder may still answer'}:null;
 const acceptance=e.event==='result-ready'&&record.callbacks.internal.includes('result-ready')?{route:'verify-and-accept',requestId,correlationId:record.correlationId,eventId:e.id,...(entry.revision?{revision:entry.revision}:{}),evidence:e.evidence,criteria:record.ticket.criteria}:null;
 const card=received?{questionSent:{event:QUESTION_SENT,terminal:false,request_id:entry.questionCard.request_id,hop_id:entry.hopId??null,dedup_key:entry.questionCard.dedup_key,blocked_step:entry.questionCard.holding?.blocked_step,checkpoint_ref:entry.questionCard.holding?.checkpoint_ref,waitingOn:entry.holder,wake_event:entry.questionCard.holding?.wake_event||'answer received'},callback:entry.questionCard.callback,...received.report}:{};
 return {ok:true,status:received?.status||'applied',changed:true,state,relay,...(decision?{decision}:{}),...card,acceptance,userNotification:record.callbacks.user.includes(e.event),record:file,writes};
}

// Relay an answer back to the same owner that asked. A v1 answer is plain text
// (`answer`, `answeredBy`). A card answer (`cardAnswer`, or the answered
// `questionCard` relayed from above) carries the complete answer block; it resumes
// the asker once, reaches every linked asker, and a later revision replaces it
// (answer_history[]) without a second resume.
export function relayAnswer({project,requestId,question,answer,answeredBy,at,cardAnswer,questionCard,note,adopted}){
 const root=projectRoot(project),incoming=questionCard&&typeof questionCard==='object'?questionCard:null,given=cardAnswer??incoming?.answer;
 if(given===undefined||given===null){
  const missing=[['requestId',requestId],['question',question],['answer',answer],['answeredBy',answeredBy],['at',at]].filter(([,v])=>!text(v)).map(([k])=>k);
  if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
  const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
  const open=assignmentState(record).openQuestion;
  if(!open||open.eventId!==question)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
  const entry=record.history.find(h=>h.id===question);
  // A v1 answer on a card closes it for dedup without a complete answer block to reuse.
  if(entry?.questionCard)entry.answeredV1=true;
  record.history.push({id:`${question}:answer`,kind:'answer',requestId,question,answer,answeredBy,at});
  const file=saveAssignment(root,record),owner=answerTarget(record,entry);
  return {ok:true,status:'answer-relayed',to:owner,state:assignmentState(record),relay:{to:owner,requestId,question,answer},record:file,writes:[file]};
 }
 const plain=text(answer)?answer:text(given?.text)?given.text:null,by=text(answeredBy)?answeredBy:given?.decided_by;
 const missing=[['requestId',requestId],['question',question],['answer',plain],['answeredBy',by],['at',at]].filter(([,v])=>!text(v)).map(([k])=>k);
 const invalid=answerProblems(given);
 if(missing.length||invalid.length)return {ok:false,status:'returned-unexecuted',missing:[...missing,...invalid],writes:[]};
 const records=new Map(),load=id=>{if(!records.has(id))records.set(id,readAssignment(root,id));return records.get(id);};
 const record=load(requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.event==='blocked');
 if(!entry?.questionCard)return {ok:false,status:'no-open-question',requestId,question,detail:'No question card is recorded for this blocked event; answer it as v1 (answer, answeredBy).',writes:[]};
 const card=entry.questionCard;
 if(incoming&&incoming.request_id!==card.request_id)return {ok:false,status:'request-id-mismatch',expected:card.request_id,received:incoming.request_id,writes:[]};
 if(incoming&&incoming.correlation_id!==card.correlation_id)return {ok:false,status:'correlation-id-mismatch',expected:card.correlation_id,received:incoming.correlation_id,writes:[]};
 if(entry.linkedTo)return {ok:false,status:'linked-asker',detail:'This asker is linked to an open card; answer that card and the answer reaches every linked asker.',linkedTo:entry.linkedTo,writes:[]};
 // Adopt the top Gardener's escalation from the card relayed down, never invent one.
 if(!card.human_escalation&&incoming?.human_escalation?.publisher_receipt)card.human_escalation=incoming.human_escalation;
 if(card.red_reason||incoming?.red_reason){
  if(!card.red_reason)card.red_reason=incoming.red_reason;
  if(!text(card.human_escalation?.publisher_receipt))return {ok:false,status:'refused',reason:'red-item-needs-human-escalation',detail:`A card carrying red_reason (${card.red_reason}) is answered only with the top Gardener's human_escalation and its Publisher receipt.`,requestId,request_id:card.request_id,changed:false,writes:[]};
 }
 if(card.closure)return {ok:false,status:'card-closed',closure:card.closure,request_id:card.request_id,changed:false,writes:[]};
 const current=card.answer;
 if(current&&given.revision<=current.revision)return {ok:true,status:'duplicate-ignored',detail:'This answer revision is already recorded (one callback per request_id and revision).',request_id:card.request_id,revision:given.revision,changed:false,state:assignmentState(record),writes:[]};
 const notes=[...(card.answer_notes||[])];for(const n of incoming?.answer_notes||[])if(!notes.some(m=>JSON.stringify(m)===JSON.stringify(n)))notes.push(n);
 const holder=record.ticket.caller;
 notes.push({by:holder,at,adopted:adopted||(given.decided_by===holder?'decided-on-basis':'yes'),note:text(note)?note:given.decided_by===holder?'decided here':`adopted from ${given.decided_by}`});
 const next={...card,answer:{...given,text:plain},answer_notes:notes,...(current?{answer_history:[...(card.answer_history||[]),current]}:{})};
 const skipped=new Set(),deliveries=[],apply=(rec,ent,cardValue)=>{
  ent.questionCard=cardValue;
  const open=assignmentState(rec).openQuestion,resumes=Boolean(open&&open.eventId===ent.id);
  rec.history.push(resumes?{id:`${ent.id}:answer`,kind:'answer',requestId:rec.requestId,question:ent.id,answer:plain,answeredBy:by,at,revision:given.revision}
   :{id:`${ent.id}:answer:r${given.revision}`,kind:'answer-revision',requestId:rec.requestId,question:ent.id,answer:plain,answeredBy:by,at,revision:given.revision});
  const to=answerTarget(rec,ent);
  deliveries.push({to,requestId:rec.requestId,question:ent.id,request_id:cardValue.request_id,revision:given.revision,resumed:resumes,relay:{to,requestId:rec.requestId,question:ent.id,answer:plain,questionCard:cardValue}});
 };
 apply(record,entry,next);
 // Every linked asker (same dedup_key or linked by judgement at this holder) gets every revision.
 for(const other of ledger(root,skipped))for(const h of other.history||[])if(h.linkedTo?.request_id===card.request_id&&h.holder===entry.holder){
  const rec=load(other.requestId),ent=rec.history.find(x=>x.id===h.id);
  apply(rec,ent,{...ent.questionCard,answer:next.answer,answer_notes:notes,...(next.answer_history?{answer_history:next.answer_history}:{})});
 }
 const writes=[...new Set([...records.values()].map(r=>saveAssignment(root,r)))];
 const [own,...linked]=deliveries;
 return {ok:true,status:current?'answer-replaced':'answer-relayed',to:own.to,resumed:own.resumed,request_id:card.request_id,revision:given.revision,state:assignmentState(record),relay:own.relay,linked,...skippedRecords(skipped),
  ...(given.level==='yellow'&&!current?{forwardForView:'yellow answer under ownership: also forward the card one hop up for the person\'s view (the top Gardener sets the advisory attention mark through Publisher)'}:{}),
  ...(current?{apply:`apply through how_to_undo: ${current.how_to_undo}`}:{}),
  ...(next.human_escalation&&!record.parent&&cardClosed(next)?{clearMark:'the card is closed: have Publisher clear or lower the attention mark (assignment-clear)'}:{}),
  record:output(root,recordPath(requestId)),writes};
}

// --- Question cards on the relay ----
// Delegate vocabulary: a blocked event carrying a question card is the asker's
// non-terminal QUESTION_SENT (its own request stays open); a card from a sender
// that is neither a recorded child of the holder nor an `area` hop for an area the
// holder owns returns SENDER_NOT_CHILD with the right owner named.
export const QUESTION_SENT='QUESTION_SENT';
export const SENDER_NOT_CHILD='invalid_input:sender_not_child';
export const QUESTION_CARD_PRESET='gardener-question-card-v1';
export const ANSWER_FIELDS=Object.freeze(['decided_by','level','basis','authority_source','reversible','how_to_undo','answered_at','revision','supersedes']);
const HOP_KINDS=['up','area'],LEVELS=['green','yellow','red'],KINDS=['decision','preference','fact','access'],SOURCE_STATES=['read','absent','inaccessible'];
let gate=null;
// The packaged card standard (Assistant Base cards/question-card.md) and its ticket-check.
function cardGate(){
 if(!gate){const require=createRequire(import.meta.url),dir=path.dirname(require.resolve('@cadence-garden/assistant-base/package.json'));
  gate={ticketCheck:require(path.join(dir,'lib','ticket-check.cjs')).ticketCheck,markdown:fs.readFileSync(path.join(dir,'payload','cards','question-card.md'),'utf8')};}
 return gate;
}
export function questionDedupKey({item,area,question}){
 return crypto.createHash('sha256').update(`${item}|${area}|${String(question).toLowerCase().replace(/\s+/g,' ').trim()}`,'utf8').digest('hex');
}
// ticket-check against the packaged card plus the card rules ticket-check cannot see:
// callback.required false needs a reason; sources_checked entries {source, state, finding}.
export function validateQuestionCard(card){
 if(!card||typeof card!=='object'||Array.isArray(card))return {ok:false,request_id:null,missing:['questionCard']};
 const check=cardGate().ticketCheck(card,cardGate().markdown),missing=new Set(check.missing);
 if(card.callback!==undefined&&(!card.callback||typeof card.callback!=='object'))missing.add('callback');
 else if(card.callback?.required===false&&!text(card.callback.reason))missing.add('callback.reason');
 if(Array.isArray(card.sources_checked)&&card.sources_checked.some(s=>!s||!text(s.source)||!SOURCE_STATES.includes(s.state)||!text(s.finding)))missing.add('sources_checked');
 if(text(card.kind)&&!KINDS.includes(card.kind))missing.add('kind');
 if(text(card.request_id)&&!ID.test(card.request_id))missing.add('request_id');
 if(card.holding&&typeof card.holding==='object'&&card.holding.answer_by!==undefined&&Number.isNaN(Date.parse(card.holding.answer_by)))missing.add('holding.answer_by');
 for(const k of ['chain','additions','linked_askers','answer_notes','answer_history'])if(card[k]!==undefined&&!Array.isArray(card[k]))missing.add(k);
 return {ok:!missing.size,request_id:check.request_id,missing:[...missing].sort()};
}
// a v1 sender's free-text question wrapped into a valid card by the receiver.
export function wrapV1Question(record,event){
 const item=record.confirmation?.assignment||record.requestId,area=record.ticket?.scope||'unknown',asker=record.confirmation?.receiver;
 const candidate=`${record.requestId}/${event.id}`,request_id=ID.test(candidate)?candidate:`v1-${digest(candidate)}`;
 return {request_id,correlation_id:record.correlationId,upstream_request_id:record.requestId,
  origin:{role:asker,issue:record.confirmation?.assignment,run:record.requestId,step:event.id,item,session:null,checkpoint_ref:event.evidence},
  question:event.question,kind:'fact',area,
  holding:{blocked_step:record.ticket?.outcome||record.requestId,checkpoint_ref:record.confirmation?.assignment||event.evidence,wake_event:'answer received',continues_meanwhile:[]},
  sources_checked:Array.isArray(event.sources_checked)&&event.sources_checked.length?event.sources_checked:[{source:'v1 sender',state:'absent',finding:'not supplied'}],options:[],
  preset:{owner:record.ticket?.caller,ref:QUESTION_CARD_PRESET,revision:'v1'},
  recommendation:{answer:'none',reason:'v1 sender supplied no options'},
  dedup_key:questionDedupKey({item,area,question:event.question}),
  callback:{required:true,return_to:asker,continuation:record.ticket?.outcome||record.requestId},chain:[],additions:[]};
}
function answerProblems(a){
 if(!a||typeof a!=='object'||Array.isArray(a))return ['answer'];
 const bad=[];
 for(const k of ['decided_by','basis','authority_source','how_to_undo','answered_at'])if(!text(a[k]))bad.push('answer.'+k);
 if(!LEVELS.includes(a.level))bad.push('answer.level');
 if(typeof a.reversible!=='boolean')bad.push('answer.reversible');
 else if(a.level==='yellow'&&!a.reversible)bad.push('answer.reversible (a yellow answer needs a reversible option or stub)');
 if(text(a.answered_at)&&Number.isNaN(Date.parse(a.answered_at)))bad.push('answer.answered_at');
 if(!Number.isInteger(a.revision)||a.revision<1)bad.push('answer.revision');
 else if(a.revision>1&&!text(a.supersedes))bad.push('answer.supersedes');
 return bad;
}
// Every readable record. A damaged one never blocks another job: it is left out and its
// request ID (its file name when the ID cannot be read) goes into `skipped`, which the
// calling operation reports as skippedRecords.
export function ledger(root,skipped=new Set()){
 const dir=output(root,BASE);if(!stat(dir)?.isDirectory())return [];
 return fs.readdirSync(dir).filter(f=>f.endsWith('.json')).sort().flatMap(f=>{
  const source=fs.readFileSync(path.join(dir,f),'utf8');
  try{const record=JSON.parse(source);if(validDelegation(record))return [record];}catch{}
  const id=/"requestId"\s*:\s*"([^"\\]+)"/.exec(source)?.[1];
  skipped.add(id&&digest(id)+'.json'===f?id:f);return [];
 });
}
export const skippedRecords=skipped=>skipped?.size?{skippedRecords:[...skipped]}:{};
const cardSummary=entry=>entry.questionCard?{request_id:entry.questionCard.request_id,hop_id:entry.hopId??null,chain:entry.questionCard.chain,blocked_step:entry.questionCard.holding?.blocked_step,checkpoint_ref:entry.questionCard.holding?.checkpoint_ref,wake_event:entry.questionCard.holding?.wake_event||'answer received',...(entry.linkedTo?{linkedTo:entry.linkedTo}:{}),...(entry.unresolvedOwner?{unresolvedOwner:true}:{})}:null;
// A card is closed once answered, unless the top Gardener escalated it to the person
// after that answer (a yellow answer awaiting the person's replacing answer).
// A card is also closed by an explicit closure (: returned unexecuted, closed
// unanswered, or a yellow card the person declined).
const cardClosed=card=>Boolean(card?.closure)||Boolean(card?.answer)&&!(card.human_escalation&&Date.parse(card.answer.answered_at)<Date.parse(card.human_escalation.raised_at));
const answerTarget=(record,entry)=>entry?.hop==='area'&&text(entry.sender)?entry.sender:record.confirmation.receiver;
const sameBasis=(a,b)=>{const norm=list=>JSON.stringify((list||[]).map(s=>[s.source,s.state,s.finding]).sort());return norm(a)===norm(b);};
// Areas a holding Gardener owns: the assignment scope it delegated and its registered children.
function ownedAreas(root,record){
 let ids=[];try{ids=children({project:root}).children.map(c=>c.id);}catch{}
 return [...new Set([record.ticket?.scope,...ids].filter(text))];
}

// Dedup: an open card with this dedup_key held by this receiving owner, or else
// the latest closed one. Scoped to one holder's ledger; never spans parents.
export function openQuestionByKey(root,holder,dedupKey,skipped){
 const base=projectRoot(root);let closed=null;
 for(const record of ledger(base,skipped))for(const h of record.history||[]){
  if(h.event!=='blocked'||!h.questionCard||h.linkedTo||h.reusedFrom||h.answeredV1||h.holder!==holder||h.questionCard.dedup_key!==dedupKey)continue;
  const match={requestId:record.requestId,eventId:h.id,request_id:h.questionCard.request_id,holder,card:h.questionCard};
  if(!cardClosed(h.questionCard))return {...match,state:'open'};
  if(!h.questionCard.answer)continue;
  if(!closed||Date.parse(h.questionCard.answer.answered_at)>Date.parse(closed.card.answer.answered_at))closed=match;
 }
 return closed?{...closed,state:'closed'}:null;
}

// Receipt of a question card at the holding Gardener (the assignment's caller).
// Returns {result} to stop (returned unexecuted, mismatch, replay) or the entry to record.
function receiveCard(root,record,e){
 const holder=record.ticket.caller,asker=record.confirmation.receiver,kind=e.hop??'up';
 const skipped=new Set(),stop=result=>({result:{changed:false,relay:null,writes:[],...result,...skippedRecords(skipped)}});
 if(!HOP_KINDS.includes(kind))return stop({ok:false,status:'returned-unexecuted',missing:[],invalid:['event.hop: up or area']});
 if(kind==='area'&&!text(e.sender))return stop({ok:false,status:'returned-unexecuted',missing:['event.sender']});
 let card,wrapped=false;
 if(e.questionCard===undefined){card=wrapV1Question(record,e);wrapped=true;}
 else{
  // Returned unexecuted: nothing is recorded, so the resent card (same request_id) is validated again.
  const check=validateQuestionCard(e.questionCard);
  if(!check.ok)return stop({ok:false,status:'returned-unexecuted',requestId:check.request_id,missing:check.missing,to:text(e.sender)?e.sender:asker,responsibility:'sender'});
  card=structuredClone(e.questionCard);
 }
 card.chain=Array.isArray(card.chain)?card.chain:[];card.additions=Array.isArray(card.additions)?card.additions:[];
 card.callback={required:true,return_to:asker,continuation:card.holding?.blocked_step,...(card.callback||{})};
 // Unchanged IDs: an up hop shares the assignment's correlation; any hop must match a
 // card with the same request_id already in this ledger (an area hop travels over
 // another owner's ledger, so only the latter applies to it).
 if(kind==='up'&&card.correlation_id!==record.correlationId)return stop({ok:false,status:'correlation-id-mismatch',expected:record.correlationId,received:card.correlation_id,request_id:card.request_id});
 for(const other of ledger(root,skipped))for(const h of other.history||[])if(h.questionCard?.request_id===card.request_id&&h.questionCard.correlation_id!==card.correlation_id)
  return stop({ok:false,status:'correlation-id-mismatch',expected:h.questionCard.correlation_id,received:card.correlation_id,request_id:card.request_id});
 const bad=card.chain.findIndex((h,i)=>h?.hop_id!==`${card.request_id}/h${i+1}`);
 if(bad>=0)return stop({ok:false,status:'request-id-mismatch',detail:'request_id changed after a recorded hop.',expected:`${card.request_id}/h${bad+1}`,received:card.chain[bad]?.hop_id??null,request_id:card.request_id});
 const sender=text(e.sender)?e.sender:card.chain.at(-1)?.owner??asker;
 if(kind==='up'&&sender!==asker){
  return stop({ok:false,status:'returned-unexecuted',reason:SENDER_NOT_CHILD,requestId:card.request_id,missing:[],sender,rightOwner:`${sender}'s own caller Gardener (${holder} holds cards on ${record.requestId} only from its recorded child ${asker})`,responsibility:'sender'});
 }
 if(kind==='area'){
  const areas=ownedAreas(root,record);
  if(!areas.includes(card.area))return stop({ok:false,status:'returned-unexecuted',reason:SENDER_NOT_CHILD,requestId:card.request_id,missing:[],sender,area:card.area,rightOwner:`the owner of area ${card.area} (${holder} owns ${areas.join(', ')||'no area'})`,responsibility:'sender'});
 }
 const hopId=`${card.request_id}/h${card.chain.length+1}`;
 // Replay: the same request_id and hop_id returns the recorded state; never forwards twice.
 for(const other of ledger(root))for(const h of other.history||[])if(h.hopId===hopId&&h.questionCard?.request_id===card.request_id)
  return stop({ok:true,status:'replay',request_id:card.request_id,hopId,recorded:{requestId:other.requestId,eventId:h.id},state:assignmentState(other)});
 const base={questionCard:card,holder,sender,hop:kind,...(wrapped?{wrappedFromV1:true}:{})};
 // No repeated owner: the hop is not added; the card goes to bindings.unresolved_owner.
 if(card.chain.some(h=>h?.owner===holder))return {card,mode:'unresolved',status:'unresolved-owner',entry:{...base,unresolvedOwner:true},
  report:{...skippedRecords(skipped),unresolvedOwner:{binding:'bindings.unresolved_owner',owner:holder,request_id:card.request_id,chain:card.chain.map(h=>h.owner)},gap:{to:sender,detail:`${holder} is already in chain[]; the asker's step stays held until bindings.unresolved_owner names the owner.`}}};
 card.chain.push({hop_id:hopId,owner:holder,received_at:e.at,kind});
 const full={...base,hopId};
 const judged=e.linkTo&&typeof e.linkTo==='object'&&text(e.linkTo.request_id)?e.linkTo:null;
 let match=openQuestionByKey(root,holder,card.dedup_key,skipped);
 if(judged){
  if(!text(judged.reason))return stop({ok:false,status:'returned-unexecuted',missing:['event.linkTo.reason']});
  match=null;
  for(const other of ledger(root))for(const h of other.history||[])if(!match&&h.holder===holder&&!h.linkedTo&&h.questionCard?.request_id===judged.request_id&&!cardClosed(h.questionCard))match={requestId:other.requestId,eventId:h.id,request_id:judged.request_id,state:'open'};
  if(!match)return stop({ok:false,status:'no-open-card',detail:`${holder} holds no open card ${judged.request_id} to link by judgement.`});
 }
 if(match?.state==='open'){
  const target=match.requestId===record.requestId?record:readAssignment(root,match.requestId),held=target.history.find(h=>h.id===match.eventId);
  held.questionCard.linked_askers=[...(held.questionCard.linked_askers||[]),{request_id:card.request_id,return_to:card.callback.return_to,checkpoint_ref:card.holding?.checkpoint_ref,linked_at:e.at,...(judged?{linked_by_judgement:true,reason:judged.reason}:{})}];
  return {card,mode:'linked',status:'linked',entry:{...full,linkedTo:{requestId:match.requestId,eventId:match.eventId,request_id:match.request_id,...(judged?{linked_by_judgement:true,reason:judged.reason}:{})}},
   linkedRecord:target===record?null:target,report:{...skippedRecords(skipped),linked:{to:match.request_id,detail:'Linked to the open card this owner holds; no second relay. Every answer revision reaches this asker.'}}};
 }
 // A damaged record may hold a newer answer or the open card: then nothing is reused.
 if(match?.state==='closed'&&!skipped.size&&sameBasis(card.sources_checked,match.card.sources_checked)){
  card.answer=match.card.answer;card.answer_notes=[...(match.card.answer_notes||[])];
  return {card,mode:'reused',status:'answer-reused',entry:{...full,reusedFrom:{requestId:match.requestId,eventId:match.eventId,request_id:match.request_id}},
   report:{...skippedRecords(skipped),reused:{from:match.request_id,answer:match.card.answer,relay:{to:asker,requestId:record.requestId,question:e.id,answer:match.card.answer.text??null,questionCard:card}}}};
 }
 return {card,mode:'held',entry:full,report:{...skippedRecords(skipped),...(match?.state==='closed'?{relayedAnew:{closed:match.request_id,detail:skipped.size?`The closed answer is not reused: these damaged records may hold a newer one: ${[...skipped].join(', ')}.`:'The basis changed since the closed card was answered.'}}:{})}};
}

// Holder forwards a card to the owner of another area: one `area` hop recorded on
// its card and handed to that owner's own ledger; nothing is relayed to its caller.
export function forwardAreaHop({project,requestId,question,owner,context,at}){
 const root=projectRoot(project),missing=[['requestId',requestId],['question',question],['owner',owner],['at',at]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.questionCard);
 if(!entry||cardClosed(entry.questionCard))return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 const card=entry.questionCard;
 if(card.chain.some(h=>h?.owner===owner))return {ok:true,status:'unresolved-owner',unresolvedOwner:{binding:'bindings.unresolved_owner',owner,request_id:card.request_id},relay:null,changed:false,writes:[]};
 const addition={by:entry.holder,at,context:text(context)?context:'belongs to another area',sources_checked_added:[],recommendation:card.recommendation};
 entry.areaHops=[...(entry.areaHops||[]),{owner,at}];card.additions=[...card.additions,addition];
 const file=saveAssignment(root,record);
 return {ok:true,status:'area-hop',to:owner,relay:null,waitingOn:owner,wake_event:'answer received',
  handoff:{to:owner,ledger:'the area owner\'s existing ledger (chat callback mailbox or run checkpoint)',event:{event:'blocked',hop:'area',sender:entry.holder,question:card.question,questionCard:card}},record:file,writes:[file]};
}

// Past answer_by the asker resumes once on stub_if_unanswered and records it; with
// no stub the step stays held and is reported. The relay never times a card out.
export function resumeOnStub({project,requestId,question,at}){
 const root=projectRoot(project),missing=[['requestId',requestId],['question',question],['at',at]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.questionCard),open=assignmentState(record).openQuestion;
 if(!entry||!open||open.eventId!==question)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 const card=entry.questionCard,due=card.holding?.answer_by;
 if(!text(due)||Date.parse(at)<Date.parse(due))return {ok:false,status:'not-due',answer_by:due??null,changed:false,writes:[]};
 if(card.stub_if_unanswered===undefined||card.stub_if_unanswered===null||card.stub_if_unanswered==='none')return {ok:true,status:'held',reported:true,detail:'Past answer_by with no stub: the step stays held; report it to the asker.',changed:false,state:assignmentState(record),writes:[]};
 const stub=typeof card.stub_if_unanswered==='string'?card.stub_if_unanswered:JSON.stringify(card.stub_if_unanswered);
 record.history.push({id:`${question}:stub`,kind:'answer',stub:true,requestId,question,answer:stub,answeredBy:record.confirmation.receiver,at});
 const file=saveAssignment(root,record);
 return {ok:true,status:'resumed-on-stub',stub,resumed:true,detail:'The asker\'s one resume; a later answer is relayed without a second resume.',state:assignmentState(record),record:file,writes:[file]};
}

// Top escalation: no caller above, so the top Gardener asks the person through
// Publisher. Without a receipt this returns the Publisher request only; the card
// records human_escalation only after the Publisher readback. No tracker write here.
export function escalateToHuman({project,requestId,question,bindings,level='red',item,receipt,at}){
 const root=projectRoot(project),missing=[['requestId',requestId],['question',question]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.questionCard);
 if(!entry)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 if(record.parent)return {ok:false,status:'not-top-gardener',detail:'A delegate Gardener forwards the card to its caller Gardener; only the top Gardener escalates to the person.',writes:[]};
 const card=entry.questionCard;
 if(card.human_escalation&&!cardClosed(card))return {ok:true,status:'already-escalated',human_escalation:card.human_escalation,changed:false,writes:[]};
 if(!['red','yellow'].includes(level))return {ok:false,status:'returned-unexecuted',missing:[],invalid:['level: red or yellow'],writes:[]};
 const target=text(item)?item:card.origin?.item;
 if(!text(target))return {ok:false,status:'returned-unexecuted',missing:['item'],writes:[]};
 // One mark per item at the highest open level: a yellow card on an item that
 // already carries an open red card keeps the red mark.
 const {cards:open,skippedRecords}=listOpenQuestionCards({project:root,escalatedItem:target}),others=open.filter(c=>c.request_id!==card.request_id);
 const seen=skippedRecords?{skippedRecords}:{};
 const shown=highestLevel([level,...others.map(c=>escalationLevel(c.card))]);
 const binding=bindings?.attention_mark,mark=markFor(binding,shown);
 if(!text(mark)&&shown==='yellow'&&text(markFor(binding,'red'))){
  const g=attentionGap(root,record,card,level,'bindings.attention_mark.yellow',at,{detail:'This deployment binds no yellow mark: no Publisher call; the yellow answer goes down as usual.'});
  return {ok:true,...seen,status:'no-yellow-mark',reported_as_asked:false,request_id:card.request_id,...g};
 }
 if(!text(mark)){
  const g=attentionGap(root,record,card,level,'bindings.attention_mark',at,{detail:'No attention mark is bound for this deployment.'});
  return {ok:false,...seen,status:'blocked',reported_as_asked:false,request_id:card.request_id,...g};
 }
 // A damaged record may hold an open red card for this item: yellow could lower its mark.
 if(skippedRecords&&shown==='yellow')return {ok:false,...seen,status:'blocked',gap:'damaged-records',reported_as_asked:false,detail:`No yellow mark is set: these assignment records are damaged and may hold an open red card for the item: ${skippedRecords.join(', ')}. Repair them first; a red mark is still possible.`,request_id:card.request_id,item:target,changed:false,writes:[]};
 // The Publisher route checks the request against the cards it names (its
 // `question_cards`): this card first, then the other open cards escalated on the item.
 const question_cards=[card.request_id,...others.map(c=>c.request_id)];
 const request={request_id:card.request_id,publisher:{action:'mark',item:target,mark,readbackRequired:true,question_cards},
  question:{decision:card.question,options:card.options||[],default:card.recommendation,where_looked:card.sources_checked}};
 if(receipt===undefined)return {ok:true,...seen,status:'publisher-request',request,changed:false,writes:[],next:'Send this request to Publisher; record the escalation only after its readback (assignment-escalate with receipt).'};
 const rMissing=[['receipt.publisher_receipt',receipt?.publisher_receipt],['receipt.readback.item',receipt?.readback?.item],['receipt.readback.mark',receipt?.readback?.mark],['at',at]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(rMissing.length)return {ok:false,...seen,status:'returned-unexecuted',missing:rMissing,writes:[]};
 if(receipt.readback.item!==target||receipt.readback.mark!==mark){
  const g=attentionGap(root,record,card,level,'readback',at,{expected:{item:target,mark},received:receipt.readback,publisher_receipt:receipt.publisher_receipt});
  return {ok:false,...seen,status:'readback-mismatch',reported_as_asked:false,request_id:card.request_id,...g};
 }
 card.human_escalation={item:target,level,mark,publisher_receipt:receipt.publisher_receipt,raised_at:at};
 const file=saveAssignment(root,record);
 return {ok:true,...seen,status:'escalated-to-human',human_escalation:card.human_escalation,request_id:card.request_id,record:file,writes:[file],next:'Wait for the person; record the answer with assignment-answer (level red, decided by the person) and relay it down.'};
}

// read-only ledger query for the process binding bindings.card_ledger.
// The open question cards whose human_escalation.item is escalatedItem. No writes.
export function listOpenQuestionCards({project,escalatedItem}){
 if(!text(escalatedItem))return {ok:false,status:'returned-unexecuted',missing:['escalatedItem'],cards:[],writes:[]};
 const root=projectRoot(project),cards=[],skipped=new Set();
 for(const record of ledger(root,skipped))for(const h of record.history||[])
  if(h.event==='blocked'&&!h.answeredV1&&h.questionCard?.human_escalation?.item===escalatedItem&&!cardClosed(h.questionCard))
   cards.push({requestId:record.requestId,question:h.id,request_id:h.questionCard.request_id,holder:h.holder,card:h.questionCard});
 return {ok:true,escalatedItem,cards,...skippedRecords(skipped),writes:[]};
}

// (extension for the Publisher route): read one question card by its request_id. The
// Publisher route checks that a card it is asked to mark or clear is known, open and
// names the routed item, also before the top Gardener records human_escalation.
// Returns the card, its holder, open or closed, and the item it names. No writes.
export function getQuestionCard({project,request_id}){
 if(!text(request_id))return {ok:false,status:'returned-unexecuted',missing:['request_id'],writes:[]};
 const root=projectRoot(project),skipped=new Set();let found=null;
 for(const record of ledger(root,skipped))for(const h of record.history||[]){
  if(h.event!=='blocked'||h.questionCard?.request_id!==request_id)continue;
  // The same card held again here (a later hop) supersedes the earlier entry.
  if(!found||h.questionCard.chain.length>=found.h.questionCard.chain.length)found={record,h};
 }
 if(!found)return {ok:false,status:'unknown-card',request_id,...skippedRecords(skipped),writes:[]};
 const {record,h}=found,card=h.questionCard,open=!h.answeredV1&&!cardClosed(card);
 return {ok:true,request_id,requestId:record.requestId,question:h.id,holder:h.holder,state:open?'open':'closed',
  item:card.human_escalation?.item||card.origin?.item||null,escalated:Boolean(card.human_escalation),
  ...(h.linkedTo?{linkedTo:h.linkedTo}:{}),card,...skippedRecords(skipped),writes:[]};
}

const LEVEL_RANK={yellow:1,red:2};
// bindings.attention_mark (Human mark row): {tracker, values} from the deployment,
// with values per level ({red, yellow}) or one label (label-only: red only). A bare
// string is a label; the 0.6.0 {red, yellow} shape is still read. A binding with no
// yellow value sets no yellow mark.
const markFor=(binding,level)=>{
 const values=binding&&typeof binding==='object'&&!Array.isArray(binding)&&'values' in binding?binding.values:binding;
 if(typeof values==='string')return level==='red'?values:undefined;
 return values&&typeof values==='object'?values[level]:undefined;
};
// a mark that was not set or not read back is never reported as asked.
// The gap is recorded on the card (with `at`); the person is asked or told in the
// active chat when one is open; a red asker stays held, a yellow asker continues.
function attentionGap(root,record,card,level,gap,at,extra={}){
 const entry={gap,level,...extra};let writes=[];
 if(text(at)){card.attention_gaps=[...(card.attention_gaps||[]),{...entry,at}];writes=[saveAssignment(root,record)];}
 return {...entry,recorded:writes.length>0,...(writes.length?{}:{next:'resend with `at` to record the gap on the card'}),
  activeChat:level==='yellow'?'tell the person in the active chat when one is open':'ask the person in the active chat when one is open',
  asker:level==='yellow'?'continues on the yellow answer':'stays held',writes};
}
// The card's own escalation level; a 0.6.0 record without one counts as red, so the
// mark is never lowered or cleared early.
const escalationLevel=card=>card?.human_escalation?.level==='yellow'?'yellow':'red';
const highestLevel=levels=>levels.reduce((a,b)=>LEVEL_RANK[b]>LEVEL_RANK[a]?b:a);
export const CARD_CLOSURES=Object.freeze(['returned-unexecuted','closed-unanswered','declined']);

// Clearing: close a held card without an answer. `returned-unexecuted` and
// `closed-unanswered` close an unanswered card; `declined` closes a yellow card the
// person declined to answer (its yellow answer stands). Records the closure only;
// the mark is cleared through clearHumanMark.
export function closeQuestionCard({project,requestId,question,state,reason,at}){
 const missing=[['requestId',requestId],['question',question],['state',state],['reason',reason],['at',at]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 if(!CARD_CLOSURES.includes(state))return {ok:false,status:'returned-unexecuted',missing:[],invalid:[`state: ${CARD_CLOSURES.join(', ')}`],writes:[]};
 const root=projectRoot(project),record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.event==='blocked'&&h.questionCard);
 if(!entry)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 const card=entry.questionCard;
 if(cardClosed(card))return {ok:true,status:'already-closed',request_id:card.request_id,changed:false,writes:[]};
 if(state==='declined'&&card.answer?.level!=='yellow')return {ok:false,status:'refused',reason:'declined-needs-yellow-answer',detail:'Only a yellow card whose yellow answer went down can be declined; close an unanswered card as returned-unexecuted or closed-unanswered.',writes:[]};
 card.closure={state,reason,at};
 const file=saveAssignment(root,record);
 return {ok:true,status:'card-closed',request_id:card.request_id,closure:card.closure,
  ...(card.human_escalation&&!record.parent?{clearMark:'have Publisher clear or lower the attention mark (assignment-clear)'}:{}),record:file,writes:[file]};
}

// Clearing: once an escalated card closes, the top Gardener has Publisher clear
// the mark when no other open card names the item, or lower it to the highest open
// level. Without a receipt this returns the Publisher request only; the card records
// the clear after the Publisher readback. No tracker write here.
export function clearHumanMark({project,requestId,question,bindings,receipt,at}){
 const root=projectRoot(project),missing=[['requestId',requestId],['question',question]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 if(record.parent)return {ok:false,status:'not-top-gardener',detail:'Only the top Gardener sets and clears the attention mark.',writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.questionCard);
 if(!entry)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 const card=entry.questionCard,he=card.human_escalation;
 if(!he)return {ok:false,status:'not-escalated',detail:'No attention mark was set for this card.',request_id:card.request_id,writes:[]};
 if(!cardClosed(card))return {ok:false,status:'card-open',detail:'The mark is cleared only when the card closes (answered, returned unexecuted, closed unanswered or declined).',request_id:card.request_id,writes:[]};
 if(he.cleared||he.released)return {ok:true,status:'already-cleared',human_escalation:he,changed:false,writes:[]};
 const {cards:open,skippedRecords}=listOpenQuestionCards({project:root,escalatedItem:he.item}),others=open.filter(c=>c.request_id!==card.request_id);
 // A damaged record may hold an open card for this item: the mark stays until it is repaired.
 if(skippedRecords)return {ok:false,skippedRecords,status:'blocked',gap:'damaged-records',detail:`The attention mark stays: these assignment records are damaged and may hold an open card for the item: ${skippedRecords.join(', ')}. Repair them first.`,request_id:card.request_id,item:he.item,changed:false,writes:[]};
 const own=escalationLevel(card),binding=bindings?.attention_mark;
 let publisher,kind;
 if(!others.length){
  kind='clear';publisher={action:'clear',item:he.item,mark:markFor(binding,own)||he.mark,readbackRequired:true,question_cards:[card.request_id]};
 }else{
  const shown=highestLevel(others.map(c=>escalationLevel(c.card)));
  if(LEVEL_RANK[shown]>=LEVEL_RANK[own])return {ok:true,status:'mark-kept',detail:'Another open card names the item at the same or a higher level; the mark stays.',item:he.item,openCards:others.map(c=>c.request_id),changed:false,writes:[]};
  const mark=markFor(binding,shown);
  // A binding with no yellow value shows no yellow mark: lowering to yellow clears it.
  if(!text(mark)&&shown==='yellow'&&text(markFor(binding,'red'))){kind='clear';publisher={action:'clear',item:he.item,mark:he.mark,readbackRequired:true,question_cards:[card.request_id]};}
  else if(!text(mark))return {ok:false,status:'blocked',gap:'bindings.attention_mark',detail:`No ${shown} attention mark is bound for this deployment.`,writes:[]};
  else {kind='lower';publisher={action:'mark',item:he.item,mark,readbackRequired:true,question_cards:others.map(c=>c.request_id)};}
 }
 const request={request_id:card.request_id,publisher};
 if(receipt===undefined)return {ok:true,status:'publisher-request',request,changed:false,writes:[],next:'Send this request to Publisher; record it only after its readback (assignment-clear with receipt).'};
 const rMissing=[['receipt.publisher_receipt',receipt?.publisher_receipt],['receipt.readback.item',receipt?.readback?.item],['at',at]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(kind==='lower'&&!text(receipt?.readback?.mark))rMissing.push('receipt.readback.mark');
 if(rMissing.length)return {ok:false,status:'returned-unexecuted',missing:rMissing,writes:[]};
 const expected={item:he.item,mark:kind==='clear'?null:publisher.mark};
 if(receipt.readback.item!==expected.item||(receipt.readback.mark??null)!==expected.mark){
  const g=attentionGap(root,record,card,own,'readback',at,{action:publisher.action,expected,received:receipt.readback,publisher_receipt:receipt.publisher_receipt});
  return {ok:false,status:'readback-mismatch',request_id:card.request_id,gap:g.gap,recorded:g.recorded,detail:'The mark is not recorded as cleared; retry the Publisher request.',writes:g.writes};
 }
 if(kind==='clear')he.cleared={publisher_receipt:receipt.publisher_receipt,cleared_at:at};
 else he.released={publisher_receipt:receipt.publisher_receipt,lowered_to:publisher.mark,released_at:at};
 const file=saveAssignment(root,record);
 return {ok:true,status:kind==='clear'?'mark-cleared':'mark-lowered',human_escalation:he,request_id:card.request_id,record:file,writes:[file]};
}

// Rebuild the state from an exported ticket history alone (a new chat/context).
export function rebuildState(checkpoint){
 if(boundCheckpoint(checkpoint)||checkpoint.schemaVersion!==undefined){
  if(!validDelegation(checkpoint))return {ok:false,status:'binding-mismatch',writes:[]};
  if(checkpoint.schemaVersion===2)return assignmentState(checkpoint);
 }
 const {ticket,confirmation,history,dispositions=[],revisionRequests=[]}=checkpoint;
 const record={requestId:ticket?.requestId,correlationId:ticket?.correlationId,ticket,confirmation,parent:ticket?.parent,
  callbacks:{user:ticket?.callbacks?.events||[],internal:ticket?.requiresAcceptance?['result-ready']:[],route:ticket?.callbacks?.route||ticket?.returnRoute},history,dispositions,revisionRequests};
 return assignmentState(record);
}
export function trackedState({project,requestId}){
 const {record,failure}=checkedAssignment(projectRoot(project),requestId);
 if(failure)return failure;
 return record?{ok:true,...assignmentState(record)}:{ok:false,status:'unknown-request',requestId};
}

// Chain of command (Track a delegated task, step 5). A delegate that addresses the user
// (a question, a button or an offer to start work, or waiting on the user) breaks the
// chain. Each breach is recorded in the assignment's history with its evidence and
// counted per delegate. First breach: the parent takes the question over at once as a
// blocked decision on its own request ID (in the neutral form the parent states).
// Second breach by the same delegate: the assignment is cancelled at a clean checkpoint
// (reason `chain-of-command`) and the same ticket goes to a fresh delegate with a new
// request ID, the same correlation ID, a `parent` link to the cancelled ticket and a
// curated handoff, never the predecessor's transcript.
// The first line of every delegate brief: the delegate-ask guard reads it from the session's
// first prompt (Assistant Base hooks/parent-channel.cjs).
export const delegateMarker=(role,parent)=>`Cadence delegate: role=${String(role||'delegate').replace(/\s+/g,'-')} parent=${String(parent||'gardener').replace(/\s+/g,'-')}`;
export const BREACH_REASON='chain-of-command';
// A delegate whose questions the handoff already answered twice in one run is replaced.
export const HANDOFF_REASON='handoff-not-read';
export const HANDOFF_RULE='Cards answerable from the handoff are rejected automatically and counted; repeated rejections replace the session.';
export const HANDOFF_FIELDS=Object.freeze(['state','decisions','evidence','openQuestions','nextStep']);
// Words that address the user directly; a curated handoff carries none of them.
export const USER_ADDRESSING=/\b(?:should I|shall I|do you want|would you like|can you|could you|will you|please (?:confirm|choose|reply|answer|approve|decide)|let me know|tell me|your (?:call|choice|approval|decision)|click|press|tap|button)\b/i;
const squash=v=>String(v).normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
const strings=v=>typeof v==='string'?[v]:Array.isArray(v)?v.flatMap(strings):v&&typeof v==='object'?Object.values(v).flatMap(strings):[];
// Sentences of a predecessor's user-addressed text long enough to identify it.
const fragments=t=>[squash(t),...String(t).split(/(?<=[.?!])\s+|\n+/).map(squash).filter(s=>s.length>=12)];

// Checks a curated handoff: exactly the five parts; open questions only in neutral form,
// already routed to the parent; no user-addressed text, and none of the predecessor's.
export function checkHandoff(handoff,{predecessorTexts=[]}={}){
 const problems=[];
 if(!handoff||typeof handoff!=='object'||Array.isArray(handoff))return {ok:false,problems:['handoff: {state, decisions[], evidence[], openQuestions[], nextStep}']};
 for(const k of Object.keys(handoff))if(!HANDOFF_FIELDS.includes(k))problems.push(`handoff.${k}: not part of a curated handoff (no transcript, no breach)`);
 if(!text(handoff.state))problems.push('handoff.state');
 if(!text(handoff.nextStep))problems.push('handoff.nextStep');
 for(const k of ['decisions','evidence'])if(!Array.isArray(handoff[k])||!handoff[k].every(text))problems.push(`handoff.${k}`);
 if(!Array.isArray(handoff.openQuestions)||!handoff.openQuestions.every(q=>q&&typeof q==='object'&&text(q.question)&&q.routedTo==='parent'&&Object.keys(q).every(k=>['question','routedTo'].includes(k))))problems.push('handoff.openQuestions: [{question, routedTo: "parent"}]');
 const all=strings(handoff);
 if(all.some(s=>USER_ADDRESSING.test(s)))problems.push('handoff: user-addressed text');
 const body=squash(all.join(' \n '));
 if(predecessorTexts.filter(text).some(t=>fragments(t).some(f=>body.includes(f))))problems.push("handoff: the predecessor's user-addressed text");
 return {ok:!problems.length,problems};
}

const breachesOf=(record,delegate)=>(record.history||[]).filter(h=>h.kind==='breach'&&(delegate===undefined||h.delegate===delegate));

// Records one breach. breach: {id, at, evidence, text (what the delegate said to the
// user), neutralQuestion (the parent's neutral restatement, required on the first
// breach), delegate (defaults to the assignment's current owner)}.
export function recordBreach({project,requestId,breach}){
 const root=projectRoot(project),b=breach&&typeof breach==='object'?breach:{};
 const missing=[['requestId',requestId],['breach.id',b.id],['breach.at',b.at],['breach.evidence',b.evidence],['breach.text',b.text]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);
 if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 if(!record.confirmation)return {ok:false,status:'not-queued',writes:[]};
 if(record.history.some(h=>h.kind==='breach'&&h.id===b.id))return {ok:true,status:'duplicate-ignored',breachId:b.id,breaches:breachesOf(record,record.history.find(h=>h.kind==='breach'&&h.id===b.id).delegate).length,writes:[]};
 const before=assignmentState(record);
 if(before.closed)return {ok:false,status:'assignment-closed',state:before,writes:[]};
 const delegate=text(b.delegate)?b.delegate:before.owner;
 const count=breachesOf(record,delegate).length+1;
 if(count===1&&!text(b.neutralQuestion))return {ok:false,status:'returned-unexecuted',missing:['breach.neutralQuestion'],detail:'The parent takes the question over in a neutral form it states itself.',writes:[]};
 if(count===1&&text(b.neutralQuestion)&&USER_ADDRESSING.test(b.neutralQuestion))return {ok:false,status:'returned-unexecuted',invalid:['breach.neutralQuestion: user-addressed text'],writes:[]};
 record.history.push({kind:'breach',id:b.id,delegate,at:b.at,evidence:b.evidence,text:b.text,count});
 if(count===1){
  saveAssignment(root,record);
  // Taken over at once: a blocked decision this Gardener holds on its own request ID.
  const held=recordEvent({project:root,requestId,event:{id:`${b.id}:take-over`,event:'blocked',requestId,at:b.at,evidence:b.evidence,question:b.neutralQuestion.trim()}});
  return {ok:held.ok,status:'taken-over',action:'take-over',delegate,breaches:1,state:held.state,decision:held.decision||null,relay:held.relay??null,...(held.skippedRecords?{skippedRecords:held.skippedRecords}:{}),userQuestion:null,record:output(root,recordPath(requestId)),writes:[output(root,recordPath(requestId))],
   next:'Answer the question within this Gardener\'s authority (assignment-answer) or forward it one hop up; the top Gardener alone asks the person. The delegate\'s own question to the user is not left open.'};
 }
 record.history.push({id:`${b.id}:cancelled`,event:'cancelled',requestId,at:b.at,evidence:b.evidence,reason:BREACH_REASON});
 const file=saveAssignment(root,record);
 return {ok:true,status:'cancelled',action:'replace',delegate,breaches:count,reason:BREACH_REASON,state:assignmentState(record),record:file,writes:[file],
  next:'Hand the same ticket to a fresh delegate: assignment-replace with a new request ID and a curated handoff (task state, decisions, evidence, open questions, next step), then delegate-task.'};
}

// The successor's ticket after a second breach: the same ticket with a new request ID,
// the same correlation ID, a parent link to the cancelled ticket, the parent's address,
// the rule stated positively, and the checked curated handoff.
export function replacementTicket({project,requestId,newRequestId,handoff,link}){
 const root=projectRoot(project);
 const missing=[['requestId',requestId],['newRequestId',newRequestId]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(handoff===undefined)missing.push('handoff');
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);
 if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const cancelled=(record.history||[]).find(h=>h.event==='cancelled'&&[BREACH_REASON,HANDOFF_REASON].includes(h.reason));
 if(!cancelled)return {ok:false,status:'not-replaceable',detail:'Only an assignment cancelled for a chain-of-command breach or for repeated handoff-not-read findings is handed to a fresh delegate.',writes:[]};
 if(newRequestId===requestId||!ID.test(newRequestId))return {ok:false,status:'returned-unexecuted',invalid:['newRequestId: a new request ID'],writes:[]};
 const check=checkHandoff(handoff,{predecessorTexts:breachesOf(record).map(h=>h.text)});
 if(!check.ok)return {ok:false,status:'returned-unexecuted',invalid:check.problems,writes:[]};
 const {handoff:_old,...ticket}=record.ticket;
 const next={...ticket,requestId:newRequestId,correlationId:record.correlationId,parent:{requestId,link:text(link)?link:record.confirmation?.assignment||requestId},
  parentAddress:record.ticket.parentAddress,chainOfCommand:CHAIN_OF_COMMAND,handoff,...(cancelled.reason===HANDOFF_REASON?{intakeRule:HANDOFF_RULE}:{})};
 return {ok:true,status:'ready',ticket:next,delegateMarker:delegateMarker(typeof next.recipient==='string'?next.recipient:null,next.parentAddress||next.caller),check,writes:[],next:'Send this ticket with delegate-task; the successor\'s first prompt starts with delegateMarker, and it confirms queue placement as usual.'};
}
