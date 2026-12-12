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
import {applyIntradayHistory} from './intraday.mjs';
import {prepareLinkedCorrection} from './linked-correction.mjs';

export async function submitLinkedEntry(repository,marketOwnerId,raw,{now=()=>Date.now(),maxAttempts=3}={}){
 if(typeof marketOwnerId!=='string'||!marketOwnerId||!raw||typeof raw.accountKey!=='string'||typeof raw.recordId!=='string')throw Error('Authenticated source and record identity required');
 if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>5)throw Error('Invalid retry limit');
 for(let n=0;n<maxAttempts;n++){
  const c=await repository.readLinkedContext({marketOwnerId,marketAccountKey:raw.accountKey,recordId:raw.recordId});
  if(!c||c.link?.marketOwnerId!==marketOwnerId||c.link?.marketAccountKey!==raw.accountKey||c.link.enabled!==true||!Number.isSafeInteger(c.mappingVersion)||c.mappingVersion<1)throw Error('No active verified account link');
  const result=prepareLinkedEntry(c.state,c.link,raw,{sourceRevision:c.revision,priorReceipt:c.receipt,now:now()});
  if(result.replayed){const receipt=projectedReceipt(c);return {status:receipt.status,receipt,replayed:true,warnings:[]};}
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
export async function readLinkedDailyRisk(repository,marketOwnerId,marketAccountKey,{now=()=>Date.now(),planningPreview=false}={}){
 if(typeof marketOwnerId!=='string'||!marketOwnerId||typeof marketAccountKey!=='string'||!marketAccountKey)throw Error('Authenticated account required');
 const c=await repository.readLinkedContext({marketOwnerId,marketAccountKey});
 if(!c||c.link?.marketOwnerId!==marketOwnerId||c.link?.marketAccountKey!==marketAccountKey||c.link.enabled!==true||!Number.isSafeInteger(c.mappingVersion)||c.mappingVersion<1)throw Error('No active verified account link');
 if(!Number.isSafeInteger(c.unresolvedReceipts)||c.unresolvedReceipts<0)throw Error('Entry sync status unavailable');
 const risk=linkedDailyRisk(c.state,c.link.portfolioId,c.revision,now(),{planningPreview});
 // A pending actual entry could consume risk not yet reflected in the ledger.
 // Never present the remaining arithmetic allocation as spendable in that case.
 return {...risk,spendableCad:c.unresolvedReceipts?0:risk.spendableCad,unresolvedReceipts:c.unresolvedReceipts,syncStatus:c.unresolvedReceipts?'review':'confirmed'};
}

// Receipt status is derived from the current Desk ledger, never a destructive
// Market State command. An ordinary retry cannot restore a returned position.
export function projectedReceipt(c){
 const receipt=c?.receipt;
 if(!receipt||receipt.status!=='accepted')return receipt||null;
 const id=receipt.positionId,portfolio=c.link?.portfolioId;
 const live=(c.state?.positions||[]).find(p=>p.id===id&&p.accountId===portfolio);
 if(live)return {...receipt,status:live.fills?.length&&live.fills.reduce((n,t)=>n+Number(t.qty),0)===live.exits?.reduce((n,t)=>n+Number(t.qty),0)?'closed':'accepted'};
 const returned=(c.state?.archive||[]).filter(a=>a.kind==='position'&&a.positionId===id&&a.record?.accountId===portfolio&&a.marketStateReturn&&!a.restoredAt&&!a.redoDiscardedAt);
 if(returned.length===1)return {...receipt,status:'returned',returnId:returned[0].id,reason:'Erroneous provisional entry returned by Risk Desk. Original records retained.'};
 return {...receipt,status:'review',reason:'Linked position not active; review preserved ledger history before releasing risk.'};
}
export async function resubmitLinkedEntry(repository,marketOwnerId,raw,returnId,{now=()=>Date.now(),maxAttempts=3}={}){
 if(typeof returnId!=='string'||!returnId||returnId.length>160)throw Error('Current return identity required');
 for(let i=0;i<maxAttempts;i++){
  const c=await repository.readLinkedContext({marketOwnerId,marketAccountKey:raw.accountKey,recordId:raw.recordId});
  if(!c||c.link?.marketOwnerId!==marketOwnerId||c.link.marketAccountKey!==raw.accountKey||!c.link.enabled)throw Error('No active verified link');
  const result=prepareLinkedEntry(c.state,c.link,raw,{sourceRevision:c.revision,priorReceipt:c.receipt,now:now()});
  if(!result.replayed)throw Error('Original source receipt does not match');
  const current=projectedReceipt(c);
  if(current?.status==='accepted'||current?.status==='closed'){
   if((c.state.archive||[]).some(a=>a.id===returnId&&a.positionId===current.positionId&&a.marketStateReturn&&a.restoredAt))return {status:current.status,receipt:current,replayed:true};
   throw Error('Return action is no longer current');
  }
  if(current?.status!=='returned'||current.returnId!==returnId)throw Error('Return action is no longer current');
  // Validate the exact existing archive and current conflicts using the same
  // Desk undo/redo engine. The database independently enforces the delta.
  applyIntradayHistory(c.state,c.link.portfolioId,current.positionId,'redo');
  const committed=await repository.restoreEntry({marketOwnerId,marketAccountKey:raw.accountKey,portfolioId:c.link.portfolioId,mappingVersion:c.mappingVersion,expectedRevision:c.revision,identity:current.identity,returnId});
  if(committed?.status==='committed')return {status:'accepted',receipt:{...c.receipt,status:'accepted'},replayed:false};
  if(committed?.status!=='retry')throw Error('Resubmit not confirmed');
 }
 throw Error('Concurrent ledger changes; retry the same return action');
}

export async function correctLinkedEntry(repository,marketOwnerId,source,{now=()=>Date.now(),maxAttempts=3}={}){
 const raw=source?.entry;
 if(!raw||!source.revision)throw Error('Saved execution correction required');
 for(let i=0;i<maxAttempts;i++){
  const c=await repository.readLinkedContext({marketOwnerId,marketAccountKey:raw.accountKey,recordId:raw.recordId});
  if(!c?.link?.enabled||c.link.marketOwnerId!==marketOwnerId||c.link.marketAccountKey!==raw.accountKey)throw Error('No active verified link');
  const delta=prepareLinkedCorrection(c,source,{now:now()});
  if(delta.replayed){const receipt=projectedReceipt(c);return {status:receipt.status,receipt,replayed:true,warnings:[]};}
  const out=await repository.correctEntry({marketOwnerId,marketAccountKey:raw.accountKey,portfolioId:c.link.portfolioId,mappingVersion:c.mappingVersion,expectedRevision:c.revision,...delta});
  if(out?.status==='committed')return {status:'accepted',receipt:out.receipt,warnings:delta.warnings||[]};
  if(out?.status!=='retry')throw Error('Correction not confirmed; original ledger retained');
 }
 throw Error('Concurrent ledger changes; retry the same saved correction');
}
