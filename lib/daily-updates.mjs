// Project entry policy. Registry access uses npm's configured registry/auth; no credential reads.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import semver from 'semver';
import {output,readPath,stat} from './files.mjs';
import {planMigration} from './migration-map.mjs';

const PREFIX='@cadence-garden/',BASE='.local/gardener/updates';
const digest=value=>crypto.createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const stable=v=>Boolean(semver.valid(v)&&!semver.prerelease(v));
const safeName=name=>/^@cadence-garden\/[a-z0-9-]+$/.test(name);
function jsonFile(root,relative,optional=false){
 const file=readPath(root,relative),info=stat(file);
 if(!info&&optional)return null;
 if(!info?.isFile()||info.nlink!==1||info.size>8*1024*1024)throw Error('Project metadata is unavailable or unsafe.');
 return JSON.parse(fs.readFileSync(file,'utf8'));
}
function save(root,relative,value,{exclusive=false}={}){
 const file=output(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});
 if(exclusive){fs.writeFileSync(file,JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});return;}
 const temporary=file+'.'+crypto.randomUUID()+'.tmp';
 fs.writeFileSync(temporary,JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
 fs.renameSync(temporary,file);
}
export function localDay(now=new Date(),timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone){
 const parts=new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const get=kind=>parts.find(p=>p.type===kind).value;
 return {day:`${get('year')}-${get('month')}-${get('day')}`,timeZone};
}
// Direct Node entry also works on Windows without shell command construction.
const npmEntry=()=>[process.env.npm_execpath,path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')]
 .find(file=>typeof file==='string'&&file.endsWith('npm-cli.js')&&fs.existsSync(file));
// How long one check may wait for npm, whose start alone can take 5 to 7 seconds. The first answer of
// a chat waits for the daily check, so that one is short; a person who asks for a check waits longer.
export const DAILY_MS=12000,ASKED_MS=60000;
// One query for each package, all at the same time. The answer holds every release from the installed
// one on; the check then asks it for the compatible range and for newer majors, without npm.
function askTogether(root,inv,ms){
 const items=Object.values(inv.packages),calls=items.map(i=>['view',`${i.name}@>=${i.current}`,'--json','--fetch-retries=0',`--fetch-timeout=${ms-1000}`,'--global=false']);
 const result=spawnSync(process.execPath,[fileURLToPath(new URL('./npm-together.mjs',import.meta.url)),JSON.stringify({entry:npmEntry()??null,calls,ms})],
  {cwd:root,encoding:'utf8',timeout:ms+2000,maxBuffer:64*1024*1024,windowsHide:true,env:process.env});
 let answers=[];try{answers=JSON.parse(result.stdout);}catch{/* every package counts as not answered */}
 const rows=new Map(items.map((item,i)=>[item.name,answers[i]?.ok?answers[i].out:null]));
 return ([,spec])=>{
  const at=spec.lastIndexOf('@'),raw=rows.get(spec.slice(0,at));
  if(raw===null||raw===undefined)throw Error('Configured npm operation unavailable.');
  const found=(raw.trim()?records(JSON.parse(raw)):[]).filter(row=>!semver.valid(row?.version)||semver.satisfies(row.version,spec.slice(at+1)));
  return found.length?JSON.stringify(found):'';
 };
}
export function npmCommand(args,{cwd,timeout=4000}={}){
 args=[...args,'--global=false'];
 const entry=npmEntry();
 const result=spawnSync(entry?process.execPath:'npm',entry?[entry,...args]:args,
  {cwd,encoding:'utf8',timeout,maxBuffer:8*1024*1024,windowsHide:true,env:process.env});
 if(result.error||result.status!==0)throw Error('Configured npm operation unavailable.');
 return result.stdout;
}
function fingerprint(root){
 return digest(['package.json','package-lock.json'].map(relative=>{
  jsonFile(root,relative);return fs.readFileSync(output(root,relative),'utf8');
 }));
}
export function inventory(root){
 const manifest=jsonFile(root,'package.json'),lock=jsonFile(root,'package-lock.json');
 if(manifest.workspaces||stat(output(root,'npm-shrinkwrap.json')))throw Error('Workspace or shrinkwrap resolution needs a separately reviewed update plan.');
 if(!lock.packages)throw Error('A package lock with package metadata is required.');
 const direct={};
 for(const group of ['dependencies','devDependencies','optionalDependencies'])for(const [name,spec] of Object.entries(manifest[group]||{})){
  if(!name.startsWith(PREFIX))continue;
  if(!safeName(name)||!stable(spec)||direct[name])throw Error('Cadence dependencies require unambiguous stable exact pins.');
  direct[name]={group,spec};
 }
 const packages={};
 for(const [relative,item] of Object.entries(lock.packages)){
  const name=relative.split('node_modules/').at(-1);
  if(!name.startsWith(PREFIX))continue;
  if(!safeName(name)||relative!=='node_modules/'+name||!stable(item.version))throw Error('Cadence lock graph is ambiguous.');
  const installed=jsonFile(root,relative+'/package.json');
  if(installed.name!==name||installed.version!==item.version||(direct[name]&&direct[name].spec!==item.version))throw Error('Installed Cadence dependency differs from the lock or pin.');
  packages[name]={name,current:item.version,integrity:item.integrity,direct:direct[name]||null,installed};
 }
 if(Object.keys(direct).some(name=>!packages[name]))throw Error('A direct Cadence dependency is not installed.');
 if(!Object.keys(direct).length||Object.keys(packages).length>16)throw Error('No bounded Cadence dependency graph is available.');
 function checkOverrides(value,depth=0){
  for(const [name,selected] of Object.entries(value||{})){
   if(name.startsWith(PREFIX)&&(depth!==0||!packages[name]||selected!==packages[name].current))throw Error('Cadence override policy cannot be verified.');
   if(selected&&typeof selected==='object')checkOverrides(selected,depth+1);
  }
 }
 checkOverrides(manifest.overrides);
 return {manifest,packages,direct,fingerprint:fingerprint(root)};
}
function verifyApprovedLock(root,selection){
 const lock=jsonFile(root,'package-lock.json'),seen=new Set();
 if(!lock.packages)throw Error('Resolved lock has no package graph.');
 for(const [relative,item] of Object.entries(lock.packages)){
  const name=relative.split('node_modules/').at(-1);
  if(!name.startsWith(PREFIX))continue;
  const approved=selection[name];
  if(relative!=='node_modules/'+name||!approved||item.version!==approved.version||item.integrity!==approved.integrity)throw Error('Resolved lock differs from approved Cadence graph.');
  seen.add(name);
 }
 if(Object.keys(selection).some(name=>!seen.has(name)))throw Error('Resolved lock is missing an approved Cadence package.');
}
function nextBoundary(current){const v=semver.parse(current);return v.major?`${v.major+1}.0.0`:`0.${v.minor+1}.0`;}
function compatibilityRange(current){return `>=${current} <${nextBoundary(current)}`;}
const cadencePins=row=>Object.fromEntries(['dependencies','optionalDependencies','peerDependencies'].flatMap(key=>Object.entries(row[key]||{})).filter(([name])=>name.startsWith(PREFIX)));
function records(value){return Array.isArray(value)?value:[value];}
function notes(before,after){
 const changes=[];
 if(before.engines?.node!==after.engines?.node)changes.push(`Node requirement: ${after.engines.node}.`);
 for(const [name,range] of Object.entries(after.dependencies||{}))if(name.startsWith(PREFIX)&&before.dependencies?.[name]!==range)changes.push(`${name}: ${before.dependencies?.[name]??'new dependency'} → ${range}.`);
 const declared=after.cadence?.releaseNotes;
 if(typeof declared==='string'&&declared.trim())changes.unshift(declared.replace(/[\x00-\x1f]/g,' ').slice(0,400));
 if(!changes.length)changes.push('Release notes unavailable in registry metadata.');
 return changes.slice(0,4);
}
function validMetadata(row,name,nodeVersion){
 return row?.name===name&&stable(row.version)&&typeof row.engines?.node==='string'&&
  semver.validRange(row.engines.node)&&semver.satisfies(nodeVersion,row.engines.node)&&!row.deprecated&&
  typeof row.dist?.integrity==='string'&&/^sha(256|384|512)-[A-Za-z0-9+/=]+$/.test(row.dist.integrity);
}
function solve(inv,choices){
 const names=Object.keys(inv.packages),selected={};let attempts=0;
 function compatible(){
  for(const row of Object.values(selected))for(const [name,range] of ['dependencies','optionalDependencies','peerDependencies'].flatMap(key=>Object.entries(row[key]||{}))){
   if(!name.startsWith(PREFIX))continue;
   if(!choices[name]||!semver.validRange(range))return false;
   if(selected[name]&&!semver.satisfies(selected[name].version,range))return false;
  }
  return true;
 }
 function search(index){
  if(++attempts>2048)throw Error('Compatibility search exceeded its bounded budget.');
  if(index===names.length)return {...selected};
  const name=names[index];
  for(const row of choices[name]){selected[name]=row;if(compatible()){const found=search(index+1);if(found)return found;}}
  delete selected[name];return null;
 }
 const solution=search(0);
 if(!solution)throw Error('No verified compatible dependency graph.');
 const reachable=new Set(Object.keys(inv.direct)),pending=[...reachable];
 while(pending.length){const name=pending.pop();for(const dep of Object.keys({...solution[name].dependencies,...solution[name].optionalDependencies,...solution[name].peerDependencies})){
  if(dep.startsWith(PREFIX)&&!reachable.has(dep)){reachable.add(dep);pending.push(dep);}
 }}
 return Object.fromEntries(Object.entries(solution).filter(([name])=>reachable.has(name)));
}
// Newer stable releases outside the compatibility range (a new major, or a new minor
// for 0.x). They are reported as a separate notice and never mixed into the ordinary
// offer. The installable graph is solved over every current-or-newer release.
function majorCandidates(root,inv,choices,{runNpm,nodeVersion,deadline,now}){
 const notices=[],all={};let unavailable=false;
 for(const item of Object.values(inv.packages)){
  all[item.name]=[...(choices[item.name]||[])];
  try{
   const remaining=deadline-now();if(remaining<=0)throw Error('budget');
   const range='>='+nextBoundary(item.current);
   const raw=runNpm(['view',item.name+'@'+range,'--json','--fetch-retries=0',`--fetch-timeout=${Math.min(3500,remaining)}`],{cwd:root,timeout:Math.min(4000,remaining)});
   const rows=(raw.trim()?records(JSON.parse(raw)):[]).filter(row=>validMetadata(row,item.name,nodeVersion)&&semver.satisfies(row.version,range)).sort((a,b)=>semver.rcompare(a.version,b.version));
   all[item.name].push(...rows);
   if(rows.length){
    const latest=rows[0],pins=cadencePins(latest);
    notices.push({name:item.name,current:item.current,available:latest.version,direct:Boolean(item.direct),pins,
     newPackages:Object.keys(pins).filter(name=>!inv.packages[name]),changes:notes(item.installed,latest)});
   }
  }catch{unavailable=true;}
 }
 if(!notices.length)return {state:unavailable?'major-check-unavailable':'no-major-upgrade',notices:[]};
 for(const name of Object.keys(all)){
  if(!all[name].some(row=>row.version===inv.packages[name].current))all[name].push(inv.packages[name].installed.dist?inv.packages[name].installed:{...inv.packages[name].installed,dist:{integrity:inv.packages[name].integrity}});
  all[name].sort((a,b)=>semver.rcompare(a.version,b.version));
 }
 const result={state:'major-available',notices,...(unavailable?{partial:true}:{})};
 try{
  if(notices.some(n=>n.newPackages.length))throw Error('new packages');
  const selected=solve(inv,all);
  const updates=Object.entries(selected).filter(([name,row])=>semver.gt(row.version,inv.packages[name].current)).map(([name,row])=>({
   name,current:inv.packages[name].current,available:row.version,direct:Boolean(inv.packages[name].direct),integrity:row.dist.integrity,
   major:!semver.satisfies(row.version,compatibilityRange(inv.packages[name].current)),changes:notes(inv.packages[name].installed,row)}));
  if(!updates.some(u=>u.major))throw Error('no major graph');
  Object.assign(result,{installable:true,updates,selection:Object.fromEntries(Object.entries(selected).map(([name,row])=>[name,{version:row.version,integrity:row.dist.integrity}]))});
 }catch{Object.assign(result,{installable:false,updates:[],reason:'No verified compatible graph includes the newer release with the installed Cadence packages; it needs a separately reviewed update plan.'});}
 return result;
}
export const checkAsked=root=>checkCandidates(root,{waitMs:ASKED_MS});
export function checkCandidates(root,{waitMs=DAILY_MS,runNpm,nodeVersion=process.versions.node,now=()=>Date.now(),budgetMs=12000}={}){
 const inv=inventory(root);runNpm??=askTogether(root,inv,waitMs);
 const deadline=now()+budgetMs,choices={},problems=[];
 for(const item of Object.values(inv.packages)){
  try{
   const remaining=deadline-now();if(remaining<=0)throw Error('budget');
   const raw=runNpm(['view',item.name+'@'+compatibilityRange(item.current),'--json','--fetch-retries=0',`--fetch-timeout=${Math.min(3500,remaining)}`],{cwd:root,timeout:Math.min(4000,remaining)});
   const rows=records(JSON.parse(raw));
   if(rows.some(row=>row?.name!==item.name||!semver.valid(row.version)||(stable(row.version)&&(!row.engines?.node||!semver.validRange(row.engines.node)||!row.dist?.integrity))))throw Error('incomplete metadata');
   for(const row of rows.filter(row=>validMetadata(row,item.name,nodeVersion))){
    for(const [name,range] of ['dependencies','optionalDependencies','peerDependencies'].flatMap(key=>Object.entries(row[key]||{}))){
     if(name.startsWith(PREFIX)&&(!inv.packages[name]||!semver.validRange(range)))throw Error('incomplete Cadence graph');
    }
    for(const [name,range] of Object.entries(row.peerDependencies||{}))if(!name.startsWith(PREFIX)){
     if(!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(name)||!semver.validRange(range))throw Error('unsupported peer');
     const peer=jsonFile(root,'node_modules/'+name+'/package.json',row.peerDependenciesMeta?.[name]?.optional===true);
     if(peer&&(!stable(peer.version)||!semver.satisfies(peer.version,range)))throw Error('incompatible peer');
    }
   }
   choices[item.name]=rows.filter(row=>validMetadata(row,item.name,nodeVersion)&&semver.satisfies(row.version,compatibilityRange(item.current))).sort((a,b)=>semver.rcompare(a.version,b.version));
   if(!choices[item.name].length)throw Error('no compatible metadata');
  }catch{problems.push({package:item.name,reason:'Registry or compatibility evidence unavailable.'});}
 }
 const major=majorCandidates(root,inv,choices,{runNpm,nodeVersion,deadline:Math.max(deadline,now()+4000),now});
 if(problems.length)return {state:'check-unavailable',partial:true,problems,updates:[],fingerprint:inv.fingerprint,major};
 const selected=solve(inv,choices);
 if(fingerprint(root)!==inv.fingerprint)throw Error('Project dependencies changed during check.');
 const updates=Object.entries(selected).filter(([name,row])=>semver.gt(row.version,inv.packages[name].current)).map(([name,row])=>({
  name,current:inv.packages[name].current,available:row.version,direct:Boolean(inv.packages[name].direct),
  integrity:row.dist.integrity,changes:notes(inv.packages[name].installed,row)
 }));
 return {state:updates.length?'updates-available':'verified-no-compatible-update',partial:false,updates,
  fingerprint:inv.fingerprint,selection:Object.fromEntries(Object.entries(selected).map(([name,row])=>[name,{version:row.version,integrity:row.dist.integrity}])),
  major,
  compatibility:'Stable versions in the current major (current minor for 0.x), Node engines and the complete Cadence dependency/peer graph.',
  pinImpact:'Installation pins the full approved Cadence graph, including transitive dependencies, using exact package overrides.',
  restartImpact:'A running optional UI (not included) may need a manual restart after installation. No running service is stopped or restarted automatically.'};
}
const pinText=pins=>Object.keys(pins).length?' Pins '+Object.entries(pins).map(([name,range])=>`${name} ${range}`).join(', ')+'.':'';
export function majorText(major){
 if(major?.state!=='major-available')return null;
 return ['Major upgrade available (outside the checked compatibility range; approved separately from ordinary updates):',
  ...major.notices.map(n=>`${n.name}: ${n.current} → ${n.available}.${pinText(n.pins)}${n.newPackages.length?' Needs new packages: '+n.newPackages.join(', ')+'.':''}`),
  major.installable?'Install path: '+major.updates.map(u=>`${u.name} ${u.current} → ${u.available}`).join(', ')+'. After installation the declared migration maps are checked and a project rule migration plan is prepared for review.'
   :major.reason,
  major.installable?'Install this major upgrade? Nothing will be installed until you agree.':null].filter(Boolean).join('\n');
}
function compatibleText(result){
 if(result.state==='check-unavailable')return 'Cadence update check unavailable today. Current versions remain installed; update availability is unknown.';
 if(result.state==='verified-no-compatible-update')return 'No newer compatible stable Cadence update was found in the checked compatibility range.';
 return ['Cadence updates are available:',...result.updates.map(u=>`${u.name}: ${u.current} → ${u.available}. ${u.changes.join(' ')}`),
  result.pinImpact,result.restartImpact,'Install these updates? Nothing will be installed until you agree.'].filter(Boolean).join('\n');
}
export function offerText(result){
 if(result.state==='already-checked-today')return null;
 return [compatibleText(result),majorText(result.major)].filter(Boolean).join('\n\n');
}
export function checkDaily(root,{now=new Date(),timeZone,check=checkCandidates,force=false}={}){
 let calendar;
 try{
  calendar=localDay(now,timeZone);
  const key=digest(calendar),relative=`${BASE}/days/${key}.json`;
  if(!force){
   try{save(root,relative,{contract_version:1,...calendar,state:'check-unavailable',reason:'Check claimed; result not yet available.',checked_at:now.toISOString()},{exclusive:true});}
   catch(error){if(error.code!=='EEXIST')throw error;let previous=null;try{previous=jsonFile(root,relative);}catch{}
    return {state:'already-checked-today',...calendar,prompt:false,previous};}
  }
  let result;
  try{result=check(root);}catch{result={state:'check-unavailable',partial:true,updates:[],reason:'Registry or compatibility evidence unavailable.'};}
  result={contract_version:1,...calendar,...result,checked_at:now.toISOString(),prompt:result.state==='updates-available'||result.major?.state==='major-available'};
  if(result.prompt){result.offer_id=crypto.randomUUID();save(root,`${BASE}/offers/${result.offer_id}.json`,result,{exclusive:true});}
  result.message=offerText(result);
  save(root,relative,result);
  return result;
 }catch{return {state:'check-unavailable',...calendar,prompt:false,reason:'Daily check state unavailable; no installation attempted.'};}
}
function migrationStep(root,updates){
 try{return planMigration(root,{from:Object.fromEntries(updates.map(u=>[u.name,u.current]))});}
 catch(error){return {state:'migration-unavailable',reason:'Migration maps could not be checked: '+error.message};}
}
// Shared guided install: lock, exact overrides, lock-only resolve, integrity check,
// frozen npm ci, read-back; then the migration-map step (a plan, never applied here).
function install(root,offerId,offerFingerprint,{updates,selection,restartImpact},runNpm,kind){
 const lock=output(root,`${BASE}/apply.lock`),token=crypto.randomUUID(),record=`${BASE}/applications/${offerId}${kind==='major'?'.major':''}.json`;
 fs.writeFileSync(lock,token,{flag:'wx',mode:0o600});
 try{
  if(fingerprint(root)!==offerFingerprint)throw Error('Project changed before installation.');
  const inv=inventory(root),manifest=structuredClone(inv.manifest);
  for(const update of updates)if(inv.direct[update.name])manifest[inv.direct[update.name].group][update.name]=update.available;
  manifest.overrides={...manifest.overrides,...Object.fromEntries(Object.entries(selection).map(([name,target])=>[name,target.version]))};
  save(root,record,{state:'installing',kind,offer_id:offerId,selection},{exclusive:true});
  fs.writeFileSync(output(root,'package.json'),JSON.stringify(manifest,null,2)+'\n');
  try{
   // Resolve only the lock first. Exact overrides prevent npm choosing a newer
   // transitive version that the compatibility solver deliberately excluded.
   runNpm(['install','--package-lock-only','--package-lock=true','--ignore-scripts','--no-audit','--no-fund','--include=dev','--engine-strict'],{cwd:root,timeout:120000});
   verifyApprovedLock(root,selection);
   // npm ci consumes the verified frozen graph and integrity identities.
   runNpm(['ci','--ignore-scripts','--no-audit','--no-fund','--include=dev','--engine-strict'],{cwd:root,timeout:120000});
   const installed=inventory(root);
   for(const [name,target] of Object.entries(selection))if(installed.packages[name]?.current!==target.version||installed.packages[name]?.integrity!==target.integrity)throw Error('Installed version or integrity differs from approved candidate.');
   const receipt={state:'installed',kind,offer_id:offerId,installed_at:new Date().toISOString(),updates,restartImpact};
   save(root,record,receipt);
   return {...receipt,migration:migrationStep(root,updates)};
  }catch{
   const receipt={state:'installation-incomplete',kind,offer_id:offerId,reason:'Inspect package.json, lock and installed dependencies before retrying. No automatic rollback or service restart occurred.'};
   save(root,record,receipt);return receipt;
  }
 }finally{if(fs.readFileSync(lock,'utf8')===token)fs.unlinkSync(lock);}
}
function offerRecord(root,offerId){
 if(typeof offerId!=='string'||!/^[0-9a-f-]{36}$/.test(offerId))throw Error('Select the exact offered update ID.');
 return jsonFile(root,`${BASE}/offers/${offerId}.json`);
}
export function approveUpdate(root,offerId,{check=checkAsked,runNpm=npmCommand}={}){
 const offer=offerRecord(root,offerId);
 if(offer.state!=='updates-available'||offer.offer_id!==offerId||offer.fingerprint!==fingerprint(root))throw Error('Offer is stale; request a fresh check before approving.');
 const fresh=check(root);
 if(fresh.state!=='updates-available'||fresh.fingerprint!==offer.fingerprint||digest(fresh.selection)!==digest(offer.selection))throw Error('Registry candidates changed or cannot be revalidated; nothing installed.');
 return install(root,offerId,offer.fingerprint,fresh,runNpm,'compatible');
}
// Approval of the separate major-upgrade notice. Same revalidation and guided install.
export function approveMajorUpgrade(root,offerId,{check=checkAsked,runNpm=npmCommand}={}){
 const offer=offerRecord(root,offerId);
 if(offer.major?.state!=='major-available'||offer.offer_id!==offerId||offer.fingerprint!==fingerprint(root))throw Error('Major upgrade offer is stale; request a fresh check before approving.');
 if(!offer.major.installable)throw Error('This major upgrade has no verified installable graph; it needs a separately reviewed update plan.');
 const fresh=check(root);
 if(fresh.major?.state!=='major-available'||!fresh.major.installable||fresh.fingerprint!==offer.fingerprint||digest(fresh.major.selection)!==digest(offer.major.selection))throw Error('Registry candidates changed or cannot be revalidated; nothing installed.');
 return install(root,offerId,offer.fingerprint,{...fresh.major,restartImpact:fresh.restartImpact??offer.restartImpact},runNpm,'major');
}
