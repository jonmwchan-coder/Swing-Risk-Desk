import test from 'node:test';
import assert from 'node:assert/strict';
import {sizeDrafts} from '../lib/quick-size.mjs';
import {normalizePlannerDrafts} from '../lib/planner-storage.mjs';
const draft=()=>({id:'a',autoQty:true,price:'2.5',plannedLossPct:'25',ticker:'SMH',optionType:'Call',strike:'100',expiry:'2027-01-15'});
const model=()=>({account:{id:'a',fx:1.4,stressPct:70,roundStep:25,buyFeePerContractUsd:0,ideaCapCad:300},availableCad:600});
test('fixed cap, next contract, flexible pool, fees and strict mode',()=>{
 const d=draft(),m=model(),size=()=>sizeDrafts([d],m).get('a');
 assert.equal(size().extra,50);assert.equal(d.qty,'1');
 m.account.ideaCapMode='pool';assert.equal(size().qty,3);
 m.account.buyFeePerContractUsd=.77;m.availableCad=350;assert.equal(size().qty,1);
 m.account.mode='strict';assert.equal(size().qty,0);
});
test('manual override survives storage, zero room, stress cap and invalid inputs',()=>{
 const d={...draft(),autoQty:false,qty:'5',stressMultiple:'3',plannedLossPct:'60'},m=model();
 m.availableCad=-10;const r=sizeDrafts([d],m).get('a');
 assert.equal(r.room,0);assert.equal(d.stress,'100');assert.equal(d.qty,'5');
 const copy=normalizePlannerDrafts({a:[d]}).a[0];assert.equal(copy.autoQty,false);assert.equal(copy.stressMultiple,'3');
 d.autoQty=true;m.availableCad=600;d.stressMultiple='';sizeDrafts([d],m);assert.equal(d.qty,'0');
});
test('other drafts and open reserves',()=>{
 const d=draft(),m=model();m.availableCad=300;
 sizeDrafts([d,{...draft(),id:'b',ticker:'QQQ',autoQty:false,qty:'1'}],m);assert.equal(d.qty,'0');
 m.positions=[{position:{...draft(),accountId:'a'},metrics:{qty:1,reserveCad:175,remainingCostUsd:250,stressPct:50}}];
 assert.equal(sizeDrafts([d],m).get('a').extra,50);assert.equal(d.qty,'0');
 m.positions[0].position.accountId='other';sizeDrafts([d],m);assert.equal(d.qty,'1');
});
import {sizeIntradayDraft} from '../lib/quick-size.mjs';
import {entryEstimate} from '../lib/intraday.mjs';
const dayAccount={fx:1.4,mode:'stress',stressPct:40,roundStep:0,buyFeePerContractUsd:0,sellFeePerContractUsd:0};
const dayModel={availableCad:300,perTradeCapCad:180,startEquityCad:10000,budgetCad:300};
const dayDraft={price:'2',plannedLossPct:'20',stressMultiple:'2',autoQty:true};
test('0DTE fixed versus pool, stress multiple and next-contract shortfall',()=>{
 const s=sizeIntradayDraft(dayAccount,dayModel,dayDraft);
 assert.equal(s.stress,40);assert.equal(s.qty,1);assert.equal(s.room,180);assert.equal(s.extra,44);
 const pool=sizeIntradayDraft(dayAccount,{...dayModel,perTradeCapCad:300},dayDraft);
 assert.equal(pool.qty,2);assert.equal(pool.extra,36);
 assert.equal(sizeIntradayDraft(dayAccount,dayModel,{...dayDraft,stressMultiple:'10'}).stress,100);
});
test('0DTE auto size respects commissions, reserve rounding, strict mode and lockout',()=>{
 const a={...dayAccount,buyFeePerContractUsd:.77,sellFeePerContractUsd:1,roundStep:25};
 const m={...dayModel,availableCad:224,perTradeCapCad:224};
 const s=sizeIntradayDraft(a,m,dayDraft);
 assert.equal(s.qty,1);assert.equal(entryEstimate(a,m,{qty:s.qty,price:2,plannedLossPct:20,stressPct:s.stress}).over,false);
 assert.equal(entryEstimate(a,m,{qty:s.qty+1,price:2,plannedLossPct:20,stressPct:s.stress}).over,true);
 assert.equal(sizeIntradayDraft({...a,mode:'strict'},m,dayDraft).qty,0);
 assert.equal(sizeIntradayDraft(a,m,dayDraft,true).qty,0);
});
test('0DTE manual override and missing loss preserve execution recording without auto sizing',()=>{
 const s=sizeIntradayDraft(dayAccount,dayModel,{...dayDraft,qty:'5',autoQty:false});
 assert.equal(s.qty,5);assert.equal(s.recommended,1);assert.ok(s.extra>0);
 for(const plannedLossPct of ['',0,-1,101]){const r=sizeIntradayDraft(dayAccount,dayModel,{...dayDraft,plannedLossPct});assert.equal(r.qty,0);assert.equal(r.stress,40);}
 assert.equal(sizeIntradayDraft(dayAccount,{...dayModel,availableCad:-12},dayDraft).room,0);
});
