// Resolve immutable execution amendments, never by "latest timestamp wins".
// Concurrent branches, conflicting revisions and account/date changes fail closed.
const amendmentKind='risk_desk_entry_revision';
const revisionToken=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(x);
const canonicalEntry=v=>Array.isArray(v)?'['+v.map(canonicalEntry).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+canonicalEntry(v[k])).join(',')+'}':JSON.stringify(v)??'null';
function resolveLinkedSource(records){
 if(!Array.isArray(records)||!records.length)throw Error('Saved confirmed execution unavailable');
 const first=records[0],original=first?.riskDeskEntry;
 if(!original||!revisionToken(original.recordId)||first.id!==original.recordId||first.status!=='live'||first.fields?.instrument!=='0DTE'||first.fields?.account!==original.accountKey||first.calendarDate!==original.entry?.date)throw Error('Invalid original execution');
 const amendments=new Map();
 for(const r of records){
  if(!r||r.id!==first.id||r.status!==first.status||r.fields?.instrument!=='0DTE'||r.fields?.account!==original.accountKey||r.calendarDate!==first.calendarDate||canonicalEntry(r.riskDeskEntry)!==canonicalEntry(original))throw Error('Conflicting original trade snapshots');
  for(const note of r.notes||[]){
   if(note?.kind!==amendmentKind)continue;
   if(!revisionToken(note.id)||!(note.parentRevisionId===null||revisionToken(note.parentRevisionId))||typeof note.basePositionId!=='string'||!note.basePositionId||note.basePositionId.length>400||!(note.returnId===null||typeof note.returnId==='string'&&note.returnId.length>0&&note.returnId.length<=160)||!Number.isSafeInteger(note.at))throw Error('Invalid execution amendment');
   const raw=note.entry;
   if(!raw||raw.recordId!==original.recordId||raw.accountKey!==original.accountKey||raw.instrument!=='0DTE'||raw.status!=='live'||raw.confirmedActualFill!==true||raw.entry?.date!==original.entry.date||raw.entry?.expiry!==original.entry.date)throw Error('Execution correction changes linked account or session; reconcile separately');
   if(amendments.has(note.id)&&canonicalEntry(amendments.get(note.id))!==canonicalEntry(note))throw Error('Conflicting execution amendment');
   amendments.set(note.id,note);
  }
 }
 let revision=null,entry=original;
 const used=new Set();
 for(;;){
  const next=[...amendments.values()].filter(n=>n.parentRevisionId===(revision?.id??null));
  if(!next.length)break;
  if(next.length!==1||used.has(next[0].id))throw Error('Concurrent execution corrections; review before syncing');
  revision=next[0];used.add(revision.id);entry=revision.entry;
 }
 if(used.size!==amendments.size)throw Error('Execution correction history incomplete');
 return {entry,revision,revisionId:revision?.id??null,original};
}

export {resolveLinkedSource,canonicalEntry,amendmentKind};
