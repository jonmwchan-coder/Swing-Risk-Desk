import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateAccount,calculatePosition,budgetRunway,lossReleases} from '../lib/risk.mjs';
import {normalizeLedger,mergeFullBackup,importIbkrTrades} from '../lib/ledger.mjs';
import {reconcileForCloud} from '../lib/cloud.mjs';
import {entryEstimate,startIntradaySession,reconcileIntradayImport} from '../lib/intraday.mjs';
const day='2026-12-01',next='2026-12-02';
const a={id:'day',name:'Day',portfolioType:'0dte',brokerAccountId:'UDEMO',equityCad:3500,fx:1.4,roundStep:0,riskPct:3,perTradeRiskPct:1.5,stressPct:40,mode:'stress',equityCheckpoints:[{date:day,equityCad:3500,realizedPnlCad:0}]};
const state=()=>normalizeLedger({accounts:[structuredClone(a)],positions:[],adjustments:[],customClosed:[]});
const pos=(id,time='10:00:00',exitTime='10:05:00',exit=.72)=>({id,accountId:'day',ticker:'QQQ',strike:500,optionType:'Call',expiry:day,plannedLossPct:17,stressPct:40,notes:'Original note',journalEntries:[],planHistory:[],fills:[{id:id+'b',date:day,time,qty:2,price:.87,fee:1.54,feeEstimated:true,fx:1.4}],exits:[{id:id+'s',date:day,time:exitTime,qty:2,price:exit,fee:2,feeEstimated:true,fx:1.4,underlyingAtExit:500.25}]});
const csv=(rows)=>'ClientAccountID,Symbol,Buy/Sell,Quantity,Price,Commission,TradeDate,CurrencyPrimary,AssetClass,Date/Time\n'+rows.map(([side,q,price,time,account='UDEMO',symbol='QQQ   261201C00500000'])=>[account,symbol,side,q,price,-.8,'20261201','USD','OPT','20261201;'+time].join(',')).join('\n');
const run=(s,rows)=>reconcileIntradayImport(s,csv(rows),{accountId:'day',brokerAccountId:'UDEMO',etConfirmed:true});
const roundTrip=[['BUY',1,.86,'100015'],['BUY',1,.88,'100016'],['SELL',1,.72,'100510'],['SELL',1,.72,'100511']];
test('daily equity and risk limits freeze; winners do not replenish losses',()=>{
 const s=state();startIntradaySession(s.accounts[0],day,3500);
 s.positions.push(pos('loss'),pos('win','11:00:00','11:05:00',1.1));
 const m=calculateAccount(s,'day',day);assert.equal(m.budgetCad,105);assert.equal(m.perTradeCapCad,52.5);assert.equal(m.realizedLossCad,46.96);assert.ok(m.dayPnlCad>0);assert.equal(m.availableCad,58.04);
 s.accounts[0].riskPct=7;assert.equal(calculateAccount(s,'day',day).budgetCad,105);assert.equal(calculateAccount(s,'day',next).budgetCad,0);assert.equal(calculateAccount(s,'day',next).realizedLossCad,0);
 assert.deepEqual(budgetRunway(s,'day',day),[]);assert.deepEqual(lossReleases(s,'day',day),[]);
});
test('calculator includes estimated fees and accepts negative planned loss percent without writing',()=>{
 const s=state();startIntradaySession(s.accounts[0],day,3500);const m=calculateAccount(s,'day',day);
 const p=entryEstimate(s.accounts[0],m,{qty:2,price:.87,plannedLossPct:-17,stressPct:40});
 assert.equal(p.plannedCad,46.37);assert.equal(p.stressCad,102.4);assert.equal(p.allowanceCad,52.5);assert.equal(p.over,true);assert.equal(s.positions.length,0);
});
test('split fills match provisional round trip; preserve notes; repeat upload and stale merge do not double count',()=>{
 const s=state();s.positions.push(pos('manual'));const r=run(s,roundTrip);
 assert.equal(r.report.sourceLinked,4);assert.equal(r.next.positions.length,1);assert.equal(r.next.positions[0].id,'manual');assert.equal(r.next.positions[0].notes,'Original note');assert.equal(r.next.positions[0].fills.length,2);assert.equal(r.next.archive.length,2);
 const again=run(r.next,roundTrip);assert.equal(again.report.duplicates,4);assert.equal(again.next.positions.length,1);
 for(const [left,right] of [[s,r.next],[r.next,s]]){const m=mergeFullBackup(left,right).next;assert.equal(m.positions.length,1);assert.equal(m.positions[0].fills.length,2);assert.equal(m.positions[0].exits.length,2);assert.equal(calculatePosition(m.positions[0],a,day).qty,0);}
});
test('ambiguous manual matches and incomplete statements never add a duplicate',()=>{
 const s=state();s.positions.push(pos('one'),pos('two','10:01:00','10:06:00'));
 const r=run(s,roundTrip);assert.equal(r.report.pending,4);assert.equal(r.next.positions.length,2);
 const partial=run(state(),roundTrip.slice(0,2));assert.equal(partial.next.positions.length,0);assert.equal(partial.report.pending,2);
});
test('same account can have swing and day portfolios without cross-routing',()=>{
 const s=state();s.accounts.push({...structuredClone(a),id:'swing',portfolioType:'swing',window:5});
 const r=run(s,[...roundTrip,['BUY',1,1,'110000','UDEMO','QQQ   261204C00500000']]);
 assert.equal(r.next.positions.length,1);assert.equal(r.next.positions[0].accountId,'day');assert.equal(r.report.ignored,1);
 const generic=importIbkrTrades(r.next,csv(roundTrip),{includeSameDayExpiry:true});
 assert.equal(generic.next.positions.length,1);assert.equal(generic.report.duplicates,4);
 const merged=reconcileForCloud(s,r.next).next;assert.equal(merged.accounts.length,2);
});
test('session records merge additively',()=>{
 const s=state(),local=structuredClone(s);startIntradaySession(local.accounts[0],day,3500);
 const r=reconcileForCloud(s,local).next;assert.equal(r.accounts[0].intradaySessions.length,1);
});

