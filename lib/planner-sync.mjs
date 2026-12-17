import {MAX_PLAN_IDEAS} from './planner.mjs';
import {normalizePlannerDrafts} from './planner-storage.mjs';
import {isEmptyPlannerPlaceholder} from './planner-workflows.mjs';

export function plannerBoard(value){
 if(!value)return {accounts:{},savedIdeas:{}};
 const accounts=normalizePlannerDrafts(value.accounts),savedIdeas=normalizePlannerDrafts(value.savedIdeas,Infinity);
 for(const id of Object.keys(accounts)){
  accounts[id]=accounts[id].filter(idea=>!isEmptyPlannerPlaceholder(idea));
  if(!accounts[id].length)delete accounts[id];
 }
 return {accounts,savedIdeas};
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function ideasById(board,portfolio){
 const ideas=new Map();
 for(const group of ['accounts','savedIdeas']){
  for(const idea of board[group][portfolio]||[]){
   if(ideas.has(idea.id))throw Error('Planner board contains a duplicated idea.');
   ideas.set(idea.id,{group,idea});
  }
 }
 return ideas;
}

// Treat parking and restoring as moves of the same idea. The last shared board
// lets a deletion propagate without resurrecting it from another device.
export function mergePlannerBoards(base,local,remote){
 const merged={accounts:Object.create(null),savedIdeas:Object.create(null)};
 const portfolios=new Set([base,remote,local].flatMap(board=>[...Object.keys(board.accounts),...Object.keys(board.savedIdeas)]));
 for(const portfolio of portfolios){
  const before=ideasById(base,portfolio),mine=ideasById(local,portfolio),theirs=ideasById(remote,portfolio);
  for(const id of new Set([...theirs.keys(),...mine.keys(),...before.keys()])){
   const prior=before.get(id),here=mine.get(id),there=theirs.get(id);
   const chosen=same(here,there)||same(prior,there)?here:same(prior,here)?there:null;
   if(chosen===null)throw Error('Same idea edited on both devices. Both copies were kept.');
   if(chosen)(merged[chosen.group][portfolio]??=[]).push(chosen.idea);
  }
  if((merged.accounts[portfolio]?.length||0)>MAX_PLAN_IDEAS)throw Error('Too many active ideas to combine. Save an idea for later on this device.');
 }
 return merged;
}

export function createPlannerSync({access,readLocal,writeLocal,status}){
 let task=null;
 async function sync(){
  const session=access();
  if(!session){status('');return false;}
  const initial=readLocal();
  if(!initial)return false;
  if(initial.sync&&initial.sync.owner!==session.owner){
   status('Idea sync paused · this board belongs to another sign-in');
   return false;
  }
  const remote=await session.read();
  if(!session.current())return false;
  const local=readLocal();
  if(!local||local.sync?.owner&&local.sync.owner!==session.owner)return false;
  if(remote&&local.sync?.revision>Number(remote.revision))return false;
  const mine=plannerBoard(local.board),theirs=plannerBoard(remote?.board),base=plannerBoard(local.sync?.base);
  if(!remote){
   if(local.sync?.revision)throw Error('Cloud board missing. The local copy was kept.');
   // A newly signed-in, empty iPad must not establish an empty cloud board.
   if(!Object.keys(mine.accounts).length&&!Object.keys(mine.savedIdeas).length){
    status('No cloud ideas yet · waiting for a device with ideas');
    return true;
   }
  }
  const merged=mergePlannerBoards(base,mine,theirs);
  let revision=Number(remote?.revision||0);
  if(!remote||!same(merged,theirs))revision=await session.write(revision,merged);
  if(!session.current())return false;
  const latest=readLocal();
  if(!latest||(latest.sync&&(latest.sync.owner!==session.owner||latest.sync.revision>revision)))return false;
  if(!same(plannerBoard(latest.board),mine)){
   // Another edit arrived during the request. Leave it intact. Use the local
   // snapshot actually uploaded as the comparison base for the next attempt.
   if(revision!==Number(remote?.revision||0))writeLocal(latest.board,{owner:session.owner,revision,base:mine},false);
   return false;
  }
  const changed=!same(mine,merged);
  if(changed||local.sync?.revision!==revision||!same(local.sync?.base,merged)){
   if(!writeLocal(merged,{owner:session.owner,revision,base:merged},changed))throw Error('Cloud board is safe, but this browser could not save it.');
  }
  status('Ideas synced across devices');
  return true;
 }
 return {
  check(){
   if(task)return task;
   task=sync().catch(error=>{
    if(error?.code==='40001')status('Another device saved ideas · retrying sync');
    else status(error instanceof Error?error.message:'Idea sync unavailable · local ideas kept');
    return false;
   }).finally(()=>{task=null;});
   return task;
  }
 };
}
