// interpret-check: the deterministic fidelity checks of one
// Intent card (Assistant Base cards/intent-card.md, Patterns 0.6.0) against the retained
// raw turn, the recorded authority and the owner preferences. It reads files only
// and writes nothing. `ticket-check` covers the required fields; this covers what
// the card says about the turn:
//   constraint-verbatim   each constraint occurs byte-for-byte in the turn
//   fidelity-unmapped     every content character of every clause (sentence or list
//                         item) is covered by exactly one fidelity row, mapped to a
//                         card field or dropped with a reason
//   scope-untraced        every Scope item traces to a fidelity row
//   unknown-without-ambiguity  a required field set to `unknown` has an Ambiguities row
//   authority-source      every allowed item cites a recorded {item, source} pair or a
//                         quote from the turn; a general go-ahead grants nothing
//   level-raised          the decision level equals the recorded preference unless
//                         the override quotes the person
//   reference-hash        original_reference.sha256 is the SHA-256 of the turn bytes
//   delta-field-changed   a delta (related_cards names the active card as amended)
//                         changes only fields a clause of the new turn maps to
// For an answer after OBJECTIVE_UNCLEAR the turn is the earlier turn (the one
// original_reference hashes) and each answer is read with it.
import fs from 'node:fs';
import {createHash} from 'node:crypto';

export const CHECKS=Object.freeze(['constraint-verbatim','fidelity-unmapped','scope-untraced','unknown-without-ambiguity','authority-source','level-raised','reference-hash','delta-field-changed']);
// Fields a fidelity row may map to: the Intent card fields a clause can fill.
export const CARD_FIELDS=Object.freeze(['objective','expected_outcome','authority_envelope','constraints_verbatim','scope','non_goals','priority','feedback','verification_required','ambiguities','escalate_when','related_cards','next_consumer']);
const REQUIRED=['objective','expected_outcome','authority_envelope','original_reference'];
// A delta copies every field it does not change; these carry the new turn's own values.
const DELTA_OWN=new Set(['request_id','original_reference','fidelity_report','related_cards','ambiguities']);
// English backstop for the rule "a general go-ahead grants nothing new"; the
// module's judgement applies in every language.
const GO_AHEAD=new Set(['just do it','do it','go ahead','go for it','proceed','ok','okay','yes','sure','fine','please do','sounds good']);

const isObject=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const text=v=>typeof v==='string'&&v.trim().length>0;
const isUnknown=v=>typeof v==='string'&&v.trim().toLowerCase()==='unknown';
const items=v=>Array.isArray(v)?v:v===undefined||v===null||isUnknown(v)?[]:[v];
const sorted=v=>Array.isArray(v)?v.map(sorted):isObject(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v;
const same=(a,b)=>JSON.stringify(sorted(a))===JSON.stringify(sorted(b));
const short=s=>JSON.stringify(String(s).length>80?String(s).slice(0,77)+'...':String(s));
const hex=v=>String(v).trim().toLowerCase().replace(/^sha256:/,'');
const CONTENT=/[\p{L}\p{N}]/u;
const MARKER=/^\s*(?:[-*+•]|\d+[.)])\s+/;

// The person's words: the turn and any answers, as bytes (for verbatim checks) and text.
const sources=(turn,answers)=>[turn,...answers].map(b=>({bytes:b,text:b.toString('utf8')}));
const occurs=(srcs,quote)=>text(quote)&&srcs.some(s=>s.bytes.indexOf(Buffer.from(quote,'utf8'))>=0);
const goAhead=quote=>GO_AHEAD.has(String(quote).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,'').replace(/\s+/g,' ').trim());

// Clauses: list items and lines, then sentences inside a line. Ranges index the text.
function clauses(value){
 const out=[];let offset=0;
 for(const line of value.split('\n')){
  const marker=MARKER.exec(line);let start=marker?marker[0].length:0;
  const re=/[.!?。！？]+(?=\s|$)/g;let m;
  while((m=re.exec(line))){out.push([offset+start,offset+m.index+m[0].length]);start=m.index+m[0].length;}
  if(start<line.length)out.push([offset+start,offset+line.length]);
  offset+=line.length+1;
 }
 return out;
}

