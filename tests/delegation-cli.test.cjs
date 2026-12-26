'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawnSync}=require('node:child_process');
const {name,version}=require('../package.json');

let hasBase=true;try{require.resolve('@cadence-garden/assistant-base/python');}catch{hasBase=false;}
const needBase=!hasBase&&process.env.CADENCE_REQUIRE_BASE!=='1'&&'Assistant Base not installed';

async function setup(t){
 const api=await import('../lib/assignment.mjs');
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'delegation-cli-'));
 t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 function write(file,data){fs.writeFileSync(path.join(project,file),JSON.stringify(data));return file;}
 write('package.json',{name:'synthetic-garden',private:true,dependencies:{[name]:version}});
 const requestId='docs-test',owner='docs-owner';
 const ticket={requestId,correlationId:'goal',caller:'gardener',recipient:owner,authority:'Read only',
  returnRoute:'gardener',parentAddress:'gardener',chainOfCommand:api.CHAIN_OF_COMMAND,
  outcome:'Review a draft',criteria:['Report findings'],scope:'docs',requiresAcceptance:true};
 const spec=write('ticket.json',ticket);
 function run(...args){
  const child=spawnSync(process.execPath,[path.resolve(__dirname,'../bin/cadence-gardener.mjs'),...args],
    {cwd:project,windowsHide:true,encoding:'utf8',timeout:30000});
  assert.ifError(child.error);
  assert.ok(child.stdout,child.stderr);
  const result=JSON.parse(child.stdout);
  assert.equal(child.status,result.ok?0:1,child.stdout);
  return result;
 }
 return {api,project,ticket,requestId,owner,spec,write,run};
}

test('CLI binds the caller choice through queue, result, acceptance and history replay',{skip:needBase},async t=>{
 const {api,project,ticket,requestId,owner,spec,write,run}=await setup(t);
 const question=api.routingQuestion(ticket,api.chooseRecipient(project,ticket));
 const choice={requestId,owner,node:question.node,inputDigest:question.inputDigest};
 const route=judgment=>run('delegate-task','--spec',spec,'--routing-judgment',write('choice.json',judgment));
 assert.equal(route({...choice,owner:'wrong'}).status,'binding-mismatch');
 assert.equal(api.readAssignment(project,requestId),null);
 const first=route(choice);
 assert.equal(first.status,'pending-confirmation');
 assert.equal(first.trace.source,'external');
 assert.deepEqual(first.trace.judgment,choice);
 const queued=run('delegate-confirm','--request-id',requestId,'--receiver',owner,'--assignment','item',
  '--confirmed-at','2026-01-01T00:00:00Z');
 assert.equal(queued.status,'queued');
 assert.deepEqual(queued.trace,first.trace);
 const event={requestId,id:'ready',owner,revision:'r1',event:'result-ready',at:'2026-01-01T00:00:01Z',evidence:'report'};
 assert.equal(run('assignment-event','--spec',write('event.json',{requestId,event})).ok,true);
 const delivery={requestId,owner,revision:'r1'};
 const checks=[{criterion:'Report findings',status:'pass',evidence:'report'}];
 const wrong=write('wrong.json',{requestId,delivery:{...delivery,revision:'other'},checks});
 assert.equal(run('accept-result','--spec',wrong).status,'revision-mismatch');
 const acceptance=write('result.json',{requestId,delivery,checks});
 const accepted=run('accept-result','--spec',acceptance);
 assert.equal(accepted.status,'accepted');
 assert.deepEqual(accepted.trace,first.trace);
 assert.equal(run('accept-result','--spec',acceptance).status,'reused');
 const history=api.readAssignment(project,requestId);
 const tracked=run('assignment-state','--request-id',requestId);
 assert.equal(tracked.closed,true);
 assert.deepEqual(run('assignment-state','--history',write('history.json',history)),tracked);
 history.history.at(-1).owner='other';
 assert.equal(run('assignment-state','--history',write('history.json',history)).ok,false);
});

