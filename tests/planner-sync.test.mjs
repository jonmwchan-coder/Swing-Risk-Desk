import assert from 'node:assert/strict';
import test from 'node:test';
import {createPlannerSync,mergePlannerBoards,plannerBoard,plannerChanges,applyPlannerChanges} from '../lib/planner-sync.mjs';
import {draftContractKey} from '../lib/planner-contract.mjs';

const idea={id:'one',ticker:'TSLA',expiry:'2099-12-31',strike:'390',optionType:'Call',qty:'1',price:'5.20'};
const flagged={...idea,activeBid:{contractKey:draftContractKey(idea),premium:5.20,quantity:1}};
const board=(active=[],saved=[])=>plannerBoard({accounts:{joint:active},savedIdeas:{joint:saved}});
const empty=board();
function cloud(){
 let entry=null,reads=0,writes=0;
 const listeners=new Set();
 return {get entry(){return entry},get reads(){return reads},get writes(){return writes},listeners,access:()=>({
  owner:'same-user',current:()=>true,read:async()=>{reads++;return structuredClone(entry);},
  patch:async(expected,changes)=>{
   writes++;
   if(expected!==(entry?.revision||0))return {ok:false,revision:entry?.revision||0};
   entry={revision:expected+1,board:applyPlannerChanges(entry?.board||empty,changes)};
   return {ok:true,revision:entry.revision};
  },
  subscribe(onChange){listeners.add(onChange);return ()=>listeners.delete(onChange);}

 })};
}
function device(server,initial=empty){
 let record={board:initial,sync:null},message='';
 const controller=createPlannerSync({access:server.access,readLocal:()=>record,
  writeLocal(board,sync){record={board,sync};return true;},status(value){message=value;}});
 return {check:controller.check,controller,get record(){return record},get message(){return message},edit(board){record={...record,board};}};
}

test('an empty iPad waits for the desktop, then receives active bids and saved ideas',async()=>{
 const server=cloud(),desktop=device(server,board([flagged],[{...idea,id:'saved'}])),ipad=device(server);
 await ipad.check();
 assert.equal(server.entry,null);
 assert.equal(await desktop.check(),true);
 assert.equal(await ipad.check(),true);
 assert.equal(ipad.record.board.accounts.joint[0].activeBid.premium,5.20);
 assert.equal(ipad.record.board.accounts.joint[0].activeBid.quantity,1);
 assert.equal(ipad.record.board.savedIdeas.joint[0].id,'saved');
 assert.equal(server.entry.revision,1);
});

test('park, restore and delete propagate without reviving an earlier copy',async()=>{
 const server=cloud(),desktop=device(server,board([idea])),ipad=device(server);
 await desktop.check();await ipad.check();
 ipad.edit(board([],[idea]));
 await ipad.check();await desktop.check();
 assert.equal(desktop.record.board.accounts.joint,undefined);
 assert.equal(desktop.record.board.savedIdeas.joint[0].id,'one');
 desktop.edit(board([idea]));
 await desktop.check();await ipad.check();
 assert.equal(ipad.record.board.savedIdeas.joint,undefined);
 assert.equal(ipad.record.board.accounts.joint[0].id,'one');
 ipad.edit(empty);
 await ipad.check();await desktop.check();
 assert.deepEqual(plannerBoard(desktop.record.board),empty);
});

test('independent edits merge, and concurrent edits to one idea preserve both local and cloud versions',async()=>{
 const server=cloud(),desktop=device(server,board([idea])),ipad=device(server);
 await desktop.check();await ipad.check();
 desktop.edit(board([idea,{...idea,id:'desktop'}]));
 ipad.edit(board([flagged]));
 await desktop.check();await ipad.check();
 assert.equal(server.entry.board.accounts.joint.length,2);
 assert.equal(server.entry.board.accounts.joint[0].activeBid.premium,5.20);
 await desktop.check();
 desktop.edit(board([{...flagged,name:'Desktop change'},{...idea,id:'desktop'}]));
 ipad.edit(board([{...flagged,name:'iPad change'},{...idea,id:'desktop'}]));
 await desktop.check();
 assert.equal(await ipad.check(),false);
 assert.equal(ipad.record.board.accounts.joint[0].name,'iPad change');
 assert.equal(server.entry.board.accounts.joint[0].name,'Desktop change');
});

test('never truncates a merged portfolio above the active idea limit',()=>{
 const many=prefix=>Array.from({length:5},(_,i)=>({...idea,id:prefix+i}));
 assert.throws(()=>mergePlannerBoards(empty,board(many('local')),board(many('remote'))),/Too many active ideas/);
});

