import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export const PACKAGE_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const metadata=JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT,'package.json'),'utf8'));
export const inside=(root,target)=>target===root||target.startsWith(root+path.sep);
export const stat=file=>{try{return fs.lstatSync(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}};
export function noLinks(file){
 const absolute=path.resolve(file);let cursor=path.parse(absolute).root;
 for(const part of absolute.slice(cursor.length).split(path.sep).filter(Boolean)){
  cursor=path.join(cursor,part);const s=stat(cursor);
  // macOS has these OS-owned canonical aliases; reject every other symlink.
  if(s?.isSymbolicLink()&&!['/tmp','/var'].includes(cursor))throw new Error(`Symbolic link is not an owned path: ${cursor}`);
  if(s&&!s.isDirectory()&&!(s.isSymbolicLink()&&['/tmp','/var'].includes(cursor)&&fs.statSync(cursor).isDirectory())&&cursor!==absolute)throw new Error(`Parent is not a directory: ${cursor}`);
 }
 return absolute;
}
export function projectRoot(dir,{create=false}={}){
 if(typeof dir!=='string'||!dir.trim())throw new Error('An explicit project directory is required.');
 const absolute=noLinks(dir),s=stat(absolute);
 if(!s&&!create)throw new Error('Project directory does not exist; explicitly request --create.');
 if(s&&!s.isDirectory())throw new Error('Project must be a directory.');
 const parent=path.dirname(absolute);
 if(!s&&!stat(parent)?.isDirectory())throw new Error('Project parent must already exist.');
 const real=s?fs.realpathSync(absolute):path.join(fs.realpathSync(parent),path.basename(absolute));
 if(real.split(path.sep).some(x=>['node_modules','.git','.npm','.cache','.pnpm','.venv','site-packages'].includes(x)))throw new Error('Project cannot be a dependency, repository metadata or cache directory.');
 if(inside(PACKAGE_ROOT,real))throw new Error('Installed Gardener and its source are read-only inputs, never project outputs.');
 return real;
}
export const CUSTOM_ROOT='.cadence/custom';
export const isCustom=relative=>{const p=path.posix.normalize(String(relative).replaceAll('\\','/')).replace(/^\.\//,'').replace(/\/+$/,'').toLowerCase();return p===CUSTOM_ROOT||p.startsWith(CUSTOM_ROOT+'/');};
const READ=Symbol('read');
export const USER_SETTING=Symbol('user-recorded-setting');
// The one-time migration the user runs moves their custom assistants here; it only creates files.
export const BRIDGE_MOVE=Symbol('bridge-move');
const isUserSetting=relative=>{const p=path.posix.normalize(String(relative).replaceAll('\\','/')).replace(/^\.\//,'').replace(/\/+$/,'').toLowerCase();return p===CUSTOM_ROOT+'/gardener/settings.json'||/^\.cadence\/custom\/gardener\/modes\/[^/]+\.json$/.test(p);};
// Resolves a project path for reading only; custom files and the installed Gardener may be read, never
// written through it.
export const readPath=(root,relative)=>output(root,relative,READ);
export function output(root,relative,permit){
 if(typeof relative!=='string'||path.isAbsolute(relative)||relative.split(/[\\/]/).includes('..'))throw new Error('Unsafe project output path.');
 if(isCustom(relative)&&!(permit===READ||(permit===USER_SETTING&&isUserSetting(relative))||permit===BRIDGE_MOVE))throw new Error('The project\'s custom assistants and skills folder ('+CUSTOM_ROOT+') is never written by Gardener or its migrations.');
 const absolute=path.resolve(root,relative);
 if(!inside(root,absolute)||(permit!==READ&&inside(PACKAGE_ROOT,absolute)))throw new Error('Output escapes the project or changes Gardener.');
 if(permit===BRIDGE_MOVE&&fs.existsSync(absolute))throw new Error('The migration never overwrites a file in '+CUSTOM_ROOT+': '+relative);
 noLinks(absolute);return absolute;
}
export function planFiles(root,files){
 const actions=[];
 for(const [relative,content] of files){
  let target;
  try{target=output(root,relative);}catch(error){actions.push({path:relative,action:'conflict',reason:error.message});continue;}
  const existing=stat(target);
  if(relative==='.npmrc'&&existing?.isFile()){actions.push({path:relative,action:'preserve',reason:'project authentication is never read or rewritten'});continue;}
  if(!existing)actions.push({path:relative,action:'create',content});
  else if(!existing.isFile()||existing.nlink!==1)actions.push({path:relative,action:'conflict',reason:'not an exclusively owned regular file'});
  else if(fs.readFileSync(target,'utf8')===content)actions.push({path:relative,action:'same'});
  else actions.push({path:relative,action:'conflict',reason:'different project-owned content'});
 }
 return actions;
}
export function applyFiles(root,actions,{dryRun=false,create=false}={}){
 const conflicts=actions.filter(x=>x.action==='conflict');
 if(conflicts.length)throw Object.assign(new Error(`${conflicts.length} conflicts; nothing was written.`),{conflicts});
 if(!dryRun){if(create&&!stat(root))fs.mkdirSync(root);for(const a of actions.filter(x=>['create','update'].includes(x.action))){const p=output(root,a.path);if(a.action==='update'&&(stat(p)?.nlink!==1||fs.readFileSync(p,'utf8')!==a.previousContent))throw new Error('Managed project record changed after preflight; inspect partial output before retry.');fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,a.content,{flag:a.action==='create'?'wx':'w'});}}
 return {created:dryRun?0:actions.filter(x=>x.action==='create').length,updated:dryRun?0:actions.filter(x=>x.action==='update').length,planned:actions.filter(x=>['create','update'].includes(x.action)).map(x=>x.path),unchanged:actions.filter(x=>['same','preserve'].includes(x.action)).length};
}
