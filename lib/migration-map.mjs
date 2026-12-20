// Upgrade migration maps. Any installed package may declare
// `"cadence": {"migrationMap": "<relative JSON path>"}` in its package.json. After an
// upgrade (or on demand) the Gardener reads the maps whose `from`/`to` ranges match the
// version move, scans the consumer's own rule and knowledge files for retired ids and
// returns an exact per-file, per-line plan. Nothing is written until the saved plan is
// explicitly approved by id; apply re-verifies each file and reads it back.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import semver from 'semver';
import {output,readPath,stat} from './files.mjs';

const BASE='.local/gardener/migrations';
const KINDS=new Set(['flow','skill','role']);
const ID=/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const TEXT=new Set(['.md','.mdx','.txt','.yaml','.yml','.json']);
// Consumer-authored rule and knowledge locations.
export const MIGRATION_SCAN=Object.freeze(['AGENTS.md','CLAUDE.md','docs/project-knowledge','.cadence','.claude/skills']);
const SKIP_DIRS=new Set(['node_modules','.git','.local']);
// Records are history and are never rewritten. The rule is declared, not coded: the
// package ships migration-records.json, and a garden may add rules (never remove them) in
// .cadence/migration-records.json with the same keys.
// - globs: anywhere in the project (.local/**, the work plan, .cadence/local/** sprint
//   records, ADR directories);
// - under the roots (.cadence/, .local/): record file extensions; a path segment naming
//   evidence, history, a journal, a run, a receipt, telemetry, a log, a trace, a lock, a
//   callback, a checkpoint or a snapshot; a directory segment naming a preimage, a stage,
//   a review or a temp copy; and any directory whose name carries a YYYY-MM-DD date.
export const RECORD_RULES_FILE='migration-records.json';
export const GARDEN_RECORD_RULES='.cadence/migration-records.json';
const RULE_KEYS=new Set(['schema','description','globs','roots','extensions','segments','directorySegments','datedDirectories']);
const DATED=/(?:^|\D)\d{4}-\d{2}-\d{2}(?:\D|$)/;
export const DEFAULT_RECORD_RULES=Object.freeze(validateRecordRules(JSON.parse(fs.readFileSync(new URL('../'+RECORD_RULES_FILE,import.meta.url),'utf8')),RECORD_RULES_FILE));

function validateRecordRules(rules,source){
 const fail=reason=>{throw Error(`Record rules in ${source} are invalid: ${reason}. Nothing is planned until they are fixed.`);};
 if(!rules||typeof rules!=='object'||Array.isArray(rules))fail('not a JSON object');
 if(rules.schema!==1)fail('schema must be 1');
 for(const key of Object.keys(rules))if(!RULE_KEYS.has(key))fail(`unknown key ${key}`);
 const list=key=>{const v=rules[key]??[];if(!Array.isArray(v)||v.length>200||v.some(s=>typeof s!=='string'||!s||s.length>200))fail(`${key} must be a list of short strings`);return v;};
 const segments=[...list('segments'),...list('directorySegments')];
 if(segments.some(s=>!/^[a-z0-9]+$/i.test(s)))fail('segments are single words');
 if(list('extensions').some(e=>!/^\.[a-z0-9]+$/i.test(e)))fail('extensions look like .log');
 if(list('roots').some(r=>!/^\.?[A-Za-z0-9_-]+\/$/.test(r)))fail('roots are top-level directories ending in /');
 if(list('globs').some(g=>g.startsWith('/')||g.split('/').includes('..')))fail('globs are project-relative');
 if(rules.datedDirectories!==undefined&&typeof rules.datedDirectories!=='boolean')fail('datedDirectories must be boolean');
 return {globs:list('globs'),roots:list('roots'),extensions:list('extensions').map(e=>e.toLowerCase()),segments:list('segments'),
  directorySegments:list('directorySegments'),datedDirectories:rules.datedDirectories===true};
}

