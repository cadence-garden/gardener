'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

let hasBase=true;try{require.resolve('@cadence-garden/assistant-base/python');}catch{hasBase=false;}
const needBase=!hasBase&&process.env.CADENCE_REQUIRE_BASE!=='1'&&'Assistant Base not installed';

const pass={criterion:'Ready',status:'pass',evidence:'report'};
const fail={criterion:'Ready',status:'fail',evidence:'failure'};
async function fixture(t){
 const api=await import('../lib/assignment.mjs');
 const {verifyResult,answerAcceptanceQuestion,requestRevision}=needBase?{}:await import('../lib/acceptance.mjs');
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'result-pin-'));
 t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const requestId='report',owner='writer';
 const ticket={requestId,correlationId:'goal',caller:'gardener',recipient:owner,authority:'Read only',
  returnRoute:'gardener',parentAddress:'gardener',chainOfCommand:api.CHAIN_OF_COMMAND,
  outcome:'Review a draft',criteria:['Ready'],scope:'docs',requiresAcceptance:true};
 const initial=api.delegateTask({project,ticket});
 const snapshot=()=>fs.readFileSync(initial.record,'utf8');
 assert.equal(api.confirmQueued({project,requestId,receiver:owner,assignment:'task',
  confirmedAt:'2026-01-01T00:00:00Z'}).status,'queued');
 const event=patch=>api.recordEvent({project,requestId,event:{requestId,id:'ready',event:'result-ready',
  owner,revision:'r1',evidence:'report',at:'2026-01-01T00:00:01Z',...patch}});
 const accept=(checks=[pass],patch={})=>verifyResult({project,requestId,
  delivery:{requestId,owner,revision:'r1',...patch},checks});
 const state=()=>api.trackedState({project,requestId});
 const ask=()=>verifyResult({project,requestId,delivery:{requestId,owner,revision:'r1'},checks:[pass],
  questionCard:{question:'Which scope is approved?',red_reason:'authority',
   options:[{option:'Keep the scope',consequence:'Read only'},{option:'Stop',consequence:'Return the draft'}],
   recommendation:{answer:'Keep the scope',reason:'No further access required',reversible:true}}});
 const answer=receipt=>answerAcceptanceQuestion({project,requestId,revision:'r1',at:'2026-01-01T00:05:00Z',
  humanEscalation:receipt?{publisher_receipt:receipt}:undefined,
  answer:{revision:1,decided_by:'owner',basis:'Retain read-only review',authority_source:'caller',
   reversible:true,how_to_undo:'Stop review',level:'red',answered_at:'2026-01-01T00:04:00Z'}});
 const reopen=()=>requestRevision({project,requestId,requestedBy:'caller',reason:'Review an updated document',at:'2026-01-02T00:00:00Z'});
 return {event,accept,snapshot,state,ask,answer,reopen};
}

test('a late delivery under a new event ID cannot repin a superseded result',{skip:needBase},async t=>{
 const {event,accept,state,snapshot,reopen}=await fixture(t);
 event();
 assert.equal(event({id:'second',revision:'r2'}).status,'applied');
 const before=snapshot();
 const delayed=event({id:'late'});
 assert.equal(delayed.ok,false);
 assert.deepEqual(delayed.writes,[]);
 assert.equal(snapshot(),before);
 assert.equal(state().resultReady.revision,'r2');
 assert.equal(accept().status,'revision-mismatch');
 assert.equal(accept([pass],{revision:'r2'}).status,'accepted');
 assert.equal(reopen().ok,true);
 assert.equal(event({id:'next',revision:'r3'}).status,'applied');
 assert.equal(accept([pass],{revision:'r3'}).status,'accepted');
});

for(const pinned of [false,true])test('a fresh revision cannot bypass an unanswered owner card, pinned='+pinned,{skip:needBase},async t=>{
 const {event,accept,snapshot,ask,answer}=await fixture(t);
 if(pinned)event();
 const held=ask();
 assert.equal(held.status,'blocked-decision',JSON.stringify(held.missing));
 assert.equal(accept().status,'reused');
 assert.equal(answer().status,'refused');
 if(pinned)assert.equal(event({id:'second',revision:'r2'}).status,'applied');
 const before=snapshot();
 const check=()=>accept([pass],{revision:'r2'});
 const blocked=check();
 assert.equal(blocked.ok,false);
 assert.equal(blocked.status,'decision-pending');
 assert.equal(blocked.request_id,held.questionCard.request_id);
 assert.deepEqual(blocked.writes,[]);
 assert.equal(snapshot(),before);
 assert.equal(answer('private-receipt').status,'resumed');
 assert.equal(check().status,'accepted');
});

