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
