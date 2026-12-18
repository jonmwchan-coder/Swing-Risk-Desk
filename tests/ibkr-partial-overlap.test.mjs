import test from 'node:test';
import assert from 'node:assert/strict';
import {importIbkrTrades} from '../lib/ledger.mjs';
import {calculatePosition} from '../lib/risk.mjs';

test('unmatched IBKR partials stay in review when a manual buy already records the same quantity',()=>{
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
 assert.equal(first.report.pending,2);
 assert.equal(calculatePosition(first.next.positions[0],account,date).qty,4);
 assert.equal(first.next.brokerInbox.length,2);
 const second=importIbkrTrades(first.next,csv);
 assert.equal(second.report.added,0);
 assert.equal(second.report.pending,0);
 assert.equal(second.next.brokerInbox.length,2);
});