test('source corrections with changed fees or premium are held instead of adding a duplicate',()=>{
 const s=run(state(),roundTrip).next;
 const corrected=roundTrip.map(r=>r.slice());corrected[0][2]=.865;
 const r=run(s,corrected);assert.equal(r.next.positions.length,1);assert.equal(r.report.pending,1);
 const changed=roundTrip.map(r=>r.slice());changed[0][2]=.84;changed[1][2]=.89;changed[2][2]=.71;changed[3][2]=.73;
 const c=run(s,changed);assert.equal(c.next.positions.length,1);assert.equal(c.report.pending,4);
});
test('separate same-strike round trips after flat are kept distinct',()=>{
 const s=state();s.positions.push(pos('manual'));
 const later=[['BUY',2,.9,'110015'],['SELL',2,1.1,'110510']];
 const r=run(s,[...roundTrip,...later]);assert.equal(r.next.positions.length,2);assert.equal(r.report.sourceLinked,4);assert.equal(r.report.added,2);
 const again=run(r.next,[...roundTrip,...later]);assert.equal(again.next.positions.length,2);assert.equal(again.report.duplicates,6);
});

test('unstarted session uses projected equity for calculation, not zero-risk red alarm',()=>{
 const s=state();s.accounts[0].equityCad=3300;s.accounts[0].equityCheckpoints=[{date:day,equityCad:3300,realizedPnlCad:0}];s.accounts[0].riskPct=4;s.accounts[0].perTradeRiskPct=2;
 const m=calculateAccount(s,'day',day);assert.equal(m.budgetCad,0);
 const preview=entryEstimate(s.accounts[0],m,{qty:1,price:1.2,plannedLossPct:30,stressPct:40});
 assert.equal(preview.provisional,true);assert.equal(preview.severity,'neutral');assert.equal(preview.allowanceCad,66);assert.equal(preview.budgetCad,132);assert.equal(preview.plannedCad,52.88);assert.equal(preview.stressCad,69.68);assert.equal(preview.plannedOver,false);assert.equal(preview.stressOver,true);
 startIntradaySession(s.accounts[0],day,3300);
 const locked=calculateAccount(s,'day',day);const e=entryEstimate(s.accounts[0],locked,{qty:1,price:1.2,plannedLossPct:30,stressPct:40});
 assert.equal(e.provisional,false);assert.equal(e.severity,'warning');assert.equal(e.allowanceCad,66);assert.equal(e.over,true);
 assert.equal(entryEstimate(s.accounts[0],locked,{qty:1,price:1.2,plannedLossPct:50,stressPct:40}).severity,'danger');
});
