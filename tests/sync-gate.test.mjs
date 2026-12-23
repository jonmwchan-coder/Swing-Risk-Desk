import test from 'node:test';
import assert from 'node:assert/strict';
import {createSyncGate} from '../lib/sync-gate.mjs';
test('only active visible focused tab performs routine reads; release, retry backoff and idle expiry',()=>{
 let t=10000;const map=new Map(),storage={getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const tab=id=>{const listeners={},document={hidden:false,focused:true,hasFocus(){return this.focused;},addEventListener:(n,f)=>listeners[n]=f};const root={document,navigator:{onLine:true},localStorage:storage,crypto:{randomUUID:()=>id},addEventListener:(n,f)=>listeners[n]=f};return {document,listeners,gate:createSyncGate('test',{root,now:()=>t,leaseMs:70000})};};
 const a=tab('a'),b=tab('b');assert.equal(a.gate.allow('owner'),true);assert.equal(b.gate.allow('owner'),false);
 a.document.focused=false;a.listeners.blur();assert.equal(b.gate.allow('owner'),true);assert.equal(a.gate.allow('owner'),false);
 t+=61000;assert.equal(b.gate.allow('owner'),false);b.gate.touch();assert.equal(b.gate.allow('owner'),true);
 b.gate.done(false);t+=1000;assert.equal(b.gate.allow('owner'),false);t+=31000;b.gate.touch();assert.equal(b.gate.allow('owner'),true);
 b.document.hidden=true;b.listeners.visibilitychange();assert.equal(b.gate.allow('owner'),false);
 a.document.focused=true;a.gate.touch();assert.equal(a.gate.allow('owner'),true);
});
