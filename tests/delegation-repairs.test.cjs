'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

let hasBase=true;try{require.resolve('@cadence-garden/assistant-base/python');}catch{hasBase=false;}
const needBase=!hasBase&&process.env.CADENCE_REQUIRE_BASE!=='1'&&'Assistant Base not installed';

async function garden(t){
 const api=await import('../lib/assignment.mjs');
 const acceptance=needBase?{}:await import('../lib/acceptance.mjs');
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'delegation-repairs-'));
 t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const at='2026-01-01T00:01:00Z';
 const prepare=(requestId,options={})=>api.delegateTask({project,ticket:{requestId,correlationId:'goal',caller:'gardener',
  recipient:'writer',authority:'Read only',returnRoute:'gardener',parentAddress:'gardener',chainOfCommand:api.CHAIN_OF_COMMAND,
  outcome:'Check the draft',criteria:['correct','complete'],scope:'docs',requiresAcceptance:true,...options}});
 const confirm=(requestId,receiver='writer')=>api.confirmQueued({project,requestId,receiver,assignment:'task',confirmedAt:'2026-01-01T00:00:00Z'});
 const start=(requestId,options={})=>{
  const prepared=prepare(requestId,options);
  assert.equal(prepared.status,'pending-confirmation',JSON.stringify(prepared.invalid));
  assert.equal(confirm(requestId,options.recipient).status,'queued');
  return prepared.record;
 };
 const event=(requestId,id,patch={})=>api.recordEvent({project,requestId,event:{id,requestId,event:'result-ready',evidence:'report-'+id,at,...patch}});
 const ask=(requestId,id)=>event(requestId,id,{event:'blocked',question:'Which file holds '+id+'?'});
 const answer=(requestId,question)=>api.relayAnswer({project,requestId,question,at,cardAnswer:{text:'draft.md',decided_by:'gardener',level:'green',
  basis:'file list',authority_source:'ticket',reversible:true,how_to_undo:'answer again',answered_at:at,revision:1}});
 const pass=criterion=>({criterion,status:'pass',evidence:'report'});
 const judge=(requestId,revision,checks=[pass('correct'),pass('complete')],owner='writer')=>
  acceptance.verifyResult({project,requestId,delivery:{requestId,owner,revision},checks});
 const fail=(requestId,revision,patch={})=>judge(requestId,revision,[{criterion:'correct',status:'fail',evidence:'report',...patch},pass('complete')]);
 const state=requestId=>api.trackedState({project,requestId});
 return {api,project,at,prepare,start,event,ask,answer,pass,judge,fail,state};
}

test('a finding without evidence, or with another note or status, is not a repeated failure',{skip:needBase},async t=>{
 const {start,judge,fail}=await garden(t);
 start('empty');
 for(const revision of ['r1','r2','r3'])assert.equal(judge('empty',revision,[]).rework.to,'writer');
 assert.equal(judge('empty','r4',[]).progress.reason,'round-limit');
 start('note');
 assert.equal(fail('note','r1',{note:'Two links are broken'}).rework.to,'writer');
 assert.equal(fail('note','r2',{note:'One link is broken'}).rework.to,'writer');
 const same=fail('note','r3',{note:'One link is broken'});
 assert.equal(same.progress.reason,'repeated-failure');
 assert.equal(same.rework,undefined);
 start('status');
 assert.equal(fail('status','r1',{status:'missing'}).rework.to,'writer');
 assert.equal(fail('status','r2').rework.to,'writer');
 assert.equal(fail('status','r3').progress.reason,'repeated-failure');
});

test('a ticket may raise the number of rounds, and a limit in words enforces no number',{skip:needBase},async t=>{
 const {start,fail,state}=await garden(t);
 start('five',{reworkLimit:5});
 for(let i=1;i<=5;i++)assert.equal(fail('five','r'+i,{evidence:'report-'+i}).rework.to,'writer');
 assert.deepEqual(fail('five','r6',{evidence:'report-6'}).progress,{state:'hold',reason:'round-limit',limit:5,used:5,remaining:0});
 start('words',{limit:'Five rounds of correction'});
 for(let i=1;i<=5;i++)assert.equal(fail('words','r'+i,{evidence:'report-'+i}).rework.to,'writer');
 assert.deepEqual(state('words').progress,{state:'relay',reason:null,limitEnforced:false,used:5});
 assert.equal(fail('words','r6',{evidence:'report-5'}).progress.reason,'repeated-failure');
 start('both',{limit:'One hour',reworkLimit:1});
 assert.equal(fail('both','r1',{evidence:'a'}).rework.to,'writer');
 assert.equal(fail('both','r2',{evidence:'b'}).progress.reason,'round-limit');
 start('neither');
 for(let i=1;i<=3;i++)assert.equal(fail('neither','r'+i,{evidence:'report-'+i}).rework.to,'writer');
 assert.equal(fail('neither','r4',{evidence:'report-4'}).progress.limit,3);
});

