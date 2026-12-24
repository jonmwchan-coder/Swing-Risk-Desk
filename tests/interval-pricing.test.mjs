import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrateInterval,calibrateSet,qualityQuote,parsePricingContract,priceAtIV} from '../lib/pricing-calibration.mjs';
import {quickPremiumModel,resolveQuickPremium} from '../lib/quick-premium.mjs';
import {normalizePreview,emptyPreview} from '../lib/option-preview.mjs';
import {applyDraftMarketQuote} from '../lib/planner-workflows.mjs';
import {recover} from '../lib/iv-history.mjs';
import {renderChainPanel} from '../lib/chain-view.mjs';
import handler from '../api/option-quote.js';
const symbol='RDDT261224C00115000', c=parsePricingContract(symbol), now=Date.parse('2026-12-24T14:05:52Z');
const snapshot={latestQuote:{bp:1.05,ap:1.51,t:'2026-12-23T20:59:59.669Z'}};
const anchor={price:115.445,at:'2026-12-23T20:59:48.813Z'};
const approx=(x,y,t=.0001)=>assert.ok(Math.abs(x-y)<t,`${x} != ${y}`);
test('captured RDDT Christmas Eve 0DTE: strict midpoint stays rejected; synchronized bid/ask roots support a model only',()=>{
 assert.equal(qualityQuote(snapshot,now),null);
 const v=calibrateInterval(c,snapshot,[{price:116,at:'2026-12-24T14:05:00Z'},anchor],now);
 assert.equal(v.confidence,'low');approx(v.ivPct,46.0526);approx(v.ivLowPct,35.6231);approx(v.ivHighPct,56.4061);
 const m=quickPremiumModel(c,{contractSymbol:symbol,preview:v},new Date(now));
 approx(m.price(116),1.100496);approx(m.quoteRange(116).low,1.0462303);approx(m.quoteRange(116).high,1.1668825);
 assert.equal(m.at,Date.parse('2026-12-24T14:30:00Z'));
 assert.equal(resolveQuickPremium({}, {spot:116,model:m,opening:true,autoModel:true},false).price,'1.1005');
});
test('range calibration rejects stale, zero, crossed, wider than 50%, ill-conditioned, future or asynchronous inputs',()=>{
 for(const q of [{bp:0,ap:1.51},{bp:1.6,ap:1.51},{bp:.5,ap:2},{bp:1.05,ap:1.51,t:'2026-12-22T20:59:59Z'},{bp:1.05,ap:1.51,t:'2026-12-24T15:00Z'}])assert.equal(calibrateInterval(c,{latestQuote:{...snapshot.latestQuote,...q}},[anchor],now),null);
 assert.equal(calibrateInterval(c,snapshot,[{price:116,at:'2026-12-24T14:05Z'}],now),null);
 assert.equal(calibrateInterval(c,snapshot,[{price:118,at:anchor.at}],now),null);
});
test('opposite side provides bracket only on matching expiry/session; exact strict IV wins',()=>{
 const at=snapshot.latestQuote.t;
 const s=(iv)=>({latestQuote:{bp:1,ap:1.1,t:at},impliedVolatility:iv});
 const set={'RDDT261224P00114000':s(.52),'RDDT261224P00116000':s(.50)};
 const r=calibrateSet(c,{...set,[symbol]:snapshot},[anchor],now).calibrated;
 assert.match(r.ivSource,/same-expiry call\/put/);assert.ok(r.ivPct>50&&r.ivPct<52);
 assert.equal(calibrateSet(c,{...set,[symbol]:s(.45)},[anchor],now).calibrated.ivPct,45);
 assert.match(calibrateSet(c,{[symbol]:snapshot,'RDDT261231P00116000':s(.99)},[anchor],now).calibrated.ivSource,/interval/);
});
test('bounded quote recovery persists precise IV range, never restores live midpoint; manual override ignores range',()=>{
 const v=calibrateInterval(c,snapshot,[anchor],now);
 let raw;const storage={getItem:()=>raw,setItem:(_,x)=>raw=x};
 const data={...v,symbol,quoteFresh:false,quoteQuality:'rejected',quoteAt:snapshot.latestQuote.t,listingStatus:'listed',optionBidUsd:1.05,optionAskUsd:1.51};
 recover(symbol,data,now,storage);
 const recovered=recover(symbol,null,now+1000,storage);
 assert.equal(recovered.ivLowPct,v.ivLowPct);assert.equal(recovered.quoteFresh,false);assert.equal(recovered.optionBidUsd,undefined);
 assert.equal(recover(symbol,{symbol,listingStatus:'not-found'},now+1000,storage).ivPct,undefined);
 const idea={price:'',preview:emptyPreview('2026-12-24')};
 applyDraftMarketQuote(idea,data,symbol,{asOf:new Date(now)});
 assert.equal(idea.marketMid,'');assert.equal(idea.preview.bid,'');assert.equal(idea.preview.ask,'');
 assert.equal(idea.preview.ivLowPct,String(v.ivLowPct));assert.match(idea.quoteMessage,/theoretical estimate only/);
 idea.preview=normalizePreview(idea.preview,'2026-12-24');
 const m=quickPremiumModel(c,idea,new Date(now));assert.ok(m.quoteRange(116).high>m.price(116));
 idea.preview.ivManual=true;assert.equal(quickPremiumModel(c,idea,new Date(now)).quoteRange,null);
});
test('chain distinguishes unlisted sides from listed contracts without pricing',()=>{
 const html=renderChainPanel({idea:{id:'a',ticker:'RDDT',expiry:c.expiry,strike:115,optionType:'Call'},data:{rows:[{strike:115,call:{symbol},put:null}],ticker:'RDDT',expiry:c.expiry}});
 assert.match(html,/chain-not-listed" disabled/);
 assert.match(html,/data-strike="115" data-side="Call"/);
 assert.doesNotMatch(html,/data-strike="115" data-side="Put"/);
});
test('advanced endpoint keeps interval separate from current quote and refuses interpolation on missing listing',async()=>{
 const old={fetch:globalThis.fetch,now:Date.now,id:process.env.ALPACA_DATA_KEY_ID,key:process.env.ALPACA_DATA_SECRET_KEY};
 process.env.ALPACA_DATA_KEY_ID='test';process.env.ALPACA_DATA_SECRET_KEY='test';Date.now=()=>now;
 let present=true,unlisted=false;
 globalThis.fetch=async url=>{
  url=String(url);
  const resp=x=>({ok:true,json:async()=>x});
  if(url.includes('/options/snapshots?'))return resp({snapshots:present?{[symbol]:snapshot}:{}});
  if(url.includes('/options/snapshots/'))return resp({snapshots:present?{}:{RDDT261224C00114000:{latestQuote:{bp:1.4,ap:1.5,t:snapshot.latestQuote.t},impliedVolatility:.5},RDDT261224C00116000:{latestQuote:{bp:.8,ap:.9,t:snapshot.latestQuote.t},impliedVolatility:.5}}});
  if(url.includes('/options/contracts/'))return unlisted?{ok:false,status:404}:resp({symbol,status:'active',size:100});
  return resp({trade:{p:anchor.price,t:anchor.at}});
 };
 const request=async()=>{let out={setHeader(){},status(n){this.code=n;return this},json(x){this.body=x;return this}};await handler({method:'GET',query:{symbol,pricing:'1',curve:'1'},headers:{}},out);assert.equal(out.code,200);return out.body};
 try{
  const interval=await request();assert.equal(interval.quoteQuality,'rejected');assert.equal(interval.quoteFresh,false);assert.ok(interval.ivLowPct>0);assert.equal(interval.listingStatus,'listed');approx(interval.ivPct,46.0526);
  present=false;unlisted=true;const rejected=await request();assert.equal(rejected.listingStatus,'not-found');assert.equal(rejected.ivPct,null);
  unlisted=false;const listed=await request();assert.equal(listed.listingStatus,'listed');assert.equal(listed.ivPct,50);
 }finally{globalThis.fetch=old.fetch;Date.now=old.now;for(const [key,value] of [['ALPACA_DATA_KEY_ID',old.id],['ALPACA_DATA_SECRET_KEY',old.key]])if(value===undefined)delete process.env[key];else process.env[key]=value}
});
