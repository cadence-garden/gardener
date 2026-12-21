// /plant mode choice: Initialize or Health check from observed
// project state only. Read-only: it never installs, writes or guesses a mode.
import {knownRoleIds} from './role.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {projectRoot} from './files.mjs';
import {projectMode,integrityError} from './plant-package.mjs';
import {START} from './entry.mjs';
import {installedPlant} from './project.mjs';

function read(file){
 try{return {text:fs.readFileSync(file,'utf8')};}
 catch(error){return error.code==='ENOENT'?{absent:true}:{error:error.code||error.message};}
}
function json(file,label,gaps){
 const r=read(file);if(r.absent)return null;
 if(r.error){gaps.push(`${label} is unreadable (${r.error}).`);return undefined;}
 try{return JSON.parse(r.text);}catch{gaps.push(`${label} is not valid JSON.`);return undefined;}
}
const versionOf=(root,name)=>{const r=read(path.join(root,'node_modules',...name.split('/'),'package.json'));if(r.absent)return null;try{return JSON.parse(r.text).version??null;}catch{return undefined;}};

export function plantState({project}={}){
 const root=projectRoot(project),gaps=[];
 let mode;try{mode=projectMode(root);}catch(error){gaps.push('Project mode cannot be determined: '+error.message);}
 const entryFile=mode?.entryFile||'AGENTS.md',entryRead=read(path.join(root,...entryFile.split('/')));
 const entry=entryRead.absent?'absent':entryRead.error?'unreadable':entryRead.text.includes(START)?'present':'absent';
 if(entryRead.error)gaps.push(`${entryFile} is unreadable (${entryRead.error}).`);
 const pkg=json(path.join(root,'package.json'),'package.json',gaps);
 if(pkg===null)gaps.push('package.json is missing; declared dependencies are unknown.');
 const lock=json(path.join(root,'package-lock.json'),'package-lock.json',gaps);
 const declared=pkg?{...(pkg.dependencies||{}),...(pkg.devDependencies||{})}:{};
 const dependencies=Object.entries(declared).map(([name,spec])=>{
  const installed=versionOf(root,name),locked=lock?.packages?.[`node_modules/${name}`]?.version??null;
  if(installed===undefined)gaps.push(`Installed ${name} has an unreadable package.json.`);
  return {name,declared:spec,installed:installed??null,locked};
 });
 const installed=dependencies.filter(d=>d.installed),evidence={project:root,entryFile,entry,lockfile:lock?'present':lock===null?'absent':'unreadable',dependencies};
 const result=(selected,extra={})=>({ok:selected!=='gap',mode:selected,evidence,...extra,readOnly:true,writes:[]});
 if(gaps.length)return result('gap',{gaps,next:'Report the missing evidence. No mode is guessed and nothing is installed.'});
 if(entry==='absent'||!installed.length){
  // An interrupted Initialize leaves partial effects: reconcile them, never retry blindly.
  const partial=[...installed.map(d=>`${d.name}@${d.installed} installed`),...(lock?['package-lock.json written']:[]),...(entry==='present'?[`${entryFile} Gardener entry present`]:[])];
  return result('initialize',{...(partial.length?{reconcile:partial}:{}),...(entryRead.absent&&entryFile==='AGENTS.md'?{prerequisite:'The project needs its own AGENTS.md before bootstrap; create it only with the user.'}:{}),next:partial.length?(lock?'Reconcile first: confirm, then npm ci --ignore-scripts against the lockfile; then bootstrap and read back.':'Reconcile first: report the partially installed packages and ask before reinstalling.'):'Apply the consumer-operation check and get explicit confirmation before npm install --ignore-scripts; then bootstrap and read back.'});
 }
 const missing=dependencies.filter(d=>!d.installed).map(d=>d.name);
 if(!lock)return result('gap',{gaps:['package-lock.json is missing; installed versions cannot be matched to the lockfile.'],next:'Report the gap. No mode is guessed and nothing is installed.'});
 const drift=dependencies.filter(d=>d.installed&&d.installed!==d.locked).map(d=>`${d.name}: installed ${d.installed}, lockfile ${d.locked??'none'}`);
 if(missing.length||drift.length)return result('gap',{gaps:[...missing.map(n=>`${n} is declared but not installed.`),...drift],next:'Report the partial setup and reconcile it before choosing a mode.'});
 return result('health-check',{next:'Read-only: bootstrap --check, doctor, plant-state --drift and updates --check against the installed Terraforming. Change only what the user selects.'});
}

