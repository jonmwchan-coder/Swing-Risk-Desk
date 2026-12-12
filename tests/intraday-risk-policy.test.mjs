import test from 'node:test';
import assert from 'node:assert/strict';
import {intradayRiskPolicy,intradayPolicyPatch,intradayRiskClock,intradayPlanningMetrics,freezeBeforeIntradayRuleEdit} from '../lib/intraday-risk-policy.mjs';
import {calculateAccount} from '../lib/risk.mjs';
import {entryEstimate,startIntradaySession} from '../lib/intraday.mjs';
import {linkedDailyRisk} from '../lib/linked-daily-risk.mjs';
import {reconcileForCloud} from '../lib/cloud.mjs';
const day='2026-12-01',next='2026-12-02',now=Date.parse(day+'T15:00:00Z');
const fresh=()=>({accounts:[{id:'day',name:'Day',portfolioType:'0dte',equityCad:3500,fx:1.4,riskPct:3,perTradeRiskPct:1.5,stressPct:40,roundStep:0,mode:'stress',window:1,equityCheckpoints:[{date:day,equityCad:3500,realizedPnlCad:0}]}],positions:[],adjustments:[],customClosed:[]});
const allowance=(s,date=day)=>{const m=calculateAccount(s,'day',date);return entryEstimate(m.account,m,{qty:1,price:1,plannedLossPct:25,stressPct:40}).allowanceCad};
test('explicit fixed and flexible daily pool settings share the existing bridge ceiling',()=>{
 const s=fresh(),a=s.accounts[0];
 assert.equal(allowance(s),52.5);
 Object.assign(a,intradayPolicyPatch('pool',1.5));assert.equal(allowance(s),105);
 assert.equal(intradayRiskPolicy(a).fixedPct,1.5);
 a.riskPct=4;assert.equal(allowance(s),140);
 const b=linkedDailyRisk(s,'day',1,now);assert.equal(Math.min(b.spendableCad,b.perTradeCapCad),140);
 Object.assign(a,intradayPolicyPatch('fixed',intradayRiskPolicy(a).fixedPct));assert.equal(allowance(s),52.5);
});
test('changing saved rules does not alter frozen date, ledger, or equity; next day uses defaults',()=>{
 const s=fresh(),a=s.accounts[0];startIntradaySession(a,day,3500);const old=structuredClone(a.intradaySessions);
 a.riskPct=4;Object.assign(a,intradayPolicyPatch('pool',1.5));
 assert.equal(calculateAccount(s,'day',day).budgetCad,105);assert.equal(allowance(s),52.5);
 assert.equal(allowance(s,next),140);assert.equal(intradayRiskPolicy(a,a.intradaySessions[0]).pending,true);
 assert.deepEqual(a.intradaySessions,old);assert.deepEqual(s.positions,[]);
 const b=linkedDailyRisk(s,'day',1,now);assert.equal(Math.min(b.spendableCad,b.perTradeCapCad),52.5);
});
test('fixed zero is valid; invalid or empty caps cannot silently fall back',()=>{
 assert.deepEqual(intradayPolicyPatch('fixed','0'),{perTradeRiskPct:0,fixedPerTradeRiskPct:0});
 for(const x of ['',null,undefined,-1,100,NaN])assert.throws(()=>intradayPolicyPatch('fixed',x));
 assert.throws(()=>intradayPolicyPatch('unknown',1.5));
});
test('remembered fixed cap and selected allocation survive safe account-settings cloud reconciliation',()=>{
 const remote=fresh(),local=structuredClone(remote),a=local.accounts[0];
 Object.assign(a,intradayPolicyPatch('pool',2));
 const r=reconcileForCloud(remote,local,{day:{perTradeRiskPct:1.5,fixedPerTradeRiskPct:null}}).next;
 assert.equal(r.accounts[0].perTradeRiskPct,100);assert.equal(r.accounts[0].fixedPerTradeRiskPct,2);
});

