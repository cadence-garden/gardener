// Runs several npm queries side by side and prints their answers as one JSON list. npm needs seconds
// for its own start, so one after the other they take far longer than the registry does.
// node npm-together.mjs '{"entry": "<npm-cli.js or null>", "calls": [["view", …], …], "ms": 10000}'
import {spawn} from 'node:child_process';

const {entry,calls,ms}=JSON.parse(process.argv[2]);
const one=args=>new Promise(done=>{
 const child=spawn(entry?process.execPath:'npm',entry?[entry,...args]:args,{windowsHide:true,stdio:['ignore','pipe','ignore']});
 const parts=[];let over=false;
 const end=ok=>{if(over)return;over=true;clearTimeout(timer);done({ok,out:ok?Buffer.concat(parts).toString('utf8'):''});};
 // A stopped npm gets a moment to end, so that nothing of it stays behind.
 const timer=setTimeout(()=>{child.kill();setTimeout(()=>end(false),1000);},ms);
 child.stdout.on('data',d=>parts.push(d));
 child.on('error',()=>end(false));
 child.on('close',code=>end(code===0));
});
const answers=await Promise.all(calls.map(one));
process.stdout.write(JSON.stringify(answers),()=>process.exit(0));
