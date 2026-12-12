// 0DTE uses the existing position/transaction ledger. Draft calculations are pure.
import {calculatePosition,round2,roundUp} from './risk.mjs';
import {parseIbkrTrades,contractMatches} from './ibkr.mjs';
import {estimateOrderFee} from './fees.mjs';
import {parseDay,torontoToday} from './calendar.mjs';
import {easternClockMs} from './option-preview.mjs';
export const isIntraday=a=>a?.portfolioType==='0dte';
// Timed lockouts use absolute timestamps so reloads and stale devices cannot
// restart a timer or shorten a lockout. Legacy date-only locks end at 4 PM ET.
function lockoutRecords(account){
 const rows=Array.isArray(account?.intradayLockouts)?account.intradayLockouts:[];
 const records=new Map();
 for(const row of rows){
  const legacy=typeof row==='string';
  const date=legacy?row:row?.date;
  if(!parseDay(date))continue;
  const startMs=legacy?easternClockMs(date,0):row.startMs;
  const untilMs=legacy?easternClockMs(date,16):row.untilMs;
  const mode=legacy?'all-day':row.mode;
  if(!['all-day','custom'].includes(mode)||!Number.isSafeInteger(startMs)||!Number.isSafeInteger(untilMs)||untilMs<=startMs||!Number.isFinite(new Date(untilMs).valueOf()))continue;
  const record={date,mode,startMs,untilMs};
  records.set([date,mode,startMs,untilMs].join('|'),record);
 }
 return [...records.values()].sort((a,b)=>a.startMs-b.startMs||a.untilMs-b.untilMs||a.mode.localeCompare(b.mode));
}
export function activeIntradayLockout(account,now=Date.now()){
 if(!isIntraday(account)||!Number.isFinite(now))return null;
 return lockoutRecords(account).filter(r=>r.startMs<=now&&now<r.untilMs).sort((a,b)=>b.untilMs-a.untilMs)[0]||null;
}
export function isIntradayRiskLocked(account,now=Date.now()){
 return !!activeIntradayLockout(account,now);
}
export function intradayLockoutEnd(date,mode,minutes,now=Date.now()){
 if(!parseDay(date)||!Number.isSafeInteger(now)||torontoToday(new Date(now))!==date)throw Error('Choose today’s 0DTE session.');
 if(mode==='all-day'){
  const end=easternClockMs(date,16);
  if(end<=now)throw Error('The 4:00 PM ET close has already passed.');
  return end;
 }
 if(mode!=='custom')throw Error('Choose a lockout duration.');
 const n=Number(minutes);
 if(!Number.isInteger(n)||n<1||n>1440)throw Error('Enter a whole number from 1 to 1440 minutes.');
 return now+n*60000;
}
export function lockIntradayRisk(account,date,mode='all-day',minutes=null,now=Date.now()){
 if(!isIntraday(account))throw Error('Choose a 0DTE portfolio.');
 if(isIntradayRiskLocked(account,now))return false;
 const untilMs=intradayLockoutEnd(date,mode,minutes,now);
 account.intradayLockouts=[...lockoutRecords(account),{date,mode,startMs:now,untilMs}];
 return true;
}
export function mergeIntradayLockouts(target,incoming){
 if(!isIntraday(target)||!isIntraday(incoming)||!Array.isArray(incoming.intradayLockouts))return false;
 const previous=lockoutRecords(target);
 const merged=lockoutRecords({intradayLockouts:[...previous,...incoming.intradayLockouts]});
 if(JSON.stringify(previous)===JSON.stringify(merged))return false;
 target.intradayLockouts=merged;
 return true;
}
export function lockoutCountdown(untilMs,now=Date.now()){
 const seconds=Math.max(0,Math.ceil((untilMs-now)/1000));
 const pad=n=>String(n).padStart(2,'0'),hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60),secs=seconds%60;
 return hours?hours+':'+pad(minutes)+':'+pad(secs):pad(minutes)+':'+pad(secs);
}
const num=v=>Number.isFinite(Number(v))?Number(v):0;
const clone=x=>structuredClone(x);
const pct=v=>Math.min(100,Math.max(0,Math.abs(num(v))));
export function entryEstimate(account,metrics,{qty,price,plannedLossPct,stressPct,fee}){
 const q=Number(qty),p=Number(price);
 if(!Number.isInteger(q)||q<1||!Number.isFinite(p)||p<=0)return null;
 const buy=fee===undefined?estimateOrderFee(account,'BUY',q):Math.max(0,num(fee));
 const sell=estimateOrderFee(account,'SELL',q),fx=num(account.fx);
 const premiumUsd=q*p*100,debitUsd=premiumUsd+buy,base=debitUsd*fx;
 const loss=(v)=>(q*p*100*pct(v)/100+buy+sell)*fx;
 const planned=plannedLossPct===null||plannedLossPct===undefined||plannedLossPct===''?null:loss(plannedLossPct);
 // Exactly the existing reserve basis, not a guaranteed stop. Include estimated
 // exit fees in the displayed planned loss / stress-loss estimate separately.
 const reserve=roundUp(base*(account.mode==='strict'?1:pct(stressPct??account.stressPct)/100),account.roundStep);
 const stressed=loss(stressPct??account.stressPct),maxExposure=(debitUsd+sell)*fx;
 // All entry estimates use the same daily capacity as the dashboard.
 // The optional stored snapshot only preserves the day's original limits.
 const provisional=!metrics.session;
 const equity=num(metrics.startEquityCad);
 const budget=num(metrics.budgetCad);
 const perTrade=num(metrics.perTradeCapCad);
 const available=num(metrics.availableCad);
 const allowance=Math.max(0,Math.min(available,perTrade));
 const plannedOver=planned!==null&&planned>allowance+.005;
 const dailyOver=Math.max(reserve,planned??0,stressed)>Math.max(0,available)+.005;
 const stressOver=Math.max(reserve,stressed)>allowance+.005;
 const strictOver=account.mode==='strict'&&reserve>allowance+.005;
 const fullExposureOver=maxExposure>allowance+.005;
 const over=plannedOver||dailyOver||stressOver||strictOver;
 const severity=plannedOver||dailyOver||strictOver?'danger':stressOver||fullExposureOver||planned===null?'warning':'ok';
 return {premiumUsd:round2(premiumUsd),premiumCad:round2(premiumUsd*fx),premiumAccountPct:equity>0?premiumUsd*fx/equity*100:null,debitUsd,baseCad:round2(base),plannedCad:planned===null?null:round2(planned),stressCad:round2(stressed),reserveCad:round2(reserve),maxExposureCad:round2(maxExposure),allowanceCad:round2(allowance),plannedAccountPct:planned===null||!(equity>0)?null:planned/equity*100,stressAccountPct:equity>0?stressed/equity*100:null,afterCad:round2(available-reserve),provisional,equityCad:equity,budgetCad:budget,availableCad:available,perTradeCapCad:perTrade,plannedOver,dailyOver,stressOver,strictOver,over,fullExposureOver,severity};
}

