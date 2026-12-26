// Local delegation checks. Only the sender chooses a recipient or ownership
// selector. A recorded choice is input, never a model call or a transport grant.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';

const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':
 v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
// Bind exactly what will survive the JSON checkpoint, including attached preferences.
const pin=value=>createHash('sha256').update(canonical(JSON.parse(JSON.stringify(value)))).digest('hex');
const owner=recipient=>recipient.id||recipient.name;
const unit='gardener.delegate';
const node='select-owner';
export const DEFAULT_REWORK_LIMIT=3;

// Count only actual correction relays for this assignment. A separately
// requested revision after acceptance begins a new review cycle. A limit that the
// ticket states only in words is left to the caller: no number is enforced for it.
export function reworkProgress(record,criteria){
 if(record.schemaVersion!==2)return null;
 const {limit:words,reworkLimit}=record.ticket;
 const limit=reworkLimit??(typeof words==='string'&&words.trim()?null:DEFAULT_REWORK_LIMIT);
 const history=record.dispositions;
 const prior=history.slice(history.findLastIndex(d=>d.decision==='accepted')+1)
  .filter(d=>d.decision==='rework'&&d.progress?.state!=='hold');
 // A new owner, event ID or revision label is not fresh evidence; another note is.
 // A gap without evidence shows nothing to compare and never counts as a repeat.
 const failures=rows=>rows.filter(c=>c.status!=='pass').map(c=>[c.criterion,c.status,
  c.evidence?.trim(),c.note?.trim()]);
 const gaps=failures(criteria),comparable=gaps.every(([,,evidence])=>evidence);
 const reason=limit!==null&&prior.length>=limit?'round-limit':
  comparable&&prior.some(d=>same(failures(d.criteria),gaps))?'repeated-failure':null;
 const used=prior.length+(reason?0:1);
 return {state:reason?'hold':'relay',reason,...(limit===null?{limitEnforced:false,used}:
  {limit,used,remaining:Math.max(0,limit-used)})};
}

export function routingQuestion(ticket,choice,parentIntent=null){
 const selected=owner(choice.recipient);
 return {unit,node,requestId:ticket.requestId,inputDigest:pin({ticket,parentIntent,choice}),permitted:[selected]};
}

export function delegationTrace(record,parentIntent=null,routingJudgment){
 const {ticket,recipient,recipientSource}=record;
 const question=routingQuestion(ticket,{recipient,source:recipientSource},parentIntent);
 const judgment={node,requestId:ticket.requestId,inputDigest:question.inputDigest,owner:owner(recipient)};
 if(typeof judgment.owner!=='string'||!judgment.owner.trim() ||
    (routingJudgment!==undefined&&!same(routingJudgment,judgment)))return null;
 const trace={unit,judgment,original:ticket.intent?.originalReference?.sha256??pin(ticket),
  parent:pin({parent:ticket.parent,parentAddress:ticket.parentAddress,parentIntent}),
  authority:pin(ticket.authority),criteria:pin(ticket.criteria),scope:pin(ticket.scope),
  source:routingJudgment!==undefined?'external':recipientSource==='named'?'ticket':'ownership-selector',
  checks:['validate-request','resolve-owner','bind-handoff'],modelCalls:0};
 return {...trace,binding:binding(record,trace)};
}

function binding(record,trace){
 const {requestId,correlationId,ticket,preferences,recipient,recipientSource,parent,callbacks,transport,wake}=record;
 return pin({trace,requestId,correlationId,ticket,preferences,recipient,recipientSource,parent,callbacks,transport,wake});
}

export function queueBinding(record){
 return pin({binding:record.trace.binding,confirmation:record.confirmation,queued:record.history[0]});
}

export function historyBinding(record){
 const {historyBinding:previous,...checkpoint}=record;
 return pin(checkpoint);
}

export function boundCheckpoint(record){
 return record.schemaVersion===2||['trace','queueBinding','historyBinding'].some(k=>Object.hasOwn(record,k))||
  record.attempts?.[0]?.delegation!==undefined;
}

// Existing checkpoints predate the binding and cannot acquire one retroactively.
// This is a consistency check against the original local checkpoint, not a signature.
export function validDelegation(record){
 if(record.schemaVersion===1&&!boundCheckpoint(record))return true;
 if(record.schemaVersion!==2||!record.trace||!Array.isArray(record.history))return false;
 const {binding:saved,...trace}=record.trace;
 if(saved!==binding(record,trace)||record.attempts?.[0]?.delegation!==saved||
    record.historyBinding!==historyBinding(record))return false;
 if(record.confirmation===null)return !Object.hasOwn(record,'queueBinding')&&!record.history.length;
 return record.confirmation?.receiver===owner(record.recipient)&&record.queueBinding===queueBinding(record);
}
