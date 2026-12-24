import {assessMidpoint} from './midpoint-eligibility.mjs';
import {valueOption,session} from './valuation.mjs';
import {dayOffset,isSession,nextSession,onOrBeforeSession,torontoToday} from './calendar.mjs';
import {blackScholes,buildOCCSymbol,easternClockMs,easternCloseMs} from './option-preview.mjs';

const YEAR_MS=365.2425*86400000;
const INDEX_ROOTS=new Set(['SPX','XSP','NANOS','NDX','NDXP','XND','RUT','RUTW','MRUT','VIX','VIXW','DJX','OEX','XEO','NQX','MXEA','MXEF','RUI','RUA','SML','MID']);
export function quickOpeningTime(now=new Date(),closed=[]){
 const day=torontoToday(now);
 return !isSession(day,closed)||+now>=easternCloseMs(day)?easternClockMs(nextSession(day,closed),9,30):Math.max(easternClockMs(day,9,30),+now);
}
// Short display label derived from the model's valuation instant, not quote time.
export function quickOpeningValuationLabel(model,now=new Date()){
 if(!model?.opening||!Number.isFinite(model.at))return '';
 const at=new Date(model.at),zone='America/New_York';
 const time=at.toLocaleTimeString('en-US',{timeZone:zone,hour:'numeric',minute:'2-digit'});
 const day=torontoToday(at)===torontoToday(now)?'':at.toLocaleDateString('en-US',{timeZone:zone,month:'short',day:'numeric',...(torontoToday(at).slice(0,4)!==torontoToday(now).slice(0,4)?{year:'numeric'}:{})})+' · ';
 return day+time+' ET';
}
export function isQuickPremarket(now=new Date(),closed=[]){
 const day=torontoToday(now);
 return isSession(day,closed)&&+now>=easternClockMs(day,4)&&+now<easternClockMs(day,9,30);
}
export function validOpeningSpot(trade,now=new Date(),closed=[]){
 const t=Date.parse(trade?.at),day=torontoToday(now);
 return Number(trade?.price)>0&&Number.isFinite(t)&&t<=+now&&+now-t<=20*60000&&
  isSession(day,closed)&&torontoToday(new Date(t))===day&&t>=easternClockMs(day,4)&&t<easternClockMs(day,9,30);
}
export function quickPremiumModel(contract,idea,now=new Date(),closed=[]){
 if(!contract||!buildOCCSymbol(contract)||INDEX_ROOTS.has(String(contract.ticker).toUpperCase())||!isSession(contract.expiry,closed))return null;
 const p=idea.preview||{},manual=p.ivManual===true;
 if(!manual&&idea.contractSymbol!==buildOCCSymbol(contract))return null;
 const iv=Number(p.ivPct)/100,quoteTime=Date.parse(p.ivAt||p.quoteAt);
 if(!(iv>0&&iv<=10&&Number.isFinite(iv)))return null;
 const day=torontoToday(now),prior=onOrBeforeSession(dayOffset(day,-1),closed);
 if(!manual&&(!Number.isFinite(quoteTime)||quoteTime>+now||torontoToday(new Date(quoteTime))<prior))return null;
 const at=quickOpeningTime(now,closed),years=(easternCloseMs(contract.expiry)-at)/YEAR_MS;
 if(!(years>0))return null;
 const rate=Number(p.ratePct??4)/100,dividend=Number(p.dividendPct??0)/100;
 if(![rate,dividend].every(v=>Number.isFinite(v)&&v>=0&&v<=.5))return null;
 // Full nonlinear revaluation, not a delta-only extrapolation. American
 // equity/ETF exercise value is a floor on this European approximation.
 const priceAt=(spot,v)=>{
  const raw=valueOption({spot,strike:Number(contract.strike),years,iv:v,rate,dividend,type:contract.optionType},contract.ticker==='SPXW');
  return raw;
 };
 const lo=Number(p.ivLowPct)/100,hi=Number(p.ivHighPct)/100,bounded=!manual&&lo>0&&lo<=iv&&hi>=iv&&hi<=10;
 return {opening:at>+now,at,ivPct:iv*100,manual,confidence:manual?'manual':bounded?'low':p.ivConfidence||p.confidence,quoteRange:bounded?spot=>({low:priceAt(spot,lo),high:priceAt(spot,hi)}):null,ivAt:manual?null:quoteTime,price:spot=>priceAt(spot,iv),
  range:spot=>({low:priceAt(spot,iv*.8),base:priceAt(spot,iv),high:priceAt(spot,iv*1.2)})};
}

