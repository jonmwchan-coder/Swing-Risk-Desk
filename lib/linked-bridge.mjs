// Bridge orchestration; never use a raw cross-app snapshot-save API.
// Production repository contract:
// readLinkedContext verifies the authenticated Market State owner and returns
// a server-owned enabled mapping, current ledger/revision and durable receipt.
// commitEntry must transactionally verify mapping version, source identity
// uniqueness, expected snapshot revision, and allowed additive delta. Receipt
// and ledger update are one atomic operation. No DELETE or arbitrary snapshot
// replacement is permitted by the integration's database credentials.
import {prepareLinkedEntry} from './linked-entry.mjs';
import {linkedDailyRisk} from './linked-daily-risk.mjs';

export async function submitLinkedEntry(repository,marketOwnerId,raw,{now=()=>Date.now(),maxAttempts=3}={}){
 if(typeof marketOwnerId!=='string'||!marketOwnerId||!raw||typeof raw.accountKey!=='string'||typeof raw.recordId!=='string')throw Error('Authenticated source and record identity required');
 if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>5)throw Error('Invalid retry limit');
 for(let n=0;n<maxAttempts;n++){
  const c=await repository.readLinkedContext({marketOwnerId,marketAccountKey:raw.accountKey,recordId:raw.recordId});
  if(!c||c.link?.marketOwnerId!==marketOwnerId||c.link?.marketAccountKey!==raw.accountKey||c.link.enabled!==true||!Number.isSafeInteger(c.mappingVersion)||c.mappingVersion<1)throw Error('No active verified account link');
  const result=prepareLinkedEntry(c.state,c.link,raw,{sourceRevision:c.revision,priorReceipt:c.receipt,now:now()});
  if(result.replayed)return {status:result.receipt.status,receipt:result.receipt,replayed:true,warnings:[]};
  if(result.receipt.status==='conflict')return {status:'conflict',reason:result.receipt.reason,warnings:[]};
  // Pass only the proposed new position/session and receipt, not a replacement
  // snapshot. The persistence adapter must independently enforce this delta.
  const next=result.nextState;
  const added=next?next.positions.find(p=>p.id===result.receipt.positionId):null;
  const accountBefore=c.state.accounts.find(a=>a.id===c.link.portfolioId);
  const accountAfter=next?.accounts.find(a=>a.id===c.link.portfolioId);
  const session=accountAfter?.intradaySessions?.find(s=>!(accountBefore.intradaySessions||[]).some(t=>t.date===s.date))||null;
  const commit=await repository.commitEntry({marketOwnerId,marketAccountKey:raw.accountKey,portfolioId:c.link.portfolioId,mappingVersion:c.mappingVersion,expectedRevision:c.revision,receipt:result.receipt,position:added,session});
  if(commit?.status==='committed')return {status:commit.receipt.status,receipt:commit.receipt,warnings:result.warnings};
  if(commit?.status==='retry')continue;
  throw Error('Entry acknowledgement unavailable; preserve source record and retry the same identity');
 }
 throw Error('Concurrent ledger update; source entry remains pending. Retry the same identity.');
}
export async function readLinkedDailyRisk(repository,marketOwnerId,marketAccountKey,{now=()=>Date.now()}={}){
 if(typeof marketOwnerId!=='string'||!marketOwnerId||typeof marketAccountKey!=='string'||!marketAccountKey)throw Error('Authenticated account required');
 const c=await repository.readLinkedContext({marketOwnerId,marketAccountKey});
 if(!c||c.link?.marketOwnerId!==marketOwnerId||c.link?.marketAccountKey!==marketAccountKey||c.link.enabled!==true||!Number.isSafeInteger(c.mappingVersion)||c.mappingVersion<1)throw Error('No active verified account link');
 if(!Number.isSafeInteger(c.unresolvedReceipts)||c.unresolvedReceipts<0)throw Error('Entry sync status unavailable');
 const risk=linkedDailyRisk(c.state,c.link.portfolioId,c.revision,now());
 // A pending actual entry could consume risk not yet reflected in the ledger.
 // Never present the remaining arithmetic allocation as spendable in that case.
 return {...risk,spendableCad:c.unresolvedReceipts?0:risk.spendableCad,unresolvedReceipts:c.unresolvedReceipts,syncStatus:c.unresolvedReceipts?'review':'confirmed'};
}
