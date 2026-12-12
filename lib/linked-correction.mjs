// Prepare a replacement only for a known, erroneous, single-fill provisional
// entry. Preserve the logical source identity and never change verified fills.
import {normalizeLinkedEntry,prepareLinkedEntry} from './linked-entry.mjs';
import {calculatePosition} from './risk.mjs';
import {canonicalEntry} from './linked-revisions.mjs';
const clone=x=>structuredClone(x);
const belongs=(root,id)=>typeof id==='string'&&(id===root||id.startsWith(root+':rev:'));
const verified=p=>[...(p?.fills||[]),...(p?.exits||[])].some(t=>!!t.broker);
const single=p=>p?.source==='Market State 0DTE provisional'&&p.fills?.length===1&&!p.exits?.length&&!verified(p);
const revisionKey=x=>x??null;
export function prepareLinkedCorrection(context,source,{now=Date.now()}={}){
 const {state,link,receipt,revision}=context||{},note=source?.revision;
 if(!receipt||receipt.status!=='accepted'||!note||source.revisionId!==note.id||!Number.isSafeInteger(revision))throw Error('Accepted linked provisional entry and saved correction required');
 const payload=normalizeLinkedEntry(link,source.entry,now),root=payload.identity,signature=JSON.stringify(payload);
 if(receipt.identity!==root||receipt.portfolioId!==link.portfolioId||receipt.marketAccountKey!==link.marketAccountKey)throw Error('Receipt scope mismatch');
 if(receipt.entryRevisionId===note.id&&receipt.signature===signature)return {replayed:true};
 if(revisionKey(receipt.entryRevisionId)!==note.parentRevisionId||receipt.positionId!==note.basePositionId||!belongs(root,receipt.positionId))throw Error('Stale correction; refresh current receipt');
 if(receipt.signature===signature)throw Error('Unchanged execution should be restored, not corrected');
 const prior=JSON.parse(receipt.signature),oldId=receipt.positionId;
 if(payload.date!==prior.date||payload.expiry!==prior.expiry)throw Error('Changing trading session requires reconciliation');
 const archive=state.archive||[],active=state.positions.filter(p=>p.id===oldId);
 const returns=archive.filter(a=>a.kind==='position'&&a.positionId===oldId&&a.marketStateReturn===true&&!a.restoredAt&&!a.redoDiscardedAt);
 let old,returned=null;
 if(note.returnId===null&&active.length===1&&returns.length===0)old=active[0];
 else if(note.returnId&&active.length===0&&returns.length===1&&returns[0].id===note.returnId){returned=returns[0];old=returned.record;}
 else throw Error('Return or active position changed; refresh before correcting');
 if(!single(old)||old.id!==oldId||old.accountId!==link.portfolioId)throw Error('Actual exits or broker-verified fills require reconciliation');
 const f=old.fills[0];
 if(old.ticker!==prior.ticker||old.optionType!==prior.optionType||Number(old.strike)!==prior.strike||old.expiry!==prior.expiry||f.date!==prior.date||f.time!==prior.time||Number(f.qty)!==prior.qty||Number(f.price)!==prior.price||Number(old.stressPct)!==prior.stressPct||revisionKey(old.plannedLossPct)!==revisionKey(prior.plannedLossPct)||old.fixedReserveCad!=null||!(Number(f.fx)>0))throw Error('Desk position no longer matches the last provisional execution; reconcile separately');
 const related=archive.filter(a=>belongs(root,a.positionId));
 if(related.some(a=>a.kind==='transaction'&&(a.record?.side==='SELL'||a.record?.tx?.broker)||a.kind==='position'&&(!single(a.record)||a.record.accountId!==link.portfolioId)))throw Error('Earlier executions require reconciliation');
 // Exclude only the explicitly superseded, unverified lineage during overlap
 // checking. All unrelated positions and all broker evidence remain protected.
 const validation=clone(state);
 validation.positions=validation.positions.filter(p=>p.id!==oldId);
 if(validation.positions.some(p=>belongs(root,p.id)))throw Error('Multiple active linked versions require reconciliation');
 validation.archive=(validation.archive||[]).filter(a=>!(a.kind==='position'&&belongs(root,a.positionId)));
 const proposed=prepareLinkedEntry(validation,link,source.entry,{sourceRevision:revision,now});
 if(proposed.receipt.status!=='accepted'||!proposed.nextState)throw Error(proposed.receipt.reason||'Correction needs review');
 const position=proposed.nextState.positions.find(p=>p.id===root);
 const account=state.accounts.find(a=>a.id===link.portfolioId);
 if(!account||(account.intradaySessions||[]).filter(x=>x.date===payload.date).length!==1)throw Error('Original daily risk session must be retained');
 const newId=root+':rev:'+note.id;
 if(state.positions.some(p=>p.id===newId)||archive.some(a=>a.positionId===newId||a.record?.id===newId))throw Error('Correction identity already exists in history');
 position.id=newId;position.externalId=newId;position.fills[0].id=newId+':fill';
 // Keep historical FX; unchanged quantity retains its original estimated fee.
 position.fills[0].fx=f.fx;
 if(position.fills[0].qty===f.qty)position.fills[0].fee=f.fee;
 const metrics=calculatePosition(position,account,payload.date);
 if(metrics.issues.length||!Number.isFinite(metrics.reserveCad))throw Error('Invalid replacement economics');
 return {position,receipt:{...proposed.receipt,positionId:newId,entryRevisionId:note.id,previousPositionId:oldId,reserveCad:metrics.reserveCad},parentRevisionId:note.parentRevisionId,basePositionId:oldId,returnId:note.returnId,warnings:proposed.warnings};
}
