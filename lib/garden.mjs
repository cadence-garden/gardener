// Universal garden creation. No commits, pushes, role activation or credential reads.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {PACKAGE_ROOT,metadata,projectRoot,output,stat,planFiles,applyFiles} from './files.mjs';
import {pinned} from './prepare.mjs';
import {seedEntryBlock,withDefaultChat} from './entry.mjs';
import {plantPackage} from './plant-package.mjs';

// The Gardener names only itself. The process Plant comes from the garden, the caller's
// installed garden or the installer's explicit --plant-package input.
const PACKAGES=['@cadence-garden/gardener'];
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const PACKAGE_NAME=/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/;
function regular(root,relative){
 const file=output(root,relative),s=stat(file);
 if(s&&(!s.isFile()||s.nlink!==1))throw new Error(`${relative} must be an exclusively owned regular file.`);
 return file;
}
export function repositoryUrl(value){
 if(typeof value!=='string'||!value.trim()||value.startsWith('-'))throw new Error('An explicit repository is required.');
 if(path.isAbsolute(value))return fs.realpathSync(value);
 if(/^[\w.-]+\/[\w.-]+$/.test(value))return `https://github.com/${value.replace(/\.git$/,'')}.git`;
 if(/^git@[\w.-]+:[\w./-]+$/.test(value))return value;
 let url;try{url=new URL(value);}catch{throw new Error('Use owner/repository, a credential-free HTTPS/SSH Git URL, or a local repository path.');}
 if(!['https:','ssh:'].includes(url.protocol)||url.password||url.search||url.hash||
    (url.protocol==='https:'&&url.username))throw new Error('Repository URLs must not contain credentials, query strings or unsupported protocols.');
 return value;
}
function identity(value){
 const url=repositoryUrl(value);
 if(path.isAbsolute(url))return url;
 if(url.startsWith('git@'))return url.replace(/^git@/,'').replace(':','/').replace(/\.git$/,'').replace(/\/$/,'');
 const parsed=new URL(url);return parsed.host+parsed.pathname.replace(/\.git$/,'').replace(/\/$/,'');
}
// npm through its JavaScript CLI: Windows installs ship npm.cmd, which Node cannot spawn without a shell.
export function npmCli(){
 const candidates=[process.env.npm_execpath,path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'),path.resolve(path.dirname(process.execPath),'../lib/node_modules/npm/bin/npm-cli.js')];
 return candidates.find(file=>typeof file==='string'&&file.endsWith('npm-cli.js')&&fs.existsSync(file));
}
export function spawnNpm(args,options){
 const entry=npmCli();
 return spawnSync(entry?process.execPath:'npm',entry?[entry,...args]:args,{windowsHide:true,...options});
}
function invoke(command,args,cwd){
 const result=command==='npm'?spawnNpm(args,{cwd,encoding:'utf8',env:process.env}):spawnSync(command,args,{cwd,encoding:'utf8',env:process.env});
 if(result.error||result.status!==0)throw new Error(`${command==='npm'?'Dependency installation':command==='git'?'Repository operation':'Installed Gardener initialization'} failed; inspect access and local state before retrying. No subsequent phase ran.`);
 return result.stdout.trim();
}
const git=(args,cwd)=>invoke('git',['-c','protocol.ext.allow=never',...args],cwd);
function installedGardener(root){
 const packageRoot=fs.realpathSync(path.join(root,'node_modules',PACKAGES[0]));
 const pkg=read(path.join(packageRoot,'package.json'));
 const expected=read(path.join(root,'package.json')).devDependencies[PACKAGES[0]];
 if(pkg.name!==PACKAGES[0]||(typeof expected==='string'&&!expected.startsWith('file:')&&pkg.version!==expected))throw new Error('Installed Gardener does not match the selected project dependency.');
 const relative=pkg.bin?.['cadence-gardener'];
 if(typeof relative!=='string')throw new Error('Installed Gardener has no project CLI.');
 const bin=fs.realpathSync(path.resolve(packageRoot,relative));
 if(!bin.startsWith(packageRoot+path.sep)||!stat(bin)?.isFile()||!stat(path.join(packageRoot,'bootstrap/gardener-entry.md'))?.isFile()||!stat(path.join(packageRoot,'bootstrap/skills/create-garden/SKILL.md'))?.isFile())throw new Error('Installed Gardener is missing its CLI or garden entry contracts.');
 return bin;
}
function initialize(root,bin,runtimes,check){
 const args=[bin,'bootstrap','--project',root,...(runtimes.length?['--runtimes',runtimes.join(',')]:[]),...(check?['--check']:[])];
 const receipt=JSON.parse(invoke(process.execPath,args,root));
 if(receipt.ok!==true)throw new Error('Installed Gardener returned an unsuccessful bootstrap receipt.');
 return receipt;
}
function specFromCaller(caller,name){
 const file=path.join(caller,'package.json');if(!stat(file)?.isFile())return null;
 const pkg=read(file),value=pkg.devDependencies?.[name]??pkg.dependencies?.[name];
 if(typeof value==='string'&&value.startsWith('file:')){
  const installed=path.join(caller,'node_modules',name,'package.json');
  if(!stat(installed)?.isFile())throw new Error(`Install the caller's ${name} first or supply an explicit published version.`);
  const selected=read(installed);
  if(selected.name!==name||!pinned(selected.version)||selected.version.startsWith('file:'))throw new Error(`Installed ${name} has no matching exact package version.`);
  return selected.version;
 }
 return value;
}
export function planGardenFiles({dest,name,repository,plantSpec,plantName,gardenerSpec,caller=process.cwd()}){
 const root=projectRoot(dest,{create:true}),url=repositoryUrl(repository);
 if(typeof name!=='string'||!name.trim())throw new Error('A garden name is required.');
 const packageFile=regular(root,'package.json'),previous=stat(packageFile)?fs.readFileSync(packageFile,'utf8'):null;
 const pkg=previous?JSON.parse(previous):{name:name.toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-|-$/g,'')||'garden',version:'0.1.0',private:true,license:'UNLICENSED',engines:{node:'>=22'}};
 if(!pkg||typeof pkg!=='object'||Array.isArray(pkg))throw new Error('package.json must contain an object.');
 for(const field of ['dependencies','devDependencies','scripts'])if(pkg[field]!==undefined&&(!pkg[field]||typeof pkg[field]!=='object'||Array.isArray(pkg[field])))throw new Error(`package.json ${field} must be an object.`);
 pkg.devDependencies={...pkg.devDependencies};
 if(plantName!==undefined&&(typeof plantName!=='string'||!PACKAGE_NAME.test(plantName)||plantName===PACKAGES[0]))throw new Error('--plant-package must name the process Plant package.');
 const existingPlant=previous?plantPackage(root,null):null;
 if(existingPlant&&plantName&&existingPlant!==plantName)throw new Error(`The garden already selects ${existingPlant}; changing its process Plant needs review of the existing manifest.`);
 const selectedPlant=existingPlant??plantName??plantPackage(caller,null);
 if(!selectedPlant)throw new Error('Name the process Plant package with --plant-package <name>: the caller has no installed process Plant to inherit and the Gardener does not choose one.');
 const packages=[PACKAGES[0],selectedPlant];
 for(const [index,key] of packages.entries()){
  const requested=index===0?gardenerSpec:plantSpec;
  const dev=pkg.devDependencies[key],production=pkg.dependencies?.[key];
  if(dev&&production&&dev!==production)throw new Error(`Conflicting dependency locations for ${key}.`);
  const existing=dev??production;
  if(requested&&existing&&requested!==existing)throw new Error(`An explicit dependency change for ${key} needs review of the existing manifest.`);
  if(typeof existing==='string'&&existing.startsWith('file:')&&!requested)throw new Error(`Existing local ${key} requires an explicit development override or a reviewed manifest migration to a published version.`);
  const value=requested??existing??specFromCaller(caller,key)??(index===0?metadata.version:null);
  if(!pinned(value))throw new Error(`Resolve an exact version or explicit local file for ${key} before setup.`);
  pkg.devDependencies[key]=value;
  if(production!==undefined)delete pkg.dependencies[key];
 }
 // The selection is the garden's own setting, so it holds before and after installation.
 if(pkg.cadence!==undefined&&(!pkg.cadence||typeof pkg.cadence!=='object'||Array.isArray(pkg.cadence)))throw new Error('package.json cadence must be an object.');
 if(!pkg.cadence?.plant)pkg.cadence={...pkg.cadence,plant:selectedPlant};
 pkg.scripts={...pkg.scripts};
 for(const [key,value] of Object.entries({gardener:'cadence-gardener'})){
  if(pkg.scripts[key]!==undefined&&pkg.scripts[key]!==value)throw new Error(`Existing ${key} script conflicts with the Gardener entry; preserve it and resolve the binding first.`);
  pkg.scripts[key]=value;
 }
 if(!pkg.scripts['deps:install'])pkg.scripts['deps:install']='npm install --include=dev --install-links=false --ignore-scripts --no-audit --no-fund';
 const files=new Map([['package.json',JSON.stringify(pkg,null,2)+'\n']]);
 for(const relative of ['AGENTS.md','AGENTS.override.md']){
  const file=regular(root,relative);
  if(relative==='AGENTS.override.md'&&!stat(file))continue;
  const body=stat(file)?fs.readFileSync(file,'utf8'):seedEntryBlock();
  // Validate managed markers before repository/install effects, but do not adopt the role yet.
  withDefaultChat(body);
  files.set(relative,body);
 }
 const ignoreFile=regular(root,'.gitignore'),ignore=stat(ignoreFile)?fs.readFileSync(ignoreFile,'utf8'):'';
 // What the hooks write while they run can hold private words of the person. Their config and the installed list are for sharing.
 const additions=['node_modules/','.local/','.npmrc','docs/run-history/','.cadence/asks/','.cadence/hooks/*.jsonl','.cadence/hooks/input-targets.json','.cadence/hooks/pending/','.cadence/hooks/sessions/'].filter(line=>!ignore.split(/\r?\n/).includes(line));
 files.set('.gitignore',ignore+(additions.length?(ignore&&!ignore.endsWith('\n')?'\n':'')+additions.join('\n')+'\n':''));
 const knowledge='docs/project-knowledge/index.md';
 if(!stat(regular(root,knowledge)))files.set(knowledge,`# ${name}\n\nGarden prepared from the user-selected directory and repository.\nRepository: ${url}.\nProject configuration and knowledge belong here; installed packages are inputs.\nRead the local documentation and resolve backlog, accounts, roles and any child\nGardeners in this garden's own conversation. None are inferred from installation.\n`);
 const actions=planFiles(root,files);
 for(const action of actions)if(action.action==='conflict'&&action.reason==='different project-owned content'&&action.path!=='.npmrc'){
  action.action='update';action.previousContent=fs.readFileSync(output(root,action.path),'utf8');action.content=files.get(action.path);delete action.reason;
 }
 const conflicts=actions.filter(a=>a.action==='conflict');
 if(conflicts.length)throw Object.assign(new Error('Garden setup conflicts; no project files were written.'),{conflicts});
 return {root,name,repository:url,actions};
}
export function createGarden(options){
 let planned=planGardenFiles(options),root=planned.root;
 const runtimes=options.runtimes??[];
 if(!Array.isArray(runtimes)||runtimes.some(r=>!['codex','claude'].includes(r)))throw new Error('Supported discovery runtimes are codex and claude.');
 const marker=stat(path.join(root,'.git'));
 let binding;
 if(marker){
  if(marker.isSymbolicLink())throw new Error('Git metadata cannot be a symbolic link.');
  // Native realpath on both sides: Git reports long names where a temp path can hold an 8.3 short name (RUNNER~1).
  if(fs.realpathSync.native(git(['rev-parse','--show-toplevel'],root))!==fs.realpathSync.native(root))throw new Error('The selected directory must own its Git checkout.');
  const current=spawnSync('git',['remote','get-url','origin'],{cwd:root,encoding:'utf8'});
  if(current.status===0&&identity(current.stdout.trim())!==identity(planned.repository))throw new Error('Existing origin names a different repository; nothing was changed.');
  if(current.status!==0&&current.status!==2)throw new Error('Cannot inspect the existing repository origin.');
  binding=current.status===0?'existing-origin':'add-origin';
 }else{
  const heads=git(['ls-remote','--symref',planned.repository,'HEAD','refs/heads/*','refs/tags/*'],path.dirname(root));
  if(heads&&!/\bHEAD$/m.test(heads))throw new Error('The populated remote has no usable default branch; resolve it before cloning.');
  const nonempty=stat(root)&&fs.readdirSync(root).length>0;
  if(heads&&nonempty)throw new Error('A populated repository needs an empty clone destination or its existing checkout; existing directory contents were preserved.');
  binding=heads?'clone':'initialize-origin';
 }
 if(options.dryRun)return {ok:true,dryRun:true,project:root,name:planned.name,repository:planned.repository,git:binding,planned:planned.actions.filter(a=>['create','update'].includes(a.action)).map(a=>a.path),install:'planned',bootstrap:'planned',activated:false};
 let phase='repository';
 try{
  if(binding==='clone'){
   git(['clone','--origin','origin','--',planned.repository,root],path.dirname(root));
   planned=planGardenFiles(options);
  }else{
   if(!stat(root))fs.mkdirSync(root);
   if(binding==='initialize-origin')git(['init','--initial-branch=main'],root);
   if(binding!=='existing-origin')git(['remote','add','origin',planned.repository],root);
  }
  phase='project-files';const files=applyFiles(root,planned.actions);
  phase='install';invoke('npm',['install','--include=dev','--install-links=false','--ignore-scripts','--no-audit','--no-fund'],root);
  phase='gardener-check';const bin=installedGardener(root);
  phase='plant-check';const preview=initialize(root,bin,runtimes,true);
  phase='plant-initialization';const initialized=initialize(root,bin,runtimes,false);
  return {ok:true,project:root,name:planned.name,repository:planned.repository,git:binding,...files,install:'installed',bootstrap:initialized,terraforming:preview.terraforming,activated:false,committed:false,pushed:false,next:'Open this directory in a new project chat; its Gardener owns further configuration.'};
 }catch(error){error.phase=phase;error.partial=true;throw error;}
}
