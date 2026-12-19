import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

export const ASSISTANT_BASE_PLANT='@cadence-garden/assistant-base';
// Plants whose own source repository the Gardener recognizes without configuration: only
// its own Assistant Base foundation (a dependency). Process Plants build on the Gardener, so the
// Gardener never names them; it finds them in the installed garden (declaredPlants).
export const KNOWN_PLANTS=Object.freeze([ASSISTANT_BASE_PLANT]);
const GARDENER='@cadence-garden/gardener';
// Unpublished project layer and default entry of a Plant source repository.
export const PLANT_SOURCE_LAYER='.cadence/gardener';
export const PLANT_SOURCE_ENTRY=PLANT_SOURCE_LAYER+'/AGENTS.md';
const NAME=/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/;
const MODES=['consumer','plant-source'];

function readManifest(root){
 try{return JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));}
 catch(error){if(error.code==='ENOENT')return null;throw error;}
}
function gardenerConfig(pkg){
 const config=pkg?.cadence?.gardener;
 if(config===undefined)return {};
 if(!config||typeof config!=='object'||Array.isArray(config)||Object.keys(config).some(k=>!['projectIs','entryFile'].includes(k)))throw new Error('cadence.gardener accepts only projectIs and entryFile.');
 if(config.projectIs!==undefined&&!MODES.includes(config.projectIs))throw new Error('cadence.gardener.projectIs must be "consumer" or "plant-source".');
 if(config.entryFile!==undefined&&!safeRelative(config.entryFile))throw new Error('cadence.gardener.entryFile must be a project-relative Markdown file.');
 return config;
}
const safeRelative=value=>typeof value==='string'&&/\.md$/i.test(value)&&!path.isAbsolute(value)&&!value.split(/[\\/]/).some(p=>!p||p==='.'||p==='..'||['node_modules','.git'].includes(p));

const installedManifest=(root,name)=>{try{return JSON.parse(fs.readFileSync(path.join(root,'node_modules',...name.split('/'),'package.json'),'utf8'));}catch{return null;}};
const runtimeDependencies=m=>({...m?.optionalDependencies,...m?.peerDependencies,...m?.dependencies});
// The process Plants a garden declares, read from the installed garden: a declared
// dependency whose installed manifest builds on the Gardener (depends on it), or the
// Gardener's own Assistant Base foundation. A Plant that another declared Plant depends on is
// composed into it, so only the top of that graph is a candidate. A declared package
// that is not installed yet cannot be classified and is not a candidate. Assistant Base is
// the foundation the Gardener itself installs: declared next to any other candidate it is
// never one, whether or not that candidate depends on it.
export function declaredPlants(root,pkg=readManifest(root)){
 if(!pkg)return [];
 const names=[...new Set([...Object.keys(pkg.dependencies||{}),...Object.keys(pkg.devDependencies||{})])].filter(name=>name!==GARDENER&&NAME.test(name));
 const plants=names.map(name=>[name,installedManifest(root,name)])
  .filter(([name,manifest])=>name===ASSISTANT_BASE_PLANT||(manifest?.name===name&&runtimeDependencies(manifest)[GARDENER]!==undefined));
 const others=plants.filter(([name])=>name!==ASSISTANT_BASE_PLANT),candidates=others.length?others:plants;
 return candidates.filter(([name])=>!candidates.some(([other,manifest])=>other!==name&&runtimeDependencies(manifest)[name]!==undefined)).map(([name])=>name);
}
export const NO_PLANT='No process Plant is selected: set cadence.plant in package.json to the installed process package, or install the declared process Plant (a package that builds on the Gardener). A Gardener-only garden adds one with: cadence-gardener add <extension> (for example agentic-scrum).';

// Require the supported installed package API; unrelated packages cannot substitute.
// No process Plant name is built in: without a selection the caller's fallback applies;
// with no fallback the call fails closed.
export function plantPackage(root,fallback){
 const none=()=>{if(fallback!==undefined)return fallback;throw new Error(NO_PLANT);};
 const pkg=readManifest(root);
 if(!pkg)return none();
 if(isPlantSource(root,pkg))return pkg.name;
 // The Gardener's own Assistant Base dependency is its foundation, not a project Plant binding.
 if(pkg.name===GARDENER&&!pkg.cadence?.plant)return none();
 if(pkg.cadence?.plant){
  const selected=pkg.cadence.plant;
  if(typeof selected!=='string'||!NAME.test(selected)||
   (pkg.dependencies?.[selected]===undefined&&pkg.devDependencies?.[selected]===undefined))throw new Error('Declare the selected process package dependency before binding cadence.plant.');
  return selected;
 }
 const declared=declaredPlants(root,pkg);
 if(declared.length>1)throw new Error(`Choose one process Plant package binding (${declared.join(', ')}); set cadence.plant for an explicit declared process dependency.`);
 return declared[0]??none();
}