// Daily profit goal is advisory. It never changes loss budgets, open reserves,
// order eligibility, or historical fills. Compare net realized CAD (fees
// included) against the locked starting equity when available.
export function normalizeDailyGoalPct(value){
 const n=Number(value);
 return Number.isFinite(n)&&n>0&&n<=100?n:0;
}
export function dailyGoalProgress(account,metrics){
 const goalPct=normalizeDailyGoalPct(account?.dailyGoalPct);
 if(!isIntraday(account)||!goalPct)return null;
 const equityCad=round2(num(metrics.startEquityCad));
 if(!(equityCad>0))return null;
 const targetCad=Math.max(.01,round2(equityCad*goalPct/100));
 const pnlCad=round2(num(metrics.dayPnlCad));
 return {goalPct,equityCad,targetCad,pnlCad,returnPct:pnlCad/equityCad*100,progressPct:Math.max(0,Math.min(100,pnlCad/targetCad*100)),remainingCad:Math.max(0,round2(targetCad-pnlCad)),achieved:pnlCad>=targetCad,projected:!metrics.session};
}

export function startIntradaySession(account,date,equityCad){
 if(!isIntraday(account)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!(Number(equityCad)>0)||!Number.isFinite(Number(equityCad)))throw Error('Enter positive start-of-session equity.');
 account.intradaySessions??=[];
 if(account.intradaySessions.some(x=>x.date===date))throw Error('Session already started; equity and risk limits are locked.');
 const record={date,equityCad:round2(equityCad),riskPct:pct(account.riskPct??3),perTradeRiskPct:pct(account.perTradeRiskPct??1.5),createdAt:new Date().toISOString()};
 account.intradaySessions=[...account.intradaySessions,record];
 return record;
}
// Merge independent session starts without erasing older days. A conflicting
// same-day start is preserved in the existing conflict inbox, not silently chosen.
export function mergeIntradaySessions(target,incoming,conflicts){
 mergeIntradayLockouts(target,incoming);
 if(!Array.isArray(incoming?.intradaySessions))return;
 target.intradaySessions??=[];
 for(const r of incoming.intradaySessions){
  const old=target.intradaySessions.find(x=>x.date===r.date);
  if(!old){target.intradaySessions.push(clone(r));continue;}
  if(['equityCad','riskPct','perTradeRiskPct'].every(k=>Number(old[k])===Number(r[k])))continue;
  const id='intraday-session:'+target.id+':'+r.date+':'+[r.equityCad,r.riskPct,r.perTradeRiskPct].join(':');
  if(!conflicts.some(x=>x.id===id))conflicts.push({id,kind:'account-settings',accountId:target.id,date:r.createdAt||r.date,existing:clone(old),imported:clone(r),reason:'Conflicting 0DTE session start; existing locked equity/limits retained.'});
 }
 target.intradaySessions.sort((a,b)=>a.date.localeCompare(b.date));
}
const timeSeconds=t=>{const m=String(t||'').match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);return m?+m[1]*3600+ +m[2]*60+ +(m[3]||0):NaN;};
const qty=rows=>rows.reduce((s,x)=>s+num(x.qty),0);
const avg=rows=>rows.reduce((s,x)=>s+num(x.qty)*num(x.price),0)/qty(rows);
const sorted=rows=>[...rows].sort((a,b)=>timeSeconds(a.time)-timeSeconds(b.time));
const closeTime=(a,b)=>Number.isFinite(timeSeconds(a))&&Number.isFinite(timeSeconds(b))&&Math.abs(timeSeconds(a)-timeSeconds(b))<=180;
// Complete flat-to-flat groups only. A same-second sell/buy ordering is
// ambiguous unless the export order itself is usable; quarantine those groups.
export function groupIntradayTrades(trades){
 const byKey=new Map(),groups=[],pending=[];
 for(const t of trades){
  const key=[t.account,t.symbol,t.tradeDate].join('|');
  if(!byKey.has(key))byKey.set(key,[]);
  byKey.get(key).push(t);
 }
 for(const rows of byKey.values()){
  if(rows.some((t,i)=>i&&t.time===rows[i-1].time&&t.side!==rows[i-1].side)){pending.push(...rows);continue;}
  let group=[],open=0,bad=false;
  for(let i=0;i<rows.length;i++){
   const t=rows[i];group.push(t);
   if(i&&t.time===rows[i-1].time&&t.side!==rows[i-1].side)bad=true;
   open+=t.side==='BUY'?t.qty:-t.qty;
   if(open<0)bad=true;
   if(open===0&&!bad){groups.push(group);group=[];}
  }
  if(group.length)pending.push(...group);
  // If the source sequence went short or same-second mixed sides, hold the
  // remaining rows; never fabricate a long position or reorder executions.
 }
 return {groups,pending};
}
function groupOverlapsPosition(p,g){
 const date=g[0].tradeDate;
 const fs=(p.fills||[]).filter(t=>t.date===date),xs=(p.exits||[]).filter(t=>t.date===date);
 if(!fs.length)return false;
 if([...fs,...xs].some(t=>t.timeUnverified||!Number.isFinite(timeSeconds(t.time))))return true;
 const start=Math.min(...fs.map(t=>timeSeconds(t.time)));
 const end=qty(fs)===qty(xs)&&xs.length?Math.max(...xs.map(t=>timeSeconds(t.time))):Infinity;
 const first=timeSeconds(g[0].time),last=timeSeconds(g.at(-1).time);
 return start<=last+180&&end>=first-180;
}
function linkedProvisionalMatches(position,group){
 if(!String(position.externalId||position.id||'').startsWith('market-state:v1:'))return false;
 const buys=group.filter(t=>t.side==='BUY'),sells=group.filter(t=>t.side==='SELL'),fs=sorted(position.fills||[]),xs=sorted(position.exits||[]);
 if(!fs.length||!buys.length||!sells.length||[...fs,...xs].some(t=>t.broker?.sourceKey||t.timeUnverified||t.price===null||t.date!==group[0].tradeDate))return false;
 if(qty(fs)!==qty(buys)||qty(xs)>qty(sells)||Math.abs(avg(fs)-avg(buys))>.0100001||!closeTime(fs[0].time,buys[0].time))return false;
 // Every recorded provisional exit must uniquely match a broker execution.
 // Never guess which partial exit owned a note or infer a missing sale.
 const used=new Set();
 for(const x of xs){const hits=sells.filter(t=>!used.has(t.sourceKey)&&x.qty===t.qty&&Math.abs(num(x.price)-t.price)<=.0100001&&closeTime(x.time,t.time));if(hits.length!==1)return false;used.add(hits[0].sourceKey);}
 return true;
}
function manualMatches(position,group){
 if(linkedProvisionalMatches(position,group))return true;
 const buys=group.filter(t=>t.side==='BUY'),sells=group.filter(t=>t.side==='SELL');
 const fs=sorted(position.fills||[]),xs=sorted(position.exits||[]);
 if(!fs.length||!xs.length||[...fs,...xs].some(t=>t.broker?.sourceKey||t.timeUnverified||t.price===null||t.date!==group[0].tradeDate))return false;
 if(qty(fs)!==qty(xs)||qty(fs)!==qty(buys)||qty(xs)!==qty(sells))return false;
 return Math.abs(avg(fs)-avg(buys))<=.0100001&&Math.abs(avg(xs)-avg(sells))<=.0100001&&closeTime(fs[0].time,buys[0].time)&&closeTime(xs.at(-1).time,sells.at(-1).time);
}
function brokerTx(t,a,manualRows){
 const sameSide=(manualRows||[]).filter(x=>x.qty===t.qty&&Math.abs(num(x.price)-t.price)<=.0100001&&closeTime(x.time,t.time));
 const annotation=sameSide.length===1?sameSide[0]:null;
 const out={id:t.sourceKey,date:t.tradeDate,time:t.time,qty:t.qty,price:t.price,fee:t.fee,fx:annotation?.fx??manualRows?.[0]?.fx??a.fx,feeEstimated:false,broker:{source:'IBKR Flex CSV',sourceKey:t.sourceKey,account:t.account,contract:t.symbol,commissionRaw:t.commission,netCash:t.netCash,raw:t.raw,timezoneStatus:'User confirmed export times are ET'}};
 if(annotation)for(const key of ['reason','tpLabel','underlyingAtExit','underlyingAtEntry','notes','annotationEditedAt'])if(annotation[key]!==undefined)out[key]=clone(annotation[key]);
 return out;
}
// Called only on explicit 0DTE portfolio import with full-day ET export.
// No match by price or time alone. Incomplete and ambiguous groups are held.
export function reconcileIntradayImport(state,text,{accountId,brokerAccountId,filename='IBKR statement',etConfirmed=false}={}){
 if(!etConfirmed)throw Error('Confirm that IBKR execution timestamps are Eastern time.');
 const s=clone(state),a=s.accounts.find(x=>x.id===accountId);
 if(!isIntraday(a))throw Error('Select a 0DTE portfolio.');
 const broker=String(brokerAccountId||'').trim().toUpperCase();
 if(!broker||a.brokerAccountId&&a.brokerAccountId!==broker)throw Error('Confirm the portfolio’s IBKR account.');
 if(s.accounts.some(x=>x.id!==a.id&&isIntraday(x)&&x.brokerAccountId===broker))throw Error('That IBKR account is already linked to another 0DTE portfolio.');
 s.brokerInbox??=[];s.archive??=[];s.importLog??=[];
 const parsed=parseIbkrTrades(text),report={fileType:'ibkr',total:parsed.totalRows,added:0,duplicates:0,sourceLinked:0,newPositions:0,newAccounts:0,updatedPositions:0,pending:0,issueList:[],ambiguous:parsed.repeatedSignatures,ignored:0};
 const relevant=parsed.trades.filter(t=>t.account===broker&&t.contract.expiry===t.tradeDate);
 report.ignored=parsed.totalRows-relevant.length;
 if(!relevant.length)throw Error('No same-day-expiry option executions for the selected IBKR account.');
 a.brokerAccountId=broker;
 const hold=(rows,reason)=>{
  for(const t of rows){const key=t.sourceKey||'intraday-error:'+t.rowNumber;
   if(!s.brokerInbox.some(x=>x.id===key))s.brokerInbox.push({id:key,source:'IBKR Flex CSV / 0DTE',reason,tradeDate:t.tradeDate,ticker:t.contract?.ticker||t.symbol,side:t.side,raw:t.raw,sourceKey:t.sourceKey});
   report.pending++;
  }
  if(!report.issueList.includes(reason))report.issueList.push(reason);
 };
 const known=new Set(s.positions.flatMap(p=>[...(p.fills||[]),...(p.exits||[])].map(t=>t.broker?.sourceKey).filter(Boolean)));
 for(const ar of s.archive.filter(x=>!x.restoredAt)){if(ar.kind==='transaction'&&ar.record?.tx?.broker?.sourceKey)known.add(ar.record.tx.broker.sourceKey);if(ar.kind==='position')for(const t of [...(ar.record?.fills||[]),...(ar.record?.exits||[])])if(t.broker?.sourceKey)known.add(t.broker.sourceKey);}
 const selectedErrors=parsed.errors.filter(t=>t.account===broker&&t.assetClass==='OPT'&&(!t.contract||!t.tradeDate||t.contract.expiry===t.tradeDate));
 // A malformed row could be a missing partial; do not infer a complete day.
 if(selectedErrors.length||parsed.repeatedSignatures){
  hold([...relevant.filter(t=>!known.has(t.sourceKey)),...selectedErrors],'Malformed or indistinguishable execution rows; verify the complete IBKR export before reconciliation.');
  report.duplicates=relevant.filter(t=>known.has(t.sourceKey)).length;
  return {next:s,report};
 }
 const {groups,pending}=groupIntradayTrades(relevant);
 hold(pending.filter(t=>!known.has(t.sourceKey)),'Incomplete or ambiguous flat-to-flat execution sequence; import complete session.');
 report.duplicates+=pending.filter(t=>known.has(t.sourceKey)).length;
 const original=s.positions.slice();
 const manual=original.filter(p=>p.accountId===a.id&&[...(p.fills||[]),...(p.exits||[])].some(t=>!t.broker?.sourceKey));
 const candidates=new Map(groups.map(g=>[g,manual.filter(p=>contractMatches(p,g[0])&&manualMatches(p,g))]));
 for(const g of groups){
  const duplicates=g.filter(t=>known.has(t.sourceKey));
  if(duplicates.length===g.length){report.duplicates+=g.length;for(const t of g)s.brokerInbox=s.brokerInbox.filter(x=>x.id!==t.sourceKey);continue;}
  if(duplicates.length){report.duplicates+=duplicates.length;hold(g.filter(t=>!known.has(t.sourceKey)),'Overlapping partial broker group; no second economic trade created.');continue;}
  const matches=candidates.get(g);
  const unique=matches.length===1&&[...candidates.values()].filter(arr=>arr.includes(matches[0])).length===1;
  if(matches.length&&!unique){hold(g,'Multiple possible manual round trips; review rather than guess.');continue;}
  const sameContract=manual.filter(p=>contractMatches(p,g[0])&&groupOverlapsPosition(p,g));
  const root=t=>String(t||'').toUpperCase()==='SPX'?'SPXW':String(t||'').toUpperCase();
  const possible=p=>root(p.ticker)===root(g[0].contract.ticker)&&p.expiry===g[0].contract.expiry&&Number(p.strike)===g[0].contract.strike&&groupOverlapsPosition(p,g);
  const otherLinked=original.some(p=>String(p.externalId||p.id||'').startsWith('market-state:v1:')&&(p.accountId===a.id||s.accounts.find(x=>x.id===p.accountId)?.brokerAccountId===broker)&&possible(p)&&(!unique||p.id!==matches[0].id));
  const logicalRoot=id=>String(id||'').split(':rev:')[0];
  const returnedLinked=s.archive.some(ar=>ar.kind==='position'&&!ar.restoredAt&&!(ar.marketStateSupersededBy&&unique&&logicalRoot(ar.positionId)===logicalRoot(matches[0].id))&&String(ar.record?.externalId||ar.record?.id||'').startsWith('market-state:v1:')&&(ar.record.accountId===a.id||s.accounts.find(x=>x.id===ar.record.accountId)?.brokerAccountId===broker)&&possible(ar.record));
  if(otherLinked||returnedLinked){hold(g,'Possible linked or returned entry overlap, including a contract-side discrepancy; review rather than duplicate.');continue;}
  const brokerCollision=original.some(p=>contractMatches(p,g[0])&&(p.accountId===a.id||s.accounts.find(x=>x.id===p.accountId)?.brokerAccountId===broker)&&[...p.fills,...p.exits].some(t=>t.broker?.sourceKey)&&groupOverlapsPosition(p,g));
  // Also prevent migration from a historical swing portfolio from silently
  // duplicating a previously manually recorded 0DTE round trip.
  const cross=original.some(p=>p.accountId!==a.id&&contractMatches(p,g[0])&&p.fills.some(f=>f.date===g[0].tradeDate&&!f.broker?.sourceKey)&&s.accounts.find(x=>x.id===p.accountId)?.brokerAccountId===broker);
  if(cross||brokerCollision||!unique&&sameContract.length){hold(g,'Existing trade could overlap this group; no duplicate position created.');continue;}
  let p=unique?matches[0]:{id:'0dte:'+g[0].sourceKey,accountId:a.id,externalId:'',source:'IBKR Flex CSV / 0DTE',ideaId:'0DTE-'+g[0].tradeDate+'-'+g[0].contract.ticker,ticker:g[0].contract.ticker,optionType:g[0].contract.optionType,strike:g[0].contract.strike,expiry:g[0].contract.expiry,stressPct:null,plannedLossPct:null,underlyingInvalidation:'',targetLevels:'',notes:'',journalEntries:[],planHistory:[],fills:[],exits:[]};
  const fs=p.fills||[],xs=p.exits||[];
  const next={...p,fills:g.filter(t=>t.side==='BUY').map(t=>brokerTx(t,a,fs)),exits:g.filter(t=>t.side==='SELL').map(t=>brokerTx(t,a,xs))};
  const m=calculatePosition(next,a,g[0].tradeDate);
  if(m.issues.length||m.qty!==0){hold(g,'Broker round trip does not establish a valid fully closed position.');continue;}
  if(unique){
   // Keep all provisional executions and annotations as auditable tombstones,
   // but replace active economics exactly once. Cloud merge applies these same
   // existing tombstone rules, so a stale snapshot cannot revive a manual fill.
   for(const [side,rows] of [['BUY',fs],['SELL',xs]])for(const tx of rows){
    const id='0dte-reconciled:'+p.id+':'+tx.id;
    if(!s.archive.some(x=>x.id===id))s.archive.push({id,kind:'transaction',positionId:p.id,reconciledIntoPositionId:p.id,label:'0DTE provisional '+side+' replaced by broker executions',date:new Date().toISOString(),record:{side,tx:clone(tx)}});
   }
   Object.assign(p,next);report.sourceLinked+=g.length;report.updatedPositions++;
  }else{s.positions.push(next);report.newPositions++;report.added+=g.length;}
  // A successful broker reconciliation supersedes provisional redo history.
  discardIntradayRedo(s,p.id,'IBKR execution reconciliation');
  for(const ar of s.archive.filter(x=>x.kind==='position'&&x.intradayUndo&&!x.restoredAt&&!x.redoDiscardedAt&&x.record?.accountId===a.id&&contractMatches(x.record,g[0])&&groupOverlapsPosition(x.record,g)))discardIntradayRedo(s,ar.positionId,'IBKR execution reconciliation');
  for(const t of g){known.add(t.sourceKey);s.brokerInbox=s.brokerInbox.filter(x=>x.id!==t.sourceKey);}
 }
 if(report.added||report.sourceLinked||report.pending)s.importLog.push({id:globalThis.crypto?.randomUUID?.()||'import-'+Date.now(),date:new Date().toISOString(),type:'IBKR CSV / 0DTE',sourceName:filename,added:report.added,duplicates:report.duplicates,sourceLinked:report.sourceLinked,pending:report.pending});
 return {next:s,report};
}