// Package defaults plus the garden's additions. A garden file can only add rules.
export function recordRules(root){
 let garden;
 try{garden=fs.readFileSync(output(root,GARDEN_RECORD_RULES),'utf8');}catch(error){if(error?.code==='ENOENT')return DEFAULT_RECORD_RULES;throw error;}
 let parsed;try{parsed=JSON.parse(garden);}catch{throw Error(`Record rules in ${GARDEN_RECORD_RULES} are not JSON. Nothing is planned until they are fixed.`);}
 const extra=validateRecordRules(parsed,GARDEN_RECORD_RULES),d=DEFAULT_RECORD_RULES,merge=key=>[...new Set([...d[key],...extra[key]])];
 return {globs:merge('globs'),roots:merge('roots'),extensions:merge('extensions'),segments:merge('segments'),
  directorySegments:merge('directorySegments'),datedDirectories:d.datedDirectories||extra.datedDirectories,source:GARDEN_RECORD_RULES};
}

const globCache=new Map();
function globToRegExp(glob){
 if(globCache.has(glob))return globCache.get(glob);
 let out='',i=0;
 while(i<glob.length){
  const c=glob[i];
  if(glob.startsWith('**/',i)){out+='(?:.*/)?';i+=3;}
  else if(glob.startsWith('**',i)){out+='.*';i+=2;}
  else if(c==='*'){out+='[^/]*';i++;}
  else if(c==='?'){out+='[^/]';i++;}
  else if(c==='{'){const end=glob.indexOf('}',i);if(end<0){out+='\\{';i++;continue;}out+='(?:'+glob.slice(i+1,end).split(',').map(s=>s.replace(/[.+^$()|[\]\\]/g,'\\$&').replace(/\*/g,'[^/]*')).join('|')+')';i=end+1;}
  else{out+=c.replace(/[.+^$()|[\]\\{}]/g,'\\$&');i++;}
 }
 const re=new RegExp('^'+out+'$');globCache.set(glob,re);return re;
}
const wordRe=words=>words.length?new RegExp(`(?:^|[-_.])(?:${words.join('|')})(?:[-_.]|$)`,'i'):null;

// True when `relative` (a file or directory path) is a record under `rules`.
export function isRecord(relative,rules=DEFAULT_RECORD_RULES){
 if(rules.globs.some(g=>globToRegExp(g).test(relative)||globToRegExp(g).test(relative+'/')))return true;
 if(!rules.roots.some(root=>relative.startsWith(root)))return false;
 if(rules.extensions.includes(path.extname(relative).toLowerCase()))return true;
 const parts=relative.split('/').slice(1),dirs=parts.slice(0,-1),any=wordRe(rules.segments),dir=wordRe(rules.directorySegments);
 if(any&&parts.some(s=>any.test(s)))return true;
 // A path being visited may itself be a directory: its last segment counts as one.
 const asDirs=[...dirs,parts.at(-1)].filter(Boolean),isDirectory=s=>!path.extname(s)||s.startsWith('.');
 const candidates=asDirs.filter((s,i)=>i<dirs.length||isDirectory(s));
 if(dir&&candidates.some(s=>dir.test(s)))return true;
 return rules.datedDirectories&&candidates.some(s=>DATED.test(s));
}
export function describeRecordRules(rules){
 return `Records are never planned for edits: ${rules.globs.join(', ')}; under ${rules.roots.join(' and ')}: ${rules.extensions.join(' ')} files, `+
  `segments naming ${rules.segments.join('/')}, directories naming ${rules.directorySegments.join('/')}`+
  `${rules.datedDirectories?', and directories dated YYYY-MM-DD':''}. Rules: ${RECORD_RULES_FILE} (package)${rules.source?' + '+rules.source:''}.`;
}
// Records the Gardener or Plant write themselves; ids there follow the installed release.
const GENERATED_FILES=new Set(['.cadence/project-layer.json','.cadence/bootstrap.json']);
const GENERATOR_MARK=/<!--\s*generator:|^\s*#\s*generated by\b|"generator"\s*:/im;
const MAX_FILE=1024*1024,MAX_FILES=5000;
const sha=text=>crypto.createHash('sha256').update(text).digest('hex');
const clip=text=>text.length>240?text.slice(0,237)+'...':text;
const escape=text=>text.replace(/[.*+?^${}()|[\]\\/]/g,'\\$&');

