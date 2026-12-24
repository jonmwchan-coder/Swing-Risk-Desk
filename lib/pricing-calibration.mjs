import {valueOption,session} from './valuation.mjs';
// Pure calibration; no data fetches, orders, sizing, or portfolio state.
// Uses same European approximation + American intrinsic floor as Quick Size Check.
import {blackScholes,easternCloseMs,buildOCCSymbol} from './option-preview.mjs';
import {dayOffset,onOrBeforeSession,torontoToday} from './calendar.mjs';
const YEAR=365.2425*86400000, MIN=60000;
const INDEX=new Set(['SPX','SPXW','XSP','NANOS','NDX','NDXP','XND','RUT','RUTW','MRUT','VIX','VIXW','DJX','OEX','XEO','NQX','MXEA','MXEF','RUI','RUA','SML','MID']);
export function parsePricingContract(symbol,allowWeekly=false){
 const m=String(symbol).match(/^([A-Z][A-Z0-9.\-]{0,10})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/);
 if(!m||INDEX.has(m[1])&&!(allowWeekly&&m[1]==='SPXW'))return null;
 const c={ticker:m[1],expiry:'20'+m[2]+'-'+m[3]+'-'+m[4],strike:Number(m[6])/1000,optionType:m[5]==='C'?'Call':'Put'};
 return buildOCCSymbol(c)===symbol?c:null;
}
function boundedQuote(snap,now=Date.now(),maxSpread=.35){
 const b=snap?.latestQuote?.bp,a=snap?.latestQuote?.ap,at=Date.parse(snap?.latestQuote?.t);
 const prior=onOrBeforeSession(dayOffset(torontoToday(new Date(now)),-1));
 if(!Number.isFinite(at)||at>now||torontoToday(new Date(at))<prior||
  !Number.isFinite(b)||!Number.isFinite(a)||b<=0||a<b)return null;
 const mid=(a+b)/2;
 // Provisional, deliberately conservative gate; not an empirical confidence interval.
 if(a-b>Math.max(.05,mid*maxSpread))return null;
 return {mid,at,bid:b,ask:a,spread:(a-b)/mid};
}
export function qualityQuote(snap,now=Date.now()){return boundedQuote(snap,now);}
// Historical-only provisional input; strict quote quality is unchanged.
export function intervalQuote(snap,now=Date.now()){return boundedQuote(snap,now,.50);}
export function priceAtIV(contract,spot,iv,at){
 const years=(easternCloseMs(contract.expiry)-at)/YEAR;
 if(!(years>0))return null;
 const raw=valueOption({spot,strike:contract.strike,years,iv,type:contract.optionType},contract.ticker==='SPXW');
 return raw;
}
export function reverseIV(contract,spot,premium,at){
 if(!contract||![spot,premium,at].every(Number.isFinite)||spot<=0||premium<=0)return null;
 let lo=.0001,hi=10;
 const lower=priceAtIV(contract,spot,lo,at),upper=priceAtIV(contract,spot,hi,at);
 // No stable implied volatility when premium is effectively intrinsic or outside model bounds.
 if(lower===null||upper===null||premium-lower<.005||premium>=upper)return null;
 for(let i=0;i<64;i++){const mid=(lo+hi)/2;if(priceAtIV(contract,spot,mid,at)<premium)lo=mid;else hi=mid;}
 const iv=(lo+hi)/2;
 // Reject poorly identified volatility (1 vol point moves value by under half a cent).
 if(priceAtIV(contract,spot,iv+.01,at)-priceAtIV(contract,spot,iv,at)<.005)return null;
 return iv;
}
function synchronizedSpot(q,observations){
 return observations.filter(o=>Number.isFinite(o?.price)&&o.price>0&&Number.isFinite(Date.parse(o.at))&&Date.parse(o.at)<=q.at&&q.at-Date.parse(o.at)<=2*MIN).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0];
}
function usableSession(c,q){return c&&q&&session(c,q.at)!=='closed'&&q.at<easternCloseMs(c.expiry);}
export function calibrateExact(contract,snap,observations,now=Date.now()){
 const q=qualityQuote(snap,now);
 if(!usableSession(contract,q))return null;
 const iv=snap.impliedVolatility;
 if(Number.isFinite(iv)&&iv>0&&iv<=10)return {ivPct:iv*100,ivAt:new Date(q.at).toISOString(),ivSource:'Provider IV (quote-time proxy)',confidence:'indicative'};
 const anchor=synchronizedSpot(q,observations);
 if(!anchor)return null;
 const solved=reverseIV(contract,anchor.price,q.mid,q.at);
 return solved===null?null:{ivPct:solved*100,ivAt:new Date(q.at).toISOString(),ivSource:'Midpoint IV · synchronized underlying',confidence:'indicative',anchorSpotUsd:anchor.price,anchorSpotAt:anchor.at};
}
// A wider historical quote can constrain IV, without becoming a live quote.
// Require BOTH bid/ask roots, real synchronized spot (not parity), recent
// session, and a sufficiently narrow IV interval. No zero-bid/intrinsic guess.
export function calibrateInterval(contract,snap,observations,now=Date.now()){
 const q=intervalQuote(snap,now);
 if(!usableSession(contract,q)||q.spread<=.35)return null;
 const anchor=synchronizedSpot(q,observations);
 if(!anchor)return null;
 const lo=reverseIV(contract,anchor.price,q.bid,q.at),mid=reverseIV(contract,anchor.price,q.mid,q.at),hi=reverseIV(contract,anchor.price,q.ask,q.at);
 if(!(lo>0&&mid>=lo&&hi>=mid&&hi<=10&&(hi-lo)/mid<=.60))return null;
 return {ivPct:mid*100,ivLowPct:lo*100,ivHighPct:hi*100,ivAt:new Date(q.at).toISOString(),ivSource:'Bid/ask IV interval · synchronized underlying',confidence:'low',anchorSpotUsd:anchor.price,anchorSpotAt:anchor.at};
}
function varianceMix(a,b,w,field='ivPct'){return Math.sqrt((1-w)*a[field]**2+w*b[field]**2);}
export function interpolateCurve(contract,snapshots,observations,now=Date.now(),{bothSides=false,intervals=false,actualObservations=observations}={}){
 if(!contract)return null;
 const points=Object.entries(snapshots||{}).flatMap(([symbol,snap])=>{
  const c=parsePricingContract(symbol,true);
  if(!c||c.ticker!==contract.ticker||c.expiry!==contract.expiry||(!bothSides&&c.optionType!==contract.optionType)||c.strike===contract.strike)return [];
  const iv=calibrateExact(c,snap,observations,now)||(intervals?calibrateInterval(c,snap,actualObservations,now):null);
  return iv?[{strike:c.strike,side:c.optionType,...iv}]:[];
 });
 // Same-side strict points win ties; opposite side is only a fallback.
 const prefer=(a,b)=>Number(Boolean(a.ivLowPct))-Number(Boolean(b.ivLowPct))||Number(a.side!==contract.optionType)-Number(b.side!==contract.optionType);
 const lower=points.filter(p=>p.strike<contract.strike).sort((a,b)=>b.strike-a.strike||prefer(a,b))[0],upper=points.filter(p=>p.strike>contract.strike).sort((a,b)=>a.strike-b.strike||prefer(a,b))[0];
 if(!lower||!upper||upper.strike-lower.strike>contract.strike*.15||Math.abs(Date.parse(lower.ivAt)-Date.parse(upper.ivAt))>2*MIN||session(contract,Date.parse(lower.ivAt))!==session(contract,Date.parse(upper.ivAt)))return null;
 const w=Math.log(contract.strike/lower.strike)/Math.log(upper.strike/lower.strike);
 const bounds=lower.ivLowPct||upper.ivLowPct,lo={...lower,ivLowPct:lower.ivLowPct??lower.ivPct,ivHighPct:lower.ivHighPct??lower.ivPct},hi={...upper,ivLowPct:upper.ivLowPct??upper.ivPct,ivHighPct:upper.ivHighPct??upper.ivPct};
 return {ivPct:varianceMix(lower,upper,w),...(bounds?{ivLowPct:varianceMix(lo,hi,w,'ivLowPct'),ivHighPct:varianceMix(lo,hi,w,'ivHighPct')}:{}),ivAt:new Date(Math.min(Date.parse(lower.ivAt),Date.parse(upper.ivAt))).toISOString(),ivSource:bounds?'Interpolated same-expiry IV interval':bothSides?'Interpolated same-expiry call/put IV':'Interpolated same-expiry IV',confidence:'low',curve:[lower,upper]};
}
// Infer a discounted forward proxy only from time-matched calls and puts.
// Equity early exercise and feed modifications make this a low-confidence estimate.
export function parityAnchor(c,snapshots,now=Date.now()){
 const call=qualityQuote(snapshots[buildOCCSymbol({...c,optionType:'Call'})],now);
 const put=qualityQuote(snapshots[buildOCCSymbol({...c,optionType:'Put'})],now);
 if(!call||!put||Math.abs(call.at-put.at)>30000||session(c,call.at)==='closed'||session(c,call.at)!==session(c,put.at))return null;
 const t=Math.min(call.at,put.at),years=(easternCloseMs(c.expiry)-t)/YEAR;
 const price=c.strike*Math.exp(-.04*years)+call.mid-put.mid;
 if(!(price>0&&years>0&&years<=.25)||Math.abs(price-c.strike)>price*.1||
   call.ask-call.bid+put.ask-put.bid>price*.006)return null;
 return {price,at:new Date(t).toISOString(),feed:'implied spot · call/put parity'};
}
export function calibrateSet(c,snapshots,observations,now=Date.now()){
 const symbol=buildOCCSymbol(c),snap=snapshots[symbol],q=qualityQuote(snap,now);
 const pairs=Object.keys(snapshots).map(s=>parsePricingContract(s,true)).filter(k=>k&&k.ticker===c.ticker&&k.expiry===c.expiry&&k.optionType===c.optionType)
 .sort((a,b)=>Math.abs(a.strike-c.strike)-Math.abs(b.strike-c.strike)).slice(0,11);
 const anchors=pairs.map(k=>parityAnchor(k,snapshots,now)).filter(Boolean);
 const direct=calibrateExact(c,snap,observations,now);
 const proxy=anchors.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0];
 const implied=direct?null:calibrateExact(c,snap,anchors,now);
 const shared=[...observations,...anchors];
 const curve=interpolateCurve(c,snapshots,shared,now)||interpolateCurve(c,snapshots,shared,now,{bothSides:true});
 const interval=calibrateInterval(c,snap,observations,now);
 const rangeCurve=(!direct&&!implied&&!curve&&!interval)?interpolateCurve(c,snapshots,shared,now,{bothSides:true,intervals:true,actualObservations:observations}):null;
 const selected=direct||implied||curve||interval||rangeCurve;
 if(!selected)return {proxy};
 const stale=now-Date.parse(selected.ivAt)>120000;
 return {proxy,calibrated:{...selected,curve:(curve||rangeCurve)?.curve,ivSource:(implied?'Call/put parity IV':selected.ivSource)+(stale?' · historical':''),confidence:stale||implied||!q||selected.ivLowPct?'low':selected.confidence}};
}