// A Plant source repository: its root package is the Plant itself. Explicit
// cadence.gardener.projectIs wins; otherwise a known Plant name, or a cadence.plant
// binding that names the root package, selects the mode.
function isPlantSource(root,pkg=readManifest(root)){
 if(!pkg)return false;
 const {projectIs}=gardenerConfig(pkg);
 if(projectIs==='consumer')return false;
 const declared=pkg.cadence?.plant!==undefined&&pkg.cadence.plant===pkg.name;
 if(projectIs==='plant-source'){
  if(typeof pkg.name!=='string'||!NAME.test(pkg.name))throw new Error('A Plant source repository needs a valid package name.');
  if(pkg.cadence?.plant!==undefined&&!declared)throw new Error('In a Plant source repository cadence.plant may only name the root package itself.');
  return true;
 }
 return KNOWN_PLANTS.includes(pkg.name)||declared;
}

// What the Gardener treats as its project and where it reads conduct from.
// consumer: the project consumes an installed Plant; the Plant API sees the project root.
// plant-source: the project is the Plant's own checkout (what the Gardener edits);
// the foundation is the released copy at node_modules/<name>, loaded by path, and the
// Plant API sees only the unpublished project layer, never the checkout's source files.
export function projectMode(root){
 // No selected Plant leaves plant and foundation null; loading the Plant then fails closed.
 const pkg=readManifest(root),config=gardenerConfig(pkg),plant=plantPackage(root,null);
 const source=isPlantSource(root,pkg);
 const foundation=plant?path.join(root,'node_modules',...plant.split('/')):null;
 if(!source)return {mode:'consumer',selectedBy:config.projectIs?'config':'default',plant,foundation,layer:root,layerRelative:'.',entryFile:config.entryFile??'AGENTS.md',entryConfigured:config.entryFile!==undefined};
 const layer=path.join(root,...PLANT_SOURCE_LAYER.split('/'));
 return {mode:'plant-source',selectedBy:config.projectIs?'config':KNOWN_PLANTS.includes(pkg.name)?'known-plant-name':'cadence.plant',plant,foundation,layer,layerRelative:PLANT_SOURCE_LAYER,entryFile:config.entryFile??PLANT_SOURCE_ENTRY,entryConfigured:config.entryFile!==undefined,sourceVersion:pkg.version??null};
}

// The project layer the Plant API reads. A Plant source checkout must not be passed
// as the consumer: its source files would load as project overrides of the release.
export function layerRoot(root,mode=projectMode(root),{required=true}={}){
 if(mode.mode==='consumer')return root;
 let s=null;try{s=fs.lstatSync(mode.layer);}catch(error){if(error.code!=='ENOENT')throw error;}
 if(s&&(!s.isDirectory()||s.isSymbolicLink()))throw new Error(`The Plant source project layer ${mode.layerRelative} must be a real directory.`);
 if(!s){if(!required)return null;throw new Error(`Plant source repository: the unpublished project layer ${mode.layerRelative} is missing; run \`npm run gardener -- bootstrap\` first.`);}
 return fs.realpathSync(mode.layer);
}

function exportEntry(pkg){
 const pick=value=>typeof value==='string'?value:value&&typeof value==='object'?pick(value.require??value.node??value.default):null;
 const exp=pkg.exports;
 const fromExports=typeof exp==='string'||Array.isArray(exp)?pick(Array.isArray(exp)?exp[0]:exp):exp&&typeof exp==='object'?pick(Object.keys(exp).some(k=>k.startsWith('.'))?exp['.']:exp):null;
 return fromExports??pkg.main??'index.js';
}

