import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateAccount,calculatePosition,budgetRunway,lossReleases,sortPositions} from '../lib/risk.mjs';
import {normalizeLedger,mergeFullBackup,importIbkrTrades,makeJournalEntry,recordPlanEdit} from '../lib/ledger.mjs';
import {reconcileForCloud} from '../lib/cloud.mjs';
import {entryEstimate,startIntradaySession,reconcileIntradayImport,intradayHistoryStatus,undoneIntradayPositions,applyIntradayHistory,discardIntradayRedo,dailyGoalProgress,normalizeDailyGoalPct,isIntradayRiskLocked,lockIntradayRisk,activeIntradayLockout,intradayLockoutEnd,lockoutCountdown} from '../lib/intraday.mjs';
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
 s.accounts[0].riskPct=7;assert.equal(calculateAccount(s,'day',day).budgetCad,105);assert.equal(calculateAccount(s,'day',next).budgetCad,Math.round(m.currentEquityCad*7)/100);assert.equal(calculateAccount(s,'day',next).realizedLossCad,0);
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

test('daily budget is available automatically before any entry',()=>{
 const s=state();s.accounts[0].equityCad=3300;s.accounts[0].equityCheckpoints=[{date:day,equityCad:3300,realizedPnlCad:0}];s.accounts[0].riskPct=4;s.accounts[0].perTradeRiskPct=2;
 const m=calculateAccount(s,'day',day);assert.equal(m.budgetCad,132);assert.equal(m.availableCad,132);assert.equal(m.usedCad,0);assert.equal(m.startEquityCad,3300);assert.equal(m.perTradeCapCad,66);assert.equal(m.session,undefined);
 const preview=entryEstimate(s.accounts[0],m,{qty:1,price:1.2,plannedLossPct:30,stressPct:40});
 assert.equal(preview.provisional,true);assert.equal(preview.severity,'warning');assert.equal(preview.allowanceCad,66);assert.equal(preview.budgetCad,132);assert.equal(preview.plannedCad,52.88);assert.equal(preview.stressCad,69.68);assert.equal(preview.plannedOver,false);assert.equal(preview.stressOver,true);
 startIntradaySession(s.accounts[0],day,3300);
 const locked=calculateAccount(s,'day',day);const e=entryEstimate(s.accounts[0],locked,{qty:1,price:1.2,plannedLossPct:30,stressPct:40});
 assert.equal(e.provisional,false);assert.equal(e.severity,'warning');assert.equal(e.allowanceCad,66);assert.equal(e.over,true);
 assert.equal(entryEstimate(s.accounts[0],locked,{qty:1,price:1.2,plannedLossPct:50,stressPct:40}).severity,'danger');
});

