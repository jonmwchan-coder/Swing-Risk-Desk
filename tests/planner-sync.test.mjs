import assert from 'node:assert/strict';
import test from 'node:test';
import {createPlannerSync,mergePlannerBoards,plannerBoard} from '../lib/planner-sync.mjs';
import {draftContractKey} from '../lib/planner-contract.mjs';

const idea={id:'one',ticker:'TSLA',expiry:'2099-12-31',strike:'390',optionType:'Call',qty:'1',price:'5.20'};
const flagged={...idea,activeBid:{contractKey:draftContractKey(idea),premium:5.20,quantity:1}};
const board=(active=[],saved=[])=>plannerBoard({accounts:{joint:active},savedIdeas:{joint:saved}});
const empty=board();
function cloud(){
 let entry=null;
 return {get entry(){return entry},access:()=>({
  owner:'same-user',current:()=>true,read:async()=>structuredClone(entry),
  write:async(expected,data)=>{
   assert.equal(expected,entry?.revision||0);
   entry={revision:expected+1,board:structuredClone(data)};
   return entry.revision;
  }
 })};
}
function device(server,initial=empty){
 let record={board:initial,sync:null},message='';
 const controller=createPlannerSync({access:server.access,readLocal:()=>record,
  writeLocal(board,sync){record={board,sync};return true;},status(value){message=value;}});
 return {check:controller.check,get record(){return record},get message(){return message},edit(board){record={...record,board};}};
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