test('the acceptance route names the delivered revision when it is known',async t=>{
 const {start,event}=await garden(t);
 start('pinned');
 assert.equal(event('pinned','e1',{revision:'r1'}).acceptance.revision,'r1');
 start('plain');
 assert.equal('revision' in event('plain','e1').acceptance,false);
});

test('a relayed result neither moves the upper job to the lower worker nor sets its revision',{skip:needBase},async t=>{
 const {start,event,judge,fail,state}=await garden(t);
 const relayed=(id,revision)=>{
  start(id,{recipient:'helper',parent:{requestId:'upper',link:'upper-task'},callbacks:{events:['result-ready'],route:'gardener'}});
  return event(id,id+'-ready',{owner:'helper',revision}).relay;
 };
 // The receiver records what the relay carries on its own request ID.
 const record=relay=>{const {eventId,to,correlationId,...carried}=relay;return event('upper',eventId,carried);};
 const relay=relayed('lower','part-1');
 assert.equal(relay.owner,undefined);
 assert.equal(relay.reportedBy,'helper');
 assert.equal(relay.revision,undefined);
 assert.equal(relay.reportedRevision,'part-1');
 start('upper');
 assert.equal(record(relay).status,'applied');
 assert.equal(state('upper').owner,'writer');
 assert.equal(state('upper').resultReady,undefined);
 assert.equal(event('upper','own',{owner:'writer',revision:'whole-1'}).status,'applied');
 assert.equal(fail('upper','whole-1').status,'rework');
 // A later part cannot replace the pin; the upper worker's next delivery still counts.
 const refused=record(relayed('lower-2','part-2'));
 assert.equal(refused.changed,false);
 assert.deepEqual(refused.missing,['event.revision']);
 assert.match(refused.detail,/own worker/);
 assert.match(refused.detail,/never the reportedRevision/);
 assert.equal(event('upper','own-2',{owner:'writer',revision:'whole-2'}).status,'applied');
 assert.equal(judge('upper','whole-2').status,'accepted');
});

test('a check outside the ticket is listed and ignored, and a duplicate is refused by name',{skip:needBase},async t=>{
 const {start,judge,pass}=await garden(t);
 const file=start('checks'),before=fs.readFileSync(file,'utf8');
 const twice=judge('checks','r1',[pass('correct'),pass('correct'),pass('complete')]);
 assert.equal(twice.status,'returned-unexecuted');
 assert.match(twice.invalid.join(),/checks\.criterion.*correct/);
 assert.equal(fs.readFileSync(file,'utf8'),before);
 const extra={criterion:'spelling',status:'fail',evidence:'report'};
 const open=judge('checks','r1',[pass('correct'),extra]);
 assert.equal(open.status,'rework');
 assert.deepEqual(open.unknownCriteria,['spelling']);
 assert.deepEqual(open.disposition.gaps.map(g=>g.criterion),['complete']);
 const done=judge('checks','r2',[pass('correct'),pass('complete'),extra]);
 assert.equal(done.status,'accepted');
 assert.deepEqual(done.unknownCriteria,['spelling']);
});

