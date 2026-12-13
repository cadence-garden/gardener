// Gardener operating modes. The Gardener always works in one operating mode; the
// active mode is a garden setting. The only built-in mode, `accountable`, ships
// read-only in this package (bootstrap/modes/accountable.json) and is the default.
// Custom modes are the user's own and live in the garden's protected Gardener area,
// which package updates and migrations never overwrite:
//   .cadence/custom/gardener/settings.json      {"mode": "<id>", ...}
//   .cadence/custom/gardener/modes/<id>.json    one custom mode
// A custom mode either extends a built-in mode (`extends`, plus `add` and `override`
// by rule ID, resolved at load time so package updates flow in) or is a duplicate
// (a full copy in `rules`, which package updates never reach). A mode that does not
// resolve is never applied: `accountable` runs and the note names the mode and why.
// Reset switches the active mode back to `accountable`; no custom mode is ever deleted.
// Nothing here writes into the package: built-in modes are read-only inputs.
import fs from 'node:fs';
import path from 'node:path';
import {PACKAGE_ROOT,output,readPath,stat,USER_SETTING,BRIDGE_MOVE} from './files.mjs';

export const DEFAULT_MODE='accountable';
export const GARDENER_AREA='.cadence/custom/gardener';
export const SETTINGS=GARDENER_AREA+'/settings.json';
export const MODES_DIR=GARDENER_AREA+'/modes';
export const BUILT_IN_DIR=path.join(PACKAGE_ROOT,'bootstrap','modes');
export const MODE_SCHEMA='cadence-gardener-mode-v1';
const ID=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CUSTOM_KEYS=['schema','id','title','description','extends','rules','add','override'];
const isObject=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const text=v=>typeof v==='string'&&v.trim().length>0;

// Built-in modes, read from the installed package. `dir` is for tests only.
export function builtInModes(dir=BUILT_IN_DIR){
 const modes=new Map();
 for(const name of fs.readdirSync(dir).filter(f=>f.endsWith('.json')).sort()){
  const mode=JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
  if(!ID.test(mode.id||'')||mode.id+'.json'!==name||!Array.isArray(mode.rules)||!mode.rules.length)throw Error('Invalid built-in mode file: '+name);
  modes.set(mode.id,mode);
 }
 if(!modes.has(DEFAULT_MODE))throw Error('The built-in mode '+DEFAULT_MODE+' is missing from the installed package.');
 return modes;
}

function ruleErrors(list,field){
 const errors=[];
 if(!Array.isArray(list)||!list.length)return [`${field}: a non-empty list of {id, text}`];
 list.forEach((r,i)=>{
  if(!isObject(r)||Object.keys(r).some(k=>!['id','text'].includes(k)))errors.push(`${field}[${i}]: {id, text} only`);
  else{if(!ID.test(r.id||''))errors.push(`${field}[${i}].id: kebab-case rule ID`);if(!text(r.text))errors.push(`${field}[${i}].text: non-empty text`);}
 });
 return errors;
}