const friday='2026-12-11',saturday='2026-12-12',monday='2026-12-14';
const clockAt=s=>Date.parse(s);
test('regular ET hours include open, exclude close, and honor weekends, early closes and custom holidays',()=>{
 for(const [stamp,open,plan] of [
 ['2026-12-11T14:29:59Z',false,friday],['2026-12-11T14:30:00Z',true,friday],
 ['2026-12-11T20:59:59Z',true,friday],['2026-12-11T21:00:00Z',false,monday],
 ['2026-12-12T17:00:00Z',false,monday],['2026-12-24T17:59:59Z',true,'2026-12-24'],
 ['2026-12-24T18:00:00Z',false,'2026-12-28'],['2026-07-06T13:30:00Z',true,'2026-07-06']
 ]){const c=intradayRiskClock(clockAt(stamp));assert.equal(c.marketOpen,open,stamp);assert.equal(c.planningDay,plan,stamp);}
 assert.equal(intradayRiskClock(clockAt('2026-12-14T16:00:00Z'),[monday]).planningDay,'2026-12-15');
});
test('mid-session rule edit before first trade freezes original rules for Desk and existing linked bridge',()=>{
 const s=fresh(),a=s.accounts[0],at=clockAt('2026-12-11T16:00:00Z'),patch={riskPct:4,...intradayPolicyPatch('pool',1.5)};
 assert.equal(a.intradaySessions,undefined);
 freezeBeforeIntradayRuleEdit(s,a.id,patch,at);Object.assign(a,patch);
 assert.equal(a.intradaySessions[0].date,friday);assert.equal(a.intradaySessions[0].riskPct,3);
 const current=intradayPlanningMetrics(s,a.id,at),b=linkedDailyRisk(s,a.id,1,at);
 assert.equal(current.budgetCad,105);assert.equal(current.perTradeCapCad,52.5);assert.equal(b.allocationCad,105);assert.equal(b.perTradeCapCad,52.5);
 const next=intradayPlanningMetrics(s,a.id,clockAt('2026-12-11T21:00:00Z'));
 assert.equal(next.asOf,monday);assert.equal(next.budgetCad,140);
 assert.equal(linkedDailyRisk(s,a.id,2,clockAt('2026-12-14T15:00:00Z')).allocationCad,140);
});
test('after close and weekends update next-session preview without changing historical loss, equity or unresolved reserve',()=>{
 const s=fresh(),a=s.accounts[0];startIntradaySession(a,friday,3500);
 s.positions.push({id:'carry',accountId:'day',ticker:'QQQ',expiry:friday,optionType:'Call',strike:500,stressPct:40,plannedLossPct:25,fills:[{id:'b',date:friday,time:'10:00:00',qty:1,price:1,fee:0,fx:1.4}],exits:[]});
 s.adjustments.push({id:'loss',accountId:a.id,date:friday,pnlCad:-50});
 const original=structuredClone(s),patch={riskPct:4,...intradayPolicyPatch('pool',1.5)};
 for(const at of [clockAt('2026-12-11T21:00:00Z'),clockAt('2026-12-12T17:00:00Z')]){
  freezeBeforeIntradayRuleEdit(s,a.id,patch,at);Object.assign(a,patch);
  const p=intradayPlanningMetrics(s,a.id,at);assert.equal(p.asOf,monday);assert.equal(p.budgetCad,138);assert.equal(p.realizedLossCad,0);assert.equal(p.reserveCad,56);assert.equal(p.availableCad,82);
  assert.equal(calculateAccount(s,a.id,friday).budgetCad,105);assert.equal(calculateAccount(s,a.id,friday).realizedLossCad,50);
  assert.deepEqual(a.intradaySessions,original.accounts[0].intradaySessions);assert.deepEqual(s.positions,original.positions);assert.deepEqual(s.adjustments,original.adjustments);
 }
});
test('premarket change applies to upcoming opening; weekend does not create a spurious session',()=>{
 for(const stamp of ['2026-12-11T13:00:00Z','2026-12-12T17:00:00Z']){
  const s=fresh(),a=s.accounts[0],at=clockAt(stamp);
  freezeBeforeIntradayRuleEdit(s,a.id,{riskPct:4},at);a.riskPct=4;
  assert.equal(a.intradaySessions,undefined);assert.equal(intradayPlanningMetrics(s,a.id,at).budgetCad,140);
 }
});
test('cloud CAS merge preserves original frozen rules with the saved next-session defaults',()=>{
 const remote=fresh(),local=structuredClone(remote),a=local.accounts[0],at=clockAt('2026-12-11T16:00:00Z'),patch={riskPct:4,...intradayPolicyPatch('pool',1.5)};
 freezeBeforeIntradayRuleEdit(local,a.id,patch,at);Object.assign(a,patch);
 const merged=reconcileForCloud(remote,local,{day:{riskPct:3,perTradeRiskPct:1.5,fixedPerTradeRiskPct:null}}).next;
 assert.equal(calculateAccount(merged,'day',friday).budgetCad,105);
 assert.equal(calculateAccount(merged,'day',monday).budgetCad,140);
 assert.equal(merged.accounts[0].intradaySessions.length,1);
});