for(const [kind,damage] of [
 ['changed',text=>text.replace('"scope": "docs"','"scope": "all"')],
 ['truncated',text=>text.slice(0,text.length/2)],
])test('a '+kind+' record is skipped and reported by other jobs, and stops its own',async t=>{
 const {api,project,start,event,ask,answer,at}=await garden(t);
 const {listFindings}=await import('../lib/question-resolve.mjs');
 const file=start('damaged');
 start('healthy');
 fs.writeFileSync(file,damage(fs.readFileSync(file,'utf8')));
 const bytes=fs.readFileSync(file,'utf8');
 const asked=ask('healthy','q1');
 assert.equal(asked.changed,true);
 assert.deepEqual(asked.skippedRecords,['damaged']);
 const card=asked.questionSent.request_id;
 assert.deepEqual(api.getQuestionCard({project,request_id:card}).skippedRecords,['damaged']);
 assert.deepEqual(api.listOpenQuestionCards({project,escalatedItem:'draft'}).skippedRecords,['damaged']);
 const escalated=api.escalateToHuman({project,requestId:'healthy',question:'q1',item:'draft',bindings:{attention_mark:{values:{red:'Red'}}}});
 assert.equal(escalated.status,'publisher-request');
 assert.deepEqual(escalated.skippedRecords,['damaged']);
 const answered=answer('healthy','q1');
 assert.equal(answered.status,'answer-relayed');
 assert.deepEqual(answered.skippedRecords,['damaged']);
 assert.deepEqual(listFindings({project,env:{}}).skippedRecords,['damaged']);
 const taken=api.recordBreach({project,requestId:'healthy',breach:{id:'b1',at,evidence:'chat',text:'Shall I go on?',neutralQuestion:'Which part comes next?'}});
 assert.equal(taken.status,'taken-over');
 assert.deepEqual(taken.skippedRecords,['damaged']);
 assert.throws(()=>event('damaged','e1'),/damaged/);
 const own=api.trackedState({project,requestId:'damaged'});
 assert.equal(own.ok,false);
 assert.match(own.detail,/damaged/);
 assert.equal(fs.readFileSync(file,'utf8'),bytes);
 fs.rmSync(file);
 assert.equal('skippedRecords' in ask('healthy','q2'),false);
});

test('a newer result after a hold is shown for acceptance, whatever the clock of the worker says',{skip:needBase},async t=>{
 const {start,event,fail,state,judge}=await garden(t);
 start('pinned',{reworkLimit:0});
 event('pinned','e1',{revision:'r1'});
 assert.equal(fail('pinned','r1').progress.state,'hold');
 assert.match(state('pinned').next,/^hold correction/);
 event('pinned','e2',{revision:'r2'});
 assert.match(state('pinned').next,/^verify and accept/);
 assert.equal(judge('pinned','r2').status,'accepted');
 start('plain',{reworkLimit:0});
 event('plain','e1');
 assert.equal(fail('plain','r1').progress.state,'hold');
 assert.match(state('plain').next,/^hold correction/);
 event('plain','e2',{at:new Date(Date.now()+1000).toISOString()});
 assert.match(state('plain').next,/^verify and accept/);
});

test('a job recorded by 0.1.23 stays readable and can be finished',{skip:needBase},async t=>{
 const {start,event,judge,fail,state}=await garden(t);
 const file=start('old',{limit:'Two rounds',reworkLimit:9});
 // The shape that 0.1.23 wrote: no trace and no checksums, a result without a revision.
 const {trace,queueBinding,historyBinding,...saved}=JSON.parse(fs.readFileSync(file,'utf8'));
 const old={...saved,schemaVersion:1,attempts:[{at:saved.attempts[0].at}],
  history:[...saved.history,{id:'e1',event:'result-ready',requestId:'old',at:'2026-01-01T00:01:00Z',evidence:'report'}],
  dispositions:[{requestId:'old',correlationId:'goal',revision:'r1',at:'2026-01-01T00:02:00Z',decision:'rework',reviews:[],version:2,
   criteria:[{criterion:'correct',status:'fail',evidence:'report'},{criterion:'complete',status:'pass',evidence:'report'}],
   gaps:[{criterion:'correct',status:'fail'}],nextOwner:'writer',next:'the same owner fixes the named gaps and delivers a new revision',open:true,commentLink:null}]};
 fs.writeFileSync(file,JSON.stringify(old,null,2)+'\n');
 assert.match(state('old').next,/^rework/);
 assert.equal(judge('old','r1').status,'reused');
 assert.equal(fail('old','r2').rework.to,'writer');
 assert.equal(event('old','e3',{revision:'r3'}).acceptance.revision,'r3');
 assert.match(state('old').next,/^verify and accept/);
 assert.equal(judge('old','r3').status,'accepted');
 assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).schemaVersion,1);
});

