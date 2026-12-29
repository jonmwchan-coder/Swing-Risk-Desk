import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/option-quote.js';
const req=(symbol='INTC270115C00070000',method='GET')=>({method,query:{symbol},headers:{origin:'https://swing-risk-desk-vercel-v11.vercel.app'}});
function response(){return {statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;return this;},status(n){this.statusCode=n;return this;},json(o){this.body=o;return this;}};}
test('quote endpoint is read-only and safely refuses missing credentials',async()=>{
 const before=process.env.ALPACA_DATA_KEY_ID;
 delete process.env.ALPACA_DATA_KEY_ID;
 try{
  const res=response();await handler(req(),res);
  assert.equal(res.statusCode,503);assert.equal(res.body.code,'NOT_CONFIGURED');assert.match(res.body.error,/setup is required/);
  assert.equal(res.headers['Cache-Control'],'no-store, max-age=0');
  const r2=response();await handler(req('bad-symbol'),r2);assert.equal(r2.statusCode,400);
  const r3=response();await handler(req(undefined,'POST'),r3);assert.equal(r3.statusCode,405);
 }finally{if(before!==undefined)process.env.ALPACA_DATA_KEY_ID=before;}
});

test('mocked Alpaca Basic snapshot maps to indicative bid/ask, today IV and IEX spot without exposing keys',async()=>{
 const old={id:process.env.ALPACA_DATA_KEY_ID,secret:process.env.ALPACA_DATA_SECRET_KEY,fetch:globalThis.fetch};
 process.env.ALPACA_DATA_KEY_ID='TEST_ONLY_FREE_DATA';process.env.ALPACA_DATA_SECRET_KEY='TEST_ONLY_PRIVATE_KEY';
 const visited=[];
 globalThis.fetch=async(url,init)=>{
  visited.push({url:String(url),headers:init.headers});
  if(String(url).includes('/options/snapshots'))return {ok:true,json:async()=>({snapshots:{INTC270115C00070000:{latestQuote:{bp:1.25,ap:1.35,t:'2026-11-19T14:35:11Z'},impliedVolatility:0.42,greeks:{theta:-0.027}}}})};
  return {ok:true,json:async()=>({trade:{p:70.50,t:'2026-11-19T14:35:00Z'}})};
 };
 try{
  const res=response();await handler(req(),res);
  assert.equal(res.statusCode,200);assert.equal(res.body.optionBidUsd,1.25);assert.equal(res.body.optionAskUsd,1.35);
  assert.equal(res.body.ivPct,42);assert.equal(res.body.spotUsd,70.5);assert.equal(res.body.quoteType,'INDICATIVE_NOT_OPRA');
  assert.equal(res.body.thetaPerSharePerDay,-0.027);assert.equal(visited.length,2);
  assert.ok(visited[0].url.includes('feed=indicative'));assert.ok(visited[1].url.includes('feed=iex'));
  assert.ok(!JSON.stringify(res.body).includes('TEST_ONLY_PRIVATE_KEY'));
 }finally{globalThis.fetch=old.fetch;if(old.id===undefined)delete process.env.ALPACA_DATA_KEY_ID;else process.env.ALPACA_DATA_KEY_ID=old.id;if(old.secret===undefined)delete process.env.ALPACA_DATA_SECRET_KEY;else process.env.ALPACA_DATA_SECRET_KEY=old.secret;}
});

