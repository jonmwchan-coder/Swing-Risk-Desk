import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../styles.css',import.meta.url),'utf8');
test('capacity ring thresholds use true percentage; zero-budget overrun red',()=>{
 const src=app.match(/function capacityRingColor\([^\n]+/)[0];const color=vm.runInNewContext(src+';capacityRingColor');
 assert.equal(color(0),'#75dec0');assert.equal(color(59.999),'#75dec0');assert.equal(color(60),'#facc15');assert.equal(color(100),'#facc15');assert.equal(color(100.001),'#f87171');assert.equal(color(100,true),'#f87171');
});
test('receipt banner is fixed and independently dismissed at 3000 ms',()=>{
 const src=app.slice(app.indexOf('let linkedReceiptTimer;'),app.indexOf('function capacityRingColor'));
 const active=new Set(),banner={textContent:'',classList:{add:s=>active.add(s),remove:s=>active.delete(s)}};let timer,delay,cleared;
 const show=vm.runInNewContext(src+';showLinkedReceipt',{$:()=>banner,clearTimeout:x=>{cleared=x},setTimeout:(cb,ms)=>{timer=cb;delay=ms;return 1}});
 show('trade received');assert.equal(banner.textContent,'trade received');assert.ok(active.has('show'));assert.equal(delay,3000);show('second trade');assert.equal(cleared,1);timer();assert.equal(active.has('show'),false);
 assert.ok(html.includes('id="linkedReceiptBanner"'));assert.match(css,/\.linked-receipt-banner\{position:fixed/);
 assert.match(app,/showLinkedReceipt\(received.length>1/);
});
test('planned loss rounds display only; stored percentage remains precise',()=>{
 assert.ok(app.includes('Math.round(z.plannedLossPct)'));assert.ok(app.includes('Math.round(r.plannedLossPct)'));assert.ok(app.includes('Math.round(existing.plannedLossPct)'));
});

 test('linked Undo uses existing themed editor, checks exact portfolio and position, and does not use window.confirm',()=>{
 const src=app.slice(app.indexOf('function handleIntradayHistory('),app.indexOf('function intradayGoalMarkup('));
 assert.match(src,/dialog\('Undo Desk submission\?'/);assert.ok(src.includes("formEnd('Confirm undo')"));assert.ok(src.includes("confirmation.accountId!==accountId||confirmation.fingerprint!==fingerprint"));assert.doesNotMatch(src,/\bconfirm\(/);assert.match(src,/applyIntradayHistory\(state,account\(\).id,id,direction,\{confirmedErroneous:isReturn\}\)/);
 });
