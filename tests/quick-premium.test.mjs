import test from 'node:test';
import assert from 'node:assert/strict';
import {quickPremiumModel,impliedQuickUnderlying,freshQuickMidpoint,resolveQuickPremium,quickPriceClear,marketRefreshAnchor,pricingDirection,validOpeningSpot,isQuickPremarket} from '../lib/quick-premium.mjs';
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

test('eligible exact-contract premarket midpoint wins before model; scenario and invalid quote still model',()=>{
 const c={...contract,ticker:'TSLA'};
 const idea={contractSymbol:buildOCCSymbol(c),quoteStatus:'indicative',marketMid:'4.825',preview:{bid:'4.5',ask:'5.15',quoteAt:'2026-12-18T14:14:00Z'}};
 const now=new Date('2026-12-18T14:15:00Z');
 assert.equal(freshQuickMidpoint(c,idea,now),true);
 assert.equal(freshQuickMidpoint(contract,idea,now),false);
 assert.equal(freshQuickMidpoint({...c,strike:106},idea,now),false);
 assert.equal(freshQuickMidpoint(c,idea,new Date('2026-12-18T15:00:00Z')),false);
 assert.equal(freshQuickMidpoint(c,{...idea,quoteStatus:'unavailable'},now),false);
 assert.equal(freshQuickMidpoint(c,{...idea,marketMid:''},now),false);
 assert.equal(freshQuickMidpoint(c,{...idea,preview:{quoteAt:idea.preview.quoteAt}},now),false);
 const values={spot:'104',autoModel:true,model:{opening:true,price:()=>3.5}};
 assert.deepEqual(resolveQuickPremium(idea,values,true),{price:'4.825',label:''});
 assert.deepEqual(resolveQuickPremium(idea,{opening:true},true),{price:'4.825',label:''});
 assert.deepEqual(resolveQuickPremium({...idea,premiumDriver:'underlying'},values,true),{price:'3.5000',label:'Est. at open'});
 assert.equal(resolveQuickPremium({...idea,priceManual:true},values,true),null);
 assert.deepEqual(resolveQuickPremium(idea,values,false),{price:'3.5000',label:'Est. at open'});
 assert.deepEqual(resolveQuickPremium(idea,{spot:'104',autoModel:true},false),{price:'',label:'Opening estimate unavailable'});
 assert.deepEqual(resolveQuickPremium({...idea,modeledPremium:'Est. at open'},{spot:'104',autoModel:true,model:{price:()=>0.001}},false),{price:'',label:'Opening estimate unavailable'});
 assert.deepEqual(resolveQuickPremium({...idea,premiumDriver:'underlying'},{spot:'104'},true),{price:'',label:''});
});

test('TSLA Dec 23 385P opening model uses same-day hours, not prior indicative premium',()=>{
 const contract={ticker:'TSLA',expiry:'2026-12-23',strike:385,optionType:'Put'};
 const now=new Date('2026-12-23T14:27:21Z');
 const idea={contractSymbol:buildOCCSymbol(contract),marketMid:'4.80',preview:{ivPct:'60',ivAt:'2026-12-22T20:59:00Z',quoteAt:'2026-12-23T14:26:00Z'}};
 const model=quickPremiumModel(contract,idea,now);
 const {low,base,high}=model.range(390);
 // Independent reference: Python math.erf Black-Scholes at S=390, K=385, sigma=.60,
 // T=6.5/(365.2425*24), r=.04, q=0, gives about $0.80 per share.
 assert.ok(Math.abs(base-0.7723798428501567)<0.0001, String(base));
 assert.ok(low<base&&base<high);
 assert.ok(model.price(380)>=5);
 assert.ok(model.price(395)<base);
 assert.equal(model.price(390),quickPremiumModel(contract,idea,new Date('2026-12-23T14:30:00Z')).price(390));
 assert.deepEqual(resolveQuickPremium(idea,{opening:true,autoModel:true,spot:390,model},false),{price:base.toFixed(4),label:'Est. at open'});
 assert.deepEqual(resolveQuickPremium(idea,{opening:true,spot:390,model},false),{price:'',label:'Opening estimate unavailable'});
 assert.equal(quickPremiumModel(contract,idea,new Date('2026-12-23T21:00:00Z')),null);
 assert.equal(quickPremiumModel({...contract,ticker:'SPX'},idea,now),null);
 assert.ok(quickPremiumModel(contract,{preview:{ivManual:true,ivPct:'50'}},now));
 assert.equal(isQuickPremarket(now),true);
 assert.equal(validOpeningSpot({price:390,at:'2026-12-23T14:26:00Z'},now),true);
 assert.equal(validOpeningSpot({price:390,at:'2026-12-23T13:45:00Z'},now),false);
 assert.equal(validOpeningSpot({price:390,at:'2026-12-22T21:00:00Z'},now),false);
});
test('early close and DST are respected; stale IV is rejected, manual IV is accepted',()=>{
 const c={ticker:'TSLA',expiry:'2026-12-24',strike:385,optionType:'Put'};
 const now=new Date('2026-12-24T14:20:00Z');
 const p={contractSymbol:buildOCCSymbol(c),preview:{ivPct:'50',quoteAt:'2026-12-22T20:55:00Z'}};
 assert.equal(quickPremiumModel(c,p,now),null);
 const m=quickPremiumModel(c,{preview:{ivManual:true,ivPct:'50'}},now);
 assert.equal(m.at,Date.parse('2026-12-24T14:30:00Z'));
 assert.equal(quickPremiumModel(c,p,new Date('2026-12-24T18:00:00Z')),null);
});