// Drift: the project's linked skills and maps against what the installed Plant
// declares (capability catalog, manifest context maps); `## Skills` / `## Maps`
// sections in its TERRAFORMING.md are an extra source when present. Read-only.
const readJsonQuiet=file=>{try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}};
const SKILL_DIRS=['.agents/skills','.claude/skills'];
const linksOf=text=>[...String(text).matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)].map(m=>m[1]).filter(l=>!/^[a-z][a-z0-9+.-]*:/i.test(l));
const codesOf=text=>[...String(text).matchAll(/`([^`\n]+)`/g)].map(m=>m[1].trim());
function sections(text){
 const out=[];let current=null;
 for(const line of String(text).replace(/\r\n/g,'\n').split('\n')){
  const h=/^(#{1,6})\s+(.*)$/.exec(line);
  if(h){current={title:h[2].trim(),body:[]};out.push(current);continue;}
  if(current)current.body.push(line);
 }
 return out.map(s=>({title:s.title,body:s.body.join('\n')}));
}
export function terraformingDeclarations(text){
 const all=sections(text),skillSections=all.filter(s=>/\bskills?\b/i.test(s.title)),mapSections=all.filter(s=>/\bmaps?\b/i.test(s.title));
 const skills=new Set(),maps=new Set();
 for(const s of skillSections){
  for(const l of linksOf(s.body)){const m=/(?:^|\/)([a-z0-9][a-z0-9-]*)\/SKILL\.md$/i.exec(l);if(m)skills.add(m[1]);}
  for(const c of codesOf(s.body))if(/^[a-z][a-z0-9-]*$/.test(c))skills.add(c);
 }
 for(const s of mapSections)for(const c of [...codesOf(s.body),...linksOf(s.body)])if(/^[A-Za-z0-9._][A-Za-z0-9._/-]*\.(?:md|json|ya?ml)$/.test(c)&&!c.startsWith('..'))maps.add(c.replace(/^\.\//,''));
 return {skills:[...skills].sort(),maps:[...maps].sort(),declaresSkills:skillSections.length>0,declaresMaps:mapSections.length>0};
}
function linkedSkills(root){
 const found=[];
 for(const dir of SKILL_DIRS){
  let entries=[];try{entries=fs.readdirSync(path.join(root,...dir.split('/')),{withFileTypes:true});}catch{continue;}
  for(const e of entries){
   if(!e.isDirectory())continue;const rel=`${dir}/${e.name}/SKILL.md`,file=path.join(root,...rel.split('/'));
   let text;try{text=fs.readFileSync(file,'utf8');}catch{continue;}
   found.push({id:e.name,entry:rel,links:linksOf(text).map(l=>{const target=path.resolve(path.dirname(file),l);return {link:l,target,exists:fs.existsSync(target)};})});
  }
 }
 return found;
}
export function plantDrift({project}={}){
 const root=projectRoot(project);
 let installed;try{installed=installedPlant(root);}catch(error){
  // A damaged install (including a missing packaged map) is the integrity gap naming each file.
  if(Array.isArray(error.problems))return {ok:false,status:'gap',gaps:[integrityError('Installed Plant integrity failed; drift was not checked.',{problems:error.problems}).message],problems:error.problems,readOnly:true,writes:[]};
  return {ok:false,status:'gap',gaps:[error.message],readOnly:true,writes:[]};
 }
 const {plant,terraforming}=installed,extra=terraformingDeclarations(fs.readFileSync(terraforming,'utf8'));
 const revision={plant:`${plant.name}@${plant.version}`,terraforming:path.relative(root,terraforming).split(path.sep).join('/')};
 const rel=file=>path.relative(root,file).split(path.sep).join('/'),notes=[];
 // Primary source: what the installed Plant itself declares. Its capability catalog
 // (ids and SKILL.md entries) and the role context maps in its package manifest.
 const capabilities=typeof plant.capabilities==='function'?plant.capabilities():[];
 if(typeof plant.capabilities!=='function')notes.push('The installed Plant exposes no capability catalog.');
 const catalog=new Map(capabilities.map(c=>[c.id,{id:c.id,public:Boolean(c.public),entry:c.entry,absolute:c.entry?plant.resource(c.entry):null}]));
 const manifest=typeof plant.manifest==='function'?plant.manifest():{};
 // Package maps ship inside the Plant: integrity already proved them present, and a
 // missing one is a damaged install (the integrity gap above), never drift. Only maps
 // the Plant requires in the consumer can be missing here.
 const packageMaps=(manifest.roles||[]).filter(r=>typeof r?.contextual?.contextMap==='string').map(r=>({source:'manifest',scope:'package',role:r.id,path:r.contextual.contextMap}));
 const consumerMaps=[...(Array.isArray(manifest.consumerMaps)?manifest.consumerMaps.filter(p=>typeof p==='string').map(p=>({source:'manifest',path:p})):[]),
  ...extra.maps.map(p=>({source:'terraforming',path:p}))].map(m=>({...m,scope:'consumer',absolute:path.join(root,...m.path.split('/'))}));
 if(!consumerMaps.length)notes.push('The installed Plant declares no maps required in the consumer; missingMaps is empty by definition.');
 const maps=[...packageMaps,...consumerMaps];
 const inPlant=target=>!path.relative(plant.root||path.dirname(terraforming),target).startsWith('..');
 const linked=linkedSkills(root),ids=new Set(linked.map(s=>s.id)),stale=[];
 for(const s of linked){
  for(const l of s.links.filter(l=>!l.exists))stale.push({entry:s.entry,link:l.link,problem:'link target missing'});
  const plantLinks=s.links.filter(l=>l.exists&&inPlant(l.target)),known=catalog.get(s.id);
  if(plantLinks.length&&!known&&!extra.skills.includes(s.id))stale.push({entry:s.entry,problem:'skill is not in the installed Plant catalog'});
  if(known?.absolute)for(const l of plantLinks)if(/SKILL\.md$/.test(l.link)&&path.resolve(l.target)!==path.resolve(known.absolute))stale.push({entry:s.entry,link:l.link,problem:`installed entry is ${rel(known.absolute)}`});
 }
 const known=knownRoleIds(root,plant);
 for(const a of Array.isArray(readJsonQuiet(path.join(root,'package.json'))?.cadence?.projectAdditions)?readJsonQuiet(path.join(root,'package.json')).cadence.projectAdditions:[])
  if(a?.roleId&&!known.has(a.roleId))stale.push({entry:'package.json cadence.projectAdditions',link:a.path,problem:`role ${a.roleId} is not in this garden`});
 // New skills are proposed only where the project already links host skill entries:
 // linking itself is an explicit adapter opt-in, never implied by the catalog.
 const offered=[...[...catalog.values()].filter(c=>c.public).map(c=>c.id),...extra.skills];
 const newSkills=linked.length?[...new Set(offered)].filter(id=>!ids.has(id)).sort():[];
 if(!linked.length&&offered.length)notes.push('The project links no host skill entries (adapters not opted in); new skills to link are not proposed.');
 const missingMaps=consumerMaps.filter(m=>!fs.existsSync(m.absolute)).map(({absolute,...m})=>m);
 const drift=stale.length+newSkills.length+missingMaps.length>0;
 return {ok:true,status:drift?'drift':'no-drift',revision,
  declared:{skills:[...catalog.values()].filter(c=>c.public).map(c=>({id:c.id,entry:c.entry})),maps:maps.map(({absolute,...m})=>m),terraforming:extra},
  linkedSkills:linked.map(s=>s.entry),stale,missingMaps,newSkills,...(notes.length?{notes}:{}),readOnly:true,writes:[]};
}
