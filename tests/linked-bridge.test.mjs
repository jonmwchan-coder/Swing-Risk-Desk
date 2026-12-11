import assert from 'node:assert/strict';
import {submitLinkedEntry,readLinkedDailyRisk} from '../lib/linked-bridge.mjs';
const day='2026-12-11',now=()=>Date.parse(day+'T15:00:00-05:00');
const a={id:'cash',name:'Cash',portfolioType:'0dte',brokerAccountId:'fixture',fx:1.4,mode:'stress',roundStep:0,stressPct:40,riskPct:4,perTradeRiskPct:2,equityCad:3000,intradaySessions:[]};
const fixture={revision:1,accounts:[a,{...a,id:'swing',portfolioType:'swing'}],positions:[],adjustments:[],archive:[],customClosed:[]};
const link={enabled:true,marketOwnerId:'market-owner',deskOwnerId:'desk-owner',marketAccountKey:'IBKR 0DTE',portfolioId:'cash'};
const raw={instrument:'0DTE',status:'live',confirmedActualFill:true,accountKey:'IBKR 0DTE',recordId:'record-1',entry:{ticker:'SPXW',optionType:'Put',strike:7050,expiry:day,date:day,time:'14:59:00',qty:1,price:1.4,plannedPremiumUsd:1.55,stressPct:40,lotto:false}};
function repository(){
 let state=structuredClone(fixture),revision=1,mappingVersion=1,failAck=false,commits=0;const receipts=new Map();
 return {readLinkedContext:async({marketOwnerId,marketAccountKey,recordId})=>marketOwnerId!==link.marketOwnerId||marketAccountKey!==link.marketAccountKey?null:{link:structuredClone(link),state:structuredClone(state),revision,mappingVersion,receipt:recordId?structuredClone(receipts.get('market-state:v1:'+marketOwnerId+':'+recordId)||null):null,unresolvedReceipts:[...receipts.values()].filter(x=>x.status==='review').length},commitEntry:async d=>{
  assert.equal(Object.hasOwn(d,'nextState'),false);
  if(d.expectedRevision!==revision||d.mappingVersion!==mappingVersion||receipts.has(d.receipt.identity))return {status:'retry'};
  if(d.position){state.positions.push(structuredClone(d.position));if(d.session)state.accounts[0].intradaySessions.push(structuredClone(d.session));revision++;}
  receipts.set(d.receipt.identity,structuredClone(d.receipt));commits++;
  if(failAck){failAck=false;throw Error('Response lost after commit');}
  return {status:'committed',receipt:structuredClone(d.receipt)};
 },get positions(){return state.positions.length;},get commits(){return commits;},loseAck(){failAck=true;},get state(){return structuredClone(state);}};
}
const repo=repository();
const [x,y]=await Promise.all([submitLinkedEntry(repo,link.marketOwnerId,raw,{now}),submitLinkedEntry(repo,link.marketOwnerId,raw,{now})]);
assert.equal(x.status,'accepted');assert.equal(y.status,'accepted');assert.equal(repo.positions,1);assert.equal(repo.commits,1);assert.equal([x,y].some(v=>v.replayed),true);
const risk=await readLinkedDailyRisk(repo,link.marketOwnerId,raw.accountKey,{now});assert.equal(risk.remainingCad,41.17);assert.equal(risk.spendableCad,risk.remainingCad);assert.equal(risk.syncStatus,'confirmed');
const collision=await submitLinkedEntry(repo,link.marketOwnerId,{...raw,recordId:'another'},{now});assert.equal(collision.status,'review');assert.equal(repo.positions,1);
const held=await readLinkedDailyRisk(repo,link.marketOwnerId,raw.accountKey,{now});assert.equal(held.spendableCad,0);assert.equal(held.unresolvedReceipts,1);assert.equal(held.syncStatus,'review');
const conflict=await submitLinkedEntry(repo,link.marketOwnerId,{...raw,entry:{...raw.entry,price:1.8}},{now});assert.equal(conflict.status,'conflict');assert.equal(repo.positions,1);
await assert.rejects(()=>readLinkedDailyRisk(repo,'other',raw.accountKey,{now}));await assert.rejects(()=>submitLinkedEntry(repo,'other',raw,{now}));
const lost=repository();lost.loseAck();await assert.rejects(()=>submitLinkedEntry(lost,link.marketOwnerId,raw,{now}));assert.equal(lost.positions,1);const retry=await submitLinkedEntry(lost,link.marketOwnerId,raw,{now});assert.equal(retry.replayed,true);assert.equal(lost.positions,1);assert.equal(lost.commits,1);
console.log('Bridge concurrency, lost acknowledgement and pending-risk tests passed');