test('opt-in historical spot anchor uses only completed bars before the option quote',async()=>{
 const old={id:process.env.ALPACA_DATA_KEY_ID,secret:process.env.ALPACA_DATA_SECRET_KEY,fetch:globalThis.fetch,now:Date.now};
 process.env.ALPACA_DATA_KEY_ID='TEST_ONLY';process.env.ALPACA_DATA_SECRET_KEY='TEST_ONLY';
 Date.now=()=>Date.parse('2026-12-24T13:00:00Z');let calls=[];
 globalThis.fetch=async url=>{calls.push(String(url));if(String(url).includes('/options/snapshots'))return {ok:true,json:async()=>({snapshots:{TSLA261224C00395000:{latestQuote:{bp:2.00,ap:2.10,t:'2026-12-23T20:59:30Z'},impliedVolatility:null}}})};
 if(String(url).includes('/bars?'))return {ok:true,json:async()=>({bars:[{t:'2026-12-23T20:58:00Z',c:394},{t:'2026-12-23T20:59:00Z',c:999}]})};
 return {ok:true,json:async()=>({trade:{p:400,t:'2026-12-24T12:59:00Z'}})};};
 try{const a=req('TSLA261224C00395000');let res=response();await handler(a,res);assert.equal(calls.length,2);assert.equal(res.body.anchorSpotUsd,undefined);
 calls=[];a.query.anchor='1';res=response();await handler(a,res);assert.equal(calls.length,3);assert.equal(res.body.anchorSpotUsd,394);assert.equal(res.body.anchorSpotAt,'2026-12-23T20:59:00.000Z');assert.equal(res.body.spotUsd,400);
 }finally{globalThis.fetch=old.fetch;Date.now=old.now;if(old.id===undefined)delete process.env.ALPACA_DATA_KEY_ID;else process.env.ALPACA_DATA_KEY_ID=old.id;if(old.secret===undefined)delete process.env.ALPACA_DATA_SECRET_KEY;else process.env.ALPACA_DATA_SECRET_KEY=old.secret;}
});

test('advanced calibration derives IV from completed quote-time anchor and retains current spot',async()=>{
 const old={id:process.env.ALPACA_DATA_KEY_ID,secret:process.env.ALPACA_DATA_SECRET_KEY,fetch:globalThis.fetch,now:Date.now};
 process.env.ALPACA_DATA_KEY_ID='TEST_ONLY';process.env.ALPACA_DATA_SECRET_KEY='TEST_ONLY';
 Date.now=()=>Date.parse('2026-12-23T14:25:00Z');let calls=[];
 globalThis.fetch=async url=>{calls.push(String(url));if(String(url).includes('/options/snapshots?'))return {ok:true,json:async()=>({snapshots:{TSLA261223P00385000:{latestQuote:{bp:4,ap:4.1,t:'2026-12-22T20:59:30Z'}}}})};
 if(String(url).includes('/bars?'))return {ok:true,json:async()=>({bars:[{t:'2026-12-22T20:58:00Z',c:384}]})};
 return {ok:true,json:async()=>({trade:{p:390,t:'2026-12-23T14:24:00Z'}})};};
 try{const a=req('TSLA261223P00385000');a.query.pricing='1';const res=response();await handler(a,res);
 assert.equal(res.statusCode,200);assert.ok(res.body.ivPct>0);assert.match(res.body.ivSource,/synchronized/);assert.equal(res.body.anchorSpotUsd,384);assert.equal(res.body.spotUsd,390);assert.equal(calls.length,3);assert.equal(res.body.ivAt,'2026-12-22T20:59:30.000Z');
 }finally{globalThis.fetch=old.fetch;Date.now=old.now;if(old.id===undefined)delete process.env.ALPACA_DATA_KEY_ID;else process.env.ALPACA_DATA_KEY_ID=old.id;if(old.secret===undefined)delete process.env.ALPACA_DATA_SECRET_KEY;else process.env.ALPACA_DATA_SECRET_KEY=old.secret;}
});

