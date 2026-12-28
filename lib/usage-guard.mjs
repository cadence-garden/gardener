// Gardener usage-limit guard. Part of the Gardener, not a separate assistant: at request
// receipt and before any dispatch the Gardener passes the host's usage reading to this
// module and acts on the returned decision. The decision (`decide`) is pure and
// deterministic: the same reading, setting, pause state and request always give the same
// result. It never estimates usage: with no host reading the result is `unobserved` and the
// guard is never reported as active.
//
// The setting lives in the garden's protected Gardener area, in the same file as the
// active operating mode:
//   .cadence/custom/gardener/settings.json
//   {"mode": "accountable", "usage_guard": {"threshold_percent": 10, "resume": "offer", "configured": false}}
// Every write changes only `usage_guard` and keeps `mode` and every other key as it is.
import fs from 'node:fs';
import path from 'node:path';
import {output,readPath,stat,USER_SETTING} from './files.mjs';
import {SETTINGS} from './modes.mjs';

export const USAGE_SETTINGS=SETTINGS;
export const USAGE_DEFAULTS=Object.freeze({threshold_percent:10,resume:'offer',configured:false});
export const RESUME_VALUES=Object.freeze(['offer','scheduled']);
// The sources a request can come from. Only the user's own words lift a pause or change the setting.
export const SOURCES=Object.freeze(['user','gardener','delegate','question-card']);
export const CHECKPOINT_INSTRUCTION='Stop at a clean checkpoint, update your resume note and report.';
export const RESUME_POINT_FIELDS=Object.freeze(['open_requests','delegate_checkpoints','next_step']);
export const UNOBSERVED_NOTE='Usage is unobserved: the host gives no usage reading, so the usage guard cannot pause work. No estimate is made.';
export const NO_SCHEDULER_NOTE='The host offers no scheduler, so no resume can be scheduled; resume by asking again after the window resets.';

const isObject=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const WINDOW=/^[a-z][a-z0-9_-]*$/;

function validThreshold(v){return Number.isInteger(v)&&v>=1&&v<=99;}

// The usage_guard object as it applies: each key the setting holds validly, else its default.
// A value that cannot be read is never used: its default applies and the error names it.
export function resolveUsageGuard(raw){
 const setting={...USAGE_DEFAULTS},defaults=[],errors=[];
 if(raw===undefined)return {setting,defaults:Object.keys(USAGE_DEFAULTS),errors};
 if(!isObject(raw))return {setting,defaults:Object.keys(USAGE_DEFAULTS),errors:['usage_guard: a JSON object']};
 if(raw.threshold_percent===undefined)defaults.push('threshold_percent');
 else if(validThreshold(raw.threshold_percent))setting.threshold_percent=raw.threshold_percent;
 else{defaults.push('threshold_percent');errors.push('usage_guard.threshold_percent: a whole number from 1 to 99');}
 if(raw.resume===undefined)defaults.push('resume');
 else if(RESUME_VALUES.includes(raw.resume))setting.resume=raw.resume;
 else{defaults.push('resume');errors.push('usage_guard.resume: offer or scheduled');}
 if(raw.configured===undefined)defaults.push('configured');
 else if(typeof raw.configured==='boolean')setting.configured=raw.configured;
 else{defaults.push('configured');errors.push('usage_guard.configured: true or false');}
 if(raw.usage==='unobserved')setting.usage='unobserved';
 else if(raw.usage!==undefined)errors.push('usage_guard.usage: unobserved, or absent');
 return {setting,defaults,errors};
}

// A host reading: {<window>: <remaining percent>} or [{window, remaining_percent}].
// null or undefined means the host gives no reading. Returns the windows or the errors.
export function normalizeReading(reading){
 if(reading===null||reading===undefined)return {windows:null,errors:[]};
 const list=Array.isArray(reading)?reading.map(r=>[r?.window,r?.remaining_percent]):isObject(reading)?Object.entries(reading):null;
 if(!list)return {windows:null,errors:['reading: {<window>: <percent>} or [{window, remaining_percent}]']};
 const errors=[],windows=[];
 for(const [window,percent] of list){
  if(typeof window!=='string'||!WINDOW.test(window))errors.push(`reading: window name ${JSON.stringify(window)}`);
  else if(typeof percent!=='number'||!Number.isFinite(percent)||percent<0||percent>100)errors.push(`reading: ${window} remaining percent from 0 to 100`);
  else if(windows.some(w=>w.window===window))errors.push(`reading: repeated window ${window}`);
  else windows.push({window,remaining_percent:percent});
 }
 if(!errors.length&&!windows.length)return {windows:null,errors:[]};
 return {windows:errors.length?null:windows,errors};
}

// The tightest window: the lowest remaining share; ties go to the first window by name.
export function tightest(windows){
 if(!windows||!windows.length)return null;
 return [...windows].sort((a,b)=>a.remaining_percent-b.remaining_percent||(a.window<b.window?-1:a.window>b.window?1:0))[0];
}

