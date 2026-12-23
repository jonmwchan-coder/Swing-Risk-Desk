/* Private, additive-first Supabase sync. A stale browser must not remove an executed sale. */
import {mergeFullBackup,backupSnapshot,normalizeLedger} from './ledger.mjs';
import {isIntraday,mergeIntradaySessions} from './intraday.mjs';
import {createSyncGate} from './sync-gate.mjs';

const MARKER='swing-risk-desk:cloud-marker:v1';
const AUTH_MODULE='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.10/+esm';
const ACCOUNT_FIELDS=['portfolioType','perTradeRiskPct','fixedPerTradeRiskPct','dailyGoalPct','name','brokerAccountId','equityCad','equityCheckpoints','equityPnlAtCheckpointCad','riskPct','window','stressPct','roundStep','mode','fx','fxSource','fxDate','ideaCapCad','ideaCapMode','buyFeePerContractUsd','sellFeePerContractUsd'];
const copy=x=>structuredClone(x);
// Postgres jsonb may reorder object keys; key order alone is not a ledger edit.
const stableJson=value=>JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const equal=(a,b)=>stableJson(a)===stableJson(b);
const accountSettings=s=>Object.fromEntries((s.accounts||[]).map(a=>[a.id,Object.fromEntries(ACCOUNT_FIELDS.map(k=>[k,copy(a[k]??null)]))]));
// Exclude device-only version/backup metadata when asking whether a cloud write is necessary.
const ledgerCore=s=>Object.fromEntries(['accounts','positions','adjustments','customClosed','brokerInbox','importLog','conflicts','archive'].map(k=>[k,s[k]||[]]));
const sameLedger=(a,b)=>equal(ledgerCore(a),ledgerCore(b));

/**
 * Cloud is the base. Merge locally added executions/notes by stable IDs
 * regardless of the browser's stale local revision or cloud marker.
 * Omitted transactions are NOT evidence of an intentional deletion; only
 * explicit archived corrections may remove them.
 */
export function reconcileForCloud(remoteState,localState,baseAccountSettings=null){
 const cloud=normalizeLedger(remoteState),local=normalizeLedger(localState);
 const incoming=copy(local),settingsConflicts=[];
 // Existing cloud account settings are protected from stale browser snapshots.
 // Legitimate local edits are reapplied below only if that field's cloud value
 // has not changed since the browser's last confirmed sync.
 for(const item of incoming.accounts){
  const current=cloud.accounts.find(a=>a.id===item.id||(item.brokerAccountId&&item.brokerAccountId===a.brokerAccountId&&isIntraday(a)===isIntraday(item)));
  if(current){const sessions=copy(item.intradaySessions||[]),lockouts=copy(item.intradayLockouts||[]);Object.assign(item,copy(current));if(sessions.length||lockouts.length)mergeIntradaySessions(item,{portfolioType:item.portfolioType,intradaySessions:sessions,intradayLockouts:lockouts},incoming.conflicts);}
 }
 const merged=mergeFullBackup(cloud,incoming);
 const next=merged.next;
 if(baseAccountSettings){
  for(const localAccount of local.accounts){
   const base=baseAccountSettings[localAccount.id];
   const remoteAccount=cloud.accounts.find(a=>a.id===localAccount.id);
   const target=next.accounts.find(a=>a.id===localAccount.id);
   if(!base||!remoteAccount||!target)continue;
   for(const key of ACCOUNT_FIELDS){
    const before=base[key]??null,localValue=localAccount[key]??null,remoteValue=remoteAccount[key]??null;
    if(equal(before,localValue)||equal(localValue,remoteValue))continue;
    if(equal(before,remoteValue))target[key]=copy(localValue);
    else settingsConflicts.push(localAccount.id+'.'+key);
   }
  }
 }
 // Keep each browser's technical revision monotonic, never use it as cloud recency.
 next.revision=Math.max(Number(cloud.revision)||0,Number(local.revision)||0);
 return {...merged,next,changed:!sameLedger(next,cloud),settingsConflicts};
}

