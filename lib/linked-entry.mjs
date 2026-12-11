/* Pure, additive entry transition for the future authenticated 0DTE bridge.
 * NOT an API endpoint. Trusted link and receipt must come from the server,
 * never from a caller-provided portfolio ID. Production persistence MUST
 * atomically claim the receipt identity and compare-and-swap the ledger.
 */
import {calculateAccount,calculatePosition} from './risk.mjs';
import {entryEstimate,startIntradaySession,activeIntradayLockout,isIntraday} from './intraday.mjs';
import {estimateOrderFee} from './fees.mjs';
import {draftContractKey} from './planner-contract.mjs';
import {parseDay,torontoToday} from './calendar.mjs';

const clone=x=>structuredClone(x);
const token=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(x);
const accountKey=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=150;
const numeric=(v,min,max,integer=false)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&(!integer||Number.isInteger(v));
const optional=(v,min,max)=>v===null||v===undefined?null:numeric(v,min,max)?v:NaN;
const seconds=t=>{const m=typeof t==='string'&&t.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);return m&&+m[1]<24&&+m[2]<60&&+(m[3]||0)<60?+m[1]*3600+ +m[2]*60+ +(m[3]||0):NaN;};
const etTime=ms=>new Intl.DateTimeFormat('en-GB',{timeZone:'America/Toronto',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(ms));
const normalizeTime=t=>t.length===5?t+':00':t;
const canonicalRoot=t=>t==='SPX'?'SPXW':t;
const possibleContract=(p,c)=>p.expiry===c.expiry&&canonicalRoot(String(p.ticker||'').toUpperCase())===canonicalRoot(c.ticker)&&Math.abs(Number(p.strike)-c.strike)<.000001;

export function normalizeLinkedEntry(link,raw,now=Date.now()){
 if(!link||link.enabled!==true||!token(link.marketOwnerId)||!token(link.deskOwnerId)||!accountKey(link.marketAccountKey)||!token(link.portfolioId))throw Error('No active verified account link');
 if(!raw||raw.instrument!=='0DTE'||raw.status!=='live'||raw.confirmedActualFill!==true||raw.accountKey!==link.marketAccountKey||!token(raw.recordId))throw Error('A confirmed linked 0DTE entry is required');
 if(!Number.isSafeInteger(now)||!Number.isFinite(new Date(now).valueOf()))throw Error('Invalid server time');
 const e=raw.entry||{},contract={ticker:e.ticker,optionType:e.optionType,strike:e.strike,expiry:e.expiry};
 if(typeof e.ticker!=='string'||!(/^[A-Z][A-Z0-9.-]{0,11}$/).test(e.ticker)||!numeric(e.strike,.001,99999.999)||!draftContractKey(contract)||!parseDay(e.date)||e.expiry!==e.date||!Number.isFinite(seconds(e.time)))throw Error('Exact same-day contract and execution time required');
 const today=torontoToday(new Date(now)),time=normalizeTime(e.time);
 if(e.date>today||(e.date===today&&seconds(time)>seconds(etTime(now))))throw Error('Execution time cannot be in the future');
 if(!numeric(e.qty,1,99999,true)||!numeric(e.price,.0001,1e5)||typeof e.lotto!=='boolean'||(!e.lotto&&!numeric(e.stressPct,0,100)))throw Error('Actual quantity, premium and explicit stress assumptions required');
 const plan=optional(e.plannedLossPct,0,100),plannedPremiumUsd=optional(e.plannedPremiumUsd,.0001,1e5),underlyingAtEntry=optional(e.underlyingAtEntry,.0001,1e8);
 if([plan,plannedPremiumUsd,underlyingAtEntry].some(Number.isNaN))throw Error('Invalid optional planning inputs');
 const identity='market-state:v1:'+link.marketOwnerId+':'+raw.recordId;
 // Keep identity independent of account so a replay cannot silently reroute
 // the same source trade to a different portfolio. Include scope in payload.
 const payload={identity,marketAccountKey:link.marketAccountKey,portfolioId:link.portfolioId,ticker:contract.ticker,optionType:contract.optionType,strike:contract.strike,expiry:contract.expiry,date:e.date,time,qty:e.qty,price:e.price,stressPct:e.lotto?100:e.stressPct,lotto:e.lotto,plannedLossPct:plan,plannedPremiumUsd,underlyingAtEntry};
 return Object.freeze(payload);
}
export function prepareLinkedEntry(state,link,raw,{sourceRevision,priorReceipt=null,now=Date.now()}={}){
 if(!state||!Array.isArray(state.accounts)||!Array.isArray(state.positions)||!Array.isArray(state.adjustments)||!Number.isSafeInteger(sourceRevision)||sourceRevision<0)throw Error('Authoritative ledger unavailable');
 const payload=normalizeLinkedEntry(link,raw,now),identity=payload.identity,signature=JSON.stringify(payload);
 const receiptBase={identity,signature,portfolioId:link.portfolioId,marketAccountKey:link.marketAccountKey,sourceRevision,receivedAt:new Date(now).toISOString()};
 const noChange=(status,reason)=>({expectedRevision:sourceRevision,nextState:null,receipt:{...receiptBase,status,reason},warnings:[]});
 if(priorReceipt){
  if(priorReceipt.identity!==identity||priorReceipt.signature!==signature||priorReceipt.portfolioId!==link.portfolioId)return noChange('conflict','Source identity already recorded with different execution details or portfolio; review required');
  // Do not recreate, reactivate, amend, or delete on retries, even if the
  // position has since been exited, reconciled, archived or returned.
  return {expectedRevision:sourceRevision,nextState:null,receipt:clone(priorReceipt),warnings:[],replayed:true};
 }
 const accounts=state.accounts.filter(x=>x.id===link.portfolioId);
 if(accounts.length!==1||!isIntraday(accounts[0]))throw Error('Linked 0DTE portfolio not found');
 const a=accounts[0],fx=Number(a.fx);
 if(!(fx>0)||!Number.isFinite(fx))return noChange('review','FX unavailable; execution requires risk-desk review');
 const archived=(state.archive||[]).filter(x=>x.kind==='position'&&x.record).map(x=>x.record);
 const all=[...state.positions,...archived];
 if(all.some(p=>p.id===identity||p.externalId===identity||(p.fills||[]).some(f=>f.id===identity+':fill'))||(state.archive||[]).some(x=>x.record?.tx?.id===identity+':fill'))return noChange('review','Existing source identity found without receipt; recover linkage, never create another position');
 const relevant=p=>p.accountId===a.id||(a.brokerAccountId&&state.accounts.some(x=>x.id===p.accountId&&x.brokerAccountId===a.brokerAccountId));
 const overlap=all.some(p=>relevant(p)&&possibleContract(p,payload)&&((p.fills||[]).some(f=>f.date===payload.date&&Math.abs(seconds(f.time)-seconds(payload.time))<=180&&Number(f.qty)===payload.qty&&Math.abs(Number(f.price)-payload.price)<=.0100001)||(state.positions.includes(p)&&calculatePosition(p,state.accounts.find(x=>x.id===p.accountId)||a,payload.date).qty>0)));
 if(overlap)return noChange('review','Existing or archived attempt may match this execution, including a possible Call/Put discrepancy; reconcile instead of duplicating');
 if((state.archive||[]).some(x=>x.kind==='transaction'&&x.record?.tx?.id===identity+':fill'))return noChange('review','Previously archived execution identity; recover linkage');
 const currentDay=torontoToday(new Date(now)),metrics=calculateAccount(state,a.id,payload.date);
 if(metrics.positions.some(x=>x.metrics.issues.length))return noChange('review','Existing ledger inconsistency must be reviewed');
 if(payload.date!==currentDay&&!metrics.session)return noChange('review','Delayed entry has no established historical daily risk session; review required');
 if(!(metrics.startEquityCad>0))return noChange('review','Opening equity unavailable; record execution through review workflow');
 const estimate=entryEstimate(a,metrics,{qty:payload.qty,price:payload.price,plannedLossPct:payload.plannedLossPct,stressPct:payload.stressPct});
 if(!estimate||!Number.isFinite(estimate.reserveCad))return noChange('review','Risk estimate unavailable');
 const next=clone(state),target=next.accounts.find(x=>x.id===a.id);
 if(!metrics.session){const session=startIntradaySession(target,payload.date,metrics.startEquityCad);session.createdAt=new Date(now).toISOString();}
 const p={id:identity,externalId:identity,accountId:a.id,source:'Market State 0DTE provisional',ideaId:'0DTE-'+payload.date+'-'+payload.ticker,ticker:payload.ticker,optionType:payload.optionType,strike:payload.strike,expiry:payload.expiry,stressPct:payload.stressPct,plannedLossPct:payload.plannedLossPct,fixedReserveCad:null,underlyingInvalidation:'',targetLevels:'',notes:'',journalEntries:[],planHistory:[],fills:[{id:identity+':fill',date:payload.date,time:payload.time,qty:payload.qty,price:payload.price,fee:estimateOrderFee(a,'BUY',payload.qty),fx,feeEstimated:true,underlyingAtEntry:payload.underlyingAtEntry}],exits:[]};
 next.positions.push(p);next.revision=Math.max(0,Number(next.revision)||0)+1;next.lastSavedAt=new Date(now).toISOString();
 const after=calculateAccount(next,a.id,currentDay),warnings=[];
 if(activeIntradayLockout(a,now))warnings.push('Recorded actual fill during lockout; new trade planning remains locked');
 if(estimate.over||after.availableCad<0)warnings.push('Risk limit exceeded; actual fill retained');
 return {expectedRevision:sourceRevision,nextState:next,receipt:{...receiptBase,status:'accepted',positionId:p.id,reserveCad:calculatePosition(p,a,payload.date).reserveCad},warnings};
}
