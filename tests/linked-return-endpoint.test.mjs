import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareLinkedEntry} from '../lib/linked-entry.mjs';
import {returnLinkedEntry,returnEligible,sourceHasExecutionEvidence} from '../lib/linked-return.mjs';
import {projectedReceipt} from '../lib/linked-bridge.mjs';
import {applyIntradayHistory} from '../lib/intraday.mjs';
import {calculateAccount} from '../lib/risk.mjs';
import {createRiskBridgeHandler} from '../lib/risk-bridge-handler.mjs';
const day='2026-12-11',now=()=>Date.parse(day+'T15:00:00-05:00');
const marketId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',deskId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const link={enabled:true,marketOwnerId:marketId,deskOwnerId:deskId,marketAccountKey:'IBKR 0DTE',portfolioId:'cash'};
const account={id:'cash',name:'Cash',portfolioType:'0dte',brokerAccountId:'fixture',fx:1.4,mode:'stress',roundStep:0,stressPct:40,riskPct:4,perTradeRiskPct:2,equityCad:3000,buyFeePerContractUsd:1,sellFeePerContractUsd:1,intradaySessions:[]};
const initial={revision:7,accounts:[account,{...account,id:'swing',portfolioType:'swing',brokerAccountId:'separate'}],positions:[],adjustments:[],archive:[],customClosed:[],conflicts:[]};
const raw={instrument:'0DTE',status:'live',confirmedActualFill:true,accountKey:link.marketAccountKey,recordId:'fixture-return',entry:{ticker:'SPXW',optionType:'Put',strike:7050,expiry:day,date:day,time:'14:59:00',qty:1,price:1.4,plannedPremiumUsd:1.55,stressPct:40,lotto:false,plannedLossPct:null,underlyingAtEntry:null}};
const record={id:raw.recordId,status:'live',calendarDate:day,fields:{instrument:'0DTE',account:raw.accountKey},riskDeskEntry:raw,notes:[]};
const source={entry:raw,revisionId:null,executionEvidence:false};
function fixture(){
 const created=prepareLinkedEntry(initial,link,raw,{sourceRevision:8,now:now()});
 assert.equal(created.receipt.status,'accepted');
 const context={link:structuredClone(link),state:created.nextState,receipt:created.receipt,revision:9,mappingVersion:1,unresolvedReceipts:0,sourceReceipts:[created.receipt],importReceipts:[]};
 const expected={positionId:created.receipt.positionId,ledgerRevision:9,confirmedErroneous:true};
 let writes=0;
 const repository={readLinkedContext:async()=>structuredClone(context),returnEntry:async d=>{
  assert.equal(d.expectedRevision,9);assert.equal(d.identity,created.receipt.identity);assert.equal(d.signature,created.receipt.signature);assert.equal(Object.hasOwn(d,'state'),false);
  if(d.expectedRevision!==context.revision)return {status:'retry'};
  const p=context.state.positions.find(p=>p.id===d.positionId);
  context.state.positions=context.state.positions.filter(x=>x.id!==d.positionId);
  context.state.archive.push({id:'return-fixture',kind:'position',positionId:p.id,record:structuredClone(p),marketStateReturn:true,intradayUndo:true,marketStateReturnExpectedRevision:d.expectedRevision});
  context.revision++;writes++;
  return {status:'committed',returnId:'return-fixture',ledgerRevision:context.revision};
 }};
 return {context,expected,repository,writes:()=>writes};
}
test('return preserves original and accounts; exact replay releases risk once',async()=>{
 const f=fixture(),old=structuredClone(f.context.state),before=calculateAccount(old,'cash',day);
 assert.equal(returnEligible(f.context),true);
 const result=await returnLinkedEntry(f.repository,marketId,source,f.expected,{now});
 assert.equal(result.status,'returned');assert.equal(f.writes(),1);assert.equal(f.context.state.positions.length,0);
 assert.deepEqual(f.context.state.archive[0].record,old.positions[0]);assert.deepEqual(f.context.state.accounts,old.accounts);
 assert.deepEqual(calculateAccount(f.context.state,'swing',day),calculateAccount(old,'swing',day));
 const after=calculateAccount(f.context.state,'cash',day);
 assert.equal(after.reserveCad,0);assert.equal(after.realizedLossCad,before.realizedLossCad);assert.ok(after.availableCad>=before.availableCad);
 const replay=await returnLinkedEntry(f.repository,marketId,source,f.expected,{now});
 assert.equal(replay.replayed,true);assert.equal(f.writes(),1);assert.equal(projectedReceipt(f.context).status,'returned');
});
test('concurrent returns mutate ledger only once',async()=>{
 const f=fixture();
 const out=await Promise.allSettled([returnLinkedEntry(f.repository,marketId,source,f.expected,{now}),returnLinkedEntry(f.repository,marketId,source,f.expected,{now})]);
 assert.equal(f.writes(),1);assert.equal(f.context.state.archive.length,1);assert.ok(out.some(x=>x.status==='fulfilled'));
});
for(const scenario of ['stale','wrong owner','wrong account','changed revision','unconfirmed','unresolved','source evidence','broker','exit','historical exit','changed fill','matching brokerage','duplicate lineage']){
 test('reject '+scenario+' without mutation',async()=>{
  const f=fixture(),s=structuredClone(source),e={...f.expected},p=f.context.state.positions[0];let owner=marketId;
  switch(scenario){
   case 'stale':e.ledgerRevision--;break;
   case 'wrong owner':owner=deskId;break;
   case 'wrong account':s.entry.accountKey='wrong';break;
   case 'changed revision':s.revisionId='obsolete';break;
   case 'unconfirmed':e.confirmedErroneous=false;break;
   case 'unresolved':f.context.unresolvedReceipts=1;break;
   case 'source evidence':s.executionEvidence=true;break;
   case 'broker':p.fills[0].broker={sourceKey:'verified'};break;
   case 'exit':p.exits.push({id:'exit',qty:1,price:1,date:day,time:'15:00:00',fx:1.4});break;
   case 'historical exit':f.context.state.archive.push({kind:'transaction',positionId:p.id,record:{side:'SELL',tx:{id:'exit'}}});break;
   case 'changed fill':p.fills[0].price=1.5;break;
   case 'matching brokerage':f.context.state.positions.push({...structuredClone(p),id:'broker',externalId:'broker',fills:[{...p.fills[0],broker:{sourceKey:'verified'}}]});break;
   case 'duplicate lineage':f.context.state.positions.push({...structuredClone(p),id:p.id+':rev:old'});break;
  }
  const before=structuredClone(f.context);
  await assert.rejects(()=>returnLinkedEntry(f.repository,owner,s,e,{now}));assert.equal(f.writes(),0);assert.deepEqual(f.context,before);
 });
}
test('obsolete return cannot undo later restored activation',async()=>{
 const f=fixture();await returnLinkedEntry(f.repository,marketId,source,f.expected,{now});
 f.context.state=applyIntradayHistory(f.context.state,'cash',f.expected.positionId,'redo').next;f.context.revision++;
 await assert.rejects(()=>returnLinkedEntry(f.repository,marketId,source,f.expected,{now}));assert.equal(f.writes(),1);
});
test('mapping history and exit evidence are protected',()=>{
 assert.equal(sourceHasExecutionEvidence([record]),false);
 for(const r of [{...record,brokerMatch:{trade:{id:'verified'}}},{...record,notes:[{kind:'broker_mapping',match:null,previousMatch:{sourceIds:['real']}}]},{...record,notes:[{kind:'manual_exit_time'}]}])assert.equal(sourceHasExecutionEvidence([r]),true);
});
test('HTTP endpoint authenticates, verifies source and pending imports, and calls scoped return RPC',async()=>{
 const f=fixture(),desk='https://desk.test',market='https://market.test',origin='https://k-market-state.vercel.app';
 let brokerEvidence=false,pendingImport=false,rawImport=false,rawUnavailable=false,returnCalls=0;
 const reply=(v,status=200)=>({ok:status===200,status,json:async()=>v});
 const fetcher=async(url,opts)=>{
  if(url===market+'/auth/v1/user')return reply({id:marketId,role:'authenticated',is_anonymous:false});
  if(url.startsWith(market+'/rest/v1/trade_lab_events?')){
   const q=new URL(url).searchParams;assert.equal(opts.headers.apikey,'market-public');
   if(q.get('select')?.includes('items:payload->items')){
    assert.equal(q.get('payload->>broker'),'eq.IBKR');
    if(rawUnavailable)return reply({},503);
    return reply(rawImport?[{source_id:'raw-csv-only',account_label:'renamed account',items:[{account:'fixture',option:{underlying:'SPX',expiry:day,right:'C',strike:7050}}]}]:[]);
   }
   if(q.get('select')?.startsWith('source_id:'))return reply(q.get('kind')==='eq.broker_import'&&pendingImport?[{source_id:'unacknowledged-import'}]:q.get('kind')==='eq.record'?[{source_id:record.id,entry:raw,notes:[]}]:[]);
   return reply([{payload:brokerEvidence?{...record,brokerMatch:{trade:{id:'real'}}}:record}]);
  }
  assert.equal(opts.headers.apikey,'desk-service');
  if(url.endsWith('/risk_bridge_enabled'))return reply(true);
  if(url.endsWith('/risk_bridge_context'))return reply(structuredClone(f.context));
  if(url.endsWith('/risk_bridge_return')){
   returnCalls++;const b=JSON.parse(opts.body);assert.equal(b.p_market_owner,marketId);assert.equal(b.p_expected_revision,9);assert.equal(b.p_position_id,f.expected.positionId);assert.equal(Object.hasOwn(b,'p_state'),false);
   return reply(await f.repository.returnEntry({expectedRevision:b.p_expected_revision,positionId:b.p_position_id,identity:b.p_identity,signature:b.p_signature}));
  }
  throw Error('unexpected URL');
 };
 const handle=createRiskBridgeHandler({deskUrl:desk,marketUrl:market,deskPublicKey:'desk-public',deskServiceKey:'desk-service',marketPublicKey:'market-public',enabled:true},{fetcher,now});
 const req=(data,token='Bearer a.b.c')=>new Request(desk,{method:'POST',headers:{origin,authorization:token,'content-type':'application/json'},body:JSON.stringify(data)});
 const data={action:'return',accountKey:raw.accountKey,entry:raw,revisionId:null,...f.expected};
 assert.equal((await handle(req(data,''))).status,401);
 brokerEvidence=true;assert.equal((await handle(req(data))).status,409);brokerEvidence=false;
 pendingImport=true;assert.equal((await handle(req(data))).status,409);pendingImport=false;
 rawImport=true;assert.equal((await handle(req(data))).status,409);rawImport=false;
 rawUnavailable=true;assert.equal((await handle(req(data))).status,503);rawUnavailable=false;
 assert.equal(returnCalls,0);
 const receipt=await (await handle(req({action:'receipt',accountKey:raw.accountKey,recordId:record.id}))).json();assert.equal(receipt.receipt.returnEligible,true);assert.equal(receipt.receipt.ledgerRevision,9);
 const response=await handle(req(data));assert.equal(response.status,200);const out=await response.json();assert.equal(out.receipt.status,'returned');assert.equal(out.receipt.returnId,'return-fixture');assert.equal(Object.hasOwn(out.receipt,'signature'),false);
 const replay=await (await handle(req(data))).json();assert.equal(replay.replayed,true);assert.equal(returnCalls,1);
});
