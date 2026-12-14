// Minimal project starter: no source copy, Git initialization or activation.
import fs from 'node:fs';
import {defaultChatBlock} from './entry.mjs';
import path from 'node:path';
import {PACKAGE_ROOT,metadata,projectRoot,planFiles,applyFiles,stat,noLinks} from './files.mjs';
export const pinned=value=>typeof value==='string'&&(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)||/^file:.+/.test(value));
const PACKAGE_NAME=/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/;
// The process Plant is the installer's input (--plant-package); the Gardener names no default.
// With neither --plant nor --plant-package, prepare makes a Gardener-only garden pinned to
// this Gardener's version; `cadence-gardener add <extension>` adds a plant later.
export function plan({from,dest,plantSpec,plantName,gardenerSpec=metadata.version,uiSpec,project,create=false}){
 if(from!==undefined)throw new Error('--from is not supported; prepare needs only the destination and package versions.');
 const gardenerOnly=plantSpec===undefined&&plantName===undefined;
 if(!gardenerOnly&&(plantSpec===undefined||plantName===undefined))throw new Error('Give both --plant <exact version> and --plant-package <name>, or neither for a Gardener-only garden.');
 if((!gardenerOnly&&!pinned(plantSpec))||!pinned(gardenerSpec)||(uiSpec!==undefined&&!pinned(uiSpec)))throw new Error('Package specs must be pinned exact versions or explicit local files.');
 const root=projectRoot(dest,{create}),name=project||path.basename(root);
 if(!gardenerOnly&&(typeof plantName!=='string'||!PACKAGE_NAME.test(plantName)||plantName===metadata.name))throw new Error('Name the process Plant package with --plant-package <name>; the Gardener does not choose one.');
 const dependencies=gardenerOnly?{[metadata.name]:gardenerSpec}:{[metadata.name]:gardenerSpec,[plantName]:plantSpec};
 // Exact versions use the registry package; explicit local overrides retain the legacy binding.
 if(uiSpec)throw new Error('An optional UI is not included in the public Gardener.');
 const scripts={gardener:'cadence-gardener'};
 const pkg={name:name.toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-|-$/g,'')||'cadence-project',version:'0.1.0',private:true,license:'UNLICENSED',engines:{node:'>=22'},dependencies,scripts,...(gardenerOnly?{}:{cadence:{plant:plantName}})};
 const head=defaultChatBlock();
 const files=new Map([['package.json',JSON.stringify(pkg,null,2)+'\n'],['AGENTS.md',head]]);
 return {dest:root,project:name,gardenerOnly,actions:planFiles(root,files),createFolder:!stat(root),git:stat(path.join(root,'.git'))?'existing repository left untouched':'no repository created'};
}
export function prepare(options){
 const p=plan(options),result=applyFiles(p.dest,p.actions,{dryRun:Boolean(options.dryRun),create:Boolean(options.create)});
 return {ok:true,dryRun:Boolean(options.dryRun),createdFolder:!options.dryRun&&p.createFolder,dest:p.dest,project:p.project,...(p.gardenerOnly?{gardenerOnly:true}:{}),...result,git:p.git,next:p.gardenerOnly?'Install dependencies and run cadence-gardener doctor. Then run cadence-gardener add <extension> (for example agentic-scrum), and again with --yes to install it, then cadence-gardener bootstrap. Open the folder with your AI assistant only after that: until a process Plant is added, Gardener cannot load its conduct.':'Install dependencies, then invoke /plant through the installed Gardener. Native discovery is opt-in; no role is activated.'};
}
export function suggestDest({parent,name,from}){
 if(from!==undefined)throw new Error('--from is not supported; give --parent instead.');
 if(typeof name!=='string'||!name.trim())throw new Error('--name is required.');
 const base=noLinks(parent||process.cwd());if(!stat(base)?.isDirectory())throw new Error('Parent must be an existing directory.');
 const slug=name.normalize('NFKD').replace(/\p{M}+/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-+|-+$/g,'')||'project';
 const dest=path.join(fs.realpathSync(base),slug),s=stat(dest),empty=Boolean(s?.isDirectory()&&!s.isSymbolicLink()&&fs.readdirSync(dest).length===0);
 return {ok:true,dest,project:name,exists:Boolean(s),empty,confirm:s?'Inspect this existing folder before preparation.':'Create this project folder only after the user requests it.'};
}
