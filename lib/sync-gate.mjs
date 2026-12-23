// Owner-scoped best-effort browser lease; no persistent financial data, no blocked writes.
function createSyncGate(namespace,{root=globalThis,now=()=>Date.now(),idleMs=60000,leaseMs=15000}={}){
 const id=root.crypto?.randomUUID?.()||Math.random().toString(36).slice(2);
 let touched=now(),key=null,last=0,failures=0,blockedUntil=0;
 const read=k=>{try{return JSON.parse(root.localStorage?.getItem(k)||'null');}catch{return null;}};
 const release=()=>{try{if(key&&read(key)?.id===id)root.localStorage.removeItem(key);}catch{}key=null;};
 const touch=()=>{if(!root.document?.hidden)touched=now();};
 const active=()=>!root.document?.hidden&&(root.document?.hasFocus?.()??true)&&root.navigator?.onLine!==false&&now()-touched<idleMs;
 for(const event of ['pointerdown','keydown','input','touchstart'])root.document?.addEventListener?.(event,touch,{passive:true});
 root.addEventListener?.('focus',touch);root.addEventListener?.('pageshow',touch);
 root.document?.addEventListener?.('visibilitychange',()=>{if(root.document.hidden)release();else touch();});
 root.addEventListener?.('pagehide',release);root.addEventListener?.('blur',release);
 function allow(owner,minMs=1000){
  if(!owner||!active()||now()<blockedUntil||last&&now()-last<minMs)return false;
  const k=namespace+':'+owner;
  if(key&&key!==k)release();
  key=k;
  try{
   const prior=read(k);
   if(prior&&prior.id!==id&&prior.until>now())return false;
   root.localStorage?.setItem(k,JSON.stringify({id,until:now()+leaseMs}));
   if(root.localStorage&&read(k)?.id!==id)return false;
  }catch{} // storage-denied browsers retain local throttles
  last=now();return true;
 }
 function done(ok){if(ok){failures=0;blockedUntil=0;}else{failures++;blockedUntil=now()+Math.min(300000,15000*2**Math.min(failures,5));}}
 return {allow,touch,active,release,done};
}
export {createSyncGate};
