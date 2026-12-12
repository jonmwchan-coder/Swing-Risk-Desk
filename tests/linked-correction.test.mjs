import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareLinkedEntry} from '../lib/linked-entry.mjs';
import {prepareLinkedCorrection} from '../lib/linked-correction.mjs';
import {resolveLinkedSource} from '../lib/linked-revisions.mjs';
import {applyIntradayHistory} from '../lib/intraday.mjs';
import {calculateAccount} from '../lib/risk.mjs';
import {reconcileArchivedLedger} from '../lib/ledger.mjs';
import {linkedDailyRisk} from '../lib/linked-daily-risk.mjs';
const day='2026-12-11',now=Date.parse(day+'T15:00:00-05:00');
const link={enabled:true,marketOwnerId:'market-owner',deskOwnerId:'desk-owner',marketAccountKey:'IBKR 0DTE',portfolioId:'cash'};
const a={id:'cash',name:'Cash',portfolioType:'0dte',brokerAccountId:'fixture',fx:1.4,mode:'stress',roundStep:0,stressPct:40,riskPct:4,perTradeRiskPct:2,equityCad:3000,buyFeePerContractUsd:1,sellFeePerContractUsd:1,intradaySessions:[]};
const state={revision:7,accounts:[a,{...a,id:'swing',portfolioType:'swing'}],positions:[],adjustments:[],archive:[],customClosed:[],conflicts:[]};
const raw={instrument:'0DTE',status:'live',confirmedActualFill:true,accountKey:link.marketAccountKey,recordId:'record-1',entry:{ticker:'SPXW',optionType:'Call',strike:6700,expiry:day,date:day,time:'14:59:00',qty:1,price:1.4,plannedPremiumUsd:1.55,stressPct:40,lotto:false,plannedLossPct:null,underlyingAtEntry:null}};
const record={id:raw.recordId,status:'live',calendarDate:day,fields:{instrument:'0DTE',account:raw.accountKey},riskDeskEntry:raw,notes:[]};
const initial=()=>prepareLinkedEntry(state,link,raw,{sourceRevision:8,now});
function fixture(returned=true){
 const orig=initial(),id=orig.receipt.positionId;
 const prior=returned?applyIntradayHistory(orig.nextState,'cash',id,'undo',{confirmedErroneous:true}).next:orig.nextState;
 const note={id:'corrected-1',kind:'risk_desk_entry_revision',at:now,parentRevisionId:null,basePositionId:id,returnId:returned?prior.archive.at(-1).id:null,entry:{...raw,entry:{...raw.entry,strike:6710,price:1.6}}};
 const context={state:prior,link,receipt:orig.receipt,revision:9,mappingVersion:1};
 const source=resolveLinkedSource([record,{...record,notes:[note]}]);
 return {orig,id,prior,note,context,source};
}
test('returned correction creates new identity, retains original date and fixed session',()=>{
 const f=fixture(),d=prepareLinkedCorrection(f.context,f.source,{now});
 assert.equal(d.position.strike,6710);assert.notEqual(d.position.id,f.id);assert.equal(d.receipt.identity,f.orig.receipt.identity);
 assert.equal(d.position.fills[0].date,day);assert.equal(d.position.fills[0].fx,1.4);assert.equal(d.position.fills[0].fee,1);
 assert.equal(f.prior.positions.length,0);assert.equal(f.prior.archive[0].record.strike,6700);
 const n=structuredClone(f.prior);n.archive[0].marketStateSupersededBy=d.position.id;n.archive[0].redoDiscardedAt=new Date(now).toISOString();n.positions.push(d.position);
 assert.equal(calculateAccount(n,'cash',day).reserveCad,d.receipt.reserveCad);assert.equal(n.positions.length,1);
 assert.deepEqual(n.accounts,f.prior.accounts);assert.equal(prepareLinkedCorrection({...f.context,state:n,receipt:d.receipt},f.source,{now}).replayed,true);
 assert.throws(()=>prepareLinkedCorrection({...f.context,state:n,receipt:d.receipt},{...f.source,revision:{...f.note,id:'stale'},revisionId:'stale'},{now}));
});
test('active correction is scoped to one unverified entry',()=>{
 const f=fixture(false),d=prepareLinkedCorrection(f.context,f.source,{now});assert.equal(d.returnId,null);assert.equal(d.position.strike,6710);
 for(const mutate of [p=>p.fills[0].broker={sourceKey:'verified'},p=>p.exits.push({id:'exit'}),p=>p.stressPct=99,p=>p.fills[0].qty=2]){
  const c=structuredClone(f.context);mutate(c.state.positions[0]);assert.throws(()=>prepareLinkedCorrection(c,f.source,{now}));
 }
 assert.throws(()=>prepareLinkedCorrection(f.context,{...f.source,entry:{...f.source.entry,accountKey:'other'}},{now}));
});
test('immutable source chain rejects forks and changed original identity',()=>{
 const f=fixture();
 assert.throws(()=>resolveLinkedSource([record,{...record,notes:[f.note,{...f.note,id:'fork'}]}]));
 assert.throws(()=>resolveLinkedSource([record,{...record,riskDeskEntry:{...raw,entry:{...raw.entry,strike:6710}}}]));
 assert.throws(()=>resolveLinkedSource([{...record,notes:[{...f.note,parentRevisionId:'missing'}]}]));
 assert.equal(resolveLinkedSource([record,{...record,notes:[f.note]},{...record,notes:[f.note]}]).revisionId,f.note.id);
});
test('stale provisional version is suppressed; real new evidence is retained and linked sizing blocked',()=>{
 const f=fixture(),d=prepareLinkedCorrection(f.context,f.source,{now}),n=structuredClone(f.prior);
 n.archive[0].marketStateSupersededBy=d.position.id;n.archive[0].redoDiscardedAt=new Date(now).toISOString();
 n.positions=[structuredClone(f.orig.nextState.positions[0]),d.position];reconcileArchivedLedger(n);assert.equal(n.positions.length,1);
 const old=structuredClone(f.orig.nextState.positions[0]);old.exits.push({id:'real-exit',date:day,time:'15:00:00',qty:1,price:1,fee:1,fx:1.4});
 n.positions.push(old);reconcileArchivedLedger(n);assert.equal(n.positions.length,2);assert.ok(n.conflicts.some(x=>x.kind==='linked-superseded-execution'));assert.throws(()=>linkedDailyRisk(n,'cash',10,now));
});
