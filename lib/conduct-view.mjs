// What the `conduct` command prints. A host moves a long command output into a file and shows
// only its first part, so the order and the size of this receipt decide what the assistant reads:
// identity, what to do next, the hard boundaries and the route command come first, the core texts
// next, a short module index after them. Nothing is dropped without a pointer to it.

// Claude Code moves a command output of about 30,000 characters into a file. The receipt without
// --contexts stays below this, with room to spare.
export const RECEIPT_LIMIT=24000;

// The boundaries that hold before any module is loaded. The core text explains them; they are
// repeated here so that they never depend on how much of the output the host shows.
export const BOUNDARIES=Object.freeze([
 'Only Publisher writes to providers (issues, comments, boards, pull requests, releases and the like). Send Publisher a request; never write there yourself, and never call a role marked as called only by Publisher.',
 'Never bypass a denial, weaken security, read secrets or change installed packages.',
 'Stay inside this project unless the user explicitly names another place.',
 'Exploring is not permission to change; reviewing is not permission to merge or release.',
 'Only you ask the user, and only what only the user holds; a delegate asks you.',
]);

export const ROUTE='For a request that may match a Skill or Flow (for example: review a pull request, plan a sprint), run `npm run gardener -- route "<the request in the user\'s words>"` before you choose a module or delegate. `run`: use that Skill. `publish`: hand the write to Publisher. `ask` or `none`: settle it yourself first from the request, the project and `skills`; ask the user only for what only the user holds. The module index below does not list Skills.';

// One line per active mode, ahead of everything else; the full rules are in execution_mode and unattended.
export const activeRules=(test,unattended)=>[
 ...(test.active?['Test mode: make no writes, messages or other effects; read execution_mode below before you act.']:[]),
 ...(unattended.active?['Unattended run: never ask the user and never wait; park the question and go on (see unattended below).']:[]),
];

const prefixOf=id=>id.split('.')[0];
const short=m=>({id:m.id,triggers:m.triggers,...(m.owner&&m.owner!=='@cadence-garden/gardener'?{owner:m.owner}:{})});

// The receipt's index: the modules conduct itself can load, and the roles whose own modules load
// only with the role. `conduct --catalog [role or module]` prints every entry in full.
export function conductIndex(context){
 const {roleCatalog=[],contextProfile,gardenerContext,resources,...rest}=context;
 const roles=new Map(roleCatalog.map(r=>[r.id,r]));
 const own=contextProfile.catalog.filter(m=>!roles.has(prefixOf(m.id)));
 const restricted=Object.fromEntries(roleCatalog.filter(r=>r.callers?.length).map(r=>[r.id,'called only by '+r.callers.join(', ')]));
 const {catalog:_,...profile}=contextProfile,{catalog:core,...gardener}=gardenerContext;
 return {resources,...rest,
  gardenerContext:{...gardener,catalog:core.map(short)},
  contextProfile:{...profile,catalog:own.map(({id,triggers})=>({id,triggers})),
   roleModules:{roles:[...roles.keys()],...(Object.keys(restricted).length?{restricted}:{}),load:'A role loads its own modules: role <id> --contexts <operation>.'},
   full:'npm run gardener -- conduct --catalog [<role or module id>]'}};
}

// Every catalog entry in full, or only those of one role, one module family or one module.
export function fullCatalog(context,filter){
 const all=[...context.gardenerContext.catalog.map(m=>({owner:'@cadence-garden/gardener',...m})),...context.contextProfile.catalog];
 const entries=typeof filter==='string'?all.filter(m=>m.id===filter||m.id.startsWith(filter+'.')):all;
 if(!entries.length)throw Error('No catalog entry matches: '+filter);
 return entries;
}

// Keeps the receipt under the limit: the longest project texts give way to a pointer, largest
// first. Package texts always stay.
export function fit(value,limit=RECEIPT_LIMIT){
 const resources=value.resources.map(r=>({...r}));
 const result={...value,resources};
 const project=resources.filter(r=>r.layer==='project'&&typeof r.content==='string').sort((a,b)=>b.content.length-a.content.length);
 for(const r of project){
  if(JSON.stringify(result).length<limit)break;
  const {length}=r.content;delete r.content;
  r.omitted=`${length} characters, left out to keep this receipt short; read this file before you act.`;
 }
 return result;
}
