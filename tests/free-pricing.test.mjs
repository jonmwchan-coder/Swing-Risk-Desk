import {test} from 'node:test';
import assert from 'node:assert/strict';
import {session,valueOption} from '../lib/valuation.mjs';
import {recover} from '../lib/iv-history.mjs';
import {calibrateSet,parsePricingContract} from '../lib/pricing-calibration.mjs';
import {quickPremiumModel,impliedQuickUnderlying} from '../lib/quick-premium.mjs';
import pricing from '../api/pricing-v1.js';
const t=Date.parse('2026-12-24T13:29:00Z'),symbol='TSLA261224C00395000',c=parsePricingContract(symbol),s=(bp,ap,time=t)=>({latestQuote:{bp,ap,t:new Date(time).toISOString()}});
test('Christmas Eve, GTH, maintenance gap, expiry, weekend, holiday and DST',()=>{
 for(const [time,expected] of [['13:29','GTH'],['14:26','closed'],['14:30','regular'],['18:00','closed']])assert.equal(session(c,Date.parse('2026-12-24T'+time+'Z')),expected);
 const w={...c,ticker:'SPXW',expiry:'2027-01-15'};
 assert.equal(session(w,Date.parse('2026-12-24T02:00Z')),'GTH');
 assert.equal(session(w,Date.parse('2026-12-25T15:00Z')),'closed');
 assert.equal(session(w,Date.parse('2026-12-26T15:00Z')),'closed');
 assert.equal(session({...c,expiry:'2027-06-01'},Date.parse('2027-05-03T13:30Z')),'regular');
});
test('paired puts and calls recover low confidence IV, reject timestamp mismatch',()=>{
 const put='TSLA261224P00395000',set={[symbol]:s(3.7,4.05),[put]:s(1.2,1.25)};
 const {calibrated:v,proxy}=calibrateSet(c,set,[],t);
 assert.equal(v.confidence,'low');assert.ok(proxy.price>397&&proxy.price<398);
 set[put]=s(1.2,1.25,t-60000);assert.equal(calibrateSet(c,set,[],t).calibrated,undefined);
});
test('SPXW scenarios use European pricing and invert for calls and puts on a half day',()=>{
 for(const side of ['C','P'])for(const spot of [7360,7375,7390]){
 const symbol='SPXW261224'+side+'07375000',c=parsePricingContract(symbol,true);
 const m=quickPremiumModel(c,{contractSymbol:symbol,preview:{ivPct:20,ivAt:new Date(t).toISOString()}},new Date(t));
 assert.ok(Math.abs(impliedQuickUnderlying(m,c,m.price(spot))-spot)<1e-5);
 }
});
test('American put includes early exercise and dividends affect calls',()=>{
 const a={spot:90,strike:100,years:1,iv:.2,rate:.08,dividend:0,type:'Put'};
 assert.ok(valueOption(a)>valueOption(a,true));assert.ok(valueOption(a)>=10);
 assert.ok(valueOption({...a,type:'Call',dividend:.1})<valueOption({...a,type:'Call'}));
});
test('offline IV history never restores an old midpoint or another expiry',()=>{
 let v;const store={getItem:()=>v,setItem:(k,x)=>v=x};
 recover(symbol,{symbol,ivPct:50,ivAt:new Date(t).toISOString(),optionBidUsd:1},t,store);
 const cached=recover(symbol,null,t+10000,store);
 assert.equal(cached.ivPct,50);assert.equal(cached.optionBidUsd,undefined);assert.equal(cached.quoteFresh,false);
 assert.equal(recover('TSLA270115C00395000',null,t,store),null);
 assert.equal(recover(symbol,null,t+8*86400000,store),null);
});
test('shared pricing endpoint refuses unauthenticated read, invalid scenarios and mutations',async()=>{
 const r={setHeader(){},status(n){this.code=n;return this},json(){}};
 for(const [method,query,expected] of [['GET',{symbol,spot:395},401],['POST',{symbol,spot:395},405],['GET',{symbol,spot:395,premium:2},400]]){
 await pricing({method,query},r);assert.equal(r.code,expected);}
});
