import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteDiagnosticRows} from '../lib/quote-diagnostics.mjs';
const contract={ticker:'TSLA',expiry:'2026-12-24',strike:395,optionType:'Call'},symbol='TSLA261224C00395000',now=new Date('2026-12-24T14:15:00Z');
const report=raw=>Object.fromEntries(quoteDiagnosticRows({contract,symbol,raw,now,receivedAt:now.toISOString(),premium:2.73,method:'Est. at open',model:{ivPct:45,at:+new Date('2026-12-24T14:30:00Z')}}));
test('recent premarket indicative quote displays raw spread without implying it is the modeled premium',()=>{
 const rows=report({symbol,optionBidUsd:2.4,optionAskUsd:2.6,quoteAt:'2026-12-24T14:14:50Z',quoteFresh:false,quoteQuality:'usable',session:'GTH'});
 assert.equal(rows['Raw bid / ask (USD)'],'$2.40 / $2.60');
 assert.match(rows['Raw midpoint / spread'],/\$2\.50/);
 assert.equal(rows['Quote age at response'],'10.0 s');
 assert.match(rows['Midpoint eligibility now'],/Server freshness gate rejected/);
 assert.equal(rows['Displayed premium (USD/share)'],'$2.73');
 assert.match(rows['Valuation time (ET)'],/9:30:00 AM ET/);
});
test('stale broad quote, rejected spread and exact-contract mismatch remain distinguishable',()=>{
 let rows=report({symbol,optionBidUsd:1,optionAskUsd:2,quoteAt:'2026-12-23T20:59:00Z',quoteFresh:false,quoteQuality:'rejected',session:'GTH'});
 assert.match(rows['Midpoint eligibility now'],/older than 120 s/);assert.match(rows['Midpoint eligibility now'],/Spread exceeds/);
 rows=report({symbol:'TSLA261224P00395000',optionBidUsd:2,optionAskUsd:3,quoteFresh:true});
 assert.equal(rows['Raw bid / ask (USD)'],'— / —');assert.match(rows['Midpoint eligibility now'],/No exact-contract/);
});
test('regular-session fresh and missing quotes display different eligibility',()=>{
 const rows=Object.fromEntries(quoteDiagnosticRows({contract,symbol,raw:{symbol,optionBidUsd:2,optionAskUsd:2.2,quoteAt:'2026-12-24T14:31:00Z',requestedAt:'2026-12-24T14:31:02Z',quoteQuality:'usable',quoteFresh:true,session:'regular'},now:new Date('2026-12-24T14:31:03Z')}));
 assert.match(rows['Midpoint eligibility now'],/Fresh exact-contract/);
 assert.match(report(null)['Midpoint eligibility now'],/No exact-contract/);
});

test('stale premarket stock scenario is display only and expires', async()=>{
 const {quickPremiumModel,resolveQuickPremium,usableQuickSpot}=await import('../lib/quick-premium.mjs');
 const c={ticker:'RDDT',expiry:'2026-12-31',strike:110,optionType:'Call'},symbol='RDDT261231C00110000';
 const now=new Date('2026-12-29T13:29Z'),trade={price:110,at:'2026-12-29T13:07Z'};
 const idea={contractSymbol:symbol,preview:{ivPct:60,ivAt:'2026-12-28T20:59Z'}};
 const model=quickPremiumModel(c,idea,now),usableSpot=usableQuickSpot(trade,now);
 const input={contract:c,raw:{symbol,listingStatus:'listed'},symbol,now,trade,spot:110,model,usableSpot};
 const row=x=>Object.fromEntries(quoteDiagnosticRows({...input,...x}))['Open scenario · stale stock price'];
 assert.match(row({}),/excluded from sizing/);
 assert.equal(usableSpot,false);
 assert.equal(resolveQuickPremium(idea,{spot:110,opening:true,autoModel:usableSpot,model},false).price,'');
 for(const x of [{premium:2},{manualDriver:'price'},{trade:{...trade,at:'2026-12-29T12:58Z'}},{symbol:'mismatch'}])assert.equal(row(x),undefined);
});
