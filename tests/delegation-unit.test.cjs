'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');

let hasBase=true;try{require.resolve('@cadence-garden/assistant-base/python');}catch{hasBase=false;}
const needBase=!hasBase&&process.env.CADENCE_REQUIRE_BASE!=='1'&&'Assistant Base not installed';

async function fixture(t){
 const api=await import('../lib/assignment.mjs');
 const {verifyResult}=needBase?{}:await import('../lib/acceptance.mjs');
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'delegation-'));
 t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const requestId='job-1',recipient='writer';
 const intent={objective:'Review the draft',originalReference:{ref:'request@v1',sha256:'a'.repeat(64)},
  authorityEnvelope:[{item:'Read the draft',source:'request@v1'}],notGranted:['send'],
  verificationRequired:['Report findings'],decisionLevel:{level:'strict'}};
 const ticket={templateVersion:'v2',requestId,correlationId:'goal',caller:'coordinator',recipient,
  parent:{requestId:'parent',link:'local-parent'},scope:'one draft',criteria:['Report findings'],
  authority:'Read only',outcome:intent.objective,intent,requiresAcceptance:true,
  chainOfCommand:api.CHAIN_OF_COMMAND,parentAddress:'return-here',returnRoute:'return-here'};
 const parent={requestId:'parent',intent:structuredClone(intent),parentAddress:'upstream'};
 const delegate=options=>api.delegateTask({project,ticket,parent,...options});
 const confirm=()=>api.confirmQueued({project,requestId,receiver:recipient,assignment:'job-ref',
   confirmedAt:'2026-01-01T00:00:00Z'});
 const accept=()=>verifyResult({project,requestId,delivery:{requestId,owner:recipient,revision:'v1'},
   checks:[{criterion:'Report findings',status:'pass',evidence:'proof'}]});
 return {api,project,ticket,parent,delegate,confirm,accept};
}

test('an onward ticket cannot borrow the intent of another upstream request',async t=>{
 const {ticket,parent,delegate,api,project}=await fixture(t);
 const other={...parent,requestId:'another'};
 const result=delegate({parent:other});
 assert.equal(result.ok,false);
 assert.deepEqual(result.writes,[]);
 assert.equal(api.readAssignment(project,ticket.requestId),null);
 assert.equal(api.validateDelegation(ticket,{parentIntent:other.intent,upstream:other}).ok,false);
 assert.equal(delegate().status,'pending-confirmation');
});

test('a first-hop task intent is still accepted without an upstream ticket reference',async t=>{
 const {ticket,parent,delegate}=await fixture(t);
 delete ticket.parent;
 assert.equal(delegate({parent:{intent:parent.intent}}).status,'pending-confirmation');
});

test('default delegation records one routing choice without changing the delivered ticket',{skip:needBase},async t=>{
 const {api,project,ticket,delegate,confirm,accept}=await fixture(t);
 const initial=delegate();
 assert.equal(initial.status,'pending-confirmation');
 assert.deepEqual(initial.ticket,ticket);
 const {trace}=initial;
 assert.equal(trace.source,'ticket');
 assert.equal(trace.judgment.owner,ticket.recipient);
 assert.equal(trace.original,ticket.intent.originalReference.sha256);
 assert.equal(trace.modelCalls,0);
 assert.doesNotMatch(JSON.stringify(trace),/Read only|one draft|Report findings/);
 assert.deepEqual(delegate().trace,trace);
 assert.deepEqual(confirm().trace,trace);
 assert.equal(confirm().status,'already-confirmed');
 assert.equal(delegate().status,'already-queued');
 const requestId=ticket.requestId;
 assert.equal(api.recordEvent({project,requestId,event:{requestId,id:'result',event:'result-ready',
  at:'2026-01-01T00:01:00Z',owner:'writer',evidence:'proof'}}).ok,true);
 const result=accept();
 assert.equal(result.status,'accepted');
 assert.deepEqual(result.trace,trace);
 assert.equal(accept().status,'reused');
 assert.equal(api.readAssignment(project,requestId).history.length,2);
});

