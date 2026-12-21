import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../app.js',import.meta.url),'utf8');
function helper(name,...deps){
 const start=src.indexOf('function '+name+'(');
 assert.ok(start>=0);
 return Function(...deps,src.slice(start,src.indexOf('\n}',start)+2)+';return '+name);
}
const basis=helper('scenarioBasis')();
const mid=helper('studioMid')();
const compare=helper('compareMarket','studioMid','usd')(mid,String);
const held=Object.freeze({qty:3,price:2450/300,fee:2.31});
const buy=Object.freeze({qty:'1',price:'7',fee:'1'});
test('three scenario bases keep fee-inclusive costs and fills separate',()=>{
 assert.equal(basis('held',held,buy),held);
 assert.deepEqual(basis('buy',held,buy),{qty:1,price:7,fee:1});
 assert.deepEqual(basis('add',held,buy),{qty:4,price:7.875,fee:3.31});
 assert.equal(basis('add',null,buy),null);
 for(const qty of [0,-1,0.5])assert.equal(basis('buy',held,{...buy,qty}),null);
});
test('from-mid P/L uses marked value without charging entry fees twice',()=>{
 const cell={valid:true,netUsd:630.24};
 const result={valid:true,rows:[{values:[cell]}],baseCostUsd:2452.31};
 compare(result,held,{bid:'8.45',ask:'8.75'},{market:true});
 assert.ok(Math.abs(cell.netUsd-502.55)<0.001);
 assert.ok(Math.abs(cell.returnPct-502.55/2580*100)<0.001);
 assert.equal(mid({bid:2,ask:1}),null);
 assert.equal(mid({bid:'',ask:1}),null);
});
test('portfolio refresh deduplicates pending jobs and retains the displayed mark',()=>{
 const quotes=new Map([['A',{mid:8.6}]]),jobs=[];
 const enqueue=helper('enqueuePositionQuote','positionQuotes','positionQuoteQueue')(quotes,jobs);
 enqueue('A',true);enqueue('A',true);enqueue(null,true);
 assert.equal(jobs.length,1);
 assert.deepEqual(quotes.get('A'),{mid:8.6,loading:true});
});