function readJson(file,limit=MAX_FILE){
 const info=stat(file);
 if(!info?.isFile()||info.size>limit)throw Error('unreadable');
 return JSON.parse(fs.readFileSync(file,'utf8'));
}
function save(root,relative,value,{exclusive=false}={}){
 const file=output(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,JSON.stringify(value,null,1)+'\n',{flag:exclusive?'wx':'w',mode:0o600});
}

// Validates one declared map against the exact contract; returns the normalized map.
export function validateMap(map,packageName){
 const fail=reason=>{throw Error(`Migration map of ${packageName} is invalid: ${reason}.`);};
 if(!map||typeof map!=='object'||Array.isArray(map))fail('not a JSON object');
 if(map.schema!==1)fail('schema must be 1');
 if(map.package!==packageName)fail('package must name the declaring package');
 for(const key of ['from','to'])if(typeof map[key]!=='string'||!semver.validRange(map[key]))fail(`${key} must be a semver range`);
 if(!Array.isArray(map.entries)||map.entries.length>2000)fail('entries must be an array of at most 2000 items');
 const seen=new Set();
 const entries=map.entries.map((e,i)=>{
  if(!e||typeof e!=='object')fail(`entry ${i} is not an object`);
  if(typeof e.old!=='string'||!ID.test(e.old))fail(`entry ${i} old id`);
  if(seen.has(e.old))fail(`entry ${i} repeats ${e.old}`);seen.add(e.old);
  if(e.new!==null&&(typeof e.new!=='string'||!ID.test(e.new)))fail(`entry ${i} new must be an id or null`);
  if(!KINDS.has(e.kind))fail(`entry ${i} kind must be flow, skill or role`);
  if(e.removed!==undefined&&typeof e.removed!=='boolean')fail(`entry ${i} removed must be boolean`);
  for(const key of ['selection','note'])if(e[key]!==undefined&&(typeof e[key]!=='string'||e[key].length>1000))fail(`entry ${i} ${key} must be text`);
  if(e.prerequisites!==undefined&&(!Array.isArray(e.prerequisites)||e.prerequisites.some(p=>typeof p!=='string'||!p||p.length>400)))fail(`entry ${i} prerequisites must be text items`);
  return {old:e.old,new:e.new,kind:e.kind,removed:e.removed===true||e.new===null,
   ...(e.selection?{selection:e.selection}:{}),prerequisites:e.prerequisites||[],...(e.note?{note:e.note}:{})};
 });
 return {schema:1,package:map.package,from:map.from,to:map.to,entries};
}

function installedNames(root){
 const names=new Set();
 try{const m=readJson(output(root,'package.json'));for(const g of ['dependencies','devDependencies','optionalDependencies'])for(const n of Object.keys(m[g]||{}))names.add(n);}catch{}
 try{const lock=readJson(output(root,'package-lock.json'),16*MAX_FILE);for(const rel of Object.keys(lock.packages||{}))if(/^node_modules\/(?:@[^/]+\/)?[^/]+$/.test(rel))names.add(rel.slice('node_modules/'.length));}catch{}
 return [...names].filter(n=>/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(n)).sort();
}

// The previous versions from the most recent installed update receipt, if any.
export function lastUpgrade(root){
 let dir;try{dir=output(root,'.local/gardener/updates/applications');}catch{return {};}
 if(!stat(dir)?.isDirectory())return {};
 const receipts=fs.readdirSync(dir).filter(f=>f.endsWith('.json')).map(f=>{try{return readJson(path.join(dir,f));}catch{return null;}})
  .filter(r=>r?.state==='installed'&&r.installed_at&&Array.isArray(r.updates)).sort((a,b)=>a.installed_at<b.installed_at?1:-1);
 return Object.fromEntries((receipts[0]?.updates||[]).filter(u=>semver.valid(u.current)).map(u=>[u.name,u.current]));
}