test('a separate judgment must match the one allowed owner and exact request',async t=>{
 const {api,project,ticket,parent,delegate}=await fixture(t);
 const choice=api.chooseRecipient(project,ticket);
 const {node,requestId,inputDigest,permitted}=api.routingQuestion(ticket,choice,parent.intent);
 const routingJudgment={node,requestId,inputDigest,owner:permitted[0]};
 for(const change of [{owner:'different'},{inputDigest:'old'},{requestId:'other'},{authority:'send'}]){
  assert.equal(delegate({routingJudgment:{...routingJudgment,...change}}).status,'binding-mismatch');
  assert.equal(api.readAssignment(project,requestId),null);
 }
 const first=delegate({routingJudgment});
 assert.equal(first.trace.source,'external');
 assert.deepEqual(delegate().trace,first.trace);
 assert.equal(delegate({routingJudgment:{...routingJudgment,owner:'other'}}).status,'binding-mismatch');
 parent.intent.authorityEnvelope.push({item:'another permission',source:'new'});
 assert.equal(delegate().status,'binding-mismatch');
});

test('changed bound fields stop confirmation, acceptance and replay before writes',{skip:needBase},async t=>{
 const {delegate,confirm,accept}=await fixture(t);
 const file=delegate().record;
 function reject(call,changes){
  const original=fs.readFileSync(file,'utf8');
  for(const mutate of changes){
   const record=JSON.parse(original);
   mutate(record);
   const changed=JSON.stringify(record);
   fs.writeFileSync(file,changed);
   const result=call();
   assert.equal(result.status,'binding-mismatch',String(mutate));
   assert.deepEqual(result.writes,[]);
   assert.equal(fs.readFileSync(file,'utf8'),changed);
  }
  fs.writeFileSync(file,original);
 }
 const changes=[r=>r.ticket.criteria.pop(),r=>r.ticket.authority='send',r=>r.ticket.scope='all',
  r=>r.ticket.outcome='publish',r=>r.ticket.intent.originalReference.sha256='b'.repeat(64),
  r=>r.ticket.intent.authorityEnvelope.push({item:'send',source:'unknown'}),
  r=>r.ticket.parent.link='other',r=>r.parent.requestId='other',r=>r.ticket.parentAddress='other',
  r=>r.recipient.name='other',r=>r.callbacks.route='other',r=>r.ticket.recipient='other',
  r=>r.trace.judgment.owner='other',r=>delete r.trace];
 reject(confirm,changes);
 assert.equal(confirm().status,'queued');
 const confirmed=[...changes,r=>r.confirmation.receiver='other',r=>r.history[0].owner='other',r=>delete r.queueBinding];
 reject(accept,confirmed);
 assert.equal(accept().status,'accepted');
 reject(accept,confirmed);
});

test('a saved legacy checkpoint remains usable and does not acquire a synthetic trace',{skip:needBase},async t=>{
 const {ticket,delegate,confirm,accept}=await fixture(t);
 delete ticket.templateVersion;
 delete ticket.intent;
 const old=delegate({parent:undefined});
 const record={schemaVersion:1,requestId:ticket.requestId,correlationId:ticket.correlationId,ticket,
  recipient:{kind:'named',name:ticket.recipient},recipientSource:'named',parent:ticket.parent,
  callbacks:{user:[],internal:['result-ready'],route:ticket.returnRoute},
  transport:'project-binding',wake:false,attempts:[{at:'2026-01-01T00:00:00Z'}],confirmation:null,history:[]};
 fs.writeFileSync(old.record,JSON.stringify(record));
 assert.equal(delegate({parent:undefined}).status,'pending-confirmation');
 assert.equal(confirm().status,'queued');
 assert.equal(accept().status,'accepted');
 assert.equal(accept().status,'reused');
 assert.equal(JSON.parse(fs.readFileSync(old.record,'utf8')).trace,undefined);
});

test('an ownership selector requires one resolved owner and replay retains the original route',async t=>{
 const {project,ticket,delegate,confirm}=await fixture(t);
 delete ticket.recipient;
 ticket.document='draft.md';
 const file=path.join(project,ticket.document);
 fs.writeFileSync(file,'---\nowners: [writer, other]\n---\n');
 assert.equal(delegate().gap,'ambiguous-owner');
 fs.writeFileSync(file,'---\nowner: writer\n---\n');
 const first=delegate();
 assert.equal(first.trace.source,'ownership-selector');
 assert.equal(first.trace.judgment.owner,'writer');
 fs.writeFileSync(file,'---\nowner: other\n---\n');
 assert.deepEqual(delegate().trace,first.trace);
 assert.equal(confirm().status,'queued');
});
