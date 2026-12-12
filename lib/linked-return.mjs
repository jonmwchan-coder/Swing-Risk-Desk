// Explicit erroneous-entry return. This module only prepares/validates a
// narrowly scoped transition; the database owns the atomic ledger mutation.
import {normalizeLinkedEntry} from './linked-entry.mjs';
import {intradayHistoryStatus,isIntraday} from './intraday.mjs';
const txs=p=>[...(p?.fills||[]),...(p?.exits||[])];
const hasBroker=p=>txs(p).some(t=>t.broker!=null);
const belongs=(id,root)=>typeof id==='string'&&(id===root||id.startsWith(root+':rev:'));
const root=t=>String(t||'').toUpperCase()==='SPX'?'SPXW':String(t||'').toUpperCase();
const same=(a,b)=>a===b;
const nullable=x=>x??null;
function checkPosition(c){
 const {state,receipt:r,link}=c||{};
 if(!r||r.status!=='accepted'||!link?.enabled||r.portfolioId!==link.portfolioId||r.marketAccountKey!==link.marketAccountKey||!belongs(r.positionId,r.identity)||!Number.isSafeInteger(c.revision))throw Error('Current provisional receipt required');
 const accounts=state.accounts.filter(a=>a.id===link.portfolioId);
 if(accounts.length!==1||!isIntraday(accounts[0]))throw Error('Linked 0DTE portfolio unavailable');
 const a=accounts[0],matches=state.positions.filter(p=>p.id===r.positionId);
 if(matches.length!==1)throw Error('Linked position not active');
 const p=matches[0],f=p.fills?.[0],sig=JSON.parse(r.signature);
 if(p.accountId!==a.id||p.externalId!==p.id||p.source!=='Market State 0DTE provisional'||p.fills?.length!==1||!Array.isArray(p.exits)||p.exits.length||hasBroker(p)||!f||f.id!==p.id+':fill')throw Error('Broker fills or exits require reconciliation');
 if(sig.identity!==r.identity||sig.portfolioId!==a.id||sig.marketAccountKey!==link.marketAccountKey||
 !same(p.ticker,sig.ticker)||!same(p.optionType,sig.optionType)||Number(p.strike)!==sig.strike||p.expiry!==sig.expiry||f.date!==sig.date||f.time!==sig.time||Number(f.qty)!==sig.qty||Number(f.price)!==sig.price||Number(p.stressPct)!==sig.stressPct||nullable(p.plannedLossPct)!==nullable(sig.plannedLossPct)||p.fixedReserveCad!=null||!(Number(f.fx)>0))throw Error('Desk execution differs from the confirmed provisional entry');
 const archive=state.archive||[];
 if(state.positions.some(x=>x.id!==p.id&&(belongs(x.id,r.identity)||belongs(x.externalId,r.identity))))throw Error('Multiple active linked versions require reconciliation');
 if(archive.some(x=>belongs(x.positionId,r.identity)&&(x.kind==='transaction'&&(x.record?.side==='SELL'||x.record?.tx?.broker!=null)||x.kind==='position'&&(hasBroker(x.record)||x.record?.exits?.length||x.record?.accountId!==a.id))))throw Error('Prior execution evidence requires reconciliation');
 if(archive.some(x=>x.positionId===p.id&&x.marketStateReturn&&!x.restoredAt&&!x.redoDiscardedAt))throw Error('Conflicting active return history');
 const relevant=x=>x.accountId===a.id||!!a.brokerAccountId&&state.accounts.some(y=>y.id===x.accountId&&y.brokerAccountId===a.brokerAccountId);
 if([...state.positions,...archive.filter(x=>x.kind==='position').map(x=>x.record).filter(Boolean)].some(x=>x.id!==p.id&&relevant(x)&&hasBroker(x)&&root(x.ticker)===root(p.ticker)&&x.expiry===p.expiry&&Number(x.strike)===Number(p.strike)))throw Error('Potential matching brokerage execution requires reconciliation');
 const h=intradayHistoryStatus(state,a.id,p.id);
 if(!h.canUndo||h.undoLabel!=='entry')throw Error('Entry is not eligible for undo');
 return p;
}
export function returnEligible(c){try{checkPosition(c);return true;}catch{return false;}}
// A pre-upgrade Desk Undo can leave an unmarked tombstone. Never regard it
// as an acknowledged return, or release capacity, merely because it exists.
// An explicit new confirmation and exact source/ledger checks are required.
export function legacyReturnCandidate(c){
 try{
  const r=c?.receipt,state=c?.state;
  if(!r||r.status!=='accepted'||!state||state.positions.some(p=>belongs(p.id,r.identity)||belongs(p.externalId,r.identity)))return null;
  const candidates=(state.archive||[]).filter(x=>x.kind==='position'&&x.positionId===r.positionId&&!x.restoredAt&&!x.redoDiscardedAt);
  if(candidates.length!==1)return null;
  const item=candidates[0];
  if(item.intradayUndo!==true||item.marketStateReturn!=null||item.marketStateSupersededBy||item.mergedIntoPositionId||item.reconciledIntoPositionId||typeof item.id!=='string'||!item.id||item.id.length>160)return null;
  // Reuse the exact active-position return validator without mutating the ledger.
  const hypothetical={...state,positions:[...state.positions,item.record],archive:state.archive.filter(x=>x.id!==item.id)};
  checkPosition({...c,state:hypothetical});
  return item;
 }catch{return null;}
}
export async function confirmLegacyReturn(repository,owner,source,expected,{now=()=>Date.now()}={}){
 const raw=source?.entry;
 if(!raw||source.executionEvidence||expected?.confirmedErroneous!==true||!Number.isSafeInteger(expected.ledgerRevision)||expected.ledgerRevision<0||typeof expected.returnId!=='string'||!expected.returnId||expected.returnId.length>160)throw Error('Confirm the erroneous provisional entry and refresh its receipt');
 const c=await repository.readLinkedContext({marketOwnerId:owner,marketAccountKey:raw.accountKey,recordId:raw.recordId});
 const r=c?.receipt;
 if(!c?.link?.enabled||c.link.marketOwnerId!==owner||c.link.marketAccountKey!==raw.accountKey||!Number.isSafeInteger(c.mappingVersion)||c.mappingVersion<1||!r||r.status!=='accepted'||r.positionId!==expected.positionId||(r.entryRevisionId??null)!==(source.revisionId??null)||r.signature!==JSON.stringify(normalizeLinkedEntry(c.link,raw,now())))throw Error('Stale execution receipt; refresh before recovering');
 if(c.revision!==expected.ledgerRevision)throw Error('Desk ledger changed; refresh and reconfirm');
 const item=legacyReturnCandidate(c);
 // This single unresolved receipt is the legacy tombstone being repaired.
 // Any additional unresolved source or broker acknowledgement still blocks it.
 if(!item||item.id!==expected.returnId||c.unresolvedReceipts!==1)throw Error('Legacy undo is not eligible for recovery; reconcile first');
 const out=await repository.confirmLegacyReturn({marketOwnerId:owner,marketAccountKey:raw.accountKey,portfolioId:c.link.portfolioId,mappingVersion:c.mappingVersion,expectedRevision:c.revision,identity:r.identity,positionId:r.positionId,entryRevisionId:source.revisionId??null,signature:r.signature,returnId:item.id});
 if(out?.status!=='committed'||out.returnId!==item.id||out.ledgerRevision!==c.revision+1)throw Error('Legacy return not acknowledged; refresh the receipt');
 return {status:'returned',receipt:{...r,status:'returned',returnId:item.id,ledgerRevision:out.ledgerRevision,returnEligible:false},replayed:false};
}
export function sourceHasExecutionEvidence(records){
 // Even an earlier mapping or exit report is evidence. An unmatch/edit is
 // never authorization to erase a financial execution.
 return records.some(r=>!!r?.brokerMatch||!!r?.fills?.length||(r?.notes||[]).some(n=>n?.kind==='manual_exit_time'||n?.kind==='broker_mapping'&&(n.match||n.previousMatch)));
}
export async function returnLinkedEntry(repository,marketOwnerId,source,expected,{now=()=>Date.now()}={}){
 const raw=source?.entry;
 if(!raw||source.executionEvidence||expected?.confirmedErroneous!==true||!Number.isSafeInteger(expected.ledgerRevision)||expected.ledgerRevision<0||typeof expected.positionId!=='string'||expected.positionId.length>400)throw Error('Explicit erroneous provisional entry confirmation required');
 const c=await repository.readLinkedContext({marketOwnerId,marketAccountKey:raw.accountKey,recordId:raw.recordId});
 if(!c?.link?.enabled||c.link.marketOwnerId!==marketOwnerId||c.link.marketAccountKey!==raw.accountKey||!Number.isSafeInteger(c.mappingVersion)||c.mappingVersion<1)throw Error('No active verified account link');
 const receipt=c.receipt,payload=normalizeLinkedEntry(c.link,raw,now());
 if(!receipt||receipt.identity!==payload.identity||receipt.signature!==JSON.stringify(payload)||receipt.positionId!==expected.positionId||(receipt.entryRevisionId??null)!==(source.revisionId??null)||receipt.status!=='accepted')throw Error('Stale execution revision; refresh before returning');
 // An exact request may be replayed only while its own return remains current.
 // No automatic retry with a newer revision, even after a lost acknowledgement.
 const returned=(c.state.archive||[]).filter(a=>a.kind==='position'&&a.positionId===expected.positionId&&a.marketStateReturn&&!a.restoredAt&&!a.redoDiscardedAt);
 if(!c.state.positions.some(p=>p.id===expected.positionId)&&returned.length===1&&returned[0].marketStateReturnExpectedRevision===expected.ledgerRevision){
  return {status:'returned',receipt:{...receipt,status:'returned',returnId:returned[0].id,ledgerRevision:c.revision,returnEligible:false},replayed:true};
 }
 if(c.revision!==expected.ledgerRevision)throw Error('Desk ledger changed; refresh and reconfirm the return');
 if(c.unresolvedReceipts!==0)throw Error('Unresolved execution or import; reconcile before returning');
 checkPosition(c);
 const out=await repository.returnEntry({marketOwnerId,marketAccountKey:raw.accountKey,portfolioId:c.link.portfolioId,mappingVersion:c.mappingVersion,expectedRevision:c.revision,identity:receipt.identity,positionId:receipt.positionId,entryRevisionId:source.revisionId??null,signature:receipt.signature});
 if(out?.status!=='committed'||typeof out.returnId!=='string'||out.ledgerRevision!==c.revision+1)throw Error('Return not confirmed; refresh and reconfirm');
 return {status:'returned',receipt:{...receipt,status:'returned',returnId:out.returnId,ledgerRevision:out.ledgerRevision,returnEligible:false},replayed:false};
}