test('undo accidental close reopens only selected position and restores reserve; redo reverses it',()=>{
 const s=state();startIntradaySession(s.accounts[0],day,3500);s.positions.push(pos('one'),pos('two','11:00:00','11:05:00',1.1));
 const before=calculateAccount(s,'day',day);const u=applyIntradayHistory(s,'day','one','undo').next;const m=calculateAccount(u,'day',day);
 assert.equal(m.positions.find(x=>x.position.id==='one').metrics.qty,2);assert.equal(m.realizedLossCad,0);assert.ok(m.reserveCad>0);assert.deepEqual(u.positions[1],s.positions[1]);assert.equal(m.budgetCad,before.budgetCad);
 const back=applyIntradayHistory(u,'day','one','redo').next;const after=calculateAccount(back,'day',day);assert.equal(after.realizedLossCad,before.realizedLossCad);assert.equal(after.availableCad,before.availableCad);assert.equal(after.reserveCad,before.reserveCad);
 for(const [a,b] of [[s,u],[u,s]])assert.equal(mergeFullBackup(a,b).next.positions[0].exits.length,0);
 for(const [a,b] of [[u,back],[back,u]])assert.equal(mergeFullBackup(a,b).next.positions[0].exits.length,1);
});
test('undo entry keeps redo available without charging risk, preserves annotations and action chain',()=>{
 const s=state();s.positions.push(pos('one'));
 const u=applyIntradayHistory(s,'day','one','undo').next;const v=applyIntradayHistory(u,'day','one','undo').next;
 assert.equal(v.positions.length,0);assert.equal(undoneIntradayPositions(v,'day',day).length,1);assert.equal(intradayHistoryStatus(v,'day','one').redoCount,2);
 const w=applyIntradayHistory(v,'day','one','redo').next;assert.equal(w.positions[0].exits.length,0);
 const x=applyIntradayHistory(w,'day','one','redo').next;assert.equal(x.positions[0].exits.length,1);assert.equal(x.positions[0].notes,'Original note');assert.equal(x.positions[0].exits[0].underlyingAtExit,500.25);
});
test('history is capped at last five actions and a new exit discards redo',()=>{
 let s=state();const p=pos('many');p.fills[0].qty=6;p.exits=Array.from({length:6},(_,i)=>({id:'sell'+i,date:day,time:'10:0'+(i+1)+':00',qty:1,price:.72,fee:1,fx:1.4}));s.positions.push(p);
 for(let i=0;i<5;i++)s=applyIntradayHistory(s,'day','many','undo').next;
 assert.equal(s.positions[0].exits.length,1);assert.equal(intradayHistoryStatus(s,'day','many').canUndo,false);assert.equal(intradayHistoryStatus(s,'day','many').redoCount,5);
 discardIntradayRedo(s,'many');s.positions[0].exits.push({id:'new-sale',date:day,time:'10:09:00',qty:1,price:.8,fee:1,fx:1.4});
 assert.equal(intradayHistoryStatus(s,'day','many').canRedo,false);assert.equal(s.archive.length,5);
});
test('broker-reconciled executions cannot be undone; import supersedes undone entry redo',()=>{
 const s=state();s.positions.push(pos('one'));const verified=run(s,roundTrip).next;
 assert.equal(intradayHistoryStatus(verified,'day','one').canUndo,false);assert.throws(()=>applyIntradayHistory(verified,'day','one','undo'));
 const u=applyIntradayHistory(s,'day','one','undo').next;const v=applyIntradayHistory(u,'day','one','undo').next;
 const r=run(v,roundTrip).next;assert.equal(r.positions.length,1);assert.equal(undoneIntradayPositions(r,'day',day).length,0);assert.throws(()=>applyIntradayHistory(r,'day','one','redo'));
});

test('daily goal is opt-in, uses locked start equity and net realized P/L without changing risk',()=>{
 const s=state(),a=s.accounts[0];startIntradaySession(a,day,3500);
 assert.equal(dailyGoalProgress(a,calculateAccount(s,'day',day)),null);
 const before=calculateAccount(s,'day',day);a.dailyGoalPct=2;
 const empty=dailyGoalProgress(a,before);assert.equal(empty.targetCad,70);assert.equal(empty.achieved,false);assert.equal(empty.progressPct,0);
 s.positions.push(pos('win','10:00:00','10:05:00',1.15));
 const m=calculateAccount(s,'day',day),goal=dailyGoalProgress(a,m);
 assert.ok(m.dayPnlCad>70);assert.equal(goal.achieved,true);assert.equal(goal.progressPct,100);assert.equal(goal.equityCad,3500);assert.equal(goal.pnlCad,m.dayPnlCad);
 assert.equal(m.budgetCad,before.budgetCad);assert.equal(m.perTradeCapCad,before.perTradeCapCad);
 s.positions.push(pos('loss','11:00:00','11:05:00',.72));
 const later=dailyGoalProgress(a,calculateAccount(s,'day',day));assert.equal(later.achieved,false);assert.ok(later.remainingCad>0);
 a.dailyGoalPct=0;assert.equal(dailyGoalProgress(a,calculateAccount(s,'day',day)),null);
});
test('daily goal uses projected equity before first entry; negative days never inflate progress',()=>{
 const s=state(),a=s.accounts[0];a.dailyGoalPct=1.5;
 const g=dailyGoalProgress(a,calculateAccount(s,'day',day));assert.equal(g.projected,true);assert.equal(g.targetCad,52.5);
 startIntradaySession(a,day,3500);s.positions.push(pos('loss'));
 const l=dailyGoalProgress(a,calculateAccount(s,'day',day));assert.equal(l.achieved,false);assert.equal(l.progressPct,0);assert.ok(l.remainingCad>l.targetCad);
 for(const x of ['',-1,101,Infinity,'n/a'])assert.equal(normalizeDailyGoalPct(x),0);
 const restored=normalizeLedger(structuredClone(s));assert.equal(restored.accounts[0].dailyGoalPct,1.5);
 const other=structuredClone(restored);other.accounts[0].dailyGoalPct=2;
 const merged=mergeFullBackup(restored,other).next;assert.equal(merged.accounts[0].dailyGoalPct,1.5);
});
test('goal threshold is based on net realized P/L to the cent, not gross wins or current equity',()=>{
 const a={...state().accounts[0],dailyGoalPct:2};
 const m={session:{date:day},startEquityCad:3500,currentEquityCad:3570,dayPnlCad:69.99};
 assert.equal(dailyGoalProgress(a,m).achieved,false);
 assert.equal(dailyGoalProgress(a,{...m,dayPnlCad:70}).achieved,true);
 assert.equal(dailyGoalProgress(a,{...m,dayPnlCad:70}).remainingCad,0);
});