// Validates one custom mode against the built-in modes. Returns the list of problems.
export function validateMode(mode,builtIns=builtInModes(),{file}={}){
 if(!isObject(mode))return ['mode: a JSON object'];
 const errors=[];
 const unknown=Object.keys(mode).filter(k=>!CUSTOM_KEYS.includes(k));
 if(unknown.length)errors.push('unknown fields: '+unknown.join(', '));
 if(mode.schema!==undefined&&mode.schema!==MODE_SCHEMA)errors.push(`schema: expected ${MODE_SCHEMA}`);
 if(!ID.test(mode.id||''))errors.push('id: kebab-case mode ID');
 else if(builtIns.has(mode.id))errors.push(`id: ${mode.id} is a built-in mode and is read-only; create a custom mode that extends it`);
 if(file&&ID.test(mode.id||'')&&path.basename(file)!==mode.id+'.json')errors.push(`id: ${mode.id} does not match the file name ${path.basename(file)}`);
 if(mode.title!==undefined&&!text(mode.title))errors.push('title: non-empty text');
 if(mode.description!==undefined&&!text(mode.description))errors.push('description: non-empty text');
 if(mode.extends!==undefined){
  if(mode.rules!==undefined)errors.push('rules: an extending mode holds only add and override');
  if(mode.add===undefined&&mode.override===undefined)errors.push('add or override: an extending mode needs at least one');
  const parent=builtIns.get(mode.extends);
  if(!parent)errors.push(`extends: unknown mode ${JSON.stringify(mode.extends)}`);
  if(mode.add!==undefined)errors.push(...ruleErrors(mode.add,'add'));
  if(mode.override!==undefined)errors.push(...ruleErrors(mode.override,'override'));
  if(!errors.length){
   const own=new Set(parent.rules.map(r=>r.id)),seen=new Set();
   for(const r of mode.override||[]){if(!own.has(r.id))errors.push(`override: unknown rule ID ${r.id} in ${mode.extends}`);if(seen.has(r.id))errors.push(`override: repeated rule ID ${r.id}`);seen.add(r.id);}
   for(const r of mode.add||[]){if(own.has(r.id))errors.push(`add: rule ID ${r.id} already exists in ${mode.extends}; override it instead`);else if(seen.has(r.id))errors.push(`add: repeated rule ID ${r.id}`);seen.add(r.id);}
  }
 }else{
  if(mode.add!==undefined||mode.override!==undefined)errors.push('add and override: only an extending mode has them');
  if(mode.rules===undefined)errors.push('rules or extends: a custom mode either extends a built-in mode or holds a full copy of rules');
  else{
   const r=ruleErrors(mode.rules,'rules');errors.push(...r);
   if(!r.length){const seen=new Set();for(const x of mode.rules){if(seen.has(x.id))errors.push(`rules: repeated rule ID ${x.id}`);seen.add(x.id);}}
  }
 }
 return errors;
}

// Resolves a valid mode to its rules, each with its source.
function resolveValid(mode,builtIns){
 if(builtIns.has(mode.id)&&!mode.extends)return mode.rules.map(r=>({id:r.id,text:r.text,source:'built-in'}));
 if(mode.extends){
  const over=new Map((mode.override||[]).map(r=>[r.id,r.text]));
  return [...builtIns.get(mode.extends).rules.map(r=>over.has(r.id)?{id:r.id,text:over.get(r.id),source:'overridden'}:{id:r.id,text:r.text,source:'built-in'}),
   ...(mode.add||[]).map(r=>({id:r.id,text:r.text,source:'added'}))];
 }
 // A duplicate owns its rules; package updates never reach them.
 return mode.rules.map(r=>({id:r.id,text:r.text,source:'copied'}));
}

function readCustom(root,file){
 const rel=MODES_DIR+'/'+file;
 let mode;
 try{mode=JSON.parse(fs.readFileSync(readPath(root,rel),'utf8'));}
 catch(error){return {id:file.slice(0,-5),path:rel,errors:[error instanceof SyntaxError?'the file is not valid JSON':'the file is not readable: '+(error.code||error.message)]};}
 return {id:isObject(mode)&&typeof mode.id==='string'?mode.id:file.slice(0,-5),path:rel,mode};
}

// Every custom mode file in the garden, with its validation result.
export function customModes(root,builtIns=builtInModes()){
 let names=[];
 try{const dir=readPath(root,MODES_DIR);if(stat(dir)?.isDirectory())names=fs.readdirSync(dir).filter(f=>f.endsWith('.json')).sort();}catch{names=[];}
 return names.map(name=>{
  const c=readCustom(root,name);
  if(!c.errors)c.errors=validateMode(c.mode,builtIns,{file:name});
  return c;
 });
}

export function readSetting(root){
 let file;
 try{file=readPath(root,SETTINGS);}catch(error){return {present:false,mode:null,error:error.message};}
 if(!stat(file))return {present:false,mode:null};
 let value;
 try{value=JSON.parse(fs.readFileSync(file,'utf8'));}catch{return {present:true,mode:null,error:'the setting file is not valid JSON'};}
 if(!isObject(value))return {present:true,mode:null,error:'the setting file is not a JSON object',value:{}};
 // A file that holds other garden settings (for example usage_guard) but no mode runs the default.
 if(value.mode===undefined)return {present:true,mode:null,value};
 if(typeof value.mode!=='string'||!value.mode)return {present:true,mode:null,error:'the setting file names no mode',value};
 return {present:true,mode:value.mode,value};
}

function kindOf(c){return c.mode?.extends!==undefined?'extends':'duplicate';}

