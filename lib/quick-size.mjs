import {entryEstimate} from './intraday.mjs';
import {calculatePlanBasket,openContractMatches,activeIdeaCapCad} from './planner.mjs';
import {estimateOrderFee} from './fees.mjs';
import {round2} from './risk.mjs';

// Reserve explicit draft quantities first, then auto drafts in creation order.
// Display sorting must never change a draft's size.
export function sizeDrafts(ideas,{account:a,positions=[],availableCad}){
 const info=new Map(),used=[];
 const fee=(d,q)=>d.feeManual?d.fee:estimateOrderFee(a,'BUY',q).toFixed(2);
 for(const d of ideas){
  const loss=Number(d.plannedLossPct),multiple=Number(d.stressMultiple??2);
  const held=openContractMatches(d,positions,a.id)[0];
  const derived=d.autoQty!==undefined;
  const valid=loss>0&&loss<=100&&multiple>=1&&Number.isFinite(multiple);
  if(derived){
   d.stressCustom=valid;
   d.stress=String(valid?Math.min(100,Math.round(loss*multiple*1e8)/1e8):a.stressPct);
  }
  const stress=a.mode==='strict'?100:held?.metrics.stressPct??Number(d.stress);
  info.set(d.id,{stress,locked:!!held||a.mode==='strict',valid:valid&&stress>0&&Number(d.price)>0&&Number.isFinite(availableCad)});
  if(!d.autoQty){d.fee=fee(d,d.qty);used.push(d);}
 }
 function quote(d,others){
  const meta=info.get(d.id),cap=activeIdeaCapCad(a);
  const row=q=>calculatePlanBasket([...others,{...d,qty:String(q),fee:fee(d,q)}],a,availableCad,positions).rows.at(-1);
  const zero=row(0);
  meta.room=Math.max(0,Math.min(zero.remainingCad,cap===null?Infinity:round2(cap-zero.existingReserveCad)));
  const first=row(1);
  meta.valid=meta.valid&&first.valid;
  let lo=0,hi=meta.valid&&zero.remainingCad>0?99999:0;
  while(lo<hi){
   const mid=Math.ceil((lo+hi)/2),r=row(mid);
   if(r.valid&&!r.overBudget&&!r.overIdeaCap)lo=mid;
   else hi=mid-1;
  }
  meta.qty=lo;
  if(d.autoQty){d.qty=String(lo);d.fee=fee(d,lo);}
  const next=row(Number(d.qty)+1);
  if(meta.valid&&next.valid)meta.extra=round2(Math.max(0,-next.remainingCad,cap===null?0:next.totalReserveCad-cap));
 }
 for(const d of ideas)if(d.autoQty){quote(d,used);used.push(d);}
 for(const d of ideas)if(!d.autoQty)quote(d,used.filter(x=>x!==d));
 return info;
}

// 0DTE sizing is advisory and uses the same estimate as the daily entry form.
// Never use the swing pool or change the existing ledger reserve calculation.
export function sizeIntradayDraft(account,metrics,draft,locked=false){
 const loss=Number(draft.plannedLossPct),multiple=Number(draft.stressMultiple??2);
 const hasLoss=String(draft.plannedLossPct??'').trim()!=='';
 const valid=hasLoss&&Number.isFinite(loss)&&loss>0&&loss<=100&&Number.isFinite(multiple)&&multiple>=1&&Number(draft.price)>0&&Number.isFinite(Number(draft.price));
 const stress=hasLoss&&Number.isFinite(loss)&&loss>0&&loss<=100&&Number.isFinite(multiple)&&multiple>=1?Math.min(100,Math.round(loss*multiple*1e8)/1e8):Number(account.stressPct);
 const room=locked?0:Math.max(0,Math.min(metrics.availableCad,metrics.perTradeCapCad));
 const quote=q=>entryEstimate(account,metrics,{qty:q,price:draft.price,plannedLossPct:draft.plannedLossPct,stressPct:stress});
 let lo=0,hi=valid&&!locked&&room>0?99999:0;
 while(lo<hi){
  const mid=Math.ceil((lo+hi)/2),e=quote(mid);
  if(e&&!e.over)lo=mid;else hi=mid-1;
 }
 const qty=draft.autoQty===false?Number(draft.qty):lo;
 const next=Number.isInteger(qty)&&qty>=0&&qty<99999?quote(qty+1):null;
 const extra=valid&&!locked&&next?round2(Math.max(0,next.reserveCad-room,next.stressCad-room,(next.plannedCad??0)-room)):null;
 return {qty,recommended:lo,stress,room,extra,valid};
}