test('no attention mark is cleared or lowered while a damaged record may hold an open card',async t=>{
 const {api,project,at,start,ask,answer}=await garden(t);
 const bindings={attention_mark:{values:{red:'Red',yellow:'Yellow'}}};
 const mark=(requestId,question,level)=>{
  const call={project,requestId,question,level,item:'draft',bindings,at};
  const shown=api.escalateToHuman(call).request.publisher.mark;
  assert.equal(api.escalateToHuman({...call,receipt:{publisher_receipt:'receipt',readback:{item:'draft',mark:shown}}}).status,'escalated-to-human');
 };
 const close=(requestId,question)=>assert.equal(api.closeQuestionCard({project,requestId,question,state:'closed-unanswered',reason:'No longer needed',at}).ok,true);
 const clear=(requestId,question,receipt)=>api.clearHumanMark({project,requestId,question,bindings,at,receipt});
 const blocked=result=>{
  assert.equal(result.ok,false);
  assert.equal(result.status,'blocked');
  assert.deepEqual(result.skippedRecords,['damaged']);
  assert.match(result.detail,/damaged/);
  assert.equal(result.request,undefined);
  assert.deepEqual(result.writes,[]);
 };
 const file=start('damaged');
 start('healthy');start('other');
 ask('healthy','q1');mark('healthy','q1','red');close('healthy','q1');
 const good=fs.readFileSync(file,'utf8');
 fs.writeFileSync(file,good.slice(0,good.length/2));
 blocked(clear('healthy','q1'));
 blocked(clear('healthy','q1',{publisher_receipt:'receipt',readback:{item:'draft'}}));
 // Lowering a red mark to yellow is held for the same reason.
 fs.writeFileSync(file,good);
 ask('other','q2');mark('other','q2','yellow');
 fs.writeFileSync(file,good.slice(0,good.length/2));
 blocked(clear('healthy','q1'));
 fs.writeFileSync(file,good);
 assert.equal(clear('healthy','q1').request.publisher.mark,'Yellow');
 close('other','q2');
 assert.equal(clear('healthy','q1').request.publisher.action,'clear');
});

test('a question answered from a file or the handoff names a damaged record of another job',async t=>{
 const {project,at,start,event,state}=await garden(t);
 const {resolveQuestion}=await import('../lib/question-resolve.mjs');
 const file=start('damaged');
 start('healthy',{velocity:21});
 assert.equal(event('healthy','q2',{event:'blocked',question:'Which draft applies?'}).changed,true);
 fs.writeFileSync(file,fs.readFileSync(file,'utf8').slice(0,300));
 const found={source:'file',where:'draft.md',value:'draft.md'};
 const resolve=(question,rest)=>resolveQuestion({project,requestId:'healthy',question,at,env:{},...rest});
 const byFile=resolve('q2',{found});
 assert.equal(byFile.status,'answered-from-file');
 assert.deepEqual(byFile.skippedRecords,['damaged']);
 assert.equal(state('healthy').openQuestion,null);
 event('healthy','q3',{event:'blocked',question:'What velocity applies now?'});
 const byHandoff=resolve('q3');
 assert.equal(byHandoff.status,'answered-from-handoff');
 assert.equal(byHandoff.findings,1);
 assert.deepEqual(byHandoff.skippedRecords,['damaged']);
 assert.throws(()=>resolveQuestion({project,requestId:'damaged',question:'q1',at,env:{}}),/damaged/);
});

test('evidence and notes that are not text are never stored, so later rounds can compare them',{skip:needBase},async t=>{
 const {api,project,start,fail}=await garden(t);
 for(const [i,value] of [7,{link:'report'},['report'],true].entries()){
  const id='odd-'+i;
  start(id);
  for(const revision of ['r1','r2'])assert.equal(fail(id,revision,{evidence:value,note:value}).rework.to,'writer');
  for(const d of api.readAssignment(project,id).dispositions){
   assert.equal(d.criteria[0].evidence,null);
   assert.equal('note' in d.criteria[0],false);
  }
 }
});

