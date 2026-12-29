import {isQuickPremarket} from './quick-premium.mjs';
import {assessMidpoint} from './midpoint-eligibility.mjs';
const n=v=>v!==null&&v!==undefined&&String(v).trim()!==''&&Number.isFinite(Number(v))?Number(v):null;
const money=v=>n(v)===null?'—':'$'+n(v).toFixed(4).replace(/0{1,2}$/,'');
const time=v=>Number.isFinite(Date.parse(v))?new Date(v).toISOString():'—';
const et=v=>Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('en-US',{timeZone:'America/New_York',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'})+' ET':'—';
const pct=v=>n(v)===null?'—':n(v).toFixed(2)+'%';
const age=(v,at)=>Number.isFinite(Date.parse(v))&&Number.isFinite(+at)?((+at-Date.parse(v))/1000).toFixed(1)+' s':'—';
// Diagnostic snapshots are transient and never used as pricing inputs.
export function quoteDiagnosticRows({contract,symbol,raw,recovered,requestedAt,receivedAt,trade,model,spot,premium,method,ivSource,ivAt,confidence,error,manualDriver,marketAnchor,usableSpot,closed=[],now=new Date()}={}){
 const match=raw?.symbol===symbol&&!!symbol, q=match?raw:null;
 const b=n(q?.optionBidUsd),a=n(q?.optionAskUsd),valid=b!==null&&a!==null&&b>0&&a>=b;
 const mid=valid?(b+a)/2:null,spread=valid?(a-b)/mid*100:null;
 const request=Date.parse(q?.requestedAt||receivedAt);
 const atResponse=assessMidpoint(contract,q,Number.isFinite(request)?new Date(request):now,closed);
 const atUse=assessMidpoint(contract,q,now,closed);
 const quoteSession=q?.quoteSession||atResponse.quoteSession,requestSession=q?.session||atResponse.session;
 const reasons=[];
 if(!q)reasons.push(error||'No exact-contract provider response captured; refresh quote');
 else{
  reasons.push(atUse.reason);
  if(!atUse.eligible&&atResponse.eligible)reasons.push('Passed at response; no longer eligible now');
  if(!atUse.eligible&&valid&&a-b>Math.max(.05,mid*.35)&&!atUse.reason.includes('Spread'))reasons.push('Spread exceeds strict quality threshold');
 }
 const isMid=/indicative mid|market midpoint/i.test(method||'')&&!/prior/i.test(method||'');
 const selectionReason=marketAnchor==='price'?'Qualified exact-contract quote selected as source; underlying is inverse modeled':marketAnchor==='underlying'?'Current underlying selected as source; premium is IV modeled':manualDriver?'Explicit manual scenario; quote does not override it':isMid?'Qualified exact-contract quote takes precedence over model':n(premium)>0&&model?'Midpoint unavailable; IV-based model used':!model?'No usable IV model':usableSpot===false?'Underlying observation stale or missing':'No qualified automatic premium';
 const rows=[
  ['Contract',symbol||'—'],['Pricing method',method||'Not selected'],['Selection reason',selectionReason],
  ['Displayed premium (USD/share)',money(premium)],['Scenario underlying (USD)',money(spot)],
  ['Feed',q?.provider||'No current provider response'],['Listing',q?.listingStatus||'Unverified'],
  ['Raw bid / ask (USD)',money(b)+' / '+money(a)],['Raw midpoint / spread',money(mid)+' / '+pct(spread)],
  ['Quote timestamp (UTC)',time(q?.quoteAt)],['Quote timestamp (ET)',et(q?.quoteAt)],['Response session',requestSession],
  ['Quote session (inferred)',quoteSession],['Quote age at response',age(q?.quoteAt,request)],
  ['Quote age now',age(q?.quoteAt,now)],['Server quality / fresh', (q?.quoteQuality||'unknown')+' / '+(q?.quoteFresh===true?'yes':q?.quoteFresh===false?'no':'unknown')],
  ['Midpoint eligibility now',reasons.join(' · ')],['Response eligibility',q?atResponse.reason:'—'],['Requested (UTC)',time(requestedAt)],['Response (UTC)',time(q?.requestedAt||receivedAt)],
  ['Underlying feed / observed', (trade?.feed||'—')+' / '+money(trade?.price)],['Underlying timestamp (UTC)',time(trade?.at)],
  ['Underlying age now',age(trade?.at,now)],['API calibrated IV / source',pct(q?.ivPct)+' · '+(q?.ivSource||'—')],
  ['Model IV / source',pct(model?.ivPct)+' · '+(model?.manual?'Manual override':ivSource||recovered?.ivSource||'—')],
  ['IV timestamp (UTC)',time(model?.ivAt!=null?new Date(model.ivAt).toISOString():ivAt)],['IV confidence',model?.confidence||confidence||'—'],
  ['IV bounds (recovered)',pct(recovered?.ivLowPct)+' / '+pct(recovered?.ivHighPct)],
  ['Valuation time (ET)',isMid?et(q?.quoteAt)+' (quote)':Number.isFinite(model?.at)?et(new Date(model.at).toISOString()):'—'],['Diagnostic rendered (UTC)',new Date(now).toISOString()]
 ];
 // Display only. The rejected trade never becomes an automatic sizing input.
 const ageMs=+now-Date.parse(trade?.at);
 if(q?.listingStatus==='listed'&&!atUse.eligible&&!manualDriver&&!marketAnchor&&
    usableSpot===false&&!(n(premium)>0)&&model?.opening&&!model.manual&&typeof model.price==='function'&&
    n(spot)>0&&n(spot)===n(trade?.price)&&ageMs>1200000&&ageMs<=1800000&&
    isQuickPremarket(now,closed)&&isQuickPremarket(new Date(trade.at),closed)){
   const value=model.price(n(spot));
   if(Number.isFinite(value)&&value>=.01)rows.splice(3,0,
     ['Open scenario · stale stock price',money(value)+' at '+money(spot)+' · low confidence · excluded from sizing']);
 }
 return rows;
}
