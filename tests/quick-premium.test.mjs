import test from 'node:test';
import assert from 'node:assert/strict';
import {quickPremiumModel,impliedQuickUnderlying,freshQuickMidpoint,resolveQuickPremium} from '../lib/quick-premium.mjs';
import {buildOCCSymbol} from '../lib/option-preview.mjs';

const beforeOpen=new Date('2026-12-18T14:27:21Z');
const atOpen=new Date('2026-12-18T14:30:00Z');
const contract={ticker:'RDDT',expiry:'2026-12-31',strike:105,optionType:'Call'};

test('premarket estimates use the opening time and respond to a hypothetical stock price',()=>{
 const idea={contractSymbol:buildOCCSymbol(contract),preview:{ivPct:60,quoteAt:'2026-12-17T20:59:30Z'}};
 const model=quickPremiumModel(contract,idea,beforeOpen);
 assert.equal(model.opening,true);
 assert.equal(model.price(102),quickPremiumModel(contract,idea,atOpen).price(102));
 assert.ok(model.price(104)>model.price(102));
 assert.ok(model.price(102)>model.price(100));
 assert.ok(Math.abs(impliedQuickUnderlying(model,contract,model.price(102))-102)<1e-8);
 assert.equal(quickPremiumModel({...contract,strike:106},idea,beforeOpen),null);
 assert.equal(quickPremiumModel(contract,idea,new Date('2026-12-21T14:27:21Z')),null);
});

test('put inversion works in the opposite direction and rejects impossible prices',()=>{
 const put={...contract,optionType:'Put'};
 const idea={contractSymbol:buildOCCSymbol(put),preview:{ivPct:60,quoteAt:'2026-12-17T20:59:30Z'}};
 const model=quickPremiumModel(put,idea,beforeOpen);
 assert.ok(model.price(100)>model.price(102));
 assert.ok(Math.abs(impliedQuickUnderlying(model,put,model.price(102))-102)<1e-8);
 assert.equal(impliedQuickUnderlying(model,put,110),null);
});

test('fresh exact-contract premarket midpoint wins even when IV is missing, while scenario edits keep using the model',()=>{
 const idea={contractSymbol:buildOCCSymbol(contract),quoteStatus:'indicative',marketMid:'4.825',preview:{quoteAt:'2026-12-18T14:13:00Z'}};
 const now=new Date('2026-12-18T14:15:00Z');
 assert.equal(freshQuickMidpoint(contract,idea,now),true);
 assert.equal(freshQuickMidpoint({...contract,strike:106},idea,now),false);
 assert.equal(freshQuickMidpoint(contract,idea,new Date('2026-12-18T15:00:00Z')),false);
 assert.equal(freshQuickMidpoint(contract,{...idea,quoteStatus:'unavailable'},now),false);
 assert.equal(freshQuickMidpoint(contract,{...idea,marketMid:''},now),false);
 const values={spot:'104',autoModel:true,model:{opening:true,price:()=>3.5}};
 assert.deepEqual(resolveQuickPremium(idea,values,true),{price:'4.825',label:''});
 assert.deepEqual(resolveQuickPremium({...idea,premiumDriver:'underlying'},values,true),{price:'3.5000',label:'Est. at open'});
 assert.equal(resolveQuickPremium({...idea,priceManual:true},values,true),null);
 assert.deepEqual(resolveQuickPremium(idea,values,false),{price:'3.5000',label:'Est. at open'});
 assert.equal(resolveQuickPremium(idea,{spot:'104',autoModel:true},false),null);
 assert.deepEqual(resolveQuickPremium({...idea,modeledPremium:'Est. at open'},{spot:'104',autoModel:true,model:{price:()=>0.001}},false),{price:'4.825',label:''});
 assert.deepEqual(resolveQuickPremium({...idea,premiumDriver:'underlying'},{spot:'104'},true),{price:'',label:''});
});