// Load the selected Plant. In a Plant source repository resolving the package name
// from the root would return the checkout itself (Node package self-reference), so
// the released copy is loaded from root/node_modules by explicit path. Consumer
// repositories keep name resolution from the root; `contained` (the registry
// default) additionally requires the installation and entry inside the root.
export function loadInstalledPlant(root,{required=true,mode=projectMode(root),contained=true}={}){
 if(!mode.plant){if(!required)return null;throw Error(NO_PLANT);}
 const directory=mode.foundation,metadataFile=path.join(directory,'package.json');
 if(mode.mode==='consumer'){
  const require=createRequire(path.join(root,'package.json'));
  if(!contained)return require(mode.plant);
  if(!fs.existsSync(metadataFile)){if(!required)return null;throw Error('Selected Plant is not installed in the explicit consumer root.');}
  const realDirectory=fs.realpathSync(directory),within=path.relative(fs.realpathSync(root),realDirectory);
  if(within.startsWith('..')||path.isAbsolute(within))throw Error('Selected Plant installation escapes the explicit consumer root.');
  const entry=require.resolve(mode.plant),real=fs.realpathSync(entry),relative=path.relative(realDirectory,real);
  if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('Selected Plant entry escapes its consumer installation.');
  return require(entry);
 }
 if(!fs.existsSync(metadataFile)){if(!required)return null;throw Error(`Plant source repository: the released ${mode.plant} is not installed at node_modules/${mode.plant}; run npm install.`);}
 const realRoot=fs.realpathSync(root),realDirectory=fs.realpathSync(directory),within=path.relative(realRoot,realDirectory);
 if(!within||!within.startsWith('node_modules'+path.sep))throw Error(`Plant source repository: node_modules/${mode.plant} must be the released package installed in this checkout, not a link to a checkout.`);
 const pkg=JSON.parse(fs.readFileSync(metadataFile,'utf8'));
 if(pkg.name!==mode.plant)throw Error('Installed Plant identity does not match the declared package binding.');
 const entry=path.resolve(directory,exportEntry(pkg)),real=fs.realpathSync(entry),relative=path.relative(realDirectory,real);
 if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('Selected Plant entry escapes its installation.');
 return createRequire(metadataFile)(real);
}

// The exact version the project expects for its Plant. A Plant source checkout
// cannot depend on itself; its released copy is pinned by the Gardener dependency.
export function expectedPlantVersion(root,mode=projectMode(root),gardener={}){
 const pkg=readManifest(root)||{};
 const value=mode.mode==='plant-source'?gardener.dependencies?.[mode.plant]:pkg.devDependencies?.[mode.plant]??pkg.dependencies?.[mode.plant];
 return typeof value==='string'&&/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(value)?value:null;
}

const glob=pattern=>new RegExp('^'+pattern.replace(/^\.?\//,'').replace(/\/+$/,'').split('**').map(part=>part.split('*').map(s=>s.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('[^/]*')).join('.*')+'(?:/.*)?$');
// Whether a checkout path ships in the package: the package.json "files" allowlist
// (no allowlist means npm publishes everything), npm's always-included files, and
// resource manifests (the released copy's manifest, package-manifest.json,
// resource-catalog.json). Returns the evidence, or null when unpublished.
export function publishedBy(root,relative,{plant}={}){
 const rel=relative.split(path.sep).join('/'),pkg=readManifest(root)||{};
 if(/^(?:package\.json|readme(?:\.[^/]*)?|licen[cs]e(?:\.[^/]*)?)$/i.test(rel))return 'npm always publishes it';
 if(pkg.main&&path.posix.normalize(pkg.main)===rel)return 'package.json main';
 if(!Array.isArray(pkg.files))return 'package.json has no "files" allowlist, so npm publishes every file';
 const negated=pkg.files.filter(f=>typeof f==='string'&&f.startsWith('!')).map(f=>glob(f.slice(1)));
 if(pkg.files.some(f=>typeof f==='string'&&!f.startsWith('!')&&glob(f).test(rel))&&!negated.some(r=>r.test(rel)))return 'package.json "files"';
 const listed=[];
 try{listed.push(['released package manifest',(plant?.manifest?.().files||[]).map(f=>f.path)]);}catch{}
 for(const [file,key] of [['package-manifest.json','files'],['resource-catalog.json','resources']]){
  try{const value=JSON.parse(fs.readFileSync(path.join(root,file),'utf8'))[key];if(Array.isArray(value))listed.push([file,value.map(v=>typeof v==='string'?v:v?.path)]);}catch{}
 }
 for(const [source,paths] of listed)if(paths.includes(rel))return source;
 return null;
}

// Names each installed resource that failed verify(): owner:path problem. A
// generic integrity failure hides which resource is missing or changed.
export function integrityError(message,result={}){
 const problems=Array.isArray(result.problems)?result.problems:[],shown=problems.slice(0,20).map(p=>`${p.owner||'unknown owner'}:${p.path||'unknown path'} ${p.problem||'failed'}`);
 const more=problems.length>shown.length?`; and ${problems.length-shown.length} more`:'';
 return Object.assign(new Error(shown.length?`${message} Problems: ${shown.join('; ')}${more}.`:message),{problems});
}