// Only interpret known authentication errors; never render URL-supplied HTML or messages.
export function readAuthCallbackNotice(rawUrl){
 try{
  const url=new URL(rawUrl);
  const fragment=new URLSearchParams(url.hash.slice(1));
  const code=url.searchParams.get('error_code')||fragment.get('error_code');
  const failed=code||url.searchParams.get('error')||fragment.get('error');
  if(!failed)return null;
  const message=code==='signup_disabled'
   ?'Google could not find your linked account. Sign in by email first, then link Google from your existing account.'
   :'Sign-in or account linking did not complete. Your existing data is unchanged. Try again or use email.';
  for(const key of ['error','error_code','error_description'])url.searchParams.delete(key);
  if(fragment.has('error')||fragment.has('error_code'))url.hash='';
  return {message,cleanUrl:url.pathname+url.search+url.hash};
 }catch{return null;}
}
// Display-only comparison for an already server-verified, owner-scoped account.
// Gmail ignores dots in personal @gmail.com usernames. Do not normalize
// Workspace/custom domains, googlemail.com, plus tags, or authorization IDs.
function linkedEmailDisplayKey(value){
 const email=String(value||'').toLowerCase();
 const gmail=email.match(/^([a-z0-9.]+)@gmail\.com$/);
 if(gmail&&/[a-z0-9]/.test(gmail[1]))return gmail[1].replace(/\./g,'')+'@gmail.com';
 return email;
}
function googleIdentityState(user){
 const identities=Array.isArray(user?.identities)?user.identities:[];
 const google=identities.filter(i=>i.provider==='google');
 if(!google.length)return 'unlinked';
 const email=linkedEmailDisplayKey(user?.email);
 return email&&google.every(i=>linkedEmailDisplayKey(i.identity_data?.email||i.email)===email&&String(i.identity_data?.email_verified)==='true')?'linked':'review';
}