// Provisional entry/exit undo: keep the economic ledger canonical and use
// existing archive tombstones, not whole-account snapshots. No verified
// broker execution can be undone. Last five actions per position/attempt.
const undoKey=()=>globalThis.crypto?.randomUUID?.()||'undo-'+Date.now()+'-'+Math.random().toString(36).slice(2);
const activeRedo=(state,id)=>(state.archive||[]).filter(x=>x.intradayUndo&&x.positionId===id&&!x.restoredAt&&!x.redoDiscardedAt).sort((a,b)=>(a.undoOrder||0)-(b.undoOrder||0));
const hasBroker=p=>[...(p?.fills||[]),...(p?.exits||[])].some(t=>t.broker?.sourceKey);
export const isLinkedMarketPosition=p=>String(p?.externalId||p?.id||'').startsWith('market-state:v1:');
const hasExitHistory=(s,p)=>!!p?.exits?.length||(s.archive||[]).some(x=>x.positionId===p?.id&&(x.kind==='transaction'&&x.record?.side==='SELL'||x.kind==='position'&&x.record?.exits?.length));
function linkedRestoreConflict(s,a,p){
 const first=p.fills[0],root=x=>x==='SPX'?'SPXW':x;
 return s.positions.some(x=>x.id!==p.id&&(x.accountId===a.id||a.brokerAccountId&&s.accounts.some(t=>t.id===x.accountId&&t.brokerAccountId===a.brokerAccountId))&&root(x.ticker)===root(p.ticker)&&x.expiry===p.expiry&&Number(x.strike)===Number(p.strike)&&(calculatePosition(x,s.accounts.find(t=>t.id===x.accountId)||a,'9999-12-31').qty>0||x.fills.some(f=>f.date===first.date&&(!Number.isFinite(timeSeconds(f.time))||!Number.isFinite(timeSeconds(first.time))||Math.abs(timeSeconds(f.time)-timeSeconds(first.time))<=180))));
}
export function discardIntradayRedo(state,id,reason='New provisional execution recorded'){
 for(const item of activeRedo(state,id)){item.redoDiscardedAt=new Date().toISOString();item.redoDiscardReason=reason;}
}

