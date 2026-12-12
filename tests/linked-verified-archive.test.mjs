import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileArchivedLedger,hasVerifiedExecution,planOpenPositionMerge,mergeFullBackup,normalizeLedger} from '../lib/ledger.mjs';
import {calculateAccount,round2} from '../lib/risk.mjs';
import {prepareLinkedEntry} from '../lib/linked-entry.mjs';
import {returnLinkedEntry} from '../lib/linked-return.mjs';
import {linkedDailyRisk} from '../lib/linked-daily-risk.mjs';
const day='2026-12-11',now=()=>Date.parse(day+'T15:00:00-05:00');
const a={id:'cash',name:'Cash',portfolioType:'0dte',brokerAccountId:'fixture',fx:1.4,mode:'stress',roundStep:0,stressPct:40,riskPct:4,perTradeRiskPct:2,equityCad:3000,buyFeePerContractUsd:1,sellFeePerContractUsd:1,intradaySessions:[{date:day,equityCad:3000,riskPct:4,perTradeRiskPct:2}]};
const accountSwing={...a,id:'swing',name:'Swing',portfolioType:'swing',brokerAccountId:'swing-fixture',window:5,equityCad:20000,riskPct:3,intradaySessions:[]};
const initial={revision:7,accounts:[a,accountSwing],positions:[],adjustments:[],archive:[],customClosed:[],conflicts:[]};
const brokerTx=(id,qty,price,time)=>({id,date:day,time,qty,price,fee:1,fx:1.4,broker:{sourceKey:'ibkr-'+id,account:'fixture',raw:{ExecutionID:id,Price:String(price),Quantity:String(qty),Time:time}}});
const position=(id,closed=false)=>({id,externalId:id,accountId:'cash',source:'IBKR Flex CSV',ticker:'SPXW',optionType:'Put',strike:7060,expiry:day,stressPct:40,plannedLossPct:null,fixedReserveCad:null,fills:[brokerTx(id+'-buy',1,1.4,'10:00:00')],exits:closed?[brokerTx(id+'-sell',1,.4,'10:10:00')]:[],notes:'',journalEntries:[],planHistory:[]});
const state=()=>structuredClone({...initial,positions:[position('verified-open'),position('verified-closed',true)]});
const metrics=s=>{const m=calculateAccount(s,'cash',day);return [m.budgetCad,m.realizedLossCad,m.reserveCad,m.availableCad];};
test('generic/stale verified position archives preserve exact reserve and realized loss',()=>{
 for(const id of ['verified-open','verified-closed']){
  const s=state(),p=s.positions.find(p=>p.id===id),before=metrics(s),original=structuredClone(p);
  assert.equal(hasVerifiedExecution(p),true);
  s.archive.push({id:'archive-'+id,kind:'position',positionId:id,record:structuredClone(p),date:'2026-12-11T20:00:00Z'});
  reconcileArchivedLedger(s);
  assert.deepEqual(s.positions.find(p=>p.id===id),original);
  assert.deepEqual(metrics(s),before);
  assert.ok(s.archive[0].restoredAt);
 }
});
test('generic/stale verified transaction archive cannot remove buy or losing exit',()=>{
 for(const [id,side,key] of [['verified-open','BUY','fills'],['verified-closed','SELL','exits']]){
  const s=state(),p=s.positions.find(p=>p.id===id),tx=structuredClone(p[key][0]),before=metrics(s);
  s.archive.push({id:'archive-'+tx.id,kind:'transaction',positionId:id,record:{side,tx},date:'2026-12-11T20:00:00Z'});
  reconcileArchivedLedger(s);
  assert.deepEqual(p[key][0],tx);assert.deepEqual(metrics(s),before);assert.ok(s.archive[0].restoredAt);
 }
});
test('returned provisional archive cannot suppress a later actual exit',()=>{
 const s=state(),p=s.positions[1];p.id='market-state:v1:fixture:record';p.externalId=p.id;
 for(const t of [...p.fills,...p.exits])delete t.broker;
 const original=structuredClone(p);s.archive.push({id:'stale-return',kind:'position',positionId:p.id,marketStateReturn:true,intradayUndo:true,record:{...structuredClone(p),exits:[]},date:'2026-12-11T20:00:00Z'});
 const before=metrics(s);reconcileArchivedLedger(s);assert.deepEqual(s.positions[1],original);assert.deepEqual(metrics(s),before);assert.ok(s.archive[0].restoredAt);
});
test('legitimate same-contract merge retains exact brokerage executions and no duplicate reserve',()=>{
 // Use the same normalized input as the actual app. Otherwise the archived
 // source lacks normalization defaults and correctly fails the merge guard.
 const s=normalizeLedger({...initial,positions:[position('open-a'),position('open-b')]});s.positions[1].fills[0].time='10:30:00';s.positions[1].fills[0].broker.raw.Time='10:30:00';
 const original=s.positions.flatMap(p=>p.fills).map(t=>structuredClone(t));
 const plan=planOpenPositionMerge(s,'cash','open-a',['open-b'],day);
 assert.deepEqual(plan.next.positions[0].fills,original);assert.equal(plan.next.positions.length,1);
 const merged=mergeFullBackup(s,plan.next).next;
 assert.equal(merged.positions.length,1);assert.deepEqual(merged.positions[0].fills,original);
 assert.equal(calculateAccount(merged,'cash',day).reserveCad,calculateAccount(plan.next,'cash',day).reserveCad);
});
test('explicit erroneous return releases only its own reserve, preserving losses, session, lockout, verified fills and swing metrics',async()=>{
 const market='market-owner',link={enabled:true,marketOwnerId:market,deskOwnerId:'desk-owner',marketAccountKey:'IBKR 0DTE',portfolioId:'cash'};
 const s=state();s.accounts[0].intradayLockouts=[{date:day,mode:'all-day',startMs:now()-3600000,untilMs:now()+3600000}];
 const raw={instrument:'0DTE',status:'live',confirmedActualFill:true,accountKey:link.marketAccountKey,recordId:'fixture-return',entry:{ticker:'SPXW',optionType:'Put',strike:7050,expiry:day,date:day,time:'14:59:00',qty:1,price:1.4,plannedPremiumUsd:1.55,stressPct:40,lotto:false}};
 const prepared=prepareLinkedEntry(s,link,raw,{sourceRevision:8,now:now()});assert.equal(prepared.receipt.status,'accepted');
 const c={link,state:prepared.nextState,receipt:prepared.receipt,revision:9,mappingVersion:1,unresolvedReceipts:0};
 const prior=structuredClone(c.state),before=calculateAccount(prior,'cash',day),swing=calculateAccount(prior,'swing',day);
 assert.ok(before.realizedLossCad>0);const own=before.positions.find(x=>x.position.id===prepared.receipt.positionId).metrics.reserveCad;assert.ok(own>0);
 const repo={readLinkedContext:async()=>structuredClone(c),returnEntry:async d=>{
  const p=c.state.positions.find(x=>x.id===d.positionId);c.state.positions=c.state.positions.filter(x=>x.id!==d.positionId);c.state.archive.push({id:'returned',kind:'position',positionId:p.id,record:structuredClone(p),marketStateReturn:true,intradayUndo:true,marketStateReturnExpectedRevision:d.expectedRevision});c.revision++;return {status:'committed',returnId:'returned',ledgerRevision:c.revision};
 }};
 await returnLinkedEntry(repo,market,{entry:raw,revisionId:null}, {positionId:prepared.receipt.positionId,ledgerRevision:9,confirmedErroneous:true},{now});
 const after=calculateAccount(c.state,'cash',day);
 assert.equal(after.budgetCad,before.budgetCad);assert.equal(after.realizedLossCad,before.realizedLossCad);
 assert.equal(round2(before.reserveCad-after.reserveCad),round2(own));assert.equal(round2(after.availableCad-before.availableCad),round2(own));
 assert.deepEqual(c.state.accounts,prior.accounts);assert.deepEqual(c.state.positions,prior.positions.filter(x=>x.id!==prepared.receipt.positionId));assert.deepEqual(calculateAccount(c.state,'swing',day),swing);
 const projection=linkedDailyRisk(c.state,'cash',c.revision,now());assert.equal(projection.locked,true);assert.equal(projection.spendableCad,0);
});