// Maps of installed packages whose version moved from the map's `from` into its `to`.
// Without a known previous version, only `to` is checked and `from` is reported unknown.
export function applicableMaps(root,{from=lastUpgrade(root)}={}){
 const maps=[],problems=[];
 for(const name of installedNames(root)){
  let manifest;try{manifest=readJson(readPath(root,'node_modules/'+name+'/package.json'));}catch{continue;}
  const declared=manifest?.cadence?.migrationMap;
  if(declared===undefined)continue;
  try{
   if(typeof declared!=='string'||!declared.endsWith('.json')||path.isAbsolute(declared)||declared.split(/[\\/]/).includes('..'))throw Error(`Migration map path of ${name} must be a relative JSON path inside the package.`);
   const map=validateMap(readJson(readPath(root,'node_modules/'+name+'/'+declared)),name);
   const installed=manifest.version,previous=from[name]??null;
   if(!semver.valid(installed)||!semver.satisfies(installed,map.to,{includePrerelease:true}))continue;
   if(previous!==null&&(previous===installed||!semver.satisfies(previous,map.from,{includePrerelease:true})))continue;
   maps.push({...map,source:`node_modules/${name}/${declared}`,installed,previous:previous??'unknown'});
  }catch(error){problems.push({package:name,reason:error.message});}
 }
 return {maps,problems};
}

function scanFiles(root,rules=recordRules(root)){
 const files=[];
 let layerOutputs={};try{layerOutputs=readJson(output(root,'.cadence/project-layer.json')).outputs||{};}catch{}
 const visit=relative=>{
  if(files.length>=MAX_FILES)return;
  let absolute;try{absolute=output(root,relative);}catch{return;}
  if(isRecord(relative,rules))return;
  const info=stat(absolute);if(!info||info.isSymbolicLink())return;
  if(info.isDirectory()){for(const name of fs.readdirSync(absolute).sort())if(!SKIP_DIRS.has(name))visit(relative+'/'+name);return;}
  if(!info.isFile()||info.nlink!==1||info.size>MAX_FILE||!TEXT.has(path.extname(relative).toLowerCase()))return;
  if(GENERATED_FILES.has(relative)||Object.hasOwn(layerOutputs,relative))return;
  const content=fs.readFileSync(absolute,'utf8');
  if(GENERATOR_MARK.test(content.slice(0,2048)))return;
  files.push({relative,content});
 };
 for(const start of MIGRATION_SCAN)visit(start);
 return files;
}

// Builds and saves a reviewable plan; writes nothing to project files.
export function planMigration(root,{from,now=new Date()}={}){
 const rules=recordRules(root); // Fails closed: invalid garden record rules stop planning.
 const {maps,problems}=applicableMaps(root,from===undefined?{}:{from});
 const byOld=new Map();
 for(const map of maps)for(const entry of map.entries)if(entry.old!==entry.new&&!byOld.has(entry.old))byOld.set(entry.old,{...entry,package:map.package});
 const replacements=[],decisions=[],files=[];
 if(byOld.size){
  const ids=[...byOld.keys()].sort((a,b)=>b.length-a.length);
  const pattern=new RegExp(`(?<![A-Za-z0-9_-])(?:${ids.map(escape).join('|')})(?![A-Za-z0-9_-])`,'g');
  for(const file of scanFiles(root,rules)){
   const lines=file.content.split('\n'),changed=[];
   lines.forEach((line,index)=>{
    let after=line;
    for(const match of line.matchAll(pattern)){
     const entry=byOld.get(match[0]),at={file:file.relative,line:index+1,column:match.index+1,old:entry.old,kind:entry.kind,package:entry.package};
     if(entry.removed)decisions.push({...at,new:entry.new,removed:true,...(entry.selection?{selection:entry.selection}:{}),...(entry.note?{note:entry.note}:{}),text:clip(line.trim())});
     else replacements.push({...at,new:entry.new,...(entry.selection?{selection:entry.selection}:{})});
    }
    after=line.replace(pattern,id=>byOld.get(id).removed?id:byOld.get(id).new);
    if(after!==line)changed.push({line:index+1,before:clip(line.replace(/\r$/,'')),after:clip(after.replace(/\r$/,''))});
   });
   if(changed.length)files.push({file:file.relative,sha256:sha(file.content),lines:changed});
  }
 }
 const referenced=new Set([...replacements,...decisions].map(r=>r.old));
 const prerequisites=maps.flatMap(map=>map.entries.filter(e=>e.prerequisites.length).map(e=>({package:map.package,old:e.old,new:e.new,kind:e.kind,prerequisites:e.prerequisites,referenced:referenced.has(e.old)})));
 const plan={contract_version:1,state:files.length?'migration-plan':(decisions.length?'decisions-only':'nothing-to-migrate'),
  created_at:now.toISOString(),scanned:[...MIGRATION_SCAN],
  excludedRecords:describeRecordRules(rules),
  maps:maps.map(m=>({package:m.package,source:m.source,from:m.from,to:m.to,previous:m.previous,installed:m.installed,entries:m.entries.length})),
  files,replacements,decisions,prerequisites,...(problems.length?{problems}:{}),
  approval:files.length?'Nothing was written. Review the replacements, then approve this exact plan with `migrate --apply PLAN_ID`.':'No file change is planned.',
  decisionNote:decisions.length?'Removed ids have no replacement; a human decides how each reference changes. They are never edited automatically.':undefined};
 if(files.length){plan.plan_id=crypto.randomUUID();save(root,`${BASE}/${plan.plan_id}.json`,plan,{exclusive:true});}
 return plan;
}

