import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

// Execution mode: a test-mode run reports the chain it would run and executes nothing
// (the contract is Assistant Base's test-mode module). A host or launcher selects it with
// CADENCE_EXECUTION_MODE=test and names the run with CADENCE_TEST_RUN; the first prompt's
// `Cadence test:` envelope carries the rest. `conduct` reports the state second, after
// identity, so the assistant reads it before any module or status.
export const EXECUTION_MODE_ENV='CADENCE_EXECUTION_MODE';
export const TEST_RUN_ENV='CADENCE_TEST_RUN';
export const TEST_MODULE='base-assistant.test-mode';
export const TEST_TRIGGER='execution.test';
export const TEST_LOAD='cadence-gardener role <your role id> --contexts execution.test';
const rule=module=>`Test mode: before anything else load base-assistant.test-mode (${module?'read '+module+', or ':''}run \`cadence-gardener role <your role id> --contexts execution.test\`). Route by reading only: only the commands that this module lists run; writes, messages, tracker calls and other effects are not made. delegate-task returns the handoff for your trace and queues nothing. End with one JSON trace (Assistant Base schemas/test-trace.schema.json).`;
export const TEST_RULE=rule(null);
const RUN_ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

// The installed Assistant Base's test-mode module, relative to the project, so the assistant
// reads it directly; null when Base or the module is not installed.
export function testModuleResource(root){
 try{
  const pkg=createRequire(path.join(root,'package.json')).resolve('@cadence-garden/assistant-base/package.json');
  const file=path.join(path.dirname(pkg),'payload/agents/base-assistant/modules/test-mode.md');
  return fs.existsSync(file)?path.relative(root,file).split(path.sep).join('/'):null;
 }catch{return null;}
}

// What every first answer carries (`role`, `conduct`). In a test, named by the host or asked for with
// execution.test: the whole text, first. Otherwise: one line with the command that brings it,
// because only the first line of the task may say that it is a test.
export const isTestText=r=>/(^|\/)agents\/base-assistant\/modules\/test-mode\.md$/.test(r.path);
export function testNotice(root,{testing,command}){
 const resource=testModuleResource(root);
 if(!resource)return {};
 if(testing)return {test_mode:{note:'This is a test. Read this text before you run anything; it decides what you do and the form of your answer.',path:resource,content:fs.readFileSync(path.resolve(root,resource),'utf8')}};
 return {test:`Does your task start with "Cadence test:" or say that it is a test? Then run this now, instead of reading on here: ${command}`};
}

// The same module in the catalog shape `conduct --contexts execution.test` loads; none when it is
// not installed, so the context is then an unknown operation, as for `role`.
export function testModeModule(root){
 const resource=testModuleResource(root);
 if(!resource)return [];
 const at=resource.indexOf('payload/');
 return [{id:TEST_MODULE,triggers:[TEST_TRIGGER],extends:[],requires:[],shared:[],resources:[resource.slice(at)],owner:'@cadence-garden/assistant-base',base:path.resolve(root,resource.slice(0,at))}];
}

// With an unattended run, a question the person alone can answer is parked, so the trace
// shows the park in `would`, never a question handoff to a person.
export const TEST_UNATTENDED_RULE='Unattended too: a question only the person can answer is parked, not handed off; trace the park in `would` (terminal would-execute when nothing else is handed off), never as a handoff to a person.';

export function executionModeState({env=process.env,root=null,unattended=false}={}){
 const mode=typeof env[EXECUTION_MODE_ENV]==='string'?env[EXECUTION_MODE_ENV].trim().toLowerCase():'';
 if(mode!=='test')return {active:false};
 const runId=typeof env[TEST_RUN_ENV]==='string'?env[TEST_RUN_ENV].trim():'';
 const resource=root?testModuleResource(root):null;
 const base={active:true,mode:'test',source:'env',module:TEST_MODULE,trigger:TEST_TRIGGER,...(resource?{resource}:{}),load:TEST_LOAD,rule:rule(resource)+(unattended?' '+TEST_UNATTENDED_RULE:'')};
 if(!RUN_ID.test(runId))return {...base,runId:null,blocked:`${TEST_RUN_ENV} is missing or not a run ID; end the call blocked and do not guess it.`};
 return {...base,runId};
}

// The handoff entry a test-mode trace lists for a delegated ticket. Field names only,
// never values; the launcher gives the child its own envelope.
export function testHandoff(state,ticket,recipient){
 const skill=typeof ticket.skill==='string'?ticket.skill:typeof ticket.skillId==='string'?ticket.skillId:null;
 return {to_role:recipient,skill_id:skill,ticket:skill?'skill':'request',inputs:Object.keys(ticket).sort(),call_id:`${state.runId}.${ticket.requestId}`.replace(/[^A-Za-z0-9._:-]/g,'-').slice(0,128)};
}