const fmt=n=>String(Math.round(n*100)/100);

// The guard decision for one check (request receipt or a dispatch).
//   reading  the host's usage reading, or null when the host gives none
//   setting  the raw usage_guard object from the setting file (defaults fill the gaps)
//   state    this pause's state from the previous check: {paused, scheduled, resume_offered}
//   request  {source, continue_anyway, schedule_yes, long_task, resume_point}
//   host     {scheduler: false} when the host offers no scheduler
// Returns the decision, what to say, what to record in the setting and the next state.
// `record` lists usage_guard keys to write (null removes the key); nothing is written here.
export function decide({reading=null,setting,state={},request={},host={}}={}){
 const {setting:s,errors:settingErrors}=resolveUsageGuard(setting);
 const {windows,errors}=normalizeReading(reading);
 if(errors.length)throw TypeError('Invalid usage reading: '+errors.join('; '));
 const source=request.source??'user';
 if(!SOURCES.includes(source))throw TypeError('Invalid request source: '+source);
 const fromUser=source==='user';
 const notes=[...settingErrors.map(e=>`The setting value ${e.split(':')[0]} could not be read; the default applies.`)];
 const record={};
 // No reading: say so once, record it, never estimate and never claim the guard is active.
 if(!windows){
  const said=s.usage==='unobserved';
  if(!said)record.usage='unobserved';
  return {decision:'unobserved',active:false,pause:false,dispatch:true,tightest:null,threshold_percent:s.threshold_percent,
   say:said?null:UNOBSERVED_NOTE,schedule_resume:'none',offer_configuration:false,continued_at_user_request:false,
   record,state:{paused:false,scheduled:false,resume_offered:false},notes};
 }
 // A later reading clears the unobserved note.
 if(s.usage==='unobserved')record.usage=null;
 const t=tightest(windows),below=t.remaining_percent<=s.threshold_percent;
 const base={active:true,tightest:t,threshold_percent:s.threshold_percent,below_threshold:below};
 // The configuration is offered once, at the first pause or the first long task, and the
 // offer is recorded as `configured: true` so it never comes again unasked.
 const offer=!s.configured&&(below||request.long_task===true);
 if(offer)record.configured=true;
 if(!below){
  return {decision:'run',...base,pause:false,dispatch:true,say:null,schedule_resume:'none',offer_configuration:offer,
   continued_at_user_request:false,record,state:{paused:false,scheduled:false,resume_offered:false},notes};
 }
 // Continue anyway: only the user's own explicit words lift the pause, for this one request.
 // The next state stays paused, so the guard re-arms and the next request is checked again.
 if(request.continue_anyway===true&&fromUser){
  return {decision:'run',...base,pause:false,dispatch:true,continued_at_user_request:true,
   say:`Continuing below the usage threshold (${fmt(t.remaining_percent)}% remaining in the ${t.window} window, threshold ${s.threshold_percent}%) at your request, for this request only; the guard re-arms right after it.`,
   schedule_resume:'none',offer_configuration:offer,record,
   state:{paused:true,scheduled:state.scheduled===true,resume_offered:state.resume_offered===true},notes};
 }
 if(request.continue_anyway===true)notes.push(`A "continue anyway" from a ${source} lifts nothing; only the user's own words lift the pause.`);
 // Pause: no new work, no dispatch, delegates checkpointed, resume state written.
 let schedule='offer';
 const wanted=s.resume==='scheduled'||(request.schedule_yes===true&&fromUser);
 if(state.scheduled===true)schedule='none';
 else if(host.scheduler===false){schedule='none';notes.push(NO_SCHEDULER_NOTE);}
 else if(wanted)schedule='schedule-once';
 else if(state.resume_offered===true)schedule='none';
 const resumePoint=typeof request.resume_point==='string'&&request.resume_point.trim()?request.resume_point.trim():'…';
 return {decision:'pause',...base,pause:true,dispatch:false,continued_at_user_request:false,
  say:`paused at ${fmt(t.remaining_percent)}% remaining; resume point: ${resumePoint}`,
  delegates:{instruction:CHECKPOINT_INSTRUCTION},
  resume_state:{fields:[...RESUME_POINT_FIELDS]},
  schedule_resume:schedule,offer_configuration:offer,record,
  state:{paused:true,scheduled:state.scheduled===true||schedule==='schedule-once',resume_offered:state.resume_offered===true||schedule==='offer'},notes};
}

// --- The setting file -------------------------------------------------------------