export function impliedQuickUnderlying(model,contract,premium){
 const target=Number(premium);
 if(!model||!(target>0&&Number.isFinite(target)))return null;
 const put=contract.optionType==='Put';
 let low=0.0001,high=Math.max(1,contract.strike,target)*2;
 const below=price=>put?price>target:price<target;
 if(!below(model.price(low)))return null;
 for(let i=0;i<20&&below(model.price(high));i++)high*=2;
 if(below(model.price(high)))return null;
 for(let i=0;i<64;i++){
  const mid=(low+high)/2;
  if(below(model.price(mid)))low=mid;
  else high=mid;
 }
 return (low+high)/2;
}

// Recheck at use, not just at the API response. Old or cross-session midpoints
// cannot silently become a new risk-sizing input.
export function freshQuickMidpoint(contract,idea,now=new Date(),closed=[]){
 if(idea?.quoteStatus!=='indicative'||idea.contractSymbol!==buildOCCSymbol(contract)||!(Number(idea.marketMid)>0))return false;
 const p=idea.preview||{},q=assessMidpoint(contract,{symbol:idea.contractSymbol,optionBidUsd:p.bid,optionAskUsd:p.ask,quoteAt:p.quoteAt},now,closed);
 return q.eligible&&Math.abs(Number(idea.marketMid)-q.mid)<.00011;
}

// IV fallback uses the freshest genuine underlying observation; before the
// open retain the existing bounded twenty-minute delayed-feed allowance.
export function usableQuickSpot(trade,now=new Date(),closed=[]){
 const at=Date.parse(trade?.at);
 return Boolean(Number(trade?.price)>0&&Number.isFinite(at)&&at<=+now&&
  (validOpeningSpot(trade,now,closed)||+now-at<=120000));
}
export function resolveQuickPremium(idea,values,freshMid){
 if(idea.premiumDriver==='underlying'){
  const price=Number(values.spot)>0?values.model?.price(Number(values.spot)):null;
  return {price:price>=0.01?price.toFixed(4):'',label:price>=0.01?(values.model.opening?'Est. at open':'Estimated premium'):''};
 }
 if(idea.premiumDriver||idea.priceManual)return null;
 if(freshMid)return {price:idea.marketMid,label:''};
 if(values.opening||values.autoModel){
  const price=values.autoModel&&Number(values.spot)>0?values.model?.price(Number(values.spot)):null;
  // No stale midpoint substituted for an unavailable or sub-cent model.
  return {price:price>=0.01?price.toFixed(4):'',label:price>=0.01?(values.model?.opening===false?'Estimated premium':'Est. at open'):'Opening estimate unavailable'};
 }
 if(idea.modeledPremium||idea.marketMid||idea.contractSymbol||idea.quoteStatus==='unavailable')return {price:'',label:'Opening estimate unavailable'};
 return null;
}

// The first clear keeps the opposite input as the scenario anchor. Since
// recalculation fills the cleared input, a consecutive opposite clear is
// the explicit reset-to-market gesture, even when neither field is blank.
export function quickPriceClear(field,{underlying,premium,lastClear}={}){
 const retained=field==='underlying'?premium:underlying;
 const valid=Number.isFinite(Number(retained))&&Number(retained)>0;
 if(!valid||lastClear&&lastClear!==field)return {driver:'',lastClear:'',refresh:true};
 return {driver:field==='underlying'?'price':'underlying',lastClear:field,retained:String(retained),refresh:false};
}

// A requested refresh anchors only a qualified market observation. If the
// requested observation is unavailable, automatic data-first pricing takes over.
export function marketRefreshAnchor(requested,{midpoint,spot,spotUsable}={}){
 if(requested==='price'&&Number.isFinite(Number(midpoint))&&Number(midpoint)>0)return {driver:'price',value:String(midpoint)};
 if(requested==='underlying'&&spotUsable&&Number.isFinite(Number(spot))&&Number(spot)>0)return {driver:'underlying',value:String(spot)};
 return {driver:'',value:''};
}
export function pricingDirection(driver,{premium,modeled}={}){
 return driver==='price'?'price':driver==='underlying'?'underlying':Number(premium)>0?(modeled?'underlying':'auto'):'';
}
