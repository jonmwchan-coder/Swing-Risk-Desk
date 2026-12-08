import fs from 'node:fs';
import test from 'node:test';
import {emptyPreview,projectOptionReturns,scenarioProjectionGroups} from '../lib/option-preview.mjs';
import assert from 'node:assert/strict';
const data=JSON.parse(fs.readFileSync(new URL('./fixtures/starter-example.json', import.meta.url),'utf8'));
// Fractional raw premium is kept in the data, but history displays two decimals.
data.positions[0].fills[0].price=2.7345;
// A partial TP leaves a runner open; both pages should show realized % from its SOLD basis.
data.positions[0].exits.push({id:'synthetic-sale',date:'2026-10-05',time:'12:00',qty:1,price:3.25,fee:0.8,fx:1.4});
const storage=new Map([['swing-risk-desk:data:v1',JSON.stringify(data)]]);
globalThis.localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,String(v))};
globalThis.location={protocol:'file:'};
globalThis.window={addEventListener:()=>{}};
Object.defineProperty(globalThis,'navigator',{value:{},configurable:true});
const controls={qty:'2',price:'1.5',fee:'1.5',stress:'70'};
const el=new Map();
function fakeElement(id){
 const obj={id,value:'',checked:false,innerHTML:'',textContent:'',hidden:false,style:{},dataset:{},classList:{toggle:()=>{},add:()=>{},remove:()=>{}},setAttribute:()=>{},addEventListener:()=>{},scrollIntoView:()=>{},querySelectorAll:()=>[],querySelector:()=>null,showModal:()=>{},close:()=>{}};
 if(id==='quickPlanner')obj.elements={namedItem:(name)=>({value:controls[name]??''}),...Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,{value:v}]))};
 if(id==='settingsForm')obj.elements={namedItem:(name)=>({value:''})};
 return obj;
}
const getElementById=id=>{if(!el.has(id))el.set(id,fakeElement(id));return el.get(id);};
globalThis.document={getElementById,querySelectorAll:()=>[],querySelector:()=>null,addEventListener:()=>{},body:{appendChild:()=>{}},createElement:()=>({click:()=>{},remove:()=>{}})};
const {scenarioTargetRowsMarkup,scenarioMatrixMarkup,syncScenarioTargetOrder}=await import(new URL('../app.js',import.meta.url).href);
const targets=[{id:'stop',name:'Stop',price:'143'},{id:'tp1',name:'TP1',price:'147'},{id:'tp2',name:'TP2',price:'147.5'},{id:'extra3',name:'TP3',price:'150'},{id:'extra4',name:'TP4',price:'146'}];
const targetRows=markup=>[...markup.matchAll(/<label class="preview-target-row" data-target-id="([^"]+)"><strong>([^<]+)<\/strong><input[^>]*value="([^"]*)"/g)].map(m=>m.slice(1));
test('actual draft and position target editor markup matches price-ranked TP labels',()=>{
 const want=[['stop','Stop','143'],['extra4','TP1','146'],['tp1','TP2','147'],['tp2','TP3','147.5'],['extra3','TP4','150']];
 for(const position of [false,true])assert.deepEqual(targetRows(scenarioTargetRowsMarkup(targets,{position})),want);
 assert.match(scenarioTargetRowsMarkup(targets,{position:true}),/data-target-id="extra4"><strong>TP1<\/strong><input[^>]*data-index="4"/);
});
test('actual daily and expiry projection HTML re-ranks an edited target and preserves its projected cells',()=>{
 const contract={ticker:'NVDA',optionType:'Call',strike:147,expiry:'2026-11-27'};
 const preview={...emptyPreview('2026-11-25'),spot:'145',ivPct:'50',bid:'2',ask:'2.2',dates:['2026-11-25','2026-11-27'],targets:targets.map(t=>({...t}))};
 function render(){
  const result=projectOptionReturns({contract,preview,qty:2,entryPremium:2.2,asOf:'2026-11-25T15:00:00Z',includeExpiryDay:true});
  const groups=scenarioProjectionGroups(result,contract);return {result,groups};
 }
 for(const edited of [false,true]){
  if(edited)preview.targets[4].price='149';
  const {result,groups}=render();assert.equal(result.valid,true);
  const expectedPrices=edited?[147,147.5,149,150]:[146,147,147.5,150];
  for(const kind of ['daily','expiry']){
   assert.ok(groups[kind].length>0);
   const markup=scenarioMatrixMarkup(result,contract,groups[kind],kind);
   const found=[...markup.matchAll(/<tr><th>(TP\d+)<small>([^<]+)<\/small><\/th>(.*?)<\/tr>/g)];
   assert.deepEqual(found.map(m=>m[1]),['TP1','TP2','TP3','TP4']);
   assert.deepEqual(found.map(m=>Number(m[2].replace(/[^0-9.]/g,''))),expectedPrices);
   for(const m of found){
    const price=Number(m[2].replace(/[^0-9.]/g,'')),cell=result.rows.find(r=>r.spotPrice===price).values[groups[kind][0]];
    assert.ok(m[3].includes((cell.returnPct>0?'+':'')+cell.returnPct.toFixed(1)+'%'));
   }
  }
 }
});
test('committed edits move the existing input nodes and relabel without changing data or indexes',()=>{
 const edited=targets.map(t=>({...t})),make=t=>{const label={textContent:t.name},button={setAttribute:(key,value)=>button[key]=value};return {dataset:{targetId:t.id},label,querySelector:sel=>sel==='strong'?label:button};};
 const nodes=edited.map(make),list={children:[...nodes],querySelectorAll:()=>list.children,insertBefore:(el,before)=>{list.children.splice(list.children.indexOf(el),1);list.children.splice(before?list.children.indexOf(before):list.children.length,0,el);}};
 const root={querySelector:()=>list};
 const before=JSON.stringify(edited);
 syncScenarioTargetOrder(root,edited);
 assert.deepEqual(list.children.map(n=>n.dataset.targetId),['stop','extra4','tp1','tp2','extra3']);
 assert.deepEqual(list.children.map(n=>n.label.textContent),['Stop','TP1','TP2','TP3','TP4']);
 assert.equal(list.children[1],nodes[4]);assert.equal(JSON.stringify(edited),before);
 edited[4].price='149';syncScenarioTargetOrder(root,edited);
 assert.deepEqual(list.children.map(n=>n.dataset.targetId),['stop','tp1','tp2','extra4','extra3']);
 assert.deepEqual(list.children.map(n=>n.label.textContent),['Stop','TP1','TP2','TP3','TP4']);
});