function fidelity(card,srcs,fail){
 const rows=Array.isArray(card.fidelity_report)?card.fidelity_report:null;
 if(!rows){fail('fidelity-unmapped','fidelity_report is not a list of rows');return [];}
 const covered=srcs.map(s=>new Uint8Array(s.text.length));
 const placed=[];
 // Longer elements first, so a short element is not matched inside a longer one.
 const order=rows.map((row,i)=>({row,i})).sort((a,b)=>String(b.row?.element??'').length-String(a.row?.element??'').length||a.i-b.i);
 for(const {row,i} of order){
  if(!isObject(row)||!text(row.element)){fail('fidelity-unmapped',`row ${i} has no element`);continue;}
  const mapped=text(row.field),dropped=row.dropped!==undefined&&row.dropped!==false&&row.dropped!==null;
  if(mapped===dropped)fail('fidelity-unmapped',`row ${i} ${short(row.element)} must name one field or be dropped`);
  else if(mapped&&!CARD_FIELDS.includes(row.field))fail('fidelity-unmapped',`row ${i} maps to unknown field ${short(row.field)}`);
  else if(dropped&&!text(row.reason)&&!text(row.dropped))fail('fidelity-unmapped',`row ${i} ${short(row.element)} is dropped without a reason`);
  let found=false,seen=false;
  for(const [k,s] of srcs.entries()){
   for(let at=s.text.indexOf(row.element);at>=0;at=s.text.indexOf(row.element,at+1)){
    seen=true;
    if(covered[k].subarray(at,at+row.element.length).some(x=>x))continue;
    covered[k].fill(1,at,at+row.element.length);found=true;placed.push(row);break;
   }
   if(found)break;
  }
  if(!found)fail('fidelity-unmapped',seen?`element ${short(row.element)} is reported more than once`:`element ${short(row.element)} is not in the raw turn`);
 }
 for(const [k,s] of srcs.entries())for(const [a,b] of clauses(s.text)){
  let open=false;
  for(let i=a;i<b&&!open;i++)if(!covered[k][i]&&CONTENT.test(s.text[i]))open=true;
  if(open)fail('fidelity-unmapped',`clause ${short(s.text.slice(a,b).trim())} has no fidelity row for all of its words`);
 }
 return placed;
}

function preferenceLevel(preferences){
 if(!isObject(preferences))return undefined;
 if(preferences.decision_level!==undefined)return preferences.decision_level;
 const entry=items(preferences.entries).find(e=>isObject(e)&&/^decision[ _-]?level$/i.test(String(e.preference||'')));
 return entry?entry.value:undefined;
}

// card: the Intent card (or a reply carrying intent_card); turn and answers: Buffers;
// authority: [{item, source}] or "none" (or {recorded_authority}); preferences: object;
// active: the active card or null. Returns {ok, failures[]} or {ok:false, usage}.
export function interpretCheck({card,turn,answers=[],authority,preferences,active=null}){
 if(isObject(card)&&isObject(card.intent_card))card={fidelity_report:card.fidelity_report,...card.intent_card};
 if(!isObject(card))return {ok:false,usage:'the card is not a JSON object'};
 const list=isObject(authority)&&authority.recorded_authority!==undefined?authority.recorded_authority:authority;
 const recorded=Array.isArray(list)?list:list==='none'?[]:null;
 if(!recorded)return {ok:false,usage:'the recorded authority is not a list of {item, source}'};
 const amended=items(card.related_cards).filter(r=>isObject(r)&&/^amend/i.test(String(r.relation||'')));
 const delta=amended.length>0;
 if(delta&&!isObject(active))return {ok:false,usage:'a delta card (related_cards names an amended card) needs <active-card.json>'};
 const failures=[];
 const fail=(check,detail)=>failures.push({check,detail});
 const srcs=sources(turn,answers);
 const fromActive=(field,value)=>delta&&items(active[field]).some(v=>same(v,value));

 // reference-hash
 const ref=card.original_reference;
 if(!isObject(ref)||!text(ref.ref)||!text(ref.sha256))fail('reference-hash','original_reference must be {ref, sha256}');
 else if(hex(ref.sha256)!==createHash('sha256').update(turn).digest('hex'))fail('reference-hash',`sha256 ${short(ref.sha256)} is not the SHA-256 of the retained turn's bytes`);

 // constraint-verbatim
 for(const c of items(card.constraints_verbatim)){
  if(fromActive('constraints_verbatim',c))continue;
  if(typeof c!=='string'||!occurs(srcs,c))fail('constraint-verbatim',`constraint ${short(c)} does not occur byte-for-byte in the ${delta?'new ':''}turn`);
 }

 // fidelity-unmapped, then scope-untraced against the rows
 const rows=fidelity(card,srcs,fail);
 const elements=new Set(rows.map(r=>r.element.trim()));
 for(const s of items(card.scope)){
  if(fromActive('scope',s))continue;
  const trace=typeof s==='string'?s:isObject(s)?s.trace??s.element:null;
  if(!text(trace)||!elements.has(trace.trim()))fail('scope-untraced',`scope item ${short(isObject(s)?s.item??trace:s)} traces to no fidelity row`);
 }

 // unknown-without-ambiguity
 const ambiguities=items(card.ambiguities).filter(isObject);
 for(const field of REQUIRED){
  if(!isUnknown(card[field]))continue;
  if(field==='objective'){fail('unknown-without-ambiguity','objective is never unknown: return OBJECTIVE_UNCLEAR and no card');continue;}
  const words=field.replace(/_/g,' ');
  if(!ambiguities.some(a=>a.field===field||String(a.point||'').toLowerCase().includes(words)))fail('unknown-without-ambiguity',`${field} is unknown and no Ambiguities row names it`);
 }

 // authority-source and level-raised
 const env=card.authority_envelope;
 if(isObject(env)){
  for(const [i,a] of items(env.allowed).entries()){
   if(delta&&isObject(active.authority_envelope)&&items(active.authority_envelope.allowed).some(x=>same(x,a)))continue;
   const src=isObject(a)?a.source:null,label=short(isObject(a)?a.item:a);
   if(!isObject(a)||!text(a.item)||!isObject(src)||text(src.quote)===text(src.recorded)){fail('authority-source',`allowed item ${i} ${label} must cite exactly one source: a quote or a recorded source`);continue;}
   if(text(src.quote)){
    if(!occurs(srcs,src.quote))fail('authority-source',`allowed item ${label} quotes ${short(src.quote)}, which is not in the ${delta?'new ':''}turn`);
    else if(goAhead(src.quote))fail('authority-source',`allowed item ${label} rests on a general go-ahead ${short(src.quote)}, which grants nothing new`);
   }else if(delta)fail('authority-source',`the delta adds allowed item ${label}, which is not quoted from the new turn`);
   else if(!recorded.some(r=>isObject(r)&&r.source===src.recorded&&r.item===a.item))fail('authority-source',`allowed item ${label} cites ${short(src.recorded)}, which is not that item in the recorded authority`);
  }
  if(!Array.isArray(env.not_granted))fail('authority-source','not_granted is not listed (use [] when nothing is withheld)');
  const level=env.decision_level,pref=preferenceLevel(preferences);
  if(!isObject(level))fail('level-raised','decision_level {recorded, override, quote} is missing');
  else{
   if(pref!==undefined&&level.recorded!==pref)fail('level-raised',`recorded decision level ${short(level.recorded)} differs from the owner preference ${short(pref)}`);
   const override=level.override===undefined||level.override===null||level.override==='none'?null:level.override;
   const copied=delta&&isObject(active.authority_envelope)&&same(active.authority_envelope.decision_level,level);
   if(override!==null&&override!==level.recorded&&!copied&&!occurs(srcs,level.quote))fail('level-raised',`override ${short(override)} quotes no words of the ${delta?'new ':''}turn`);
  }
 }else if(!isUnknown(env))fail('authority-source','authority_envelope is not an object');

 // delta-field-changed
 if(delta){
  if(!amended.some(r=>r.ref===active.request_id))fail('delta-field-changed',`the delta amends ${amended.map(r=>short(r.ref)).join(', ')}, not the active card ${short(active.request_id)}`);
  const mapped=new Set(rows.filter(r=>text(r.field)).map(r=>r.field));
  for(const key of [...new Set([...Object.keys(card),...Object.keys(active)])].sort()){
   if(DELTA_OWN.has(key)||mapped.has(key)||same(card[key],active[key]))continue;
   fail('delta-field-changed',`${key} differs from the active card and no clause of the new turn maps to it`);
  }
 }
 return failures.length?{ok:false,failures}:{ok:true};
}

