// Desk-owned bridge. Cross-project JWTs are verified against their issuer.
// No client receives a service key, raw ledger or unrestricted write API.
import {submitLinkedEntry,readLinkedDailyRisk,projectedReceipt,resubmitLinkedEntry,correctLinkedEntry} from './linked-bridge.mjs';
import {resolveLinkedSource} from './linked-revisions.mjs';
import {returnLinkedEntry,returnEligible,sourceHasExecutionEvidence,legacyReturnCandidate,confirmLegacyReturn} from './linked-return.mjs';
import {normalizeLinkedEntry} from './linked-entry.mjs';
import {reconcileLinkedBrokerImport} from './linked-broker.mjs';
const DESK_ORIGIN='https://swing-risk-desk-vercel-v11.vercel.app';
const MARKET_ORIGIN='https://k-market-state.vercel.app';
const DESK_ACTIONS=new Set(['portfolios','issue','disable']);
const MARKET_ACTIONS=new Set(['redeem','risk','submit','receipt','receipts','resubmit','correct','reconcile','return','confirmLegacyReturn']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID=/^[A-Za-z0-9_-]{1,120}$/;
const keyOk=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=150;
const canon=v=>Array.isArray(v)?'['+v.map(canon).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+canon(v[k])).join(',')+'}':JSON.stringify(v)??'null';
const fail=(status,message)=>Object.assign(new Error(message),{status});
const sanitizedReceipt=r=>r?{status:r.status,positionId:r.positionId??null,receivedAt:r.receivedAt??null,reserveCad:r.reserveCad??null,reason:r.reason??null,returnId:r.returnId??null,entryRevisionId:r.entryRevisionId??null,ledgerRevision:r.ledgerRevision??null,returnEligible:r.returnEligible===true,legacyReturnId:r.legacyReturnId??null}:null;
export function createRiskBridgeHandler(config,{fetcher=globalThis.fetch,now=()=>Date.now()}={}){
 const url=s=>String(s||'').replace(/\/$/,'');
 const desk=url(config.deskUrl),market=url(config.marketUrl);
 const cors=origin=>({'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Max-Age':'300'});
 const response=(origin,status,data)=>new Response(JSON.stringify(data),{status,headers:cors(origin)});
 async function jsonFetch(target,options,kind){
  let res;try{res=await fetcher(target,{...options,signal:AbortSignal.timeout(10000)});}catch{throw fail(503,kind+' unavailable');}
  let value;try{value=await res.json();}catch{throw fail(503,kind+' returned an invalid response');}
  if(!res.ok){if(kind==='Authentication'&&(res.status===401||res.status===403))throw fail(401,'Sign in again to the correct application');throw fail(503,kind+' unavailable or rejected request');}
  return value;
 }
 async function auth(project,authorization){
  if(typeof authorization!=='string'||authorization.length>12000||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization))throw fail(401,'Sign in required');
  const endpoint=project==='desk'?desk:market,apikey=project==='desk'?config.deskPublicKey:config.marketPublicKey;
  const user=await jsonFetch(endpoint+'/auth/v1/user',{headers:{apikey,Authorization:authorization}},'Authentication');
  if(!UUID.test(user?.id||'')||user.is_anonymous===true||user.role!=='authenticated')throw fail(401,'Authenticated user required');
  return user.id;
 }
 async function rpc(name,args){
  return jsonFetch(desk+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:config.deskServiceKey,Authorization:'Bearer '+config.deskServiceKey,'Content-Type':'application/json'},body:JSON.stringify(args)},'Risk Desk database');
 }
 const repository={
  readLinkedContext:({marketOwnerId,marketAccountKey,recordId})=>rpc('risk_bridge_context',{p_market_owner:marketOwnerId,p_market_account_key:marketAccountKey,p_record_id:recordId??null}),
  returnEntry:d=>rpc('risk_bridge_return',{p_market_owner:d.marketOwnerId,p_market_account_key:d.marketAccountKey,p_portfolio_id:d.portfolioId,p_mapping_version:d.mappingVersion,p_expected_revision:d.expectedRevision,p_identity:d.identity,p_position_id:d.positionId,p_entry_revision_id:d.entryRevisionId,p_signature:d.signature}),
  confirmLegacyReturn:d=>rpc('risk_bridge_confirm_legacy_return',{p_market_owner:d.marketOwnerId,p_market_account_key:d.marketAccountKey,p_portfolio_id:d.portfolioId,p_mapping_version:d.mappingVersion,p_expected_revision:d.expectedRevision,p_identity:d.identity,p_position_id:d.positionId,p_entry_revision_id:d.entryRevisionId,p_signature:d.signature,p_legacy_return_id:d.returnId}),
  restoreEntry:d=>rpc('risk_bridge_restore',{p_market_owner:d.marketOwnerId,p_market_account_key:d.marketAccountKey,p_portfolio_id:d.portfolioId,p_mapping_version:d.mappingVersion,p_expected_revision:d.expectedRevision,p_identity:d.identity,p_return_id:d.returnId}),
  correctEntry:d=>rpc('risk_bridge_correct',{p_market_owner:d.marketOwnerId,p_market_account_key:d.marketAccountKey,p_portfolio_id:d.portfolioId,p_mapping_version:d.mappingVersion,p_expected_revision:d.expectedRevision,p_receipt:d.receipt,p_position:d.position,p_parent_revision_id:d.parentRevisionId,p_base_position_id:d.basePositionId,p_return_id:d.returnId}),
  commitBrokerImport:d=>rpc('risk_bridge_commit_import',{p_market_owner:d.marketOwnerId,p_market_account_key:d.marketAccountKey,p_portfolio_id:d.portfolioId,p_mapping_version:d.mappingVersion,p_expected_revision:d.expectedRevision,p_import_id:d.importId,p_delta:d.delta}),
  commitEntry:d=>rpc('risk_bridge_commit',{p_market_owner:d.marketOwnerId,p_market_account_key:d.marketAccountKey,p_portfolio_id:d.portfolioId,p_mapping_version:d.mappingVersion,p_expected_revision:d.expectedRevision,p_receipt:d.receipt,p_position:d.position,p_session:d.session})
 };
 // Also verify the cloud outbox from the Market owner session. Other devices
 // may have saved a trade before its acknowledgement reached the Desk.
 async function pendingSourceCount(context,owner,accountKey,authorization){
  if(!Array.isArray(context.sourceReceipts)||!Array.isArray(context.importReceipts))throw fail(503,'Source acknowledgements unavailable');
  const receipts=new Map(context.sourceReceipts.map(x=>[x.identity,x])),imports=new Set(context.importReceipts),pending=new Set(),records=new Map();
  // JSON fields are scoped by owner RLS, account and event kind. Page by
  // unique event_id; exhaustion or an invalid row fails closed.
  for(const kind of ['record','broker_import']){
   for(let offset=0;;offset+=500){
    if(offset>=100000)throw fail(503,'Source history verification limit reached');
    const q=new URLSearchParams({select:kind==='record'?'source_id:payload->>id,entry:payload->riskDeskEntry,notes:payload->notes':'source_id:payload->>id',user_id:'eq.'+owner,kind:'eq.'+kind,order:'event_id.asc',limit:'500',offset:String(offset)});
    if(kind==='record')q.set('payload->riskDeskEntry->>accountKey','eq.'+accountKey);
    else{q.set('payload->>accountLabel','eq.'+accountKey);q.set('payload->riskDeskExport->>etConfirmed','eq.true');}
    const rows=await jsonFetch(market+'/rest/v1/trade_lab_events?'+q,{headers:{apikey:config.marketPublicKey,Authorization:authorization}},'Market State pending source verification');
    if(!Array.isArray(rows)||rows.length>500)throw fail(503,'Source history verification failed');
    for(const row of rows){
     const id=row?.source_id;
     if(typeof id!=='string'||!id)throw fail(503,'Source identity unavailable');
     if(kind==='broker_import'){if(!imports.has(id))pending.add(kind+':'+id);continue;}
     const item={id,status:'live',calendarDate:row.entry?.entry?.date,fields:{instrument:'0DTE',account:row.entry?.accountKey},riskDeskEntry:row.entry,notes:row.notes||[]};
     if(!records.has(id))records.set(id,[]);
     records.get(id).push(item);
    }
    if(rows.length<500)break;
   }
  }
  for(const [id,versions] of records)try{
   const source=resolveLinkedSource(versions),normalized=normalizeLinkedEntry(context.link,source.entry,now());
   if(normalized.identity!=='market-state:v1:'+owner+':'+id||receipts.get(normalized.identity)?.signature!==JSON.stringify(normalized)||(receipts.get(normalized.identity)?.entryRevisionId??null)!==source.revisionId)pending.add('record:'+id);
  }catch{pending.add('record:'+id);}
  return pending.size;
 }
 // Raw Market uploads are evidence even when no bridge export or journal
 // mapping exists (for example, a mixed-session CSV). Never infer absence
 // of an execution from the absence of an acknowledgement.
 async function assertNoMatchingBrokerUpload(context,owner,source,authorization){
  const account=context.state?.accounts?.find(a=>a.id===context.link.portfolioId),entry=source.entry.entry;
  if(!account||!entry)throw fail(409,'Linked execution context unavailable');
  const root=s=>String(s||'').trim().toUpperCase().replace(/^SPX$/,'SPXW');
  const key=s=>String(s||'').trim().toUpperCase();
  for(let offset=0;;offset+=100){
   if(offset>=100000)throw fail(503,'Broker history verification limit reached');
   const q=new URLSearchParams({select:'source_id:payload->>id,account_label:payload->>accountLabel,items:payload->items',user_id:'eq.'+owner,kind:'eq.broker_import','payload->>broker':'eq.IBKR',order:'event_id.asc',limit:'100',offset:String(offset)});
   const rows=await jsonFetch(market+'/rest/v1/trade_lab_events?'+q,{headers:{apikey:config.marketPublicKey,Authorization:authorization}},'Market State brokerage evidence verification');
   if(!Array.isArray(rows)||rows.length>100)throw fail(503,'Broker history verification failed');
   for(const row of rows){
    if(typeof row?.source_id!=='string'||!Array.isArray(row.items))throw fail(503,'Broker import evidence unavailable');
    for(const fill of row.items){
     const relevant=key(row.account_label)===key(source.entry.accountKey)||!!account.brokerAccountId&&key(fill?.account)===key(account.brokerAccountId);
     const option=fill?.option;
     if(relevant&&option&&root(option.underlying)===root(entry.ticker)&&option.expiry===entry.expiry&&Number(option.strike)===Number(entry.strike))throw fail(409,'Matching imported broker execution requires reconciliation; risk cannot be returned');
    }
   }
   if(rows.length<100)break;
  }
 }
 async function verifyRecordedEntry(owner,raw,authorization,revisionId=null){
  if(!raw||!ID.test(raw.recordId||'')||!keyOk(raw.accountKey)||raw.instrument!=='0DTE'||raw.status!=='live'||raw.confirmedActualFill!==true)throw fail(400,'Confirmed 0DTE entry required');
  const q=new URLSearchParams({select:'payload',user_id:'eq.'+owner,kind:'eq.record','payload->>id':'eq.'+raw.recordId,limit:'100'});
  const rows=await jsonFetch(market+'/rest/v1/trade_lab_events?'+q,{headers:{apikey:config.marketPublicKey,Authorization:authorization}},'Market State source verification');
  if(!Array.isArray(rows)||!rows.length)throw fail(409,'Entry saved locally but not yet synchronized; retry the same trade after cloud sync');
  if(rows.length===100)throw fail(409,'Source has many revisions; review before submitting');
  let source;try{source=resolveLinkedSource(rows.map(row=>row.payload));}catch(e){throw fail(409,e.message);}
  if(source.entry.recordId!==raw.recordId||source.revisionId!==revisionId||canon(source.entry)!==canon(raw))throw fail(409,'Source execution revision differs; refresh the saved trade and retry');
  return {...source,executionEvidence:sourceHasExecutionEvidence(rows.map(row=>row.payload))};
 }
 return async function handle(req){
  const origin=req.headers.get('origin')||'';
  if(origin!==DESK_ORIGIN&&origin!==MARKET_ORIGIN)return new Response('Forbidden',{status:403,headers:{'Cache-Control':'no-store'}});
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors(origin)});
  if(req.method!=='POST')return response(origin,405,{error:'POST only'});
  if(config.enabled!==true)return response(origin,503,{error:'Risk Desk integration is disabled'});
  if(!desk||!market||!config.deskPublicKey||!config.deskServiceKey||!config.marketPublicKey)return response(origin,503,{error:'Integration configuration unavailable'});
  try{
   if(Number(req.headers.get('content-length')||0)>65536)throw fail(413,'Request too large');
   const body=await req.text();if(body.length>65536)throw fail(413,'Request too large');
   let data;try{data=JSON.parse(body);}catch{throw fail(400,'Invalid request');}
   const action=data?.action,deskAction=DESK_ACTIONS.has(action),marketAction=MARKET_ACTIONS.has(action);
   if(!deskAction&&!marketAction)throw fail(400,'Unsupported action');
   if(deskAction&&origin!==DESK_ORIGIN||marketAction&&origin!==MARKET_ORIGIN)throw fail(403,'Wrong application');
   // Reject obsolete Market clients before Auth or expensive context reads.
   if(marketAction&&config.requireEfficientClient===true&&data.bridgeProtocol!==2)return response(origin,426,{error:'Market State update required. Reload the app; saved trades remain local.',code:'UPDATE_REQUIRED'});
   const authorization=req.headers.get('authorization'),owner=await auth(deskAction?'desk':'market',authorization);
   if(config.readBudget===true&&['risk','receipt','receipts'].includes(action)&&await rpc('risk_bridge_allow_read_weighted',{p_owner:owner,p_cost:action==='risk'?1:4})!==true)return response(origin,429,{error:'Risk Desk read budget reached; wait before retrying',code:'RATE_LIMITED'});
   if(await rpc('risk_bridge_enabled',{})!==true)throw fail(503,'Risk Desk integration is disabled');
   if(deskAction){
    if(action==='portfolios')return response(origin,200,{portfolios:await rpc('risk_bridge_portfolios',{p_desk_owner:owner})});
    if(!ID.test(data.portfolioId||''))throw fail(400,'Select a 0DTE portfolio');
    if(action==='issue')return response(origin,200,await rpc('risk_bridge_issue',{p_desk_owner:owner,p_portfolio_id:data.portfolioId}));
    if(action==='disable')return response(origin,200,{disabled:await rpc('risk_bridge_disable',{p_desk_owner:owner,p_portfolio_id:data.portfolioId})});
   }
   if(!keyOk(data.accountKey))throw fail(400,'Select the linked Options account');
   if(action==='redeem'){
    if(typeof data.code!=='string'||!(/^[a-f0-9]{64}$/).test(data.code))throw fail(400,'Invalid pairing code');
    return response(origin,200,await rpc('risk_bridge_redeem',{p_market_owner:owner,p_market_account_key:data.accountKey,p_code:data.code}));
   }
   if(action==='receipts'||action==='receipt'&&config.compactReceiptContext===true){
    const ids=action==='receipt'?[data.recordId]:data.recordIds;
    if(!Array.isArray(ids)||ids.length<1||ids.length>40||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!ID.test(id)))throw fail(400,'Invalid receipt identities');
    const context=await rpc('risk_bridge_receipts_context',{p_market_owner:owner,p_market_account_key:data.accountKey,p_record_ids:ids});
    if(!context?.link?.enabled)return response(origin,409,{error:'Risk Desk account not connected',code:'NOT_LINKED'});
    if(!Array.isArray(context.receipts)||context.receipts.length!==ids.length||context.receipts.some((r,i)=>r.recordId!==ids[i]))throw fail(503,'Receipt verification unavailable');
    const receipts=context.receipts.map(row=>{
     const c={...context,receipt:row.receipt},receipt=projectedReceipt(c);
     return {recordId:row.recordId,receipt:sanitizedReceipt(receipt?{...receipt,ledgerRevision:c.revision,returnEligible:c.unresolvedReceipts===0&&returnEligible(c),legacyReturnId:receipt.status==='review'&&c.unresolvedReceipts===1?legacyReturnCandidate(c)?.id??null:null}:null)};
    });
    return response(origin,200,action==='receipt'?{receipt:receipts[0].receipt}:{receipts});
   }
   if(action==='risk'||action==='receipt'){
    if(action==='receipt'&&!ID.test(data.recordId||''))throw fail(400,'Missing source record identity');
    const context=action==='risk'&&config.compactRiskContext===true?await rpc('risk_bridge_risk_context',{p_market_owner:owner,p_market_account_key:data.accountKey}):await repository.readLinkedContext({marketOwnerId:owner,marketAccountKey:data.accountKey,recordId:action==='receipt'?data.recordId:undefined});
    if(!context?.link?.enabled)return response(origin,409,{error:'Risk Desk account not connected',code:'NOT_LINKED'});
    if(action==='receipt'){const receipt=projectedReceipt(context);return response(origin,200,{receipt:sanitizedReceipt(receipt?{...receipt,ledgerRevision:context.revision,returnEligible:context.unresolvedReceipts===0&&returnEligible(context),legacyReturnId:receipt.status==='review'&&context.unresolvedReceipts===1?legacyReturnCandidate(context)?.id??null:null}:null)});}
    const pending=await pendingSourceCount(context,owner,data.accountKey,authorization);
    const risk=await readLinkedDailyRisk({readLinkedContext:async()=>({...context,unresolvedReceipts:context.unresolvedReceipts+pending})},owner,data.accountKey,{now,planningPreview:data.planningPreview===true});
    return response(origin,200,risk);
   }
   if(action==='reconcile'){
    if(typeof data.importId!=='string'||!/^risk-bridge-import-[a-f0-9]{64}$/.test(data.importId))throw fail(400,'Invalid broker export identity');
    const q=new URLSearchParams({select:'payload',user_id:'eq.'+owner,kind:'eq.broker_import','payload->>id':'eq.'+data.importId,limit:'2'});
    const rows=await jsonFetch(market+'/rest/v1/trade_lab_events?'+q,{headers:{apikey:config.marketPublicKey,Authorization:authorization}},'Market State broker export verification');
    if(!Array.isArray(rows)||rows.length!==1||rows[0]?.payload?.accountLabel!==data.accountKey)throw fail(409,'Saved broker export unavailable or conflicting; review source import');
    const source=rows[0].payload;
    if(source.id!==data.importId||source.broker!=='IBKR'||source.riskDeskExport?.etConfirmed!==true||source.riskDeskExport?.fullDay!==true||typeof source.riskDeskExport.rawCsv!=='string'||source.riskDeskExport.rawCsv.length>900000)throw fail(409,'Complete confirmed ET broker export required');
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([source.accountLabel,source.riskDeskExport.rawCsv])));
    const expected='risk-bridge-import-'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    if(source.id!==expected)throw fail(409,'Broker export identity mismatch');
    const report=await reconcileLinkedBrokerImport(repository,owner,source);
    return response(origin,200,{report});
   }
   if(action==='submit'||action==='resubmit'||action==='correct'||action==='return'||action==='confirmLegacyReturn'){
    if(data.entry?.accountKey!==data.accountKey)throw fail(400,'Account mismatch');
    const source=await verifyRecordedEntry(owner,data.entry,authorization,data.revisionId??null);
    if(action==='return'||action==='confirmLegacyReturn'){
     const result=await (action==='return'?returnLinkedEntry:confirmLegacyReturn)({...repository,readLinkedContext:async args=>{
      const context=await repository.readLinkedContext(args);if(!context?.link?.enabled)return context;
      await assertNoMatchingBrokerUpload(context,owner,source,authorization);
      const pending=await pendingSourceCount(context,owner,data.accountKey,authorization);
      if(!Number.isSafeInteger(context.unresolvedReceipts)||context.unresolvedReceipts<0)throw fail(503,'Risk acknowledgement unavailable');
      return {...context,unresolvedReceipts:context.unresolvedReceipts+pending};
     }},owner,source,data,{now});
     return response(origin,200,{status:result.status,receipt:sanitizedReceipt(result.receipt),replayed:!!result.replayed});
    }
    if(action==='submit'&&source.revision||action==='correct'&&!source.revision)throw fail(409,'Use the current saved execution revision');
    const result=action==='correct'?await correctLinkedEntry(repository,owner,source,{now}):action==='resubmit'?await resubmitLinkedEntry(repository,owner,data.entry,data.returnId,{now}):await submitLinkedEntry(repository,owner,data.entry,{now});
    return response(origin,200,{status:result.status,receipt:sanitizedReceipt(result.receipt),replayed:!!result.replayed,reason:result.reason??null,warnings:result.warnings||[]});
   }
   throw fail(400,'Unsupported action');
  }catch(e){return response(origin,e.status||409,{error:e.status?e.message:'Risk synchronization not confirmed. Preserve the original trade and retry or review it.'});}
 };
}