export function createCloudController({getState,replaceState,saveMergedLocal,downloadBackup,notify,updateStatus,clientOverride=null,authConfigOverride=null,refreshMs=60000,retryDelaysMs=[1000,4000],waitForRetry=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
 let client=null,user=null,cloudRevision=0,localRevisionAtSync=0,task=null,queued=false,loading=false,ready=false,configured=false,checking=false;
 let pollTimer=null,baseAccountSettings=null,timer=null,syncPaused=false;
 let privateOwnerId=null,googleEnabled=false,authEpoch=0,authNotice='';
 const gate=createSyncGate('desk-cloud-v2',{idleMs:60000,leaseMs:70000});
 async function backgroundRefresh(wake=false){if(!ready||!user||!gate.allow(user.id,wake?3000:refreshMs))return;try{gate.done(await syncNow(true));}catch(err){gate.done(false);status('Cloud refresh unavailable; local records kept','warning');}}
 const status=(message,tone='neutral')=>updateStatus({message,tone,user:user?.email||'',configured,ready,googleEnabled,googleIdentity:googleIdentityState(user),authNotice});
 const marker=()=>{try{return JSON.parse(globalThis.localStorage?.getItem(MARKER)||'null');}catch{return null;}};
 function mark(value){try{globalThis.localStorage?.setItem(MARKER,JSON.stringify({...value,updatedAt:new Date().toISOString()}));}catch{}}
 async function remoteRevision(){const {data,error}=await client.from('desk_snapshots').select('revision').eq('user_id',user.id).maybeSingle();if(error)throw error;if(!data||!Number.isSafeInteger(Number(data.revision)))throw Error('Cloud revision unavailable');return Number(data.revision);}
 async function remote(){const {data,error}=await client.from('desk_snapshots').select('revision,state,updated_at').eq('user_id',user.id).maybeSingle();if(error)throw error;return data;}
 async function cas(payload,expected){const {data,error}=await client.rpc('save_desk_snapshot',{p_expected_revision:expected,p_state:{...backupSnapshot(payload),syncProtocolVersion:2}});if(error)throw error;return Number(data);}
 function synced(revision,confirmedState=getState()){
  cloudRevision=revision;
  localRevisionAtSync=Number(confirmedState.revision)||0;
  baseAccountSettings=accountSettings(confirmedState);
  mark({userId:user.id,cloudRevision:revision,localRevision:localRevisionAtSync,accountSettings:baseAccountSettings});
  if(dirty())status('Unsynced changes on this device','warning');
  else status('Cloud up to date · revision '+revision,'good');
 }
 function safeExport(message){
  downloadBackup('swing-risk-desk-SAFETY-'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify(backupSnapshot(getState()),null,2));
  notify(message);
 }
 const dirty=()=>Number(getState().revision)!==localRevisionAtSync;
 // A failed save must not restart itself via a queued change, focus, or polling.
 function pauseSync(message){
  syncPaused=true;queued=false;
  clearTimeout(timer);timer=null;
  status(message+' — local records retained; use Sync now to retry','bad');
 }
 function schedulePush(){
  clearTimeout(timer);
  if(syncPaused||!ready||!user)return;
  timer=setTimeout(()=>{timer=null;void push();},1100);
 }
 function cleanupPolling(){
  if(pollTimer){clearInterval(pollTimer);pollTimer=null;}
 }
 function startPolling(){
  cleanupPolling();
  // Only check while the app is actually in use. Offline copies remain local.
  if(typeof window==='undefined')return;
  pollTimer=setInterval(()=>{
   if(syncPaused||!ready||!user||loading||task||checking||globalThis.document?.hidden||globalThis.navigator?.onLine===false)return;
   void backgroundRefresh();
  },refreshMs);
 }
 async function initialize(){
  if(!user||loading)return;
  const epoch=authEpoch,owner=user.id;
  const active=()=>epoch===authEpoch&&user?.id===owner;
  loading=true;ready=false;status('Checking private cloud history…');
  try{
   const entry=await remote();if(!active())return;
   const local=getState(),old=marker();
   const hasLocal=(local.positions?.length||0)>0||(local.adjustments?.length||0)>0||(local.brokerInbox?.length||0)>0;
   if(!entry){
    if(privateOwnerId)throw Error('Existing private ledger not found; refusing to create or upload a replacement.');
    if(hasLocal&&!confirm('This cloud account has no saved ledger yet. Upload this browser\'s accounts and trades to create the initial private cloud record?')){status('Cloud sign-in ready; initial upload declined','warning');return;}
    const revision=await cas(local,0);if(!active())return;ready=true;synced(revision);startPolling();return;
   }
   cloudRevision=Number(entry.revision);
   // Marker from this login tells us which settings the user actually edited.
   baseAccountSettings=old?.userId===user.id?(old.accountSettings||null):null;
   localRevisionAtSync=old?.userId===user.id?Number(old.localRevision)||0:0;
   if((!old||old.userId!==user.id)&&hasLocal){
    if(!confirm('This browser has separate local trades. Safely MERGE them with the existing private cloud history? A complete local safety file will download first; no executed sales will be removed.')){status('Cloud sign-in ready; local merge declined','warning');return;}
    safeExport('Local backup saved before combining browser and cloud records.');
   }
   ready=true;
   // Always reconcile actual events, even if the stale browser marker claims
   // the cloud has not changed. The old code silently overwrote November exits.
   const safe=await push(entry);
   if(!active())return;
   if(safe)startPolling();else ready=false;
  }catch(error){
   if(!active())return;
   console.error('Cloud initialization',error);
   ready=false;status('Cloud unavailable — local data retained; export backup','bad');
   notify('Cloud sync error: '+error.message);
  }finally{loading=false;}
 }
 async function push(initialEntry=null){
  if(!user||!ready||syncPaused)return false;
  if(task){queued=true;return task;}
  const epoch=authEpoch,owner=user.id;
  const active=()=>epoch===authEpoch&&user?.id===owner&&ready&&!syncPaused;
  task=(async()=>{
   for(let tries=0;tries<=retryDelaysMs.length;tries++){
    let entry;
    try{
     entry=initialEntry||await remote();
     if(!active())return false;
     initialEntry=null;
     if(!entry)throw new Error('Private cloud record disappeared; refusing to overwrite.');
     const localAtStart=copy(getState());
     const startRevision=Number(localAtStart.revision)||0;
     const merge=reconcileForCloud(entry.state,localAtStart,baseAccountSettings);
     if(!merge.changed){
      // No unique local events to upload. Adopt current cloud version, not a
      // saved browser snapshot whose revision happens to look newer.
      if(!sameLedger(localAtStart,entry.state))replaceState(merge.next);
      synced(Number(entry.revision));
      if(merge.settingsConflicts.length)notify('Concurrent portfolio setting edits need review: '+merge.settingsConflicts.join(', '));
      return true;
     }
     const merged=merge.next;
     merged.revision=Math.max(startRevision,Number(entry.state?.revision)||0)+1;
     merged.lastSavedAt=new Date().toISOString();
     status('Safely merging and saving private cloud history…');
     if(!active())return false;
     const revision=await cas(merged,Number(entry.revision));
     if(!active())return false;
     // Never discard local edits that landed while the upload was in flight.
     if(Number(getState().revision)!==startRevision){
      const late=reconcileForCloud(merged,getState(),accountSettings(localAtStart));
      if(late.changed){
       late.next.revision=Math.max(Number(late.next.revision)||0,Number(merged.revision)||0)+1;
       replaceState(late.next);queued=true;
       synced(revision,merged);
      }else{replaceState(late.next);synced(revision);}
      if(late.settingsConflicts.length)notify('Concurrent portfolio setting edits need review: '+late.settingsConflicts.join(', '));
     }else{replaceState(merged);synced(revision);}
     if(merge.report.newTransactions||merge.report.newNotes)notify('Cloud history reconciled: '+merge.report.newTransactions+' executions and '+merge.report.newNotes+' notes preserved.');
     if(merge.settingsConflicts.length)notify('Concurrent portfolio settings kept at cloud version: '+merge.settingsConflicts.join(', '));
     return true;
    }catch(error){
     if(!active())return false;
     if(error.code==='40001'||error.code==='P0001'){
      // Cloud was changed by another device between read and CAS; retry with
      // its newly fetched history rather than ever retrying stale JSON.
      if(tries===0)safeExport('Other device changed cloud history; local safety file exported before reconciliation.');
      if(tries<retryDelaysMs.length){
       status('Cloud version changed; waiting before reconciliation','warning');
       await waitForRetry(retryDelaysMs[tries]);
       if(!user||!ready||syncPaused)return false;
       continue;
      }
      pauseSync('Repeated cloud conflicts; automatic sync paused');
      return false;
     }
     pauseSync('Cloud save blocked; automatic sync paused');
     notify('Cloud sync blocked: '+error.message);
     return false;
    }
   }
   pauseSync('Repeated cloud conflicts; automatic sync paused');
   return false;
  })();
  let succeeded=false;
  try{succeeded=await task;return succeeded;}
  finally{
   task=null;
   const followUp=queued;queued=false;
   if(succeeded&&followUp&&!syncPaused)schedulePush();
  }
 }
 function changed(){
  if(syncPaused&&user){status('Automatic sync paused — local edits retained; use Sync now to retry','bad');return;}
  if(!ready||!user)return;
  status('Unsynced changes on this device','warning');
  if(task){queued=true;return;}
  schedulePush();
 }
 // Authentication changes never grant access to another user's ledger.
 function authSettings(config){
  const owner=String(config?.privateOwnerId||'').trim();
  privateOwnerId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner)?owner.toLowerCase():null;
  googleEnabled=config?.googleEnabled===true&&!!privateOwnerId;
  if((owner&&!privateOwnerId)||(config?.googleEnabled===true&&!privateOwnerId))throw Error('Private account configuration is invalid.');
 }
 function resetSession(){
  gate.release();user=null;ready=false;syncPaused=false;queued=false;clearTimeout(timer);timer=null;cleanupPolling();
 }
 // Do not call auth methods inside Supabase's auth-state callback. Verify
 // outside its lock, and discard stale asynchronous auth responses.
 async function acceptSession(current,epoch){
  if(epoch!==authEpoch)return;
  if(!current){resetSession();status('Cloud available — signed out');return;}
  if(privateOwnerId){
   if(String(current.id).toLowerCase()!==privateOwnerId){resetSession();status('This account is not authorized for this private workspace. Choose your original account.','bad');return;}
   try{
    const {data,error}=await client.auth.getUser();
    if(epoch!==authEpoch)return;
    const verified=data?.user;
    if(error||!verified||String(verified.id).toLowerCase()!==privateOwnerId||verified.is_anonymous===true||!verified.email_confirmed_at)throw Error('Account verification failed');
    current=verified;
   }catch{
    if(epoch===authEpoch){resetSession();status('Unable to verify the private account. Sign in again; local data is retained.','bad');}
    return;
   }
  }
  if(epoch!==authEpoch)return;
  if(user?.id===current.id)return;
  user=current;syncPaused=false;await initialize();
 }
 async function configure(){
  try{
   const callback=readAuthCallbackNotice(globalThis.location?.href);
   if(callback){authNotice=callback.message;try{globalThis.history?.replaceState(null,'',callback.cleanUrl);}catch{}}
   if(clientOverride){client=clientOverride;authSettings(authConfigOverride);}
   else{
    const response=await fetch('/api/cloud-config',{cache:'no-store'});
    if(!response.ok){status('Cloud not configured on Vercel','warning');return;}
    const config=await response.json();
    if(!config.url||!config.anonKey)throw new Error('Cloud configuration is incomplete');
    authSettings(config);
    const {createClient}=await import(AUTH_MODULE);
    // Keep legacy email flow until the private Google rollout is enabled.
    // PKCE preserves the existing storage namespace and avoids tokens in URL fragments.
    client=createClient(config.url,config.anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,flowType:googleEnabled?'pkce':'implicit'}});
   }
   configured=true;status('Cloud available — sign in to enable sync');
   client.auth.onAuthStateChange((_event,session)=>{
    const current=session?.user;
    if(current&&user?.id===current.id)return;
    const epoch=++authEpoch;resetSession();
    if(!current){status('Cloud available — signed out');return;}
    status('Verifying private account…');
    setTimeout(()=>void acceptSession(current,epoch),0);
   });
   const {data,error}=await client.auth.getSession();
   if(error)throw error;
   if(data?.session?.user&&user?.id!==data.session.user.id){
    const epoch=++authEpoch;resetSession();
    await acceptSession(data.session.user,epoch);
   }
   if(typeof window!=='undefined'){
    window.addEventListener('focus',()=>{gate.touch();void backgroundRefresh(true);});
    window.addEventListener('online',()=>{gate.touch();void backgroundRefresh(true);});
    globalThis.document?.addEventListener?.('visibilitychange',()=>{if(!document.hidden){gate.touch();void backgroundRefresh(true);}});
    for(const event of ['pointerdown','keydown'])globalThis.document?.addEventListener?.(event,()=>{gate.touch();void backgroundRefresh();},{passive:true});
   }
  }catch(error){console.warn('Cloud not active',error);resetSession();status('Cloud unavailable — local backups still work','warning');}
 }
 function redirectUrl(){
  // Only redirect to this application's canonical root, never a query-provided URL.
  return location.origin+'/';
 }
 async function signIn(email){
  if(!client||!configured)throw new Error('Cloud not configured. Connect Supabase in Vercel first.');
  if(user)throw Error('Sign out before changing authentication method.');
  if(!/^\S+@\S+\.\S+$/.test(email))throw new Error('Enter a valid email address.');
  authNotice='';
  const {error}=await client.auth.signInWithOtp({email,options:{emailRedirectTo:redirectUrl(),shouldCreateUser:false}});
  if(error)throw error;
  status(googleEnabled?'Sign-in link sent. Open it in this same browser and device.':'Sign-in link sent. Open email to authorize cloud sync.');
 }
 async function signInGoogle(){
  if(!client||!configured||!googleEnabled||!privateOwnerId)throw Error('Google sign-in is not enabled for this workspace yet.');
  if(user)throw Error('Sign out before changing authentication method.');
  authNotice='';
  const {error}=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:redirectUrl(),scopes:'openid email profile',queryParams:{prompt:'select_account'}}});
  if(error)throw error;
 }
 async function linkGoogle(){
  if(!client||!configured||!googleEnabled||!privateOwnerId||!user||user.id!==privateOwnerId||!ready)throw Error('Sign in to your original account by email and synchronize before linking Google.');
  const epoch=authEpoch,owner=user.id;
  const {data,error}=await client.auth.getUser();
  const verified=data?.user;
  if(error||epoch!==authEpoch||user?.id!==owner||verified?.id!==owner||!verified.email_confirmed_at||verified.is_anonymous===true||!verified.email)throw Error('Unable to verify the existing account. Sign in again using email.');
  if(googleIdentityState(verified)!=='unlinked')throw Error('A Google identity is already attached. Review it before making changes.');
  if(!await flush()||epoch!==authEpoch||user?.id!==owner||!ready)throw Error('Cloud changes are not confirmed. Sync and export a backup before linking.');
  authNotice='';
  const {error:linkError}=await client.auth.linkIdentity({provider:'google',options:{redirectTo:redirectUrl(),scopes:'openid email profile',queryParams:{prompt:'select_account',login_hint:verified.email}}});
  if(linkError)throw linkError;
 }
 async function signOut(){
  clearTimeout(timer);cleanupPolling();
  if(ready&&dirty()){
   const okay=!syncPaused&&await push();
   if(!okay)throw new Error('Local cloud changes are not saved. Export a complete backup before signing out.');
  }
  const {error}=await client.auth.signOut()||{};if(error)throw error;
  ++authEpoch;resetSession();
  status('Signed out. Browser data remains local.','neutral');
 }
 async function syncNow(background=false){
  if(!user){if(!background)throw new Error('Sign in first');return false;}
  if(syncPaused){
   if(background)return false;
   syncPaused=false;
  }
  if(!background){clearTimeout(timer);timer=null;}
  if(!ready){if(!background)await initialize();return ready;}
  if(task)return task;
  if(checking)return true;
  checking=true;
  try{
   // An unchanged cloud revision needs no full snapshot download. Check dirty
   // again after the await so a local edit cannot be overlooked.
   if(background&&!dirty()&&await remoteRevision()===cloudRevision&&!dirty())return true;
   const entry=await remote();
   if(!entry)throw new Error('Cloud record missing; refusing to overwrite.');
   if(background&&Number(entry.revision)===cloudRevision&&!dirty())return true;
   return await push(entry);
  }finally{checking=false;}
 }
 // A risk-sensitive save requests immediate CAS confirmation rather than
 // waiting for the ordinary debounce or a reload. Never bypass a paused
 // sync, discard local edits, or report success while a follow-up is dirty.
 async function flush(){
  if(!user||!ready||syncPaused)return false;
  const savedOwner=user.id;
  for(let n=0;n<4;n++){
   if(!user||user.id!==savedOwner||!ready||syncPaused)return false;
   clearTimeout(timer);timer=null;
   if(task){if(!await task)return false;}
   else if(dirty()){if(!await push())return false;}
   if(!user||user.id!==savedOwner||!ready||syncPaused)return false;
   if(!dirty()){clearTimeout(timer);timer=null;return true;}
  }
  return false;
 }
 async function bridgeToken(){if(!client||!user||!ready)throw Error('Sign in and synchronize Swing Risk Desk first.');const {data,error}=await client.auth.getSession();if(error||!data.session?.access_token||data.session.user?.id!==user.id)throw Error('Cloud session expired. Sign in again.');return data.session.access_token;}
 function plannerAccess(){
  if(!user||!ready)return null;
  const owner=user.id,epoch=authEpoch;
  const current=()=>ready&&epoch===authEpoch&&user?.id===owner;
  return {owner,key:owner+':'+epoch,current,
   async read(){
    const {data,error}=await client.rpc('read_desk_planner_board',{p_owner:owner});
    if(error)throw error;
    return data;
   },
   async patch(revision,changes){
    if(!current())throw Error('Sign-in changed · local ideas kept');
    const {data,error}=await client.rpc('patch_desk_planner_board',{p_owner:owner,p_expected_revision:revision,p_changes:changes});
    if(error)throw error;
    return data;
   },
   subscribe(onChange,onStatus){
    const channel=client.channel('desk-planner:'+owner+':'+epoch)
     .on('postgres_changes',{event:'*',schema:'public',table:'desk_planner_events',filter:'user_id=eq.'+owner},payload=>{
      if(current()&&payload.new?.user_id===owner)onChange({revision:Number(payload.new.revision),changes:payload.new.changes});
     })
     .subscribe(status=>{if(current())onStatus(status);});
    return ()=>{void client.removeChannel(channel);};
   }
  };
 }
 return {configure,signIn,signInGoogle,linkGoogle,signOut,changed,syncNow,flush,bridgeToken,plannerAccess,get ownerId(){return user?.id||null;},get ready(){return ready;},get configured(){return configured;}};
}