test('the limit line names the rounds of the ticket once',async t=>{
 const {api}=await garden(t);
 const tail=' A smaller limit of the project wins.';
 assert.equal(api.limitLine(undefined,5),'Limit: one attempt for each step, and at most 5 rounds of review and correction.'+tail);
 assert.equal(api.limitLine(undefined,1),'Limit: one attempt for each step, and at most 1 round of review and correction.'+tail);
 assert.equal(api.limitLine(undefined,0),'Limit: one attempt for each step, and at most 0 rounds of review and correction.'+tail);
 assert.equal(api.limitLine('One hour',5),'Limit: One hour. Correction relay limit: 5.'+tail);
 assert.equal(api.limitLine('One hour'),'Limit: One hour.'+tail);
 assert.equal(api.limitLine(),'Limit: one attempt for each step, and at most 3 rounds of review and correction. Another number in this request counts instead.'+tail);
});

test('a yellow mark is refused while a damaged record may hold a red one, and red is still allowed',async t=>{
 const {api,project,at,start,ask}=await garden(t);
 const bindings={attention_mark:{values:{red:'Red',yellow:'Yellow'}}};
 const escalate=(requestId,level,receipt)=>api.escalateToHuman({project,requestId,question:requestId+'-q',level,item:'draft',bindings,at,receipt});
 const receipt=mark=>({publisher_receipt:'receipt',readback:{item:'draft',mark}});
 const file=start('damaged');
 start('healthy');
 ask('damaged','damaged-q');ask('healthy','healthy-q');
 assert.equal(escalate('damaged','red',receipt('Red')).status,'escalated-to-human');
 assert.equal(escalate('healthy','yellow').request.publisher.mark,'Red');
 fs.writeFileSync(file,fs.readFileSync(file,'utf8').slice(0,300));
 for(const given of [undefined,receipt('Yellow')]){
  const refused=escalate('healthy','yellow',given);
  assert.equal(refused.ok,false);
  assert.equal(refused.status,'blocked');
  assert.deepEqual(refused.skippedRecords,['damaged']);
  assert.match(refused.detail,/damaged/);
  assert.equal(refused.request,undefined);
  assert.deepEqual(refused.writes,[]);
 }
 const red=escalate('healthy','red');
 assert.equal(red.request.publisher.mark,'Red');
 assert.deepEqual(red.skippedRecords,['damaged']);
});

test('a closed answer is not reused while a damaged record may hold a newer one',async t=>{
 const {api,project,start,event,state}=await garden(t);
 const ask=(requestId,finding)=>event(requestId,'q',{event:'blocked',question:'Which draft applies?',sources_checked:[{source:'handoff',state:'read',finding}]});
 const answer=(requestId,text,answered_at)=>assert.equal(api.relayAnswer({project,requestId,question:'q',at:answered_at,cardAnswer:{text,decided_by:'gardener',level:'green',
  basis:'file list',authority_source:'ticket',reversible:true,how_to_undo:'answer again',answered_at,revision:1}}).status,'answer-relayed');
 start('first');ask('first','not named');answer('first','old.md','2026-01-01T00:02:00Z');
 const file=start('damaged');
 const good=fs.readFileSync(file,'utf8');
 fs.writeFileSync(file,good.slice(0,300));
 start('asker');
 const held=ask('asker','not named');
 assert.equal(held.status,'applied');
 assert.equal(held.reused,undefined);
 assert.deepEqual(held.skippedRecords,['damaged']);
 assert.match(held.relayedAnew.detail,/damaged/);
 assert.equal(held.decision.holder,'gardener');
 assert.equal(state('asker').state,'blocked');
 assert.equal(state('asker').openQuestion.eventId,'q');
 answer('asker','new.md','2026-01-01T00:03:00Z');
 fs.writeFileSync(file,good);
 start('later');
 const reused=ask('later','not named');
 assert.equal(reused.status,'answer-reused');
 assert.equal(reused.reused.answer.text,'new.md');
});

test('a question asked after a hold is the next step, and the hold returns with its answer',{skip:needBase},async t=>{
 const {start,event,ask,answer,fail,state}=await garden(t);
 start('job');
 for(const revision of ['r1','r2']){
  event('job',revision,{revision});
  fail('job',revision,{note:'Same gap'});
 }
 assert.equal(state('job').progress.reason,'repeated-failure');
 assert.match(state('job').next,/^hold correction/);
 ask('job','q1');
 assert.equal(state('job').next,'answer the open question through the caller chain');
 answer('job','q1');
 assert.match(state('job').next,/^hold correction/);
});
