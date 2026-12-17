import test from 'node:test';
import assert from 'node:assert/strict';
import {sortPlanIdeas} from '../lib/planner-contract.mjs';
import {normalizePlannerDrafts} from '../lib/planner-storage.mjs';

test('modified idea order is stable for old drafts and never mutates allocation order',()=>{
 const drafts=[{id:'a'},{id:'b',modifiedAt:'2026-12-16T09:00:00.000Z'},{id:'c'},{id:'d',modifiedAt:'2026-12-16T10:00:00.000Z'}];
 assert.deepEqual(sortPlanIdeas(drafts,'modified').map(x=>x.id),['d','b','a','c']);
 assert.deepEqual(drafts.map(x=>x.id),['a','b','c','d']);
 assert.deepEqual(sortPlanIdeas(drafts,'created').map(x=>x.id),['a','b','c','d']);
});
test('draft normalization preserves valid modification timestamps without fabricating old dates',()=>{
 const cases=normalizePlannerDrafts({a:[{id:'a',modifiedAt:'2026-12-16T10:00:00Z'},{id:'b'},{id:'c',modifiedAt:'invalid'}]}).a;
 assert.equal(cases[0].modifiedAt,'2026-12-16T10:00:00.000Z');
 assert.equal(cases[1].modifiedAt,undefined);
 assert.equal(cases[2].modifiedAt,undefined);
});
