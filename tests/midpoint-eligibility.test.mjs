import test from 'node:test';
import assert from 'node:assert/strict';
import {assessMidpoint} from '../lib/midpoint-eligibility.mjs';
import {buildOCCSymbol} from '../lib/option-preview.mjs';
import {resolveQuickPremium} from '../lib/quick-premium.mjs';
import {applyDraftMarketQuote} from '../lib/planner-workflows.mjs';

const tsla={ticker:'TSLA',expiry:'2026-12-24',optionType:'Call',strike:395};
function assess(c,now,at=now,extra={},closed=[]){
 return assessMidpoint(c,{symbol:buildOCCSymbol(c),optionBidUsd:2.4,optionAskUsd:2.6,quoteAt:at,...extra},new Date(now),closed);
}
test('fresh GTH TSLA midpoint (even missing IV) is eligible and wins ahead of a theoretical estimate',()=>{
 const v=assess(tsla,'2026-12-24T14:15:00Z','2026-12-24T14:14:59Z');
 assert.equal(v.eligible,true);assert.equal(v.mid,2.5);assert.equal(v.session,'GTH');
 assert.deepEqual(resolveQuickPremium({marketMid:'2.5'},{opening:true,spot:395,autoModel:true,model:{opening:true,price:()=>2.73}},v.eligible),{price:'2.5',label:''});
 assert.deepEqual(resolveQuickPremium({marketMid:'2.5'},{opening:true},v.eligible),{price:'2.5',label:''});
});
test('no promotion of historical, crossed, too-wide, one-sided, future or incorrect contract quote',()=>{
 const now='2026-12-24T14:15:00Z';
 for(const [at,extra] of [['2026-12-23T20:59:00Z',{}],['2026-12-24T14:12:59Z',{}],['2026-12-24T14:15:01Z',{}],[now,{symbol:'OTHER'}],[now,{optionBidUsd:0}],[now,{optionAskUsd:2}],[now,{optionAskUsd:null}],[now,{optionBidUsd:1,optionAskUsd:1.51}],[now,{quoteFresh:false}],[now,{quoteQuality:'rejected'}],[now,{listingStatus:'not-found'}]]){
  assert.equal(assess(tsla,now,at,extra).eligible,false,JSON.stringify({at,extra}));
 }
});
test('session eligibility is contract-specific; gap, holiday, expiry cutoff and stale transition fail closed',()=>{
 assert.equal(assess({...tsla,ticker:'RDDT'},'2026-12-24T14:15:00Z').eligible,false);
 assert.equal(assess(tsla,'2026-12-24T12:29:59Z').eligible,false);
 assert.equal(assess(tsla,'2026-12-24T12:30:00Z').eligible,true);
 assert.equal(assess(tsla,'2026-12-24T14:25:00Z').eligible,false);
 assert.equal(assess(tsla,'2026-12-24T14:30:00Z','2026-12-24T14:24:59Z').eligible,false);
 assert.equal(assess(tsla,'2026-12-24T14:30:00Z','2026-12-24T14:29:59Z').eligible,false);
 assert.equal(assess(tsla,'2026-12-24T14:30:00Z').eligible,true);
 assert.equal(assess(tsla,'2026-12-24T18:00:00Z').eligible,false,'existing cash expiry cutoff');
 const later={...tsla,expiry:'2026-12-31'};
 assert.equal(assess(later,'2026-12-24T18:05:00Z').session,'curb');
 assert.equal(assess(later,'2026-12-24T18:05:00Z').eligible,true);
 assert.equal(assess({...later,ticker:'RDDT'},'2026-12-24T18:05:00Z').eligible,false);
 assert.equal(assess(later,'2026-12-25T14:15:00Z').eligible,false);
 assert.equal(assess(later,'2026-12-24T14:15:00Z','2026-12-24T14:15:00Z',{},['2026-12-24']).eligible,false);
 assert.equal(assess({...tsla,expiry:'2026-10-16'},'2026-10-16T12:00:00Z').eligible,false);
});
test('SPXW GTH has distinct overnight session and accepts recent quotes across midnight',()=>{
 const spx={ticker:'SPXW',expiry:'2026-12-24',strike:6000,optionType:'Call'};
 assert.equal(assess(spx,'2026-12-24T05:00:10Z','2026-12-24T04:59:59Z').eligible,true);
 assert.equal(assess(spx,'2026-12-24T14:26:00Z').eligible,false);
});
test('exact quote can seed automatic swing without IV, preserves manual scenario and rejects stale automatic prices',()=>{
 const now=new Date('2026-12-24T14:15:00Z'),symbol=buildOCCSymbol(tsla),q={symbol,optionBidUsd:2.4,optionAskUsd:2.6,quoteAt:now.toISOString(),quoteFresh:true};
 const idea={...tsla,preview:{},priceManual:false};
 assert.equal(applyDraftMarketQuote(idea,q,symbol,{asOf:now}).valid,true);assert.equal(idea.price,'2.5');
 assert.equal(idea.preview.ivPct,'');
 const manual={...tsla,preview:{},price:'3',priceManual:true,premiumDriver:'price'};
 applyDraftMarketQuote(manual,q,symbol,{asOf:now,useMidpoint:true});assert.equal(manual.price,'3');
 applyDraftMarketQuote(idea,{...q,quoteAt:'2026-12-23T20:59:00Z'},symbol,{asOf:now});
 assert.equal(idea.marketMid,'');assert.equal(idea.price,'');
});