test('opening valuation label uses Eastern time and distinguishes later sessions',async()=>{
 const {quickOpeningValuationLabel}=await import('../lib/quick-premium.mjs');
 assert.equal(quickOpeningValuationLabel({opening:true,at:Date.parse('2026-12-24T14:30Z')},new Date('2026-12-24T13:38Z')),'9:30 AM ET');
 assert.equal(quickOpeningValuationLabel({opening:true,at:Date.parse('2026-12-28T14:30Z')},new Date('2026-12-24T18:10Z')),'Dec 28 · 9:30 AM ET');
 assert.equal(quickOpeningValuationLabel({opening:true,at:Date.parse('2027-01-04T14:30Z')},new Date('2026-12-31T22:00Z')),'Jan 4, 2027 · 9:30 AM ET');
 assert.equal(quickOpeningValuationLabel({opening:true,at:Date.parse('2027-05-03T13:30Z')},new Date('2027-05-03T12:00Z')),'9:30 AM ET');
 assert.equal(quickOpeningValuationLabel({opening:false,at:Date.parse('2026-12-24T15:00Z')}),'');
 assert.equal(quickOpeningValuationLabel(null),'');
});

test('clearing premium preserves spot; clearing underlying preserves premium',()=>{
 assert.deepEqual(quickPriceClear('premium',{underlying:'395.50',premium:'1.69'}),{driver:'underlying',lastClear:'premium',retained:'395.50',refresh:false});
 assert.deepEqual(quickPriceClear('underlying',{underlying:'395.50',premium:'1.69'}),{driver:'price',lastClear:'underlying',retained:'1.69',refresh:false});
});
test('opposite consecutive clears or an empty anchor restore automatic exact quote selection',()=>{
 for(const [field,lastClear] of [['premium','underlying'],['underlying','premium']]){
  assert.deepEqual(quickPriceClear(field,{underlying:395.5,premium:1.69,lastClear}),{driver:'',lastClear:'',refresh:true});
 }
 for(const field of ['premium','underlying'])for(const value of ['',0,-1,Infinity,'NaN']){
  assert.equal(quickPriceClear(field,{underlying:value,premium:value}).refresh,true);
 }
 assert.equal(quickPriceClear('premium',{underlying:395.5,premium:1.69,lastClear:'premium'}).driver,'underlying');
 assert.deepEqual(resolveQuickPremium({premiumDriver:'',marketMid:'1.69'},{spot:395.5,model:{price:()=>1.5848}},true),{price:'1.69',label:''});
});

test('explicit field refresh accepts only the requested qualified market anchor, otherwise automatic fallback',()=>{
 assert.deepEqual(marketRefreshAnchor('price',{midpoint:1.69,spot:395.68,spotUsable:true}),{driver:'price',value:'1.69'});
 assert.deepEqual(marketRefreshAnchor('underlying',{midpoint:1.69,spot:395.68,spotUsable:true}),{driver:'underlying',value:'395.68'});
 assert.deepEqual(marketRefreshAnchor('price',{midpoint:null,spot:395.68,spotUsable:true}),{driver:'',value:''});
 assert.deepEqual(marketRefreshAnchor('underlying',{midpoint:1.69,spot:395.68,spotUsable:false}),{driver:'',value:''});
 assert.equal(pricingDirection('price',{premium:1.69}),'price');
 assert.equal(pricingDirection('underlying',{premium:1.69}),'underlying');
 assert.equal(pricingDirection('',{premium:1.69}),'auto');
 assert.equal(pricingDirection('',{premium:1.69,modeled:true}),'underlying');
 assert.equal(pricingDirection('',{premium:''}),'');
});