test('stored and exported checkpoints reject stripped bindings and changed event history',async t=>{
 const {api,project,ticket,requestId,owner}=await setup(t);
 const {record}=api.delegateTask({project,ticket});
 api.confirmQueued({project,requestId,receiver:owner,assignment:'item',confirmedAt:'2026-01-01T00:00:00Z'});
 const saved=api.readAssignment(project,requestId);
 for(const alter of [
  r=>delete r.trace,r=>delete r.queueBinding,r=>r.confirmation.assignment='other',
  r=>r.ticket.criteria=[],r=>r.recipient.name='other',
  r=>r.history.push({id:'extra',requestId,event:'result-ready',owner:'other'}),
  r=>r.dispositions=[{decision:'accepted',revision:'other'}],
  r=>{r.schemaVersion=1;delete r.trace;delete r.queueBinding;},
  r=>{r.schemaVersion=1;delete r.trace;delete r.queueBinding;delete r.historyBinding;}
 ]){
  const changed=structuredClone(saved);
  alter(changed);
  fs.writeFileSync(record,JSON.stringify(changed));
  assert.equal(api.trackedState({project,requestId}).ok,false);
  assert.equal(api.rebuildState(changed).ok,false);
 }
 const legacy={ticket,confirmation:saved.confirmation,history:saved.history};
 assert.equal(api.rebuildState(legacy).state,'queued');
});

test('ordinary CLI tickets preserve parent intent and reject a changed approval before recording it',{skip:needBase},async t=>{
 const {project,api,ticket,requestId,owner,write,run}=await setup(t);
 const intent={objective:ticket.outcome,originalReference:{ref:'draft@r1',sha256:'b'.repeat(64)},
  authorityEnvelope:[{item:ticket.authority,source:'draft@r1'}],verificationRequired:ticket.criteria};
 const parent=write('parent.json',{intent});
 const spec=write('bound.json',{...ticket,templateVersion:'v2',intent});
 const ready=run('delegate-task','--spec',spec,'--parent',parent);
 assert.equal(ready.trace.source,'ticket');
 assert.equal(ready.trace.original,intent.originalReference.sha256);
 assert.equal(run('delegate-confirm','--request-id',requestId,'--receiver',owner,'--assignment','item',
  '--confirmed-at','2026-01-01T00:00:00Z').status,'queued');
 const record=api.readAssignment(project,requestId);
 record.ticket.criteria=['Reduced requirement'];
 fs.writeFileSync(ready.record,JSON.stringify(record));
 const result=run('accept-result','--spec',write('accept.json',{requestId,
  delivery:{requestId,owner,revision:'r1'},checks:[{criterion:'Reduced requirement',status:'pass',evidence:'proof'}]}));
 assert.equal(result.status,'binding-mismatch');
 assert.deepEqual(result.writes,[]);
 assert.deepEqual(JSON.parse(fs.readFileSync(ready.record,'utf8')),record);
});

test('CLI reports a reached correction limit to the caller without a new owner relay',{skip:needBase},async t=>{
 const {ticket,requestId,owner,write,run}=await setup(t);
 const spec=write('restricted.json',{...ticket,limit:'Use the local draft only',reworkLimit:1});
 const ready=run('delegate-task','--spec',spec);
 assert.match(ready.limit,/Correction relay limit: 1/);
 assert.equal(run('delegate-confirm','--request-id',requestId,'--receiver',owner,'--assignment','item',
  '--confirmed-at','2026-01-01T00:00:00Z').status,'queued');
 const judge=revision=>run('accept-result','--spec',write('checks.json',{requestId,
  delivery:{requestId,owner,revision},
  checks:[{criterion:ticket.criteria[0],status:'fail',evidence:'failure-'+revision}]}));
 assert.equal(judge('r1').rework.to,owner);
 const held=judge('r2');
 assert.deepEqual(held.progress,{state:'hold',reason:'round-limit',used:1,limit:1,remaining:0});
 assert.equal(held.rework,undefined);
 assert.equal(held.callback.reworkTo,undefined);
 assert.equal(held.callback.nextOwner,ticket.caller);
 assert.equal(judge('r2').status,'reused');
 assert.match(run('assignment-state','--request-id',requestId).next,/hold correction/);
});
