import test from 'node:test';
import assert from 'node:assert/strict';
import {importIbkrTrades} from '../lib/ledger.mjs';
import {calculatePosition} from '../lib/risk.mjs';

test('IBKR partials replace a matching aggregate and ambiguous overlaps stay in review',()=>{
 const account={id:'swing',brokerAccountId:'TEST',fx:1.4,equityCad:20000};
 const date='2026-12-18';
 const position={id:'p1',accountId:'swing',ticker:'VZ',optionType:'Call',strike:50,expiry:'2027-01-15',
   fills:[{id:'manual',date,time:'',timeUnverified:true,qty:4,price:.65,fee:3.08,feeEstimated:true,fx:1.4}],exits:[]};
 const state={accounts:[account],positions:[position],adjustments:[]};
 const csv=['ClientAccountID,Symbol,Buy/Sell,Quantity,Price,Commission,AssetClass,TradeDate,Date/Time',
   'TEST,VZ 270115C00050000,BUY,2,0.65,-1.33,OPT,20261218,20261218;094612',
   'TEST,VZ 270115C00050000,BUY,2,0.65,-1.33,OPT,20261218,20261218;094612'].join('\n');
 const first=importIbkrTrades(state,csv);
 assert.equal(first.report.added,0);
 assert.equal(first.report.pending,0);
 assert.equal(first.report.sourceLinked,2);
 assert.equal(first.next.positions[0].fills.filter(t=>t.broker).length,2);
 assert.equal(first.next.archive[0].record.tx.id,'manual');
 assert.equal(calculatePosition(first.next.positions[0],account,date).qty,4);
 assert.equal(first.next.brokerInbox.length,0);
 const second=importIbkrTrades(first.next,csv);
 assert.equal(second.report.added,0);
 assert.equal(second.report.pending,0);
 assert.equal(second.next.brokerInbox.length,0);
 const revised=importIbkrTrades(state,csv.replaceAll(',0.65,',',0.67,'));
 assert.equal(revised.report.sourceLinked,2);
 assert.equal(revised.next.positions[0].fills[0].price,.67);
 const ambiguous=importIbkrTrades(state,csv.replace(/,BUY,2,/g,',BUY,1,'));
 assert.equal(ambiguous.report.added,0);
 assert.equal(ambiguous.report.pending,2);
});
