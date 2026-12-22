import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeOpenExposure,exposureGradient,exposureColor} from '../lib/open-exposure.mjs';
const rows=[{id:'spcx',value:373.5,cost:808.59},{id:'vz',value:306,cost:203.56}];
test('gross loss is not offset by winners; net and CAD conversion agree with open cost basis',()=>{
 const s=summarizeOpenExposure(rows,616.39,1.4257);
 assert.equal(s.complete,true);
 assert.ok(Math.abs(s.gross-620.31)<.02);
 assert.ok(Math.abs(s.net+474.26)<.02);
 assert.ok(s.percent>100);
 assert.equal(s.entries[1].lossCad,0);
 assert.ok(exposureGradient(s).includes(exposureColor('spcx')));
 assert.ok(!exposureGradient(s).includes(exposureColor('vz')));
 assert.equal(exposureGradient(s,'vz'),'conic-gradient(#35515b 0% 100%)');
});
test('segmented loss ring scales against budget, proportional overflow, stable colors',()=>{
 const rows=[{id:'A',value:0,cost:60},{id:'B',value:0,cost:40}];
 const s=summarizeOpenExposure(rows,200,1);
 assert.equal(s.percent,50);
 assert.match(exposureGradient(s),/0% 30%.*30% 50%.*50% 100%/);
 const over=summarizeOpenExposure(rows,80,1);
 assert.equal(over.percent,125);
 assert.match(exposureGradient(over),/0% 60%.*60% 100%/);
 assert.match(exposureGradient(over,'B'),/0% 50%/);
 assert.equal(exposureColor('A'),exposureColor('A'));
 assert.notEqual(exposureColor('A'),exposureColor('B'));
});
test('missing quotes never imply zero loss and zero budget is undefined',()=>{
 const s=summarizeOpenExposure([{id:'A',value:null,cost:60}],100,1);
 assert.equal(s.complete,false);assert.equal(s.percent,null);
 assert.equal(exposureGradient(s),'conic-gradient(#35515b 0 100%)');
 assert.equal(summarizeOpenExposure(rows,0,1).percent,null);
 assert.equal(summarizeOpenExposure([],100,1).percent,0);
});
