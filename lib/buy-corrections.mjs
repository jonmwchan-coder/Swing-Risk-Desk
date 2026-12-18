import {calculatePosition} from './risk.mjs';
import {parseDay} from './calendar.mjs';

const sourcePrefix='App correction for ';
const numberInRange=(value,min,max)=>/^\d+(?:\.\d+)?$/.test(value)&&Number(value)>=min&&Number(value)<=max;
const fields={
  qty:v=>numberInRange(v,1,99999)&&Number.isInteger(Number(v))?Number(v):undefined,
  price:v=>numberInRange(v,0,100000)?Number(v):undefined,
  fee:v=>numberInRange(v,0,100000)?Number(v):undefined,
  fx:v=>numberInRange(v,.01,100)?Number(v):undefined,
  date:v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&parseDay(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?v:undefined,
  time:v=>v==='(blank)'?'':/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(v)?v:undefined,
  brokerPnlCad:v=>v==='(blank)'?null:/^-?\d+(?:\.\d+)?$/.test(v)&&Number.isFinite(Number(v))?Number(v):undefined,
  timeUnverified:v=>v==='true'||v==='false'?v==='true':undefined
};
const savedValue=value=>value===undefined||value===null||value===''?'(blank)':String(value);

// Only app-generated correction events can change a manual fill. Every field
// must have a continuous history and the stored value must be on that history.
export function resolveManualFillCorrections(position,account,notes=position.journalEntries||[]){
  const fills=position.fills||[];
  const exits=position.exits||[];
  const buyIds=new Set(fills.map(fill=>fill.id)),sellIds=new Set(exits.map(fill=>fill.id));
  const byFill=new Map();
  const seen=new Set();
  for(const note of notes){
    if(!['Buy fill correction','Sell fill correction'].includes(note.kind)||!note.source?.startsWith(sourcePrefix))continue;
    const fillId=note.source.slice(sourcePrefix.length);
    if(!(note.kind==='Buy fill correction'?buyIds:sellIds).has(fillId))continue;
    const key=JSON.stringify([fillId,note.createdAt,note.body]);
    if(seen.has(key))continue;
    seen.add(key);
    if(!byFill.has(fillId))byFill.set(fillId,[]);
    byFill.get(fillId).push(note);
  }
  const protectedPosition=String(position.externalId||position.id||'').startsWith('market-state:v1:')||
    [...fills,...(position.exits||[])].some(tx=>tx.broker!=null);
  const applied=[],unresolved=[];
  const correct=fill=>{
    const history=byFill.get(fill.id);
    if(!history)return fill;
    history.sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt));
    const chains=new Map();
    for(const note of history){
      for(const line of String(note.body||'').split('\n')){
        const match=/^(qty|price|fee|fx|date|time|timeUnverified|brokerPnlCad): (.*?) →(?: (.*))?$/.exec(line);
        if(!match||!Number.isFinite(Date.parse(note.createdAt))){
          unresolved.push(fill.id);
          return fill;
        }
        const [,field,rawBefore,rawAfter]=match;
        const before=rawBefore||'(blank)',after=rawAfter||'(blank)';
        const decode=fields[field];
        const chain=chains.get(field)||[before];
        if(chain.at(-1)!==before||decode(after)===undefined){
          unresolved.push(fill.id);
          return fill;
        }
        chain.push(after);
        chains.set(field,chain);
      }
    }
    const patch={};
    for(const [field,chain] of chains){
      const current=savedValue(fill[field]);
      if(current===chain.at(-1))continue;
      if(protectedPosition||!chain.includes(current)){
        unresolved.push(fill.id);
        return fill;
      }
      patch[field]=fields[field](chain.at(-1));
    }
    if(!Object.keys(patch).length)return fill;
    if(Object.hasOwn(patch,'fee'))patch.feeEstimated=false;
    applied.push(fill.id);
    return {...fill,...patch};
  };
  const correctedFills=fills.map(correct),correctedExits=exits.map(correct);
  if(!applied.length)return {position,applied,unresolved};
  const corrected={...position,fills:correctedFills,exits:correctedExits};
  if(correctedFills.some(fill=>applied.includes(fill.id)&&position.expiry&&fill.date>position.expiry)||
    calculatePosition(corrected,account,'9999-12-31').issues.length){
    return {position,applied:[],unresolved:[...unresolved,...applied]};
  }
  return {position:corrected,applied,unresolved};
}
