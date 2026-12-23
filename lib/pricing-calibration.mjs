// Pure calibration; no data fetches, orders, sizing, or portfolio state.
// Uses same European approximation + American intrinsic floor as Quick Size Check.
import {blackScholes,easternCloseMs,buildOCCSymbol} from './option-preview.mjs';
import {dayOffset,onOrBeforeSession,torontoToday} from './calendar.mjs';
const YEAR=365.2425*86400000, MIN=60000;
const INDEX=new Set(['SPX','SPXW','XSP','NANOS','NDX','NDXP','XND','RUT','RUTW','MRUT','VIX','VIXW','DJX','OEX','XEO','NQX','MXEA','MXEF','RUI','RUA','SML','MID']);
export function parsePricingContract(symbol){
 const m=String(symbol).match(/^([A-Z][A-Z0-9.\-]{0,10})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/);
 if(!m||INDEX.has(m[1]))return null;
 const c={ticker:m[1],expiry:'20'+m[2]+'-'+m[3]+'-'+m[4],strike:Number(m[6])/1000,optionType:m[5]==='C'?'Call':'Put'};
 return buildOCCSymbol(c)===symbol?c:null;
}
export function qualityQuote(snap,now=Date.now()){
 const b=snap?.latestQuote?.bp,a=snap?.latestQuote?.ap,at=Date.parse(snap?.latestQuote?.t);
 const prior=onOrBeforeSession(dayOffset(torontoToday(new Date(now)),-1));
 if(!Number.isFinite(at)||at>now||torontoToday(new Date(at))<prior||
  !Number.isFinite(b)||!Number.isFinite(a)||b<=0||a<b)return null;
 const mid=(a+b)/2;
 // Provisional, deliberately conservative gate; not an empirical confidence interval.
 if(a-b>Math.max(.05,mid*.35))return null;
 return {mid,at,bid:b,ask:a};
}
export function priceAtIV(contract,spot,iv,at){
 const years=(easternCloseMs(contract.expiry)-at)/YEAR;
 if(!(years>0))return null;
 const raw=blackScholes({spot,strike:contract.strike,years,iv,type:contract.optionType});
 return raw===null?null:Math.max(raw,contract.optionType==='Call'?spot-contract.strike:contract.strike-spot,0);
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
export function calibrateExact(contract,snap,observations,now=Date.now()){
 const q=qualityQuote(snap,now);
 if(!contract||!q||q.at>=easternCloseMs(contract.expiry))return null;
 const iv=snap.impliedVolatility;
 if(Number.isFinite(iv)&&iv>0&&iv<=10)return {ivPct:iv*100,ivAt:new Date(q.at).toISOString(),ivSource:'Provider IV (quote-time proxy)',confidence:'indicative'};
 const anchor=observations.filter(o=>Number.isFinite(o?.price)&&o.price>0&&Number.isFinite(Date.parse(o.at))&&Date.parse(o.at)<=q.at&&q.at-Date.parse(o.at)<=2*MIN).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))[0];
 if(!anchor)return null;
 const solved=reverseIV(contract,anchor.price,q.mid,q.at);
 return solved===null?null:{ivPct:solved*100,ivAt:new Date(q.at).toISOString(),ivSource:'Midpoint IV · synchronized underlying',confidence:'indicative',anchorSpotUsd:anchor.price,anchorSpotAt:anchor.at};
}
export function interpolateCurve(contract,snapshots,observations,now=Date.now()){
 if(!contract)return null;
 const points=Object.entries(snapshots||{}).flatMap(([symbol,snap])=>{
  const c=parsePricingContract(symbol);
  if(!c||c.ticker!==contract.ticker||c.expiry!==contract.expiry||c.optionType!==contract.optionType||c.strike===contract.strike)return [];
  const iv=calibrateExact(c,snap,observations,now);
  return iv?[{strike:c.strike,...iv}]:[];
 });
 const lower=points.filter(p=>p.strike<contract.strike).sort((a,b)=>b.strike-a.strike)[0],upper=points.filter(p=>p.strike>contract.strike).sort((a,b)=>a.strike-b.strike)[0];
 if(!lower||!upper||upper.strike-lower.strike>contract.strike*.15||Math.abs(Date.parse(lower.ivAt)-Date.parse(upper.ivAt))>2*MIN)return null;
 const w=Math.log(contract.strike/lower.strike)/Math.log(upper.strike/lower.strike);
 // Interpolate variance, not premium. Never extrapolate across unobserved wings.
 return {ivPct:Math.sqrt((1-w)*lower.ivPct**2+w*upper.ivPct**2),ivAt:new Date(Math.min(Date.parse(lower.ivAt),Date.parse(upper.ivAt))).toISOString(),ivSource:'Interpolated same-expiry IV',confidence:'low',curve:[lower,upper]};
}
