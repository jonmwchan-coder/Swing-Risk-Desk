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
