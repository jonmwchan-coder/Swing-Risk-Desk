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