// Resolves one mode by ID: {ok, id, kind, rules} or {ok:false, id, reason}.
export function resolveMode(root,id,builtIns=builtInModes(),customs=customModes(root,builtIns)){
 if(builtIns.has(id)){const m=builtIns.get(id);return {ok:true,id,kind:'built-in',title:m.title,rules:resolveValid(m,builtIns)};}
 const c=customs.find(x=>x.id===id||x.path===`${MODES_DIR}/${id}.json`);
 if(!c)return {ok:false,id,reason:`mode ${id} is not available (no built-in mode and no file ${MODES_DIR}/${id}.json)`};
 if(c.errors.length)return {ok:false,id,reason:c.errors.join('; ')};
 return {ok:true,id,kind:kindOf(c),title:c.mode.title||id,rules:resolveValid(c.mode,builtIns)};
}

function available(builtIns,customs){
 return [...[...builtIns.keys()].map(id=>({id,kind:'built-in',valid:true})),
  ...customs.map(c=>({id:c.id,kind:c.mode&&!c.errors.some(e=>/not valid JSON|not readable/.test(e))?kindOf(c):'unreadable',valid:!c.errors.length,...(c.errors.length?{reason:c.errors.join('; ')}:{}),path:c.path}))];
}

// The active mode as it applies to this turn. An unresolvable selection falls back to
// `accountable` with a note; the setting is left as it is so the user can fix or reset.
export function showMode(root,{builtIns=builtInModes()}={}){
 const customs=customModes(root,builtIns),setting=readSetting(root);
 const selected=setting.mode??DEFAULT_MODE;
 const base={ok:true,setting:{path:SETTINGS,present:setting.present}};
 if(setting.error&&setting.present){
  const fb=resolveMode(root,DEFAULT_MODE,builtIns,customs);
  return {...base,active:DEFAULT_MODE,rules:fb.rules,available:available(builtIns,customs),fallback:true,note:`The operating-mode setting ${SETTINGS} could not be used (${setting.error}); running ${DEFAULT_MODE}. Fix the setting or reset to the default.`};
 }
 const r=resolveMode(root,selected,builtIns,customs);
 if(r.ok)return {...base,active:r.id,kind:r.kind,rules:r.rules,available:available(builtIns,customs)};
 const fb=resolveMode(root,DEFAULT_MODE,builtIns,customs);
 return {...base,active:DEFAULT_MODE,selected,rules:fb.rules,available:available(builtIns,customs),fallback:true,note:`Mode ${selected} does not resolve (${r.reason}); running ${DEFAULT_MODE}. Fix the mode or reset to the default.`};
}

export function listModes(root,{builtIns=builtInModes()}={}){
 const s=showMode(root,{builtIns});
 return {ok:true,active:s.active,...(s.fallback?{fallback:true,selected:s.selected,note:s.note}:{}),available:s.available};
}

function writeJson(root,rel,value){
 const file=output(root,rel,USER_SETTING);
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
 return rel;
}

const fail=(errors,extra={})=>({ok:false,errors,written:[],...extra});
const BUILT_IN_OFFER=id=>`${id} is a built-in mode and is read-only. Offer: create a custom mode that extends it (cadence-gardener mode create --extend --spec <mode.json>).`;

// Normalizes a create request. how: 'extend' | 'duplicate' | undefined (the spec decides).
function prepare(spec,how,builtIns){
 if(!isObject(spec))return {errors:['spec: a JSON object']};
 const mode={...spec};
 if(how==='extend'){
  if(mode.rules!==undefined)return {errors:['rules: --extend holds only add and override']};
  if(mode.extends===undefined)mode.extends=DEFAULT_MODE;
 }else if(how==='duplicate'){
  if(mode.extends!==undefined)return {errors:['extends: --duplicate makes a full copy and extends nothing']};
  const from=builtIns.get(DEFAULT_MODE);
  if(mode.rules===undefined){
   // A full copy of accountable; add and override edit the copy once, at creation.
   const over=new Map((mode.override||[]).map(r=>[r.id,r.text]));
   const own=new Set(from.rules.map(r=>r.id));
   const errors=[...(mode.override?ruleErrors(mode.override,'override'):[]),...(mode.add?ruleErrors(mode.add,'add'):[])];
   if(!errors.length){for(const r of mode.override||[])if(!own.has(r.id))errors.push(`override: unknown rule ID ${r.id} in ${DEFAULT_MODE}`);}
   if(errors.length)return {errors};
   mode.rules=[...from.rules.map(r=>({id:r.id,text:over.has(r.id)?over.get(r.id):r.text})),...(mode.add||[]).map(r=>({id:r.id,text:r.text}))];
   delete mode.add;delete mode.override;
  }
 }
 if(mode.schema===undefined)mode.schema=MODE_SCHEMA;
 return {mode};
}

