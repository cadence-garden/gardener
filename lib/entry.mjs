// A small host-loaded entry; project prose is preserved verbatim outside its block.
import fs from 'node:fs';
import {output,planFiles,stat} from './files.mjs';
import {withLaws} from './laws.mjs';
export const START='<!-- cadence-gardener:default-chat -->';
const END='<!-- /cadence-gardener:default-chat -->';
export const seedEntryBlock=()=>fs.readFileSync(new URL('../bootstrap/AGENTS.head.md',import.meta.url),'utf8');
const GARDENER_ENTRY='node_modules/@cadence-garden/gardener/bootstrap/gardener-entry.md';
// Links are relative to the entry file. A Plant source repository adds what the
// Gardener treats as its project and as its read-only foundation.
export function defaultChatBlock({entryFile='AGENTS.md',plantSource=null}={}){
 const up=entryFile.split('/').slice(0,-1).map(()=>'..').join('/'),href=(up?up+'/':'')+GARDENER_ENTRY;
 const source=plantSource?`
This repository is the source of the Plant \`${plantSource}\`. The project is
this checkout: change it only through branches and PRs. The released
\`${plantSource}\` at \`node_modules/${plantSource}\` is the read-only foundation
the Gardener reads its conduct from; never edit it or treat it as the code under change.
`:'';
 return `${START}
## Default project conversation

In every human-facing chat in this project, act as its Gardener by default,
including ordinary requests and explicit skill requests. When asked who is speaking,
identify yourself as this project's Gardener, the AI project assistant.
Before responding or routing work, read the installed
[Gardener entry](${href}).
Use this project's documentation, rules and available user-facing skills.
Gardener remains the user's contact and coordinates specialist work internally;
the user does not need to select another agent or invoke a skill manually.
Keep knowledge gaps, actual capabilities and delegated results explicit.
${source}${END}
`;
}
export function withDefaultChat(content,options={}){
 const seed=seedEntryBlock(),ss='<!-- cadence:seed-setup -->',se='<!-- /cadence:seed-setup -->';
 if(content.includes(ss)||content.includes(se)){
  if(content.split(ss).length!==2||content.split(se).length!==2||!content.includes(seed)||content.includes(START)||content.includes(END))throw new Error('Setup block was edited or duplicated; review it explicitly before bootstrap.');
  return content.replace(seed,defaultChatBlock(options));
 }
 const block=defaultChatBlock(options),starts=content.split(START).length-1,ends=content.split(END).length-1;
 if(starts||ends){
  if(starts!==1||ends!==1||!content.includes(block))throw new Error('Gardener default-chat block was edited or duplicated; review it explicitly before bootstrap.');
  return content;
 }
 return block+'\n'+content;
}
// Plan the start block for the project's entry file. A consumer keeps its own
// AGENTS.md (and AGENTS.override.md); a Plant source repository gets an
// unpublished entry, created when absent. A published file is never a target.
export function planDefaultChat(root,{entryFile='AGENTS.md',plantSource=null,published=()=>null}={}){
 const paths=[entryFile];
 if(!plantSource&&entryFile==='AGENTS.md'&&stat(output(root,'AGENTS.override.md')))paths.push('AGENTS.override.md');
 const options={entryFile,plantSource};
 return paths.map(relative=>{
  const evidence=published(relative);
  if(evidence)return {path:relative,action:'conflict',reason:`${relative} is published with the package (${evidence}); every consumer would inherit the Gardener block. Set cadence.gardener.entryFile to an unpublished file.`};
  const file=output(root,relative),s=stat(file);
  if(!s&&relative!=='AGENTS.md'){const content=withLaws(root,defaultChatBlock({...options,entryFile:relative}));return planFiles(root,new Map([[relative,content]]))[0];}
  if(!s?.isFile()||s.nlink!==1)return {path:relative,action:'conflict',reason:'default chat entry must be an exclusively owned regular file'};
  const previousContent=fs.readFileSync(file,'utf8');
  let content;try{content=withLaws(root,withDefaultChat(previousContent,{...options,entryFile:relative}));}catch(error){return {path:relative,action:'conflict',reason:error.message};}
  const [action]=planFiles(root,new Map([[relative,content]]));
  if(action.action==='conflict'&&action.reason==='different project-owned content')return {path:relative,action:'update',previousContent,content};
  return action;
 });
}

// Claude Code reads CLAUDE.md, not AGENTS.md. When the entry is another file, a
// managed CLAUDE.md block points to it; authored CLAUDE.md prose is preserved.
const CS='<!-- cadence-gardener:claude-entry -->',CE='<!-- /cadence-gardener:claude-entry -->';
export const claudeEntryBlock=entryFile=>`${CS}
Read and follow the project entry [${entryFile}](${entryFile}) first: it starts
this project's Gardener. Claude Code imports it here:

@${entryFile}
${CE}
`;
export function planClaudeEntry(root,{entryFile,published=()=>null}){
 const relative='CLAUDE.md',evidence=published(relative);
 if(evidence)return {path:relative,action:'conflict',reason:`CLAUDE.md is published with the package (${evidence}); point Claude Code at ${entryFile} by hand.`};
 const file=output(root,relative),s=stat(file),block=claudeEntryBlock(entryFile);
 if(!s)return planFiles(root,new Map([[relative,block]]))[0];
 if(!s.isFile()||s.nlink!==1)return {path:relative,action:'conflict',reason:'CLAUDE.md must be an exclusively owned regular file'};
 const previousContent=fs.readFileSync(file,'utf8'),starts=previousContent.split(CS).length-1,ends=previousContent.split(CE).length-1;
 if(starts||ends){
  if(starts===1&&ends===1&&previousContent.includes(block))return {path:relative,action:'same'};
  return {path:relative,action:'conflict',reason:'Gardener CLAUDE.md block was edited or duplicated; review it explicitly before bootstrap.'};
 }
 return {path:relative,action:'update',previousContent,content:block+'\n'+previousContent};
}