// Swing positions may have multiple buys and partial sales. Record order is
// authoritative for newly logged manual executions; old records fall back to
// their stored execution date/time. Never undo an IBKR-linked execution, or a
// manual action on which a later broker execution depends.
const swingExecStamp=x=>x.tx.date+'T'+(x.tx.time||(x.side==='BUY'?'00:00':'23:59'));
const swingActions=p=>[...(p?.fills||[]).map((tx,index)=>({tx,index,side:'BUY'})),...(p?.exits||[]).map((tx,index)=>({tx,index,side:'SELL'}))].sort((a,b)=>{
 const ar=a.tx.recordedAt||swingExecStamp(a),br=b.tx.recordedAt||swingExecStamp(b);
 return ar.localeCompare(br)||swingExecStamp(a).localeCompare(swingExecStamp(b))||(a.side===b.side?a.index-b.index:a.side==='BUY'?-1:1);
});
const swingKey=p=>p?JSON.stringify([p.accountId,p.ticker,p.expiry,p.optionType,p.strike,swingActions(p).map(x=>[x.side,x.tx.id,x.tx.broker?.sourceKey||'',!!x.tx.broker]).sort((a,b)=>String(a[1]).localeCompare(String(b[1])))]):'absent';
function swingUndoStep(p,a){
 const actions=swingActions(p),last=actions.at(-1);
 if(!last||!last.tx.id||last.tx.broker)return null;
 if(actions.some(x=>x.tx.broker&&swingExecStamp(x)>=swingExecStamp(last)))return null;
 const trial=clone(p),k=last.side==='BUY'?'fills':'exits';
 trial[k].splice(last.index,1);
 if(!trial.fills.length&&trial.exits.length)return null;
 if(calculatePosition(trial,a,'9999-12-31').issues.length)return null;
 return {...last,trial,whole:!trial.fills.length&&!trial.exits.length,label:last.side==='SELL'?'exit':trial.fills.length?'added contracts':'entry'};
}
function swingHistoryStatus(state,a,id){
 const none={canUndo:false,canRedo:false,undoCount:0,redoCount:0,position:null};
 const current=state.positions.find(p=>p.id===id&&p.accountId===a.id);
 const redo=activeRedo(state,id),archived=redo.find(x=>x.kind==='position'),p=current||archived?.record;
 if(!p||p.accountId!==a.id)return none;
 const lastRedo=redo.at(-1);
 const redoValid=!!lastRedo&&lastRedo.swingUndo&&lastRedo.remainingKey===swingKey(current)&&(!lastRedo.record?.tx?.broker)&&(!lastRedo.record?.fills?.some(x=>x.broker))&&(!lastRedo.record?.exits?.some(x=>x.broker))&&(!current?!conflictsWithOtherAttempt(state,a,p):true);
 let n=0,trial=current,step=null;
 const limit=Math.max(0,5-(redoValid?redo.length:0));
 while(trial&&n<limit){const x=swingUndoStep(trial,a);if(!x)break;if(!step)step=x;n++;trial=x.whole?null:x.trial;}
 return {canUndo:n>0,canRedo:redoValid,undoCount:n,redoCount:redoValid?Math.min(5,redo.length):0,position:p,undoneEntry:!current,undoLabel:step?.label,redoLabel:redoValid?(lastRedo.kind==='position'?'entry':lastRedo.record.side==='BUY'?'added contracts':'exit'):null,nextUndo:step};
}
function applySwingHistory(s,a,id,direction){
 const h=swingHistoryStatus(s,a,id);
 if(!['undo','redo'].includes(direction)||!h[direction==='undo'?'canUndo':'canRedo'])throw Error('No eligible manual '+direction+' action. Broker-verified executions are protected.');
 const p=s.positions.find(x=>x.id===id&&x.accountId===a.id);let label;
 s.archive??=[];
 if(direction==='undo'){
  if(!h.canRedo)discardIntradayRedo(s,id,'New execution or reconciliation changed history');
  const x=h.nextUndo,date=new Date().toISOString(),remainingKey=swingKey(x.whole?null:x.trial);
  const audit={id:undoKey(),intradayUndo:true,swingUndo:true,positionId:id,date,undoOrder:activeRedo(s,id).length+1,remainingKey,label:p.ticker+' manual '+x.label+' undone'};
  if(x.whole){s.archive.push({...audit,kind:'position',record:clone(p)});s.positions=s.positions.filter(y=>y.id!==id);}
  else{s.archive.push({...audit,kind:'transaction',record:{side:x.side,tx:clone(x.tx),index:x.index}});const k=x.side==='BUY'?'fills':'exits';p[k].splice(x.index,1);}
  label=x.label;
 }else{
  const item=activeRedo(s,id).at(-1);
  if(item.kind==='position'){
   if(p||conflictsWithOtherAttempt(s,a,item.record))throw Error('Restoring this entry could duplicate another position.');
   s.positions.push(clone(item.record));label='entry';
  }else{
   const {side,tx,index}=item.record,k=side==='BUY'?'fills':'exits';
   if(!p||tx.broker||s.positions.some(x=>[...x.fills,...x.exits].some(t=>t.id===tx.id)))throw Error('This execution cannot be restored safely.');
   p[k].splice(Math.min(p[k].length,Math.max(0,index??p[k].length)),0,clone(tx));
   label=side==='BUY'?'added contracts':'exit';
  }
  item.restoredAt=new Date().toISOString();
 }
 const next=s.positions.find(x=>x.id===id);
 if(next&&calculatePosition(next,a,'9999-12-31').issues.length)throw Error('Correction would create an impossible execution sequence.');
 return {next:s,label,direction};
}

