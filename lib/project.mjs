import fs from 'node:fs';
import {projectMode,loadInstalledPlant,expectedPlantVersion,publishedBy,integrityError,PLANT_SOURCE_LAYER,NO_PLANT} from './plant-package.mjs';
import {planDefaultChat,planClaudeEntry} from './entry.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import {renderClaudeAdapters} from './claude-adapters.mjs';
import {installedExtensions} from './registry.mjs';
import {PACKAGE_ROOT,metadata,projectRoot,output,planFiles,applyFiles,stat,noLinks,inside} from './files.mjs';
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const link=(root,from,to)=>path.relative(path.dirname(path.join(root,from)),to).split(path.sep).join('/');
export function installedPlant(root,mode=projectMode(root)){
 const selected=mode.plant;
 if(!selected)throw new Error(NO_PLANT);
 let plant;try{plant=loadInstalledPlant(root,{mode,contained:false});}catch(error){throw new Error(mode.mode==='plant-source'?error.message:`Installed Plant is missing; install the pinned ${selected} dependency before bootstrap.`);}
 if(plant.name!==selected)throw new Error('Installed Plant identity does not match the declared package binding.');
 if(typeof plant.verify!=='function'||typeof plant.resource!=='function'||typeof plant.manifest!=='function')throw new Error('Installed Plant does not expose the required package API.');
 const integrity=plant.verify();if(!integrity.valid)throw integrityError('Installed Plant integrity failed; bootstrap wrote nothing.',integrity);
 const expected=expectedPlantVersion(root,mode,metadata);
 if(expected&&plant.version!==expected)throw new Error('Installed Plant version does not match the pinned project dependency.');
 const contract=plant.manifest().entrypoints?.terraforming;if(typeof contract!=='string')throw new Error('Plant manifest has no Terraforming entrypoint.');
 return {plant,terraforming:plant.resource(contract)};
}
const FRONT_DOOR='cadence-gardener-front-door-v1';
// Claude front door for a Plant source repository. The Plant renders front doors for
// consumers; here the Plant is the code under change, so the Gardener writes its own.
function gardenerFrontDoor(entryFile){
 const relative='.claude/skills/gardener/SKILL.md',skill='bootstrap/skills/gardener/SKILL.md';
 const description=/^description:\s*(.+)$/m.exec(fs.readFileSync(path.join(PACKAGE_ROOT,skill),'utf8'))?.[1]?.trim()||'Talk to this project\'s Gardener.';
 const installed=`../../../node_modules/${metadata.name}/${skill}`;
 return {relative,content:`---\nname: gardener\ndescription: ${JSON.stringify(description.replace(/^["']|["']$/g,''))}\n---\n<!-- generator: ${FRONT_DOOR} -->\n\n# Gardener\n\nRead the project entry [${entryFile}](../../../${entryFile}) first, then run \`npm run gardener -- conduct\` in the repository root and read the returned resources in order. The installed [Gardener skill](${installed}) owns the rest. This front door does not enable a role or prove native dispatch.\n`};
}
function plantSourceBootstrap({root,mode,runtimes,plant,terraforming,dryRun,check}){
 if(runtimes.includes('codex'))throw new Error('Codex reads AGENTS.md, which a Plant source repository publishes; use --runtimes claude, or start Codex by pointing it at '+mode.entryFile+'.');
 const published=relative=>publishedBy(root,relative,{plant});
 const actions=planDefaultChat(root,{entryFile:mode.entryFile,plantSource:mode.plant,published});
 const layerReadme=PLANT_SOURCE_LAYER+'/README.md';
 if(!mode.entryFile.startsWith(PLANT_SOURCE_LAYER+'/')&&!stat(output(root,PLANT_SOURCE_LAYER)))actions.push(...planFiles(root,new Map([[layerReadme,'# Gardener project layer\n\nUnpublished project additions for this Plant source repository. The Gardener passes this directory, not the checkout, to the released Plant.\n']])));
 if(runtimes.includes('claude')){
  actions.push(planClaudeEntry(root,{entryFile:mode.entryFile,published}));
  const door=gardenerFrontDoor(mode.entryFile),evidence=published(door.relative);
  actions.push(evidence?{path:door.relative,action:'conflict',reason:`${door.relative} is published with the package (${evidence}).`}:planFiles(root,new Map([[door.relative,door.content]]))[0]);
 }
 const extensions=runtimes.includes('claude')?installedExtensions(root):null;
 const extensionAdapters=extensions?renderClaudeAdapters(root,extensions,{check:true,entry:mode.entryFile}):null;
 for(const p of extensionAdapters?.planned||[]){const evidence=published(p);if(evidence)actions.push({path:p,action:'conflict',reason:`${p} is published with the package (${evidence}).`});}
 const conflicts=[...actions.filter(a=>a.action==='conflict'),...(extensionAdapters?.conflicts||[])];
 if(conflicts.length)throw Object.assign(new Error('Bootstrap conflicts with published or project-owned files; nothing was written.'),{conflicts});
 const preview={ok:true,project:root,mode:modeReceipt(root,mode,plant),entryFile:mode.entryFile,check:Boolean(check),dryRun:Boolean(dryRun),planned:[...actions.filter(a=>['create','update'].includes(a.action)).map(a=>a.path),...(extensionAdapters?.planned||[])],terraforming,projectLayer:null,...(extensionAdapters?{extensionAdapters}:{}),structuralOnly:true,activated:false};
 if(check||dryRun)return preview;
 const written=applyFiles(root,actions);
 const writtenExtensionAdapters=extensions?renderClaudeAdapters(root,extensions,{entry:mode.entryFile}):null;
 return {...preview,...(writtenExtensionAdapters?{extensionAdapters:writtenExtensionAdapters}:{}),...written,knowledge:discover({project:root}),next:'Open a new session in the repository root and talk to the Gardener. Plant capabilities are not rendered here: this checkout is the Plant under change.'};
}
export const modeReceipt=(root,mode,plant)=>({mode:mode.mode,selectedBy:mode.selectedBy,plant:mode.plant,foundation:mode.foundation?path.relative(root,mode.foundation).split(path.sep).join('/'):null,...(plant?{foundationVersion:plant.version}:{}),projectLayer:mode.layerRelative,entryFile:mode.entryFile,...(mode.mode==='plant-source'?{sourceVersion:mode.sourceVersion}:{})});
export function bootstrap({project,runtimes=[],dryRun=false,check=false}){
 const root=projectRoot(project),mode=projectMode(root);
 if(!Array.isArray(runtimes)||runtimes.some(r=>!['codex','claude'].includes(r)))throw new Error('Supported discovery runtimes are codex and claude.');
 if(mode.mode==='plant-source'){const {plant,terraforming}=installedPlant(root,mode);return plantSourceBootstrap({root,mode,runtimes,plant,terraforming,dryRun,check});}
 if(mode.entryFile==='AGENTS.md'&&!stat(output(root,'AGENTS.md'))?.isFile())throw new Error('The project needs its own AGENTS.md before bootstrap.');
 const {plant,terraforming}=installedPlant(root,mode);
 const entries=['gardener','plant','create-garden'].map(id=>{const relative=`bootstrap/skills/${id}/SKILL.md`;return {id,owner:metadata.name,path:relative,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(PACKAGE_ROOT,relative))).digest('hex')};});
 const actions=planDefaultChat(root,{entryFile:mode.entryFile});
 // A configured entry other than AGENTS.md needs a Claude Code pointer.
 if(mode.entryFile!=='AGENTS.md'&&runtimes.includes('claude'))actions.push(planClaudeEntry(root,{entryFile:mode.entryFile}));
 const conflicts=actions.filter(a=>a.action==='conflict');
 if(conflicts.length)throw Object.assign(new Error('Bootstrap conflicts with project-owned files; nothing was written.'),{conflicts});
 let adapters=null;
 if(runtimes.length){
  if(typeof plant.renderHostAdapters!=='function')throw new Error('Explicit host adapters require the installed Plant optional adapter API; no files were written.');
  adapters=plant.renderHostAdapters({consumer:root,runtimes,entries,check:true});
  if(adapters.conflicts?.length)throw Object.assign(new Error('Native adapter preflight conflicts; no files were written.'),{conflicts:adapters.conflicts});
  const listed=new Set([...(adapters.planned||[]),...(adapters.unchanged||[])]);
  for(const runtime of runtimes)for(const {id} of entries){const file=`${runtime==='codex'?'.agents':'.claude'}/skills/${id}/SKILL.md`;if(!listed.has(file))throw new Error('Installed adapter API lacks the requested Gardener front door: '+file);}
 }
 // Extension skills get Claude front doors from the Gardener; the Plant does not know them.
 const extensions=runtimes.includes('claude')?installedExtensions(root):null;
 const extensionAdapters=extensions?renderClaudeAdapters(root,extensions,{check:true,entry:mode.entryFile}):null;
 if(extensionAdapters?.conflicts.length)throw Object.assign(new Error('Extension adapter preflight conflicts; no files were written.'),{conflicts:extensionAdapters.conflicts});
 const preview={ok:true,project:root,mode:modeReceipt(root,mode,plant),entryFile:mode.entryFile,check:Boolean(check),dryRun:Boolean(dryRun),planned:[...actions.filter(a=>['create','update'].includes(a.action)).map(a=>a.path),...(adapters?.planned||[]),...(extensionAdapters?.planned||[])],terraforming,projectLayer:adapters,...(extensionAdapters?{extensionAdapters}:{}),structuralOnly:true,activated:false};
 if(check||dryRun)return preview;
 const projectLayer=adapters?plant.renderHostAdapters({consumer:root,runtimes,entries}):null;
 if(projectLayer?.conflicts?.length)throw Object.assign(new Error('Native adapter preimage changed; project entry was not written.'),{conflicts:projectLayer.conflicts});
 const writtenExtensionAdapters=extensions?renderClaudeAdapters(root,extensions,{entry:mode.entryFile}):null;
 if(writtenExtensionAdapters?.conflicts.length)throw Object.assign(new Error('Extension adapter preimage changed; extension adapters were not written.'),{conflicts:writtenExtensionAdapters.conflicts});
 return {...preview,projectLayer,...(writtenExtensionAdapters?{extensionAdapters:writtenExtensionAdapters}:{}),...applyFiles(root,actions),knowledge:discover({project:root}),next:'Load installed contracts directly. Save only confirmed bindings, requested project additions and actual work records when needed.'};
}
export function discover({project,requiredContext=[]}){
 const root=projectRoot(project),sources=[],tools=[],gaps=[];
 if(!Array.isArray(requiredContext)||requiredContext.some(x=>!['backlog','project-purpose','documentation-home','tools'].includes(x)))throw Error('Unsupported requested context requirement.');
 const seen=new Set();let inspected=0;
 const walk=(dir,depth)=>{
  if(depth>4||inspected>=300)return;
  for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
   if(inspected++>=300)break;
   if(e.name.startsWith('.')||['node_modules','vendor','dist','build','coverage'].includes(e.name)||e.isSymbolicLink())continue;
   const full=path.join(dir,e.name),relative=path.relative(root,full).split(path.sep).join('/');
   if(e.isDirectory()){if(depth===0&&e.name!=='docs')continue;walk(full,depth+1);}
   else if(e.isFile()&&/\.md$/i.test(e.name)){
    sources.push({path:relative,kind:/backlog|tracker|issues/i.test(relative)?'backlog':/tool|setup|config|integration/i.test(relative)?'tools':'documentation'});seen.add(relative);
   }
  }
 };
 walk(root,0);
 const pkgFile=output(root,'package.json');if(stat(pkgFile)?.isFile()){const pkg=json(pkgFile);tools.push(...Object.keys(pkg.dependencies||{}),...Object.keys(pkg.devDependencies||{}));}
 const index='docs/project-knowledge/index.md',indexFile=output(root,index);const known=stat(indexFile)?.isFile();
 if(!sources.some(x=>x.kind==='backlog'))gaps.push('backlog');
 if(!sources.some(x=>x.path==='README.md'||x.path.startsWith('docs/')))gaps.push('project-purpose','documentation-home');
 if(!tools.length&&!sources.some(x=>x.kind==='tools'))gaps.push('tools');
 return {ok:true,project:root,needsOrientation:requiredContext.some(x=>gaps.includes(x)),knowledgeIndex:known?index:null,sources,tools:[...new Set(tools)].sort(),gaps,truncated:inspected>=300,readOnly:true,next:'Use existing sources for the selected request. Gather missing task prerequisites when needed; persist only confirmed facts or work commitments requiring continuity.'};
}
export function children({project}){
 const root=projectRoot(project),file=output(root,'.cadence/gardener.json');
 const config=stat(file)?json(file):{schemaVersion:1,scopeRoot:'.',children:[]};
 if(config.schemaVersion!==1||!Array.isArray(config.children))throw new Error('Unsupported Gardener scope configuration.');
 const scope=noLinks(path.resolve(root,config.scopeRoot||'.'));
 if(!stat(scope)?.isDirectory())throw new Error('Documented scope root does not exist.');
 const scopeRoot=fs.realpathSync(scope);if(!inside(scopeRoot,root))throw new Error('Scope root must contain this Gardener workspace.');
 const ids=new Set(),roots=new Set();
 const entries=config.children.map(c=>{
  if(typeof c.id!=='string'||! /^[a-z0-9][a-z0-9-]*$/.test(c.id)||ids.has(c.id)||typeof c.root!=='string'||!c.root.trim())throw new Error('Each declared child needs a unique safe id and root.');
  ids.add(c.id);const requested=noLinks(path.resolve(root,c.root));
  if(!inside(scopeRoot,requested)||requested===scopeRoot||requested===root||inside(requested,root))throw new Error('Child must be a strict descendant of the documented scope, outside this Gardener workspace.');
  if(requested.split(path.sep).some(p=>['node_modules','.git','.cache','.npm','.pnpm','.venv','site-packages'].includes(p)))throw new Error('Child Gardener cannot be an installed dependency or cache.');
  const exists=stat(requested);if(exists&&!exists.isDirectory())throw new Error('Child root must be a directory.');
  const resolved=exists?fs.realpathSync(requested):requested;
  if(!inside(scopeRoot,resolved))throw new Error('Child escapes the documented scope.');
  if(roots.has(resolved))throw new Error('The same child workspace cannot have multiple Gardener identities.');roots.add(resolved);
  // Inspection reads only the declared child's entry; it never runs that child or discovers its systems.
  const entry=path.join(resolved,'AGENTS.md');noLinks(entry);
  return {id:c.id,name:typeof c.name==='string'?c.name:c.id,root:resolved,entry:stat(entry)?.isFile()?entry:null,available:Boolean(exists),...(typeof c.chat==='string'?{chat:c.chat}:{})};
 });
 return {ok:true,project:root,scopeRoot,children:entries,execution:'delegate to the owning child Gardener; never run child systems from the parent'};
}
export function delegate({project,child,request}){
 if(typeof request!=='string'||!request.trim())throw new Error('A child task request is required.');
 const registry=children({project}),target=registry.children.find(c=>c.id===child);
 if(!target)throw new Error('Unknown child: declare its scope before delegation.');
 if(!target.available||!target.entry)throw new Error('Child Gardener is not ready: its declared workspace or entry is missing.');
 const digest=crypto.createHash('sha256').update(JSON.stringify([target.id,target.root,request])).digest('hex').slice(0,20);
 const relative=`.local/gardener/handoffs/${digest}.json`,file=output(registry.project,relative);
 const receipt={schemaVersion:1,id:digest,child:target.id,childRoot:target.root,request,status:'pending-delivery',executed:false};
 const result=applyFiles(registry.project,planFiles(registry.project,new Map([[relative,JSON.stringify(receipt,null,2)+'\n']])));
 return {ok:true,...receipt,receipt:file,...result,...(target.chat?{chat:target.chat}:{}),next:'Deliver this request through a supported authorized host channel to the child Gardener. Without that capability, report pending delivery. Only the child may execute its own systems; this receipt proves no execution.'};
}
