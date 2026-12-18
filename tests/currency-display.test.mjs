import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const helperStart=source.indexOf('const money='),helperEnd=source.indexOf('\n',source.indexOf('const cadWithUsd='));
const {usdWithCad,cadWithUsd}=new Function(source.slice(helperStart,helperEnd)+'\nreturn {usdWithCad,cadWithUsd};')();
test('currency display rounds to two decimals without altering source price',()=>{
 const premium=1.104567;
 assert.equal(usdWithCad(premium,1.4),'<span class="pos-usd">USD $1.10</span> <span class="pos-cad">(CAD $1.55)</span>');
 assert.equal(premium,1.104567);
 assert.match(cadWithUsd(-140,1.4),/USD -\$100\.00.*CAD -\$140\.00/);
});
test('dashboard keeps dual-currency card formatting while Positions uses USD',()=>{
 const start=source.indexOf('function positionCard('),end=source.indexOf('function renderTimeline(',start),card=source.slice(start,end);
 assert.match(card,/positionMoney=full\?value=>usd\(value\):dualPositionMoney/);
 assert.match(card,/positionMoney\(z\.remainingCostUsd,z\.premiumCad\)/);
 assert.doesNotMatch(card,/usd\(z\.averageEntryUsd,4\)/);
 assert.doesNotMatch(html,/OPEN PREMIUM AT COST/);
 assert.match(html,/OPEN COST BASIS/);
});

test('market value shows USD and marks the return on remaining cost basis',()=>{
 const start=source.indexOf('function quoteForPosition(');
 const end=source.indexOf('function updatePositionQuoteCells(',start);
 const helperEnd=source.indexOf('const fmtDate=',helperStart);
 const positionQuotes=new Map([['contract',{mid:.78,at:'2026-12-18T16:56:00Z'}]]);
 const markup=new Function('positionQuotes',source.slice(helperStart,helperEnd)+source.slice(start,end)+`
 const state={};
 const today=()=> '2026-12-18';
 const onOrBeforeSession=date=>date;
 const currentPositionQuoteSymbol=()=> 'contract';
 const esc=String;
 return positionMarketMarkup;
 `)(positionQuotes);
 const position={id:'test',multiplier:100};
 const portfolio={asOf:'2026-12-18',account:{fx:1.42}};
 const open={qty:2,remainingCostUsd:130,totalEntryDebitUsd:260};
 const gain=markup(position,open,portfolio);
 assert.match(gain,/USD \$156\.00 <span class="pos-market-return pos"[^>]*>\+20\.0%/);
 assert.match(gain,/Mid USD \$0\.78 · .* ET · indicative/);
 assert.doesNotMatch(gain,/CAD/);
 assert.match(markup(position,{...open,remainingCostUsd:156},portfolio),/pos-market-return "[^>]*>0\.0%/);
 assert.match(markup(position,{...open,remainingCostUsd:195},portfolio),/pos-market-return neg"[^>]*>-20\.0%/);
 assert.doesNotMatch(markup(position,{...open,qty:0},portfolio),/pos-market-return/);
 assert.doesNotMatch(markup(position,{...open,remainingCostUsd:0},portfolio),/pos-market-return/);
 positionQuotes.clear();
 assert.doesNotMatch(markup(position,open,portfolio),/pos-market-return/);
});
