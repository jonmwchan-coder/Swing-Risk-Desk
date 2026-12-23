import {dayOffset,isSession,nextSession,onOrBeforeSession,torontoToday} from './calendar.mjs';
import {blackScholes,buildOCCSymbol,easternClockMs,easternCloseMs} from './option-preview.mjs';

const YEAR_MS=365*86400000;

export function quickPremiumModel(contract,idea,now=new Date(),closed=[]){
 if(!contract||idea.contractSymbol!==buildOCCSymbol(contract))return null;
 const {ivPct,quoteAt}=idea.preview||{};
 const iv=Number(ivPct)/100,quoteTime=Date.parse(quoteAt);
 if(!(iv>0&&Number.isFinite(iv))||!Number.isFinite(quoteTime)||quoteTime>+now+60000)return null;
 const day=torontoToday(now),prior=onOrBeforeSession(dayOffset(day,-1),closed);
 if(torontoToday(new Date(quoteTime))<prior)return null;
 const open=easternClockMs(day,9,30);
 const session=isSession(day,closed);
 const at=!session||+now>=easternCloseMs(day)?easternClockMs(nextSession(day,closed),9,30):Math.max(open,+now);
 const years=(easternCloseMs(contract.expiry)-at)/YEAR_MS;
 if(!(years>0))return null;
 return {opening:at>+now,price:spot=>blackScholes({spot,strike:contract.strike,years,iv,type:contract.optionType})};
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


// A same-session, recent, exact-contract midpoint takes precedence over the
// regular-open model. Alpaca Basic remains indicative, never executable.
export function freshQuickMidpoint(contract,idea,now=new Date()){
 const at=Date.parse(idea.preview?.quoteAt),mid=Number(idea.marketMid);
 return Boolean(contract&&idea.contractSymbol===buildOCCSymbol(contract)&&
  idea.quoteStatus==='indicative'&&mid>0&&Number.isFinite(mid)&&Number.isFinite(at)&&
  at<=+now&&+now-at<=15*60000&&torontoToday(new Date(at))===torontoToday(now));
}

export function resolveQuickPremium(idea,values,freshMid){
 if(idea.premiumDriver==='underlying'){
  const price=Number(values.spot)>0?values.model?.price(Number(values.spot)):null;
  return {price:price>=0.01?price.toFixed(4):'',label:price>=0.01?(values.model.opening?'Est. at open':'Estimated premium'):''};
 }
 if(idea.premiumDriver||idea.priceManual)return null;
 if(freshMid)return {price:idea.marketMid,label:''};
 if(values.autoModel){
  const price=Number(values.spot)>0?values.model?.price(Number(values.spot)):null;
  if(price>=0.01)return {price:price.toFixed(4),label:'Est. at open'};
 }
 // Do not erase an available midpoint just because the opening model lacks
 // usable IV/spot or computes a sub-cent value. Keep its actual timestamp.
 if(idea.modeledPremium)return {price:idea.marketMid||'',label:''};
 return null;
}
