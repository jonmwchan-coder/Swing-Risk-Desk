import {session} from './valuation.mjs';
const n=v=>v!==null&&v!==undefined&&String(v).trim()!==''&&Number.isFinite(Number(v))?Number(v):null;
const money=v=>n(v)===null?'—':'$'+n(v).toFixed(4).replace(/0{1,2}$/,'');
const time=v=>Number.isFinite(Date.parse(v))?new Date(v).toISOString():'—';
const et=v=>Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-US',{timeZone:'America/New_York',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'})+' ET':'—';
const pct=v=>n(v)===null?'—':n(v).toFixed(2)+'%';
const age=(v,at)=>Number.isFinite(Date.parse(v))&&Number.isFinite(+at)?((+at-Date.parse(v))/1000).toFixed(1)+' s':'—';
const marketSession=(c,t)=>c&&Number.isFinite(t)?session(c,t):'unknown';
// Diagnostic snapshots are transient and never used as pricing inputs.
export function quoteDiagnosticRows({contract,symbol,raw,recovered,requestedAt,receivedAt,trade,model,spot,premium,method,ivSource,ivAt,confidence,error,now=new Date()}={}){
 const match=raw?.symbol===symbol&&!!symbol, q=match?raw:null;
 const b=n(q?.optionBidUsd),a=n(q?.optionAskUsd),valid=b!==null&&a!==null&&b>0&&a>=b;
 const mid=valid?(b+a)/2:null,spread=valid?(a-b)/mid*100:null;
 const qt=Date.parse(q?.quoteAt),request=Date.parse(q?.requestedAt||receivedAt),quoteSession=marketSession(contract,qt),requestSession=q?.session||marketSession(contract,request);
 const reasons=[];
 if(!q)reasons.push(error||'No exact-contract provider response captured; refresh quote');
 else {
  if(q.listingStatus==='not-found')reasons.push('Provider listing not found');
  if(!valid)reasons.push('Missing, zero or crossed bid/ask');
  if(!Number.isFinite(qt))reasons.push('Missing quote timestamp');
  if(Number.isFinite(qt)&&Number.isFinite(request)){
   if(qt>request)reasons.push('Quote timestamp is in the future');
   if(request-qt>120000)reasons.push('Quote older than 120 s at response');
  }
  if(q.quoteQuality==='rejected')reasons.push(valid&&a-b>Math.max(.05,mid*.35)?'Spread exceeds strict quality threshold':'Strict quote quality rejected');
  if(q.quoteFresh===false){
   if(quoteSession!=='regular'||requestSession!=='regular')reasons.push('Regular-session-only midpoint gate');
   else if(!reasons.length)reasons.push('Provider freshness gate rejected');
  }
  if(!reasons.length)reasons.push(q.quoteFresh===true?'Passed provider midpoint gate (indicative only)':'Freshness not verified');
 }
 const rows=[
  ['Contract',symbol||'—'],['Pricing method',method||'Not selected'],
  ['Displayed premium (USD/share)',money(premium)],['Scenario underlying (USD)',money(spot)],
  ['Feed',q?.provider||'No current provider response'],['Listing',q?.listingStatus||'Unverified'],
  ['Raw bid / ask (USD)',money(b)+' / '+money(a)],['Raw midpoint / spread',money(mid)+' / '+pct(spread)],
  ['Quote timestamp (UTC)',time(q?.quoteAt)],['Quote timestamp (ET)',et(q?.quoteAt)],['Response session',requestSession],
  ['Quote session (inferred)',quoteSession],['Quote age at response',age(q?.quoteAt,request)],
  ['Quote age now',age(q?.quoteAt,now)],['Server quality / fresh', (q?.quoteQuality||'unknown')+' / '+(q?.quoteFresh===true?'yes':q?.quoteFresh===false?'no':'unknown')],
  ['Midpoint eligibility',reasons.join(' · ')],['Requested (UTC)',time(requestedAt)],['Response (UTC)',time(q?.requestedAt||receivedAt)],
  ['Underlying feed / observed', (trade?.feed||'—')+' / '+money(trade?.price)],['Underlying timestamp (UTC)',time(trade?.at)],
  ['Underlying age now',age(trade?.at,now)],['API calibrated IV / source',pct(q?.ivPct)+' · '+(q?.ivSource||'—')],
  ['Model IV / source',pct(model?.ivPct)+' · '+(model?.manual?'Manual override':ivSource||recovered?.ivSource||'—')],
  ['IV timestamp (UTC)',time(model?.ivAt!=null?new Date(model.ivAt).toISOString():ivAt)],['IV confidence',model?.confidence||confidence||'—'],
  ['IV bounds (recovered)',pct(recovered?.ivLowPct)+' / '+pct(recovered?.ivHighPct)],
  ['Valuation time (ET)',Number.isFinite(model?.at)?et(new Date(model.at).toISOString()):'—'],['Diagnostic rendered (UTC)',new Date(now).toISOString()]
 ];
 return rows;
}
