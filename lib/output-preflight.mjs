// Assess supplied capability evidence only. This module never calls a provider.
const capabilities=new Set(['create','read','edit','address-section','address-tab','save-with-revision','readback']);
const nonempty=value=>typeof value==='string'&&value.trim().length>0;
export function outputPreflight({destination,layout,tool,observations=[],probe}={}){
 if(!nonempty(destination?.id)||!['create','edit'].includes(layout?.operation)||!['document','section','tab'].includes(layout?.addressing))throw Error('Select an exact destination, operation and document/section/tab layout.');
 if(!nonempty(tool?.id)||!nonempty(tool?.version)||!Array.isArray(tool.capabilities)||tool.capabilities.some(c=>!capabilities.has(c)))throw Error('Identify the inspected tool/schema version and declared capabilities.');
 if(!Array.isArray(observations))throw Error('Observations must be an array.');
 const required=['read',layout.operation,'readback'];
 if(layout.addressing!=='document')required.push('address-'+layout.addressing);
 if(layout.operation==='edit')required.push('save-with-revision');
 const missing=required.filter(c=>!tool.capabilities.includes(c));
 const unverified=required.filter(capability=>!observations.some(o=>o?.capability===capability&&o.result==='passed'&&o.toolId===tool.id&&o.toolVersion===tool.version&&o.destinationId===destination.id&&nonempty(o.evidence)&&nonempty(o.checkedAt)&&Number.isFinite(Date.parse(o.checkedAt))&&(capability!=='save-with-revision'||(nonempty(destination.revision)&&o.expectedRevision===destination.revision))));
 if(layout.operation==='edit'&&!nonempty(destination.revision))missing.push('current-destination-revision');
 const mutatingProbeAllowed=probe?.authorized===true&&probe?.disposable===true&&probe?.destinationId===destination.id;
 return {ok:true,readOnly:true,required,missing,unverified,declaredComplete:missing.length===0,evidenceComplete:missing.length===0&&unverified.length===0,mutatingProbeAllowed,
  limitation:'Assesses caller-supplied evidence; no live provider invocation, authorization enforcement or write/readback was performed.',
  next:missing.length?'Resolve the exact missing capabilities or select an explicitly accepted layout.':unverified.length?'Inspect scoped live receipts; mutating probes require the selected authorized disposable destination.':'Recheck destination revision at save and verify actual saved content by readback.'};
}