export function intradayHistoryStatus(state,accountId,id){
 const a=state.accounts.find(x=>x.id===accountId);
 const none={canUndo:false,canRedo:false,undoCount:0,redoCount:0,position:null};
 if(!a)return none;
 if(!isIntraday(a))return swingHistoryStatus(state,a,id);
 const current=state.positions.find(x=>x.id===id&&x.accountId===accountId);
 const redo=activeRedo(state,id),entry=redo.find(x=>x.kind==='position');
 const p=current||entry?.record;
 if(!p||p.accountId!==accountId||hasBroker(p)||p.fills?.length!==1)return none;
 // Redo entries are in reverse application order; only the last five actions
 // on the active history branch are eligible, even after repeated undos.
 const active=current?1+(current.exits||[]).length:0;
 const undoCount=Math.min(isLinkedMarketPosition(p)&&hasExitHistory(state,p)?Math.max(0,active-1):active,Math.max(0,5-redo.length));
 const nextUndo=current?(current.exits?.length?'exit':'entry'):null;
 const nextRedo=redo.at(-1);
 return {canUndo:undoCount>0,canRedo:!!nextRedo,undoCount,redoCount:Math.min(5,redo.length),position:p,undoneEntry:!current,undoLabel:nextUndo,redoLabel:nextRedo?.kind==='position'?'entry':nextRedo?'exit':null};
}
export function undoneIntradayPositions(state,accountId,day){
 const ids=[...new Set((state.archive||[]).filter(x=>x.kind==='position'&&x.intradayUndo&&!x.restoredAt&&!x.redoDiscardedAt&&x.record?.accountId===accountId).map(x=>x.positionId))];
 const a=state.accounts.find(x=>x.id===accountId);
 return ids.map(id=>intradayHistoryStatus(state,accountId,id)).filter(x=>x.undoneEntry&&x.canRedo&&(isIntraday(a)?x.position.expiry<=day:x.position.fills.some(t=>t.date<=day))).map(x=>x.position);
}
function conflictsWithOtherAttempt(state,a,p){
 // A restored provisional entry must not recreate an overlapping attempt.
 const first=p.fills[0], start=timeSeconds(first.time);
 return state.positions.some(other=>other.id!==p.id&&other.accountId===a.id&&other.ticker===p.ticker&&other.expiry===p.expiry&&other.optionType===p.optionType&&Number(other.strike)===Number(p.strike)&&(
  calculatePosition(other,a,'9999-12-31').qty>0||
  other.fills.some(t=>t.date===first.date&&(!Number.isFinite(start)||!Number.isFinite(timeSeconds(t.time))||Math.abs(timeSeconds(t.time)-start)<=180))
 ));
}
export function applyIntradayHistory(state,accountId,id,direction,{confirmedErroneous=false}={}){
 const s=clone(state),a=s.accounts.find(x=>x.id===accountId);
 if(a&&!isIntraday(a))return applySwingHistory(s,a,id,direction);
 const status=intradayHistoryStatus(s,accountId,id);
 if(!['undo','redo'].includes(direction)||!status[direction==='undo'?'canUndo':'canRedo'])throw Error('No eligible provisional '+direction+' action.');
 const p=s.positions.find(x=>x.id===id&&x.accountId===accountId);
 s.archive??=[];
 let label;
 if(direction==='undo'){
  const tx=p.exits.at(-1),date=new Date().toISOString();
  if(tx){
   s.archive.push({id:undoKey(),kind:'transaction',intradayUndo:true,positionId:id,date,label:p.ticker+' provisional exit undone',record:{side:'SELL',tx:clone(tx)}});
   p.exits.pop();label='exit';
  }else{
   if(isLinkedMarketPosition(p)&&(!confirmedErroneous||hasExitHistory(s,p)||hasBroker(p)))throw Error('Confirm the entry was erroneous; executed exits or broker fills require reconciliation.');
   s.archive.push({id:undoKey(),kind:'position',intradayUndo:true,positionId:id,date,label:p.ticker+' provisional entry undone',record:clone(p),...(isLinkedMarketPosition(p)?{marketStateReturn:true,returnReason:'User confirmed erroneous provisional entry; original retained'}:{})});
   s.positions=s.positions.filter(x=>x.id!==id);label='entry';
  }
 }else{
  const item=activeRedo(s,id).at(-1);
  if(item.kind==='position'){
   if(p||hasBroker(item.record)||conflictsWithOtherAttempt(s,a,item.record)||isLinkedMarketPosition(item.record)&&(!item.marketStateReturn||hasExitHistory(s,item.record)||linkedRestoreConflict(s,a,item.record)))throw Error('Restoring this entry could duplicate another attempt. Review your records.');
   s.positions.push(clone(item.record));label='entry';
  }else{
   if(!p||hasBroker(p)||p.exits.some(x=>x.id===item.record.tx.id))throw Error('This exit cannot be restored safely.');
   p.exits.push(clone(item.record.tx));label='exit';
  }
  item.restoredAt=new Date().toISOString();
 }
 const next=s.positions.find(x=>x.id===id);
 if(next&&calculatePosition(next,a,'9999-12-31').issues.length)throw Error('Correction would create an impossible execution sequence.');
 return {next:s,label,direction};
}
