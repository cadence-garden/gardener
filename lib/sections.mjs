// One text, read in pieces: a loading map names the sections that belong to a later moment, and the
// rest stays at the start. Nothing is reworded: the pieces together are the text, letter for letter.

// [{heading, text}] in order; the part before the first `## ` heading has no heading.
export function sectionsOf(content){
 return content.split(/^(?=## )/m).map(text=>({heading:text.startsWith('## ')?text.slice(3).split('\n')[0].trim():'',text}));
}

// `groups`: [{id, texts:[path | {path, sections:[heading]}]}]. Returns {kept, taken}: `taken` maps a
// group to its pieces. A heading that the installed text does not have moves nothing: the whole
// text then stays at the start, which is longer but never less.
export function take(resource,groups){
 const whole=groups.find(g=>g.texts.includes(resource.path));
 if(whole)return {kept:null,taken:new Map([[whole.id,resource]])};
 const wanted=new Map();
 for(const g of groups)for(const t of g.texts)if(t.path===resource.path)for(const h of t.sections)wanted.set(h,g.id);
 if(!wanted.size||typeof resource.content!=='string')return {kept:resource,taken:new Map()};
 const all=sectionsOf(resource.content),found=new Set(all.map(s=>s.heading));
 if([...wanted.keys()].some(h=>!found.has(h)))return {kept:resource,taken:new Map()};
 const taken=new Map();
 for(const id of new Set(wanted.values())){
  const mine=all.filter(s=>wanted.get(s.heading)===id);
  taken.set(id,{...resource,sections:mine.map(s=>s.heading),content:mine.map(s=>s.text).join('')});
 }
 const rest=all.filter(s=>!wanted.has(s.heading));
 return {kept:rest.some(s=>s.text.trim())?{...resource,later_sections:[...wanted.keys()],content:rest.map(s=>s.text).join('')}:null,taken};
}