// Reads the setting file. An unreadable file is reported and the defaults apply.
export function readUsageSetting(root){
 let file;
 try{file=readPath(root,USAGE_SETTINGS);}catch(error){return {present:false,...resolveUsageGuard(undefined),error:error.message};}
 if(!stat(file))return {present:false,...resolveUsageGuard(undefined)};
 let value;
 try{value=JSON.parse(fs.readFileSync(file,'utf8'));}catch{return {present:true,...resolveUsageGuard(undefined),error:'the setting file is not valid JSON'};}
 if(!isObject(value))return {present:true,...resolveUsageGuard(undefined),error:'the setting file is not a JSON object'};
 return {present:true,value,...resolveUsageGuard(value.usage_guard)};
}

// The threshold for the line at the start of `conduct`: the number that applies, and whether it is the default.
export function usageAtStart(root){
 const {setting,defaults}=readUsageSetting(root);
 return {percent:setting.threshold_percent,isDefault:defaults.includes('threshold_percent')};
}

// The setting as shown to the user: {setting, defaults} plus any note.
export function showUsageGuard(root){
 const r=readUsageSetting(root);
 const notes=[...(r.error?[`The setting ${USAGE_SETTINGS} could not be read (${r.error}); the defaults apply.`]:[]),...r.errors.map(e=>`${e.split(':')[0]} could not be read; the default applies.`)];
 return {setting:r.setting,defaults:r.defaults,...(notes.length?{notes}:{})};
}

// Validates one user change: threshold_percent or resume.
export function validateChange(key,value){
 if(key==='threshold_percent'){
  const n=typeof value==='string'&&/^\d+$/.test(value)?Number(value):value;
  return validThreshold(n)?{value:n}:{error:`threshold_percent: a whole number from 1 to 99, not ${JSON.stringify(value)}`};
 }
 if(key==='resume')return RESUME_VALUES.includes(value)?{value}:{error:`resume: offer or scheduled, not ${JSON.stringify(value)}`};
 return {error:`unknown setting ${JSON.stringify(key)}: threshold_percent or resume`};
}

// Writes usage_guard keys (null removes one). Every other key of the file, `mode`
// included, is kept as it is. A file that cannot be read is never overwritten.
export function writeUsageGuard(root,patch){
 const r=readUsageSetting(root);
 if(r.error&&r.present)return {ok:false,errors:[`${USAGE_SETTINGS} could not be read (${r.error}); nothing was written`],written:[]};
 const value=r.present?r.value:{};
 const current=isObject(value.usage_guard)?value.usage_guard:{};
 const next={...current};
 for(const [k,v] of Object.entries(patch)){if(v===null)delete next[k];else next[k]=v;}
 value.usage_guard=next;
 const file=output(root,USAGE_SETTINGS,USER_SETTING);
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
 return {ok:true,written:[USAGE_SETTINGS]};
}

// A change the user asks for in the active chat. A delegate, a child Gardener or a question
// card can never change the setting. All changes are validated before anything is written.
export function configureUsageGuard(root,{set={},configured=false}={},{source='user'}={}){
 if(source!=='user')return {ok:false,refused:'source',errors:[`only the user changes the usage-guard setting; a request from a ${source} is refused`],written:[]};
 const patch={},errors=[];
 for(const [k,v] of Object.entries(set)){const c=validateChange(k,v);if(c.error)errors.push(c.error);else patch[k]=c.value;}
 if(configured)patch.configured=true;
 if(!Object.keys(patch).length&&!errors.length)errors.push('nothing to change: --set threshold_percent=<n>, --set resume=offer|scheduled or --configured');
 if(errors.length)return {ok:false,errors,written:[]};
 const w=writeUsageGuard(root,patch);
 if(!w.ok)return w;
 return {ok:true,...showUsageGuard(root),written:w.written};
}

// The CLI check: the decision for this reading, and the setting note it records.
export function checkUsage(root,reading,{host}={}){
 const r=readUsageSetting(root);
 const d=decide({reading,setting:r.present&&!r.error?r.value.usage_guard:undefined,host});
 let written=[];
 const usagePatch='usage' in d.record?{usage:d.record.usage}:null;
 if(usagePatch&&!(r.error&&r.present))written=writeUsageGuard(root,usagePatch).written;
 if(d.decision==='unobserved')return {usage:'unobserved',pause:false,active:false,...(written.length?{written}:{})};
 return {tightest:d.tightest,threshold_percent:d.threshold_percent,pause:d.pause,...(written.length?{written}:{})};
}

// Parses `--remaining <window>=<percent>` values from argv.
export function parseRemaining(values){
 const reading={},errors=[];
 for(const v of values){
  const m=/^([a-z][a-z0-9_-]*)=(\d+(?:\.\d+)?)$/.exec(String(v));
  if(!m){errors.push(`--remaining ${JSON.stringify(v)}: <window>=<percent>`);continue;}
  if(m[1] in reading){errors.push(`--remaining: repeated window ${m[1]}`);continue;}
  const p=Number(m[2]);
  if(p>100){errors.push(`--remaining ${m[1]}: a percent from 0 to 100`);continue;}
  reading[m[1]]=p;
 }
 return {reading:Object.keys(reading).length?reading:null,errors};
}