test('daily goal editing lives only in portfolio settings; dashboard is read-only',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8'),html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const goal=app.slice(app.indexOf('function intradayGoalMarkup('),app.indexOf('function renderIntradayPanel('));
 assert.match(goal,/if\(!g\)return '';/);
 assert.doesNotMatch(goal,/<button|<input|data-tab=|data-action=/);
 assert.match(html,/<label id="dailyGoalField" hidden><span>DAILY PROFIT GOAL \(%\)<\/span><input name="dailyGoalPct"/);
 assert.match(app,/if\(portfolioType==='0dte'\)a\.dailyGoalPct=dailyGoalPct;/);
});

test('goal precedes available risk; attempts and daily import follow quick entry',async()=>{
 const {readFileSync}=await import('node:fs');
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8'),app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 const risk=html.indexOf('id="availableBig"'),goal=html.indexOf('id="intradayGoalTop"'),metrics=html.indexOf('class="metric-grid"'),entry=html.indexOf('id="intradayPanel"'),open=html.indexOf('id="dashboardOpenSection"'),attempts=html.indexOf('id="intradayAttemptsPanel"');
 assert.ok(goal>=0&&goal<risk&&risk<metrics&&metrics<entry&&entry<open&&open<attempts);
 assert.ok(html.indexOf('id="dashboardPositions"')>open&&html.indexOf('id="dashboardPositions"')<attempts);
 assert.equal((html.match(/id="dashboardPositions"/g)||[]).length,1);
 const workstation=html.indexOf('id="intradayWorkstation"');assert.ok(workstation>metrics&&workstation<entry);
 const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
 assert.match(css,/#intradayWorkstation>#intradayPanel\{grid-column:1;grid-row:1/);
 assert.match(css,/#intradayWorkstation>#dashboardOpenSection\{grid-column:1;grid-row:2/);
 assert.match(css,/#intradayWorkstation>#intradayAttemptsPanel\{grid-column:1;grid-row:3/);
 assert.doesNotMatch(app,/\$\('dashboardPositions'\)\.hidden=intra/);
 assert.match(app,/\$\('intradayWorkstation'\)\.classList\.toggle\('intraday-mode',intra\)/);
 assert.equal((html.match(/id="intradayGoalTop"/g)||[]).length,1);
 assert.match(app,/goalTop\.innerHTML=goalHtml;goalTop\.hidden=!goalHtml/);
 const quick=app.slice(app.indexOf('function renderIntradayPanel('),app.indexOf('function closeIntradayPosition('));
 assert.doesNotMatch(quick,/intradayGoalMarkup\(/);
 assert.ok(quick.indexOf("id=\"intradayEntryForm\"")<quick.indexOf("$('intradayAttemptsPanel').innerHTML"));
 assert.ok(quick.indexOf("Today’s attempts")<quick.indexOf('Import daily IBKR CSV'));
 assert.match(app,/\$\('intradayAttemptsPanel'\)\.hidden=!intra/);
});

test('celebration uses a compact trophy illustration and remains read-only',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 const goal=app.slice(app.indexOf('function intradayGoalMarkup('),app.indexOf('function renderIntradayPanel('));
 assert.match(goal,/Daily goal reached!/);assert.match(goal,/TARGET ACHIEVED/);assert.match(goal,/<svg viewBox="0 0 64 64"/);
 assert.match(goal,/intraday-goal-art/);assert.doesNotMatch(goal,/<button|<input/);
});

test('today attempts sort latest accepted execution first without mutating the ledger',()=>{
 const s=state();
 const early=pos('early','09:30:00','11:15:00'),later=pos('later','10:00:00','10:05:00'),newest=pos('new','11:20:00','11:25:00');
 newest.exits=[];
 s.positions.push(later,early,newest);
 const m=calculateAccount(s,'day',day);
 const order=sortPositions(m.positions,'recent',day).map(x=>x.position.id);
 assert.deepEqual(order,['new','early','later']);
 assert.deepEqual(s.positions.map(p=>p.id),['later','early','new']);
});
test('contract count denominator includes partial exits and updates on undo/redo',()=>{
 const s=state(),p=pos('one');p.fills[0].qty=3;p.exits[0].qty=1;s.positions.push(p);
 const count=st=>{const z=calculatePosition(st.positions[0],st.accounts[0],day);return [z.qty,z.attemptEntryQty];};
 assert.deepEqual(count(s),[2,3]);
 const u=applyIntradayHistory(s,'day','one','undo').next;
 assert.deepEqual(count(u),[3,3]);
 const r=applyIntradayHistory(u,'day','one','redo').next;
 assert.deepEqual(count(r),[2,3]);
 p.exits.push({id:'last',date:day,time:'10:06:00',qty:2,price:.95,fx:1.4,fee:2});
 assert.deepEqual(count(s),[0,3]);
 p.fills.push({id:'reload',date:day,time:'10:07:00',qty:1,price:1,fx:1.4,fee:1});
 assert.deepEqual(count(s),[1,1]);
});
test('dashboard recent sorting and contract count are connected to canonical metrics',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 // The upcoming budget must not substitute future metrics for actual attempts.
 assert.match(app,/const trades=sortPositions\(actual\.positions\.filter\([^\n]+,'recent',actual\.asOf\)/);
 assert.match(app,/undoneIntradayMarkup\(actual,true\)/);
 assert.match(app,/renderIntradayPanel\(m,actual\)/);
 assert.match(app,/const remaining=z\.qty,total=z\.attemptEntryQty/);
 assert.match(app,/m\.intraday&&isOpen\?openContractCountMarkup\(z\)/);
});

test('open 0DTE cards place accessible icon-only undo then redo at the end of the action row',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 const helper=app.slice(app.indexOf('function intradayHistoryButtons('),app.indexOf('function undoneIntradayMarkup('));
 assert.ok(helper.indexOf('data-action="intraday-undo"')<helper.indexOf('data-action="intraday-redo"'));
 assert.match(helper,/iconOnly\?undoIcon:/);assert.match(helper,/iconOnly\?redoIcon:/);
 assert.match(helper,/aria-label=/);assert.match(helper,/h\.canUndo\?'':'disabled'/);assert.match(helper,/h\.canRedo\?'':'disabled'/);
 const actions=app.split('\n').find(l=>l.includes('<div class="pos-actions">'));
 assert.ok(actions.indexOf('data-action="delete-position"')<actions.indexOf('intradayHistoryButtons(p,true)'));
 assert.match(actions,/\$\{intradayHistoryButtons\(p,true\)\}<\/div>/);
});

test('daily attempts use the same compact undo/redo icons, including undone entry rows',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 const attempts=app.slice(app.indexOf("$('intradayAttemptsPanel').innerHTML"),app.indexOf('const f=root.querySelector',app.indexOf("$('intradayAttemptsPanel').innerHTML")));
 assert.match(attempts,/>Details<\/button>\$\{intradayHistoryButtons\(p,true\)\}/);
 const undone=app.slice(app.indexOf('function undoneIntradayMarkup('),app.indexOf('function handleIntradayHistory('));
 assert.match(undone,/intradayHistoryButtons\(p,true\)/);
});

test('entry premium notional is shown separately from fees and loss estimates',()=>{
 const s=state();const a=s.accounts[0];a.riskPct=4;a.perTradeRiskPct=1.5;
 startIntradaySession(a,day,3300);
 const m=calculateAccount(s,'day',day),e=entryEstimate(a,m,{qty:4,price:1.1,plannedLossPct:10,stressPct:40});
 assert.equal(e.premiumUsd,440);assert.equal(e.premiumCad,616);
 assert.equal(e.premiumAccountPct.toFixed(2),'18.67');
 assert.equal(Number(e.debitUsd.toFixed(2)),443.08);assert.equal(e.plannedCad,71.51);assert.equal(e.stressCad,256.31);
 assert.equal(e.plannedAccountPct.toFixed(2),'2.17');assert.equal(e.stressAccountPct.toFixed(2),'7.77');
 assert.equal(e.allowanceCad,49.5);assert.equal(e.plannedOver,true);
});
test('quick entry shows focused metrics and puts explanations in the full-width footnote',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 const quick=app.slice(app.indexOf('function renderIntradayPanel('),app.indexOf('function closeIntradayPosition('));
 assert.match(quick,/Available Risk for This Trade/);assert.doesNotMatch(quick,/Daily loss used|Open reserve<\/small>|Net P\/L today|Next trade max/);
 assert.match(quick,/metric\('Total position size'/);assert.match(quick,/metric\('Planned loss'/);assert.match(quick,/metric\('Stressed loss'/);
 assert.match(quick,/intraday-estimate-footnote/);assert.match(quick,/pctLabel\(e\.plannedAccountPct\)/);assert.match(quick,/pctLabel\(e\.stressAccountPct\)/);
});

test('planned loss uses remaining daily budget as its secondary reference, not the per-trade limit or post-entry reserve',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 assert.match(app,/const dailyRiskRemaining=Math\.max\(0,e\?\.availableCad\?\?displayAvailable\)/);
 assert.match(app,/title="Remaining daily risk budget before this entry"/);
 assert.match(app,/metric\('Planned loss',\(e\?\.plannedCad!=null\?cad\(e\.plannedCad\):'—'\)\+remainingLabel/);
 const s=state();const a=s.accounts[0];a.riskPct=4;a.perTradeRiskPct=1.5;
 startIntradaySession(a,day,3300);
 const m=calculateAccount(s,'day',day);
 const e=entryEstimate(a,{...m,availableCad:108.84},{qty:4,price:1.1,plannedLossPct:10,stressPct:40});
 assert.equal(e.availableCad,108.84);assert.equal(e.allowanceCad,49.5);assert.notEqual(e.afterCad,e.availableCad);
});

test('automatic opening equity uses prior realized P/L, excluding current-day P/L and keeping daily limits steady',()=>{
 const s=state(),a=s.accounts[0];a.equityCad=3300;a.equityCheckpoints=[{date:day,equityCad:3300,realizedPnlCad:0}];a.riskPct=4;a.perTradeRiskPct=2;a.dailyGoalPct=5;
 const empty=calculateAccount(s,'day',day);
 assert.equal(empty.availableCad,132);assert.equal(dailyGoalProgress(a,empty).targetCad,165);
 s.positions.push(pos('loss'));
 const loss=calculateAccount(s,'day',day);
 assert.equal(loss.currentEquityCad,3253.04);assert.equal(loss.startEquityCad,3300);assert.equal(loss.budgetCad,132);assert.equal(loss.availableCad,85.04);
 const tomorrow=calculateAccount(s,'day',next);
 assert.equal(tomorrow.startEquityCad,3253.04);assert.equal(tomorrow.budgetCad,130.12);assert.equal(tomorrow.availableCad,130.12);assert.equal(tomorrow.perTradeCapCad,65.06);assert.equal(tomorrow.realizedLossCad,0);
 assert.equal(dailyGoalProgress(a,tomorrow).targetCad,162.65);assert.equal(a.intradaySessions.length,0);
});
test('automatic equity is identical in calculator and dashboard including open reserves',()=>{
 const s=state(),a=s.accounts[0];const p=pos('open');p.exits=[];s.positions.push(p);
 const m=calculateAccount(s,'day',day),e=entryEstimate(a,m,{qty:1,price:.5,plannedLossPct:20,stressPct:40});
 assert.ok(m.reserveCad>0);assert.equal(e.availableCad,m.availableCad);assert.equal(e.budgetCad,m.budgetCad);assert.equal(e.equityCad,m.startEquityCad);assert.equal(e.allowanceCad,Math.max(0,Math.min(m.availableCad,m.perTradeCapCad)));
});
test('no manual session start controls; automatic first entry snapshot remains',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 assert.doesNotMatch(app,/openIntradayStart|data-action="start-intraday"|SESSION NOT STARTED|Not locked/);
 assert.match(app,/if\(!current\.session\)startIntradaySession\(a,current\.asOf,current\.startEquityCad\)/);
 assert.match(app,/const displayAvailable=m\.availableCad/);
 assert.match(app,/intra&&m\.usedCad<=0\?0:100/);
});

const swingState=()=>{const s=state();s.accounts[0].portfolioType='swing';s.accounts[0].window=5;return s;};
const swingPos=(id='swing')=>{const p=pos(id);p.expiry='2026-12-18';return p;};
test('swing undo reopens existing accidentally closed position even with verified entry',()=>{
 const s=swingState(),p=swingPos();p.fills[0].broker={sourceKey:'verified-buy'};s.positions.push(p,swingPos('other'));
 const before=calculateAccount(s,'day',day),u=applyIntradayHistory(s,'day',p.id,'undo').next;
 assert.equal(intradayHistoryStatus(s,'day',p.id).undoCount,1);
 assert.equal(calculatePosition(u.positions[0],s.accounts[0],day).qty,2);assert.equal(u.positions[0].fills[0].broker.sourceKey,'verified-buy');
 assert.deepEqual(u.positions[1],s.positions[1]);assert.equal(intradayHistoryStatus(u,'day',p.id).canUndo,false);
 const corrected=calculateAccount(u,'day',day);assert.ok(corrected.reserveCad>before.reserveCad);assert.ok(corrected.currentEquityCad>before.currentEquityCad);
 const r=applyIntradayHistory(u,'day',p.id,'redo').next;assert.deepEqual(r.positions[0],p);assert.equal(calculateAccount(r,'day',day).availableCad,before.availableCad);
});
test('swing mixed buy/sell history undoes scale-ins in reverse recording order and restores exact partials',()=>{
 const s=swingState(),p=swingPos();p.fills[0].qty=3;p.exits[0].qty=1;
 p.fills.push({id:'scale',date:day,time:'11:00:00',qty:2,price:1,fee:1.54,fx:1.4,recordedAt:'2026-12-01T16:00:00Z'});
 p.exits.push({id:'final',date:day,time:'12:00:00',qty:4,price:.8,fee:4,fx:1.4,recordedAt:'2026-12-01T17:00:00Z'});
 s.positions.push(p);
 let u=applyIntradayHistory(s,'day',p.id,'undo').next;assert.equal(calculatePosition(u.positions[0],s.accounts[0],day).qty,4);
 u=applyIntradayHistory(u,'day',p.id,'undo').next;assert.equal(calculatePosition(u.positions[0],s.accounts[0],day).qty,2);assert.equal(u.positions[0].fills.length,1);
 u=applyIntradayHistory(u,'day',p.id,'undo').next;assert.equal(calculatePosition(u.positions[0],s.accounts[0],day).qty,3);
 u=applyIntradayHistory(u,'day',p.id,'undo').next;assert.equal(u.positions.length,0);assert.equal(undoneIntradayPositions(u,'day',day).length,1);
 for(let i=0;i<4;i++)u=applyIntradayHistory(u,'day',p.id,'redo').next;
 assert.deepEqual(u.positions[0],p);
});
test('swing undo stops at verified execution, and new execution invalidates redo',()=>{
 const s=swingState(),p=swingPos();p.exits[0].broker={sourceKey:'verified-sell'};s.positions.push(p);
 assert.equal(intradayHistoryStatus(s,'day',p.id).canUndo,false);assert.throws(()=>applyIntradayHistory(s,'day',p.id,'undo'));
 delete p.exits[0].broker;const u=applyIntradayHistory(s,'day',p.id,'undo').next;
 discardIntradayRedo(u,p.id);u.positions[0].exits.push({...p.exits[0],id:'new-exit',price:.8});
 assert.equal(intradayHistoryStatus(u,'day',p.id).canRedo,false);
});
test('swing undo of manual exit persists across backup/cloud merges and keeps an identical replacement with a new ID',()=>{
 const s=swingState(),p=swingPos();s.positions.push(p);const u=applyIntradayHistory(s,'day',p.id,'undo').next;
 for(const [left,right] of [[s,u],[u,s]])assert.equal(mergeFullBackup(left,right).next.positions[0].exits.length,0);
 const corrected=structuredClone(u);discardIntradayRedo(corrected,p.id);corrected.positions[0].exits.push({...p.exits[0],id:'replacement'});
 for(const [left,right] of [[s,corrected],[corrected,s]])assert.deepEqual(mergeFullBackup(left,right).next.positions[0].exits.map(t=>t.id),['replacement']);
 const r=applyIntradayHistory(u,'day',p.id,'redo').next;
 for(const [left,right] of [[u,r],[r,u]])assert.deepEqual(mergeFullBackup(left,right).next.positions[0].exits,p.exits);
 const verified=structuredClone(s);verified.positions[0].exits[0].broker={sourceKey:'verified-sell'};verified.positions[0].exits[0].fee=3;
 for(const [left,right] of [[verified,u],[u,verified]]){
  const m=mergeFullBackup(left,right).next;assert.equal(m.positions[0].exits[0].broker.sourceKey,'verified-sell');assert.equal(intradayHistoryStatus(m,'day',p.id).canRedo,false);
 }
});
test('swing whole entry undo survives merge with identical corrected entry; restored entry remains recoverable before expiry',()=>{
 const s=swingState(),p=swingPos();p.exits=[];s.positions.push(p);
 const u=applyIntradayHistory(s,'day',p.id,'undo').next;assert.equal(undoneIntradayPositions(u,'day',day).length,1);
 const r=applyIntradayHistory(u,'day',p.id,'redo').next;assert.deepEqual(r.positions[0],p);
 const corrected=structuredClone(u);corrected.positions.push({...structuredClone(p),id:'replacement',fills:[{...p.fills[0],id:'replacement-buy'}]});
 for(const [left,right] of [[s,corrected],[corrected,s]])assert.deepEqual(mergeFullBackup(left,right).next.positions.map(x=>x.id),['replacement']);
 assert.equal(intradayHistoryStatus(corrected,'day',p.id).canRedo,false);
});
test('swing controls are shared across open and closed cards and undone entries are visible in Positions',async()=>{
 const {readFileSync}=await import('node:fs');const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 const actions=app.split('\n').find(l=>l.includes('<div class="pos-actions">'));
 assert.match(actions,/\$\{intradayHistoryButtons\(p,true\)\}<\/div>/);assert.doesNotMatch(actions,/m\.intraday&&.*intradayHistoryButtons/);
 assert.match(app,/\+undoneIntradayMarkup\(m\);/);assert.match(app,/discardIntradayRedo\(state,p\.id\);newExit\.recordedAt=/);
 assert.match(app,/discardIntradayRedo\(state,p\.id\);fill\.recordedAt=/);
});

const lockNow=Date.parse(day+'T15:00:00Z'); // 10 AM EST
test('all-day lockout ends precisely at 4 PM ET and preserves financial accounting',()=>{
 const s=state(),account=s.accounts[0];startIntradaySession(account,day,3500);
 s.positions.push(pos('loss'));
 const before=calculateAccount(s,'day',day);
 assert.equal(lockIntradayRisk(account,day,'all-day',null,lockNow),true);
 assert.equal(lockIntradayRisk(account,day,'custom',15,lockNow+1000),false);
 const end=Date.parse(day+'T21:00:00Z');
 assert.equal(activeIntradayLockout(account,lockNow).untilMs,end);
 assert.equal(isIntradayRiskLocked(account,end-1),true);
 assert.equal(isIntradayRiskLocked(account,end),false);
 assert.equal(isIntradayRiskLocked({...account,portfolioType:'swing'},lockNow),false);
 assert.equal(isIntradayRiskLocked({...account,intradayLockouts:[]},lockNow),false);
 assert.equal(intradayLockoutEnd('2026-07-06','all-day',null,Date.parse('2026-07-06T14:00:00Z')),Date.parse('2026-07-06T20:00:00Z'));
 assert.throws(()=>intradayLockoutEnd(day,'all-day',null,end),/close has already passed/);
 const after=calculateAccount(s,'day',day);
 for(const key of ['budgetCad','availableCad','reserveCad','realizedLossCad','dayPnlCad'])assert.equal(after[key],before[key]);
 assert.equal(isIntradayRiskLocked(normalizeLedger(s).accounts[0],lockNow),true);
});
test('custom lockout lasts exactly N minutes, supports repeated sessions and survives backup and cloud merges',()=>{
 const stale=state(),locked=state(),account=locked.accounts[0];
 assert.equal(lockIntradayRisk(account,day,'custom',15,lockNow),true);
 assert.equal(account.intradaySessions.length,0);
 const end=lockNow+15*60000;
 assert.equal(lockoutCountdown(end,lockNow),'15:00');
 assert.equal(lockoutCountdown(end,end-1),'00:01');
 assert.equal(isIntradayRiskLocked(account,end-1),true);
 assert.equal(isIntradayRiskLocked(account,end),false);
 assert.equal(lockIntradayRisk(account,day,'custom',30,end),true);
 for(const merge of [mergeFullBackup(stale,locked),mergeFullBackup(locked,stale),reconcileForCloud(stale,locked),reconcileForCloud(locked,stale)]){
  assert.equal(activeIntradayLockout(merge.next.accounts[0],end).untilMs,end+30*60000);
  assert.equal(isIntradayRiskLocked(merge.next.accounts[0],end+30*60000),false);
 }
 const r=run(locked,roundTrip);
 assert.ok(r.next.positions.length>0);
 assert.equal(isIntradayRiskLocked(r.next.accounts[0],end),true);
 assert.throws(()=>intradayLockoutEnd(day,'custom',0,lockNow),/whole number/);
 assert.throws(()=>intradayLockoutEnd(day,'custom',2.5,lockNow),/whole number/);
 const legacy={...account,intradayLockouts:[day]};
 assert.equal(isIntradayRiskLocked(legacy,lockNow),true);
 assert.equal(isIntradayRiskLocked(legacy,Date.parse(day+'T21:00:00Z')),false);
});
test('pre-entry automatic budget is unchanged by lockout and the session stays unstarted',()=>{
 const s=state(),account=s.accounts[0],before=calculateAccount(s,'day',day);
 assert.equal(before.budgetCad,105);assert.equal(before.availableCad,105);assert.equal(before.perTradeCapCad,52.5);
 lockIntradayRisk(account,day,'custom',15,lockNow);
 const after=calculateAccount(s,'day',day);
 for(const k of ['budgetCad','availableCad','perTradeCapCad','startEquityCad','usedCad'])assert.equal(after[k],before[k]);
 assert.equal(account.intradaySessions.length,0);
});
test('lockout is enforced at both new entry UI and submit handler while exit and broker import remain accessible',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8'),html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 assert.match(html,/id="riskLockoutButton"[^>]*data-action="lock-intraday-risk"/);
 assert.ok(app.includes("const canRecord=live&&!locked"));
 assert.ok(app.includes("if(isIntradayRiskLocked(current.account))throw Error"));
 assert.ok(app.includes("if(isIntradayRiskLocked(account()))return showToast"));
 assert.ok(app.includes("button.disabled=todayLocked"));
 assert.ok(app.includes('data-action="close-position"'));
 assert.ok(app.includes("Import daily IBKR CSV"));
});

test('timed lockout button is in header beside New position; risk amounts remain real and crossed out',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8'),html=readFileSync(new URL('../index.html',import.meta.url),'utf8'),css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
 const top=html.slice(html.indexOf('class="topbar-actions"'),html.indexOf('</header>'));
 assert.ok(top.indexOf('id="riskLockoutButton"')>=0&&top.indexOf('id="riskLockoutButton"')<top.indexOf('data-action="add-position"'));
 assert.ok(app.includes("All day · until 4:00 PM ET"));assert.ok(app.includes("Custom · minutes"));
 assert.ok(app.includes("setInterval(updateRiskLockoutClock,1000)"));
 assert.ok(app.includes("availableRiskMarkup(m)"));assert.match(css,/\.hero\.risk-locked \.hero-available-cad[^{}]*\{[^}]*text-decoration:line-through/);
});

test('0DTE trade notes preserve risk, survive reconciliation and additive cloud merge',()=>{
 const s=state(),p=pos('noted');s.positions.push(p);
 const before=calculateAccount(s,'day',day);
 const note=makeJournalEntry(p,{text:'Observed rejection',date:day,source:'Manual app note'});
 const plan={thesis:'Reversal',catalyst:'Level retest',entryReason:'Sweep and reclaim',managementPlan:'Exit on invalidation',notes:'Updated plan note'};
 recordPlanEdit(p,plan,{date:day});
 const after=calculateAccount(s,'day',day);
 for(const key of ['budgetCad','reserveCad','realizedLossCad','availableCad','dayPnlCad'])assert.equal(after[key],before[key]);
 const r=run(s,roundTrip);assert.equal(r.report.sourceLinked,4);
 const verified=r.next.positions[0];for(const [k,v] of Object.entries(plan))assert.equal(verified[k],v);
 assert.equal(verified.journalEntries[0].id,note.id);assert.equal(verified.planHistory.length,1);
 const more=structuredClone(r.next);
 const extra=makeJournalEntry(more.positions[0],{text:'Post-trade review',date:day});
 for(const [left,right] of [[r.next,more],[more,r.next]]){
  const merged=reconcileForCloud(left,right).next.positions[0];
  assert.equal(merged.journalEntries.length,2);
  for(const [k,v] of Object.entries(plan))assert.equal(merged[k],v);
  assert.ok(merged.journalEntries.some(n=>n.id===extra.id));
  assert.equal(merged.fills.length,2);assert.equal(merged.exits.length,2);
 }
});
test('0DTE notes on a provisional position stay in its archive and survive undo/redo',()=>{
 const s=state(),p=pos('noted');p.exits=[];s.positions.push(p);
 const note=makeJournalEntry(p,{text:'Original observation',date:day});
 const undone=applyIntradayHistory(s,'day','noted','undo').next;
 assert.equal(undone.positions.length,0);
 assert.equal(undone.archive[0].record.journalEntries[0].id,note.id);
 const redone=applyIntradayHistory(undone,'day','noted','redo').next;
 assert.equal(redone.positions[0].journalEntries[0].id,note.id);
});
