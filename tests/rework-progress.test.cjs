'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

let hasBase=true;try{require.resolve('@cadence-garden/assistant-base/python');}catch{hasBase=false;}
const needBase=!hasBase&&process.env.CADENCE_REQUIRE_BASE!=='1'&&'Assistant Base not installed';

async function setup(t,options={}){
 const api=await import('../lib/assignment.mjs');
 const {verifyResult,requestRevision}=needBase?{}:await import('../lib/acceptance.mjs');
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'review-progress-'));
 t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const requestId='review',owner='first';
 const ticket={requestId,correlationId:'goal',caller:'gardener',recipient:owner,authority:'Read only',
  returnRoute:'gardener',parentAddress:'gardener',chainOfCommand:api.CHAIN_OF_COMMAND,
  outcome:'Check the draft',criteria:['correct'],scope:'docs',requiresAcceptance:true,...options};
 const prepared=api.delegateTask({project,ticket});
 if(!prepared.ok)return {prepared};
 const confirm=()=>api.confirmQueued({project,requestId,receiver:owner,assignment:'task',confirmedAt:'2026-01-01T00:00:00Z'});
 const review=(revision,evidence,who=owner,status='fail')=>verifyResult({project,requestId,
  delivery:{requestId,owner:who,revision},checks:[{criterion:'correct',evidence,status,note:'Same gap'}]});
 const send=(id,revision,who=owner)=>api.recordEvent({project,requestId,event:{
  requestId,id,event:'result-ready',owner:who,revision,at:'2026-01-01T00:01:00Z',evidence:'report-'+id}});
 const state=()=>api.trackedState({project,requestId});
 const reopen=()=>requestRevision({project,requestId,requestedBy:'caller',reason:'Changed objective',at:'2026-01-03T00:00:00Z'});
 return {prepared,confirm,review,send,state,reopen};
}

test('renamed events or owners cannot renew a failed correction or hide alternating failures',{skip:needBase},async t=>{
 const {confirm,review,send,state}=await setup(t);
 confirm();
 send('first-event','r1');
 assert.equal(review('r1','a').rework.to,'first');
 send('renamed','r1');
 const replay=review('r1','a');
 assert.equal(replay.status,'reused');
 assert.equal(replay.rework,undefined);
 send('changed','r2','second');
 assert.equal(review('r2','b','second').rework.to,'second');
 send('another','r3','third');
 const stop=review('r3','a','third');
 assert.equal(stop.rework,undefined);
 assert.equal(stop.callback.reworkTo,undefined);
 assert.equal(stop.progress.reason,'repeated-failure');
 assert.equal(stop.progress.used,2);
 assert.equal(stop.disposition.nextOwner,'gardener');
 assert.match(state().next,/hold/i);
 send('fixed','r4','third');
 assert.equal(review('r4','c','third').rework.to,'third');
});

test('outer whitespace in the same failure evidence does not renew a correction',{skip:needBase},async t=>{
 const {confirm,review}=await setup(t);
 confirm();
 assert.equal(review('r1','report').progress.used,1);
 const repeated=review('r2','  report\n');
 assert.equal(repeated.progress.reason,'repeated-failure');
 assert.equal(repeated.progress.used,1);
 assert.equal(repeated.rework,undefined);
 assert.equal(review('r3','different report').progress.used,2);
});

test('the documented three correction rounds bound even distinct failure reports',{skip:needBase},async t=>{
 const {confirm,review,reopen}=await setup(t,{reworkLimit:3});
 confirm();
 for(let i=1;i<=3;i++)assert.equal(review('r'+i,'report-'+i).rework.to,'first');
 const stop=review('r4','fourth');
 assert.equal(stop.rework,undefined);
 assert.equal(stop.progress.reason,'round-limit');
 assert.equal(stop.progress.remaining,0);
 assert.equal(review('r5','new','first','pass').status,'accepted');
 assert.equal(reopen().ok,true);
 assert.equal(review('r6','fourth').progress.used,1);
});

test('a rework limit is any whole number from zero',{skip:needBase},async t=>{
 for(const reworkLimit of [-1,0.5,'2',null]){
  const {prepared}=await setup(t,{reworkLimit});
  assert.equal(prepared.status,'returned-unexecuted');
  assert.deepEqual(prepared.writes,[]);
 }
 const {confirm,review}=await setup(t,{reworkLimit:0});
 confirm();
 assert.equal(review('r1','issue').progress.reason,'round-limit');
});

test('legacy jobs keep their historical rework behavior without pretending to have a limit',{skip:needBase},async t=>{
 const {prepared,confirm,review}=await setup(t);
 const saved=JSON.parse(fs.readFileSync(prepared.record,'utf8'));
 const {ticket,recipient,recipientSource,callbacks,transport,wake,requestId,correlationId}=saved;
 fs.writeFileSync(prepared.record,JSON.stringify({schemaVersion:1,ticket,recipient,recipientSource,callbacks,
  transport,wake,requestId,correlationId,attempts:[{at:saved.attempts[0].at}],confirmation:null,history:[]}));
 confirm();
 for(const revision of ['v1','v2','v3','v4']){
  const result=review(revision,'same');
  assert.equal(result.rework.to,'first');
  assert.equal(result.progress,undefined);
 }
});
