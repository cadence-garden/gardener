// A role that only named roles may call declares them in its catalog entry (`callers`, Assistant
// Base data). `role`, `interface`, `delegate-context` and `delegate-task` refuse it to any other
// caller and say how the work goes on. The names come from the catalog, never from here.
//
// "Is this the sole writer?" is decided as Assistant Base's sole-writer hook decides it: the host
// session id or the session's own id is pinned (soleWriter.writerSessions), or the session started
// in a writer folder (soleWriter.writerDirs); an active soleWriter.off waiver switches the question
// off. tests/callers.test.cjs runs both on one table of configurations, so they cannot drift apart.
// The one difference is what a command cannot see: the host gives it no start folder unless it sets
// CLAUDE_PROJECT_DIR. With a writer folder configured and no start folder known, nothing is proven
// and --caller <role> is accepted as declared, not verified; the same without a configured writer.
// The writer setting names one role, the sole writer, so it is evidence for that role only.
// It catches a wrong handoff made in good faith. It is not a security boundary: the role's files
// stay readable and the flag can be typed. The sole-writer hook stops the write itself.
import fs from 'node:fs';
import path from 'node:path';
import {HOOK_CONFIG} from './hook-sets.mjs';
import {configRules,OWNER_COMMAND} from './hook-config.mjs';
import {packageDir} from './gardener-hooks.mjs';

export const SOLE_WRITER='publisher';

// 'writer', 'other' or 'unknown', and whether sessions alone name the writer (then a restarted
// writer needs a re-pin).
export function writerEvidence(root,env=process.env,now=new Date()){
 let cfg;
 try{cfg=JSON.parse(fs.readFileSync(path.join(root,HOOK_CONFIG),'utf8'));}
 catch(error){if(error.code==='ENOENT')return {is:'unknown'};throw Error(`${HOOK_CONFIG}: ${error.message}`);}
 if(!cfg||typeof cfg!=='object'||Array.isArray(cfg))throw Error(`${HOOK_CONFIG} must hold a JSON object.`);
 const sw=cfg.soleWriter||{},list=v=>Array.isArray(v)?v.map(String):[],sessions=list(sw.writerSessions),dirs=list(sw.writerDirs);
 if(!sessions.length&&!dirs.length||configRules(root,packageDir)?.switchOn?.(cfg,'soleWriter.off',now))return {is:'unknown'};
 const ids=[env.CLAUDE_CODE_HOST_SESSION_ID,env.CLAUDE_CODE_SESSION_ID].filter(Boolean),start=env.CLAUDE_PROJECT_DIR;
 const norm=p=>{const r=path.resolve(p);return process.platform==='win32'?r.toLowerCase():r;};
 if(ids.some(id=>sessions.includes(id))||start&&dirs.some(d=>norm(path.resolve(root,d))===norm(start)))return {is:'writer'};
 if(dirs.length&&!start||!ids.length&&!start)return {is:'unknown'};
 return {is:'other',...(dirs.length?{}:{repin:ids[0]})};
}

// null: the role is open to every caller. Otherwise {ok:true,callerCheck} or the refusal.
export function checkCaller(root,role,{caller,env=process.env}={}){
 if(!role?.callers?.length)return null;
 const {id,callers}=role,writer=callers.includes(SOLE_WRITER)?writerEvidence(root,env):{is:'unknown'},evidence=writer.is;
 if(evidence==='writer'&&(caller===undefined||caller===SOLE_WRITER))return {ok:true,callerCheck:{role:id,caller:SOLE_WRITER,status:'verified: this is the configured writer session'}};
 if(evidence!=='other'&&callers.includes(caller))return {ok:true,callerCheck:{role:id,caller,status:'declared, not verified'}};
 const to=callers[0],names=callers.join(' or ');
 return {ok:false,status:'wrong-caller',error:`Only ${names} calls ${id}. Hand the work to ${to} and go on; this is not a question for the user.`,role:id,callers,
  next:{recipient:to,command:`npm run gardener -- delegate-context ${to}`,
   handoff:`Send ${to} a request with the exact change, its target and its intent, then continue with its result. ${to} uses ${id} itself.`,
   ...(evidence==='other'?(writer.repin?{only_if_you_are:{[to]:`after a restart, propose the re-pin for the person's approval: ${OWNER_COMMAND} propose writer --session ${writer.repin}`}}:{}):{only_if_you_are:{[to]:`repeat this command with --caller ${to}`}})},
  ...(evidence==='other'?{detail:'The configured writer is another session, so --caller does not change this answer.'}:{}),writes:[]};
}