// Applies an approved saved plan. Every file must still have its planned bytes; the
// whole approval is refused before any write when one differs. Each written file is
// read back and compared with the expected result.
export function applyMigration(root,planId,{files:only}={}){
 if(typeof planId!=='string'||!/^[0-9a-f-]{36}$/.test(planId))throw Error('Select the exact migration plan ID.');
 const plan=readJson(output(root,`${BASE}/${planId}.json`));
 if(plan.plan_id!==planId||plan.state!=='migration-plan')throw Error('Migration plan is not an applicable plan.');
 if(stat(output(root,`${BASE}/${planId}.applied.json`)))throw Error('Migration plan was already applied; request a fresh plan.');
 const selected=only?plan.files.filter(f=>only.includes(f.file)):plan.files;
 // A plan made under older or narrower record rules never writes a file that is a record now.
 const rules=recordRules(root),records=selected.filter(f=>isRecord(f.file,rules)).map(f=>f.file);
 if(records.length)throw Error(`Records are never edited: ${records.slice(0,5).join(", ")}${records.length>5?" …":""}. Nothing was written; request a fresh plan.`);
 if(only&&(selected.length!==only.length))throw Error('Selected files are not all part of the plan.');
 const byOld=new Map(plan.replacements.map(r=>[r.old,r.new]));
 const ids=[...byOld.keys()].sort((a,b)=>b.length-a.length);
 const pattern=new RegExp(`(?<![A-Za-z0-9_-])(?:${ids.map(escape).join('|')})(?![A-Za-z0-9_-])`,'g');
 const prepared=selected.map(entry=>{
  const absolute=output(root,entry.file),info=stat(absolute);
  if(!info?.isFile()||info.nlink!==1)throw Error(`${entry.file} is no longer an exclusively owned regular file; nothing was written.`);
  const content=fs.readFileSync(absolute,'utf8');
  if(sha(content)!==entry.sha256)throw Error(`${entry.file} changed after the plan; nothing was written. Request a fresh plan.`);
  const planned=new Set(entry.lines.map(l=>l.line));
  const next=content.split('\n').map((line,i)=>planned.has(i+1)?line.replace(pattern,id=>byOld.get(id)):line).join('\n');
  return {file:entry.file,absolute,next};
 });
 const written=[];
 for(const item of prepared){
  const temporary=item.absolute+'.'+crypto.randomUUID()+'.tmp';
  fs.writeFileSync(temporary,item.next,{flag:'wx'});fs.renameSync(temporary,item.absolute);
  const readBack=fs.readFileSync(item.absolute,'utf8');
  written.push({file:item.file,verified:readBack===item.next,sha256:sha(readBack)});
 }
 const receipt={state:written.every(w=>w.verified)?'applied':'apply-unverified',plan_id:planId,files:written,
  remainingDecisions:plan.decisions.length,prerequisites:plan.prerequisites};
 save(root,`${BASE}/${planId}.applied.json`,receipt,{exclusive:true});
 return receipt;
}
