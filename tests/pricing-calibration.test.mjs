import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrateExact,interpolateCurve,parsePricingContract,priceAtIV,qualityQuote,reverseIV} from '../lib/pricing-calibration.mjs';
const at='2026-12-22T20:59:00Z', now=Date.parse('2026-12-23T14:25:00Z'), symbol='TSLA261223P00385000', contract=parsePricingContract(symbol);
const snap=(price,iv,t=at)=>({latestQuote:{bp:price-.01,ap:price+.01,t},impliedVolatility:iv});
test('TSLA prior quote IV uses prior spot, not the overnight gap spot',()=>{
 const p=priceAtIV(contract,385,.60,Date.parse(at));
 const solution=calibrateExact(contract,snap(p,null),[{price:395,at:'2026-12-23T14:24:00Z'},{price:385,at}],now);
 assert.ok(Math.abs(solution.ivPct-60)<.001);
 assert.equal(solution.anchorSpotUsd,385);
 assert.equal(calibrateExact(contract,snap(p,null),[{price:395,at:'2026-12-23T14:24:00Z'}],now),null);
 assert.equal(calibrateExact(contract,snap(p,null),[{price:385,at:'2026-12-22T20:59:01Z'}],now),null);
});
test('fresh exact provider IV is preferred, invalid quote and expired options rejected',()=>{
 assert.equal(calibrateExact(contract,snap(2,.42),[],now).ivPct,42);
 for(const s of [{latestQuote:{bp:2,ap:1,t:at}},{latestQuote:{bp:0,ap:1,t:at}},{latestQuote:{bp:1,ap:3,t:at}},{latestQuote:{bp:1,ap:1.1,t:'2026-12-21T20:59:00Z'}},{latestQuote:{bp:1,ap:1.1,t:'2026-12-23T14:26:00Z'}}])assert.equal(qualityQuote(s,now),null);
 assert.equal(calibrateExact({...contract,expiry:'2026-12-21'},snap(2,.42),[],now),null);
 assert.equal(parsePricingContract('SPXW261223P05900000'),null);
});
test('same-expiry strike interpolation requires valid bracketing points, never extrapolates',()=>{
 const quotes={'TSLA261223P00380000':snap(2,.65),'TSLA261223P00390000':snap(2,.55),'TSLA261224P00385000':snap(2,.99),'QQQ261223P00385000':snap(2,.99)};
 const result=interpolateCurve(contract,quotes,[],now);
 assert.ok(result.ivPct>55&&result.ivPct<65);
 assert.equal(result.confidence,'low');
 delete quotes.TSLA261223P00390000;
 assert.equal(interpolateCurve(contract,quotes,[],now),null);
});
test('QQQ and longer dated calls and puts invert consistently; intrinsic-only premium cannot identify IV',()=>{
 for(const sym of ['QQQ261223C00500000','QQQ261223P00500000','TSLA270115C00385000','TSLA270115P00385000']){
  const c=parsePricingContract(sym);const spot=c.strike, time=Date.parse(at), p=priceAtIV(c,spot,.55,time);
  assert.ok(Math.abs(reverseIV(c,spot,p,time)-.55)<1e-7);
 }
 assert.equal(reverseIV(contract,375,10,Date.parse(at)),null);
});