test('advanced option endpoint emits true quoteFresh for qualified GTH bid/ask despite missing IV, not for stale or unsupported data',async()=>{
 const {default:handler}=await import('../api/option-quote.js');
 const oldFetch=globalThis.fetch,oldNow=Date.now,oldKey=process.env.ALPACA_DATA_KEY_ID,oldSecret=process.env.ALPACA_DATA_SECRET_KEY;
 const now=Date.parse('2026-12-24T14:15:00Z');
 Date.now=()=>now;process.env.ALPACA_DATA_KEY_ID='fixture';process.env.ALPACA_DATA_SECRET_KEY='fixture';
 try{
  async function request(c,at){
   const symbol=buildOCCSymbol(c);
   globalThis.fetch=async url=>{
    if(String(url).includes('options/snapshots?'))return Response.json({snapshots:{[symbol]:{latestQuote:{bp:2.4,ap:2.6,t:at}}}});
    if(String(url).includes('trades/latest'))return Response.json({trade:{p:395,t:'2026-12-24T14:14:59Z'}});
    if(String(url).includes('/bars?'))return Response.json({bars:[]});
    if(String(url).includes('/options/snapshots/'))return Response.json({snapshots:{}});
    throw Error('Unexpected network call '+url);
   };
   let status,body;await handler({method:'GET',headers:{},query:{symbol,pricing:'1'}},{setHeader(){},status(x){status=x;return this},json(x){body=x}});
   assert.equal(status,200);return body;
  }
  const valid=await request(tsla,'2026-12-24T14:14:59Z');
  assert.equal(valid.quoteFresh,true);assert.equal(valid.quoteSession,'GTH');assert.equal(valid.session,'GTH');assert.equal(valid.quoteType,'INDICATIVE_NOT_OPRA');
  const stale=await request(tsla,'2026-12-23T20:59:59Z');assert.equal(stale.quoteFresh,false);
  const unsupported=await request({...tsla,ticker:'RDDT'},'2026-12-24T14:14:59Z');assert.equal(unsupported.quoteFresh,false);
 }finally{globalThis.fetch=oldFetch;Date.now=oldNow;if(oldKey===undefined)delete process.env.ALPACA_DATA_KEY_ID;else process.env.ALPACA_DATA_KEY_ID=oldKey;if(oldSecret===undefined)delete process.env.ALPACA_DATA_SECRET_KEY;else process.env.ALPACA_DATA_SECRET_KEY=oldSecret;}
});