test('premarket IV check uses synchronized exact quotes only and preserves the opening clock',async t=>{
 const {parsePricingContract,priceAtIV}=await import('../lib/pricing-calibration.mjs');
 const {quickPremiumModel,impliedQuickUnderlying}=await import('../lib/quick-premium.mjs');
 const symbol='QQQ261230C00500000',contract=parsePricingContract(symbol);
 const qt=Date.parse('2026-12-29T13:15:00Z'),stamp=ms=>new Date(ms).toISOString();
 const old={...process.env};
 t.after(()=>{for(const k of ['ALPACA_DATA_KEY_ID','ALPACA_DATA_SECRET_KEY']){
   if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];
 }});
 process.env.ALPACA_DATA_KEY_ID=process.env.ALPACA_DATA_SECRET_KEY='test';
 let now=qt+4000,spotTime=qt-10000,iv=.65,parity=false;
 t.mock.method(Date,'now',()=>now);
 const mid=priceAtIV(contract,500,.40,qt);
 const snapshots={[symbol]:{latestQuote:{bp:mid-.12,ap:mid+.12,t:stamp(qt)}}};
 t.mock.method(globalThis,'fetch',async url=>({ok:true,json:async()=>url.includes('/stocks/')?
   (parity?{}:{trade:{p:500,t:stamp(spotTime)}}):{snapshots}}));
 async function read(){
   snapshots[symbol].impliedVolatility=iv;
   const r=response(),request=req(symbol);request.query.pricing='1';
   await handler(request,r);assert.equal(r.statusCode,200);return r.body;
 }
 const q=await read();
 assert.ok(Math.abs(q.ivPct-40)<.0001);assert.match(q.ivSource,/outside spread/);
 const model=quickPremiumModel(contract,{contractSymbol:symbol,preview:q},new Date(now));
 assert.equal(model.at,Date.parse('2026-12-29T14:30Z'));
 assert.ok(model.price(500)<mid);
 assert.ok(Math.abs(impliedQuickUnderlying(model,contract,model.price(504))-504)<1e-5);
 iv=.401;assert.equal((await read()).ivPct,iv*100);
 iv=.65;
 for(const offset of [1,-31000]){spotTime=qt+offset;assert.equal((await read()).ivPct,65);}
 spotTime=qt;now=qt+121000;assert.equal((await read()).ivPct,65);
 now=qt+4000;parity=true;assert.equal((await read()).ivPct,65);
 snapshots.QQQ261230P00500000={latestQuote:{bp:mid-.18,ap:mid+.02,t:stamp(qt-10000)}};
 const p=await read();assert.match(p.ivSource,/parity spot/);assert.equal(p.confidence,'low');
 assert.ok(Math.abs(priceAtIV(contract,p.spotUsd,p.ivPct/100,qt)-mid)<.0001);
});

test('closed option session checks historical IV only against prior synchronized spot',async t=>{
 const symbol='RDDT261231C00110000',at='2026-12-28T20:59:58Z';
 t.mock.method(Date,'now',()=>Date.parse('2026-12-29T13:29Z'));
 const old={...process.env};
 t.after(()=>{for(const k of ['ALPACA_DATA_KEY_ID','ALPACA_DATA_SECRET_KEY']){
   if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];
 }});
 process.env.ALPACA_DATA_KEY_ID=process.env.ALPACA_DATA_SECRET_KEY='test';
 const snapshots={[symbol]:{impliedVolatility:.80,latestQuote:{bp:2,ap:2.2,t:at}}};
 t.mock.method(globalThis,'fetch',async url=>({ok:true,json:async()=>url.includes('/stocks/')?
   {trade:{p:115,t:'2026-12-29T13:28Z'}}:{snapshots}}));
 async function read(){
   const r=response(),request=req(symbol);request.query.pricing='1';
   await handler(request,r);assert.equal(r.statusCode,200);return r.body;
 }
 assert.equal((await read()).ivPct,80);
 snapshots.RDDT261231P00110000={latestQuote:{bp:1.97,ap:2.17,t:at}};
 const p=await read();
 assert.match(p.ivSource,/parity spot.*historical/);assert.equal(p.confidence,'low');
 assert.equal(p.quoteFresh,false);assert.equal(p.spotUsd,115);
 assert.ok(p.ivPct>50&&p.ivPct<55);
});
