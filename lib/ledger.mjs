import {calculatePosition,calculateAccount,round2} from './risk.mjs';
import {isIntraday,mergeIntradaySessions,discardIntradayRedo} from './intraday.mjs';
import {draftContractKey} from './planner-contract.mjs';
import {torontoToday,onOrBeforeSession} from './calendar.mjs';
import {parseIbkrTrades,contractMatches,transactionMatches} from './ibkr.mjs';
import {ratePerContract,DEFAULT_BUY_FEE_USD,DEFAULT_SELL_FEE_USD} from './fees.mjs';
import {resolveManualFillCorrections} from './buy-corrections.mjs';
export const SCHEMA='swing-risk-desk-v2';
export const NO_VALUE=Symbol('none');
const id=()=>globalThis.crypto?.randomUUID?.()||`entry-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const copy=x=>structuredClone(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const str=x=>String(x??'').trim();
const isEmpty=x=>x===null||x===undefined||x==='';
const planFields=['ideaId','sector','targetLevels','underlyingInvalidation','reviewBy','stopPremiumUsd','plannedLossPct','stressPct','fixedReserveCad','notes','catalyst','thesis','entryReason','managementPlan'];
// Stable technical IDs for older journal imports with no event ID. New notes use UUIDs.
function legacyEventId(positionId,kind,event,occurrence){
  const source=JSON.stringify([positionId,kind,event.date||'',event.createdAt||'',event.source||'',event.kind||'',event.body||'',event.changes||{},occurrence]);
  let h=0xcbf29ce484222325n;
  for(let i=0;i<source.length;i++)h=((h^BigInt(source.charCodeAt(i)))*0x100000001b3n)&0xffffffffffffffffn;
  return `legacy-${kind}-${h.toString(36)}`;
}
export function normalizeLedger(data){
  if(!data||!Array.isArray(data.accounts)||!Array.isArray(data.positions)||!Array.isArray(data.adjustments))throw new Error('File must contain accounts, positions and adjustments.');
  if(data.accounts.length>200||data.positions.length>5000||data.adjustments.length>20000)throw new Error('File has more records than this application supports.');
  const s=copy(data);
  s.schema=SCHEMA;s.customClosed=Array.isArray(s.customClosed)?s.customClosed:[];
  s.brokerInbox=Array.isArray(s.brokerInbox)?s.brokerInbox:[];
  s.importLog=Array.isArray(s.importLog)?s.importLog:[];
  s.conflicts=Array.isArray(s.conflicts)?s.conflicts:[];
  s.archive=Array.isArray(s.archive)?s.archive:[];
  s.revision=Math.max(0,Math.floor(Number(s.revision)||0));
  s.lastSavedAt=s.lastSavedAt||'';
  s.lastBackupRevision=Math.max(0,Math.floor(Number(s.lastBackupRevision)||0));
  s.lastBackupAt=s.lastBackupAt||'';
  for(const a of s.accounts){
    a.fx=Number(a.fx)||1.4;a.roundStep=Number(a.roundStep??25);a.window=Number(a.window)||5;
    a.riskPct=Number(a.riskPct??3);a.stressPct=Number(a.stressPct??70);
    a.equityCad=Number(a.equityCad??20000);a.mode=a.mode==='strict'?'strict':'stress';
    a.ideaCapMode=a.ideaCapMode==='pool'?'pool':Number(a.ideaCapCad)>0?'fixed':'pool';
    a.buyFeePerContractUsd=ratePerContract(a,'BUY');a.sellFeePerContractUsd=ratePerContract(a,'SELL');
    a.brokerAccountId=a.brokerAccountId||'';
    if(isIntraday(a)){a.window=1;a.perTradeRiskPct=Number(a.perTradeRiskPct??1.5);a.dailyGoalPct=Number.isFinite(Number(a.dailyGoalPct))&&Number(a.dailyGoalPct)>0&&Number(a.dailyGoalPct)<=100?Number(a.dailyGoalPct):0;a.intradaySessions=Array.isArray(a.intradaySessions)?a.intradaySessions:[];}
  }
  for(const p of s.positions){
    p.fills=Array.isArray(p.fills)?p.fills:[];p.exits=Array.isArray(p.exits)?p.exits:[];
    p.journalEntries=Array.isArray(p.journalEntries)?p.journalEntries:[];
    p.planHistory=Array.isArray(p.planHistory)?p.planHistory:[];
    for(const [kind,events] of [['note',p.journalEntries],['plan',p.planHistory]]){
      const duplicates=new Map();
      for(const ev of events)if(!ev.id){
        const text=JSON.stringify([ev.date||'',ev.createdAt||'',ev.source||'',ev.kind||'',ev.body||'',ev.changes||{}]);
        const order=(duplicates.get(text)||0)+1;duplicates.set(text,order);
        ev.id=legacyEventId(p.id,kind,ev,order);
      }
    }
    p.stressPct=p.stressPct??null;p.fixedReserveCad=p.fixedReserveCad??null;
    p.targetLevels=p.targetLevels||'';p.underlyingInvalidation=p.underlyingInvalidation||'';
    p.catalyst=p.catalyst||'';p.thesis=p.thesis||'';p.entryReason=p.entryReason||'';
    p.managementPlan=p.managementPlan||'';p.notes=p.notes||'';
  }
  const accountsById=new Map(s.accounts.map(account=>[account.id,account]));
  const archivedNotesByPosition=new Map();
  for(const item of s.archive){
    if(item.kind!=='journal-entry'||!item.record||!['Buy fill correction','Sell fill correction'].includes(item.record.kind))continue;
    if(!archivedNotesByPosition.has(item.positionId))archivedNotesByPosition.set(item.positionId,[]);
    archivedNotesByPosition.get(item.positionId).push(item.record);
  }
  s.positions=s.positions.map(position=>{
    const account=accountsById.get(position.accountId);
    if(!account||isIntraday(account))return position;
    return resolveManualFillCorrections(position,account,[...position.journalEntries,...(archivedNotesByPosition.get(position.id)||[])]).position;
  });
  // V1.5 migration: treat previously typed CURRENT EQUITY as an existing broker
  // balance checkpoint. Prior imported trades may already be reflected in that
  // figure, so pin the cumulative *known* P/L to avoid silently counting it twice.
  // Future realized P/L changes tracked equity automatically from that checkpoint.
  for(const a of s.accounts){
    if(!Array.isArray(a.equityCheckpoints)||!a.equityCheckpoints.length){
      const date=onOrBeforeSession(torontoToday(),s.customClosed);
      const realized=a.equityPnlAtCheckpointCad!==undefined&&a.equityPnlAtCheckpointCad!==null&&a.equityPnlAtCheckpointCad!==''&&Number.isFinite(Number(a.equityPnlAtCheckpointCad))
        ?Number(a.equityPnlAtCheckpointCad)
        :calculateAccount(s,a.id,date).realizedAllTime;
      a.equityCheckpoints=[{id:`equity-initial-${a.id}`,date,createdAt:`${date}T00:00:00Z`,equityCad:a.equityCad,realizedPnlCad:realized,source:'Existing broker equity checkpoint at migration'}];
    }
    // Checkpoints are part of the backup/cloud record, not a UI-only calculation.
    a.equityPnlAtCheckpointCad=Number(a.equityCheckpoints.at(-1).realizedPnlCad)||0;
  }
  return s;
}
export function makeJournalEntry(position,{text,kind='Journal / process',date,source='App note',createdAt}={}){
  const entry={id:id(),date:date||new Date().toISOString().slice(0,10),createdAt:createdAt||new Date().toISOString(),kind,body:str(text),source};
  if(!entry.body)throw new Error('Journal note must contain text.');
  position.journalEntries??=[];
  position.journalEntries.push(entry);
  return entry;
}
export function recordPlanEdit(position,changes,{date,createdAt,source='App plan edit'}={}){
  const diff={};
  for(const [key,next] of Object.entries(changes)){
    if(!same(position[key]??'',next??''))diff[key]={before:position[key]??'',after:next??''};
  }
  if(Object.keys(diff).length){
    position.planHistory??=[];
    position.planHistory.push({id:id(),date:date||new Date().toISOString().slice(0,10),createdAt:createdAt||new Date().toISOString(),source,changes:diff});
    Object.assign(position,changes);
  }
  return Object.keys(diff);
}
const brokerMeta=t=>({source:'IBKR Flex CSV',sourceKey:t.sourceKey,account:t.account,contract:t.symbol,commissionRaw:t.commission,netCash:t.netCash,raw:t.raw,timezoneStatus:'Export time zone is not explicitly specified; confirm IBKR settings.'});
const inboxId=t=>t.sourceKey||`ibkr-unparsed:${t.rowNumber}:${str(t.symbol)}`;
function accountFor(s,accountNumber,accountMap={}){
  let a=s.accounts.find(x=>!isIntraday(x)&&x.brokerAccountId===accountNumber);
  if(a)return a;
  // The user explicitly chooses the mapping in the broker-import preview.
  // Never hardcode private account numbers in public Vercel source files.
  const selectedId=accountMap[accountNumber];
  if(selectedId){
    a=s.accounts.find(x=>x.id===selectedId);
    if(!a||isIntraday(a))throw new Error(`Selected portfolio for IBKR ${accountNumber} no longer exists.`);
    if(a.brokerAccountId&&a.brokerAccountId!==accountNumber)throw new Error(`${a.name} is already mapped to a different IBKR account.`);
    a.brokerAccountId=accountNumber;
    return a;
  }
  // Unknown accounts must not get a fabricated balance or an inherited risk budget.
  a={id:`ibkr-${accountNumber}`,brokerAccountId:accountNumber,name:`IBKR ${accountNumber} (set equity)`,equityCad:0,equityCheckpoints:[{id:`equity-initial-ibkr-${accountNumber}`,date:onOrBeforeSession(torontoToday(),s.customClosed),createdAt:new Date().toISOString(),equityCad:0,realizedPnlCad:0,source:'IBKR account initial equity; set actual balance'}],riskPct:3,window:5,stressPct:70,roundStep:25,mode:'stress',fx:1.4,fxSource:'Illustrative assumption; enter account FX',fxDate:'',ideaCapCad:null,buyFeePerContractUsd:DEFAULT_BUY_FEE_USD,sellFeePerContractUsd:DEFAULT_SELL_FEE_USD};
  s.accounts.push(a);return a;
}
function inbox(s,t,reason,report){
  const key=inboxId(t);if(!s.brokerInbox.some(x=>x.id===key)){
    s.brokerInbox.push({id:key,source:'IBKR Flex CSV',reason,tradeDate:t.tradeDate||'',ticker:t.contract?.ticker||t.symbol,side:t.side,raw:t.raw,sourceKey:t.sourceKey});report.pending++;
  }else report.duplicates++;
}
// Match whole partial-fill groups, leaving ambiguous overlaps for review.
function reconcileIbkrPartialGroup(state,p,account,trades,t,report){
  const field=t.side==='BUY'?'fills':'exits';
  const manual=p[field].filter(tx=>tx.date===t.tradeDate&&!tx.broker?.sourceKey);
  const samePrice=manual.filter(tx=>Math.abs(Number(tx.price)-t.price)<.00001);
  const provisional=samePrice.length===1?samePrice[0]:samePrice.length===0&&manual.length===1?manual[0]:null;
  if(!provisional||provisional.price==null||Math.abs(Number(provisional.price)-t.price)>Math.max(.02,Number(provisional.price)*.05))return false;
  if((provisional.time&&!provisional.timeUnverified&&provisional.time!=='23:59')||provisional.brokerPnlCad!=null)return false;
  const existingKeys=new Set(state.positions.flatMap(position=>[...position.fills,...position.exits].map(tx=>tx.broker?.sourceKey)));
  for(const item of state.archive){
    if(item.restoredAt)continue;
    if(item.kind==='transaction')existingKeys.add(item.record?.tx?.broker?.sourceKey);
    if(item.kind==='position')for(const tx of [...(item.record?.fills||[]),...(item.record?.exits||[])])existingKeys.add(tx.broker?.sourceKey);
  }
  const remaining=trades.filter(row=>row.account===t.account&&row.symbol===t.symbol&&row.side===t.side&&
    row.tradeDate===t.tradeDate&&!existingKeys.has(row.sourceKey));
  const group=remaining.filter(row=>row.price===t.price);
  if((!samePrice.length&&group.length!==remaining.length)||group.reduce((quantity,row)=>quantity+row.qty,0)!==Number(provisional.qty))return false;
  if(group.length===1&&transactionMatches(provisional,t))return false;
  const commission=group.reduce((total,row)=>total+row.fee,0);
  if(provisional.feeEstimated!==true&&Math.abs(Number(provisional.fee||0)-commission)>.00001)return false;
  const replacements=group.map(row=>({...copy(provisional),id:row.sourceKey,time:row.time,qty:row.qty,
    price:row.price,fee:row.fee,feeEstimated:false,timeUnverified:false,broker:brokerMeta(row)}));
  const next=p[field].flatMap(tx=>tx.id===provisional.id?replacements:[tx]);
  if(calculatePosition({...p,[field]:next},account,'9999-12-31').issues.length)return false;
  const stamp=new Date().toISOString();
  state.archive.push({id:'ibkr-manual-replacement:'+provisional.id,date:stamp,kind:'transaction',
    label:p.ticker+' manual execution replaced by IBKR partial fills',positionId:p.id,reconciledIntoPositionId:p.id,
    brokerReplacementSourceKeys:group.map(row=>row.sourceKey),
    record:{side:t.side,tx:copy(provisional),index:p[field].indexOf(provisional)},
    redoDiscardedAt:stamp,redoDiscardReason:'IBKR partial fills retained'});
  p[field]=next;
  discardIntradayRedo(state,p.id,'IBKR execution reconciliation');
  state.brokerInbox=state.brokerInbox.filter(item=>!group.some(row=>row.sourceKey===item.id));
  report.sourceLinked+=group.length;
  return true;
}
export function importIbkrTrades(state,text,{filename='IBKR statement',includeSameDayExpiry=false,accountMap={}}={}){
  const s=normalizeLedger(state),parsed=parseIbkrTrades(text);
  const report={fileType:'ibkr',total:parsed.totalRows,added:0,duplicates:0,sourceLinked:0,newPositions:0,newAccounts:0,updatedPositions:0,pending:0,issueList:[],ambiguous:parsed.repeatedSignatures};
  const oldAccounts=new Set(s.accounts.map(x=>x.id));
  const originallyExistingPositions=new Set(s.positions.map(p=>p.id)),updatedExisting=new Set();
  for(const err of parsed.errors){inbox(s,err,err.reason,report);report.issueList.push(`${err.symbol||'Row '+err.rowNumber}: ${err.reason}`);}
  for(const t of parsed.trades){
    if(s.archive?.some(x=>(!x.restoredAt&&x.kind==='transaction'&&x.record?.tx?.broker?.sourceKey===t.sourceKey)||
       (!x.restoredAt&&x.kind==='position'&&[...(x.record?.fills||[]),...(x.record?.exits||[])].some(tx=>tx.broker?.sourceKey===t.sourceKey)))){
      report.duplicates++;continue;
    }
    // Dedicated intraday routing owns new same-day contracts. Do not create a second swing trade.
    if(t.contract.expiry===t.tradeDate&&s.accounts.some(x=>isIntraday(x)&&x.brokerAccountId===t.account)){
      if(s.positions.some(p=>[...p.fills,...p.exits].some(tx=>tx.broker?.sourceKey===t.sourceKey))){report.duplicates++;continue;}
      inbox(s,t,'Dedicated 0DTE portfolio: import this session from its dashboard.',report);continue;
    }
    const a=accountFor(s,t.account,accountMap);
    if(!oldAccounts.has(a.id)){report.newAccounts++;oldAccounts.add(a.id);}
    const matchPos=s.positions.filter(p=>p.accountId===a.id&&contractMatches(p,t));
    if(!includeSameDayExpiry&&t.side==='BUY'&&t.contract.expiry===t.tradeDate&&matchPos.length===0){
      inbox(s,t,'Same-day-expiry option was held out of the swing budget. Enable the 0DTE import option if this was an intentional swing/lotto trade.',report);
      continue;
    }
    const already=[];
    for(const p of matchPos){for(const k of ['fills','exits']){
      if((k==='fills'&&t.side==='BUY')||(k==='exits'&&t.side==='SELL')){
        for(const tx of p[k])if(tx.broker?.sourceKey===t.sourceKey)already.push({p,tx,exact:true});
      }
    }}
    if(already.length){report.duplicates++;s.brokerInbox=s.brokerInbox.filter(x=>x.id!==t.sourceKey);continue;}
    if(matchPos.length===1&&reconcileIbkrPartialGroup(s,matchPos[0],a,parsed.trades,t,report)){
      if(originallyExistingPositions.has(matchPos[0].id))updatedExisting.add(matchPos[0].id);
      continue;
    }
    const candidates=[];
    for(const p of matchPos){
      for(const tx of t.side==='BUY'?p.fills:p.exits){
        if(transactionMatches(tx,t)&&!tx.broker?.sourceKey)candidates.push({p,tx});
      }
    }
    if(candidates.length===1){
      const {p:matchedPosition,tx:matchedTx}=candidates[0];
      const unverified=matchedTx.timeUnverified===true||!matchedTx.time||matchedTx.time==='23:59';
      if(unverified){
        // Upgrade a manually entered placeholder to the real broker time, but
        // only when the correction doesn't make an existing sell impossible.
        const trial=copy(matchedPosition);
        const target=(t.side==='BUY'?trial.fills:trial.exits).find(x=>x.id===matchedTx.id);
        target.time=t.time;
        if(calculatePosition(trial,a,'9999-12-31').issues.length){
          inbox(s,t,'Broker timestamp conflicts with a manual execution sequence; source retained for review',report);
          report.issueList.push(`${t.contract.ticker} ${t.tradeDate}: manual-time conflict; no economics duplicated`);continue;
        }
      }
      const oldFee=Number(matchedTx.fee||0),wasEstimated=matchedTx.feeEstimated===true;
      matchedTx.broker={...brokerMeta(t),manualTimeBeforeBrokerLink:unverified?matchedTx.time:undefined,
        estimatedFeeBeforeBrokerLink:wasEstimated?oldFee:undefined};
      // A planning estimate is not a verified execution cost; replace it with IBKR's actual fee.
      matchedTx.fee=t.fee;matchedTx.feeEstimated=false;
      if(unverified){matchedTx.time=t.time;matchedTx.timeUnverified=false;}
      discardIntradayRedo(s,matchedPosition.id,'IBKR execution reconciliation');
      report.sourceLinked++;report.duplicates++;
      s.brokerInbox=s.brokerInbox.filter(x=>x.id!==t.sourceKey);continue;
    }
    if(candidates.length>1){inbox(s,t,'Ambiguous: multiple existing executions match',report);report.issueList.push(`${t.contract.ticker} ${t.tradeDate}: multiple matching fills; no guess made`);continue;}
    // If the same intrinsic execution key is already recorded with conflicting source data,
    // quarantine it rather than adding a second economic transaction.
    const possibleCollision=matchPos.flatMap(p=>(t.side==='BUY'?p.fills:p.exits).filter(tx=>tx.date===t.tradeDate&&str(tx.time)===t.time&&Number(tx.qty)===t.qty&&Number(tx.price)===t.price&&tx.feeEstimated!==true&&Math.abs(Number(tx.fee||0)-t.fee)>.00001));
    if(possibleCollision.length){inbox(s,t,'Same timestamp/price/size but different commission; check source conflict',report);report.issueList.push(`${t.contract.ticker} ${t.tradeDate}: fee/source conflict`);continue;}
    const unresolvedManual=matchPos.some(p=>(t.side==='BUY'?p.fills:p.exits)
      .some(tx=>tx.date===t.tradeDate&&!tx.broker?.sourceKey));
    if(unresolvedManual){
      inbox(s,t,'Unmatched IBKR execution overlaps a same-day manual fill. Review partial fills or price differences before adding exposure.',report);
      report.issueList.push(`${t.contract.ticker} ${t.tradeDate}: IBKR fill held for manual reconciliation`);
      continue;
    }
    let p;
    const dated=matchPos.filter(x=>{
      const earlier=structuredClone(x);
      for(const key of ['fills','exits'])earlier[key]=earlier[key].filter(f=>f.date<t.tradeDate||(f.date===t.tradeDate&&(f.time||'00:00:00')<=t.time));
      const open=calculatePosition(earlier,a,t.tradeDate).qty;
      return open>0;
    });
    if(dated.length===1)p=dated[0];
    else if(dated.length>1){
      inbox(s,t,'Multiple possible positions for this contract; assign manually',report);report.issueList.push(`${t.contract.ticker} ${t.tradeDate}: more than one idea uses this contract`);continue;
    }
    else if(t.side==='BUY'){
      // A manually entered first purchase with an unspecified time may show
      // 23:59 even when its real IBKR fill was earlier that same day. Match
      // only a single still-open same-day manual idea, never a completed roundtrip.
      const sameDayUnknown=matchPos.filter(x=>
        x.fills.some(f=>f.date===t.tradeDate&&!f.broker?.sourceKey&&(f.timeUnverified||f.time==='23:59'||!f.time))&&
        calculatePosition(x,a,t.tradeDate).qty>0&&
        !x.exits.some(e=>e.date===t.tradeDate&&(e.time||'23:59')<=t.time)
      );
      if(sameDayUnknown.length>1){
        inbox(s,t,'More than one same-day manually timed position matches; assign manually',report);
        report.issueList.push(`${t.contract.ticker} ${t.tradeDate}: ambiguous same-day idea; no guess made`);continue;
      }
      if(sameDayUnknown.length===1)p=sameDayUnknown[0];
    }
    if(!p){
      if(t.side==='BUY')p={id:`IBKR-${t.account}-${t.symbol}-${t.tradeDate}-${t.time.replace(/:/g,'')}`,accountId:a.id,externalId:'',source:'IBKR Flex CSV',ideaId:`SWING-${t.tradeDate}-${t.contract.ticker}-UNREVIEWED`,ticker:t.contract.ticker,optionType:t.contract.optionType,strike:t.contract.strike,expiry:t.contract.expiry,sector:'',stressPct:null,fixedReserveCad:null,underlyingInvalidation:'',targetLevels:'',stopPremiumUsd:null,reviewBy:'',thesis:'',entryReason:'',catalyst:'',managementPlan:'',notes:'',journalEntries:[],planHistory:[],fills:[],exits:[]};
      if(t.side==='BUY'){s.positions.push(p);report.newPositions++;}
      else{
        inbox(s,t,'Orphan SELL: no matching open purchase to establish cost basis',report);
        report.issueList.push(`${t.contract.ticker} ${t.tradeDate}: sale preserved for later reconciliation`);continue;
      }
    }
    const tx={id:t.sourceKey,date:t.tradeDate,time:t.time,qty:t.qty,price:t.price,fee:t.fee,fx:a.fx,broker:brokerMeta(t)};
    const k=t.side==='BUY'?'fills':'exits';
    if(k==='exits'){
      const trial=copy(p);trial.exits.push(tx);
      if(calculatePosition(trial,a,'9999-12-31').issues.length){
        inbox(s,t,'SELL exceeds available contracts or conflicts with execution order',report);report.issueList.push(`${t.contract.ticker}: sale could not be safely applied`);continue;
      }
    }
    discardIntradayRedo(s,p.id,'IBKR execution reconciliation');
    p[k].push(tx);report.added++;
    if(originallyExistingPositions.has(p.id))updatedExisting.add(p.id);
    s.brokerInbox=s.brokerInbox.filter(x=>x.id!==t.sourceKey);
  }
  report.updatedPositions=updatedExisting.size;
  if(report.added||report.sourceLinked||report.pending){s.importLog.push({id:id(),date:new Date().toISOString(),type:'IBKR CSV',sourceName:filename,added:report.added,duplicates:report.duplicates,sourceLinked:report.sourceLinked,pending:report.pending});}
  return {next:normalizeLedger(s),report};
}
function sameEconomicTx(a,b){return a.date===b.date&&str(a.time)===str(b.time)&&Number(a.qty)===Number(b.qty)&&Number(a.price??0)===Number(b.price??0)&&Math.abs(Number(a.fee||0)-Number(b.fee||0))<0.00001;}
function uniqueRecord(arr,item){if(!arr.some(x=>x.id===item.id||same(x,item)))arr.push(copy(item));}
/** Reconcile archived timeline records after combining a backup or two devices. */
export function reconcileTimelineArchives(state){
 const latest=new Map();
 for(const entry of state.archive||[]){
   if(!['journal-entry','plan-revision'].includes(entry.kind)||!entry.positionId||!entry.record?.id)continue;
   const key=`${entry.positionId}|${entry.kind}|${entry.record.id}`;
   const timestamp=entry.restoredAt&&entry.restoredAt>entry.date?entry.restoredAt:entry.date;
   const stateRestored=!!entry.restoredAt&&entry.restoredAt>entry.date;
   if(!latest.has(key)||timestamp>latest.get(key).timestamp)latest.set(key,{timestamp,stateRestored,entry});
 }
 for(const p of state.positions||[]){
   for(const [kind,field] of [['journal-entry','journalEntries'],['plan-revision','planHistory']]){
     const active=new Map((p[field]||[]).map(x=>[x.id,x]));
     for(const [key,status] of latest){if(!key.startsWith(`${p.id}|${kind}|`))continue;
       if(status.stateRestored){if(!active.has(status.entry.record.id))active.set(status.entry.record.id,copy(status.entry.record));}
       else active.delete(status.entry.record.id);
     }
     p[field]=[...active.values()];
   }
 }
 return state;
}
/**
 * A removal is an explicit archived correction, not evidence that a stale
 * browser's shorter transaction list is newer. Keep tombstones (and restore
 * markers) when combining devices; otherwise merges can recreate deletions.
 */
export const hasVerifiedExecution=p=>[...(p?.fills||[]),...(p?.exits||[])].some(t=>t?.broker!=null);
// A generic archive is never authority to remove financial broker evidence.
// A legitimate merge may retire a position only when its original executions
// survive intact in the specified active position and same contract/account.
function verifiedMergeSurvives(state,p,item){
 const target=(state.positions||[]).find(x=>x.id===item.mergedIntoPositionId&&x.id!==p.id);
 if(!target||p.accountId!==target.accountId||draftContractKey(p)!==draftContractKey(target)||Number(p.multiplier||100)!==Number(target.multiplier||100))return false;
 return ['fills','exits'].every(k=>(p[k]||[]).every(tx=>(target[k]||[]).some(t=>same(t,tx))));
}
function preserveVerifiedArchive(item){
 const stamp=item.redoDiscardedAt||new Date().toISOString();item.restoredAt=stamp;item.redoDiscardedAt=stamp;item.redoDiscardReason='Archive cannot remove verified broker execution';
}
export function reconcileArchivedLedger(state){
 const live=(state.archive||[]).filter(x=>!x.restoredAt||x.marketStateSupersededBy);
 for(const item of live){
  if(item.kind==='position'&&item.record?.id){
   const p=state.positions.find(p=>p.id===item.record.id);
   if(item.marketStateSupersededBy&&p&&((p.exits||[]).length||(p.fills||[]).some(t=>t.broker))){
    // A stale device may have recorded an actual exit or verified fill after
    // the provisional correction. Keep that financial evidence and block
    // further linked sizing for review, rather than silently dropping it.
    state.conflicts??=[];
    const conflictId='linked-superseded:'+item.id;
    if(!state.conflicts.some(x=>x.id===conflictId))state.conflicts.push({id:conflictId,kind:'linked-superseded-execution',positionId:p.id,accountId:p.accountId,date:new Date().toISOString(),reason:'New execution evidence on a superseded provisional entry; reconcile both versions before further linked risk.',imported:copy(p)});
    continue;
   }
   if(p&&hasVerifiedExecution(p)&&!verifiedMergeSurvives(state,p,item)){
    // Do not lose a fill because an older backup/device still has an archive.
    // Retain the tombstone as audit, but mark its deletion as superseded.
    preserveVerifiedArchive(item);continue;
   }
   if(item.marketStateReturn&&p&&(p.exits||[]).length){
    preserveVerifiedArchive(item);continue;
   }
   state.positions=state.positions.filter(p=>p.id!==item.record.id);
  }else if(item.kind==='transaction'&&item.positionId&&item.record?.tx?.id){
   const p=state.positions.find(x=>x.id===item.positionId);
   if(!p)continue;
   const k=item.record.side==='SELL'?'exits':'fills';
   if((p[k]||[]).some(t=>t.id===item.record.tx.id&&t.broker!=null)){
    preserveVerifiedArchive(item);continue;
   }
   p[k]=(p[k]||[]).filter(x=>x.id!==item.record.tx.id);
  }else if(item.kind==='adjustment'&&item.record?.id){
   state.adjustments=(state.adjustments||[]).filter(x=>x.id!==item.record.id);
  }
 }
 return state;
}

// Manual, previewable correction for duplicate open positions representing one
// continuous attempt. All economic executions and their original identifiers survive.
export function planOpenPositionMerge(state,accountId,targetId,sourceIds,day){
 const next=copy(state),before=calculateAccount(state,accountId,day),a=before.account;
 const ids=[targetId,...new Set(sourceIds||[])];
 if(ids.length<2||new Set(ids).size!==ids.length)throw Error('Select at least one other open position.');
 const originals=ids.map(id=>state.positions.find(p=>p.id===id&&p.accountId===accountId));
 if(originals.some(p=>!p))throw Error('A selected position is missing or belongs to another portfolio.');
 const primary=originals[0],key=draftContractKey(primary);
 if(!key||originals.some(p=>draftContractKey(p)!==key||Number(p.multiplier||100)!==Number(primary.multiplier||100)))throw Error('Positions must match ticker, expiry, strike, call/put and multiplier.');
 const old=originals.map(p=>calculatePosition(p,a,before.asOf));
 if(old.some(z=>!z.qty||z.issues.length)||originals.some(p=>[...p.fills,...p.exits].some(t=>t.date>before.asOf)))throw Error('Only currently open positions without future or conflicting executions can be merged.');
 // An open position can contain a past flat attempt even if its latest attempt
 // has not yet sold: compare lifetime buys with buys in the active attempt.
 if(originals.some((p,i)=>p.fills.reduce((sum,t)=>sum+Number(t.qty),0)!==old[i].attemptEntryQty))throw Error('A selected position includes an earlier fully closed attempt. Reconcile it manually first.');
 const transactions=[];
 for(const p of originals)for(const side of ['fills','exits'])for(const t of p[side]||[]){
  if(!t.id)throw Error('An execution is missing its stable ID.');
  if(transactions.some(x=>x.t.id===t.id||(t.broker?.sourceKey&&x.t.broker?.sourceKey===t.broker.sourceKey)||(x.side===side&&x.positionId!==p.id&&!(t.broker?.sourceKey&&x.t.broker?.sourceKey)&&sameEconomicTx(x.t,t))))throw Error('Possible duplicate execution detected. Reconcile the fills before merging; nothing was changed.');
  transactions.push({side,t,positionId:p.id});
 }
 // Unknown intraday ordering between a buy and a sell on the same day could
 // change weighted basis. Refuse to guess rather than rewrite the outcome.
 for(const x of transactions)for(const y of transactions){
  if(x.side!=='fills'||y.side!=='exits'||x.positionId===y.positionId||x.t.date!==y.t.date)continue;
  if(!x.t.time||!y.t.time||x.t.timeUnverified||y.t.timeUnverified||x.t.time===y.t.time)throw Error('Buy/sell ordering across positions is ambiguous. Enter verified times or reconcile in IBKR first.');
 }
 const target=next.positions.find(p=>p.id===targetId),createdAt=new Date().toISOString(),mergeId=id();
 for(const source of originals.slice(1)){
  for(const field of ['fills','exits','journalEntries','planHistory','analysisHistory']){
   if(field==='analysisHistory'&&!source[field]?.length)continue;
   target[field]??=[];
   for(const item of source[field]||[]){
    const existing=target[field].find(x=>x.id===item.id);
    if(existing&&!same(existing,item))throw Error('Conflicting journal or plan event IDs. Reconcile before merging.');
    if(!existing)target[field].push(copy(item));
   }
  }
  const changes={};
  for(const field of planFields)if(!isEmpty(source[field])&&!same(primary[field]??null,source[field]??null))changes[field]={before:copy(primary[field]??null),after:copy(source[field])};
  if(Object.keys(changes).length)target.planHistory.push({id:id(),date:before.asOf,createdAt,source:'Merged source plan (alternative, not applied): '+source.id,conflict:true,changes});
 }
 const effectiveStress=Math.max(...old.map(z=>z.stressPct));
 const fixedSum=originals.reduce((sum,p)=>sum+Math.max(0,Number(p.fixedReserveCad)||0),0);
 const riskChanges={};
 if(effectiveStress!==old[0].stressPct)riskChanges.stressPct=effectiveStress;
 if(fixedSum!==Math.max(0,Number(primary.fixedReserveCad)||0))riskChanges.fixedReserveCad=fixedSum;
 recordPlanEdit(target,riskChanges,{date:before.asOf,createdAt,source:'Manual duplicate-position merge: conservative risk policy'});
 // Keep every old position (including the original primary) in the audit trail.
 next.archive??=[];
 next.archive.push({id:mergeId,kind:'position-merge',label:primary.ticker+' — pre-merge originals',positionId:targetId,date:createdAt,record:{targetId,originals:copy(originals),appliedRisk:{stressPct:target.stressPct??null,fixedReserveCad:target.fixedReserveCad??null}}});
 for(const source of originals.slice(1))next.archive.push({id:id(),kind:'position',label:source.ticker+' — merged into '+targetId,positionId:source.id,date:createdAt,record:copy(source),mergedIntoPositionId:targetId,mergeId});
 next.positions=next.positions.filter(p=>p.id===targetId||!ids.includes(p.id));
 makeJournalEntry(target,{text:'Manually merged '+originals.length+' matching open positions into one continuous attempt. Original records preserved in merge archive '+mergeId+'. Primary plan retained; higher stress and combined fixed floors retained where applicable.',kind:'Position merge',date:before.asOf,source:'Manual merge',createdAt});
 const after=calculateAccount(next,accountId,day),z=after.positions.find(x=>x.position.id===targetId)?.metrics;
 if(!z||z.issues.length||z.qty!==old.reduce((sum,v)=>sum+v.qty,0))throw Error('Merge cannot reproduce open quantity. Nothing was changed.');
 const priorCloses=new Map(old.flatMap(v=>v.closes).map(c=>[c.id,c]));
 if(z.closes.length!==priorCloses.size||z.closes.some(c=>!priorCloses.has(c.id)))throw Error('Merge cannot reproduce existing exits.');
 const recalculatedExits=z.closes.filter(c=>Math.abs(c.pnlCad-priorCloses.get(c.id).pnlCad)>.005||Math.abs(c.basisCad-priorCloses.get(c.id).basisCad)>.005).length;
 return {next,before,after,metrics:z,sourceCount:originals.length,oldReserveCad:round2(old.reduce((sum,v)=>sum+v.reserveCad,0)),recalculatedExits};
}

// A merge tombstone retires a source position without deleting its executions
// from the survivor. Refuse conflicting concurrent edits rather than lose them.
function activeMergeSources(current,incoming){
 const map=new Map();
 for(const item of [...(current.archive||[]),...(incoming.archive||[])]){
  if(item.kind!=='position'||!item.mergedIntoPositionId||!item.record?.id||item.restoredAt)continue;
  const prior=map.get(item.record.id);
  if(prior&&prior.mergedIntoPositionId!==item.mergedIntoPositionId)throw Error('Concurrent position merges conflict. Export both backups and reconcile manually.');
  map.set(item.record.id,item);
 }
 for(const snapshot of [current,incoming])for(const p of snapshot.positions||[]){
  const item=map.get(p.id);if(!item)continue;
  // A previously merged source may be absent from an older snapshot, but
  // never discard a changed source or newer execution from another device.
  if(!same(p,item.record))throw Error('A merged source position differs in another backup/device. Export both backups and reconcile before syncing: '+p.ticker);
 }
 return map;
}
export function mergeFullBackup(current,incoming,{fallbackAccountId='bdi',journalOnly=false}={}){
  const s=normalizeLedger(current);let b;
  if(journalOnly){if(!Array.isArray(incoming.positions))throw new Error('Journal import has no positions.');b={accounts:s.accounts,positions:incoming.positions,adjustments:[],customClosed:[],brokerInbox:[],importLog:[],conflicts:[]};}
  else b=normalizeLedger(incoming);
  const mergeSources=activeMergeSources(s,b);
  const newMerges=(b.archive||[]).filter(x=>x.kind==='position-merge'&&x.record?.targetId&&!s.archive.some(y=>y.id===x.id));
  // Cloud/backup merges normally preserve the base plan. An explicit manual
  // position merge is the exception for its recorded conservative risk policy.
  // Refuse concurrent edits to the original primary rather than overwrite them.
  for(const item of newMerges){
    const original=item.record.originals?.find(p=>p.id===item.record.targetId);
    const live=s.positions.find(p=>p.id===item.record.targetId);
    if(live&&original&&!same(live,original))throw Error('The primary position changed on another device during a merge. Export both backups and reconcile.');
  }
  const report={fileType:journalOnly?'journal':'backup',newAccounts:0,newPositions:0,newTransactions:0,duplicates:0,newNotes:0,planChanges:0,conflicts:0,importInbox:0};
  const accountRemap=new Map();
  for(const a of b.accounts){
    let existing=s.accounts.find(x=>x.id===a.id||(a.brokerAccountId&&x.brokerAccountId===a.brokerAccountId&&isIntraday(x)===isIntraday(a)));
    if(!existing){s.accounts.push(copy(a));existing=s.accounts.at(-1);report.newAccounts++;}
    else if(!journalOnly&&['portfolioType','perTradeRiskPct','fixedPerTradeRiskPct','dailyGoalPct','equityCad','equityCheckpoints','riskPct','window','stressPct','roundStep','mode','fx','ideaCapCad','ideaCapMode','buyFeePerContractUsd','sellFeePerContractUsd'].some(k=>JSON.stringify(existing[k]??null)!==JSON.stringify(a[k]??null))){
      if(!s.conflicts.some(x=>x.kind==='account-settings'&&x.accountId===existing.id&&same(x.imported,a))){
        s.conflicts.push({id:id(),kind:'account-settings',date:new Date().toISOString(),accountId:existing.id,existing:copy(existing),imported:copy(a),reason:'Imported account limits/balance differ; current retained, alternative preserved. Select full restore to use imported rules.'});report.conflicts++;
      }
    }
    if(!journalOnly)mergeIntradaySessions(existing,a,s.conflicts);
    accountRemap.set(a.id,existing.id);
  }
  // Distinct manual corrections may have identical economics. Do not collapse
  // a replacement into the stale execution or position it explicitly undid.
  const swingUndone=[...(s.archive||[]),...(b.archive||[])].filter(x=>(x.swingUndo||x.marketStateSupersededBy)&&(!x.restoredAt||x.marketStateSupersededBy));
  const undonePositionIds=new Set(swingUndone.filter(x=>x.kind==='position').map(x=>x.record?.id));
  const undoneTxIds=new Set(swingUndone.filter(x=>x.kind==='transaction').map(x=>x.record?.tx?.id));
  for(let incomingP of b.positions){
    if(mergeSources.has(incomingP.id))continue;
    const ai=accountRemap.get(incomingP.accountId)||incomingP.accountId||fallbackAccountId;
    if(!s.accounts.some(a=>a.id===ai))throw new Error(`Unknown account ${ai} in imported trade. Create the account first.`);
    let p=s.positions.find(x=>x.id===incomingP.id||(!undonePositionIds.has(x.id)&&!undonePositionIds.has(incomingP.id)&&incomingP.externalId&&x.externalId===incomingP.externalId&&x.accountId===ai));
    if(!p&&!undonePositionIds.has(incomingP.id)){const other=s.positions.filter(x=>!undonePositionIds.has(x.id)&&x.accountId===ai&&x.ticker===incomingP.ticker&&x.expiry===incomingP.expiry&&Number(x.strike)===Number(incomingP.strike)&&x.optionType===incomingP.optionType&&[...(incomingP.fills||[])].some(f=>!undoneTxIds.has(f.id)&&x.fills.some(t=>!undoneTxIds.has(t.id)&&sameEconomicTx(t,f))));
      if(other.length===1)p=other[0];
    }
    if(!p){const n=copy({...incomingP,accountId:ai});n.fills=Array.isArray(n.fills)?n.fills:[];n.exits=Array.isArray(n.exits)?n.exits:[];n.journalEntries=Array.isArray(n.journalEntries)?n.journalEntries:[];n.planHistory=Array.isArray(n.planHistory)?n.planHistory:[];s.positions.push(n);report.newPositions++;report.newTransactions+=n.fills.length+n.exits.length;report.newNotes+=n.journalEntries.length;continue;}
    if(p.accountId!==ai||p.ticker!==incomingP.ticker||p.expiry!==incomingP.expiry||p.optionType!==incomingP.optionType||Number(p.strike)!==Number(incomingP.strike)){
      s.conflicts.push({id:id(),kind:'position-contract',date:new Date().toISOString(),positionId:p.id,imported:copy(incomingP),reason:'Same position ID has conflicting contract/account; full incoming record preserved.'});report.conflicts++;continue;
    }
    if(!journalOnly&&p.id===incomingP.id&&!isIntraday(s.accounts.find(a=>a.id===ai))){
      const account=s.accounts.find(a=>a.id===ai);
      const correctionNotes=[...(p.journalEntries||[]),...(incomingP.journalEntries||[]),
        ...[...s.archive,...b.archive].filter(item=>item.kind==='journal-entry'&&item.positionId===p.id).map(item=>item.record).filter(Boolean)];
      const corrected=resolveManualFillCorrections(p,account,correctionNotes).position;
      p.fills=corrected.fills;
      p.exits=corrected.exits;
      incomingP=resolveManualFillCorrections(incomingP,account,correctionNotes).position;
    }
    for(const k of ['fills','exits'])for(const tx of incomingP[k]||[]){
      const removed=[...(s.archive||[]),...(b.archive||[])].filter(x=>x.kind==='transaction'&&!x.restoredAt&&x.positionId===p.id&&x.reconciledIntoPositionId);
      if(removed.some(x=>x.record?.tx?.id===tx.id))continue;
      const exact=p[k].find(t=>t.id===tx.id||(t.broker?.sourceKey&&t.broker.sourceKey===tx.broker?.sourceKey)||(!undoneTxIds.has(t.id)&&!undoneTxIds.has(tx.id)&&!removed.some(x=>x.record?.tx?.id===t.id)&&!(t.broker?.sourceKey&&tx.broker?.sourceKey)&&sameEconomicTx(t,tx)));
      if(!exact){p[k].push(copy(tx));report.newTransactions++;}
      else if(undoneTxIds.has(tx.id)&&exact.id===tx.id&&tx.broker&&!exact.broker){Object.assign(exact,copy(tx));report.duplicates++;}
      else if(sameEconomicTx(exact,tx)){
        report.duplicates++;if(!exact.broker&&tx.broker)exact.broker=copy(tx.broker);
        // The fill economics and original ID are immutable. Exit annotations
        // can change on another device: only timestamped annotation edits win.
        // Older snapshots without a timestamp can never replace the newer edit.
        const fields=['reason','tpLabel','underlyingAtExit','notes'];
        if(k==='exits'&&typeof tx.annotationEditedAt==='string'&&
          tx.annotationEditedAt>String(exact.annotationEditedAt||'')){
          for(const field of fields)if(Object.prototype.hasOwnProperty.call(tx,field))
            exact[field]=copy(tx[field]);
          exact.annotationEditedAt=tx.annotationEditedAt;
        }
      }
      else{s.conflicts.push({id:id(),kind:'transaction',positionId:p.id,date:new Date().toISOString(),existing:copy(exact),imported:copy(tx),reason:'Same transaction ID has different economics; both preserved for review without double counting.'});report.conflicts++;}
    }
    for(const note of incomingP.journalEntries||[]){
      const equivalent=x=>(note.id&&x.id===note.id)||(x.date===note.date&&x.kind===note.kind&&str(x.body)===str(note.body)&&str(x.source)===str(note.source));
      if(!p.journalEntries.some(equivalent)){p.journalEntries.push({...copy(note),id:note.id||id()});report.newNotes++;}else report.duplicates++;
    }
    for(const ev of incomingP.planHistory||[])uniqueRecord(p.planHistory,ev);
    // Scenario evidence is append-only. Older browsers/backups lacking this
    // optional property cannot remove it; conflicting IDs remain auditable.
    if(Array.isArray(incomingP.analysisHistory)&&incomingP.analysisHistory.length){
      p.analysisHistory??=[];
      for(const ev of incomingP.analysisHistory){
        if(!ev||typeof ev.id!=='string'||!ev.id)continue;
        const old=p.analysisHistory.find(x=>x.id===ev.id);
        if(!old)p.analysisHistory.push(copy(ev));
        else if(!same(old,ev)&&!s.conflicts.some(x=>x.kind==='position-analysis'&&x.positionId===p.id&&x.imported?.id===ev.id&&same(x.imported,ev))){
          s.conflicts.push({id:id(),kind:'position-analysis',positionId:p.id,date:new Date().toISOString(),existing:copy(old),imported:copy(ev),reason:'Conflicting saved analysis event ID; existing event retained.'});report.conflicts++;
        }
      }
    }
    // Planned-loss percentage is an explicitly timestamped user preference.
    // Preserve later edits (including clearing it) during cloud/backup merges.
    const incomingPctStamp=Date.parse(incomingP.plannedLossEditedAt||'');
    const existingPctStamp=Date.parse(p.plannedLossEditedAt||'');
    if(Number.isFinite(incomingPctStamp)&&(!Number.isFinite(existingPctStamp)||incomingPctStamp>existingPctStamp)){
      const raw=incomingP.plannedLossPct;
      if(raw===null||typeof raw==='number'&&Number.isFinite(raw)&&raw>=0&&raw<=100){
        p.plannedLossPct=raw;p.plannedLossEditedAt=incomingP.plannedLossEditedAt;report.planChanges++;
      }
    }
    for(const field of planFields){
      if(field==='plannedLossPct'&&(Number.isFinite(incomingPctStamp)||Number.isFinite(existingPctStamp)))continue;
      const old=p[field],newV=incomingP[field];if(isEmpty(newV))continue;
      if(isEmpty(old)){recordPlanEdit(p,{[field]:copy(newV)},{source:'Import filled missing field'});report.planChanges++;}
      else if(!same(old,newV)){
        const present=p.planHistory.some(ev=>ev.changes?.[field]&&same(ev.changes[field].after,newV))||
          (s.archive||[]).some(item=>item.kind==='plan-revision'&&item.positionId===p.id&&item.record?.changes?.[field]&&same(item.record.changes[field].after,newV));
        if(!present){
          p.planHistory.push({id:id(),date:new Date().toISOString().slice(0,10),createdAt:new Date().toISOString(),source:'Imported alternative plan / do not backdate',changes:{[field]:{before:old,after:newV}},conflict:true});
          s.conflicts.push({id:id(),kind:'plan',positionId:p.id,field,date:new Date().toISOString(),existing:copy(old),imported:copy(newV),reason:'Different values supplied; current retained and alternative stored in timeline.'});
          report.conflicts++;
        }
      }
    }
    if(!p.externalId&&incomingP.externalId)p.externalId=incomingP.externalId;
    if(!p.source&&incomingP.source)p.source=incomingP.source;
  }
  for(const item of b.adjustments||[]){
    const sameId=s.adjustments.find(x=>x.id===item.id);
    if(sameId&&!same(sameId,item)){
      if(!s.conflicts.some(x=>x.kind==='adjustment'&&x.imported?.id===item.id&&same(x.imported,item))){
        s.conflicts.push({id:id(),kind:'adjustment',date:new Date().toISOString(),existing:copy(sameId),imported:copy(item),reason:'Same realized P/L adjustment ID with conflicting value; not counted twice.'});report.conflicts++;
      }
    }else if(!sameId&&!s.adjustments.some(x=>x.accountId===item.accountId&&x.date===item.date&&Number(x.pnlCad)===Number(item.pnlCad)&&x.note===item.note))s.adjustments.push(copy(item));
    else report.duplicates++;
  }
  for(const item of b.brokerInbox||[]){if(!s.brokerInbox.some(x=>x.id===item.id)){s.brokerInbox.push(copy(item));report.importInbox++;}}
  for(const item of b.conflicts||[]){if(!s.conflicts.some(x=>x.id===item.id))s.conflicts.push(copy(item));}
  for(const item of b.archive||[]){
    const previous=s.archive.find(x=>x.id===item.id);
    if(!previous){
      const next=copy(item),active=s.positions.find(p=>p.id===item.positionId);
      if(item.kind==='position'&&item.intradayUndo===true&&item.marketStateReturn!==true&&active&&String(active.externalId||active.id||'').startsWith('market-state:v1:')){
        preserveVerifiedArchive(next);next.redoDiscardReason='Unacknowledged legacy linked undo cannot release risk';
      }
      s.archive.push(next);
    }else {
      if(item.marketStateSupersededBy&&!previous.marketStateSupersededBy){previous.marketStateSupersededBy=item.marketStateSupersededBy;delete previous.restoredAt;}
      if(!previous.marketStateSupersededBy&&item.restoredAt&&(!previous.restoredAt||item.restoredAt>previous.restoredAt))previous.restoredAt=item.restoredAt;
      if(item.redoDiscardedAt&&(!previous.redoDiscardedAt||item.redoDiscardedAt>previous.redoDiscardedAt)){previous.redoDiscardedAt=item.redoDiscardedAt;previous.redoDiscardReason=item.redoDiscardReason;}
    }
  }
  // Apply only the explicitly recorded merge risk policy to a surviving primary.
  for(const item of newMerges){
    const p=s.positions.find(x=>x.id===item.record.targetId);
    if(p&&!mergeSources.has(p.id)&&item.record.appliedRisk)Object.assign(p,copy(item.record.appliedRisk));
  }
  reconcileTimelineArchives(s);
  reconcileArchivedLedger(s);
  for(const item of b.importLog||[]){if(!s.importLog.some(x=>x.id===item.id))s.importLog.push(copy(item));}
  s.customClosed=[...new Set([...s.customClosed,...(b.customClosed||[])])].sort();
  for(const p of s.positions){const a=s.accounts.find(x=>x.id===p.accountId);if(!a||calculatePosition(p,a,'9999-12-31').issues.length){throw new Error(`Import would create an impossible execution sequence on ${p.ticker}. No changes applied.`);}}
  return {next:normalizeLedger(s),report};
}
export function backupSnapshot(state){
  const s=normalizeLedger(state);
  return {...s,schema:SCHEMA,backup:{kind:'complete-recovery-and-chatgpt-handoff',createdAt:new Date().toISOString(),contains:['accounts','equityCheckpoints','positions','fills','exits','journalEntries','planHistory','brokerInbox','conflicts','importLog','adjustments','customClosed','archive'],canonicalMasterPolicy:'This is external source evidence. Do not write to DK Trading Review Master without explicit user commit; reconcile IDs and source before appending, and update NQ/SPX master per the project protocol.'}};
}
