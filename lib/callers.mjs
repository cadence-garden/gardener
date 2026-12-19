// A role that only named roles may call declares them in its catalog entry (`callers`, Assistant
// Base data). `role`, `interface`, `delegate-context` and `delegate-task` refuse it to any other
// caller and say how the work goes on. The names come from the catalog, never from here.
//
// What a command can know about its caller:
//   - a pinned writer session (soleWriter.writerSessions) matches the host session id: verified;
//   - sessions are pinned, no writer folder is set, and the id is another one: not the caller,
//     whatever --caller says;
//   - a writer folder (soleWriter.writerDirs): the host gives a command no start folder unless it
//     sets CLAUDE_PROJECT_DIR, so without it the folder proves nothing here;
//   - otherwise --caller <role> is accepted as declared, not verified.
// The writer setting names one role, the sole writer, so it is evidence for that role only.
// It catches a wrong handoff made in good faith. It is not a security boundary: the role's files
// stay readable and the flag can be typed. The sole-writer hook stops the write itself.
import fs from 'node:fs';
import path from 'node:path';
import {HOOK_CONFIG} from './hook-sets.mjs';

export const SOLE_WRITER='publisher';

function writerEvidence(root,env){
 let sw;
 try{sw=JSON.parse(fs.readFileSync(path.join(root,HOOK_CONFIG),'utf8')).soleWriter||{};}
 catch(error){if(error.code==='ENOENT')return 'unknown';throw Error(`${HOOK_CONFIG}: ${error.message}`);}
 const list=v=>Array.isArray(v)?v.map(String):[],sessions=list(sw.writerSessions),dirs=list(sw.writerDirs);
 if(!sessions.length&&!dirs.length)return 'unknown';
 const id=env.CLAUDE_CODE_HOST_SESSION_ID,start=env.CLAUDE_PROJECT_DIR;
 const norm=p=>{const r=path.resolve(p);return process.platform==='win32'?r.toLowerCase():r;};
 if(id&&sessions.includes(id))return 'writer';
 if(start&&dirs.some(d=>norm(path.resolve(root,d))===norm(start)))return 'writer';
 if(dirs.length&&!start)return 'unknown';
 return id||start?'other':'unknown';
}

// null: the role is open to every caller. Otherwise {ok:true,callerCheck} or the refusal.
export function checkCaller(root,role,{caller,env=process.env}={}){
 if(!role?.callers?.length)return null;
 const {id,callers}=role,evidence=callers.includes(SOLE_WRITER)?writerEvidence(root,env):'unknown';
 if(evidence==='writer'&&(caller===undefined||caller===SOLE_WRITER))return {ok:true,callerCheck:{role:id,caller:SOLE_WRITER,status:'verified: this is the configured writer session'}};
 if(evidence!=='other'&&callers.includes(caller))return {ok:true,callerCheck:{role:id,caller,status:'declared, not verified'}};
 const to=callers[0],names=callers.join(' or ');
 return {ok:false,status:'wrong-caller',error:`Only ${names} calls ${id}. Hand the work to ${to} and go on; this is not a question for the user.`,role:id,callers,
  next:{recipient:to,command:`npm run gardener -- delegate-context ${to}`,
   handoff:`Send ${to} a request with the exact change, its target and its intent, then continue with its result. ${to} uses ${id} itself.`,
   ...(evidence==='other'?{}:{only_if_you_are:{[to]:`repeat this command with --caller ${to}`}})},
  ...(evidence==='other'?{detail:'The configured writer is another session, so --caller does not change this answer.'}:{}),writes:[]};
}
