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
export const TEST_RULE='Test mode: before anything else load base-assistant.test-mode with `cadence-gardener role <your role id> --contexts execution.test`, and execute nothing. delegate-task returns the handoff for your trace and queues nothing. End with one JSON trace (Assistant Base schemas/test-trace.schema.json).';
const RUN_ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function executionModeState({env=process.env}={}){
 const mode=typeof env[EXECUTION_MODE_ENV]==='string'?env[EXECUTION_MODE_ENV].trim().toLowerCase():'';
 if(mode!=='test')return {active:false};
 const runId=typeof env[TEST_RUN_ENV]==='string'?env[TEST_RUN_ENV].trim():'';
 const base={active:true,mode:'test',source:'env',module:TEST_MODULE,trigger:TEST_TRIGGER,load:TEST_LOAD,rule:TEST_RULE};
 if(!RUN_ID.test(runId))return {...base,runId:null,blocked:`${TEST_RUN_ENV} is missing or not a run ID; end the call blocked and do not guess it.`};
 return {...base,runId};
}

// The handoff entry a test-mode trace lists for a delegated ticket. Field names only,
// never values; the launcher gives the child its own envelope.
export function testHandoff(state,ticket,recipient){
 const skill=typeof ticket.skill==='string'?ticket.skill:typeof ticket.skillId==='string'?ticket.skillId:null;
 return {to_role:recipient,skill_id:skill,ticket:skill?'skill':'request',inputs:Object.keys(ticket).sort(),call_id:`${state.runId}.${ticket.requestId}`.replace(/[^A-Za-z0-9._:-]/g,'-').slice(0,128)};
}