test('NVDA 125 put renders decreasing prices in both editor views and daily, expiry and intraday matrices',()=>{
 const contract={ticker:'NVDA',optionType:'Put',strike:125,expiry:'2026-12-11'};
 const putTargets=[{id:'stop',name:'Stop',price:'132'},{id:'tp1',name:'TP1',price:'120'},{id:'tp2',name:'TP2',price:'125'},{id:'extra',name:'TP3',price:'127.3'},{id:'blank',name:'TP4',price:''}];
 const preview={...emptyPreview('2026-12-08'),spot:'130',ivPct:'50',bid:'2',ask:'2.2',dates:['2026-12-08','2026-12-11'],targets:putTargets};
 for(const changed of [false,true]){
  if(changed)putTargets[0].price='131';
  if(changed)putTargets[1].price='128';
  const expected=changed?[128,127.3,125]:[127.3,125,120];
  for(const position of [false,true]){
   const rows=targetRows(scenarioTargetRowsMarkup(putTargets,{position,optionType:'Put'}));
   assert.deepEqual(rows.map(r=>r[1]),['Stop','TP1','TP2','TP3','TP4']);
   assert.deepEqual(rows.slice(1,4).map(r=>Number(r[2])),expected);
   assert.equal(rows[4][0],'blank');
  }
  for(const asOf of ['2026-12-08T15:00:00Z','2026-12-11T15:00:00Z']){
   const result=projectOptionReturns({contract,preview,qty:2,entryPremium:2.2,asOf,includeExpiryDay:true});
   assert.equal(result.valid,true);
   const groups=scenarioProjectionGroups(result,contract);
   for(const kind of ['daily','expiry','intraday']){
    if(!groups[kind].length)continue;
    const markup=scenarioMatrixMarkup(result,contract,groups[kind],kind);
    const found=[...markup.matchAll(/<tr><th>(TP\d+)<small>([^<]+)<\/small><\/th>(.*?)<\/tr>/g)];
    assert.deepEqual(found.map(m=>m[1]),['TP1','TP2','TP3','TP4']);
    assert.deepEqual(found.slice(0,3).map(m=>Number(m[2].replace(/[^0-9.]/g,''))),expected);
    assert.equal(found[3][2],'Set target price');
    for(const m of found.slice(0,3)){
     const price=Number(m[2].replace(/[^0-9.]/g,'')),cell=result.rows.find(r=>r.spotPrice===price).values[groups[kind][0]];
     assert.ok(m[3].includes((cell.returnPct>0?'+':'')+cell.returnPct.toFixed(1)+'%'));
    }
   }
  }
 }
});
test('commit put target edits moves original input nodes in descending order',()=>{
 const t=[{id:'stop',name:'Stop',price:'132'},{id:'tp1',name:'TP1',price:'120'},{id:'tp2',name:'TP2',price:'125'},{id:'extra',name:'TP3',price:'127.3'},{id:'blank',name:'TP4',price:''}];
 const nodes=t.map(x=>{const label={textContent:x.name};return {dataset:{targetId:x.id},label,querySelector:sel=>sel==='strong'?label:null};});
 const list={children:[...nodes],querySelectorAll:()=>list.children,insertBefore:(el,before)=>{list.children.splice(list.children.indexOf(el),1);list.children.splice(before?list.children.indexOf(before):list.children.length,0,el);}};
 const root={querySelector:()=>list};
 syncScenarioTargetOrder(root,t,'Put');
 assert.deepEqual(list.children.map(n=>n.dataset.targetId),['stop','extra','tp2','tp1','blank']);
 assert.equal(list.children[1],nodes[3]);
 t[1].price='128';syncScenarioTargetOrder(root,t,'Put');
 assert.deepEqual(list.children.map(n=>n.dataset.targetId),['stop','tp1','extra','tp2','blank']);
 assert.deepEqual(list.children.map(n=>n.label.textContent),['Stop','TP1','TP2','TP3','TP4']);
});
test('the actual editor and change handlers pass the selected contract side into both ordering paths',()=>{
 const source=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
 for(const expected of ["scenarioTargetRowsMarkup(p.targets,{optionType:idea.optionType})","scenarioTargetRowsMarkup(targets,{position:true,editable,optionType:contract?.optionType||p.optionType})","sortScenarioRows(result.rows,contract.optionType)","syncScenarioTargetOrder(root,session.working.targets,ctx.x.position.optionType)","syncScenarioTargetOrder($('optionPreview'),p.targets,idea.optionType)"])assert.ok(source.includes(expected),expected);
});
