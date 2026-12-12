import assert from 'node:assert/strict';
import {prepareLinkedEntry} from '../lib/linked-entry.mjs';
import {applyIntradayHistory,intradayHistoryStatus} from '../lib/intraday.mjs';
const day='2026-12-11',now=Date.parse(day+'T15:00:00-05:00');
const a={id:'cash',name:'Cash',portfolioType:'0dte',brokerAccountId:'fixture',fx:1.4,mode:'stress',roundStep:0,stressPct:40,riskPct:4,perTradeRiskPct:2,equityCad:3000,buyFeePerContractUsd:1,sellFeePerContractUsd:1,intradaySessions:[]};
const state={revision:7,accounts:[a,{...a,id:'swing',portfolioType:'swing'}],positions:[],adjustments:[],archive:[],customClosed:[]};
const link={enabled:true,marketOwnerId:'market-owner',deskOwnerId:'desk-owner',marketAccountKey:'IBKR 0DTE',portfolioId:'cash'};
const raw={instrument:'0DTE',status:'live',confirmedActualFill:true,accountKey:'IBKR 0DTE',recordId:'record-1',entry:{ticker:'SPXW',optionType:'Put',strike:7050,expiry:day,date:day,time:'14:59:00',qty:1,price:1.4,plannedPremiumUsd:1.55,stressPct:40,lotto:false}};
const go=(s=state,l=link,r=raw,extra={})=>prepareLinkedEntry(s,l,r,{sourceRevision:8,now,...extra});

const accepted=go().nextState,id=accepted.positions[0].id;
assert.equal(intradayHistoryStatus(accepted,'cash',id).canUndo,true);
assert.throws(()=>applyIntradayHistory(accepted,'cash',id,'undo'));
const returned=applyIntradayHistory(accepted,'cash',id,'undo',{confirmedErroneous:true}).next;
assert.equal(accepted.positions.length,1);
assert.equal(returned.positions.length,0);
assert.equal(returned.archive.at(-1).marketStateReturn,true);
assert.equal(returned.archive.at(-1).record.id,id);
assert.equal(intradayHistoryStatus(returned,'cash',id).canRedo,true);
const restored=applyIntradayHistory(returned,'cash',id,'redo').next;
assert.equal(restored.positions.length,1);
assert.equal(restored.positions[0].id,id);
assert.equal(Boolean(restored.archive.at(-1).restoredAt),true);
const collision=structuredClone(returned);collision.positions.push({...accepted.positions[0],id:'other',externalId:'other',optionType:'Call'});
assert.throws(()=>applyIntradayHistory(collision,'cash',id,'redo'));
const priorExit=structuredClone(accepted);priorExit.archive.push({kind:'transaction',positionId:id,record:{side:'SELL',tx:{id:'sale'}}});
assert.equal(intradayHistoryStatus(priorExit,'cash',id).canUndo,false);
assert.throws(()=>applyIntradayHistory(priorExit,'cash',id,'undo',{confirmedErroneous:true}));
const verified=structuredClone(accepted);verified.positions[0].fills[0].broker={sourceKey:'broker-1'};
assert.equal(intradayHistoryStatus(verified,'cash',id).canUndo,false);
const manual=structuredClone(accepted);manual.positions[0].id='manual';manual.positions[0].externalId='manual';
assert.equal(applyIntradayHistory(manual,'cash','manual','undo').next.positions.length,0);
console.log('Linked return tests passed');

import {legacyReturnCandidate,confirmLegacyReturn} from '../lib/linked-return.mjs';
import {projectedReceipt,readLinkedDailyRisk} from '../lib/linked-bridge.mjs';
import {mergeFullBackup} from '../lib/ledger.mjs';
import {test} from 'node:test';
test('legacy Desk undo stays review until explicit exact acknowledgement',async()=>{
 const original=go(),r=original.receipt,legacy=structuredClone(returned);delete legacy.archive.at(-1).marketStateReturn;delete legacy.archive.at(-1).returnReason;
 const ctx={state:legacy,receipt:r,link,revision:9,mappingVersion:1,unresolvedReceipts:1};
 const item=legacyReturnCandidate(ctx);assert.equal(item.id,legacy.archive.at(-1).id);assert.equal(projectedReceipt(ctx).status,'review');
 const before=structuredClone(legacy);let calls=0;
 const repository={readLinkedContext:async()=>ctx,confirmLegacyReturn:async d=>{calls++;assert.equal(d.returnId,item.id);assert.equal(d.signature,r.signature);return {status:'committed',returnId:item.id,ledgerRevision:10};}};
 const source={entry:raw,revisionId:null,executionEvidence:false},expected={positionId:r.positionId,returnId:item.id,ledgerRevision:9,confirmedErroneous:true};
 await assert.rejects(()=>confirmLegacyReturn(repository,link.marketOwnerId,source,{...expected,confirmedErroneous:false},{now:()=>now}));
 await assert.rejects(()=>confirmLegacyReturn(repository,link.marketOwnerId,source,{...expected,ledgerRevision:8},{now:()=>now}));
 await assert.rejects(()=>confirmLegacyReturn(repository,link.marketOwnerId,{...source,executionEvidence:true},expected,{now:()=>now}));
 assert.equal(calls,0);assert.equal((await readLinkedDailyRisk(repository,link.marketOwnerId,raw.accountKey,{now:()=>now})).spendableCad,0);
 const ack=await confirmLegacyReturn(repository,link.marketOwnerId,source,expected,{now:()=>now});assert.equal(ack.status,'returned');assert.equal(calls,1);assert.deepEqual(legacy,before);
 for(const mutate of [x=>x.archive[0].record.fills[0].broker={sourceKey:'test'},x=>x.archive[0].record.exits.push({id:'exit'}),x=>x.archive[0].record.strike+=1,x=>x.archive.push({...x.archive[0],id:'duplicate'}),x=>x.positions.push(x.archive[0].record),x=>x.archive[0].intradayUndo=false,x=>x.archive[0].redoDiscardedAt='later']){
  const bad=structuredClone(legacy);mutate(bad);assert.equal(legacyReturnCandidate({...ctx,state:bad}),null);
 }
 const stale=mergeFullBackup(accepted,legacy).next;assert.equal(stale.positions.length,1);assert.ok(stale.archive[0].restoredAt);
 // A cloud legacy tombstone already exists: an old active tab must not restore it.
 const remoteLegacy=mergeFullBackup(legacy,accepted).next;assert.equal(remoteLegacy.positions.length,0);assert.deepEqual(remoteLegacy.archive,legacy.archive);
});
