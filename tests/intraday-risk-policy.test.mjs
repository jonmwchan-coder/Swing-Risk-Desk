import test from 'node:test';
import assert from 'node:assert/strict';
import {intradayRiskPolicy,intradayPolicyPatch} from '../lib/intraday-risk-policy.mjs';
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
