import test from 'node:test';
import assert from 'node:assert/strict';
import {linkedDailyRisk} from '../lib/linked-daily-risk.mjs';
import {intradayPlanningMetrics} from '../lib/intraday-risk-policy.mjs';
const state=()=>({accounts:[{id:'day',name:'Day',portfolioType:'0dte',riskPct:5,perTradeRiskPct:2,fx:1,roundStep:0,mode:'stress',stressPct:40,equityCad:3000,intradaySessions:[{date:'2026-12-11',equityCad:3000,riskPct:4,perTradeRiskPct:2},{date:'2026-12-12',equityCad:2900,riskPct:4,perTradeRiskPct:2}],equityCheckpoints:[{date:'2026-12-10',equityCad:3000,realizedPnlCad:0}]}],positions:[{id:'carry',accountId:'day',expiry:'2026-12-11',stressPct:40,fills:[{id:'b',date:'2026-12-11',time:'10:00:00',qty:1,price:1,fee:0,fx:1}],exits:[]}],adjustments:[{id:'l',accountId:'day',date:'2026-12-11',pnlCad:-100}],customClosed:[]});
test('linked planning view agrees with the Desk across live, after-close, weekend, pre-open and early close',()=>{
 for(const stamp of ['2026-12-11T15:00:00-05:00','2026-12-11T16:00:00-05:00','2026-12-12T12:00:00-05:00','2026-12-14T09:00:00-05:00','2026-12-14T09:30:00-05:00','2026-12-24T13:00:00-05:00']){
  const s=state(),copy=structuredClone(s),now=Date.parse(stamp),m=intradayPlanningMetrics(s,'day',now),r=linkedDailyRisk(s,'day',10,now,{planningPreview:true});
  assert.equal(r.riskDateET,m.asOf);assert.equal(r.allocationCad,m.budgetCad);assert.equal(r.reservedRiskCad,m.reserveCad);assert.equal(r.realizedLossCad,m.realizedLossCad);assert.equal(r.remainingCad,Math.max(0,m.availableCad));assert.equal(r.perTradeCapCad,m.perTradeCapCad);assert.equal(r.spendableCad,r.planningPreview?0:r.remainingCad);assert.deepEqual(s,copy);
 }
});
test('Saturday saved 5% overrides only the upcoming preview, not frozen historical 4%; unresolved positions and active lockout still count',()=>{
 const s=state(),now=Date.parse('2026-12-12T12:00:00-05:00'),legacy=linkedDailyRisk(s,'day',10,now),r=linkedDailyRisk(s,'day',10,now,{planningPreview:true});
 assert.equal(legacy.allocationCad,116);assert.equal(r.allocationCad,145);assert.equal(r.remainingCad,105);assert.equal(r.reservedRiskCad,40);assert.equal(r.riskDateET,'2026-12-14');assert.equal(r.planningPreview,true);assert.equal(r.spendableCad,0);
 s.accounts[0].intradayLockouts=[{date:'2026-12-12',mode:'custom',startMs:now-1000,untilMs:now+60000}];
 const locked=linkedDailyRisk(s,'day',10,now,{planningPreview:true});assert.equal(locked.locked,true);assert.equal(locked.spendableCad,0);
 s.customClosed=['2026-12-14'];assert.equal(linkedDailyRisk(s,'day',10,now,{planningPreview:true}).riskDateET,'2026-12-15');
});