function ordered(mode){
 const out={};
 for(const k of CUSTOM_KEYS)if(mode[k]!==undefined)out[k]=mode[k];
 return out;
}

export function createMode(root,spec,{how,builtIns=builtInModes()}={}){
 if(isObject(spec)&&builtIns.has(spec.id))return fail([BUILT_IN_OFFER(spec.id)],{refused:'built-in'});
 const {mode,errors}=prepare(spec,how,builtIns);
 if(errors)return fail(errors);
 const problems=validateMode(mode,builtIns);
 if(problems.length)return fail(problems);
 const rel=`${MODES_DIR}/${mode.id}.json`;
 if(stat(readPath(root,rel)))return fail([`mode ${mode.id} already exists at ${rel}; edit it instead`]);
 const saved=ordered(mode);
 writeJson(root,rel,saved);
 const r=resolveMode(root,mode.id,builtIns);
 return {ok:true,created:mode.id,kind:r.kind,way:r.kind==='extends'?'extends: '+mode.extends+' (package updates to it flow in)':'duplicate (a full copy; package updates do not reach it)',written:[rel],rules:r.rules};
}

export function editMode(root,spec,{builtIns=builtInModes()}={}){
 if(!isObject(spec))return fail(['spec: a JSON object']);
 if(builtIns.has(spec.id))return fail([BUILT_IN_OFFER(spec.id)],{refused:'built-in'});
 const rel=`${MODES_DIR}/${spec.id}.json`;
 if(!ID.test(spec.id||'')||!stat(readPath(root,rel)))return fail([`mode ${spec.id}: no custom mode file ${rel}; create it first`]);
 const mode={...spec};if(mode.schema===undefined)mode.schema=MODE_SCHEMA;
 const problems=validateMode(mode,builtIns);
 if(problems.length)return fail(problems);
 writeJson(root,rel,ordered(mode));
 const r=resolveMode(root,mode.id,builtIns);
 return {ok:true,edited:mode.id,kind:r.kind,written:[rel],rules:r.rules};
}

function writeSetting(root,id){
 const s=readSetting(root);
 const value={...(s.value&&isObject(s.value)?s.value:{}),mode:id};
 return writeJson(root,SETTINGS,value);
}

// Sets the active mode only when it resolves.
export function switchMode(root,id,{builtIns=builtInModes()}={}){
 if(typeof id!=='string'||!id)return fail(['mode: the ID of an available mode']);
 const r=resolveMode(root,id,builtIns);
 if(!r.ok)return fail([`mode ${id} is not activated: ${r.reason}`]);
 const written=writeSetting(root,id);
 return {ok:true,active:id,kind:r.kind,written:[written],rules:r.rules};
}

// Reset is a switch back to the default; custom modes are never touched.
export function resetMode(root){
 const written=writeSetting(root,DEFAULT_MODE);
 return {ok:true,active:DEFAULT_MODE,written:[written],kept:customModes(root).map(c=>c.path)};
}

// Garden with no setting (for example one moved by the bridge): record the default.
// The migration records the default mode only when the settings file is absent; it never
// changes an existing file.
export function createModeSettingIfAbsent(root){
 if(stat(readPath(root,SETTINGS)))return {written:false};
 const file=output(root,SETTINGS,BRIDGE_MOVE);
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,JSON.stringify({mode:DEFAULT_MODE},null,2)+'\n',{flag:'wx'});
 return {written:true,mode:DEFAULT_MODE};
}

export function ensureModeSetting(root){
 const s=readSetting(root);
 // An existing mode, or a setting that cannot be read, is left as it is; a file that
 // holds only other garden settings gets the default mode and keeps every other key.
 if(s.mode||s.error)return {written:false,mode:s.mode};
 writeSetting(root,DEFAULT_MODE);
 return {written:true,mode:DEFAULT_MODE,path:SETTINGS,note:`No operating mode was set; the garden now runs the default mode ${DEFAULT_MODE} (${SETTINGS}).`};
}