test('a single name change emits only that field and ignores auto quote/sizing churn',()=>{
 const base=board([{...idea,priceManual:false,autoQty:true,feeManual:false}]);
 const next=board([{...idea,name:'new thesis',priceManual:false,autoQty:true,qty:'6',marketMid:'5.00',price:'4.99',fee:'4'}]);
 const changes=plannerChanges(base,next);
 assert.deepEqual(changes,[{portfolio:'joint',id:'one',group:'accounts',set:{name:'new thesis'},unset:[]}]);
 assert.equal(applyPlannerChanges(base,changes).accounts.joint[0].name,'new thesis');
 assert.equal(plannerChanges(base,board([{...idea,priceManual:false,autoQty:true,qty:'2',price:'9',marketMid:'9',fee:'2'}])).length,0);
});

test('automatic recovered IV ranges and confidence never create planner writes',()=>{
 const base=board([{...idea,priceManual:false,preview:{ivPct:'45',ivLowPct:'35',ivHighPct:'55',ivConfidence:'low'}}]);
 const next=board([{...idea,priceManual:false,preview:{ivPct:'42',ivLowPct:'32',ivHighPct:'52',ivConfidence:'low'}}]);
 assert.equal(plannerChanges(base,next).length,0);
 const manual=board([{...idea,priceManual:false,preview:{ivManual:true,ivPct:'50'}}]);
 assert.ok(plannerChanges(base,manual).length>0);
});

test('idle and quote-only changes generate zero reads and writes; local edits patch without a full snapshot',async()=>{
 const server=cloud(),desk=device(server,board([flagged]));
 await desk.check();
 const reads=server.reads,writes=server.writes;
 desk.controller.changed();
 await new Promise(r=>setTimeout(r,750));
 assert.equal(server.reads,reads);assert.equal(server.writes,writes);
 desk.edit(board([{...flagged,name:'edit'}]));desk.controller.changed();
 await new Promise(r=>setTimeout(r,750));
 assert.equal(server.reads,reads);assert.equal(server.writes,writes+1);
 assert.equal(server.entry.board.accounts.joint[0].name,'edit');
 desk.controller.disconnect();
});

test('one realtime delta updates another device without a full board request or echo write',async()=>{
 const server=cloud(),desktop=device(server,board([flagged])),ipad=device(server);
 await desktop.check();await ipad.check();
 const reads=server.reads,writes=server.writes;
 const changed=board([{...flagged,name:'remote edit'}]);
 desktop.edit(changed);desktop.controller.changed();
 await new Promise(r=>setTimeout(r,750));
 for(const listener of server.listeners)listener({revision:server.entry.revision,changes:[{portfolio:'joint',id:'one',group:'accounts',idea:server.entry.board.accounts.joint[0]}]});
 await new Promise(r=>setTimeout(r,50));
 assert.equal(ipad.record.board.accounts.joint[0].name,'remote edit');
 assert.equal(server.reads,reads);assert.equal(server.writes,writes+1);
 desktop.controller.disconnect();ipad.controller.disconnect();
});

test('a repeated CAS conflict stops after two attempts and retains local changes',async()=>{
 let reads=0,patches=0,message='',record={board:board([flagged]),sync:{owner:'same-user',revision:1,base:board([idea])}};
 const controller=createPlannerSync({access:()=>({owner:'same-user',current:()=>true,
  read:async()=>{reads++;return {revision:1,board:board([idea])};},
  patch:async()=>{patches++;return {ok:false,revision:2};},subscribe:()=>()=>{}
 }),readLocal:()=>record,writeLocal:(b,s)=>{record={board:b,sync:s};return true;},status:m=>{message=m;}});
 assert.equal(await controller.check(),false);
 assert.equal(patches,2);assert.equal(reads,2);
 controller.changed();await new Promise(r=>setTimeout(r,750));
 assert.equal(patches,2);assert.equal(reads,2);
 assert.match(message,/paused/);assert.equal(record.board.accounts.joint[0].activeBid.premium,5.2);
 controller.disconnect();
});

test('a missed realtime revision is recovered by one fresh snapshot without echoing a write',async()=>{
 const server=cloud(),desktop=device(server,board([flagged])),ipad=device(server);
 await desktop.check();await ipad.check();
 desktop.edit(board([{...flagged,name:'first'}]));await desktop.check();
 desktop.edit(board([{...flagged,name:'second'}]));await desktop.check();
 const reads=server.reads,writes=server.writes;
 for(const listener of server.listeners)listener({revision:server.entry.revision,changes:[{portfolio:'joint',id:'one',group:'accounts',idea:server.entry.board.accounts.joint[0]}]});
 await new Promise(r=>setTimeout(r,50));
 assert.equal(server.reads,reads+1);assert.equal(server.writes,writes);
 assert.equal(ipad.record.board.accounts.joint[0].name,'second');
 desktop.controller.disconnect();ipad.controller.disconnect();
});
