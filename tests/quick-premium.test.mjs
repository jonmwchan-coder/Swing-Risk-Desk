import test from 'node:test';
import assert from 'node:assert/strict';
import {quickPremiumModel,impliedQuickUnderlying} from '../lib/quick-premium.mjs';
import {buildOCCSymbol} from '../lib/option-preview.mjs';

const beforeOpen=new Date('2026-12-18T14:27:21Z');
const atOpen=new Date('2026-12-18T14:30:00Z');
const contract={ticker:'RDDT',expiry:'2026-12-31',strike:105,optionType:'Call'};

test('premarket estimates use the opening time and respond to a hypothetical stock price',()=>{
 const idea={contractSymbol:buildOCCSymbol(contract),preview:{ivPct:60,quoteAt:'2026-12-17T20:59:30Z'}};
 const model=quickPremiumModel(contract,idea,beforeOpen);
 assert.equal(model.opening,true);
 assert.equal(model.price(102),quickPremiumModel(contract,idea,atOpen).price(102));
 assert.ok(model.price(104)>model.price(102));
 assert.ok(model.price(102)>model.price(100));
 assert.ok(Math.abs(impliedQuickUnderlying(model,contract,model.price(102))-102)<1e-8);
 assert.equal(quickPremiumModel({...contract,strike:106},idea,beforeOpen),null);
 assert.equal(quickPremiumModel(contract,idea,new Date('2026-12-21T14:27:21Z')),null);
});

test('put inversion works in the opposite direction and rejects impossible prices',()=>{
 const put={...contract,optionType:'Put'};
 const idea={contractSymbol:buildOCCSymbol(put),preview:{ivPct:60,quoteAt:'2026-12-17T20:59:30Z'}};
 const model=quickPremiumModel(put,idea,beforeOpen);
 assert.ok(model.price(100)>model.price(102));
 assert.ok(Math.abs(impliedQuickUnderlying(model,put,model.price(102))-102)<1e-8);
 assert.equal(impliedQuickUnderlying(model,put,110),null);
});