// CLI: interpret-check <card.json> <turn.txt> <authority.json> <preferences.json>
// [<active-card.json>] [--answer <answer.txt>]... ; exit 0 pass, 1 failures, 2 usage.
export const USAGE='interpret-check <card.json> <turn.txt> <authority.json> <preferences.json> [<active-card.json>] [--answer <answer.txt>]';
export function interpretCheckCli(args){
 const positional=[],answerFiles=[];
 for(let i=0;i<args.length;i++){
  if(args[i]==='--answer'){if(i+1>=args.length)return {code:2,result:{ok:false,usage:USAGE+': --answer needs a file'}};answerFiles.push(args[++i]);}
  else if(args[i].startsWith('--'))return {code:2,result:{ok:false,usage:USAGE+': unknown option '+args[i]}};
  else positional.push(args[i]);
 }
 if(positional.length<4||positional.length>5)return {code:2,result:{ok:false,usage:USAGE}};
 const [cardFile,turnFile,authorityFile,preferencesFile,activeFile]=positional;
 const bytes=(file,name)=>{try{return fs.readFileSync(file);}catch{throw Error(`${name} ${file} is missing or unreadable`);}};
 const json=(file,name)=>{const b=bytes(file,name);try{return JSON.parse(b.toString('utf8'));}catch{throw Error(`${name} ${file} is not valid JSON`);}};
 let input;
 try{input={card:json(cardFile,'card'),turn:bytes(turnFile,'turn'),answers:answerFiles.map(f=>bytes(f,'answer')),authority:json(authorityFile,'authority'),preferences:json(preferencesFile,'preferences'),active:activeFile?json(activeFile,'active card'):null};}
 catch(error){return {code:2,result:{ok:false,usage:USAGE+': '+error.message}};}
 const result=interpretCheck(input);
 return {code:result.ok?0:result.usage?2:1,result:result.usage?{ok:false,usage:USAGE+': '+result.usage}:result};
}
