import test from 'node:test';
import assert from 'node:assert/strict';
import {sortScenarioRows,emptyPreview,projectOptionReturns,scenarioProjectionGroups} from '../lib/option-preview.mjs';

test('TP rows follow their numbered labels instead of stock price; original rows stay intact',()=>{
 const rows=[{id:'no-move',spotPrice:145},{id:'stop',spotPrice:143},...['147','147.5','150','146'].map((x,i)=>({id:'tp'+(i+1),name:'TP'+(i+1),spotPrice:Number(x),values:[{returnPct:i}]}))];
 const shuffled=[rows[5],rows[1],rows[3],rows[0],rows[4],rows[2]];
 const before=JSON.stringify(shuffled),sorted=sortScenarioRows(shuffled);
 assert.deepEqual(sorted.map(x=>x.id),['no-move','stop','tp1','tp2','tp3','tp4']);
 assert.deepEqual(sorted.slice(2).map(x=>x.spotPrice),[147,147.5,150,146]);
 assert.equal(sorted[5],rows[5]);
 assert.equal(sorted[5].values[0].returnPct,3);
 assert.equal(JSON.stringify(shuffled),before);
});
test('blank, invalid, equal and descending prices do not change TP numbering; generated IDs use their labels',()=>{
 const rows=[{id:'no-move',spotPrice:150},{id:'stop',spotPrice:155},{id:'tp1',spotPrice:null},{id:'tp2',spotPrice:147.5},{id:'random-3',name:'TP3',spotPrice:147.5},{id:'random-4',name:'TP4',spotPrice:146},{id:'random-5',name:'TP5',spotPrice:-1},{id:'random-6',name:'TP6',spotPrice:9},{id:'random-10',name:'TP10',spotPrice:100}];
 assert.deepEqual(sortScenarioRows([...rows].reverse()).map(r=>r.id),rows.map(r=>r.id));
 assert.deepEqual(sortScenarioRows([]),[]);
});
test('daily, future-expiry and 0DTE projections retain every computed cell for calls and puts',()=>{
 for(const optionType of ['Call','Put'])for(const asOf of ['2026-11-25T15:00:00Z','2026-11-27T15:00:00Z']){
  const prices=optionType==='Call'?['147','147.5','150','146']:['143','142.5','140','144'];
  const targets=[{id:'stop',name:'Stop',price:optionType==='Call'?'144':'146'},...prices.map((price,i)=>({id:i<2?'tp'+(i+1):'generated-'+(i+1),name:'TP'+(i+1),price}))];
  const p={...emptyPreview('2026-11-25'),spot:'145',ivPct:'50',bid:'2',ask:'2.2',dates:['2026-11-25','2026-11-27'],targets};
  const contract={ticker:'NVDA',optionType,strike:147,expiry:'2026-11-27'};
  const r=projectOptionReturns({contract,preview:p,qty:2,entryPremium:2.2,asOf,includeExpiryDay:true});
  assert.equal(r.valid,true);
  const sorted=sortScenarioRows(r.rows);
  assert.deepEqual(sorted.map(x=>x.name),['No stock move','Stop','TP1','TP2','TP3','TP4']);
  for(const row of sorted)assert.equal(row,r.rows.find(x=>x.id===row.id));
  const g=scenarioProjectionGroups(r,contract);
  for(const indices of [g.daily,g.expiry,g.intraday])for(const row of sorted)for(const i of indices)assert.equal(row.values[i],r.rows.find(x=>x.id===row.id).values[i]);
  assert.deepEqual(p.targets.slice(1).map(x=>x.price),prices);
 }
});
