import test from 'node:test';
import assert from 'node:assert/strict';
import {sortScenarioRows,sortScenarioTargets,emptyPreview,projectOptionReturns,scenarioProjectionGroups} from '../lib/option-preview.mjs';

test('added earlier target is sorted by underlying price and displayed as TP1, not TP4',()=>{
 const rows=[{id:'no-move',name:'No stock move',spotPrice:145},{id:'stop',name:'Stop',spotPrice:143},...['147','147.5','150','146'].map((x,i)=>({id:'tp'+(i+1),name:'TP'+(i+1),spotPrice:Number(x),values:[{returnPct:i}]}))];
 const shuffled=[rows[5],rows[1],rows[3],rows[0],rows[4],rows[2]];
 const before=JSON.stringify(shuffled),sorted=sortScenarioRows(shuffled);
 assert.deepEqual(sorted.map(x=>x.id),['no-move','stop','tp4','tp1','tp2','tp3']);
 assert.deepEqual(sorted.map(x=>x.name),['No stock move','Stop','TP1','TP2','TP3','TP4']);
 assert.deepEqual(sorted.slice(2).map(x=>x.spotPrice),[146,147,147.5,150]);
 assert.equal(sorted[2].values,rows[5].values);
 assert.equal(sorted[2].values[0].returnPct,3);
 assert.equal(JSON.stringify(shuffled),before);
});
test('blank and invalid targets last; equal prices stable; inputs and matrix have matching labels',()=>{
 const targets=[{id:'stop',name:'Stop',price:'155'},{id:'tp1',name:'TP1',price:''},{id:'tp2',name:'TP2',price:'147.5'},{id:'random-3',name:'TP3',price:'147.5'},{id:'random-4',name:'TP4',price:'146'},{id:'random-5',name:'TP5',price:'-1'},{id:'random-6',name:'TP6',price:'9'}];
 const before=JSON.stringify(targets),sorted=sortScenarioTargets(targets);
 assert.deepEqual(sorted.map(r=>r.id),['stop','random-6','random-4','tp2','random-3','tp1','random-5']);
 assert.deepEqual(sorted.map(r=>r.name),['Stop','TP1','TP2','TP3','TP4','TP5','TP6']);
 assert.deepEqual(sortScenarioRows(targets.map(t=>({...t,spotPrice:Number(t.price)}))).map(r=>[r.id,r.name]),sorted.map(r=>[r.id,r.name]));
 assert.equal(JSON.stringify(targets),before);
 assert.deepEqual(sortScenarioRows([]),[]);
});
test('daily, future-expiry and 0DTE projections retain every computed cell for calls and puts when TP prices are reordered',()=>{
 for(const optionType of ['Call','Put'])for(const asOf of ['2026-11-25T15:00:00Z','2026-11-27T15:00:00Z']){
  const prices=optionType==='Call'?['147','147.5','150','146']:['143','142.5','140','144'];
  const targets=[{id:'stop',name:'Stop',price:optionType==='Call'?'144':'146'},...prices.map((price,i)=>({id:i<2?'tp'+(i+1):'generated-'+(i+1),name:'TP'+(i+1),price}))];
  const p={...emptyPreview('2026-11-25'),spot:'145',ivPct:'50',bid:'2',ask:'2.2',dates:['2026-11-25','2026-11-27'],targets};
  const contract={ticker:'NVDA',optionType,strike:147,expiry:'2026-11-27'};
  const r=projectOptionReturns({contract,preview:p,qty:2,entryPremium:2.2,asOf,includeExpiryDay:true});
  assert.equal(r.valid,true);
  const sorted=sortScenarioRows(r.rows,optionType);
  assert.deepEqual(sorted.map(x=>x.name),['No stock move','Stop','TP1','TP2','TP3','TP4']);
  assert.deepEqual(sorted.slice(2).map(x=>x.spotPrice),prices.map(Number).sort((a,b)=>optionType==='Put'?b-a:a-b));
  const g=scenarioProjectionGroups(r,contract);
  for(const indices of [g.daily,g.expiry,g.intraday])for(const row of sorted)for(const i of indices)assert.equal(row.values[i],r.rows.find(x=>x.id===row.id).values[i]);
  assert.deepEqual(p.targets.slice(1).map(x=>x.price),prices);
 }
});

test('NVDA 125 put: descending TP prices, stop pinned, blanks and invalid prices last, ties stable',()=>{
 const targets=[{id:'stop',name:'Stop',price:'132'},{id:'tp1',name:'TP1',price:'120'},{id:'tp2',name:'TP2',price:'125'},{id:'extra',name:'TP3',price:'127.3'},{id:'blank',price:''},{id:'invalid',price:'-1'},{id:'tie',price:'125'}];
 const before=JSON.stringify(targets);
 const expected=['stop','extra','tp2','tie','tp1','blank','invalid'];
 const ranked=sortScenarioTargets(targets,'Put');
 assert.deepEqual(ranked.map(t=>t.id),expected);
 assert.deepEqual(ranked.map(t=>t.name),['Stop','TP1','TP2','TP3','TP4','TP5','TP6']);
 const rows=[{id:'no-move',name:'No stock move',spotPrice:130},...targets.map(t=>({...t,spotPrice:Number(t.price)}))];
 assert.deepEqual(sortScenarioRows(rows,'Put').map(t=>t.id),['no-move',...expected]);
 assert.deepEqual(sortScenarioTargets(targets,'Call').map(t=>t.id),['stop','tp1','tp2','tie','extra','blank','invalid']);
 assert.equal(JSON.stringify(targets),before);
});
