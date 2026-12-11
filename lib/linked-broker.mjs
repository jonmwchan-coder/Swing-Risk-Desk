// Server-only reconciliation planner. Uses the Desk's established IBKR
// parser/grouping/fee and history rules. No browser supplies a ledger delta.
// Reconciliation is additive except replacement of provisional economics by
// authoritative executions; all originals remain in the transaction archive.
import {reconcileIntradayImport,isIntraday} from './intraday.mjs';
import {parseIbkrTrades} from './ibkr.mjs';
const canon=v=>Array.isArray(v)?'['+v.map(canon).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}':JSON.stringify(v)??'null';
const equal=(a,b)=>canon(a)===canon(b);
const txs=p=>[...(p.fills||[]),...(p.exits||[])];
export function prepareLinkedBrokerImport(state,link,source){
 if(!link?.enabled||!source||source.broker!=='IBKR'||source.accountLabel!==link.marketAccountKey||source.riskDeskExport?.etConfirmed!==true||source.riskDeskExport?.fullDay!==true||typeof source.riskDeskExport.rawCsv!=='string'||source.riskDeskExport.rawCsv.length>900000||!/^risk-bridge-import-[a-f0-9]{64}$/.test(source.id||''))throw Error('Verified full-day ET broker export required');
 const a=state.accounts.find(x=>x.id===link.portfolioId);
 if(!isIntraday(a)||!a.brokerAccountId)throw Error('Configure the linked portfolio brokerage account first');
 const raw=source.riskDeskExport.rawCsv,parsed=parseIbkrTrades(raw),broker=String(a.brokerAccountId).trim().toUpperCase();
 if([...parsed.trades,...parsed.errors].some(t=>t.account!==broker))throw Error('Brokerage account differs from the selected Risk Desk portfolio');
 const all=parsed.trades.filter(t=>t.contract.expiry===t.tradeDate);
 if(!all.length)throw Error('No eligible same-day option executions');
 const {next,report}=reconcileIntradayImport(state,raw,{accountId:a.id,brokerAccountId:broker,filename:source.filename||'Market State IBKR export',etConfirmed:true});
 const original=new Map(state.positions.map(p=>[p.id,p])),additions=[],changes=[];
 for(const p of next.positions){
  const before=original.get(p.id);
  if(!before){if(p.accountId!==a.id)throw Error('Unexpected cross-account addition');additions.push(p);continue;}
  if(equal(before,p))continue;
  if(before.accountId!==a.id||!equal({...before,fills:[],exits:[]},{...p,fills:[],exits:[]}))throw Error('Unexpected position metadata change');
  if(txs(before).some(t=>t.broker?.sourceKey))throw Error('Verified executions cannot be replaced');
  changes.push({positionId:p.id,fills:p.fills,exits:p.exits});
 }
 if(next.positions.length!==state.positions.length+additions.length||state.positions.some(p=>!next.positions.some(x=>x.id===p.id)))throw Error('Import attempted position removal');
 const oldArchive=new Map((state.archive||[]).map(x=>[x.id,x]));
 const archives=(next.archive||[]).filter(x=>!oldArchive.has(x.id));
 // Only allow canonical transaction tombstones. Existing return/redo
 // history is never overwritten remotely. Ambiguity remains a review.
 if((next.archive||[]).some(x=>oldArchive.has(x.id)&&!equal(oldArchive.get(x.id),x)))throw Error('Existing correction history needs local review');
 if(archives.some(x=>x.kind!=='transaction'||x.positionId!==x.reconciledIntoPositionId||!changes.some(c=>c.positionId===x.positionId)))throw Error('Unexpected archive delta');
 const oldInbox=new Set((state.brokerInbox||[]).map(x=>x.id));
 const pending=(next.brokerInbox||[]).filter(x=>!oldInbox.has(x.id));
 const known=new Set(next.positions.flatMap(p=>txs(p).map(t=>t.broker?.sourceKey).filter(Boolean)));
 const missing=all.filter(t=>!known.has(t.sourceKey));
 // Missing/ambiguous executions stay visible and block spendable capacity.
 const verified=missing.length===0&&report.pending===0&&parsed.repeatedSignatures===0&&!parsed.errors.some(t=>t.account===broker&&t.assetClass==='OPT'&&(!t.contract||!t.tradeDate||t.contract.expiry===t.tradeDate));
 return {changes,additions,archives,pending,report:{status:verified?'verified':'review',matched:report.sourceLinked,added:report.added,duplicates:report.duplicates,pending:Math.max(report.pending,missing.length),reasons:report.issueList.slice(0,20)}};
}
export async function reconcileLinkedBrokerImport(repository,owner,source,{maxAttempts=3}={}){
 for(let i=0;i<maxAttempts;i++){
  const c=await repository.readLinkedContext({marketOwnerId:owner,marketAccountKey:source.accountLabel});
  if(!c?.link?.enabled||c.link.marketOwnerId!==owner||c.link.marketAccountKey!==source.accountLabel)throw Error('No active verified account link');
  const delta=prepareLinkedBrokerImport(c.state,c.link,source);
  const out=await repository.commitBrokerImport({marketOwnerId:owner,marketAccountKey:source.accountLabel,portfolioId:c.link.portfolioId,mappingVersion:c.mappingVersion,expectedRevision:c.revision,importId:source.id,delta});
  if(out?.status==='committed'||out?.status==='replayed')return out.report;
  if(out?.status!=='retry')throw Error('Broker reconciliation not confirmed');
 }
 throw Error('Concurrent ledger change; retry the same export');
}