test('a resolved card cannot resume an older result in a later review cycle',{skip:needBase},async t=>{
 const {accept,ask,answer,reopen,snapshot}=await fixture(t);
 assert.equal(ask().status,'blocked-decision');
 assert.equal(answer('receipt').status,'resumed');
 assert.equal(accept([pass],{revision:'r2'}).status,'accepted');
 assert.equal(reopen().ok,true);
 const before=snapshot();
 assert.equal(accept().status,'reused');
 assert.equal(snapshot(),before);
 assert.equal(accept([pass],{revision:'r3'}).status,'accepted');
});

test('an authorized owner answer can still resume the original pinned check once',{skip:needBase},async t=>{
 const {event,accept,ask,answer}=await fixture(t);
 event();
 assert.equal(ask().status,'blocked-decision');
 assert.equal(answer('receipt').status,'resumed');
 assert.equal(accept().status,'accepted');
 assert.equal(accept().status,'reused');
});

test('duplicate and conflicting checks cannot credit the first pass or consume a revision',{skip:needBase},async t=>{
 const {accept,snapshot}=await fixture(t);
 const before=snapshot();
 for(const checks of [[pass,fail],[fail,pass],[pass,pass]]){
  const result=accept(checks);
  assert.equal(result.ok,false);
  assert.equal(result.status,'returned-unexecuted');
  assert.deepEqual(result.writes,[]);
  assert.equal(snapshot(),before);
 }
 assert.equal(accept().status,'accepted');
 assert.equal(accept([pass,fail]).ok,false);
});

test('no result event remains valid and missing proof still requests rework',{skip:needBase},async t=>{
 const {accept}=await fixture(t);
 assert.equal(accept([]).status,'rework');
 const missing=accept([{...pass,evidence:' '}],{revision:'r2'});
 assert.equal(missing.status,'rework');
 assert.equal(missing.disposition.criteria[0].status,'missing');
 assert.equal(accept([fail],{revision:'r3'}).status,'rework');
 assert.equal(accept([pass],{revision:'r4'}).status,'accepted');
});

test('a pinned result survives replay and cannot be redirected or downgraded',{skip:needBase},async t=>{
 const {event,accept,state,snapshot}=await fixture(t);
 assert.equal(event({revision:''}).ok,false);
 assert.equal(event().status,'applied');
 assert.equal(state().resultReady.revision,'r1');
 assert.equal(state().resultReady.owner,'writer');
 const before=snapshot();
 assert.equal(event().status,'duplicate-ignored');
 assert.equal(event({id:'renamed'}).status,'duplicate-ignored');
 assert.equal(event({id:'different-owner',owner:'other'}).status,'event-conflict');
 assert.equal(event({id:'changed-proof',evidence:'another'}).status,'event-conflict');
 for(const patch of [{revision:'r2'},{revision:undefined},{owner:'other'},{evidence:'different'},
   {id:'unbound',revision:undefined}])assert.equal(event(patch).ok,false);
 assert.equal(accept([pass],{revision:'r2'}).status,'revision-mismatch');
 assert.equal(accept([pass],{owner:'other'}).status,'owner-mismatch');
 assert.equal(snapshot(),before);
 assert.equal(accept().status,'accepted');
 assert.equal(accept().status,'reused');
});

test('a new pinned result is required after a pinned miss, while old event replay cannot replace it',{skip:needBase},async t=>{
 const {event,accept,state}=await fixture(t);
 event();
 assert.equal(accept([fail]).status,'rework');
 assert.equal(accept([pass],{revision:'r2'}).status,'revision-mismatch');
 assert.equal(event({id:'second',revision:'r2'}).status,'applied');
 assert.equal(event().status,'duplicate-ignored');
 assert.equal(state().resultReady.revision,'r2');
 assert.equal(accept().status,'revision-mismatch');
 assert.equal(accept([pass],{revision:'r2'}).status,'accepted');
});
