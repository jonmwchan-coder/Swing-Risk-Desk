import {MAX_PLAN_IDEAS} from './planner.mjs';
import {normalizePlannerDrafts} from './planner-storage.mjs';
import {isEmptyPlannerPlaceholder} from './planner-workflows.mjs';

export function plannerBoard(value){
 const accounts=normalizePlannerDrafts(value?.accounts),savedIdeas=normalizePlannerDrafts(value?.savedIdeas,Infinity);
 for(const id of Object.keys(accounts)){
  accounts[id]=accounts[id].filter(idea=>!isEmptyPlannerPlaceholder(idea));
  if(!accounts[id].length)delete accounts[id];
 }
 return {accounts,savedIdeas};
}
// JSONB object order is not meaningful. Keep idea array order for sizing, but
// compare individual IDs. Quote refresh, auto sizing and fee calculations are
// device-derived, not edits to the owner's plan.
const ordered=v=>Array.isArray(v)?v.map(ordered):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,ordered(v[k])])):v;
const same=(a,b)=>JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
const planIntent=idea=>{
 if(!idea)return idea;
 const v={...idea};
 for(const k of ['marketMid','contractSymbol','quoteStatus','quoteMessage','modeledPremium'])delete v[k];
 if(!v.priceManual)delete v.price;
 if(v.autoQty===true)delete v.qty;
 if(!v.feeManual)delete v.fee;
 if(!v.stressCustom)delete v.stress;
 if(v.preview){
  v.preview={...v.preview};
  const manual=v.preview.quoteSource==='Manual override';
  for(const k of manual?['quoteAt','ivAt']:['spot','bid','ask','quoteAt','ivAt','quoteSource'])delete v.preview[k];
  // Recovered bands/confidence are device-derived quote data, never plan intent.
  for(const k of ['ivLowPct','ivHighPct','ivConfidence'])delete v.preview[k];
  if(!v.preview.ivManual)delete v.preview.ivPct;
 }
 return v;
};
const eq=(a,b)=>same(a&&{group:a.group,idea:planIntent(a.idea)},b&&{group:b.group,idea:planIntent(b.idea)});
const groups=['accounts','savedIdeas'];
function ideasById(board,portfolio){
 const ideas=new Map();
 for(const group of groups){
  for(const idea of board[group][portfolio]||[]){
   if(ideas.has(idea.id))throw Error('Planner board contains a duplicated idea.');
   ideas.set(idea.id,{group,idea});
  }
 }
 return ideas;
}
const portfolios=(...boards)=>new Set(boards.flatMap(board=>groups.flatMap(g=>Object.keys(board[g]))));
export function mergePlannerBoards(base,local,remote){
 const merged={accounts:Object.create(null),savedIdeas:Object.create(null)};
 for(const portfolio of portfolios(base,remote,local)){
  const before=ideasById(base,portfolio),mine=ideasById(local,portfolio),theirs=ideasById(remote,portfolio);
  for(const id of new Set([...theirs.keys(),...mine.keys(),...before.keys()])){
   const prior=before.get(id),here=mine.get(id),there=theirs.get(id);
   const chosen=eq(here,there)||eq(prior,there)?here:eq(prior,here)?there:null;
   if(chosen===null)throw Error('Same idea edited on both devices. Both copies were kept · use Sync now after resolving.');
   if(chosen)(merged[chosen.group][portfolio]??=[]).push(chosen.idea);
  }
  if((merged.accounts[portfolio]?.length||0)>MAX_PLAN_IDEAS)throw Error('Too many active ideas to combine. Save an idea for later on this device.');
 }
 return merged;
}
// Only send affected IDs. Existing ideas send just changed top-level fields;
// creation, deletion and parking/restoring are explicit identity operations.
export function plannerChanges(base,next){
 const changes=[];
 for(const portfolio of portfolios(base,next)){
  const before=ideasById(base,portfolio),after=ideasById(next,portfolio);
  for(const id of new Set([...before.keys(),...after.keys()])){
   const a=before.get(id),b=after.get(id);
   if(eq(a,b))continue;
   if(!b){changes.push({portfolio,id,group:null});continue;}
   if(!a||a.group!==b.group){changes.push({portfolio,id,group:b.group,idea:b.idea});continue;}
   const x=planIntent(a.idea),y=planIntent(b.idea),set={},unset=[];
   for(const key of new Set([...Object.keys(x),...Object.keys(y)])){
    if(same(x[key],y[key]))continue;
    if(Object.hasOwn(b.idea,key))set[key]=b.idea[key];else unset.push(key);
   }
   // Switching away from manual input should also clear its cached value.
   changes.push({portfolio,id,group:b.group,set,unset});
  }
 }
 return changes;
}
// Server events contain after-images of affected ideas, not a whole board.
// A local delta can also be applied here to construct the acknowledged base.
export function applyPlannerChanges(board,changes){
 const next=structuredClone(board);
 for(const c of changes){
  const existing=ideasById(next,c.portfolio).get(c.id);
  if(!c.idea&&c.group&&(!existing||existing.group!==c.group))throw Error('Planner change history incomplete');
  const idea=c.group?(c.idea??{...existing.idea,...c.set}):null;
  if(idea)for(const key of c.unset||[])delete idea[key];
  for(const group of groups){
   const list=next[group][c.portfolio]||[],idx=list.findIndex(x=>x.id===c.id);
   if(idx>=0){
    if(group===c.group){list[idx]=idea;continue;}
    list.splice(idx,1);
   }
   if(group===c.group)list.push(idea);
   if(list.length)next[group][c.portfolio]=list;else delete next[group][c.portfolio];
  }
 }
 return plannerBoard(next);
}
const dirty=(base,mine)=>plannerChanges(base,mine).length>0;
export function createPlannerSync({access,readLocal,writeLocal,status,debounceMs=650,setTimer=setTimeout,clearTimer=clearTimeout}){
 let task=null,timer=null,connected=null,stop=null,events=[],refresh=false,queued=false,paused=false,started=false;
 const cancelTimer=()=>{if(timer!==null)clearTimer(timer);timer=null;};
 const owned=(local,session)=>local&&(!local.sync?.owner||local.sync.owner===session.owner);
 async function sync(session){
  if(!session?.current())return false;
  let full=refresh;refresh=false;
  let pending=events;events=[];
  for(let attempt=0;attempt<2;attempt++){
   const first=readLocal();
   if(!owned(first,session)){status('Idea sync paused · this board belongs to another sign-in');paused=true;return false;}
   let revision=Number(first.sync?.revision||0),theirs=plannerBoard(first.sync?.base);
   // A missing baseline, an explicit refresh, or a missed event requires a
   // snapshot. Otherwise the cached acknowledged base plus ordered deltas suffices.
   if(!first.sync||full){
    const row=await session.read();
    if(!session.current())return false;
    if(!row&&revision)throw Error('Cloud board missing. The local copy was kept.');
    revision=Number(row?.revision||0);theirs=plannerBoard(row?.board);
   }
   for(const e of pending.sort((a,b)=>a.revision-b.revision)){
    if(e.revision<=revision)continue;
    if(e.revision!==revision+1||!Array.isArray(e.changes)){full=true;break;}
    theirs=applyPlannerChanges(theirs,e.changes);revision=e.revision;
   }
   if(full&&pending.some(e=>e.revision>revision)){pending=[];continue;}
   if(!session.current())return false;
   const local=readLocal();
   if(!owned(local,session))return false;
   if(Number(local.sync?.revision||0)>revision){full=true;pending=[];continue;}
   const mine=plannerBoard(local.board),base=plannerBoard(local.sync?.base);
   const merged=mergePlannerBoards(base,mine,theirs);
   const changes=plannerChanges(theirs,merged);
   let acknowledged=theirs;
   if(changes.length){
    const result=await session.patch(revision,changes);
    if(!session.current())return false;
    if(!result?.ok){full=true;pending=[];continue;}
    revision=Number(result.revision);
    acknowledged=applyPlannerChanges(theirs,changes);
   }
   const latest=readLocal();
   if(!owned(latest,session)||Number(latest.sync?.revision||0)>revision)return false;
   const latestMine=plannerBoard(latest.board);
   // Preserve edits made while the request was in flight.
   const keep=mergePlannerBoards(mine,latestMine,merged);
   const changed=dirty(latestMine,keep);
   if(changed||latest.sync?.revision!==revision||dirty(plannerBoard(latest.sync?.base),acknowledged)||!latest.sync){
    if(!writeLocal(keep,{owner:session.owner,revision,base:acknowledged},changed))throw Error('Cloud board is safe, but this browser could not save it.');
   }
   started=true;
   if(dirty(acknowledged,keep)){queued=true;}
   status(revision?'Ideas synced across devices':'No cloud ideas yet · waiting for a device with ideas');
   return true;
  }
  throw Error('Idea sync paused after a revision conflict · local ideas kept; use Sync now');
 }
 function run(){
  if(task){queued=true;return task;}
  const session=access();if(!session||paused)return Promise.resolve(false);
  task=sync(session).catch(error=>{if(session.current()){paused=true;status(error?.message||'Idea sync paused · local ideas kept; use Sync now');}return false;})
   .finally(()=>{task=null;if(queued&&!paused){queued=false;schedule();}});
  return task;
 }
 function schedule(){
  cancelTimer();
  timer=setTimer(()=>{timer=null;void run();},debounceMs);
  timer?.unref?.();
 }
 function connect(){
  const session=access();
  const key=session?.key??session?.owner??null;
  if(connected===key)return;
  stop?.();stop=null;cancelTimer();events=[];queued=false;paused=false;started=false;connected=key;
  if(!session){status('');return;}
  // Initial read on subscription, and once on real reconnect. No timed polling.
  if(session.subscribe){
   stop=session.subscribe(e=>{
    if(!session.current())return;
    events.push(e);if(events.length>100){events=[];refresh=true;}
    if(!paused)void run();
   },state=>{
    if(!session.current())return;
    if(state==='SUBSCRIBED'){refresh=true;paused=false;void run();}
    else if(!started&&!task&&!paused){refresh=true;void run();}
   });
  }else{refresh=true;void run();}
 }
 return {
  connect,
  changed(){
   if(!access()||paused)return;
   const local=readLocal();
   if(!local||!dirty(plannerBoard(local.sync?.base),plannerBoard(local.board)))return;
   if(!started)refresh=true;
   schedule();
  },
  // Explicit retry/reconnect only. No unbounded retry timer.
  check(){connect();paused=false;refresh=true;cancelTimer();return run();},
  disconnect(){stop?.();stop=null;connected=null;cancelTimer();events=[];queued=false;paused=true;}
 };
}
