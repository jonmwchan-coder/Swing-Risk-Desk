import {assessMidpoint} from './lib/midpoint-eligibility.mjs';
import {quoteDiagnosticRows} from './lib/quote-diagnostics.mjs';
import {recover} from './lib/iv-history.mjs';
import {summarizeOpenExposure,exposureGradient} from './lib/open-exposure.mjs';
import {quickPremiumModel,impliedQuickUnderlying,freshQuickMidpoint,resolveQuickPremium,isQuickPremarket,validOpeningSpot,usableQuickSpot,quickOpeningValuationLabel,quickPriceClear,marketRefreshAnchor,pricingDirection} from './lib/quick-premium.mjs';
import {sizeDrafts,sizeIntradayDraft} from './lib/quick-size.mjs';
import {calculateAccount,calculatePosition,simulateExit,budgetRunway,lossReleases,round2,roundUp,sortPositions,POSITION_SORT_MODES} from './lib/risk.mjs';
import {isSession,torontoToday,onOrBeforeSession,parseDay,dayOffset} from './lib/calendar.mjs';
import {SCHEMA,normalizeLedger,importIbkrTrades,mergeFullBackup,makeJournalEntry,recordPlanEdit,backupSnapshot,planOpenPositionMerge,hasVerifiedExecution} from './lib/ledger.mjs';
import {isIbkrCsv,parseIbkrTrades} from './lib/ibkr.mjs';
import {isIntraday,entryEstimate,startIntradaySession,reconcileIntradayImport,intradayHistoryStatus,undoneIntradayPositions,applyIntradayHistory,discardIntradayRedo,dailyGoalProgress,isIntradayRiskLocked,lockIntradayRisk,mergeIntradayLockouts,activeIntradayLockout,intradayLockoutEnd,lockoutCountdown} from './lib/intraday.mjs';
import {createCloudController} from './lib/cloud.mjs';
import {createPlannerSync} from './lib/planner-sync.mjs';
import {intradayRiskPolicy,intradayPolicyPatch,intradayRiskClock,intradayPlanningMetrics,freezeBeforeIntradayRuleEdit} from './lib/intraday-risk-policy.mjs';
import {calculatePlanBasket,defaultPlanIdea,parsePlannedContract,MAX_PLAN_IDEAS,activeIdeaCapCad,openContractMatches,remainingDraftQuantity} from './lib/planner.mjs';
import {PLANNER_LOCAL_KEY,loadPlannerDrafts,savePlannerDrafts,clearPlannerDraftStorage} from './lib/planner-storage.mjs';
import {DEFAULT_BUY_FEE_USD,DEFAULT_SELL_FEE_USD,estimateOrderFee,ratePerContract} from './lib/fees.mjs';
import {buildSingleTradeHandoff,singleTradeExportFilename,TRADE_HANDOFF_SCHEMA} from './lib/trade-export.mjs';
import {emptyPreview,normalizePreview,projectOptionReturns,buildOCCSymbol,MAX_PREVIEW_DATES,MAX_PREVIEW_TARGETS,easternClockMs,easternCloseMs,sessionCloseLabel,intradayTiming,intradayMinutes,parseIntradayMinutes,parseExpiryDayTimes,expiryDayTimeSelection,scenarioProjectionGroups,sortScenarioRows,sortScenarioTargets,availablePreviewDate,previewDateIssue} from './lib/option-preview.mjs';
import {nextSession} from './lib/calendar.mjs';
import {captureDraftAnalysis,positionAnalysisEvents,currentAnalysisBasis,workingAnalysisPreview,appendAnalysisRevision,modelPositionAnalysis} from './lib/position-analysis.mjs';
import {activeBidPremium,draftContract,draftContractKey,normalizeTicker,sortPlanIdeas,PLAN_SORT_MODES} from './lib/planner-contract.mjs';
import {expirationLookupKey,normalizeListedDates,expirationListingStatus,nearestListedExpirations,regularExpirationKind} from './lib/expiry-listings.mjs';
import {renderChainPanel} from './lib/chain-view.mjs';
import {copyPlannerIdea,isEmptyPlannerPlaceholder,isUneditedTickerScenario,tickerScenarioKey,hydrateTickerScenario,broadcastTickerScenario,visibleTickerDates,parkPlannerIdea,restorePlannerIdea,deleteSavedPlannerIdea,applyDraftMarketQuote,markDraftQuoteFailed,seedDraftFromChainQuote} from './lib/planner-workflows.mjs';

const STORAGE_KEY='swing-risk-desk:data:v1';
const $=id=>document.getElementById(id);
const money=(v,digits=2)=>`${Number(v)<0?'-':''}$${Math.abs(Number(v)||0).toLocaleString('en-CA',{minimumFractionDigits:digits,maximumFractionDigits:digits})}`;
const cad=(v,digits=2)=>`CAD ${money(v,digits)}`;
const usd=(v,digits=2)=>`USD ${money(v,digits)}`;
// Position cards use USD first; CAD accounting stays authoritative.
const dualPositionMoney=(u,c,digits=2)=>`<span class="pos-usd">${usd(u,digits)}</span> <span class="pos-cad">(${cad(c,digits)})</span>`;
const usdWithCad=(value,fx,digits=2)=>dualPositionMoney(value,value*fx,digits);
const cadWithUsd=(value,fx,digits=2)=>dualPositionMoney(value/fx,value,digits);
const formattedReturn=(value)=>{
 if(value===null||value===undefined||!Number.isFinite(Number(value)))return '----';
 const rounded=Math.round(Number(value)*10)/10;
 const clean=Math.abs(rounded)<.05?0:rounded;
 return `${clean>0?'+':''}${clean.toFixed(1)}%`;
};
const fmtDate=(iso,detail=false)=>parseDay(iso)?new Intl.DateTimeFormat('en-CA',{month:'short',day:'numeric',year:detail?'numeric':undefined,timeZone:'UTC'}).format(new Date(`${iso}T12:00:00Z`)):(iso||'--');
const historyDate=iso=>parseDay(iso)?`${iso.slice(5,7)}/${iso.slice(8,10)}/${iso.slice(2,4)}`:fmtDate(iso,true);
const dow=iso=>new Intl.DateTimeFormat('en-US',{weekday:'short',timeZone:'UTC'}).format(new Date(`${iso}T12:00:00Z`));
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>globalThis.crypto?.randomUUID?.()||`id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const num=(v,fallback=0)=>v===''||v===null||v===undefined?fallback:Number(v);
const optional=(v)=>v===''||v===null||v===undefined?null:Number(v);
const today=()=>torontoToday();
function seed(){return {
  schema:SCHEMA,
  accounts:[{id:'bdi',name:'Sample Swing Account',equityCad:20000,equityCheckpoints:[{id:'equity-initial-bdi',date:onOrBeforeSession(today()),createdAt:new Date().toISOString(),equityCad:20000,realizedPnlCad:0,source:'Initial account equity'}],riskPct:3,window:5,stressPct:70,roundStep:25,mode:'stress',fx:1.4,fxSource:'Illustrative assumption, not a live quote',fxDate:'',ideaCapCad:200,ideaCapMode:'fixed',brokerAccountId:'',buyFeePerContractUsd:DEFAULT_BUY_FEE_USD,sellFeePerContractUsd:DEFAULT_SELL_FEE_USD}],
  positions:[],adjustments:[],customClosed:[],brokerInbox:[],importLog:[],conflicts:[],archive:[],revision:0,lastBackupRevision:0,lastBackupAt:''
};}

function normalize(incoming){return normalizeLedger(incoming);}
function load(){try{const saved=localStorage.getItem(STORAGE_KEY);return saved?normalize(JSON.parse(saved)):seed();}catch(err){console.warn('Could not read locally stored risk data',err);return seed();}}
let state=load();
let maxRevisionObserved=state.revision||0;
const initiallyHadLocalRecord=Boolean(localStorage.getItem(STORAGE_KEY));
const LAST_ACCOUNT_KEY='swing-risk-desk:last-portfolio:v1';
function preferredAccountId(){
 try{const prior=globalThis.localStorage.getItem(LAST_ACCOUNT_KEY);if(state.accounts.some(a=>a.id===prior))return prior;}catch{}
 return state.accounts[0]?.id||'bdi';
}
let activeAccountId=preferredAccountId();
function rememberAccount(){try{globalThis.localStorage.setItem(LAST_ACCOUNT_KEY,activeAccountId);}catch{}}

let activeTab='dashboard';
const intradayDrafts=new Map();
// A disposable projection, never a planner draft or a broker fill.
let intradayStudio=null;
function closeIntradayStudio(scroll=false){
 if(!intradayStudio)return;
 const mode=optionPanelMode;
 const smooth=scroll&&preserveAnalysisScroll();
 cancelDraftQuote(intradayStudio.idea);
 intradayStudio=null;selectedPreviewId=null;chainFetchToken++;
 renderOptionPreview();
 setIntradayStudioControls(null);
 if(scroll){
  $(mode==='analyze'?'intradayAnalyze':'intradayChain')?.focus({preventScroll:true});
  const form=$('intradayEntryForm');
  if(form)window.scrollTo({top:Math.max(0,window.scrollY+form.getBoundingClientRect().top-deskRiskScrollOffset()),behavior:smooth?'smooth':'instant'});
 }
}
function setIntradayStudioControls(mode,idea){
 const analyze=$('intradayAnalyze'),chain=$('intradayChain'),fields=$('intradayEntryFields'),summary=$('intradayStudioSummary'),toggle=$('intradayExpand');
 if(!analyze||!chain||!fields||!summary||!toggle)return;
 analyze.textContent=mode==='analyze'?'Hide %':'Analyze %';
 chain.textContent=mode==='chain'?'Hide chain':'View chain';
 analyze.setAttribute('aria-pressed',String(mode==='analyze'));
 chain.setAttribute('aria-pressed',String(mode==='chain'));
 fields.hidden=mode==='analyze';
 summary.hidden=toggle.hidden=mode!=='analyze';
 if(mode==='analyze'){
  summary.innerHTML='<strong class="draft-ticker">'+esc(idea.ticker)+'</strong><span class="draft-contract-hero"><span class="draft-contract-expiry">'+esc(fmtDate(idea.expiry,true))+'</span><span class="draft-contract-strike">'+esc(usd(Number(idea.strike)).replace('USD ',''))+' '+esc(idea.optionType.toUpperCase())+'</span></span><span class="draft-mini-field">Qty <strong>'+esc(idea.qty)+'</strong> · Premium <strong>'+esc(usd(Number(idea.price)))+'</strong></span>';
 }
}
function persistPreview(){
 if(!isIntraday(account()))persistPlannerDrafts();
}
let renderedLockoutKey='';
let renderedRiskDay=null;
let renderedPlanningDay=null;
let renderedMarketOpen=null;
let positionFilter='open';
const POSITION_SORT_KEY='swing-risk-desk:position-sort:v1';
let positionSortMode=(()=>{try{const value=localStorage.getItem(POSITION_SORT_KEY);return POSITION_SORT_MODES.includes(value)?value:'recent';}catch{return 'recent';}})();
let asOfOverride=null;
let toastTimer=null;
let plannerPrefill=null;
const positionQuotes=new Map();
const exposureSelection=new Map();
const EXPOSURE_EXPANDED_KEY='swing-risk-desk:exposure-expanded:v1';
const positionQuoteQueue=[];
let positionQuoteActive=0;
let selectedPreviewId=null;
let optionPanelMode='analyze';
let chainSide='Put';
let optionChainRange='nearby';
let chainFetchToken=0;
const chainCache=new Map();
let expandedPlanId=null;
// Keep the pressed +/- control connected until its native click is delivered.
// Quote/ledger/board updates can otherwise replace it between pointerdown and click.
let plannerTogglePress=null,plannerRenderPending=false,plannerToggleReleaseTimer=null;
function releasePlannerTogglePress(flush=true){
 clearTimeout(plannerToggleReleaseTimer);plannerToggleReleaseTimer=null;
 plannerTogglePress=null;
 const pending=plannerRenderPending;plannerRenderPending=false;
 if(flush&&pending)renderPlanner(analytics());
}
function schedulePlannerToggleRelease(event){
 if(plannerTogglePress?.pointerId!==event.pointerId)return;
 clearTimeout(plannerToggleReleaseTimer);
 // A touch-generated click may arrive after pointerup. Cancellation never clicks.
 if(event.type==='pointercancel')releasePlannerTogglePress();
 else plannerToggleReleaseTimer=setTimeout(releasePlannerTogglePress,400);
}
let plannerInputRenderPending=false,plannerInputReleaseTimer=null;
// Keep the original input node (including native numeric/date editing buffers
// and mobile keyboard) while data-driven rendering updates the surrounding UI.
function calculatorEditingControl(el){
 return !!el&&!el.disabled&&!el.readOnly&&['INPUT','TEXTAREA','SELECT'].includes(el.tagName)&&
  !['hidden','button','submit','reset'].includes(el.type);
}
let analysisValidationIdea=null;
const tickerInputOrigins=new Map(); // Only reset underlying levels after a ticker/type change is finalized.
const pendingDraftQuotes=new WeakMap();
let quoteRefreshMessage='';
let quoteConnectionState='unknown'; // Never imply unconfigured or failed data are live quotes.

const PLAN_SORT_KEY='swing-risk-desk:idea-sort:v1';
let planSortMode=(()=>{try{const v=localStorage.getItem(PLAN_SORT_KEY);return PLAN_SORT_MODES.includes(v)?v:'modified';}catch{return 'modified';}})();
const restoredPlanner=loadPlannerDrafts(globalThis.localStorage,globalThis.sessionStorage);
let plannerDrafts=restoredPlanner.drafts;
let plannerSavedIdeas=restoredPlanner.savedIdeas;
let plannerDraftSavedAt=restoredPlanner.savedAt;
let plannerStorageHealthy=restoredPlanner.persisted;
let plannerCloudStatus='';
let plannerCloud=null;
function plannerSavedStatus(){
 const el=$('plannerSavedStatus');if(!el)return;
 if(!plannerStorageHealthy){el.textContent='Could not save drafts in this browser';el.dataset.tone='warning';return;}
 const time=plannerDraftSavedAt?new Date(plannerDraftSavedAt):null;
 const stamp=time&&Number.isFinite(time.valueOf())?new Intl.DateTimeFormat('en-CA',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(time):'';
 if(plannerCloudStatus){el.textContent=plannerCloudStatus;el.dataset.tone=plannerCloudStatus==='Ideas synced across devices'?'good':'warning';return;}
 el.textContent=stamp?`Saved on this device · ${stamp}`:'Auto-saved on this device';el.dataset.tone='good';
}
function persistPlannerDrafts(){
 const at=new Date().toISOString();
 plannerStorageHealthy=savePlannerDrafts(globalThis.localStorage,plannerDrafts,at,plannerSavedIdeas);
 if(plannerStorageHealthy){
  plannerDraftSavedAt=at;
  plannerCloud?.changed();
  if(plannerCloudStatus==='Ideas synced across devices')plannerCloudStatus='';
 }
 plannerSavedStatus();
}
function plannerIdeas(accountId=account().id){
 let ideas=plannerDrafts[accountId];
 // A portfolio with parked ideas may have a genuinely empty active board.
 if((!Array.isArray(ideas)||!ideas.length)&&(plannerSavedIdeas[accountId]||[]).length){plannerDrafts[accountId]=[];return plannerDrafts[accountId];}
 if(!Array.isArray(ideas)||!ideas.length){ideas=[defaultPlanIdea(uid(),account().stressPct,true)];plannerDrafts[accountId]=ideas;persistPlannerDrafts();}
 const normalized=ideas.filter(x=>x&&typeof x==='object'&&typeof x.id==='string').slice(0,MAX_PLAN_IDEAS);
 for(const idea of normalized)if(idea.feeManual===undefined)idea.feeManual=false;
 if(!normalized.length){normalized.push(defaultPlanIdea(uid(),account().stressPct,true));}
 if(normalized.length!==ideas.length){plannerDrafts[accountId]=normalized;persistPlannerDrafts();}
 return plannerDrafts[accountId];
}
// Commit both collections together before changing the displayed board.
function applyPlannerMove(result){
 if(!result.ok){showToast(result.reason);return false;}
 const at=new Date().toISOString();
 if(!savePlannerDrafts(globalThis.localStorage,result.drafts,at,result.savedIdeas)){
  plannerStorageHealthy=false;plannerSavedStatus();showToast('Could not save the idea in this browser. Nothing moved.');return false;
 }
 plannerDrafts=result.drafts;plannerSavedIdeas=result.savedIdeas;plannerDraftSavedAt=at;plannerStorageHealthy=true;
 if(plannerCloudStatus==='Ideas synced across devices')plannerCloudStatus='';
 plannerCloud?.changed();plannerSavedStatus();return true;
}
function saveIdeaForLater(id,closeRecordDialog=false){
 const a=account(),original=(plannerDrafts[a.id]||[]).find(x=>x.id===id),result=parkPlannerIdea(plannerDrafts,plannerSavedIdeas,a.id,id);
 if(!applyPlannerMove(result))return;
 cancelDraftQuote(original);
 tickerInputOrigins.delete(id);manualExpiryIds.delete(id);
 if(selectedPreviewId===id){selectedPreviewId=null;chainFetchToken++;quoteRefreshMessage='';}
 if(expandedPlanId===id)expandedPlanId=null;
 if(closeRecordDialog)$('editorDialog').close();
 renderPlanner(analytics());showToast('Idea saved for later. Active sizing risk recalculated.');
}
function savedIdeasMarkup(a){
 const list=plannerSavedIdeas[a.id]||[],active=(plannerDrafts[a.id]||[]).filter(i=>!isEmptyPlannerPlaceholder(i)),full=active.length>=MAX_PLAN_IDEAS;
 return `<p class="modal-intro">Saved for later · <strong>${esc(a.name)}</strong>. These ideas do not use active slots or hypothetical risk. Restore one to edit the strike/expiry and refresh pricing; underlying levels stay saved.</p><p class="help-line">${active.length} / ${MAX_PLAN_IDEAS} active slots · ${list.length} saved on this device.${full?' Save an active idea for later to make room.':''}</p><div class="saved-ideas-list">${list.length?list.map(idea=>{
  const targets=sortScenarioTargets(idea.preview?.targets||[],idea.optionType).filter(t=>String(t.price??'').trim()!==''),date=idea.savedForLaterAt?analysisTime(idea.savedForLaterAt):'';
  const identity=[normalizeTicker(idea.ticker)||'Untitled',idea.name].filter(Boolean).join(' · ');
  return `<article class="saved-idea-row"><div class="saved-idea-content"><strong>${esc(identity)}</strong><small>${esc(idea.optionType||'Call')} · ${esc(idea.expiry||'No expiry')} · ${idea.strike?esc(usd(Number(idea.strike))):'No strike'}${date?' · Saved '+esc(date):''}</small><div class="saved-idea-levels">${targets.length?targets.map(t=>`<span>${esc(t.name)} <strong>${esc(usd(Number(t.price)))}</strong></span>`).join(''):'<small>No underlying targets entered yet</small>'}</div></div><div class="saved-idea-actions"><button type="button" class="btn btn-primary" data-action="restore-saved-idea" data-plan-id="${esc(idea.id)}" data-account-id="${esc(a.id)}" ${full?'disabled':''}>Restore</button><button type="button" class="draft-remove" data-action="delete-saved-idea" data-plan-id="${esc(idea.id)}" data-account-id="${esc(a.id)}" title="Permanently delete this saved idea" aria-label="Delete ${esc(identity)}">×</button></div></article>`;
 }).join(''):'<p class="preview-prompt">No saved ideas yet. Use Save for later on any active idea.</p>'}</div><div class="modal-actions"><button type="button" class="btn btn-outline" data-action="close-dialog">Done</button></div>`;
}
function openSavedIdeas(){
 dialog('Saved ideas','QUICK SIZE CHECK',savedIdeasMarkup(account()));
}
function restoreSavedIdea(id,accountId){
 if(account().id!==accountId)return showToast('Portfolio changed. Reopen Saved ideas.');
 const result=restorePlannerIdea(plannerDrafts,plannerSavedIdeas,accountId,id);
 if(!applyPlannerMove(result))return;
 $('editorDialog').close();expandedPlanId=id;selectedPreviewId=null;chainFetchToken++;
 renderPlanner(analytics());
 const idea=plannerIdeas().find(x=>x.id===id);
 if(idea){
  queueListedExpirations(idea,true);
  const timing=intradayTiming(idea,new Date(),state.customClosed||[]);
  if(draftContract(idea)&&idea.expiry>=today()&&(!timing||timing.session&&!timing.expired))void refreshDraftPremium(idea);
  [...document.querySelectorAll('.draft-idea')].find(x=>x.dataset.draftId===id)?.scrollIntoView?.({block:'center',behavior:'smooth'});
 }
 showToast('Idea restored with saved targets. Review the contract and fresh pricing.');
}
function removeSavedIdea(id,accountId){
 if(account().id!==accountId)return showToast('Portfolio changed. Reopen Saved ideas.');
 const idea=(plannerSavedIdeas[accountId]||[]).find(x=>x.id===id);
 if(!idea)return;
 confirmIdeaDeletion('Delete saved idea?',idea,'This permanently removes this saved idea and its scenario. Recorded trades and open positions are not affected.',()=>{
  if(account().id!==accountId)return showToast('Portfolio changed. Reopen Saved ideas.');
  if(!applyPlannerMove(deleteSavedPlannerIdea(plannerDrafts,plannerSavedIdeas,accountId,id)))return;
  $('dialogBody').innerHTML=savedIdeasMarkup(account());renderPlanner(analytics());
  $('dialogBody').querySelector('button:not(:disabled)')?.focus();
 });
}
function confirmIdeaDeletion(title,idea,message,onDelete){
 const box=$('ideaDeleteDialog');
 $('ideaDeleteTitle').textContent=title;
 $('ideaDeleteIdentity').textContent=[normalizeTicker(idea.ticker)||idea.name||'Untitled idea',idea.expiry,idea.strike?money(idea.strike)+' '+(idea.optionType||'Call'):''].filter(Boolean).join(' · ');
 $('ideaDeleteMessage').textContent=message;
 box.returnValue='';
 box.addEventListener('close',()=>{if(box.returnValue==='delete')onDelete();},{once:true});
 box.showModal();
}
function dropPlannerIdea(draftId,renderAfter=true){
 const ideas=plannerIdeas();const index=ideas.findIndex(x=>x.id===draftId);
 if(index<0)return;
 cancelDraftQuote(ideas[index]);ideas.splice(index,1);
 tickerInputOrigins.delete(draftId);
 if(selectedPreviewId===draftId)selectedPreviewId=null;
  if(expandedPlanId===draftId)expandedPlanId=null;
 if(!ideas.length&&!(plannerSavedIdeas[account().id]||[]).length)ideas.push(defaultPlanIdea(uid(),account().stressPct,false));
 persistPlannerDrafts();if(renderAfter)renderPlanner(analytics());
}
function beginPlannedPosition(draftId){
 const draft=plannerIdeas().find(x=>x.id===draftId);
 if(!draft)return showToast('That draft is no longer present.');
 updateQuickPremium(draft);
 if(contractNotListed(draft))return showToast('Strike not found in listing. Verify the contract before recording.');
 if(!draftContract(draft))return showToast('Enter a valid ticker, expiry, strike and call/put before recording.');
 const m=analytics(),candidate=calculatePlanBasket([draft],m.account,m.availableCad,m.positions).rows[0];
 if(!candidate?.valid||!candidate.qty)return showToast(candidate?.reason||'Set the number of additional contracts before recording.');
 const pref=structuredClone({...draft,draftId,...draftContract(draft),plannedLossPct:candidate.plannedLossPct??'',analysisCapturedAt:new Date().toISOString()});
 if(draft.modeledPremium||!draft.priceManual&&(Number(draft.marketMid)>0||draft.premiumDriver==='price')){pref.price='';showToast('Indicative/model premium is for planning only. Enter the actual fill.');}
 if(candidate.positionId)return addFill(candidate.positionId,pref);
 plannerPrefill=pref;
 addPosition();
}
// Called only after the ledger is successfully saved; keeping the idea is the safe default.
function finishDraftRecord(pref,qty){
 if(!pref?.draftId)return;
 const draft=plannerIdeas().find(x=>x.id===pref.draftId);
 if(!draft||draftContractKey(draft)!==draftContractKey(pref))return;
 const m=analytics(),matches=openContractMatches(pref,m.positions,m.account.id);
 if(matches.length===1)draft.plannedLossPct=String(matches[0].position.plannedLossPct??'');
 if(draft.autoQty!==undefined)draft.autoQty=false;
 draft.qty=String(remainingDraftQuantity(draft.qty,qty));
 draft.feeManual=false;draft.fee=estimateOrderFee(account(),'BUY',draft.qty).toFixed(2);
 persistPlannerDrafts();renderPlanner(analytics());
 dialog('Entry recorded','TRADE IDEA',`<p class="modal-intro"><strong>${qty} contract${qty===1?'':'s'} recorded.</strong> ${draft.qty} planned additional contracts remain. Keep the idea active, save it for later, or close just the idea (your position stays open).</p><div class="modal-actions"><button type="button" class="btn btn-outline" data-action="close-recorded-idea" data-plan-id="${esc(draft.id)}">Close idea</button><button type="button" class="btn btn-outline" data-action="park-recorded-idea" data-plan-id="${esc(draft.id)}">Save for later</button><button type="button" class="btn btn-primary" data-action="close-dialog" autofocus>Keep idea open</button></div>`);
}
// Synchronize the user-confirmed estimate back to matching local drafts only.
function syncPositionLossToDrafts(id){
 const m=analytics(),x=m.positions.find(x=>x.position.id===id);
 if(!x||!x.metrics.qty||openContractMatches(x.position,m.positions,m.account.id).length!==1)return;
 const value=String(x.position.plannedLossPct??'');let changed=false;
 for(const idea of plannerIdeas(m.account.id))if(draftContractKey(idea)===draftContractKey(x.position)&&String(idea.plannedLossPct??'')!==value){idea.plannedLossPct=value;changed=true;}
 if(changed){persistPlannerDrafts();renderPlanner(m);}
}
function applyPlannedLoss(p,pct,source){
 const n=recordPlanEdit(p,{plannedLossPct:pct},{date:today(),source});
 if(n.includes('plannedLossPct'))p.plannedLossEditedAt=new Date().toISOString();
 return n.length>0;
}
function account(){return state.accounts.find(a=>a.id===activeAccountId)||state.accounts[0];}
function asOf(){return asOfOverride||today();}
function analytics(){return calculateAccount(state,account().id,asOf());}
const IDB_NAME='swing-risk-desk-recovery-v1';
function openRecovery(){return new Promise((resolve,reject)=>{if(!('indexedDB' in globalThis)){reject(new Error('IndexedDB unavailable'));return;}
 const req=indexedDB.open(IDB_NAME,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('snapshots'))req.result.createObjectStore('snapshots');};
 req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
let recoveryWriteQueue=Promise.resolve();
async function writeRecovery(snapshot){try{const db=await openRecovery();await new Promise((resolve,reject)=>{const t=db.transaction('snapshots','readwrite');t.objectStore('snapshots').put(snapshot,'latest');t.oncomplete=resolve;t.onerror=()=>reject(t.error);});db.close();}catch(err){console.warn('Secondary local recovery unavailable',err);}}
async function recoverFromIndexedDb(){try{const db=await openRecovery();const backup=await new Promise((resolve,reject)=>{const r=db.transaction('snapshots','readonly').objectStore('snapshots').get('latest');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});db.close();
  if(backup&&(!initiallyHadLocalRecord||Number(backup.revision)>maxRevisionObserved)&&!userEditedSinceStartup){
    if(!initiallyHadLocalRecord||confirm('A newer recovery copy was found on this device. Restore it instead of the older browser copy?')){
      state=normalize(backup);activeAccountId=preferredAccountId();rememberAccount();maxRevisionObserved=Math.max(maxRevisionObserved,state.revision||0);
      localStorage.setItem(STORAGE_KEY,JSON.stringify(state));render();showToast('Recovered your latest local data copy. Download an external backup.');
    }
  }
 }catch(err){console.warn('Recovery check unavailable',err);}}
let userEditedSinceStartup=false;
let cloudController=null;

const isMarketLinked=p=>String(p?.externalId||p?.id||'').startsWith('market-state:v1:');
async function deskBridgeCall(action,data={}){
 const token=await cloudController.bridgeToken();
 const response=await fetch('https://qgfahvkcbdqfmjbpxgec.supabase.co/functions/v1/risk-bridge',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',apikey:'sb_publishable_W3B9JwUFJ8KvlzkN6YqUOA_EuRMtfk8',Authorization:'Bearer '+token},body:JSON.stringify({...data,action}),signal:AbortSignal.timeout(15000)});
 const out=await response.json();if(!response.ok)throw Error(out.error||'Market State connection unavailable');return out;
}
let deskPairAccount=null;
function renderRiskBridgeSettings(a){
 const panel=$('riskBridgeSettings');if(!panel)return;
 panel.hidden=!isIntraday(a);
 if(!isIntraday(a)||deskPairAccount===a.id)return;
 deskPairAccount=a.id;
 const button=$('riskBridgeIssue'),copy=$('riskBridgeCopy'),disable=$('riskBridgeDisable'),value=$('riskBridgeCode'),status=$('riskBridgeStatus');
 value.value='';value.hidden=true;copy.hidden=true;status.textContent='';
 button.onclick=async()=>{button.disabled=true;try{const r=await deskBridgeCall('issue',{portfolioId:a.id});if(deskPairAccount!==a.id)return;value.value=r.code;value.hidden=false;copy.hidden=false;status.textContent='Code expires in 10 minutes.';}catch(e){status.textContent=e.message;}finally{button.disabled=false;}};
 copy.onclick=async()=>{try{await navigator.clipboard.writeText(value.value);status.textContent='Copied. Paste into Market State Settings.';}catch{value.focus();value.select();status.textContent='Select and copy the code.';}};
 disable.onclick=async()=>{if(!confirm('Disconnect this portfolio from Market State? Both apps retain all records and existing risk.'))return;disable.disabled=true;try{await deskBridgeCall('disable',{portfolioId:a.id});status.textContent='Disconnected. All records retained.';value.value='';value.hidden=true;copy.hidden=true;}catch(e){status.textContent=e.message;}finally{disable.disabled=false;}};
}
let linkedReceiptTimer;
function showLinkedReceipt(message){
 const banner=$('linkedReceiptBanner');if(!banner)return;
 banner.textContent=message;banner.classList.add('show');clearTimeout(linkedReceiptTimer);
 linkedReceiptTimer=setTimeout(()=>banner.classList.remove('show'),3000);
}
function capacityRingColor(used,isOver=false){return isOver||used>100?'#f87171':used>=60?'#facc15':'#75dec0';}
function notifyLinkedReceipts(){
 const owner=cloudController?.ownerId;if(!owner)return;
 const key='swing-risk-desk:linked-receipts:v1:'+owner;
 let seen;try{seen=new Set(JSON.parse(localStorage.getItem(key)||'[]'));}catch{seen=new Set();}
 const received=state.positions.filter(p=>isMarketLinked(p)&&!seen.has(p.id));
 if(!received.length)return;
 for(const p of received)seen.add(p.id);
 try{localStorage.setItem(key,JSON.stringify([...seen]));}catch{}
 const last=received.at(-1),a=state.accounts.find(x=>x.id===last.accountId);
 showLinkedReceipt(received.length>1?received.length+' trades received from Market State':('Trade received · '+last.ticker+' '+last.strike+' '+last.optionType+' · '+(a?.name||'0DTE')));
}

function replaceFromCloud(snapshot){
 state=normalize(snapshot);maxRevisionObserved=Math.max(maxRevisionObserved,Number(state.revision)||0);
 activeAccountId=state.accounts.some(a=>a.id===activeAccountId)?activeAccountId:preferredAccountId();rememberAccount();
 writeLocalWithoutRevision();render();notifyLinkedReceipts();
}
let cloudAuthNoticeShown=false;
function updateCloudStatus({message,tone,user,configured,ready,googleEnabled=false,googleIdentity='unlinked',authNotice=''}){
 plannerCloud?.connect();
 const el=$('cloudStatus');if(!el)return;
 el.textContent=message;el.dataset.tone=tone;
 $('cloudAccount').textContent=user||'';
 $('cloudSignedIn').hidden=!user;
 $('cloudGoogleConnected').hidden=!user||googleIdentity==='unlinked';
 $('cloudGoogleConnectedLabel').textContent=googleIdentity==='linked'?'Google linked':'Google identity needs review';
 $('cloudLinkGooglePanel').hidden=!user||!googleEnabled||googleIdentity!=='unlinked';
 $('cloudLinkGoogle').disabled=!ready||!googleEnabled||!user||googleIdentity!=='unlinked';
 $('cloudAuthNotice').textContent=authNotice;
 $('cloudAuthNotice').hidden=!authNotice;
 if(authNotice&&!cloudAuthNoticeShown){cloudAuthNoticeShown=true;switchTab('settings');}
 if(!authNotice)cloudAuthNoticeShown=false;
 $('cloudSignInForm').hidden=Boolean(user);
 $('cloudAuthChoices').hidden=Boolean(user);
 $('cloudGoogleSignIn').disabled=!configured||!googleEnabled;
 $('cloudGoogleHint').textContent=googleEnabled?'Use your existing Google account.':'Google sign-in is not enabled yet; use email below.';
 $('cloudEmailHint').textContent=googleEnabled?'Open the one-time link in the same browser and device where you requested it.':'A secure one-time link will be emailed to you.';
 $('cloudSignOut').hidden=!user;
 $('cloudSyncNow').disabled=!user;
 $('cloudEmail').disabled=!configured;
 $('cloudSignIn').disabled=!configured;
 // The top bar is truthful: local saves are not necessarily saved to the cloud yet.
 if(ready&&tone==='good')$('saveStatus').innerHTML='<span class="saved-dot"></span>Cloud saved';
 else if(tone==='bad'||(ready&&tone==='warning'))$('saveStatus').innerHTML='<span class="saved-dot"></span>Cloud not synced';
}

function writeLocalWithoutRevision(){try{localStorage.setItem(STORAGE_KEY,JSON.stringify(state));const snapshot=structuredClone(state);recoveryWriteQueue=recoveryWriteQueue.catch(()=>{}).then(()=>writeRecovery(snapshot));updateBackupBadge();return true;}
 catch(err){$('saveStatus').textContent='Storage blocked: download backup';showToast('Browser storage failed. Download a JSON backup immediately.');return false;}}
function updateBackupBadge(){const badge=$('backupStatus');const dirty=(state.revision||0)>(state.lastBackupRevision||0);
 if(badge)badge.innerHTML=dirty?`<strong class="neg">Backup needed:</strong> ${Math.max(1,(state.revision||0)-(state.lastBackupRevision||0))} change(s) since your last download. Data is only on this device until you save the full JSON elsewhere.`:`<strong>Backup ${state.lastBackupAt?'exported':'not yet exported'}:</strong> ${state.lastBackupAt?esc(fmtDate(state.lastBackupAt.slice(0,10),true)):'Download a copy before relying on this ledger.'} — remember to store it in Google Drive.`;
 $('saveStatus').innerHTML=`<span class="saved-dot"></span>${dirty?'Backup needed':'Saved locally'}`;}
function mergeStoredLockouts(){try{const persisted=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');for(const a of state.accounts){const other=persisted?.accounts?.find(x=>x.id===a.id);if(other)mergeIntradayLockouts(a,other);}}catch{}}
function save(){mergeStoredLockouts();userEditedSinceStartup=true;state.revision=Math.max(Number(state.revision)||0,maxRevisionObserved)+1;maxRevisionObserved=state.revision;state.lastSavedAt=new Date().toISOString();const ok=writeLocalWithoutRevision();if(ok)cloudController?.changed();return ok;}
// Local changes are immediate, but a second application sees them only after
// the guarded cloud save. Do not imply acknowledgement on a local-only save.
let riskSyncSequence=0;
function confirmRiskCloudSave(label,accountId,check=()=>true){
 const id=++riskSyncSequence;
 showToast(label+' · syncing to cloud…');
 void (async()=>{
  let ok=false;try{ok=!!await cloudController?.flush();}catch{}
  if(id!==riskSyncSequence||account().id!==accountId)return;
  const a=state.accounts.find(x=>x.id===accountId);
  showToast(ok&&a&&check(a)?label+' · cloud saved':ok?'Cloud history changed. Review the current settings or trade before acting.':label+' · local only; use Rules & data → Sync now if not synced.');
 })();
}
function showToast(message){const t=$('toast');t.textContent=message;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),3200);}
function activeBidTotals(accountId,day=today()){
 const orders=[];
 let premiumUsd=0;
 for(const idea of plannerDrafts[accountId]||[]){
  const premium=activeBidPremium(idea);
  if(premium===null||idea.expiry<day)continue;
  const quantity=idea.activeBid.quantity??Number(idea.qty);
  orders.push({idea,premium,quantity});
  if(Number.isSafeInteger(quantity)&&quantity>0)premiumUsd+=premium*quantity*100;
 }
 return {count:orders.length,premiumUsd,orders};
}
function renderPortfolioOptions(selectedId){
 const day=today();
 const totals=activeBidTotals(selectedId,day);
 const summaryCount=$('plannerActiveBidCount'),summaryPremium=$('plannerActiveBidPremium');
 if(summaryCount)summaryCount.textContent=String(totals.count);
 if(summaryPremium)summaryPremium.textContent=cad(totals.premiumUsd*account().fx);
 const styled=globalThis.CSS?.supports('appearance','base-select');
 const trigger=styled?'<button type="button"><selectedcontent></selectedcontent></button>':'';
 const swingCounts=new Map();
 const accounts=new Map(state.accounts.map(a=>[a.id,a]));
 for(const position of state.positions){
  const portfolio=accounts.get(position.accountId);
  if(portfolio&&!isIntraday(portfolio)&&calculatePosition(position,portfolio,day).qty>0){
   swingCounts.set(portfolio.id,(swingCounts.get(portfolio.id)||0)+1);
  }
 }
 const options=state.accounts.map(a=>{
  const bids=activeBidTotals(a.id,day).count;
  const swings=swingCounts.get(a.id)||0;
  const bidLabel=bids?`${bids} active ${bids===1?'bid':'bids'}`:'';
  const swingLabel=swings?`${swings} open swing ${swings===1?'position':'positions'}`:'';
  const bidBadge=bids?`<span class="portfolio-bid-count" aria-label="${bidLabel}">${bids}</span>`:'';
  const swingBadge=swings?`<span class="portfolio-swing-count" aria-label="${swingLabel}">${swings}</span>`:'';
  const label=`<span class="portfolio-option-name">${esc(a.name)}</span>${swingBadge}${bidBadge}`;
  const accessibleName=[a.name,swingLabel,bidLabel].filter(Boolean).join(' · ');
  return {id:a.id,name:a.name,accessibleName,label};
 });
 const select=$('accountSelect'),fallback=$('portfolioFallback');
 select.hidden=!styled;
 fallback.hidden=Boolean(styled);
 select.innerHTML=trigger+options.map(({id,name,accessibleName,label})=>
  `<option value="${esc(id)}" ${id===selectedId?'selected':''} aria-label="${esc(accessibleName)}">${styled?label:esc(name)}</option>`
 ).join('');
 const current=options.find(a=>a.id===selectedId);
 const caret='<span class="portfolio-caret" aria-hidden="true"></span>';
 const menuMarkup=options.map(({id,label})=>`<button type="button" data-portfolio-id="${esc(id)}" ${id===selectedId?'aria-current="true"':''}>${label}</button>`).join('');
 const updatePicker=(trigger,menu,markup)=>{
  if(trigger.innerHTML!==markup)trigger.innerHTML=markup;
  if(menu.dataset.markup!==menuMarkup){menu.innerHTML=menuMarkup;menu.dataset.markup=menuMarkup;}
 };
 if(!styled)updatePicker($('portfolioFallbackTrigger'),$('portfolioFallbackOptions'),(current?.label||'')+caret);
 for(const prefix of ['compact','positions','settings']){
  const trigger=$(prefix+'PortfolioTrigger');
  trigger.title=current?.name||'';
  trigger.setAttribute('aria-label','Switch portfolio · '+(prefix==='settings'?current?.accessibleName:current?.name||''));
  const label=prefix==='settings'?current?.label:`<span class="portfolio-option-name">${esc(current?.name||'')}</span>`;
  updatePicker(trigger,$(prefix+'PortfolioOptions'),(label||'')+caret);
 }
}
function render(){const a=account();if(!a)return;
  renderPortfolioOptions(a.id);
  const day=asOf();
  $('asOfDate').value=day;
  const m=calculateAccount(state,a.id,day);
  renderedRiskDay=day;
  const clock=m.intraday?intradayRiskClock(Date.now(),state.customClosed):null;
  const planning=m.intraday&&!asOfOverride?intradayPlanningMetrics(state,a.id):m;
  renderedPlanningDay=planning.asOf;renderedMarketOpen=clock?.marketOpen??null;
  $('asOfCaption').textContent=m.intraday?(planning.asOf!==m.asOf?'Risk preview for '+fmtDate(planning.asOf,true)+' · session history '+fmtDate(m.asOf,true):asOfOverride?'Selected session · Eastern time':clock.marketOpen?'Daily risk · Eastern time':'Outside market hours · Eastern time'):`${m.asOf!==day?`Showing last session ${fmtDate(m.asOf)} / `:''}NYSE equity-option sessions`;
  renderOverview(planning,m);
  renderPositions(m,planning);
  renderHistory(m);
  renderSettings(a);
  for(const t of document.querySelectorAll('.tab')){t.classList.toggle('active',t.dataset.tab===activeTab);t.setAttribute('aria-current',t.dataset.tab===activeTab?'page':'false');}
  for(const v of document.querySelectorAll('.view'))v.hidden=v.id!==`view-${activeTab}`;
  updateDeskScroll();
  if(!m.intraday||activeTab==='positions')schedulePositionQuotes(m);
}

function easternClock(){return new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date());}
function updateModeSettings(f){
 const intra=f.elements.namedItem('portfolioType')?.value==='0dte';
 for(const id of ['swingWindowField','swingIdeaPolicyField','swingIdeaCapField','swingPolicyHelp'])$(id).hidden=intra;
 $('intradayCapModeField').hidden=!intra;$('intradayRulesStatus').hidden=!intra;
 const fixed=f.elements.namedItem('intradayCapMode')?.value!=='pool';
 $('perTradeRiskField').hidden=!intra||!fixed;
 const input=f.elements.namedItem('perTradeRiskPct');if(input)input.disabled=!intra||!fixed;
 $('dailyGoalField').hidden=!intra;$('portfolioRiskLabel').textContent=intra?'DAILY LOSS LIMIT (%)':'FIVE-SESSION RISK (%)';
}
function tplIntradayEquity(m){
 return `<strong>TRACKED ACCOUNT EQUITY</strong> <span class="equity-tracker-value">${cad(m.currentEquityCad)}</span> <span class="equity-tracker-detail">Opening equity: ${cad(m.startEquityCad)} · Today net P/L: ${cad(m.dayPnlCad)} · Daily limits based on opening equity</span>`;
}
function lockoutEndsLabel(lock){
 const dt=new Date(lock.untilMs);
 const label=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit',hour12:true}).format(dt);
 return (torontoToday(dt)===today()?'':fmtDate(torontoToday(dt))+' · ')+label+' ET';
}
function updateRiskLockoutClock(){
 const a=account();if(!a)return;
 // Follow the ET date even when a tab stays open overnight. An intentionally
 // selected historical date stays pinned until the user returns to Today.
 if(isIntraday(a)&&!asOfOverride){const clock=intradayRiskClock(Date.now(),state.customClosed);if(renderedRiskDay!==clock.day||renderedPlanningDay!==clock.planningDay||renderedMarketOpen!==clock.marketOpen){render();return;}}
 const now=Date.now(),lock=activeIntradayLockout(a,now);
 const key=a.id+'|'+(lock?.untilMs||'');
 if(key!==renderedLockoutKey){render();return;}
 if(lock)$('riskLockoutLabel').textContent='Locked · '+lockoutCountdown(lock.untilMs,now);
}
function lockCurrentIntradayRisk(){
 mergeStoredLockouts();
 const a=account(),day=today(),now=Date.now();
 if(!isIntraday(a)||!isSession(day,state.customClosed))return showToast('Choose a 0DTE portfolio on a trading day.');
 if(isIntradayRiskLocked(a,now))return showToast('Risk is already locked until the timer expires.');
 const closePassed=now>=easternClockMs(day,16);
 const body=`<form class="risk-lockout-form"><p class="modal-intro">Choose how long to block new risk in <strong>${esc(a.name)}</strong>. Existing positions, exits and broker reconciliation stay accessible. Once confirmed, the timer cannot be cancelled early.</p><div class="modal-grid">${selectField('LOCKOUT DURATION','duration',[['all-day','All day · until 4:00 PM ET'],['custom','Custom · minutes']],closePassed?'custom':'all-day')}<div id="lockoutMinutesField">${field('DURATION (MINUTES)','minutes','number',15,{min:1,max:1440,step:1})}</div></div><p id="lockoutDurationPreview" class="lockout-duration-preview" role="status"></p>${formEnd('Confirm lockout')}</form>`;
 const f=dialog('Lock out new risk','0DTE · RISK CONTROL',body);
 const duration=f.elements.namedItem('duration'),minutes=f.elements.namedItem('minutes');
 const update=()=>{
  const custom=duration.value==='custom';
  $('lockoutMinutesField').hidden=!custom;minutes.disabled=!custom;minutes.required=custom;
  try{const untilMs=intradayLockoutEnd(today(),duration.value,minutes.value,Date.now());$('lockoutDurationPreview').textContent='Unlocks automatically at '+lockoutEndsLabel({untilMs})+'.';f.querySelector('button[type="submit"]').disabled=false;}
  catch(e){$('lockoutDurationPreview').textContent=e.message;f.querySelector('button[type="submit"]').disabled=true;}
 };
 duration.addEventListener('change',update);minutes.addEventListener('input',update);update();
 f.addEventListener('submit',e=>{e.preventDefault();try{
  mergeStoredLockouts();const current=account();
  if(current.id!==a.id||!isSession(today(),state.customClosed))throw Error('The selected trading session changed. Reopen the lockout dialog.');
  const previous=structuredClone(state);
  if(!lockIntradayRisk(current,today(),duration.value,minutes.value,Date.now()))throw Error('Risk is already locked.');
  if(!save()){state=previous;throw Error('Lockout could not be saved. Please retry.');}
  $('editorDialog').close();render();
  const lock=activeIntradayLockout(account());showToast(lock?'Risk locked until '+lockoutEndsLabel(lock)+'.':'Lockout has ended.');
 }catch(err){f.querySelector('.modal-error').textContent=err.message;}});
}
function intradayHistoryButtons(p,iconOnly=false){
 const h=intradayHistoryStatus(state,p.accountId,p.id);
 if(!h.position)return '';
 const undoTitle='Undo last '+esc(h.undoLabel||'manual execution')+' ('+h.undoCount+' available)';
 const redoTitle='Redo '+esc(h.redoLabel||'manual execution')+' ('+h.redoCount+' available)';
 const undoIcon='<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12"/></svg>';
 const redoIcon='<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 14 5-5-5-5m5 5H10a6 6 0 0 0 0 12"/></svg>';
 return '<span class="intraday-history-buttons'+(iconOnly?' history-icon-only':'')+'"><button type="button" class="btn-mini" data-action="intraday-undo" data-id="'+esc(p.id)+'" title="'+undoTitle+'" aria-label="'+undoTitle+'" '+(h.canUndo?'':'disabled')+'>'+(iconOnly?undoIcon:'↶ Undo')+'</button><button type="button" class="btn-mini" data-action="intraday-redo" data-id="'+esc(p.id)+'" title="'+redoTitle+'" aria-label="'+redoTitle+'" '+(h.canRedo?'':'disabled')+'>'+(iconOnly?redoIcon:'↷ Redo')+'</button></span>';
}
function undoneIntradayMarkup(m,onlyToday=false){
 const undone=undoneIntradayPositions(state,m.account.id,m.asOf).filter(p=>!onlyToday||p.expiry===m.asOf);
 return undone.map(p=>'<article class="intraday-trade intraday-undone"><div><strong>'+esc(p.ticker)+' '+esc(p.strike)+(p.optionType==='Put'?'P':'C')+'</strong><small>'+esc(p.expiry)+' · entry undone · excluded from risk and P/L</small></div><div></div><div>'+intradayHistoryButtons(p,true)+'</div></article>').join('');
}
function handleIntradayHistory(id,direction,confirmation=null){
 if(!isIntraday(account())&&analytics().asOf!==onOrBeforeSession(today(),state.customClosed||[]))throw Error('Return to Today to correct executions.');
 const linked=state.positions.find(p=>p.id===id)||state.archive.find(x=>x.kind==='position'&&x.positionId===id&&!x.restoredAt)?.record;
 const isReturn=isMarketLinked(linked)&&direction==='undo'&&!linked.exits?.length;
 if(isReturn){
  const accountId=account().id,fingerprint=JSON.stringify(linked);
  if(!confirmation){
   if($('editorDialog').open)return;
   const f=dialog('Undo Desk submission?','ERRONEOUS PROVISIONAL ENTRY',`<p class="modal-intro"><strong>${esc(linked.ticker)} ${esc(linked.strike)}${linked.optionType==='Put'?'P':'C'}</strong></p><p class="modal-intro">Confirm only if this entry was recorded in error and no actual execution remains unaccounted for. This releases the eligible provisional reserve and retains the original Desk record and Market State journal.</p><form>${formEnd('Confirm undo')}</form>`);
   f.addEventListener('submit',e=>{e.preventDefault();if(f.dataset.confirming==='true')return;f.dataset.confirming='true';const submit=f.querySelector('button[type="submit"]');submit.disabled=true;try{handleIntradayHistory(id,direction,{accountId,fingerprint});$('editorDialog').close();}catch(err){f.querySelector('.modal-error').textContent=err.message;f.dataset.confirming='false';submit.disabled=false;}});
   return;
  }
  if(confirmation.accountId!==accountId||confirmation.fingerprint!==fingerprint)throw Error('The position or portfolio changed. Cancel and review the current trade.');
 }else if(confirmation)throw Error('The entry changed. Cancel and review the current trade.');
 const result=applyIntradayHistory(state,account().id,id,direction,{confirmedErroneous:isReturn});
 const previous=state;state=result.next;
 if(!save()){state=previous;throw Error('Correction could not be saved.');}
 if(activeTab==='positions')positionFilter='all';
 render();const label=(direction==='undo'?'Undid ':'Redid ')+result.label+' · risk recalculated';
 if(isReturn){const accountId=account().id;confirmRiskCloudSave(label,accountId,()=>!state.positions.some(p=>p.id===id&&p.accountId===accountId)&&state.archive.some(x=>x.positionId===id&&x.record?.accountId===accountId&&x.marketStateReturn&&!x.restoredAt&&!x.redoDiscardedAt));}
 else if(isIntraday(account()))confirmRiskCloudSave(label,account().id);
 else showToast(label+'.');
}

function intradayGoalMarkup(m,live){
 if(!live)return '';
 const g=dailyGoalProgress(m.account,m);
 // Goal configuration is exclusively in portfolio settings.
 if(!g)return '';
 const achieved=g.achieved,open=m.positions.some(x=>x.metrics.qty>0);
 const title=achieved?'Daily goal reached!':'Daily profit goal';
 const msg=achieved?(open?'Protect the day. Manage your remaining contracts.':'Protect the day. Finish your session.'):(cad(g.remainingCad)+' remaining to goal');
 const art=achieved
  ?'<svg viewBox="0 0 64 64" fill="none" aria-hidden="true"><circle cx="32" cy="32" r="24" fill="#e5bf65" fill-opacity=".12" stroke="#e5bf65" stroke-opacity=".6"/><path d="M23 17h18v10c0 9-4 13-9 13s-9-4-9-13V17Z" fill="#edcf83" stroke="#f8dda1" stroke-width="1.5"/><path d="M23 20h-8v5c0 7 4 10 10 10M41 20h8v5c0 7-4 10-10 10" stroke="#edcf83" stroke-width="2.5" stroke-linecap="round"/><path d="M32 40v8m-8 0h16" stroke="#edcf83" stroke-width="3" stroke-linecap="round"/><path d="m32 21 1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6L32 21Z" fill="#795b26"/><path d="M8 9v8m-4-4h8M55 6v9m-4.5-4.5h9M55 47v8m-4-4h8" stroke="#f3d18b" stroke-width="1.7" stroke-linecap="round"/><path d="m10 39-3 4m45-10 5-2m-39 23 3 4" stroke="#86dfbd" stroke-width="2.5" stroke-linecap="round"/></svg>'
  :'<svg viewBox="0 0 64 64" fill="none" aria-hidden="true"><circle cx="32" cy="32" r="24" stroke="#48746e" stroke-width="4"/><circle cx="32" cy="32" r="24" stroke="#75dec0" stroke-width="4" pathLength="100" stroke-dasharray="'+g.progressPct+' 100" transform="rotate(-90 32 32)" stroke-linecap="round"/><path d="M22 33l7 7 13-15" stroke="#9ed6c2" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
 return '<section class="intraday-goal'+(achieved?' goal-achieved':'')+'" aria-label="Daily profit goal" aria-live="polite"><div class="intraday-goal-art">'+art+'</div><div class="intraday-goal-copy"><div class="overline">'+(achieved?'✦ TARGET ACHIEVED':'DAILY PROFIT TARGET')+'</div><h2>'+esc(title)+'</h2><p>'+esc(msg)+'</p></div><div class="intraday-goal-value"><strong class="'+(g.pnlCad<0?'neg':'pos')+'">'+(g.pnlCad>0?'+':'')+cad(g.pnlCad)+' <small>/ '+cad(g.targetCad)+'</small></strong><span>'+((g.returnPct>=0?'+':'')+g.returnPct.toFixed(2))+'% / '+Number(g.goalPct).toFixed(2).replace(/\.?0+$/,'')+'% goal</span><div class="intraday-goal-track" role="progressbar" aria-label="Daily profit goal progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+Math.round(g.progressPct)+'"><span style="width:'+g.progressPct+'%"></span></div><small class="intraday-goal-basis">'+'Opening equity · Net realized P/L after fees</small></div></section>';
}

function intradayPolicyStatus(m){
 const p=intradayRiskPolicy(m.account,m.session),policy=p.effectiveMode==='pool'?'Flexible daily pool':('Fixed '+p.effectiveTradePct+'% per trade');
 const effective='Effective '+fmtDate(m.asOf)+': '+p.effectiveDailyPct+'% daily ('+cad(m.budgetCad)+') · '+policy+(p.effectiveMode==='fixed'?' ('+cad(m.perTradeCapCad)+')':'');
 const saved=p.mode==='pool'?'Flexible daily pool':('Fixed '+p.fixedPct+'% per trade');
 return effective+(m.session?' · Limits frozen for this date.':' · Uses saved portfolio rules.')+(p.pending?' Saved for future sessions: '+p.savedDailyPct+'% daily · '+saved+'. Existing losses, reserves and lockouts stay intact.':'');
}
function priceClearGlyph(){return '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m7 20-4-4a2 2 0 0 1 0-3l9-9a2 2 0 0 1 3 0l6 6a2 2 0 0 1 0 3l-7 7H7Z"/><path d="m9 8 8 8M14 20h8"/></svg>';}
function priceRefreshGlyph(){return '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5M19.2 12A7.5 7.5 0 1 0 17 18"/></svg>';}
function priceDirectionMarkup(){return '<span class="price-direction" data-price-direction="" role="img" aria-label="No pricing direction selected"></span>';}
function renderPriceDirection(root,direction,animate=false){
 const arrow=root?.querySelector('[data-price-direction]');if(!arrow)return;
 if(arrow.dataset.priceDirection!==direction){
  arrow.classList.remove('price-flow-once');for(const input of root.querySelectorAll('.price-source-once'))input.classList.remove('price-source-once');
  arrow.dataset.priceDirection=direction;
  arrow.setAttribute('aria-label',direction==='price'?'Premium projects underlying':direction==='underlying'?'Underlying projects premium':direction==='auto'?'Automatic market pricing':'No pricing direction selected');
  const path=direction==='price'?'M19 12H5m0 0 5-5M5 12l5 5':direction==='underlying'?'M5 12h14m0 0-5-5m5 5-5 5':direction==='auto'?'M4 9h16m0 0-3-3m3 3-3 3M20 15H4m0 0 3-3m-3 3 3 3':'';
  arrow.innerHTML=path?'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>':'';
 }
 if(animate&&['price','underlying'].includes(direction)){
  const field=root.querySelector('[name="'+(direction==='price'?'price':'scenarioSpot')+'"]');
  arrow.classList.remove('price-flow-once');for(const input of root.querySelectorAll('.price-source-once'))input.classList.remove('price-source-once');void arrow.offsetWidth;
  arrow.classList.add('price-flow-once');field?.classList.add('price-source-once');
 }
}
let intradayEntryView=null;
function renderIntradayPanel(m,actual=m){
 let a=m.account;
 const root=$('intradayPanel'),key=a.id+'|'+m.asOf;
 const live=m.asOf===today()&&isSession(today(),state.customClosed);
 const upcoming=m.asOf!==actual.asOf,clock=intradayRiskClock(Date.now(),state.customClosed);
 const draft=intradayDrafts.get(key)||{ticker:'QQQ',optionType:'Call',strike:'',qty:'0',autoQty:true,price:'',plannedLossPct:'',stressMultiple:'2',stressPct:String(a.stressPct),underlyingAtEntry:'',underlyingInvalidation:'',notes:''};
 const trades=sortPositions(actual.positions.filter(x=>x.position.fills.some(f=>f.date===actual.asOf)||x.position.exits.some(t=>t.date===actual.asOf)),'recent',actual.asOf);
 const prior=m.positions.some(x=>x.metrics.qty>0&&x.position.expiry<m.asOf);
 let displayAvailable=m.availableCad;
 const capacity=Math.max(0,Math.min(displayAvailable,m.perTradeCapCad||0));
 const policy=intradayRiskPolicy(a,m.session);
 const lock=activeIntradayLockout(a),locked=!!lock;
 const canRecord=live&&!locked&&(!!m.session||m.startEquityCad>0);
 const recordLabel=()=>canRecord?'Record entry':locked?'Risk locked':upcoming?'Next-session preview':!isSession(m.asOf,state.customClosed)?'Market closed':!live?'Select today to record':'Set starting equity';
 const focus=document.activeElement,existing=intradayEntryView;
 // A new portfolio/session or lockout must still immediately replace the old
 // entry form and enforce its new permissions. Same-session risk changes
 // update the live metrics without detaching a user's edit.
 const preserve=activeTab==='dashboard'&&calculatorEditingControl(focus)&&root.contains(focus)&&
  existing?.key===key&&existing.form.isConnected&&intradayDrafts.has(key)&&
  existing.locked===locked&&existing.live===live&&existing.upcoming===upcoming;
 if(!preserve&&intradayStudio)closeIntradayStudio();
 const allocationStatus=intradayPolicyStatus(m)+(clock.marketOpen?' · Changes during trading hours take effect '+fmtDate(clock.nextSession,true)+'.':upcoming?' · Outside market hours: changes update this preview immediately.':m.asOf!==today()?' · Editing portfolio defaults, not this historical date.':'');
 const riskHeader=`<div class="section-head section-head-compact"><div><div class="overline">0DTE · ${esc(fmtDate(m.asOf,true))}</div><h2>Quick entry & daily risk</h2></div><div class="intraday-trade-allowance${locked?' risk-allowance-locked':''}"><small>Available Risk for This Trade</small><strong class="${capacity<=0?'neg':''}">${locked?'LOCKED · <span>'+cad(capacity)+'</span>':cad(capacity)}</strong></div></div>
 ${prior?'<p class="neg">An expired position has not been reconciled. Resolve before taking new risk; recording actual fills is still allowed.</p>':''}
  ${locked?'<div class="intraday-lock-notice" role="status"><strong>SESSION LOCKED — NO NEW ENTRIES</strong><span>Manage existing positions only. New risk reopens automatically at '+esc(lockoutEndsLabel(lock))+'.</span></div>':''}
 ${upcoming?'<p class="help-line">Next-session preview · No new entries in this view. Today’s attempts and existing positions are preserved. '+(clock.session?'<button type="button" class="btn btn-subtle" data-action="view-completed-intraday">Review completed session / record actual fill</button>':'')+'</p>':''}
 `;
 const capMarkup=`<form id="intradayCapForm" class="planner-cap-policy intraday-cap-policy" aria-label="0DTE risk allocation">
 <label>Risk allocation <select name="allocation" aria-label="0DTE risk allocation policy"><option value="fixed" ${policy.mode==='fixed'?'selected':''}>Fixed per-trade cap</option><option value="pool" ${policy.mode==='pool'?'selected':''}>Flexible daily pool</option></select></label>
 <label class="intraday-fixed-risk" ${policy.mode==='pool'?'hidden':''}>Fixed % of opening equity <input name="fixedRisk" type="number" min="0" max="99.9" step="0.1" value="${esc(policy.fixedPct)}" ${policy.mode==='pool'?'disabled':''} required></label>
 <button type="submit" class="btn btn-outline">Save allocation</button>
 <span class="planner-cap-policy-help" id="intradayAllocationStatus" aria-live="polite">${esc(allocationStatus)}</span>
 </form>`;
 const entryMarkup=`<form id="intradayEntryForm" class="intraday-entry-form${locked?' entry-locked':''}">
 <div class="intraday-studio-head">
  <button type="button" class="draft-toggle" id="intradayExpand" aria-label="Expand entry calculator" aria-expanded="false" aria-controls="intradayEntryFields" title="Expand entry calculator" hidden>+</button>
  <div class="intraday-studio-summary" id="intradayStudioSummary" hidden></div>
  <div class="draft-actions intraday-studio-actions"><button type="button" class="draft-preview-btn" id="intradayAnalyze" aria-pressed="false" aria-controls="optionPreview">Analyze %</button><button type="button" class="draft-chain-btn" id="intradayChain" aria-pressed="false" aria-controls="optionPreview" title="Compare call and put volume, open interest and indicative quotes for this expiration">View chain</button></div>
 </div>
 <div id="intradayEntryFields"><p class="draft-analysis-error" id="intradayAnalysisError" role="alert" hidden></p><div class="form-grid quick-contract-row">
 ${field('TICKER','ticker','text',draft.ticker,{maxlength:12,required:'required'})}
 ${selectField('TYPE','optionType',[['Call','Call'],['Put','Put']],draft.optionType)}
 ${field('EXPIRATION','expiry','date',m.asOf,{readonly:'readonly',title:'Same-day expiration for this entry'})}
 ${field('STRIKE','strike','number',draft.strike,{min:.01,step:.01,required:'required'})}
 <div class="quote-price-pair"><div class="quick-spot-field"><label for="intradayScenarioSpot"><span>UNDERLYING (USD)</span></label><div class="price-input-with-clear"><input id="intradayScenarioSpot" type="number" inputmode="decimal" name="scenarioSpot" min="0.01" step="any" value="${esc(draft.scenarioSpot||'')}"><button type="button" class="price-clear-icon" data-clear-intraday-price="underlying" aria-label="Clear underlying" title="Clear underlying; clear both to restore market pricing">${priceClearGlyph()}</button><button type="button" class="price-clear-icon price-refresh-icon" data-refresh-intraday-price="underlying" aria-label="Refresh underlying market price" title="Fetch current underlying and project premium" ${!live||upcoming||locked?'disabled':''}>${priceRefreshGlyph()}</button></div><small class="quick-price-note" data-intraday-spot-source></small></div>
 <div class="draft-premium-field"><label for="intradayPremium"><span>PREMIUM (USD)</span></label><div class="price-input-with-clear"><input id="intradayPremium" type="number" inputmode="decimal" name="price" min="0.0001" step="0.0001" required value="${esc(draft.price)}"><button type="button" class="price-clear-icon" data-clear-intraday-price="premium" aria-label="Clear premium" title="Clear premium; clear both to restore market pricing">${priceClearGlyph()}</button><button type="button" class="price-clear-icon price-refresh-icon" id="intradayOpeningRefresh" data-refresh-intraday-price="price" aria-label="Refresh premium market price" title="Fetch qualified option midpoint and project underlying" ${!live||upcoming||locked?'disabled':''}>${priceRefreshGlyph()}</button></div><small class="quick-price-note" data-intraday-premium-source></small></div>${priceDirectionMarkup()}</div>
 <label class="draft-fee-field"><span>FEES (USD)</span><input name="fee" type="number" readonly value="${esc(estimateOrderFee(a,'BUY',Number(draft.qty)).toFixed(2))}"></label>
 </div><details class="draft-quote-detail"><summary>Quote details</summary><div class="draft-quote-body"><label class="quick-iv-field"><span>IV override (%)</span><input name="openingIv" type="number" min="0.01" max="1000" step="any" value="${esc(draft.openingIv||'')}" placeholder="Auto"></label><div><span>Pricing assumptions</span><strong>Calendar time · 4% rate · 0% dividend</strong></div><div class="quote-diagnostics-grid" data-quote-diagnostics></div><p id="intradayOpeningResult" role="status">Refresh for market inputs or enter IV manually.</p><small>Raw indicative quotes may be stale or rejected. Not executable OPRA quotes. Use both eraser icons consecutively to restore automatic market pricing.</small><button type="button" class="btn btn-outline quote-copy" data-copy-quote-diagnostics>Copy quote diagnostics</button></div></details><div class="form-grid quick-risk-row">
 ${field('EST. LOSS %','plannedLossPct','number',draft.plannedLossPct,{min:0,max:100,step:.1,placeholder:'e.g. 25'})}
 ${field('STRESS ×','stressMultiple','number',draft.stressMultiple??'2',{min:1,step:'any',required:'required'})}
 ${field('STRESS RISK %','stressPct','number',draft.stressPct,{min:0,max:100,step:'any',readonly:'readonly'})}
 <label><span>QTY <button class="fee-reset-mini" type="button" id="intradayAutoQty">Auto</button></span><input name="qty" type="number" inputmode="numeric" min="0" max="99999" step="1" required value="${esc(draft.qty)}"></label>
 <div class="quick-available"><label><span>CAD AVAILABLE</span><input readonly data-risk-room aria-label="CAD available" value="${esc(cad(locked?0:capacity))}"></label><small data-sizing aria-live="polite"></small></div>
 </div><div class="form-grid quick-time-row">${field('ENTRY TIME ET (auto if blank)','time','time',draft.time||'',{step:1})}</div>
 <div id="intradayEstimate" class="intraday-estimate" aria-live="polite"></div>
 <details><summary>Optional underlying levels</summary><div class="form-grid">${field('UNDERLYING ENTRY','underlyingAtEntry','number',draft.underlyingAtEntry,{min:0,step:.01})}${field('INVALIDATION','underlyingInvalidation','text',draft.underlyingInvalidation,{maxlength:200})}</div></details>
 <details ${TRADE_PLAN_NOTE_KEYS.some(k=>draft[k])?'open':''}><summary>Trade plan (optional)</summary><div class="form-grid">${tradePlanNotesMarkup(draft)}</div></details>
  <p class="help-line">SPX same-day weeklies use the SPXW broker root. Calculator does not save or reserve risk until Record entry. Use actual fill premium after executing in IBKR. Estimates include round-trip fees; stress is not a guaranteed stop.</p>
 <div class="modal-actions"><button type="button" class="btn btn-subtle" id="intradayClear">Clear</button><button type="submit" class="btn btn-primary" ${canRecord?'':'disabled'}>${recordLabel()}</button></div><div class="modal-error neg" role="alert"></div></div></form>`;
 const preserveCap=preserve&&$('intradayCapForm')?.contains(focus);
 if(preserve){
  $('intradayRiskHead').innerHTML=riskHeader;
  if(preserveCap)$('intradayAllocationStatus').textContent=allocationStatus;
  else $('intradayCapForm').outerHTML=capMarkup;
 }else root.innerHTML='<div id="intradayRiskHead">'+riskHeader+'</div>'+capMarkup+entryMarkup;
 $('intradayAttemptsPanel').innerHTML=`<div class="section-head section-head-compact"><h3>Today’s attempts (${trades.length})</h3><span class="intraday-sort-hint">Most recent activity first</span></div>
 <div class="intraday-trades">${trades.length?trades.map(({position:p,metrics:z})=>`<article class="intraday-trade"><div><strong>${esc(p.ticker)} ${esc(p.strike)}${p.optionType==='Put'?'P':'C'}</strong><small>${esc(p.fills[0]?.time||'')} ET · ${z.qty?esc(z.qty)+'/'+esc(z.attemptEntryQty)+' open':'Flat'} · ${p.fills.every(f=>f.broker?.sourceKey)&&p.exits.every(e=>e.broker?.sourceKey)?'IBKR verified':'Pending IBKR sync'}</small></div><div><strong class="${z.realizedTotal<0?'neg':'pos'}">${cad(z.realizedTotal)}</strong><small>${formattedReturn(z.realizedReturnPct)} · reserve ${cad(z.reserveCad)}</small></div><div>${z.qty?`<button type="button" class="btn-mini emph" data-action="close-position" data-id="${esc(p.id)}">Record exit</button>`:''}<button type="button" class="btn-mini" data-action="edit-position" data-id="${esc(p.id)}">Edit plan</button><button type="button" class="btn-mini" data-action="view-position" data-id="${esc(p.id)}">Details</button>${intradayHistoryButtons(p,true)}</div></article>`).join(''):'<div class="empty-state">No recorded attempts for this session.</div>'}${undoneIntradayMarkup(actual,true)}</div><p class="help-line">Undo / redo the last five manually recorded entry or exit actions per attempt. IBKR-verified executions are protected.</p>
 <section class="intraday-eod"><div><div class="overline">END OF DAY</div><h3>Reconcile IBKR executions</h3><p class="help-line">After your final trade, upload the complete session CSV to verify fills, prices, times and commissions. Matched executions update the existing attempt; ambiguous matches stay pending.</p></div><button type="button" class="btn btn-outline" data-action="import-ibkr">Import daily IBKR CSV</button></section>`;
 if(!preserveCap){
 const capForm=root.querySelector('#intradayCapForm'),capSelect=capForm.elements.namedItem('allocation'),fixedInput=capForm.elements.namedItem('fixedRisk');
 capSelect.addEventListener('change',()=>{const flexible=capSelect.value==='pool';fixedInput.disabled=flexible;fixedInput.closest('label').hidden=flexible;});
 capForm.addEventListener('submit',event=>{event.preventDefault();try{
  const current=account();
  if(current.id!==a.id||!isIntraday(current))throw Error('Portfolio changed. Reopen the allocation control.');
  const patch=intradayPolicyPatch(capSelect.value,fixedInput.value),editClock=freezeBeforeIntradayRuleEdit(state,current.id,patch);
  const changed=Number(current.perTradeRiskPct??1.5)!==patch.perTradeRiskPct;
  Object.assign(current,patch);if(!save())return;if(changed&&!editClock.marketOpen)asOfOverride=null;render();
  const effective=calculateAccount(state,current.id,editClock.planningDay);
  const pending=intradayRiskPolicy(current,effective.session).pending;
  const label=pending?'Allocation saved; effective '+fmtDate(editClock.nextSession,true)+'. Current session cap unchanged.':'Risk allocation saved. Daily ceiling and existing risk unchanged.';
  confirmRiskCloudSave(label,a.id,x=>Number(x.perTradeRiskPct)===patch.perTradeRiskPct&&Number(x.fixedPerTradeRiskPct)===patch.fixedPerTradeRiskPct);
 }catch(err){showToast(err.message);}});
 }
 if(preserve){existing.refresh(m,actual);return;}
 const f=root.querySelector('#intradayEntryForm'),box=root.querySelector('#intradayEstimate');
 const values=()=>Object.fromEntries(new FormData(f));
 let autoQty=draft.autoQty!==false,estimatedPremium=Boolean(draft.estimatedPremium),driver=draft.pricingDriver||'',pricing=draft.pricing||null,lastClear=draft.pricingLastClear||'',marketAnchor=draft.marketAnchor||'',refreshIntent=null;
 let lastScenario=null;
 const preview=()=>{const d=values(),sizing=sizeIntradayDraft(a,m,{...d,autoQty},locked);
 const inputs=f.elements;
 inputs.stressPct.value=String(sizing.stress);
 if(autoQty&&document.activeElement!==inputs.qty)inputs.qty.value=String(sizing.qty);
 inputs.fee.value=estimateOrderFee(a,'BUY',Number(inputs.qty.value)).toFixed(2);
 f.querySelector('[data-risk-room]').value=cad(sizing.room);
 f.querySelector('[data-sizing]').textContent=locked?'Risk locked':!sizing.valid?'Enter premium and loss to size':(autoQty?'Auto':'Recommended')+' · '+sizing.recommended+(sizing.recommended===0?' · No contract fits':'')+(sizing.extra==null?'':' · +'+cad(sizing.extra)+' for 1 more contract');
 Object.assign(d,values(),{autoQty,estimatedPremium,pricingDriver:driver,pricing,pricingLastClear:lastClear,marketAnchor});intradayDrafts.set(key,d);
 if(intradayStudio&&optionPanelMode==='analyze'){
  const idea=intradayStudio.idea;
  if(d.price!==idea.price||d.qty!==idea.qty||d.fee!==idea.fee)closeIntradayStudio();
 }
 const e=entryEstimate(a,m,{qty:d.qty,price:d.price,plannedLossPct:d.plannedLossPct,stressPct:d.stressPct});
 const pctLabel=v=>v===null||v===undefined?'—':v.toFixed(2)+'% of equity';
 const metric=(label,value,sub,style='')=>'<div class="intraday-estimate-metric '+style+'"><div class="intraday-estimate-label">'+label+'</div><strong>'+value+'</strong><div class="intraday-estimate-sub">'+sub+'</div></div>';
 const plannedStyle=e?.plannedOver?'loss-over':e?.plannedCad!==null&&e?.plannedCad!==undefined?'loss-within':'';
 const stressStyle=e?.stressOver||e?.dailyOver||e?.strictOver?'stress-over':'';
 const size=metric('Total position size',e?usd(e.premiumUsd):'—',e?cad(e.premiumCad)+' · '+pctLabel(e.premiumAccountPct):'Contracts × premium × 100','position-size');
 const dailyRiskRemaining=Math.max(0,e?.availableCad??displayAvailable);
 const remainingLabel='<small class="planned-daily-remaining" title="Remaining daily risk budget before this entry">of '+money(dailyRiskRemaining)+' CAD</small>';
 const plan=metric('Planned loss',(e?.plannedCad!=null?cad(e.plannedCad):'—')+remainingLabel,e?.plannedCad!=null?pctLabel(e.plannedAccountPct):'Enter planned loss %','planned-loss '+plannedStyle);
 const stress=metric('Stressed loss',e?cad(e.stressCad):'—',e?pctLabel(e.stressAccountPct):'Estimated stress scenario','stressed-loss '+stressStyle);
 const notes=[];
 if(e){
  if(e.plannedOver)notes.push('Planned loss exceeds trade allowance.');
  if(e.dailyOver)notes.push('Estimated risk exceeds remaining daily capacity.');
  if(e.strictOver)notes.push('Full-premium reserve exceeds trade allowance.');
  else if(e.stressOver)notes.push('Stress risk exceeds trade allowance.');
  if(!e.plannedOver&&e.plannedCad!==null)notes.push('Planned loss within trade allowance.');
  if(e.fullExposureOver)notes.push('Full premium exceeds allowance; actual loss may exceed plan.');
  notes.push('Entry debit incl. estimated buy fees: '+usd(e.debitUsd)+'. Full exposure incl. estimated fees: '+cad(e.maxExposureCad)+'.');
  notes.push('Risk reserved against daily limit: '+cad(e.reserveCad)+'; daily capacity after reserve: '+cad(e.afterCad)+'.');
 }else notes.push('Enter quantity and premium to calculate position size and estimated loss.');
 box.innerHTML='<div class="intraday-estimate-grid">'+size+plan+stress+'</div><p class="intraday-estimate-footnote'+(e?.over?' estimate-caution':'')+'">'+esc(notes.join(' '))+'</p>';
 };
 intradayEntryView={key,form:f,locked,live,upcoming,refresh(next,nextActual){
  m=next;actual=nextActual;a=next.account;displayAvailable=next.availableCad;
  const submit=f.querySelector('button[type="submit"]'),allowed=live&&!locked&&(!!next.session||next.startEquityCad>0);
  submit.disabled=!allowed;
  submit.textContent=allowed?'Record entry':locked?'Risk locked':upcoming?'Next-session preview':!isSession(next.asOf,state.customClosed)?'Market closed':!live?'Select today to record':'Set starting equity';
  preview();
 }};
 function openStudio(mode){
  if(locked||!f.isConnected||account().id!==a.id)return;
  if(intradayStudio&&optionPanelMode===mode){closeIntradayStudio(true);return;}
  const d=values(),ticker=normalizeTicker(d.ticker);
  const idea={id:'intraday-'+key,ticker:ticker==='SPX'?'SPXW':ticker,expiry:m.asOf,
   strike:d.strike,optionType:d.optionType,qty:d.qty,price:d.price,fee:d.fee,priceManual:true};
  if(!atmRangeKey(idea)){showToast('Enter a valid ticker.');f.elements.ticker.focus();return;}
  if(mode==='analyze'){
   const held=openContractMatches(idea,actual.positions,a.id);
   const heldQty=held.length===1?held[0].metrics.qty:0;
   const issues=analysisInputIssues(idea,heldQty);
   if(!issues.length&&!draftContract(idea))issues.push(['strike','Strike']);
   if(issues.length){
    const message=$('intradayAnalysisError');
    message.textContent='Enter '+issues.map(x=>x[1]).join(', ')+' to analyze returns.';message.hidden=false;
    for(const [name] of issues){
     const input=f.elements[name];
     input?.setAttribute('aria-invalid','true');input?.setAttribute('aria-errormessage',message.id);
     if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)input?.animate?.([{boxShadow:'0 0 0 4px var(--red)'},{boxShadow:'0 0 0 0 transparent'}],{duration:425,iterations:2});
    }
    f.elements[issues[0][0]]?.focus();return;
   }
   quickViews.set(idea,{mode:heldQty&&!(Number(d.qty)>0&&Number(d.price)>0)?'held':'buy'});
  }
  const contractKey=draftContractKey(idea);
  if(mode==='analyze'){
   const p=ensurePreview(idea);
   if(lastScenario?.contractKey===contractKey){
    p.targets=lastScenario.preview.targets;
    p.intradayMinutes=lastScenario.preview.intradayMinutes;
   }
   lastScenario={contractKey,preview:p};
  }
  if(Number(d.openingIv)>0)Object.assign(ensurePreview(idea),{ivPct:d.openingIv,ivManual:true});
  cancelDraftQuote(intradayStudio?.idea);
  clearIntradayAnalysisError();
  setIntradayStudioControls(mode,idea);
  intradayStudio={idea,openStudio,pick(side,strike){
   if(!f.isConnected||locked)return;
   closeIntradayStudio(true);
   if(Number(f.elements.strike.value)===strike&&f.elements.optionType.value===side)return;
   f.elements.optionType.value=side;f.elements.strike.value=String(strike);
   // Never carry a different contract's fill into the new selection.
   f.elements.price.value='';autoQty=true;invalidatePricing();preview();void refreshIntradayPricing();
  }};
  selectedPreviewId=idea.id;optionPanelMode=mode;chainFetchToken++;
  chainSide=idea.optionType;optionChainRange='nearby';quoteRefreshMessage='';quoteConnectionState='unknown';
  renderOptionPreview();$('optionPreview').scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  if(mode==='chain'){void ensureAtmRange(idea);void refreshOptionChain();}else void refreshOptionQuote();
 }
 function clearIntradayAnalysisError(){
  f.querySelectorAll('[aria-errormessage="intradayAnalysisError"]').forEach(input=>{input.removeAttribute('aria-invalid');input.removeAttribute('aria-errormessage');});
  $('intradayAnalysisError').hidden=true;
 }
 $('intradayExpand').onclick=()=>closeIntradayStudio(true);
 $('intradayAnalyze').onclick=()=>openStudio('analyze');
 $('intradayChain').onclick=()=>openStudio('chain');
 const refreshButtons=[...f.querySelectorAll('[data-refresh-intraday-price]')],openingResult=f.querySelector('#intradayOpeningResult');
 const spotNote=f.querySelector('[data-intraday-spot-source]'),premiumNote=f.querySelector('[data-intraday-premium-source]');
 let openingToken=0,loading=false,pendingPriceUpdate=null;
 const editingPrice=()=>f.contains(document.activeElement)&&['price','scenarioSpot','openingIv','qty'].includes(document.activeElement.name);
 const currentContract=()=>{const c=draftContract(values());return c?.ticker==='SPX'?{...c,ticker:'SPXW'}:c;};
 const currentModel=()=>{const c=currentContract(),v=values(),manualIv=Number(v.openingIv)>0&&Number(v.openingIv)<=1000;
  const exact=pricing?.symbol===buildOCCSymbol(c)?pricing:null;
  if(exact?.listingStatus==='not-found')return null;
  return quickPremiumModel(c,{contractSymbol:exact?.symbol,preview:{ivPct:manualIv?v.openingIv:exact?.ivPct,ivManual:manualIv,ivLowPct:exact?.ivLowPct,ivHighPct:exact?.ivHighPct,confidence:exact?.confidence,quoteAt:exact?.ivAt||exact?.quoteAt}},new Date(),state.customClosed||[]);
 };
 const reprice=()=>{
  const c=currentContract(),now=new Date(),closed=state.customClosed||[],pre=isQuickPremarket(now,closed),model=currentModel(),v=values();
  const exact=pricing?.symbol===buildOCCSymbol(c)?pricing:null,trade=exact?.trade;
  let range=null,source='';
  const openingTime=quickOpeningValuationLabel(model,now);
  if(driver==='price'){
   const implied=impliedQuickUnderlying(model,c,v.price);
   f.elements.scenarioSpot.value=implied==null?'':implied.toFixed(2);
   spotNote.textContent=implied==null?(Number(v.price)>0?'Estimate unavailable':''):'Est. underlying'+(openingTime?' · at open '+openingTime:'');
   premiumNote.textContent=estimatedPremium?(marketAnchor==='price'?'Indicative mid · sizing only':'Reference premium · sizing only'):'';
  }else{
   if(driver!=='underlying')f.elements.scenarioSpot.value=trade?String(trade.price):'';
   spotNote.textContent=driver==='underlying'?(marketAnchor==='underlying'?'Market underlying · source':'Manual underlying'):trade?(!usableQuickSpot(trade,now,closed)?'Stale underlying':'Market underlying'):'';
   const spot=Number(f.elements.scenarioSpot.value);
   const q=assessMidpoint(c,exact?.diagnostic?.raw,now,closed);
   const mid=q.eligible?String(Math.round(q.mid*10000)/10000):'';
   const availableModel=usableQuickSpot(trade,now,closed)&&!!model;
   const selection=resolveQuickPremium({premiumDriver:driver,marketMid:mid,modeledPremium:estimatedPremium?'Estimated premium':undefined,contractSymbol:exact?.symbol},
    {spot,model,opening:pre||!!model?.opening,autoModel:availableModel},q.eligible);
   if(selection){
    f.elements.price.value=selection.price||'';
    estimatedPremium=Number(selection.price)>0;
    premiumNote.textContent=estimatedPremium?(selection.label?(model.opening?'Est. at open'+(openingTime?' · '+openingTime:''):'Est. premium')+(model.quoteRange?' · low confidence':'')+' · sizing only':'Indicative mid'+(q.session!=='regular'?' · '+q.session:'')+' · sizing only'):(Number(v.scenarioSpot)>0||exact?'Estimate unavailable':'');
   }else if(estimatedPremium){f.elements.price.value='';estimatedPremium=false;premiumNote.textContent='Estimate unavailable';}
   if(model&&spot>0&&(driver==='underlying'||availableModel&&!q.eligible))range=model.range(spot);
  }
  if(driver==='price'&&model&&Number(f.elements.scenarioSpot.value)>0)range=model.range(Number(f.elements.scenarioSpot.value));
  const bounded=model?.quoteRange&&Number(f.elements.scenarioSpot.value)>0&&(driver||range)?model.quoteRange(Number(f.elements.scenarioSpot.value)):null;
  if(model)source='IV '+model.ivPct.toFixed(1)+'%'+(model.manual?' (manual)':model.ivAt?' · quote date '+fmtDate(torontoToday(new Date(model.ivAt))):'')+ (range?' · IV ±20%: '+usd(range.low)+'–'+usd(range.high):'');
  const method=driver==='price'?(marketAnchor==='price'?'Market midpoint → estimated underlying':estimatedPremium?'Reference premium → estimated underlying':'Manual premium → estimated underlying'):driver==='underlying'?(marketAnchor==='underlying'?'Market underlying → theoretical premium':'Manual underlying → theoretical premium'):premiumNote.textContent||'No price selected';
  renderQuoteDiagnostics(f.querySelector('[data-quote-diagnostics]'),{...(exact?.diagnostic||{}),contract:c,symbol:buildOCCSymbol(c),trade,model,spot:f.elements.scenarioSpot.value,premium:f.elements.price.value,method,ivSource:exact?.ivSource,ivAt:exact?.ivAt,confidence:exact?.confidence,manualDriver:driver,marketAnchor,usableSpot:usableQuickSpot(trade,now,closed),closed});
  openingResult.textContent=[exact?.listingStatus==='not-found'?'Strike not found in listing; verify with broker':'',source,bounded?'Historical bid/ask IV range: '+usd(bounded.low)+'–'+usd(bounded.high)+' · low confidence':'',model?.manual?'':exact?.ivSource,exact?.confidence&&'Confidence '+exact.confidence,exact?.mid>0?'Reference mid '+usd(exact.mid):'',exact?.quoteAt?'Quote '+analysisTime(exact.quoteAt):'',trade?'Underlying '+analysisTime(trade.at)+' · '+(trade.feed||''): '',!model?(estimatedPremium&&!driver&&exact?.mid>0?'Midpoint available; IV needed only for scenario calculations.':'Model unavailable · refresh or enter IV manually.') :'',estimatedPremium?'Enter actual fill premium before recording.':''].filter(Boolean).join(' · ');
 };
 const setRefreshing=busy=>{for(const b of refreshButtons){b.disabled=busy||!live||upcoming||locked;b.setAttribute('aria-busy',String(busy));}};
 const directionNow=(animate=false)=>renderPriceDirection(f,pricingDirection(driver,{premium:f.elements.price.value,modeled:/^Est\./.test(premiumNote.textContent)||driver==='underlying'}),animate);
 const invalidatePricing=()=>{lastClear='';marketAnchor='';refreshIntent=null;openingToken++;loading=false;pendingPriceUpdate=null;pricing=null;setRefreshing(false);f.elements.scenarioSpot.value='';spotNote.textContent='';openingResult.textContent='Contract changed · refresh quote.';renderQuoteDiagnostics(f.querySelector('[data-quote-diagnostics]'),{contract:currentContract(),symbol:buildOCCSymbol(currentContract())});f.elements.openingIv.value='';f.elements.strike.classList.remove('strike-not-listed');f.elements.strike.title='';if(estimatedPremium){f.elements.price.value='';estimatedPremium=false;}driver=Number(f.elements.price.value)>0?'price':'';premiumNote.textContent='';directionNow();};
 async function refreshIntradayPricing(anchor=''){
  const c=currentContract(),symbol=buildOCCSymbol(c);
  if(!symbol||!live||upcoming||locked||loading)return;
  const intent=anchor?{anchor}:null;if(intent)refreshIntent=intent;
  const token=++openingToken;pendingPriceUpdate=null;loading=true;setRefreshing(true);
  const get=async path=>{try{const response=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(22000)});return response.ok?await response.json():null;}catch{return null;}};
  const requestedAt=new Date().toISOString();
  const [quote,stock]=await Promise.all([get('/api/option-quote?symbol='+encodeURIComponent(symbol)+'&pricing=1&curve=1'),get('/api/underlying-price?symbol='+encodeURIComponent(c.ticker))]);
  if(!f.isConnected||token!==openingToken||account().id!==a.id||draftContractKey(currentContract())!==draftContractKey(c))return;
  loading=false;setRefreshing(false);
  const exact=recover(symbol,quote),now=new Date();
  const notListed=exact?.listingStatus==='not-found';
  f.elements.strike.classList.toggle('strike-not-listed',notListed);
  f.elements.strike.title=notListed?'Not found in provider listing; verify contract with broker':'';

  const trades=[c.ticker!=='SPXW'&&stock?.ticker===c.ticker?stock:null,exact?{price:exact.spotUsd,at:exact.underlyingAt,feed:exact.spotFeed||'iex'}:null].filter(t=>Number.isFinite(Number(t?.price))&&Number(t.price)>0&&Number.isFinite(Date.parse(t.at))&&Date.parse(t.at)<=+now).sort((x,y)=>Date.parse(y.at)-Date.parse(x.at));
  const old=pricing?.symbol===symbol?pricing:null,assessed=assessMidpoint(c,quote,now,state.customClosed||[]);
  const oldIvTime=Date.parse(old?.ivAt||old?.quoteAt);
  const prior=!notListed&&old&&Number(old.ivPct)>0&&Number.isFinite(oldIvTime)&&isQuickPremarket(now,state.customClosed||[])&&torontoToday(new Date(oldIvTime))===onOrBeforeSession(dayOffset(today(),-1),state.customClosed||[]);
  pricing={symbol,diagnostic:{raw:quote,recovered:exact,requestedAt,receivedAt:new Date().toISOString()},listingStatus:exact?.listingStatus,trade:trades[0]||old?.trade||null,ivPct:exact?.ivPct??(prior?old.ivPct:null),ivAt:exact?.ivPct?(exact.ivAt||exact.quoteAt):(prior?(old.ivAt||old.quoteAt):null),ivLowPct:exact?.ivPct?exact.ivLowPct:prior?old.ivLowPct:null,ivHighPct:exact?.ivPct?exact.ivHighPct:prior?old.ivHighPct:null,confidence:exact?.confidence,ivSource:exact?.ivPct?exact.ivSource:(prior?old.ivSource:null),quoteAt:exact?.quoteAt,mid:assessed.eligible?assessed.mid:null};
  const apply=()=>{
  if(!f.isConnected||token!==openingToken||account().id!==a.id||draftContractKey(currentContract())!==draftContractKey(c))return;
  pendingPriceUpdate=null;
  const applyAnchor=intent&&refreshIntent===intent;
  if(applyAnchor){
   refreshIntent=null;
   const selected=marketRefreshAnchor(anchor,{midpoint:assessed.eligible?assessed.mid:null,spot:pricing.trade?.price,spotUsable:usableQuickSpot(pricing.trade,now,state.customClosed||[])});
   driver=selected.driver;marketAnchor=driver;estimatedPremium=false;f.elements.price.value='';f.elements.scenarioSpot.value='';
   if(driver==='price'){f.elements.price.value=String(Math.round(Number(selected.value)*10000)/10000);estimatedPremium=true;}
   if(driver==='underlying')f.elements.scenarioSpot.value=selected.value;
  }
  if(driver==='price'&&!Number(f.elements.price.value)||driver==='underlying'&&!Number(f.elements.scenarioSpot.value))driver='';
  if(!driver&&Number(f.elements.price.value)>0&&!estimatedPremium)driver='price';
  reprice();preview();directionNow(Boolean(applyAnchor));
  };
  // Explicit refresh requests may still set their selected anchor unless an
  // intervening user input cancelled that intent. Automatic responses must
  // never rewrite an active input's native edit buffer.
  if(editingPrice()&&!(intent&&refreshIntent===intent)){pendingPriceUpdate=apply;preview();}
  else apply();
 }
 f.addEventListener('focusout',event=>{
  if(!['price','scenarioSpot','openingIv','qty'].includes(event.target.name))return;
  setTimeout(()=>{
   if(!f.isConnected||editingPrice())return;
   if(pendingPriceUpdate)pendingPriceUpdate();else preview();
  },0);
 });
 for(const button of refreshButtons)button.addEventListener('click',()=>{lastClear='';void refreshIntradayPricing(button.dataset.refreshIntradayPrice);});
 f.addEventListener('click',event=>{
  const button=event.target.closest('[data-clear-intraday-price]');
  if(!button||locked)return;
  closeIntradayStudio();
  const next=quickPriceClear(button.dataset.clearIntradayPrice,{underlying:f.elements.scenarioSpot.value,premium:f.elements.price.value,lastClear});
  refreshIntent=null;marketAnchor='';lastClear=next.lastClear;driver=next.driver;
  if(driver==='price'){f.elements.scenarioSpot.value='';f.elements.price.value=next.retained;}
  else if(driver==='underlying'){f.elements.scenarioSpot.value=next.retained;f.elements.price.value='';estimatedPremium=false;}
  else {f.elements.scenarioSpot.value='';f.elements.price.value='';estimatedPremium=false;}
  reprice();preview();directionNow(true);
  if(next.refresh||!currentModel())void refreshIntradayPricing();
 });
 f.addEventListener('desk-open',()=>{if(pricing&&f.isConnected)void refreshIntradayPricing();});
 f.addEventListener('input',event=>{
  const name=event.target.name;
  if(['ticker','optionType','strike','price','scenarioSpot','openingIv','qty','plannedLossPct','stressMultiple'].includes(name)){closeIntradayStudio();clearIntradayAnalysisError();}
  if(['price','scenarioSpot','openingIv','ticker','strike','optionType'].includes(name)){lastClear='';refreshIntent=null;if(name!=='openingIv')marketAnchor='';}
  if(name==='qty')autoQty=false;
  else if(['price','scenarioSpot','openingIv','plannedLossPct','stressMultiple'].includes(name))autoQty=true;
  if(['ticker','strike','optionType'].includes(name))invalidatePricing();
  if(name==='price'){driver='price';estimatedPremium=false;reprice();}
  if(name==='scenarioSpot'){driver='underlying';estimatedPremium=false;reprice();}
  if(name==='openingIv'||(!driver&&pricing&&!['ticker','strike','optionType','price','scenarioSpot'].includes(name)))reprice();
  preview();directionNow();
 });
 f.addEventListener('change',event=>{
  if(['ticker','strike','optionType','price','scenarioSpot','openingIv'].includes(event.target.name)&&!currentModel())void refreshIntradayPricing();
 });
 if(driver||pricing||estimatedPremium)reprice();else renderQuoteDiagnostics(f.querySelector('[data-quote-diagnostics]'),{contract:currentContract(),symbol:buildOCCSymbol(currentContract())});
 directionNow();
 f.querySelector('#intradayAutoQty').addEventListener('click',()=>{closeIntradayStudio();autoQty=true;preview();});preview();
 if(locked)f.querySelectorAll('input,select,textarea,button').forEach(el=>{el.disabled=true;});
 root.querySelector('#intradayClear').addEventListener('click',()=>{intradayDrafts.delete(key);render();});
 f.addEventListener('submit',e=>{e.preventDefault();const err=f.querySelector('.modal-error');try{
 if(estimatedPremium)throw Error('Enter your actual broker fill premium before recording. Indicative and modeled premiums are for sizing only.');
 if(upcoming)throw Error('Next-session preview is not an execution date. Review the completed session to record actual fills.');
 mergeStoredLockouts();const current=analytics();if(isIntradayRiskLocked(current.account))throw Error('Risk locked. No new positions until the timer expires.');if(current.account.id!==a.id||current.asOf!==m.asOf||current.asOf!==today()||!isSession(today(),state.customClosed))throw Error('Choose today’s trading session.');
 const d=values(),ticker=String(d.ticker).trim().toUpperCase();if(!/^[A-Z][A-Z0-9.-]{0,11}$/.test(ticker))throw Error('Enter the IBKR option root, e.g. QQQ or SPXW.');
 const strike=requireRange(d.strike,.01,1e6,'Strike'),q=requireRange(d.qty,1,99999,'Contracts'),price=requireRange(d.price,.0001,1e5,'Premium'),stress=requireRange(sizeIntradayDraft(a,current,{...d,autoQty:false}).stress,0,100,'Stress %'),plan=d.plannedLossPct===''?null:requireRange(d.plannedLossPct,0,100,'Planned loss %');
 requireRange(d.stressMultiple,1,1e9,'Stress multiplier');
 if(!Number.isInteger(q))throw Error('Contracts must be a whole number.');
 const contract={ticker:ticker==='SPX'?'SPXW':ticker,optionType:d.optionType,strike,expiry:current.asOf};if(!draftContractKey(contract))throw Error('Enter a valid contract strike.');
 if(current.positions.some(x=>x.metrics.qty>0&&draftContractKey(x.position)===draftContractKey(contract)))throw Error('An open attempt already uses this contract. Close it or reconcile scale-ins through IBKR.');
 const est=entryEstimate(a,current,{qty:q,price,plannedLossPct:plan,stressPct:stress});
 // Outside a manual lockout, actual execution logging remains possible even when estimated risk exceeds the plan. Reconcile actual broker fills during lockout.
 const time=d.time||easternClock(),id=uid();
 const toSeconds=v=>{const [h,min,s]=String(v||'').split(':').map(Number);return h*3600+min*60+(s||0);};
 if(current.positions.some(x=>draftContractKey(x.position)===draftContractKey(contract)&&x.position.fills.some(t=>t.date===current.asOf&&Math.abs(toSeconds(t.time)-toSeconds(time))<=180&&Number(t.qty)===q&&Math.abs(Number(t.price)-price)<=.0100001)))throw Error('A matching entry was already recorded near this time. Review Today’s attempts; do not duplicate it.');
 const fill={id:uid(),date:current.asOf,time,qty:q,price,fee:estimateOrderFee(a,'BUY',q),fx:a.fx,feeEstimated:true,underlyingAtEntry:optional(d.underlyingAtEntry)};
 const position={id,accountId:a.id,externalId:'',source:'Manual 0DTE provisional',ideaId:'0DTE-'+current.asOf+'-'+ticker,...contract,stressPct:stress,plannedLossPct:plan,fixedReserveCad:null,underlyingInvalidation:String(d.underlyingInvalidation||''),targetLevels:'',...tradePlanNotesValues(d),journalEntries:[],planHistory:[],fills:[fill],exits:[]};
 const initialPlan=Object.fromEntries(TRADE_PLAN_NOTE_KEYS.filter(k=>position[k]).map(k=>[k,{before:'',after:position[k]}]));
 if(Object.keys(initialPlan).length)position.planHistory.push({id:uid(),date:current.asOf,createdAt:new Date().toISOString(),source:'Initial plan recorded in app (entry-time status not independently verified)',changes:initialPlan});
 if(!current.session)startIntradaySession(a,current.asOf,current.startEquityCad);
 state.positions.push(position);intradayDrafts.delete(key);save();render();showToast(est.over?'Entry recorded · risk warning remains.':'Entry recorded · pending IBKR sync.');
 }catch(e){err.textContent=e.message;}});
}
function closeIntradayPosition(id){
 const a=account(),p=findPosition(id),day=today(),z=calculatePosition(p,a,day);
 if(z.qty<=0)return showToast('Position already closed.');
 // The dashboard date is a view, never the execution date. For an expired
 // 0DTE position default to its expiration session; never date a sale on a weekend.
 const entryDates=p.fills.map(t=>t.date).filter(d=>parseDay(d)).sort();
 const minDate=entryDates[0]||day,maxDate=parseDay(p.expiry)&&p.expiry<day?p.expiry:day;
 const defaultDate=onOrBeforeSession(maxDate,state.customClosed||[]);
 const f=dialog('Record 0DTE exit','PARTIAL OR FULL EXIT',`<form><div class="modal-grid">${field('CONTRACTS SOLD','qty','number',1,{min:1,max:z.qty,step:1,required:'required'})}${field('EXIT PREMIUM USD','price','number','',{min:0,step:.0001,required:'required'})}${field('EXIT DATE (ET)','date','date',defaultDate,{min:minDate,max:maxDate,required:'required'})}${field('TIME ET (auto for today)','time','time','',{step:1})}${field('UNDERLYING EXIT (OPTIONAL)','underlyingAtExit','number','',{min:0,step:.01})}</div><p class="help-line">Manual exit · provisional until IBKR reconciliation. Use the actual trading date and approximate execution time if necessary.</p><div id="intradayExitEstimate" class="modal-summary"></div>${formEnd('Record exit')}</form>`,d=>{
  if(account().id!==a.id)throw Error('Portfolio changed. Reopen the exit dialog.');
  const current=findPosition(id),currentAccount=account(),date=requireDate(getText(d,'date'),'exit date');
  validateSession(date);
  if(date>today()||(parseDay(current.expiry)&&date>current.expiry))throw Error('Exit date cannot be after today or contract expiry.');
  const remaining=calculatePosition(current,currentAccount,today()).qty,at=calculatePosition(current,currentAccount,date).qty;
  const q=requireRange(getText(d,'qty'),1,Math.min(remaining,at),'Quantity'),price=requireRange(getText(d,'price'),0,1e5,'Exit premium');
  if(!Number.isInteger(q))throw Error('Contracts must be whole.');
  const time=getText(d,'time')||(date===today()?easternClock():'');if(!time)throw Error('Enter the actual or approximate historical exit time (ET).');
  const tx={id:uid(),date,time,qty:q,price,fee:estimateOrderFee(currentAccount,'SELL',q),fx:currentAccount.fx,feeEstimated:true,underlyingAtExit:optional(getText(d,'underlyingAtExit'))};
  const trial=structuredClone(current);trial.exits.push(tx);if(calculatePosition(trial,currentAccount,'9999-12-31').issues.length)throw Error('Exit time or quantity conflicts with entry.');
  discardIntradayRedo(state,current.id);current.exits.push(tx);return tx.id;
 },exitId=>confirmRiskCloudSave('Exit recorded · pending IBKR sync',a.id,()=>state.positions.some(x=>x.id===id&&x.accountId===a.id&&x.exits.some(e=>e.id===exitId))));
 const preview=()=>{const d=new FormData(f),date=String(d.get('date')||''),q=Number(d.get('qty')),price=optional(d.get('price')),box=$('intradayExitEstimate');
  if(!isSession(date,state.customClosed||[])||date<minDate||date>maxDate){box.textContent='Choose the actual trading date within this position’s lifetime.';return;}
  const at=calculatePosition(p,a,date).qty,limit=Math.min(z.qty,at);f.elements.qty.max=String(limit);
  if(!Number.isInteger(q)||q<1||q>limit||price===null||price<0){box.textContent='Enter actual exit premium and quantity to preview net P/L.';return;}
  const time=String(d.get('time')||(date===today()?easternClock():'23:59:59'));
  try{const copy=structuredClone(state),x=copy.positions.find(x=>x.id===p.id);x.exits.push({id:'preview-only',date,time,qty:q,price,fee:estimateOrderFee(a,'SELL',q),fx:a.fx});if(calculatePosition(x,a,'9999-12-31').issues.length){box.textContent='Exit sequence needs review.';return;}const after=calculateAccount(copy,a.id,date),sale=after.sales.find(x=>x.id==='preview-only');box.textContent=sale?'Net exit '+cad(sale.pnlCad)+' · '+fmtDate(date,true)+' capacity after exit '+cad(after.availableCad):'Exit sequence needs review.';}catch{box.textContent='Check exit fields.';}};
 f.addEventListener('input',preview);f.addEventListener('change',preview);preview();
}
function previewIntradayIBKR(raw,filename){
 const a=account(),parsed=parseIbkrTrades(raw),ids=[...new Set(parsed.trades.filter(t=>t.contract.expiry===t.tradeDate).map(t=>t.account))];
 if(!ids.length)throw Error('No 0DTE option executions found.');
 const linked=a.brokerAccountId;
 if(linked&&!ids.includes(linked))throw Error('CSV contains no same-day-expiry executions for this linked account.');
 const opts=linked?[[linked,linked+' (linked)']]:[['','Select account'],...ids.map(id=>[id,id])];
 let result;
 const f=dialog('Reconcile 0DTE session','IBKR · COMPLETE DAY EXPORT',`<form><p class="modal-intro">Detected ${esc(ids.length)} brokerage account(s) with same-day-expiry executions. Choose once to link this portfolio. Other accounts and non-0DTE contracts are ignored.</p><div class="modal-grid">${selectField('IBKR ACCOUNT','brokerAccountId',opts,linked||(ids.length===1?ids[0]:''))}</div><label class="import-choice import-toggle"><input type="checkbox" name="et" required><span>Complete session export; timestamps are Eastern time (ET).</span></label><div id="intradayImportPreview" class="modal-summary">Confirm time zone and account to preview.</div>${formEnd('Apply reconciliation')}</form>`,()=>{
 const d=new FormData(f);result=reconcileIntradayImport(state,raw,{accountId:a.id,brokerAccountId:getText(d,'brokerAccountId'),filename,etConfirmed:d.get('et')==='on'});
 state=normalizeLedger(result.next);showToast('IBKR: '+result.report.sourceLinked+' linked, '+result.report.added+' new executions, '+result.report.pending+' pending.');return true;
 });
 const refresh=()=>{const d=new FormData(f);if(!d.get('brokerAccountId')||!d.get('et'))return;try{result=reconcileIntradayImport(state,raw,{accountId:a.id,brokerAccountId:getText(d,'brokerAccountId'),filename,etConfirmed:true});$('intradayImportPreview').innerHTML=importPreviewReport(result.report)+'<p>Other rows ignored: '+result.report.ignored+'</p>';f.querySelector('.modal-error').textContent='';}catch(e){f.querySelector('.modal-error').textContent=e.message;}};
 f.addEventListener('change',refresh);
}

function availableRiskMarkup(m){
 return `<span class="hero-available-cad">${cad(m.availableCad)}</span> <span class="hero-ceiling-cad">of ${cad(m.budgetCad)}</span>`;
}
function renderOverview(m,actual=m){
  const fx=m.account.fx;
  const intra=m.intraday,upcoming=intra&&m.asOf!==actual.asOf;
  $('intradayWorkstation').classList.toggle('intraday-mode',intra);
  $('intradayPanel').hidden=!intra;
  $('intradayHeroRules').hidden=!intra;
  $('intradayHeroRules').textContent=intra?intradayPolicyStatus(m):'';
  $('intradayAttemptsPanel').hidden=!intra;
  const goalTop=$('intradayGoalTop');
  const goalHtml=intra?intradayGoalMarkup(actual,actual.asOf===today()&&isSession(today(),state.customClosed)):'';
  goalTop.innerHTML=goalHtml;goalTop.hidden=!goalHtml;
  $('swingPanelStack').hidden=intra;
  const host=intra?$('intradayWorkstation'):$('swingPanelStack');
  if($('optionPreview').parentElement&&$('optionPreview').parentElement!==host){
   closeIntradayStudio();
   if(intra)$('intradayPanel').after($('optionPreview'));
   else host.append($('optionPreview'));
  }
  $('swingRunwayPanel').hidden=intra;
  $('lossMetricTitle').textContent=intra?(upcoming?'NEXT SESSION NET LOSSES':'TODAY’S NET LOSING TRADES'):'ROLLING NET LOSSES';
  $('openPositionsTitle').textContent=intra?'Open intraday positions':'Open swing positions';
  // The shared open-position cards are visible for both portfolio types. Their
  // actual DOM location is between the calculator and the attempts log.
  const isOver=m.availableCad<-.005;
  const p=Math.max(0,m.budgetCad)>0?(m.usedCad/m.budgetCad)*100:(intra&&m.usedCad<=0?0:100);
  const used=Number.isFinite(p)?p:100;
  $('availableBig').innerHTML=availableRiskMarkup(m);
  $('availableBig').classList.toggle('negative',isOver);
   const lock=activeIntradayLockout(m.account),locked=!!lock,todayLocked=locked;
   renderedLockoutKey=m.account.id+'|'+(lock?.untilMs||'');
   $('riskHero').classList.toggle('risk-locked',locked);
   const lockButton=$('riskLockoutButton');lockButton.hidden=!intra;lockButton.disabled=locked||!isSession(today(),state.customClosed);
   lockButton.classList.toggle('lock-active',locked);
   $('riskLockoutLabel').textContent=locked?'Locked · '+lockoutCountdown(lock.untilMs):'Lock out';
   lockButton.title=locked?'Unlocks at '+lockoutEndsLabel(lock):'Choose a lockout duration';
   lockButton.setAttribute('aria-label',locked?'Risk locked until '+lockoutEndsLabel(lock):'Lock out new risk');
   for(const button of document.querySelectorAll('[data-action="add-position"]')){button.disabled=todayLocked;button.title=todayLocked?'Risk locked · no new entries':'';}
  $('heroBadge').className=`pill ${isOver?'pill-alert':m.availableCad<25?'pill-warning':'pill-good'}`;
  $('heroBadge').textContent=isOver?'OVER BUDGET':m.availableCad<25?'CAPACITY FULL':'WITHIN PLAN';
  $('heroSubtitle').textContent=isOver?`${cad(-m.availableCad)} over the risk limit. No room to add.`:`After open stress reserves and net losing positions/attempts during the last ${m.account.window} sessions.`;
  const openPercent=m.budgetCad>0?Math.max(0,Math.min(100,100*m.reserveCad/m.budgetCad)):(intra?(m.usedCad>0?100*m.reserveCad/m.usedCad:0):100);
  const lossPercent=m.budgetCad>0?Math.max(0,Math.min(100-openPercent,100*m.realizedLossCad/m.budgetCad)):(intra&&m.usedCad>0?100-openPercent:0);
  $('trackOpen').style.width=`${openPercent}%`;
  $('trackLoss').style.width=`${lossPercent}%`;
  $('budgetTrack').setAttribute('aria-label',`${cad(m.reserveCad)} reserved, ${cad(m.realizedLossCad)} net losing attempts, ${cad(m.availableCad)} available`);
  $('usedPct').textContent=`${Math.round(used)}%`;
  const ringColor=capacityRingColor(used,isOver),ringProgress=isOver?100:Math.min(100,Math.max(0,used));
  $('riskRing').style.background=`conic-gradient(${ringColor} 0 ${ringProgress}%,#35515b ${ringProgress}% 100%)`;
  $('usedPct').style.color=ringColor;
  $('windowLabel').textContent=intra?(upcoming?'Next session preview (ET)':'Daily reset (ET)'): `Rolling ${m.account.window}-session window`;
  $('rangeLabel').textContent=intra?fmtDate(m.asOf,true):`${fmtDate(m.dates[0])} - ${fmtDate(m.asOf)}`;
  $('reservedMetric').innerHTML=cadWithUsd(m.reserveCad,fx);
  const oc=m.positions.filter(x=>x.metrics.qty>0).length;
  $('reservedHint').textContent=`${oc} open position${oc!==1?'s':''} across all ideas`;
  $('lossMetric').innerHTML=cadWithUsd(m.realizedLossCad,fx);
  $('lossHint').textContent=`Gross negative realized entries: ${usd(m.grossRealizedLossCad/fx)} (${cad(m.grossRealizedLossCad)}) (diagnostic). Net profitable attempts do not offset other trades.`;
  $('equityTracker').innerHTML=`<strong>TRACKED ACCOUNT EQUITY</strong> <span class="equity-tracker-value">${cadWithUsd(m.currentEquityCad,fx)}</span> <span class="equity-tracker-detail">${cadWithUsd(m.equityCheckpointCad,fx)} checkpoint · ${cadWithUsd(m.equityChangeCad,fx)} net realized since checkpoint · excludes unrealized P/L</span>`;
  $('costMetric').innerHTML=dualPositionMoney(m.positions.reduce((sum,x)=>sum+x.metrics.remainingCostUsd,0),m.fullPremiumCad);
  $('costHint').textContent='Combined purchase cost of all remaining contracts, including buy fees';
  if(intra){
   $('heroSubtitle').textContent=isOver?`${cad(-m.availableCad)} over today's risk limit. No room to add.`:'Today only: realized losing attempts + open reserves. Winning separate attempts do not replenish the budget.';
   $('heroBadge').textContent=isOver?'OVER BUDGET':m.availableCad<=0?'NO NEW RISK':'DAILY RISK';
   if(!isSession(m.asOf,state.customClosed)){$('heroBadge').textContent=isOver?'OVER BUDGET':'MARKET CLOSED';$('heroSubtitle').textContent='Market closed · daily loss allowance refreshed; prior losses remain in tracked equity and unresolved open reserves still count. New entries require a trading session.';}
   if(upcoming){$('heroBadge').textContent=isOver?'OVER BUDGET · PREVIEW':'MARKET CLOSED · PREVIEW';$('heroSubtitle').textContent='Next session '+fmtDate(m.asOf,true)+' · projected capacity, not spendable now. Prior-session results stay in tracked equity; unresolved open reserves carry forward.';}
   $('equityTracker').innerHTML=tplIntradayEquity(actual)+(upcoming?' <span class="equity-tracker-detail">Next-session opening equity preview: '+cad(m.startEquityCad)+'</span>':'');
   if(locked){$('heroBadge').className='pill pill-alert';$('heroBadge').textContent='LOCKED OUT';$('heroSubtitle').textContent='New risk locked until '+lockoutEndsLabel(lock)+'. Remaining budget shown for reference only. Manage or exit existing positions.';}
  }
  // Present the exact same display metrics, including locked/preview status.
  $('compactAvailable').innerHTML=availableRiskMarkup(m);
  $('compactLoss').textContent=cad(m.realizedLossCad);
  $('compactReserved').textContent=cad(m.reserveCad);
  $('compactUsed').textContent=$('usedPct').textContent;
  $('compactUsed').style.color=ringColor;
  $('compactRiskRing').style.background=$('riskRing').style.background;
  $('compactRiskRing').setAttribute('aria-label','Capacity used: '+$('usedPct').textContent);
  renderDashboardExposure(actual,m);
  $('compactRisk').dataset.tone=locked?'locked':isOver?'over':used>=60||m.availableCad<25?'warning':'good';
  const miniStatus=locked?'Locked out · not spendable':upcoming?(isOver?'Over budget · ':'')+'Preview '+fmtDate(m.asOf)+' · not spendable':asOfOverride?'Selected '+fmtDate(m.asOf)+(isOver?' · over budget':''):isOver?'Over budget':m.availableCad<=0?'No new risk':intra&&!isSession(m.asOf,state.customClosed)?'Market closed':'';
  $('compactRiskStatus').textContent=miniStatus;
  $('compactRiskStatus').hidden=!miniStatus;
  updateDeskMode(intra);
  updateBackupBadge();
  const alerts=[];
  if(isOver)alerts.push({kind:'danger',title:`Budget exceeded by ${money(-m.availableCad)}.`,desc:intra?'Stop opening positions for this session. Reconcile actual fills and reduce existing risk.':'Stop opening positions. Reduce existing exposure or wait for eligible realized losses to roll out.'});
  const missing=m.positions.filter(x=>x.metrics.qty>0&&!x.position.underlyingInvalidation?.trim());
  if(missing.length)alerts.push({kind:'warning',title:`${missing.length} open position${missing.length===1?' is':'s are'} missing an underlying invalidation.`,desc:`${missing.map(x=>x.position.ticker).join(', ')}: the stress reserve is a planning estimate, not a protective stop. Set the structure/time invalidation.`});
  const pastExp=m.positions.filter(x=>x.metrics.qty>0&&x.position.expiry&&x.position.expiry<m.asOf);
  if(pastExp.length)alerts.push({kind:'danger',title:`${pastExp.map(x=>x.position.ticker).join(', ')} shows an expired contract with no recorded close.`,desc:'Reconcile the broker fills. The app will not invent an expiry loss or quietly zero out your reserve.'});
  const ideaCap=intra?m.perTradeCapCad:activeIdeaCapCad(m.account);
  const openWithStop=m.positions.filter(x=>x.metrics.qty>0&&x.metrics.planLoss!==null&&ideaCap!==null&&x.metrics.planLoss>ideaCap+.01);
  if(openWithStop.length)alerts.push({kind:'warning',title:'Estimated stop loss exceeds your planned idea cap.',desc:`${openWithStop.map(x=>x.position.ticker).join(', ')}: review planned risk vs the ${cad(ideaCap)} optional per-idea guide.`});
  const themeGroups={};for(const item of m.positions.filter(x=>x.metrics.qty>0)){const theme=item.position.sector?.trim().toLowerCase();if(theme)(themeGroups[theme]??=[]).push(item);}
  for(const [theme,items] of Object.entries(themeGroups)){if(new Set(items.map(x=>x.position.ticker)).size>1){const total=items.reduce((sum,x)=>sum+x.metrics.reserveCad,0);alerts.push({kind:'warning',title:`Correlated exposure: ${items.map(x=>x.position.ticker).join(' + ')}.`,desc:`These share the ${theme} theme and together reserve ${cad(total)}. Different tickers do not make independent bets.`});}}
  const ideaGroups={};for(const item of m.positions.filter(x=>x.metrics.qty>0)){const idea=item.position.ideaId?.trim();if(idea)(ideaGroups[idea]??=[]).push(item);}
  for(const [idea,items] of Object.entries(ideaGroups)){if(items.length>1&&ideaCap!==null){const sum=items.reduce((n,x)=>n+(x.metrics.planLoss||0),0);if(sum>ideaCap){alerts.push({kind:'warning',title:`Combined idea stop exposure exceeds ${cad(ideaCap)}.`,desc:`${idea}: ${cad(sum)} across ${items.length} positions, before any exit slippage.`});}}}
  if(m.account.fxSource?.toLowerCase().includes('illustrative'))alerts.push({kind:'warning',title:`USD/CAD ${Number(m.account.fx).toFixed(4)} is an illustrative starting rate.`,desc:'Refresh from Bank of Canada or enter IBKR FX in Rules & data for more precise CAD figures.'});
  $('alerts').innerHTML=alerts.map(a=>`<div class="alert ${a.kind==='danger'?'danger':''}"><div class="alert-icon">${a.kind==='danger'?'!':'i'}</div><div><strong>${esc(a.title)}</strong><p>${esc(a.desc)}</p></div></div>`).join('');
  const open=actual.positions.filter(x=>x.metrics.qty>0).sort((x,y)=>y.metrics.reserveCad-x.metrics.reserveCad);
  $('dashboardPositions').innerHTML=open.length?open.map(x=>positionCard(x,false)).join(''):intra?'<div class="empty-state">No open intraday positions.</div>':'<div class="empty-state">No open positions yet. Import your private starter JSON in Rules & data, or add your first trade. A free budget is not a trade signal.</div>';
  if(intra){renderIntradayPanel(m,actual);return;}
  $('rollingDaysLabel').textContent=`${m.account.window} sessions`;
  $('sessionStrip').style.gridTemplateColumns=m.dates.length>7?`repeat(${m.dates.length},minmax(56px,1fr))`:`repeat(${m.dates.length},minmax(0,1fr))`;
  $('sessionStrip').innerHTML=m.dates.map(d=>{const loss=m.lossesByDate[d]||0;return `<div class="session-day ${d===m.asOf?'today':''}"><span class="dow">${esc(dow(d))}</span><div class="daynum">${d.slice(8)}</div><div class="loss ${loss<.005?'zero':''}">${loss<.005?'No loss':cadWithUsd(loss,fx)}</div></div>`;}).join('');
  const release=lossReleases(state,m.account.id,asOf());
  $('releaseBox').innerHTML=release.length?(release[0].changeCad>0?
    `<b>Next rolling release:</b> ${fmtDate(release[0].releaseDate,true)} frees ${cadWithUsd(release[0].changeCad,fx)} in net-loss capacity, assuming no new trades.`:
    `<b>Rolling window warning:</b> ${fmtDate(release[0].releaseDate,true)} adds ${cadWithUsd(-release[0].changeCad,fx)} to the loss charge when an older winning partial expires before its losing runner. No new trade is required for this change.`):
    '<b>No scheduled change in rolling losses.</b> An open swing keeps reserving risk even if its entry is older than five sessions.';
  renderPlanner(m);
  const runway=budgetRunway(state,m.account.id,asOf(),10);
  $('runwayChart').innerHTML=runway.map((r,i)=>{const h=m.budgetCad>0?Math.max(4,Math.min(100,100*Math.max(0,r.available)/m.budgetCad)):4;return `<div class="runway-item"><div class="runway-number ${r.available<0?'neg':''}">${cadWithUsd(r.available,fx)}</div><div class="runway-bar-box"><div class="runway-bar ${r.available<0?'negative':''}" style="height:${h}%"></div></div><div class="runway-date">${i===0?'NOW':fmtDate(r.date)}</div></div>`;}).join('');
}
function currentPositionQuoteSymbol(p,z,m){
 if(!z.qty||m.asOf!==onOrBeforeSession(today(),state.customClosed||[])||Number(p.multiplier||100)!==100||p.expiry<today())return null;
 return buildOCCSymbol(draftContract(p));
}
function quoteForPosition(p,z,m){
 if(z.qty===0)return {value:0,detail:'No open contracts',refresh:false};
 if(m.asOf!==onOrBeforeSession(today(),state.customClosed||[]))return {value:null,detail:'Historical view · no quote',refresh:false};
 const symbol=currentPositionQuoteSymbol(p,z,m),q=positionQuotes.get(symbol);
 if(!symbol)return {value:null,detail:'Quote unavailable',refresh:false};
 return {value:q?.mid!=null?z.qty*Number(p.multiplier||100)*q.mid:null,detail:q?.loading?'Refreshing…':q?.error?(q.mid!=null?'Stale · refresh failed':'Quote unavailable · retry'):q?.mid!=null?`Mid ${usd(q.mid)} · ${q.at?new Date(q.at).toLocaleString('en-CA',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/Toronto'})+' ET':'time unknown'} · indicative`:'Loading indicative quote…',refresh:true,loading:!!q?.loading};
}
function positionMarketMarkup(p,z,m){
 const quote=quoteForPosition(p,z,m);
 const returnLabel=z.qty>0&&quote.value!==null&&z.remainingCostUsd>0
  ?formattedReturn((quote.value-z.remainingCostUsd)/z.remainingCostUsd*100)
  :null;
 const displayedReturn=parseFloat(returnLabel);
 const returnTone=displayedReturn>0?'pos':displayedReturn<0?'neg':'';
 const returnMarkup=Number.isFinite(displayedReturn)
  ?` <span class="pos-market-return ${returnTone}" title="Unrealized return vs. open cost basis, including buy fees">${returnLabel}</span>`
  :'';
 return `<div class="pos-data-label">MARKET VALUE</div><strong>${quote.value===null?'—':usd(quote.value)}${returnMarkup}</strong><small>${esc(quote.detail)} ${quote.refresh?`<button class="fee-reset-mini" type="button" data-action="refresh-position-quote" data-id="${esc(p.id)}" title="Refresh indicative option midpoint" ${quote.loading?'disabled':''}>Refresh</button>`:''}</small>`;
}
// Update quote cells only, never re-render the planner or discard an in-progress edit.
function updatePositionQuoteCells(){
 const m=analytics(),byId=new Map(m.positions.map(x=>[x.position.id,x]));
 renderPositionsUnrealized(m);
 renderDashboardExposure(m,m);
 for(const card of document.querySelectorAll('.position-card[data-position]')){
  const x=byId.get(card.dataset.position),cell=card.querySelector('.pos-market-value');
  if(x&&cell)cell.innerHTML=positionMarketMarkup(x.position,x.metrics,m);
 }
}
function enqueuePositionQuote(symbol,manual=false){
 if(!symbol||positionQuotes.get(symbol)?.loading||(!manual&&positionQuotes.has(symbol)))return;
 positionQuotes.set(symbol,{...positionQuotes.get(symbol),loading:true});positionQuoteQueue.push({symbol,manual});
}
function schedulePositionQuotes(m){
 if(!['dashboard','positions'].includes(activeTab))return;
 for(const {position:p,metrics:z} of m.positions)enqueuePositionQuote(currentPositionQuoteSymbol(p,z,m));
 pumpPositionQuotes();
}
function pumpPositionQuotes(){
 // Bound concurrent requests and deduplicate by exact option symbol.
 while(positionQuoteActive<3&&positionQuoteQueue.length){
  const job=positionQuoteQueue.shift();positionQuoteActive++;
  void fetchPositionQuote(job).finally(()=>{positionQuoteActive--;pumpPositionQuotes();});
 }
}
async function fetchPositionQuote({symbol,manual}){
 updatePositionQuoteCells();
 try{
  const response=await fetch(`/api/option-quote?symbol=${encodeURIComponent(symbol)}`,{cache:'no-store',signal:AbortSignal.timeout(15000)});
  const data=await response.json().catch(()=>({}));
  const bid=Number(data.optionBidUsd),ask=Number(data.optionAskUsd);
  if(!response.ok||data.symbol!==symbol||data.optionBidUsd==null||data.optionAskUsd==null||!Number.isFinite(bid)||!Number.isFinite(ask)||bid<0||ask<=0||ask<bid)throw Error(data.error||'No valid indicative bid/ask');
  positionQuotes.set(symbol,{refreshedAt:Date.now(),mid:(bid+ask)/2,at:data.quoteAt&&Number.isFinite(Date.parse(data.quoteAt))?data.quoteAt:null});
 }catch(err){positionQuotes.set(symbol,{...positionQuotes.get(symbol),loading:false,error:true});if(manual)showToast(String(err.message||'Quote unavailable').slice(0,180));}
 finally{updatePositionQuoteCells();}
}
function refreshPositionQuote(id){
 const p=findPosition(id),m=analytics(),x=m.positions.find(x=>x.position.id===p.id);
 const symbol=x&&currentPositionQuoteSymbol(p,x.metrics,m);
 if(!symbol)return showToast('No current quote available for this position.');
 enqueuePositionQuote(symbol,true);updatePositionQuoteCells();pumpPositionQuotes();
}
// The denominator is total acquired in this continuous attempt, not all
// historical purchases at this strike. Use canonical as-of position metrics.
function openContractCountMarkup(z){
 const remaining=z.qty,total=z.attemptEntryQty,progress=total>0?Math.max(0,Math.min(100,remaining/total*100)):0;
 return '<div class="pos-badge pos-contract-count" aria-label="'+esc(remaining)+' of '+esc(total)+' contracts open"><span class="contract-count-value"><strong>'+esc(remaining)+'</strong><span>/'+esc(total)+'</span></span><span class="contract-count-caption">CONTRACTS OPEN</span><span class="contract-count-track" aria-hidden="true"><span style="width:'+progress+'%"></span></span></div>';
}
const expandedPositionCards=new Set();
function positionCard(x,full){const p=x.position,z=x.metrics;const isOpen=z.qty>0;const days=p.expiry?Math.round((new Date(`${p.expiry}T12:00:00Z`)-new Date(`${analytics().asOf}T12:00:00Z`))/86400000):null;
 const fmt=days===null?'No expiry':days<0?`Expired ${-days}d ago`:days===0?'Expires today':`${days} calendar days to expiry`;
 const label=p.optionType==='Put'?'P':'C';const flag=!p.underlyingInvalidation?.trim();const m=analytics(),fx=m.account.fx;const positionMoney=full?value=>usd(value):dualPositionMoney;const duplicates=isOpen&&m.asOf===onOrBeforeSession(today(),state.customClosed||[])?openContractMatches(p,m.positions,p.accountId).length:0;
 const collapsible=full&&isOpen,expanded=expandedPositionCards.has(p.id);
 return `<article class="position-card${collapsible&&!expanded?' is-collapsed':''}" data-position="${esc(p.id)}">
  <div class="pos-top"><div class="pos-heading">${collapsible?`<button class="draft-toggle pos-toggle" type="button" data-action="toggle-position-card" data-id="${esc(p.id)}" aria-expanded="${expanded}" aria-label="${expanded?'Collapse':'Expand'} ${esc(p.ticker)} position">${expanded?'−':'+'}</button>`:''}<div><div class="pos-ticker">${esc(p.ticker)}</div><div class="pos-contract">${esc(p.expiry?fmtDate(p.expiry,true):'')} ${esc(p.strike||'?')}${label} <span style="color:#688e9a">/</span> ${esc(p.ideaId||'Single idea')}</div><div class="pos-meta">${esc(p.sector||'Sector not recorded')} &bull; ${esc(fmt)}</div></div></div>${m.intraday&&isOpen?openContractCountMarkup(z):`<div class="pos-badge ${isOpen?'':'closed'}">${isOpen?`${z.qty} OPEN`:'CLOSED'}</div>`}</div>
  ${full?`<div class="pos-data pos-performance"><div><div class="pos-data-label">TOTAL ENTRY COST</div><strong>${usd(z.totalEntryDebitUsd)}</strong><small>Recorded entry cost · incl. buy fees</small></div><div class="pos-market-value">${positionMarketMarkup(p,z,m)}</div><div><div class="pos-data-label">REALIZED NET</div><strong class="${z.realizedTotal<0?'neg':'pos'}">${usd(z.realizedTotal/fx)}</strong><small>USD equivalent at portfolio FX</small></div><div><div class="pos-data-label">REALIZED RETURN</div><strong class="${z.realizedReturnPct===null?'':z.realizedReturnPct<0?'neg':'pos'}">${formattedReturn(z.realizedReturnPct)}</strong><small>Closed contracts · net of fees</small></div></div>`:``}
  <div class="pos-data pos-risk-row"><div><div class="pos-data-label">OPEN COST BASIS</div><strong>${positionMoney(z.remainingCostUsd,z.premiumCad)}</strong><small>Remaining contracts · incl. buy fees</small></div><div><div class="pos-data-label">AVG ENTRY PREMIUM</div><strong>${z.averageEntryUsd===null||!Number.isFinite(z.averageEntryUsd)?'—':positionMoney(z.averageEntryUsd,z.averageEntryUsd*fx)}</strong><small>${isOpen?'Weighted avg':'Last attempt avg'} · per share · excl. fees</small></div><div><div class="pos-data-label">STRESS RISK (${z.reservePct}%)</div><strong>${positionMoney(z.reserveCad/fx,z.reserveCad)}</strong><small>${z.hasFixed?'Reserve floor applied':m.account.mode==='strict'?'Full open cost · rounded':'Open cost × stress · rounded'}</small></div><div><div class="pos-data-label">PLANNED LOSS</div><strong>${z.planLossUsd===null?'Not set':positionMoney(z.planLossUsd,z.planLoss)}</strong><small>${z.plannedLossPct!==null?`${Math.round(z.plannedLossPct)}% of total entry cost`:z.planLossUsd===null?'Set loss % at invalidation':'Stop-price estimate'} ${full&&isOpen?`<button class="fee-reset-mini" type="button" data-action="edit-planned-loss" data-id="${esc(p.id)}">${z.plannedLossPct===null?'Set %':'Edit %'}</button>`:''}</small></div></div>
  <div class="pos-note"><span class="${flag?'warning':''}">${flag?'Needs an underlying invalidation / time stop':`Wrong if: ${esc(p.underlyingInvalidation).slice(0,125)}`}${p.targetLevels?`<br>Targets: ${esc(p.targetLevels).slice(0,200)}`:''}${p.thesis?`<br>Idea: ${esc(p.thesis).slice(0,160)}`:''}</span><span>${esc(p.reviewBy?`Review by ${fmtDate(p.reviewBy)}`:'')}</span></div>
  <div class="pos-actions"><button type="button" class="btn-mini" data-action="analyze-position" data-id="${esc(p.id)}" title="Analyze option returns using recorded entry and saved scenario">Analyze %</button>${isOpen?`<button type="button" class="btn-mini emph" data-action="close-position" data-id="${esc(p.id)}">Record exit</button><button type="button" class="btn-mini" data-action="add-fill" data-id="${esc(p.id)}" ${isIntradayRiskLocked(m.account)?'disabled title="Risk locked · no new entries"':''}>Add contracts</button>${duplicates>1?`<button type="button" class="btn-mini" data-action="merge-positions" data-id="${esc(p.id)}" title="Review matching open positions before merging">Merge duplicates (${duplicates})</button>`:''}`:''}<button type="button" class="btn-mini" data-action="edit-position" data-id="${esc(p.id)}">Edit plan</button><button type="button" class="btn-mini" data-action="add-note" data-id="${esc(p.id)}">+ Journal note</button>${full?`<button type="button" class="btn-mini" data-action="export-trade" data-id="${esc(p.id)}" title="Download only this position for GPT master review">Export trade</button>`:''}${full?`<button type="button" class="btn-mini" data-action="see-transactions" data-id="${esc(p.id)}">Fills / corrections</button><button type="button" class="btn-mini" data-action="delete-position" data-id="${esc(p.id)}" ${isMarketLinked(p)||hasVerifiedExecution(p)?'disabled title="Verified or linked executions must be reconciled, not deleted"':''}>Delete</button>`:''}${intradayHistoryButtons(p,true)}</div>
  ${full?`<details class="pos-details" id="detail-${esc(p.id)}"><summary>Original record and transactions</summary><p class="help-line">Source: ${esc(p.source||'Manual entry')} &bull; Master ID: ${esc(p.externalId||'Not linked')}</p><div class="plan-details"><div><strong>Thesis</strong><p>${esc(p.thesis||'Not recorded')}</p></div><div><strong>Catalyst / why now</strong><p>${esc(p.catalyst||'Not recorded')} ${esc(p.entryReason||'')}</p></div><div><strong>Management</strong><p>${esc(p.managementPlan||'Not recorded')}</p></div><div><strong>Other notes</strong><p>${esc(p.notes||'Not recorded')}</p></div></div><div class="journal-timeline">${renderTimeline(p)}</div><div class="modal-transaction-list">${transactionList(p)}</div></details>`:''}</article>`;
}
function renderTimeline(p){
 const events=[
  ...(p.journalEntries||[]).map(n=>({id:n.id,recordType:'journal-entry',type:n.kind||'Journal',date:n.date,time:n.createdAt||'',source:n.source||'App',body:n.body})),
  ...(p.planHistory||[]).map(n=>({id:n.id,recordType:'plan-revision',type:n.conflict?'Imported alternative plan':'Plan revision',date:n.date,time:n.createdAt||'',source:n.source||'',body:Object.entries(n.changes||{}).map(([k,v])=>`${k}: ${String(v.before??'')||'(blank)'} → ${String(v.after??'')||'(blank)'}`).join('\n')}))
 ].sort((a,b)=>`${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
 return events.length?`<h4>Journal / plan change timeline (${events.length})</h4>${events.map(n=>`<div class="journal-event"><div class="journal-event-head"><div><strong>${esc(n.type)}</strong><small>${esc(n.date||'Unspecified')} · ${esc(n.source)}</small></div><button class="timeline-remove" type="button" data-action="archive-timeline" data-id="${esc(p.id)}" data-event-type="${esc(n.recordType)}" data-event-id="${esc(n.id)}" aria-label="Remove ${esc(n.type)} dated ${esc(n.date||'unknown')} from timeline" title="Remove from timeline (recoverable)">×</button></div><p>${esc(n.body)}</p></div>`).join('')}`:'<p class="help-line">No visible journal or plan revisions. Removed records are recoverable in Rules & data → Archived corrections.</p>';
}
function transactionList(p){const tx=[...p.fills.map(x=>({...x,side:'BUY'})),...p.exits.map(x=>({...x,side:'SELL'}))].sort((a,b)=>`${a.date}${a.time||''}`.localeCompare(`${b.date}${b.time||''}`));return tx.map(t=>`<div class="transaction-row"><span>${esc(t.side)} ${t.qty} x ${money(t.price??0)} USD &bull; ${esc(fmtDate(t.date))} ${esc(t.time||'')} ${t.side==='SELL'?esc(t.reason||''):''}<br>Commission: ${usd(t.fee||0,t.broker?4:2)} <em>(${t.broker?'IBKR actual':t.feeEstimated?'estimate':'manual'})</em>; USD/CAD ${Number(t.fx||account().fx).toFixed(4)}</span><div>${!isIntraday(account())&&!isMarketLinked(p)&&!hasVerifiedExecution(p)?`<button type="button" class="tiny-btn" data-action="${t.side==='BUY'?'edit-buy-fill':'edit-sell-fill'}" data-id="${esc(p.id)}" data-tx="${esc(t.id)}">${t.side==='BUY'?'Edit buy':'Edit sell'}</button>`:''}<button type="button" class="tiny-btn" data-action="delete-tx" data-id="${esc(p.id)}" data-tx="${esc(t.id)}" data-side="${t.side}" ${isMarketLinked(p)||hasVerifiedExecution(p)?'disabled title="Verified or linked executions must be reconciled, not removed"':''}>Remove</button></div></div>`).join('');}
function positionsBudgetMarkup(m){
 const locked=isIntradayRiskLocked(m.account);
 return `<span class="compact-risk-label">$ BUDGET REMAINING</span>
 <strong class="${locked?'locked-risk-text':m.availableCad<0?'neg':''}">${usd(m.availableCad/m.account.fx)}</strong>
 ${$('compactRiskStatus').textContent?`<span class="compact-risk-status">${esc($('compactRiskStatus').textContent)}</span>`:''}`;
}
function portfolioRefresh(open,m,compact=false){
 const symbols=[...new Set(open.map(x=>currentPositionQuoteSymbol(x.position,x.metrics,m)).filter(Boolean))];
 const quotes=symbols.map(symbol=>positionQuotes.get(symbol));
 const busy=quotes.some(q=>q?.loading),failed=quotes.some(q=>q?.error);
 const times=quotes.map(q=>Date.parse(q?.at));
 const last=times.length&&times.every(Number.isFinite)?analysisTime(Math.min(...times)):'unavailable';
 const success=quotes.map(q=>q?.refreshedAt);
 const time=success.length&&success.every(Number.isFinite)?analysisTime(Math.min(...success)):'unavailable';
 const hint='Refresh open position quotes · last full refresh '+time+' · oldest quote '+last+(failed?' · incomplete or stale':'');
 return `<button type="button" class="impact-refresh" data-action="refresh-portfolio" aria-label="${esc(hint)}" title="${esc(hint)}" aria-busy="${busy}" ${busy||!symbols.length?'disabled':''}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg></button>${failed&&!compact?'<small class="quote-stale">Stale</small>':''}`;
}
function renderDashboardExposure(actual,m){
 const open=actual.positions.filter(x=>x.metrics.qty>0);
 const enabled=!m.intraday;
 $('openExposurePanel').hidden=!enabled;
 $('dashboardMetricGrid').hidden=enabled;
 $('heroRingInner').classList.toggle('has-exposure',enabled);
 $('compactRiskRing').classList.toggle('has-exposure',enabled);
 for(const id of ['heroExposurePct','heroExposureLabel','compactExposurePct'])$(id).hidden=!enabled;
 for(const id of ['dashboardRefresh','compactDashboardRefresh']){
  $(id).innerHTML=portfolioRefresh(open,actual,true);
 }
 if(!enabled){$('heroRingInner').style.background='';$('compactRingCenter').style.background='';return;}
 const rows=open.map(({position:p,metrics:z})=>{
  const quote=quoteForPosition(p,z,actual);
  const q=positionQuotes.get(currentPositionQuoteSymbol(p,z,actual));
  const timestamp=Date.parse(q?.at);
  const stale=quote.value!==null&&(!Number.isFinite(timestamp)||Date.now()-timestamp>15*60*1000||q?.error);
  return {id:p.id,ticker:p.ticker,contract:[p.expiry,p.strike,p.optionType].filter(Boolean).join(' · '),value:quote.value,cost:z.remainingCostUsd,stale,detail:quote.detail};
 });
 const summary=summarizeOpenExposure(rows,m.budgetCad,m.account.fx);
 const selected=exposureSelection.get(m.account.id);
 const current=summary.entries.find(r=>r.id===selected);
 if(selected&&!current)exposureSelection.delete(m.account.id);
 const shown=current?(current.lossCad!==null&&m.budgetCad>0?current.lossCad/m.budgetCad*100:null):summary.percent;
 const pct=n=>n===null?'—':Math.round(n)+'%';
 const stale=summary.entries.some(r=>r.stale);
 const status=!summary.complete?' · incomplete quotes':stale?' · stale/aged quotes':'';
 $('heroRingInner').style.background=exposureGradient(summary,current?.id);
 $('compactRingCenter').style.background=exposureGradient(summary);
 $('heroExposurePct').textContent=pct(shown)+(shown!==null&&(current?current.stale:stale)?'*':'');
 $('heroExposureLabel').textContent=current?current.ticker+' LOSS':'OPEN LOSSES';
 $('heroExposurePct').title=(current?current.ticker+' gross loss':'Gross unrealized losses')+' · indicative'+status;
 $('compactExposurePct').textContent=pct(summary.percent)+(summary.percent!==null&&stale?'*':'');
 $('compactExposurePct').title='All open positions · gross unrealized loss / risk budget'+status;
 $('compactRiskRing').setAttribute('aria-label','Capacity used: '+$('usedPct').textContent+'; all open loss exposure: '+pct(summary.percent)+status);
 const netPercent=summary.complete&&m.budgetCad>0?Math.abs(summary.net)/m.budgetCad*100:null;
 const net=summary.complete?cad(summary.net)+' · '+(netPercent===null?'—':Math.round(netPercent)+'%'):'—';
 $('exposureSummary').textContent=summary.entries.length+' open · '+pct(summary.percent)+' gross loss'+status;
 $('exposureRows').innerHTML='<div class="exposure-top"><span>Net unrealized P/L <strong class="'+(summary.net<0?'neg':summary.net>0?'pos':'')+'">'+esc(net)+'</strong></span><button type="button" class="tiny-btn" data-action="filter-exposure" aria-pressed="'+!current+'">All positions</button></div>'+
  (summary.entries.length?summary.entries.map(r=>`<button type="button" class="exposure-row" data-action="filter-exposure" data-id="${esc(r.id)}" aria-pressed="${current?.id===r.id}" title="${esc(r.detail)}"><i style="background:${r.color}"></i><span class="exposure-name"><strong>${esc(r.ticker)}</strong><small>${esc(r.contract)}</small></span><span class="${r.pnlCad<0?'neg':r.pnlCad>0?'pos':''}">${r.pnlCad===null?'—':esc(cad(r.pnlCad))}</span><strong>${r.lossCad===null||!(m.budgetCad>0)?'—':(r.lossCad/m.budgetCad*100).toFixed(1)+'%'}</strong></button>`).join(''):'<div class="empty-inline">No open positions.</div>')+
  '<small class="exposure-note">'+esc(!summary.complete?'Incomplete quotes · '+summary.entries.filter(r=>r.pnlCad!==null).length+'/'+summary.entries.length+' quoted':stale?'Indicative quotes · stale or older than 15 min':summary.percent>=100?'Gross open losses exceed or equal the rolling budget.':'Indicative midpoint · gross losses only; not an additional risk reserve.')+'</small>';
}
function renderPositionsUnrealized(m){
 const open=m.positions.filter(({metrics})=>metrics.qty>0);
 let pnlUsd=0,quoted=0;
 for(const {position,metrics} of open){
  const {value}=quoteForPosition(position,metrics,m);
  if(value===null)continue;
  pnlUsd+=value-metrics.remainingCostUsd;
  quoted++;
 }
 const complete=quoted===open.length;
 const tone=pnlUsd>0?'pos':pnlUsd<0?'neg':'';
 const portfolioReturn=complete&&m.currentEquityCad>0?pnlUsd*m.account.fx/m.currentEquityCad*100:null;
 const coverage=complete?'Indicative midpoint less open cost basis, including buy fees':`${quoted} of ${open.length} open positions have indicative quotes`;
 $('positionsUnrealized').innerHTML=`<div title="${coverage}"><span class="compact-risk-label">Unrealized P/L</span><strong class="${complete?tone:''}">${complete?usd(pnlUsd):'—'}</strong>
 ${complete?'':`<span class="positions-quote-coverage">${quoted}/${open.length} quoted</span>`}</div>
 <div title="Unrealized P/L divided by tracked portfolio equity"><span class="compact-risk-label">Portfolio impact ${portfolioRefresh(open,m)}</span><strong class="${portfolioReturn===null?'':tone}">${portfolioReturn===null?'—':formattedReturn(portfolioReturn)}</strong></div>`;
}
function renderPositions(m,planning){const arr=sortPositions(m.positions.filter(x=>positionFilter==='all'||(positionFilter==='open'?x.metrics.qty>0:x.metrics.qty===0)),positionSortMode,m.asOf);$('openCount').textContent=m.positions.filter(x=>x.metrics.qty>0).length;
  for(const f of document.querySelectorAll('.filter'))f.classList.toggle('active',f.dataset.filter===positionFilter);
  if(planning)$('positionsBudget').innerHTML=positionsBudgetMarkup(planning);
  renderPositionsUnrealized(m);
  if($('positionSortSelect'))$('positionSortSelect').value=positionSortMode;
  $('positionsFull').innerHTML=(arr.length?arr.map(x=>positionCard(x,true)).join(''):'<div class="empty-state">No matching positions for this date.</div>')+undoneIntradayMarkup(m);
}
function renderHistory(m){
 const rows=[];
 for(const x of m.positions){
  const p=x.position;
  for(const f of p.fills||[])if(f.date<=m.asOf){rows.push({id:f.id,date:f.date,time:f.time||'',ticker:p.ticker,position:p,action:'BUY',qty:f.qty,priceUsd:f.price,underlyingAtExit:null,amountCad:(f.qty*f.price*100+num(f.fee))*num(f.fx),pnlCad:null,kind:'entry',positionId:p.id,source:f.broker?.source||p.source||''});}
  for(const c of x.metrics.closes){const raw=p.exits.find(e=>e.id===c.id)||{};rows.push({id:c.id,date:c.date,time:raw.time||'',ticker:p.ticker,position:p,action:'SELL',qty:c.qty,priceUsd:c.price,underlyingAtExit:c.underlyingAtExit,reason:c.reason||'',tpLabel:raw.tpLabel||'',exitNotes:raw.notes||'',amountCad:c.proceedsCad,pnlCad:c.pnlCad,returnPct:c.returnPct,kind:'sale',positionId:p.id,hasOverride:c.hasOverride,source:raw.broker?.source||p.source||''});}
 }
 for(const e of state.adjustments.filter(a=>a.accountId===m.account.id&&a.date<=m.asOf))rows.push({id:e.id,date:e.date,ticker:e.note||'Prior trade',action:'ADJUST',qty:'--',priceUsd:null,underlyingAtExit:null,amountCad:0,pnlCad:num(e.pnlCad),kind:'manual'});
 rows.sort((a,b)=>`${b.date}${b.time||''}`.localeCompare(`${a.date}${a.time||''}`));
 const closed=rows.filter(x=>x.pnlCad!==null),net=closed.reduce((s,x)=>s+x.pnlCad,0);
 $('historyStats').innerHTML=`<div><small>Realized P/L in last window</small><strong class="${m.recent.reduce((s,x)=>s+x.pnlCad,0)<0?'neg':'pos'}">${money(m.recent.reduce((s,x)=>s+x.pnlCad,0))}</strong></div><div><small>All logged realized P/L</small><strong class="${net<0?'neg':'pos'}">${money(net)}</strong></div><div><small>Entries / exits in account</small><strong>${rows.filter(x=>x.action==='BUY').length} / ${rows.filter(x=>x.action==='SELL').length}</strong></div>`;
 const mark=(v,empty='Not recorded')=>v?`<span>${esc(v)}</span>`:`<span class="missing-field">${esc(empty)}</span>`;
 $('historyTable').innerHTML=rows.length?`<table class="history-table expanded-ledger"><colgroup><col style="width:6%"><col style="width:12.5%"><col style="width:4%"><col style="width:7%"><col style="width:7%"><col style="width:9%"><col style="width:16%"><col style="width:13%"><col style="width:8%"><col style="width:6.5%"><col style="width:11%"></colgroup><thead><tr><th>DATE</th><th>CONTRACT</th><th>QTY</th><th>PREMIUM</th><th>TP</th><th>INVALIDATION</th><th>THESIS / CAT.</th><th>EXIT</th><th>P/L</th><th>RETURN %</th><th>ACTIONS</th></tr></thead><tbody>${rows.map(r=>{
  const p=r.position;const isManual=!p;
  const name=isManual?esc(r.ticker):`${esc(p.ticker)} ${esc(p.expiry)} ${esc(p.strike)}${p.optionType==='Put'?'P':'C'}`;
  const memo=p?[p.thesis?`Thesis: ${p.thesis}`:'',p.catalyst?`Catalyst: ${p.catalyst}`:'',p.entryReason?`Trigger: ${p.entryReason}`:''].filter(Boolean).join(' · '):'';
  const exitInfo=r.action==='SELL'?`${r.underlyingAtExit!==null?'Underlying $'+Number(r.underlyingAtExit).toFixed(2)+' · ':''}${r.tpLabel?esc(r.tpLabel)+' · ':''}${mark(r.reason,'Reason not supplied by IBKR')}${r.exitNotes?`<div class="history-subnote">${esc(r.exitNotes)}</div>`:''}`:'<span class="missing-field">----</span>';
  return `<tr><td data-label="DATE"><time datetime="${esc(r.date)}" title="${esc(fmtDate(r.date,true))}">${esc(historyDate(r.date))}</time><div class="history-subnote">${esc(r.time||'')}</div></td><td data-label="OPTION / SIDE"><strong>${name}</strong><div class="history-side">${esc(r.action)} ${r.hasOverride?'· broker P/L':''}</div></td><td data-label="QTY">${esc(r.qty)}</td><td data-label="PREMIUM USD">${r.priceUsd===null?'--':money(r.priceUsd,2)}</td><td data-label="TP" class="history-level-cell"><div class="history-cell-scroll" tabindex="0" title="${esc(p?.targetLevels||'')}">${p?mark(p.targetLevels):'--'}</div></td><td data-label="INVALIDATION" class="history-level-cell"><div class="history-cell-scroll" tabindex="0" title="${esc(p?.underlyingInvalidation||'')}">${p?mark(p.underlyingInvalidation):'--'}</div></td><td data-label="THESIS / CATALYST" class="history-thesis-cell"><div class="history-cell-scroll" tabindex="0" title="${esc(memo)}">${p?mark(memo,'Add thesis using Edit plan'):'--'}</div></td><td data-label="EXIT / REASON"><div class="history-cell-scroll" tabindex="0">${exitInfo}</div></td><td data-label="REALIZED CAD" class="${r.pnlCad===null?'':r.pnlCad>0?'pnl-pos':r.pnlCad<0?'pnl-neg':'pnl-zero'}">${r.pnlCad===null?'----':money(r.pnlCad)}</td><td data-label="RETURN %" title="Net realized P/L divided by allocated purchase cost of the contracts sold (fees included)" class="${r.returnPct===null||r.returnPct===undefined?'':r.returnPct>0?'pnl-pos':r.returnPct<0?'pnl-neg':'pnl-zero'}">${formattedReturn(r.returnPct)}</td><td data-label="REVIEW">${p?`<div class="history-actions"><button class="tiny-btn" type="button" data-action="edit-position" data-id="${esc(p.id)}">Edit plan</button><button class="tiny-btn" type="button" data-action="view-position" data-id="${esc(p.id)}">Details</button><button class="tiny-btn" type="button" data-action="export-trade" data-id="${esc(p.id)}" title="Download this one trade as JSON for GPT review">Export</button>${isIntraday(account())?'':`<button class="tiny-btn" type="button" data-action="add-note" data-id="${esc(p.id)}">+ Note</button>`}${r.action==='SELL'?`<button class="tiny-btn" type="button" data-action="edit-exit" data-id="${esc(p.id)}" data-tx="${esc(r.id)}">Exit details</button>`:''}</div>`:`<button class="tiny-btn" type="button" data-action="delete-adjustment" data-id="${esc(r.id)}">Archive</button>`}</td></tr>`;
 }).join('')}</tbody></table>`:'<div class="empty-inline">No executions yet. Import IBKR trades, add a position, or enter a historical result.</div>';
}
let settingsPortfolioId=null;
let settingsBaseline=new Map();
function settingsEdits(form){
 const edits=new Map();
 for(const [name,saved] of settingsBaseline){
  const field=form.elements.namedItem(name);
  if(field&&field.value!==saved)edits.set(name,field.value);
 }
 return edits;
}
function updateSettingsSaveButton(form){
 $('savePortfolioSettings').disabled=settingsEdits(form).size===0;
}
function renderSettings(a){const f=$('settingsForm');const tracked=calculateAccount(state,a.id,today());const policy=intradayRiskPolicy(a,tracked.session);const fields={portfolioType:isIntraday(a)?'0dte':'swing',intradayCapMode:policy.mode,perTradeRiskPct:policy.fixedPct,dailyGoalPct:a.dailyGoalPct||'',name:a.name,brokerAccountId:a.brokerAccountId||'',equityCad:tracked.currentEquityCad,riskPct:a.riskPct,window:a.window,stressPct:a.stressPct,roundStep:a.roundStep,mode:a.mode,fx:a.fx,ideaCapCad:a.ideaCapCad??'',ideaCapMode:a.ideaCapMode==='pool'?'pool':'fixed',buyFeePerContractUsd:ratePerContract(a,'BUY'),sellFeePerContractUsd:ratePerContract(a,'SELL')};
 const edits=activeTab==='settings'&&settingsPortfolioId===a.id?settingsEdits(f):new Map();
 settingsPortfolioId=a.id;
 settingsBaseline=new Map();
 for(const [name,value] of Object.entries(fields)){
  const field=f.elements.namedItem(name);
  if(!field)continue;
  field.value=value;
  settingsBaseline.set(name,field.value);
  if(edits.has(name))field.value=edits.get(name);
 }
 updateSettingsSaveButton(f);
 $('equitySettingsInfo').textContent=`Calculated: ${cad(tracked.equityCheckpointCad)} checkpoint ${tracked.equityChangeCad>=0?'+':''}${money(tracked.equityChangeCad)} net realized P/L = ${cad(tracked.currentEquityCad)} now. Editing this figure creates a new dated checkpoint without resetting rolling losses. Exclude unrealized P/L from open positions when reconciling, or you may count it again when they close.`;
 updateModeSettings(f);
 const clock=isIntraday(a)?intradayRiskClock(Date.now(),state.customClosed):null;
 $('intradayRulesStatus').textContent=clock?intradayPolicyStatus(intradayPlanningMetrics(state,a.id))+(clock.marketOpen?' Market open: daily loss limit and trade-allocation edits take effect '+fmtDate(clock.nextSession,true)+'.':' Market closed: saved changes update the upcoming-session preview immediately. Completed session limits are preserved.'):'Choose the 0DTE risk allocation and daily limit.';
 $('fxDescriptor').textContent=`1 USD = ${Number(a.fx).toFixed(4)} CAD`;
 $('fxSource').textContent=a.fxSource?`${a.fxSource}${a.fxDate?` (as of ${a.fxDate})`:''}`:'Manually set';
 renderInbox();updateBackupBadge();renderRiskBridgeSettings(a);
  $('customClosedDays').innerHTML=(state.customClosed||[]).map(d=>`<span class="date-tag">${esc(fmtDate(d,true))}<button type="button" data-action="remove-closed-day" data-date="${esc(d)}" aria-label="Remove closure ${esc(d)}">x</button></span>`).join('')||'<span class="help-line">No extra closure dates.</span>';
}


// Listing metadata is transient, not stored with hypothetical draft pricing.
const expirationListings=new Map();
const pendingListingRequests=new Map();
const exactListings=new Map();
function exactListingState(idea){
 const sym=buildOCCSymbol(draftContract(idea)),entry=exactListings.get(sym);
 return entry&&Date.now()-entry.at<300000?entry.status:'unverified';
}
function rememberExactListing(symbol,status){
 if(!symbol||!['listed','not-found','unverified'].includes(status))return;
 exactListings.delete(symbol);exactListings.set(symbol,{status,at:Date.now()});
 if(exactListings.size>200)exactListings.delete(exactListings.keys().next().value);
}
function contractNotListed(idea){return exactListingState(idea)==='not-found';}
function exactStrikeStatus(idea){
 const status=exactListingState(idea);
 return status==='not-found'?'Not found in listing':status==='unverified'&&buildOCCSymbol(draftContract(idea))?'Strike unverified':'';
}
function renderExactStrike(card,idea){
 const field=card?.querySelector('[name="strike"]'),note=card?.querySelector('[data-exact-strike-status]');
 if(!field||!note)return;
 field.classList.toggle('strike-not-listed',contractNotListed(idea));
 note.textContent=exactStrikeStatus(idea);
 note.classList.toggle('strike-not-listed-text',contractNotListed(idea));
 field.setAttribute('title',note.textContent||'Verified listed strike');
}

// A small regular-only lookup is the default; All is opt-in and cached separately.
let regularExpiriesOnly=true;
const scopedExpirationKey=idea=>{const key=expirationLookupKey(idea);return key?key+'|'+(regularExpiriesOnly?'regular':'all'):'';};
const LISTING_TTL_MS=300000;
let listingDebounce=null;

function listingBadge(idea){
 const key=scopedExpirationKey(idea);
 if(!key)return '';
 const state=expirationListings.get(key);
 if(!state)return '<span class="listing-badge listing-neutral">Dates unverified</span>';
 if(state.status==='loading')return '<span class="listing-badge listing-loading"><span class="mini-spin" aria-hidden="true"></span> Checking dates</span>';
 if(state.status!=='verified')return '<span class="listing-badge listing-neutral">Lookup unavailable</span>';
 const status=expirationListingStatus(idea.expiry,state);
 if(!state.expirations.length)return '<span class="listing-badge listing-warning">No listed contracts</span>';
 if(status==='listed')return ''; // Selected expiration is already verified; keep warnings.
 if(status==='filtered')return '<span class="listing-badge listing-neutral">Hidden by regular filter</span>';
 if(status==='not-listed')return '<span class="listing-badge listing-warning">Not listed</span>';
 if(status==='outside-range')return '<span class="listing-badge listing-neutral">Outside checked range</span>';
 return '<span class="listing-badge listing-neutral">Choose a listed date</span>';
}
// One visible expiration control at a time: verified dropdown OR manual date.
// Expirations are discovered from ticker and Call/Put BEFORE selecting a strike.
// Manual overrides stay available, but they are never presented as verified.
const manualExpiryIds=new Set();
function expiryIndicator(idea){
 const key=scopedExpirationKey(idea),data=expirationListings.get(key);
 if(!key)return '';
 if(!data)return '<span class="expiry-inline-status neutral">Unverified</span>';
 if(data.status==='loading')return '<span class="expiry-inline-status neutral"><span class="mini-spin" aria-hidden="true"></span> Checking</span>';
 if(data.status!=='verified')return '<span class="expiry-inline-status neutral">Unavailable</span>';
 if(!data.expirations.length)return '<span class="expiry-inline-status warning">None found</span>';
 const status=expirationListingStatus(idea.expiry,data);
 if(status==='listed')return ''; // Keep warnings, not duplicate success text.
 if(status==='filtered')return '<span class="expiry-inline-status neutral">Hidden by filter</span>';
 if(status==='not-listed')return '<span class="expiry-inline-status warning">Not listed</span>';
 if(status==='outside-range')return '<span class="expiry-inline-status neutral">Unverified date</span>';
 return '<span class="expiry-inline-status neutral">'+data.expirations.length+' dates</span>';
}
function expirationField(idea){
 const key=scopedExpirationKey(idea),listing=key?expirationListings.get(key):null;
 const verified=listing?.status==='verified';
 const dates=verified?listing.expirations||[]:[];
 const manual=manualExpiryIds.has(idea.id);
 const selected=dates.includes(idea.expiry);
 const status=expirationListingStatus(idea.expiry,listing);
 // Native mobile calendars cannot selectively gray out arbitrary listed dates.
 // Always show the SAME verified-date dropdown on phone and desktop. A calendar
 // is only exposed when a user explicitly requests an unverified manual override.
 const retry=key&&listing?.status==='error'?'<span class="expiry-inline-status warning">Retry ↻</span>':'';
 const manualLink=!manual&&(!verified||!dates.length)
  ?'<button class="expiry-secondary-action" type="button" data-action="enter-manual-expiry" data-plan-id="'+esc(idea.id)+'" title="Choose an unverified date manually">Manual</button>':'';
 const returnLink=manual
  ?'<button class="expiry-secondary-action" type="button" data-action="use-listed-expirations" data-plan-id="'+esc(idea.id)+'">Listed dates</button>':'';
 const regularToggle='<label class="expiry-regular-toggle" title="Only verified standard Friday weekly/monthly and quarter-end expirations; uncheck to fetch every expiry"><input type="checkbox" name="regularExpiriesOnly" aria-label="Regular expirations only"'+(regularExpiriesOnly?' checked':'')+'> Regular only</label>';
 const label='<span class="expiry-field-heading"><span class="expiry-field-title">EXPIRATION</span>'+regularToggle+'<span data-expiry-status>'+expiryIndicator(idea)+'</span>'+retry+manualLink+returnLink+'</span>';
 const title=regularExpiriesOnly?'Verified regular expirations for this ticker and option type. Choose a strike afterward in View chain.':'All verified standard expirations for this ticker and option type. Verify the exact strike separately.';
 const refreshIcon='<button type="button" class="expiry-refresh-icon" data-action="refresh-listed-expirations" data-plan-id="'+esc(idea.id)+'" aria-label="Refresh expirations" title="Refresh expiration dates for this ticker and type"'+(key?'':' disabled')+'>↻</button>';
 let control='';
 if(manual){
  control='<input type="date" name="expiry" aria-label="Manual expiration (unverified)" value="'+esc(idea.expiry||'')+'" title="Manual override: not a verified listed expiration">';
 }else{
  let placeholder='';
  if(!key)placeholder='Enter ticker first';
  else if(!listing||listing.status==='loading')placeholder='Checking listed dates…';
  else if(!verified)placeholder='Unable to verify · Retry';
  else if(!dates.length)placeholder='No listed dates for this contract';
  else if(parseDay(idea.expiry)&&!selected)placeholder=fmtDate(idea.expiry,true)+(status==='filtered'?' · Hidden by filter':status==='outside-range'?' · Unverified':' · Not listed');
  else if(!selected)placeholder='Choose listed expiration…';
  const disabled=!verified||!dates.length;
  const needsPlaceholder=disabled||!selected;
  const options=dates.map(d=>'<option value="'+esc(d)+'"'+(selected&&d===idea.expiry?' selected':'')+'>'+esc(fmtDate(d,true))+(d===today()?' (0DTE)':regularExpirationKind(d)?' (Regular)':'')+'</option>').join('');
  control='<select name="listedExpiry" aria-label="Available listed expiration dates" title="'+title+'"'+
   (disabled?' disabled':'')+(verified&&!selected&&parseDay(idea.expiry)?' class="expiry-unlisted"':'')+'>'+
   (needsPlaceholder?'<option value="" disabled selected>'+placeholder+'</option>':'')+
   options+(verified&&dates.length?'<option value="__manual__">Enter date manually (unverified)…</option>':'')+
   '</select><input type="hidden" name="expiry" value="'+esc(idea.expiry||'')+'">';
 }
 return '<div class="draft-expiration-field" data-expiration-field>'+label+'<div class="expiry-select-row">'+control+refreshIcon+'</div></div>';
}
function updateListingCard(idea){
 const card=[...document.querySelectorAll('[data-draft-id]')].find(x=>x.dataset.draftId===idea.id);
 if(!card)return;
 const badge=card.querySelector('[data-listing-badge]'),field=card.querySelector('[data-expiration-field]');
 if(badge)badge.innerHTML=listingBadge(idea);
 if(field){
  const live=field.querySelector('[data-expiry-status]');
  if(live)live.innerHTML=expiryIndicator(idea);
  // Never destroy the actual date input or dropdown while the user is
  // interacting with it; delegated change handling updates it afterward.
  if(field.dataset.dispatchingExpiry!=='true'&&!field.contains(document.activeElement)){
   const invalid=field.querySelector('[aria-errormessage="analysisInputError"]');
   field.outerHTML=expirationField(idea);
   if(invalid){
    const control=card.querySelector('[name="listedExpiry"],input[type="date"][name="expiry"]');
    control?.setAttribute('aria-invalid','true');
    control?.setAttribute('aria-errormessage','analysisInputError');
   }
  }
 }
}
function updateListingCardsForKey(key){
 for(const idea of plannerIdeas())if(scopedExpirationKey(idea)===key)updateListingCard(idea);
}
function draftQuoteUnavailableReason(idea){
 if(!buildOCCSymbol(draftContract(idea)))return 'Select a valid ticker, expiration and strike first.';
 if(idea.expiry<today())return 'This contract has expired.';
 const timing=intradayTiming(idea,new Date(),state.customClosed||[]);
 return timing&&(!timing.session||timing.expired)?'Same-day model session is closed.':'';
}
function canRefreshDraftQuote(idea){return !draftQuoteUnavailableReason(idea);}
// Exact-contract diagnostics are in-memory only; not synced, saved or priced.
const draftQuoteDiagnostics=new WeakMap();
const draftPriceClears=new WeakMap(),draftMarketIntent=new WeakMap(),draftMarketAnchor=new WeakMap();
function renderQuoteDiagnostics(host,options){
 if(!host)return;
 const rows=quoteDiagnosticRows(options);
 host.innerHTML=rows.map(([label,value])=>'<div class="quote-diagnostic-row"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>').join('');
}
function draftDiagnosticOptions(idea,values){
 const c=draftContract(idea),symbol=buildOCCSymbol(c),p=idea.preview||{},capture=draftQuoteDiagnostics.get(idea);
 const model=values.model;
 const anchor=draftMarketAnchor.get(idea);
 const method=idea.premiumDriver==='price'?(anchor==='price'?'Market midpoint → estimated underlying':idea.priceManual?'Manual premium → estimated underlying':'Reference premium → estimated underlying'):idea.premiumDriver==='underlying'?(anchor==='underlying'?'Market underlying → theoretical premium':'Manual underlying → theoretical premium'):idea.priceManual?'Manual premium':idea.modeledPremium|| (freshQuickMidpoint(c,idea,new Date(),state.customClosed||[])&&String(idea.price)===String(idea.marketMid)?'Indicative midpoint':Number(idea.price)>0?'Prior/planned premium (not verified)':'No usable premium');
 return {...(capture?.symbol===symbol?capture:{}),contract:c,symbol,trade:underlyingTrade(idea),model,spot:values.spot,premium:idea.price,method,ivSource:p.quoteSource,ivAt:p.ivAt,confidence:p.ivConfidence,manualDriver:idea.premiumDriver|| (idea.priceManual?'price':''),marketAnchor:anchor,usableSpot:usableQuickSpot(underlyingTrade(idea),new Date(),state.customClosed||[]),closed:state.customClosed||[]};
}
const underlyingTrades=new Map();
function underlyingTrade(idea){
 return underlyingTrades.get(normalizeTicker(idea.ticker))?.trade;
}
function quickUnderlyingValues(idea){
 const contract=draftContract(idea),trade=underlyingTrade(idea);
 const now=new Date(),closed=state.customClosed||[],model=contractNotListed(idea)?null:quickPremiumModel(contract,idea,now,closed);
 const opening=isQuickPremarket(now,closed)||!!model?.opening;
 if(idea.premiumDriver==='price'){
  const implied=impliedQuickUnderlying(model,contract,idea.price),openingTime=quickOpeningValuationLabel(model,now);
  return {spot:implied===null?'':implied.toFixed(2),source:implied===null?'Estimate unavailable':'Est. underlying'+(openingTime?' · at open '+openingTime:''),model};
 }
 if(idea.premiumDriver==='underlying')return {spot:idea.scenarioSpot,source:draftMarketAnchor.get(idea)==='underlying'?'Market underlying · source':'Manual',model};
 if(!trade)return {spot:'',source:'',model,opening};
 const time=new Date(trade.at),day=torontoToday(time),current=day===today();
 const session=!current?'Prior trade':+time<easternClockMs(day,9,30)?'Premarket':+time>=easternCloseMs(day)?'After hours':'Regular session';
 const clock=time.toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit',second:'2-digit'});
 return {spot:String(trade.price),source:session+(!usableQuickSpot(trade,now,closed)?' · Stale':'')+' · '+(!current?fmtDate(day)+' ':'')+clock+' ET'+(trade.feed==='delayed_sip'?' · Delayed SIP':trade.feed==='iex'?' · IEX':trade.feed==='sip'?' · SIP':trade.feed?.includes('parity')?' · Implied from options':''),
  autoModel:usableQuickSpot(trade,now,closed)&&!!model&&!freshQuickMidpoint(contract,idea,now,closed),model,opening};
}
function updateQuickPremium(idea){
 const c=draftContract(idea);
 if(!c||idea.priceManual||idea.premiumDriver==='price')return;
 const now=new Date(),closed=state.customClosed||[],fresh=!contractNotListed(idea)&&freshQuickMidpoint(c,idea,now,closed);
 const values=fresh&&!idea.premiumDriver?{}:quickUnderlyingValues(idea);
 const result=resolveQuickPremium(idea,values,fresh);
 if(!result)return;
 idea.price=result.price;
 if(result.label)idea.modeledPremium=result.label;
 else delete idea.modeledPremium;
}
function renderQuickPremiumFields(card,idea){
 renderExactStrike(card,idea);
 const spot=card?.querySelector('[name="scenarioSpot"]');
 if(!spot){if(card?.querySelector('.draft-quote-detail[open]'))renderQuoteDiagnostics(card.querySelector('[data-quote-diagnostics]'),draftDiagnosticOptions(idea,quickUnderlyingValues(idea)));return;}
 const values=quickUnderlyingValues(idea);
 renderQuoteDiagnostics(card?.querySelector('[data-quote-diagnostics]'),draftDiagnosticOptions(idea,values));
 if(document.activeElement!==spot)spot.value=values.spot;
 const premium=card.querySelector('[name="price"]');
 if(document.activeElement!==premium)premium.value=idea.price;
 card.querySelector('[data-underlying-source]').textContent=idea.premiumDriver?values.source:(values.source?values.source.split(' · ')[0]+(values.source.includes('Stale')?' · Stale':''):'');
 const spotDetail=card.querySelector('[data-pricing-spot-detail]');if(spotDetail)spotDetail.textContent=values.source;
 const range=values.model&&Number(values.spot)>0&&(values.autoModel||idea.premiumDriver)?values.model.range(Number(values.spot)):null;
 const modelNote=card.querySelector('[data-model-premium]');
 modelNote.textContent=idea.premiumDriver==='price'&&!idea.priceManual?(draftMarketAnchor.get(idea)==='price'?'Indicative mid · sizing only':'Reference premium · sizing only'):idea.modeledPremium||
  (idea.premiumDriver==='underlying'&&Number(values.spot)>0?'Estimate unavailable':idea.priceManual?'':
   Number(idea.marketMid)>0&&idea.price===idea.marketMid?(freshQuickMidpoint(draftContract(idea),idea,new Date(),state.customClosed||[])?'Indicative mid':'Prior indicative mid'):'');
 if(idea.modeledPremium==='Opening estimate unavailable')modelNote.textContent='Estimate unavailable';
 const openingTime=quickOpeningValuationLabel(values.model);
 if(idea.modeledPremium==='Est. at open'&&openingTime&&Number(idea.price)>0)modelNote.textContent+=' · '+openingTime;
 const bounded=values.model?.quoteRange&&Number(values.spot)>0&&(values.autoModel||idea.premiumDriver)?values.model.quoteRange(Number(values.spot)):null;
 if(bounded&&Number(idea.price)>0&&idea.modeledPremium)modelNote.textContent+=' · Low confidence';
 const pricingDetail=card.querySelector('[data-pricing-model-detail]');
 if(pricingDetail)pricingDetail.textContent=values.model?'IV '+values.model.ivPct.toFixed(1)+'%'+(values.model.manual?' (manual)':values.model.ivAt?' · '+fmtDate(torontoToday(new Date(values.model.ivAt)))+' quote date':'')+(range?' · IV ±20%: '+usd(range.low)+'–'+usd(range.high):'')+(bounded?' · Historical bid/ask IV range: '+usd(bounded.low)+'–'+usd(bounded.high)+' · low confidence':''):(freshQuickMidpoint(draftContract(idea),idea,new Date(),state.customClosed||[])?'Midpoint available; IV needed only for scenario calculations.':'Model unavailable · refresh or enter IV manually.');
 renderPriceDirection(card,pricingDirection(idea.premiumDriver|| (idea.priceManual?'price':''),{premium:idea.price,modeled:idea.modeledPremium}));
 const summary=card.querySelector('[data-idea-premium]');
 if(summary)summary.innerHTML=Number(idea.price)>0?usdWithCad(Number(idea.price),account().fx):'—';
}
async function fetchUnderlying(idea,{force=false}={}){
 const ticker=normalizeTicker(idea.ticker),entry=underlyingTrades.get(ticker);
 if(ticker==='SPXW')return;
 if(!/^[A-Z][A-Z0-9.\-]{0,11}$/.test(ticker)||entry?.pending||(!force&&entry&&Date.now()-entry.at<30000))return;
 const request={at:Date.now(),trade:entry?.trade,pending:true};
 underlyingTrades.set(ticker,request);
 try{
  const response=await fetch('/api/underlying-price?symbol='+encodeURIComponent(ticker),{cache:'no-store',signal:AbortSignal.timeout(7000)});
  const trade=response.ok?await response.json():null;
  if(trade?.ticker===ticker&&Number.isFinite(trade.price)&&trade.price>0&&Number.isFinite(Date.parse(trade.at)))request.trade=trade;
 }catch{/* The last successful trade retains its original timestamp. */}
 finally{request.pending=false;}
 if(isIntraday(account()))return;
 let changed=false;
 for(const draft of plannerIdeas()){
  if(normalizeTicker(draft.ticker)!==ticker)continue;
  const before=draft.price,previousLabel=draft.modeledPremium;
  updateQuickPremium(draft);
  changed ||= before!==draft.price||previousLabel!==draft.modeledPremium;
 }
 if(changed)persistPlannerDrafts();
 updatePlannerMetrics(analytics());
}

function cancelDraftQuote(idea){
 if(!idea)return;
 const pending=pendingDraftQuotes.get(idea);
 if(pending){pendingDraftQuotes.delete(idea);pending.controller.abort();}
}
function draftQuoteButton(idea,placement='compact'){
 const busy=pendingDraftQuotes.has(idea),reason=draftQuoteUnavailableReason(idea);
 if(placement==='editor'||placement==='underlying'){
  const anchor=placement==='editor'?'price':'underlying',label=anchor==='price'?'Refresh premium market price':'Refresh underlying market price';
  return `<button type="button" class="price-clear-icon price-refresh-icon" data-action="refresh-draft-price-field" data-plan-id="${esc(idea.id)}" data-refresh-field="${anchor}" aria-label="${label}" title="${esc(reason||(anchor==='price'?'Fetch qualified option midpoint and project underlying':'Fetch current underlying and project premium'))}" aria-busy="${busy}" ${reason||busy?'disabled':''}>${priceRefreshGlyph()}</button>`;
 }
 return `<button type="button" class="fee-reset-mini draft-premium-refresh draft-premium-refresh-${placement}" data-action="refresh-draft-premium" data-plan-id="${esc(idea.id)}" title="${esc(reason||'Refresh exact option and underlying data. Use a qualified midpoint first, then an IV-based estimate.')}" aria-label="Refresh buy premium" ${reason||busy?'disabled':''}>${busy?'Refreshing…':'↻ Refresh premium'}</button>`;
}
function updateDraftQuoteButton(card,idea){
 const busy=pendingDraftQuotes.has(idea),reason=draftQuoteUnavailableReason(idea);
 for(const button of card?.querySelectorAll('[data-action="refresh-draft-premium"]')||[]){
  button.disabled=busy||Boolean(reason);button.textContent=busy?'Refreshing…':'↻ Refresh premium';
  button.title=reason||'Refresh exact option and underlying data. Use a qualified midpoint first, then an IV-based estimate.';
 }
 for(const button of card?.querySelectorAll('[data-action="refresh-draft-price-field"]')||[]){button.disabled=busy||Boolean(reason);button.setAttribute('aria-busy',String(busy));button.title=reason||(button.dataset.refreshField==='price'?'Fetch qualified option midpoint and project underlying':'Fetch current underlying and project premium');}
 const hint=card?.querySelector('[data-premium-refresh-hint]');
 if(hint){hint.textContent=reason||(!Number(idea.price)?'No premium yet. Refresh or enter your IBKR premium.':'');hint.hidden=!hint.textContent;}
}
function showInlineQuoteLoading(idea){
 const card=[...document.querySelectorAll('[data-draft-id]')].find(x=>x.dataset.draftId===idea?.id);
 if(!card)return;
 updateDraftQuoteButton(card,idea);
 const quote=card.querySelector('[data-idea-quote]');
 if(quote&&idea.quoteStatus==='loading'){
  quote.dataset.tone='loading';
  quote.innerHTML='<span class="mini-spin" aria-hidden="true"></span> Fetching quote…';
 }
}
async function ensureListedExpirations(idea,force=false){
 const key=scopedExpirationKey(idea);
 if(!key)return;
 const current=expirationListings.get(key);
 if(current?.status==='loading'&&!force)return;
 if(!force&&current?.status==='verified'&&Date.now()-current.fetchedAt<LISTING_TTL_MS){
  updateListingCardsForKey(key);return;
 }
 // Explicit refresh can restart a stalled call. A superseded response cannot
 // overwrite fresh data or leave an infinite spinner behind.
 pendingListingRequests.get(key)?.controller.abort();
 const controller=new AbortController(),request={controller};
 pendingListingRequests.set(key,request);
 expirationListings.set(key,{status:'loading'});
 updateListingCardsForKey(key);
 const [ticker,type,scope]=key.split('|');
 const timeout=setTimeout(()=>controller.abort(),12500);
 try{
  const query=new URLSearchParams({ticker,type:type.toLowerCase(),scope});
  const response=await fetch('/api/option-expirations?'+query,{cache:'no-store',signal:controller.signal});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(data.error||'Listing service unavailable.');
  if(data.status!=='verified'||data.ticker!==ticker||data.type!==type.toLowerCase()||
   data.scope!==scope||!Array.isArray(data.expirations))throw Error('Option listing response could not be verified.');
  if(pendingListingRequests.get(key)!==request)return;
  expirationListings.set(key,{status:'verified',scope,expirations:normalizeListedDates(data.expirations),
   checkedFrom:data.checkedFrom,checkedThrough:data.checkedThrough,fetchedAt:Date.now()});
 }catch(e){
  if(pendingListingRequests.get(key)!==request)return;
  expirationListings.set(key,{status:'error',message:controller.signal.aborted?'Lookup timed out. Tap ↻ to retry.':String(e.message||'Lookup unavailable').slice(0,170),fetchedAt:Date.now()});
 }finally{
  clearTimeout(timeout);
  if(pendingListingRequests.get(key)===request){
   pendingListingRequests.delete(key);
   updateListingCardsForKey(key);
  }
 }
}
function queueListedExpirations(idea,immediate=false){
 if(listingDebounce)clearTimeout(listingDebounce);
 if(!scopedExpirationKey(idea)){updateListingCard(idea);return;}
 if(immediate){void ensureListedExpirations(idea);return;}
 const id=idea.id,key=scopedExpirationKey(idea);
 listingDebounce=setTimeout(()=>{
  const current=plannerIdeas().find(i=>i.id===id);
  if(current&&scopedExpirationKey(current)===key)void ensureListedExpirations(current);
 },600);
}
function applyListedExpiry(ideaId,date){
 const idea=plannerIdeas().find(x=>x.id===ideaId);
 const listing=idea&&expirationListings.get(scopedExpirationKey(idea));
 if(!idea||!parseDay(date)||listing?.status!=='verified'||!listing.expirations.includes(date))return;
 const card=[...document.querySelectorAll('[data-draft-id]')].find(x=>x.dataset.draftId===idea.id);
 const field=card?.querySelector('input[name="expiry"]');
 if(!field)return;
 if(field.value===date){updateListingCard(idea);return;}
 // Dispatch both events against the ORIGINAL connected input. Otherwise
 // the input handler can rerender and detach the hidden field before 'change'
 // reaches the delegated quote-refresh listener (especially on mobile).
 const wrapper=field.closest('[data-expiration-field]');
 if(wrapper)wrapper.dataset.dispatchingExpiry='true';
 try{
  field.value=date;
  field.dispatchEvent(new Event('input',{bubbles:true}));
  field.dispatchEvent(new Event('change',{bubbles:true}));
 }finally{if(wrapper)delete wrapper.dataset.dispatchingExpiry;}
 card.querySelector('select[name="listedExpiry"]')?.blur();
 updateListingCard(idea);
}
function contractDisplayParts(idea){
 const expiryValid=Boolean(parseDay(idea?.expiry));
 const rawStrike=String(idea?.strike??'').trim(),strike=Number(rawStrike);
 const strikeValid=Boolean(rawStrike)&&Number.isFinite(strike)&&strike>0&&strike<=99999.999;
 const side=idea?.optionType==='Put'?'PUT':'CALL';
 return {
  hasExpiry:expiryValid,
  expiry:expiryValid?fmtDate(idea.expiry,true):'Select expiry',
  hasStrike:strikeValid,
  strike:strikeValid?'$'+strike.toLocaleString('en-US',{maximumFractionDigits:3})+' '+side:'Select strike'
 };
}
function compactContractMarkup(idea){
 const c=contractDisplayParts(idea);
 return '<span class="draft-contract-piece draft-contract-expiry'+(c.hasExpiry?'':' is-missing')+'">'+esc(c.expiry)+'</span>'+
  '<span class="draft-contract-separator" aria-hidden="true">·</span>'+
  '<strong class="draft-contract-piece draft-contract-strike'+(c.hasStrike?'':' is-missing')+'">'+esc(c.strike)+'</strong>';
}
function bidContractMarkup(idea,editing){
 const bid=idea.expiry>=today()?activeBidPremium(idea):null;
 const badge=bid===null?'':`<span class="draft-bid-pill" title="Active bid · USD per share">Bid ${bid.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4})}</span>`;
 const contract=`<span data-idea-contract>${compactContractMarkup(idea)}</span>`;
 if(!editing)return `<span class="draft-contract-hero">${contract}</span>${badge}`;
 return `<button type="button" class="draft-contract-hero draft-bid-toggle" data-action="toggle-idea-bid" data-plan-id="${esc(idea.id)}" aria-pressed="${bid!==null}" title="${bid===null?'Save the current Buy Premium as an active bid':'Clear this active bid'}">${contract}${badge||'<small>Mark bid active</small>'}</button>`;
}
function renderPlanner(m){
 if(plannerTogglePress&&plannerTogglePress.accountId===m.account.id){plannerRenderPending=true;return;}
 if(plannerTogglePress)releasePlannerTogglePress(false);
 const focused=document.activeElement,editingCard=focused?.closest?.('.draft-idea');
 if(activeTab==='dashboard'&&calculatorEditingControl(focused)&&editingCard&&
  editingCard.dataset.accountId===m.account.id&&expandedPlanId===editingCard.dataset.draftId&&
  plannerIdeas(m.account.id).some(idea=>idea.id===expandedPlanId&&draftContractKey(idea)===editingCard.dataset.contractKey)){
  plannerInputRenderPending=true;
  updatePlannerMetrics(m);return;
 }
 plannerInputRenderPending=false;
 clearTimeout(plannerInputReleaseTimer);
 renderPortfolioOptions(m.account.id);
 const ideas=plannerIdeas(m.account.id);
 if($('planSortSelect'))$('planSortSelect').value=planSortMode;
 let changed=false;
 for(const idea of ideas){
  if(!idea.stressCustom&&String(idea.stress)!==String(m.account.stressPct)){idea.stress=String(m.account.stressPct);changed=true;}
  if(!idea.feeManual){const fee=estimateOrderFee(m.account,'BUY',idea.qty).toFixed(2);if(String(idea.fee)!==fee){idea.fee=fee;changed=true;}}
 }
 if(changed)persistPlannerDrafts();
 const priorSizes=JSON.stringify(ideas);for(const idea of ideas)if(idea.contractSymbol||idea.marketMid||idea.modeledPremium||idea.premiumDriver==='underlying'||isQuickPremarket(new Date(),state.customClosed||[]))updateQuickPremium(idea);sizeDrafts(ideas,m);if(priorSizes!==JSON.stringify(ideas))persistPlannerDrafts();
 const sortedIdeas=sortPlanIdeas(ideas,planSortMode);
 const activeId=expandedPlanId||selectedPreviewId;
 if(planSortMode==='modified'&&activeId){
  const visible=[...document.querySelectorAll('#quickPlanner .draft-idea')];
  const from=sortedIdeas.findIndex(idea=>idea.id===activeId);
  const to=visible.findIndex(card=>card.dataset.draftId===activeId);
  if(from>=0&&to>=0&&from!==to)sortedIdeas.splice(to,0,sortedIdeas.splice(from,1)[0]);
 }
 const basket=calculatePlanBasket(planSortMode==='modified'?ideas:sortedIdeas,m.account,m.availableCad,m.positions);
 const byId=new Map(basket.rows.map(x=>[x.id,x]));
 const fixedIdeaCap=activeIdeaCapCad(m.account);
 const openQuoteIds=new Set([...$('quickPlanner').querySelectorAll('.draft-quote-detail[open]')].map(d=>d.closest('.draft-idea')).filter(c=>c?.dataset.accountId===m.account.id).map(c=>c.dataset.draftId));
 $('quickPlanner').innerHTML=sortedIdeas.map((idea,index)=>{
  const editing=expandedPlanId===idea.id,active=editing||(optionPanelMode==='chain'&&selectedPreviewId===idea.id);
  const detailsOpen=editing||(optionPanelMode==='chain'&&selectedPreviewId===idea.id);
  const riskRow=byId.get(idea.id),overCap=Boolean(riskRow?.overIdeaCap);
  const capOverCad=overCap?riskRow.totalReserveCad-fixedIdeaCap:0;
  const symbol=normalizeTicker(idea.ticker)||'NEW TICKER',name=idea.name||'Untitled idea';

  const moneyOrDash=v=>String(v??'').trim()&&Number.isFinite(Number(v))&&Number(v)>0?usd(Number(v))+' ('+cad(Number(v)*m.account.fx)+')':'—';
  const mid=moneyOrDash(idea.marketMid),p=idea.preview||{};
  const busy=pendingDraftQuotes.has(idea);
  const quote=busy?'Fetching quote…':idea.quoteStatus==='unavailable'?'Quote unavailable · verify planned premium':idea.quoteStatus==='indicative'?`Indicative mid ${mid}`:idea.quoteStatus==='saved'||idea.quoteStatus==='loading'?'Saved indicative quote · refresh':'Quote not loaded';
  const quoteTone=busy?'loading':idea.quoteStatus==='unavailable'?'warning':idea.quoteStatus==='indicative'?'indicative':idea.quoteStatus==='saved'||idea.quoteStatus==='loading'?'warning':'empty';
  return `<article class="draft-idea ${active?'is-active':''} ${editing?'is-expanded':'is-collapsed'} ${overCap?'is-over-idea-cap':''}" data-draft-id="${esc(idea.id)}" data-account-id="${esc(m.account.id)}" data-contract-key="${esc(draftContractKey(idea))}" data-manual-premium="${Boolean(idea.priceManual)}">
    <div class="draft-head"><button type="button" class="draft-toggle" data-action="toggle-plan-details" data-plan-id="${esc(idea.id)}" aria-expanded="${detailsOpen}" aria-label="${detailsOpen?'Collapse':'Expand'} ${esc(symbol)} ${esc(name)}" title="${detailsOpen?'Collapse idea':'Expand idea'}">${detailsOpen?'−':'+'}</button><div class="draft-identity"><strong class="draft-ticker" data-idea-ticker>${esc(symbol)}</strong><span class="draft-idea-name" data-idea-name>${esc(name)}</span><div class="draft-contract-group">${bidContractMarkup(idea,editing)}</div><span data-listing-badge class="draft-listing-indicator">${listingBadge(idea)}</span></div>
      <div class="draft-actions"><button type="button" class="draft-preview-btn" data-action="analyze-idea" data-plan-id="${esc(idea.id)}" aria-pressed="${selectedPreviewId===idea.id&&optionPanelMode==='analyze'}">${selectedPreviewId===idea.id&&optionPanelMode==='analyze'?'Hide %':'Analyze %'}</button><button type="button" class="draft-chain-btn" data-action="view-option-chain" data-plan-id="${esc(idea.id)}" aria-pressed="${selectedPreviewId===idea.id&&optionPanelMode==='chain'}" title="Compare call and put volume, open interest and indicative quotes for this expiration">${selectedPreviewId===idea.id&&optionPanelMode==='chain'?'Hide chain':'View chain'}</button><button type="button" class="draft-edit-btn" data-action="copy-planner-idea" data-plan-id="${esc(idea.id)}" title="Copy only this idea to another portfolio" ${state.accounts.length<2||isEmptyPlannerPlaceholder(idea)?'disabled':''}>Copy to portfolio…</button><button type="button" class="draft-edit-btn draft-park-btn" data-action="park-plan-idea" data-plan-id="${esc(idea.id)}" title="Save the idea and all its targets for later" ${isEmptyPlannerPlaceholder(idea)?'disabled':''}>Save for later</button><button type="button" class="draft-record" data-action="plan-to-position" data-plan-id="${esc(idea.id)}" ${riskRow?.valid&&riskRow.qty>0&&draftContract(idea)?'':'disabled'}>${riskRow?.existingQty?'Record add':'Record'}</button></div><button type="button" class="draft-remove" data-action="remove-plan-idea" data-plan-id="${esc(idea.id)}" title="Delete idea" aria-label="Delete ${esc(symbol)} ${esc(name)}">×</button></div>
    <div class="draft-compact-line"><span class="draft-mini-field"><strong data-idea-held></strong> Add <strong data-idea-qty>${esc(idea.qty||'—')}</strong></span><span class="draft-mini-field draft-premium-summary">Premium <strong data-idea-premium>${Number(idea.price)>0&&Number.isFinite(Number(idea.price))?usdWithCad(Number(idea.price),m.account.fx):"—"}</strong><small>/share</small> ${draftQuoteButton(idea)}</span><span class="draft-loss-summary"><span class="draft-mini-field" data-idea-loss></span><span class="draft-mini-field" data-idea-stressed-loss></span></span><span class="draft-mini-quote" data-tone="${quoteTone}" data-idea-quote>${busy?'<span class="mini-spin" aria-hidden="true"></span> ':''}${esc(quote)}</span></div>
    ${active?'<small class="draft-record-hint" id="draftRecordHint" data-record-hint hidden></small>':''}
    <div class="draft-cap-alert" data-cap-warning="${esc(idea.id)}" role="status" ${overCap?'':'hidden'}>${overCap?`<strong>ABOVE FIXED IDEA CAP · +${cad(capOverCad)}</strong><span>Combined position uses ${cad(riskRow.totalReserveCad)} vs your ${cad(fixedIdeaCap)} guide. Rolling pool is separate.</span><button type="button" data-action="focus-cap-policy" title="Review your fixed versus flexible risk allocation">Review policy</button>`:''}</div>
    ${editing?`<div class="draft-editor"><div class="draft-editor-heading"><strong>Contract setup</strong><span>Independent contract and assumptions per idea</span></div><p class="draft-analysis-error" id="analysisInputError" data-analysis-error role="alert" hidden></p>
      <label class="draft-name-field"><span>IDEA NAME</span><input type="text" name="name" maxlength="80" value="${esc(idea.name||'')}" placeholder="Breakout continuation"></label>
      <div class="draft-contract-fields quick-contract-row"><label><span>TICKER</span><input type="text" name="ticker" maxlength="12" value="${esc(idea.ticker||'')}" placeholder="IREN" autocomplete="off" spellcheck="false"></label><label><span>TYPE</span><select name="optionType"><option value="Call" ${idea.optionType!=='Put'?'selected':''}>Call</option><option value="Put" ${idea.optionType==='Put'?'selected':''}>Put</option></select></label>${expirationField(idea)}<label><span>STRIKE (USD)</span><input type="number" name="strike" min="0.001" step="0.001" value="${esc(idea.strike||'')}" placeholder="Choose in chain"><small class="quick-price-note" data-exact-strike-status></small></label><div class="quote-price-pair"><div class="quick-spot-field"><label for="quick-spot-${esc(idea.id)}"><span>UNDERLYING (USD)</span></label><div class="price-input-with-clear"><input id="quick-spot-${esc(idea.id)}" type="number" inputmode="decimal" name="scenarioSpot" min="0.01" step="any"><button type="button" class="price-clear-icon" data-action="clear-draft-price-field" data-plan-id="${esc(idea.id)}" data-clear-field="underlying" aria-label="Clear underlying" title="Clear underlying; clear both to restore market pricing">${priceClearGlyph()}</button>${draftQuoteButton(idea,'underlying')}</div><small class="quick-price-note" data-underlying-source></small></div><div class="draft-premium-field"><label for="quick-premium-${esc(idea.id)}"><span>PREMIUM (USD)</span></label><div class="price-input-with-clear"><input id="quick-premium-${esc(idea.id)}" type="number" inputmode="decimal" name="price" min="0.01" step="0.0001" value="${esc(idea.price)}" aria-label="Idea ${index+1} price per share in USD"><button type="button" class="price-clear-icon" data-action="clear-draft-price-field" data-plan-id="${esc(idea.id)}" data-clear-field="premium" aria-label="Clear premium" title="Clear premium; clear both to restore market pricing">${priceClearGlyph()}</button>${draftQuoteButton(idea,'editor')}</div><small data-premium-refresh-hint class="quick-price-note" hidden></small><small class="quick-price-note" data-model-premium></small></div>${priceDirectionMarkup()}</div><label class="draft-fee-field"><span>FEES (USD) <button class="fee-reset-mini" type="button" data-action="reset-draft-fee" data-plan-id="${esc(idea.id)}">Auto</button></span><input type="number" inputmode="decimal" name="fee" min="0" step="0.01" value="${esc(idea.fee)}" aria-label="Idea ${index+1} total entry commissions in USD"></label></div>
      <div class="draft-fields quick-risk-row"><label><span>EST. LOSS %</span><input type="number" inputmode="decimal" name="plannedLossPct" min="0" max="100" step=".1" value="${esc(idea.plannedLossPct??'')}" placeholder="${riskRow?.positionId&&riskRow.plannedLossPct!=null?esc(riskRow.plannedLossPct):'Not set'}" aria-label="Idea ${index+1} estimated loss at invalidation percent"></label><label><span>STRESS ×</span><input type="number" inputmode="decimal" min="1" step="0.1" name="stressMultiple" value="${esc(idea.stressMultiple??'2')}"></label><label><span>STRESS RISK %</span><input name="stress" type="number" readonly></label>
      <label class="draft-qty-field"><span>ADDITIONAL QTY <button class="fee-reset-mini" type="button" data-action="auto-size" data-plan-id="${esc(idea.id)}">Auto</button></span><span class="draft-qty-row"><input type="number" inputmode="numeric" name="qty" min="0" step="1" value="${esc(idea.qty)}" aria-label="Idea ${index+1} contract quantity"><small class="draft-qty-extra" id="draftQuantityHint" data-qty-extra aria-live="polite" hidden></small></span></label>
      <div class="quick-available"><label><span>CAD AVAILABLE</span><input readonly data-risk-room aria-label="CAD available"></label><small data-sizing aria-live="polite"></small></div></div></div>`:''}
    <div class="draft-metrics" data-plan-status="${esc(idea.id)}"></div>
    <details class="draft-quote-detail" ${openQuoteIds.has(idea.id)?'open':''}><summary>Quote details</summary><div class="draft-quote-body"><div class="quote-diagnostics-grid" data-quote-diagnostics></div>${editing?`<label class="quick-iv-field"><span>IV override (%)</span><input type="number" name="quickIv" min="0.01" max="1000" step="any" value="${esc(p.ivManual?p.ivPct:'')}" placeholder="${esc(p.ivPct||'Not available')}"></label>`:''}<p data-pricing-model-detail></p><p data-pricing-spot-detail></p><p>${esc(idea.quoteMessage||'Select a contract to request a quote.')}</p><small>Raw indicative quotes may be stale or rejected. Not executable OPRA quotes. Use both eraser icons consecutively to restore automatic market pricing.</small><button type="button" class="btn btn-outline quote-copy" data-copy-quote-diagnostics>Copy quote diagnostics</button></div></details>
   </article>`;
 }).join('')||'<p class="preview-prompt">No active ideas. Add an idea or restore one from Saved ideas.</p>';
 const addBtn=document.querySelector('[data-action="add-plan-idea"]');
 if(addBtn)addBtn.disabled=ideas.length>=MAX_PLAN_IDEAS;
 const savedBtn=$('savedIdeasButton');if(savedBtn)savedBtn.textContent='Saved ideas ('+(plannerSavedIdeas[m.account.id]||[]).length+')';

 updatePlannerMetrics(m);renderOptionPreview();
 const expanded=ideas.find(idea=>idea.id===expandedPlanId);
 if(expanded)void fetchUnderlying(expanded);
}
function updatePlannerMetrics(m){
 const drafts=plannerIdeas(m.account.id),beforeSizing=JSON.stringify(drafts);
 for(const idea of drafts)if(idea.contractSymbol||idea.marketMid||idea.modeledPremium||idea.premiumDriver==='underlying'||isQuickPremarket(new Date(),state.customClosed||[]))updateQuickPremium(idea);
 const sizing=sizeDrafts(drafts,m);
 if(JSON.stringify(drafts)!==beforeSizing)persistPlannerDrafts();
 const ideas=planSortMode==='modified'?drafts:sortPlanIdeas(drafts,planSortMode);const result=calculatePlanBasket(ideas,m.account,m.availableCad,m.positions);
 const activeCap=activeIdeaCapCad(m.account);
 for(const r of result.rows){const el=[...document.querySelectorAll('[data-plan-status]')].find(x=>x.dataset.planStatus===r.id);if(!el)continue;
   const card=el.closest?.('.draft-idea'),idea=ideas.find(i=>i.id===r.id);
   const held=card?.querySelector('[data-idea-held]'),record=card?.querySelector('[data-action="plan-to-position"]'),stressInput=card?.querySelector('[name="stress"]'),lossInput=card?.querySelector('[name="plannedLossPct"]'),copyBtn=card?.querySelector('[data-action="copy-planner-idea"]');
   if(copyBtn)copyBtn.disabled=state.accounts.length<2||isEmptyPlannerPlaceholder(idea);
   const parkBtn=card?.querySelector('[data-action="park-plan-idea"]');if(parkBtn)parkBtn.disabled=isEmptyPlannerPlaceholder(idea);
   updateDraftQuoteButton(card,idea);
   const quote=card?.querySelector('[data-idea-quote]');
   if(quote){
    const busy=pendingDraftQuotes.has(idea),fresh=freshQuickMidpoint(draftContract(idea),idea,new Date(),state.customClosed||[]);
    quote.dataset.tone=busy?'loading':fresh?'indicative':idea.quoteStatus?'warning':'empty';
    quote.textContent=busy?'Fetching quote…':idea.modeledPremium==='Est. at open'?'Estimated at open · '+(Number(idea.marketMid)>0?'reference mid '+usd(Number(idea.marketMid)):'no quoted midpoint'):idea.modeledPremium==='Opening estimate unavailable'?'Estimate unavailable'+(Number(idea.marketMid)>0?' · reference mid '+usd(Number(idea.marketMid)):''):idea.quoteStatus==='unavailable'?'Quote unavailable · verify planned premium':
     idea.quoteStatus==='indicative'&&Number(idea.marketMid)>0?(fresh?'Indicative mid ':'Prior indicative mid ')+usd(Number(idea.marketMid))+' ('+cad(Number(idea.marketMid)*m.account.fx)+')':
     idea.quoteStatus==='saved'||idea.quoteStatus==='loading'?'Saved indicative quote · refresh':'Quote not loaded';
   }
   renderQuickPremiumFields(card,idea);
   renderAnalysisValidation(card,idea,r.existingQty);
   if(lossInput)lossInput.placeholder=r.positionId&&r.plannedLossPct!=null?String(r.plannedLossPct):'Not set';
   const lossLabel=card?.querySelector('[data-idea-loss]');if(lossLabel){lossLabel.hidden=!r.valid||r.plannedLossPct==null;lossLabel.innerHTML=r.valid&&r.plannedLossPct!=null?`Planned loss ${Math.round(r.plannedLossPct)}% · ${usdWithCad(r.plannedLossUsd,m.account.fx)}`:'';}
   const stressedLoss=card?.querySelector('[data-idea-stressed-loss]');
   if(stressedLoss){
    stressedLoss.hidden=!r.valid;
    stressedLoss.innerHTML=r.valid?`Stressed loss ${m.account.mode==='strict'?100:r.stress}% · ${usdWithCad(r.totalReserveCad/m.account.fx,m.account.fx)}`:'';
   }
   if(held)held.textContent=r.existingQty?`${r.existingQty} held${r.valid?` / ${r.existingQty+r.qty} planned ·`:' ·'}`:'';
   if(record){
    const contract=draftContract(idea);
    record.disabled=!r.valid||!r.qty||!contract||contractNotListed(idea);
    record.textContent=r.existingQty?'Record add':'Record';
    const hint=card.querySelector('[data-record-hint]');
    if(hint&&record.disabled){
     hint.textContent=contractNotListed(idea)?'Strike not found in listing; verify the contract with your broker.':!contract?'Complete the contract to record.':!r.valid?r.reason:
      card.classList.contains('is-expanded')?'':
      `Enter at least 1 ${r.existingQty?'additional ':''}contract to record.`;
     hint.hidden=!hint.textContent;
     if(hint.hidden)record.removeAttribute('aria-describedby');
     else record.setAttribute('aria-describedby',hint.id);
    }else{
     if(hint)hint.hidden=true;
     record.removeAttribute('aria-describedby');
    }
   }
   const meta=sizing.get(idea.id);
   if(stressInput){
    stressInput.value=String(meta.stress);
    const mult=card.querySelector('[name="stressMultiple"]');
    mult.disabled=meta.locked;
    for(const key of ['qty','fee']){
     const input=card.querySelector('[name="'+key+'"]');
     if(input&&document.activeElement!==input)input.value=idea[key];
    }
    const extra=card.querySelector('[data-qty-extra]');
    const needsQty=!(Number(idea.qty)>0);
    const qtyField=card.querySelector('.draft-qty-field');
    qtyField.classList.toggle('needs-qty',needsQty);
    extra.textContent=meta.extra>0?`+${money(meta.extra)} for +1 con`:needsQty?(r.existingQty?'0 to hold only':'Enter qty'):'';
    extra.hidden=!extra.textContent;
    extra.title=meta.extra>0?`${cad(meta.extra)} more risk room for one additional contract`:'';
    qtyField.querySelector('[name="qty"]').setAttribute('aria-describedby',extra.hidden?'':'draftQuantityHint');
    const hint=card.querySelector('[data-sizing]');
    const note=meta.locked?(m.account.mode==='strict'?'Full premium reserve':'Existing position stress'):idea.autoQty===undefined?'Edit loss to auto-size':'';
    card.querySelector('[data-risk-room]').value=cad(meta.room);
    hint.innerHTML=(meta.valid?
     (idea.autoQty?'Auto':'Recommended')+' · '+meta.qty+(meta.qty===0?' · No contract fits':''):
     'Check premium, loss and multiplier')+(note?'<br>'+note:'');
   }
   const count=card?.querySelector('[data-idea-qty]');if(count)count.textContent=idea.qty||'—';
  const warnEl=[...document.querySelectorAll('[data-cap-warning]')].find(x=>x.dataset.capWarning===r.id);
  if(warnEl){
   warnEl.hidden=!r.valid||!r.overIdeaCap;
   const overCad=r.valid&&r.overIdeaCap?r.totalReserveCad-activeCap:0;
   if(!warnEl.hidden)warnEl.innerHTML=`<strong>ABOVE FIXED IDEA CAP · +${cad(overCad)}</strong><span>Combined position uses ${cad(r.totalReserveCad)} vs your ${cad(activeCap)} guide. Rolling pool is separate.</span><button type="button" data-action="focus-cap-policy">Review policy</button>`;
   warnEl.closest?.('.draft-idea')?.classList?.toggle('is-over-idea-cap',!warnEl.hidden);
  }
  if(!r.valid){el.className='draft-metrics draft-incomplete';el.textContent=r.reason;continue;}
  const warning=r.overIdeaCap?`<small class="draft-cap-warning">Fixed guide exceeded by ${cad(r.totalReserveCad-activeCap)} (limit ${cad(activeCap)})</small>`:'';
  el.className=`draft-metrics ${r.overBudget?'draft-breach':''}`;
  el.innerHTML=`<div class="draft-metric draft-premium-total"><span>Option premiums (USD)</span><strong>${usdWithCad(r.premiumTotalUsd,m.account.fx)}</strong><small>${r.qty} contracts × ${usd(r.price)} per share × 100</small></div>
    <div class="draft-metric"><span>Estimated buy fees (USD)</span><strong>${usdWithCad(r.fee,m.account.fx)}</strong><small>Additional to option premiums · estimated entry fees</small></div>
    <div class="draft-metric"><span>Additional stress risk (CAD)</span><strong>${cadWithUsd(r.reserveCad,m.account.fx)}</strong><small>${r.existingQty?`Held ${cad(r.existingReserveCad)} → combined ${cad(r.totalReserveCad)}`:m.account.mode==='strict'?'100% of estimated buy cost':`${r.stress}% assumed loss`}</small>${warning}</div>
    <div class="draft-metric"><span>Remaining Risk Budget (CAD)</span><strong>${cadWithUsd(r.remainingCad,m.account.fx)}</strong><small>After open positions, rolling losses and preceding drafts</small></div>`;
 }

 const capMode=$('plannerCapMode'),capHelp=$('plannerCapPolicyHelp');
 if(capMode)capMode.value=activeCap===null?'pool':'fixed';
 if(capHelp)capHelp.textContent=activeCap===null
  ?`Flexible: share ${cad(Math.max(0,result.availableCad))} currently available across one or several ideas. No individual cap warning; the combined rolling budget still applies. ${m.account.mode==='strict'?'Strict mode reserves the full option debit.':'Stress-loss reserves are estimates, not worst-case losses; an option can lose its full debit.'}`
  :`Fixed: each combined position or new idea is compared with ${cad(activeCap)}. A warning is advisory; the combined rolling risk ceiling still applies.`;
 const flags=$('plannerCapFlagSummary'),offenders=result.rows.filter(r=>r.valid&&r.overIdeaCap);
 if(flags){
  flags.hidden=!offenders.length;
  flags.innerHTML=offenders.length?`<strong>${offenders.length} idea${offenders.length===1?'':'s'} above your ${cad(activeCap)} fixed guide:</strong>
    <div class="planner-cap-offenders">${offenders.map(r=>{const idea=ideas.find(i=>i.id===r.id);const name=[normalizeTicker(idea?.ticker)||'UNTITLED',idea?.name].filter(Boolean).join(' · ');return `<button type="button" data-action="jump-to-cap-idea" data-plan-id="${esc(r.id)}">${esc(name)} · +${cad(r.totalReserveCad-activeCap)} over <span>Review idea</span></button>`;}).join('')}</div>
    <small>Use the risk policy selector to switch to Flexible rolling pool if you're intentionally concentrating risk. This does not increase the rolling ceiling.</small>`:''; 
 }
 const strip=$('plannerSummaryStrip');
 if(strip){
  const status=result.overBudget?'OVER BUDGET':!result.complete?'INCOMPLETE':result.overIdeaCap?'CAP REVIEW':'FITS';
  strip.dataset.status=result.overBudget?'danger':!result.complete||result.overIdeaCap?'warning':'good';
  const bids=activeBidTotals(m.account.id);
  const bidDrafts=bids.orders.map(({idea,premium,quantity})=>({
   ...idea,price:premium,qty:quantity>0?quantity:'',
   fee:idea.feeManual?idea.fee:estimateOrderFee(m.account,'BUY',quantity)
  }));
  const bidBasket=calculatePlanBasket(bidDrafts,m.account,m.availableCad,m.positions);
  const bidRiskLeft=bidBasket.complete?cad(bidBasket.remainingCad):'Review bids';
  const stats=[['IDEAS',String(result.total)],['TOTAL IDEAS COST',cad(result.plannedDebitUsd*m.account.fx)],['IDEA RISK USED',cad(result.plannedReserveCad)],['IDEA RISK LEFT',cad(result.remainingCad)],['STATUS',status],['ACTIVE BIDS',String(bids.count)],['ACTIVE BIDS TOTAL',cad(bids.premiumUsd*m.account.fx)],['ACTUAL RISK LEFT',bidRiskLeft]];
  strip.innerHTML=stats.map(([label,value],index)=>`<div class="planner-summary-chip ${index===3?'planner-summary-left':index===4?'planner-summary-status':index>=5?'planner-summary-bid-risk':''}"><span>${label}</span><strong${index===5?' id="plannerActiveBidCount"':index===6?' id="plannerActiveBidPremium"':index===7&&bidBasket.complete&&bidBasket.remainingCad<0?' class="planner-risk-negative"':''}>${value.startsWith('CAD ')?'<small class="planner-currency">CAD</small> '+esc(value.slice(4)):value}</strong></div>`).join('');
 }
 $('planIdeaCount').textContent=`${result.total} of ${MAX_PLAN_IDEAS} drafts · ${result.priced} priced`;
 plannerSavedStatus();
 $('plannerResult').innerHTML=`<div class="result-line"><span>5-day risk available before these ideas (CAD)</span><strong>${cadWithUsd(result.availableCad,m.account.fx)}</strong></div>
  <div class="result-line"><span>Combined option premiums · qty × price × 100 (USD)</span><strong>${usdWithCad(result.plannedPremiumUsd,m.account.fx)}</strong></div>
  <div class="result-line"><span>Combined estimated buy fees (USD)</span><strong>${usdWithCad(result.plannedBuyFeesUsd,m.account.fx)}</strong></div>
  <div class="result-line planner-purchase-total"><span>Total cash to buy all ideas · premiums + fees (USD)</span><strong>${usdWithCad(result.plannedDebitUsd,m.account.fx)}</strong></div>
  <div class="result-line"><span>Additional risk from unrecorded ideas (CAD)</span><strong>${cadWithUsd(result.plannedReserveCad,m.account.fx)}</strong></div>
  <div class="result-line result-main ${result.overBudget?'negative':''}"><span>5-day risk budget left after all ideas (CAD)</span><strong>${cadWithUsd(result.remainingCad,m.account.fx)}</strong></div>
  <div class="result-line"><span>${!result.complete?'Enter USD premiums for remaining drafts':result.overBudget?'Combined draft entries breach your CAD rolling risk limit':result.overIdeaCap?'Combined CAD budget fits; check per-idea CAD risk caps':'All priced drafts fit the CAD rolling risk budget'}</span><strong class="${result.overBudget?'neg':result.complete&&!result.overIdeaCap?'pos':'risk-warning'}">${result.overBudget?'OVER BUDGET':!result.complete?'INCOMPLETE':result.overIdeaCap?'CAP REVIEW':'FITS'}</strong></div>
  <div class="planner-fx-note">FX used for estimated CAD risk: 1 USD = ${Number(m.account.fx).toFixed(4)} CAD (portfolio setting).</div>`;
 updateOptionPreviewResults();
}

// One on-demand preview for the selected hypothetical idea, never one chart per row.
function currentPreviewIdea(){
 if(isIntraday(account()))return intradayStudio&&intradayStudio.idea.id===selectedPreviewId?intradayStudio.idea:null;
 return plannerIdeas().find(i=>i.id===selectedPreviewId);}
function ensurePreview(idea){if(!idea)return null;if(!idea.preview)idea.preview=emptyPreview(today(),state.customClosed||[]);return idea.preview;}
function adoptTickerLevels(idea,force=false){
 if(!idea)return {changed:false};
 const info=hydrateTickerScenario(plannerIdeas(),idea,today(),state.customClosed||[],force);
 if(info.changed)persistPlannerDrafts();
 return info;
}
function publishTickerLevels(idea){
 if(!idea||isIntraday(account()))return;
 broadcastTickerScenario(plannerIdeas(),idea,today(),state.customClosed||[]);
}
function tickerLinkInfo(idea){
 if(isIntraday(account()))return '';
 const key=tickerScenarioKey(idea);
 if(!key)return '';
 const matches=plannerIdeas().filter(x=>x.id!==idea.id&&tickerScenarioKey(x)===key);
 if(!matches.length)return '';
 const linked=ensurePreview(idea).tickerLinked!==false;
 const count=matches.filter(x=>x.preview?.tickerLinked!==false).length;
 const symbol=normalizeTicker(idea.ticker),side=idea.optionType==='Put'?'puts':'calls';
 return `<div class="preview-ticker-sharing"><div><strong>${esc(symbol)} ${side} · ${linked?'Shared underlying plan':'Independent underlying plan'}</strong><small>${linked?`Stop, TPs and exit dates are linked to ${count} other ${esc(symbol)} ${side} idea${count===1?'':'s'} in this portfolio. Option premiums and IV remain contract-specific.`:'This idea keeps its own levels and dates. Other ideas are not changed.'}</small></div><button type="button" data-action="toggle-ticker-link" class="preview-ticker-toggle">${linked?'Use own plan':'Use shared plan'}</button></div>`;
}
function copySinglePlannerIdea(ideaId){
 const sourceId=account().id,idea=plannerIdeas(sourceId).find(x=>x.id===ideaId);
 if(!idea||isEmptyPlannerPlaceholder(idea))return showToast('Enter an idea before copying it.');
 const destinations=state.accounts.filter(x=>x.id!==sourceId);
 if(!destinations.length)return showToast('Create a second portfolio before copying an idea.');
 const title=[normalizeTicker(idea.ticker),idea.name].filter(Boolean).join(' · ')||'Selected idea';
 const body=`<p class="modal-intro">Copy only <strong>${esc(title)}</strong> ${esc(idea.expiry||'')} ${esc(idea.strike||'')}${idea.optionType==='Put'?'P':'C'} to the chosen portfolio. The original idea remains; no trades or account records are copied.</p><form><div class="modal-grid">${selectField('DESTINATION PORTFOLIO','targetId',destinations.map(x=>[x.id,x.name]),destinations[0].id)}</div><div id="singleCopyHint" class="modal-summary"></div>${formEnd('Copy this idea')}</form>`;
 const f=dialog('Copy to portfolio','ONE SELECTED IDEA',body);
 const preview=()=>{
  const targetId=new FormData(f).get('targetId'),dest=plannerDrafts[targetId]||[];
  const count=dest.length===1&&isEmptyPlannerPlaceholder(dest[0])?0:dest.length;
  $('singleCopyHint').textContent=count>=MAX_PLAN_IDEAS?`Destination already has ${count} ideas. Nothing can be added without removing one first.`:`Add 1 idea to ${count} existing. Destination risk and automatic fees use its own settings.`;
  f.querySelector('[type="submit"]').disabled=count>=MAX_PLAN_IDEAS;
 };
 f.addEventListener('change',preview);preview();
 f.addEventListener('submit',e=>{e.preventDefault();try{
  if(account().id!==sourceId)throw Error('Source portfolio changed. Reopen the copy dialog.');
  const targetId=new FormData(f).get('targetId'),previous=plannerDrafts;
  const result=copyPlannerIdea(plannerDrafts,sourceId,targetId,ideaId,uid,state.accounts.map(x=>x.id));
  if(!result.ok)throw Error(result.reason);
  plannerDrafts=result.drafts;persistPlannerDrafts();
  if(!plannerStorageHealthy){plannerDrafts=previous;throw Error('Could not save copied idea in this browser.');}
  $('editorDialog').close();renderPlanner(analytics());
  const target=state.accounts.find(x=>x.id===targetId);
  showToast(`Copied one idea to ${target?.name||'portfolio'}. Source unchanged. Review risk and refresh premium.`);
 }catch(err){f.querySelector('.modal-error').textContent=err.message;showToast(err.message);}});
}

function chainKey(idea){
 const ticker=normalizeTicker(idea?.ticker);
 const expiry=String(idea?.expiry||'');
 const rawStrike=String(idea?.strike??'').trim(),strike=Number(rawStrike);
 if(!ticker||!parseDay(expiry)||(rawStrike&&(!Number.isFinite(strike)||strike<=0||strike>99999.999)))return '';
 return ticker+'|'+expiry+'|'+(rawStrike?strike:'')+'|'+optionChainRange;
}
function renderChainPreview(idea=currentPreviewIdea()){
 const el=$('optionPreview');
 if(!el||!idea)return;
 const entry=chainCache.get(chainKey(idea));
 el.hidden=false;
 el.innerHTML=renderChainPanel({idea,data:entry?.status==='ready'?entry.data:null,
  loading:entry?.status==='loading',error:entry?.status==='error'?entry.message:'',
  side:chainSide,scope:optionChainRange,atmRange:expectedRangeDisplay(idea)});
}
async function refreshOptionChain(force=false){
 const idea=currentPreviewIdea();
 if(!idea||optionPanelMode!=='chain')return;
 const key=chainKey(idea),id=idea.id;
 if(!key){renderChainPreview(idea);return;}
 const cached=chainCache.get(key);
 if(cached?.status==='loading')return;
 if(!force&&cached?.status==='ready'&&Date.now()-cached.fetchedAt<60000){
  renderChainPreview(idea);return;
 }
 const token=++chainFetchToken;
 chainCache.set(key,{status:'loading'});
 renderChainPreview(idea);
 try{
  const parts=key.split('|');
  const qs=new URLSearchParams({ticker:parts[0],expiry:parts[1],scope:parts[3]});
  if(parts[2])qs.set('strike',parts[2]);
  const response=await fetch('/api/option-chain?'+qs,{cache:'no-store'});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(payload.error||'Could not load the full option chain.');
  if(!['ok','empty'].includes(payload.status)||payload.ticker!==parts[0]||payload.expiry!==parts[1]||payload.scope!==parts[3]||
   (payload.status==='ok'&&!Array.isArray(payload.rows)))throw Error('Option chain response was incomplete.');
  chainCache.set(key,{status:'ready',data:payload,fetchedAt:Date.now()});
 }catch(error){
  chainCache.set(key,{status:'error',message:String(error.message||'Chain unavailable').slice(0,200)});
 }finally{
  if((token===chainFetchToken||intradayStudio)&&selectedPreviewId===id&&optionPanelMode==='chain'&&
   chainKey(currentPreviewIdea())===key)renderChainPreview();
 }
}
function pickChainContract(el){
 const id=el.dataset.planId,side=el.dataset.side,strike=Number(el.dataset.strike);
 const idea=currentPreviewIdea();if(idea?.id!==id)return;
 const entry=idea&&chainCache.get(chainKey(idea));
 if(!idea||entry?.status!=='ready'||!['Call','Put'].includes(side)||!Number.isFinite(strike))return;
 const row=entry.data.rows?.find(x=>x.strike===strike);
 if(!row||!row[side.toLowerCase()])return;
 rememberExactListing(row[side.toLowerCase()].symbol,'listed');
 if(intradayStudio){intradayStudio.pick(side,strike);return;}
 const changed=Number(idea.strike)!==strike||idea.optionType!==side;
 const typeChanged=idea.optionType!==side;
 if(!changed){
  const needsQuote=!Number(idea.price)||idea.quoteStatus==='unavailable';
  if(needsQuote){ensurePreview(idea);if(seedDraftFromChainQuote(idea,entry.data,row,side,buildOCCSymbol(draftContract(idea))))persistPlannerDrafts();}
  selectedPreviewId=null;optionPanelMode='analyze';expandedPlanId=idea.id;
  renderPlanner(analytics());
  if(needsQuote&&canRefreshDraftQuote(idea))void refreshDraftPremium(idea,{verifyContract:false});
  return;
 }
 cancelDraftQuote(idea);
 if(side!==idea.optionType){
  const p=ensurePreview(idea),fresh=emptyPreview(today(),state.customClosed||[]);
  p.targets=fresh.targets;p.dates=fresh.dates;p.tickerLinked=true;
  p.tickerLinkEstablished=false;p.tickerPlanEditedAt='';
 }
 if(idea.activeBid){
  delete idea.activeBid;
  showToast('Bid marker cleared because the contract changed.');
 }
 idea.strike=String(strike);idea.optionType=side;
 const p=ensurePreview(idea);
 p.spot='';p.ivPct='';p.ivManual=false;p.ivAt='';p.ivLowPct='';p.ivHighPct='';p.ivConfidence='';p.bid='';p.ask='';
 p.quoteAt='';p.quoteSource='New contract requires new quote';draftQuoteDiagnostics.delete(idea);draftPriceClears.delete(idea);draftMarketIntent.delete(idea);draftMarketAnchor.delete(idea);
 idea.contractSymbol='';idea.marketMid='';idea.quoteStatus='';
 idea.quoteMessage='Contract changed. Old premium cleared; refreshing the new exact contract.';
 // Never carry a stale manually entered premium across a strike/side change.
 idea.price='';idea.priceManual=false;
 if(idea.premiumDriver==='price')delete idea.premiumDriver;
 delete idea.modeledPremium;
 adoptTickerLevels(idea);
 seedDraftFromChainQuote(idea,entry.data,row,side,buildOCCSymbol(draftContract(idea)));
 updateQuickPremium(idea);
 persistPlannerDrafts();
 chainFetchToken++;
 selectedPreviewId=null;optionPanelMode='analyze';expandedPlanId=idea.id;
 renderPlanner(analytics());
 if(typeChanged)queueListedExpirations(idea,true);
 if(draftContract(idea))void refreshDraftPremium(idea,{verifyContract:false});
}

// Use the same projection controls and output headings for draft and position Analyze %.
function scenarioClock(ms){
 return new Date(ms).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'})+' ET';
}
function intradayControlsMarkup(p,timing,name,editable=true){
 return `<div class="preview-grid-head"><strong><span class="preview-step-number">03</span> 0DTE · Exit intervals</strong><small class="preview-0dte-tag">${esc(timing.cutoffLabel)} model cutoff</small></div>
 <div class="preview-intraday-controls"><label><span>Minutes from model time (comma separated)</span><input type="text" inputmode="text" name="${name}" value="${esc(intradayMinutes(p.intradayMinutes).join(', '))}" ${editable?'':'disabled'} aria-label="Minutes from model time, comma separated"></label><small>${editable?'Enter up to 6 distinct whole-minute intervals (1–1440).':'Read-only intervals; older snapshots without intervals use defaults.'} Close is added automatically. Longer-expiry date plans are kept unchanged.</small></div>`;
}
function scenarioColumnHeadings(result,contract,indexes=result.columns.map((_,i)=>i),kind='daily'){
 return indexes.map(i=>{
  const c=result.columns[i];
  if(result.intraday)return `<th>${esc(c.label)}<small>${c.afterExpiry?'After cutoff':esc(scenarioClock(c.t))+(c.beforeOpen?' · pre-open':'')}</small></th>`;
  if(kind==='expiry')return `<th>${esc(scenarioClock(c.t))}${c.kind==='expiry-close'?'<small>Close · intrinsic</small>':''}</th>`;
  return `<th>${esc(fmtDate(c.sessionDate,true))}<small>${c.sessionDate===contract.expiry?'Expiry · ':''}${esc(sessionCloseLabel(c.sessionDate))}</small></th>`;
 }).join('');
}
// A native details element keeps the future-expiry section compact. Remember
// its open state across quote refreshes and input-driven rerenders by view key.
const expirySectionOpen=new Map();
function rememberExpirySection(container){
 const detail=container?.querySelector('details[data-expiry-section]');
 if(detail)expirySectionOpen.set(detail.dataset.expirySection,detail.open);
}
// Both editable target lists and every projection matrix use the same displayed TP ranks.
export function scenarioTargetRowsMarkup(targets,{position=false,editable=true,optionType='Call'}={}){
 return sortScenarioTargets(targets,optionType).map(t=>{
  const i=targets.findIndex(r=>r.id===t.id),id=esc(t.id),label=esc(t.name);
  const removable=editable&&!['stop','tp1','tp2'].includes(t.id);
  const input=position?`<input type="number" name="pa-target" data-index="${i}" min="0.01" step=".01" value="${esc(t.price)}" placeholder="Underlying USD price" ${editable?'':'disabled'}>`:`<input type="number" name="target-price" inputmode="decimal" min="0.01" step="0.01" value="${esc(t.price)}" placeholder="Underlying USD price">`;
  const remove=removable?`<button type="button" class="preview-remove-mini" ${position?`data-pa-action="remove-target" data-index="${i}"`:`data-action="preview-remove-target" data-target-id="${id}"`} aria-label="Remove ${label}">×</button>`:'';
  return `<label class="preview-target-row" data-target-id="${id}"><strong>${label}</strong>${input}${remove}</label>`;
 }).join('');
}
// Reorder only existing input elements on a committed edit, not while typing.
// Draft and position input handlers keep using the original ID/index; no saved target is renamed.
export function syncScenarioTargetOrder(root,targets,optionType='Call'){
 const list=root?.querySelector('.preview-targets');if(!list)return;
 const nodes=new Map([...list.querySelectorAll('.preview-target-row')].map(el=>[el.dataset.targetId,el]));
 for(const [i,t] of sortScenarioTargets(targets,optionType).entries()){
  const el=nodes.get(t.id);if(!el)continue;
  const label=el.querySelector('strong');if(label)label.textContent=t.name;
  const button=el.querySelector('button');if(button)button.setAttribute('aria-label','Remove '+t.name);
  if(list.children[i]!==el)list.insertBefore(el,list.children[i]||null);
 }
}
export function scenarioMatrixMarkup(result,contract,indexes,kind){
 const heading=scenarioColumnHeadings(result,contract,indexes,kind);
 const rows=sortScenarioRows(result.rows,contract.optionType).map(r=>`<tr><th>${esc(r.name)}<small>${r.spotPrice>0?usd(r.spotPrice):'Set target price'}</small></th>${indexes.map(i=>{const x=r.values[i];return `<td class="${!x.valid?'preview-empty-cell':x.returnPct>=0?'preview-profit-cell':'preview-loss-cell'}">${percentCell(x)}</td>`;}).join('')}</tr>`).join('');
 const label=kind==='expiry'?'Expiration-day projections':kind==='intraday'?'0DTE intraday projections':'Daily projections';
 return `<div class="preview-matrix-scroll" role="region" aria-label="${label}" tabindex="0"><table class="preview-matrix"><thead><tr><th>Underlying target</th>${heading}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
function scenarioSectionsMarkup(result,contract,{key,name,editable=true}){
 const groups=scenarioProjectionGroups(result,contract);
 if(result.intraday)return `<section class="preview-projection-section"><div class="preview-projection-title"><strong>0DTE intraday projections</strong><small>${esc(fmtDate(contract.expiry,true))} · ${esc(result.expiryCutoffLabel)} cutoff</small></div>${scenarioMatrixMarkup(result,contract,groups.intraday,'intraday')}</section>`;
 const daily=groups.daily.length?`<section class="preview-projection-section"><div class="preview-projection-title"><strong>Daily projections</strong><small>Selected session closes</small></div>${scenarioMatrixMarkup(result,contract,groups.daily,'daily')}</section>`:'';
 const omitted=groups.excluded.length?`<p class="help-line">${groups.excluded.length} closed or after-expiry date${groups.excluded.length===1?'':'s'} omitted from projections. Saved dates are unchanged.</p>`:'';
 if(!groups.expiry.length)return daily+omitted+(!daily?'<div class="preview-prompt">No valid selected exit sessions on or before expiration.</div>':'');
 const selection=result.expiryTimeSelection;
 const opened=expirySectionOpen.get(key)??(!groups.daily.length||result.expiryDaySelected);
 return daily+omitted+`<details class="preview-expiry-section" data-expiry-section="${esc(key)}" ${opened?'open':''}><summary><span><strong>Expiration day · ${esc(fmtDate(contract.expiry,true))}</strong><small>${esc(result.expiryCutoffLabel)} model cutoff · ${groups.expiry.length} time projections</small></span></summary><div class="preview-expiry-content">
 <div class="preview-intraday-controls"><label><span>Projection times (ET, 24-hour)</span><input type="text" name="${esc(name)}" value="${esc(selection.times.join(', '))}" ${editable?'':'disabled'} aria-label="Expiration-day projection times in Eastern Time"></label><small>${editable?'Enter 1–6 distinct HH:MM times from 09:30 to before '+selection.cutoff+'. Clear to reset defaults.':'Saved or default times; read-only scenario.'} Close is included automatically.</small></div>
 ${selection.excluded.length?`<p class="help-line">Saved times ${esc(selection.excluded.join(', '))} are outside this early-close session and omitted.${selection.usesDefaults?' Session defaults used.':''}</p>`:''}
 ${scenarioMatrixMarkup(result,contract,groups.expiry,'expiry')}
 <p class="preview-expiry-note">Intraday estimates retain time value. At the modeled cash-session close, the gross premium is intrinsic value; net estimates include sale costs. Verify your broker's cutoff.</p></div></details>`;
}
function applyExpiryDayTimesInput(input,preview,contract){
 const raw=input.value.trim(),times=raw?parseExpiryDayTimes(raw,contract.expiry):[];
 if(times===null){
  input.value=expiryDayTimeSelection(contract.expiry,preview.expiryDayTimes).times.join(', ');
  showToast('Enter 1–6 distinct HH:MM times from 09:30 to before '+expiryDayTimeSelection(contract.expiry,[]).cutoff+' ET.');
  return false;
 }
 preview.expiryDayTimes=times;input.value=expiryDayTimeSelection(contract.expiry,times).times.join(', ');return true;
}
function scenarioThetaMarkup(result,position=false){
 if(!result.intraday){
  const theta=result.thetaNextCalendarDayUsdPerContract;
  return `<div><span>Modeled 1-day theta · unchanged stock / IV</span><strong class="${theta<0?'preview-negative':'preview-positive'}">${usd(theta)} / contract / ${position?'day':'calendar day'}</strong></div>`;
 }
 return `<div><span>Modeled decay · unchanged underlying / IV · per contract</span><div class="preview-intraday-theta">${result.thetaIntraday.map(t=>`<strong class="${t.usdPerContract===null?'':t.usdPerContract<0?'preview-negative':'preview-positive'}">${t.minutes}m: ${t.usdPerContract===null?'—':usd(t.usdPerContract)}</strong>`).join('')}</div></div>`;
}
function intradayResultNotice(result){
 if(!result.intraday)return '';
 const t=result.intraday,age=result.quoteAgeMinutes;
 const quote=age===null?'Quote time unverified/manual.':age<-.5?'Quote timestamp is later than model time; verify inputs.':age>2?'Option quote is '+Math.round(age)+' min old; refresh or enter current broker values.':'Option quote age: '+Math.max(0,age).toFixed(1)+' min.';
 return `<p class="preview-expiry-note" role="note"><strong>0DTE · Model time ${esc(scenarioClock(t.asOfMs))} · ${Math.floor(t.remainingMinutes)} min to ${esc(t.cutoffLabel)} cutoff.</strong> ${esc(quote)} Indicative option prices and underlying/IV may be stale or asynchronous; fixed IV is assumed. ${t.beforeOpen?'Pre-open estimates are theoretical, not executable during the regular-session closure. ':''}Close is the modeled underlying cash-close horizon, not a guaranteed execution or settlement; verify contract-specific and broker cutoffs.</p>`;
}
const quickViews=new WeakMap();
function studioStrip(view,b,held,v,extra=''){
 const mid=studioMid(v),cost=b?b.qty*b.price*100+b.fee:null;
 const values=[['Avg. entry',held?usd(held.price,4):'—'],['Held',held?.qty??0],['Market mid',mid?usd(mid):'—']];
 if(held&&mid){
  const base=held.price*held.qty*100+held.fee,net=mid*held.qty*100-base;
  values.push(['Unrealized',usd(net)+' · '+formattedReturn(net/base*100),net>=0?'pos':'neg']);
 }
 if(b)values.push([view.mode==='held'?'Entry cost':'Scenario cost',usd(cost)]);
 if(b&&view.mode!=='held')values.push(['Modeled entry',usd(b.price,4)+' × '+b.qty]);
 return `<div class="desk-summary"><div class="desk-head">${extra}<div class="desk-tabs">${[['held','Current holdings'],['buy','Proposed purchase'],['add','After planned add']].filter(([k])=>held||k==='buy').map(([k,label])=>`<button type="button" data-desk-mode="${k}" aria-pressed="${view.mode===k}">${label}</button>`).join('')}</div></div>
 <div class="desk-stats">${values.map(([name,value,tone])=>`<div>${name}<strong class="${tone||''}">${esc(String(value))}</strong></div>`).join('')}</div>
 <div class="desk-head"><small>USD · ${esc(v.quoteAt?analysisTime(v.quoteAt):'Manual or unavailable quote')} · before exit fees</small>
 <button type="button" data-desk-toggle aria-pressed="${!!view.market&&!!mid}" ${mid?'':'disabled'}>${view.market&&mid?'From market mid':'Since entry'} ⇄</button></div></div>`;
}
function studioMid(v){
 const bid=Number(v?.bid),ask=Number(v?.ask);
 return String(v?.bid??'').trim()&&Number.isFinite(ask)&&bid>=0&&ask>=bid&&ask>0?(bid+ask)/2:null;
}
function scenarioBasis(mode,held,buy){
 if(mode==='held')return held;
 const qty=Number(buy.qty),price=Number(buy.price),fee=Number(buy.fee);
 if(!Number.isSafeInteger(qty)||qty<=0||!Number.isFinite(price)||price<=0||fee<0||!Number.isFinite(fee))return null;
 if(mode==='buy')return {qty,price,fee};
 if(!held)return null;
 const total=qty+held.qty;
 return {qty:total,price:(qty*price+held.qty*held.price)/total,fee:fee+held.fee};
}
function compareMarket(result,b,preview,view){
 const mid=studioMid(preview);
 if(!mid||!result.valid||!b)return;
 const mark=mid*b.qty*100;
 for(const row of result.rows)for(const cell of row.values){
  if(!cell.valid)continue;
  const delta=cell.netUsd+result.baseCostUsd-mark;
  cell.other=view.market?'Since entry '+usd(cell.netUsd):'From mid '+usd(delta);
  if(view.market){cell.netUsd=delta;cell.returnPct=delta/mark*100;}
 }
}
function previewViewModel(idea){
 const contract=draftContract(idea);
 let qty=Number(idea.qty),price=Number(idea.price),fee=Number(idea.fee||0);
 const portfolio=account();
 const matches=contract?openContractMatches(idea,analytics().positions,portfolio.id):[];
 // Weekend/holiday views use the most recent trading session, not the raw calendar date.
 const viewedSession=onOrBeforeSession(asOf(),state.customClosed||[]);
 const held=matches.length===1&&viewedSession===onOrBeforeSession(today(),state.customClosed||[])?currentAnalysisBasis(matches[0].position,matches[0].metrics,portfolio,viewedSession):null;
 const view=quickViews.get(idea)||{mode:'buy'};quickViews.set(idea,view);
 if(!held)view.mode='buy';
 const b=scenarioBasis(view.mode,held,idea);
 const strip=$('optionPreview').querySelector('[data-desk-strip]');
 if(strip)strip.innerHTML=studioStrip(view,b,held,idea.preview,held?`<button type="button" data-desk-open="${esc(matches[0].position.id)}">Position & history</button>`:'');
 if(!b)return {contract,result:{valid:false,reason:'Enter purchase quantity and premium in Quick Calculator.'}};
 ({qty,price,fee}=b);
 const basisKind={held:'Held',buy:'Planned',add:'Combined'}[view.mode],basisLabel=basisKind+' position cost incl. fees';
 const basisSummary=qty>0&&price>0?[
  [basisKind+' quantity',qty+' contract'+(qty===1?'':'s')],
  ['Entry premium / share',usd(price,4).replace(/(\.\d{2})0+$/,'$1')],
  ['Cost incl. fees',usd(qty*price*100+fee)]
 ]:null;
 const result=projectOptionReturns({contract,allowEntryAnchor:view.mode==='buy',preview:{...idea.preview,dates:visibleTickerDates(idea).visible.map(x=>x.date),ratePct:'4',dividendPct:'0'},qty,entryPremium:price,entryFeeUsd:fee,sellFeePerContractUsd:ratePerContract(account(),'SELL'),asOf:new Date(),closed:state.customClosed||[],includeExpiryDay:true});
 compareMarket(result,b,idea.preview,view);
 return {contract,result,basisLabel,basisSummary};
}
function analysisInputIssues(idea,heldQty){
 const qty=optional(idea.qty);
 const heldBasis=heldQty>0;
 return [
  ['ticker','Ticker',!normalizeTicker(idea.ticker)],
  ['expiry','Expiration',!parseDay(idea.expiry)],
  ['strike','Strike',!(Number(idea.strike)>0)],
  ['price','Premium',!heldBasis&&!(Number(idea.price)>0)],
  ['qty','Additional Qty',!heldBasis&&(qty===null||!Number.isInteger(qty)||qty<1)],
  ['fee','Fees',!heldBasis&&(!(Number(idea.fee)>=0)||!Number.isFinite(Number(idea.fee)))]
 ].filter(([, ,invalid])=>invalid);
}
function renderAnalysisValidation(card,idea,heldQty){
 const message=card?.querySelector('[data-analysis-error]');
 if(!message)return;
 const issues=analysisValidationIdea===idea?analysisInputIssues(idea,heldQty):[];
 message.hidden=!issues.length;
 const prompt=issues.length?'Enter valid values for '+issues.map(([,label])=>label).join(', ')+' to analyze returns.':'';
 if(message.textContent!==prompt)message.textContent=prompt;
 card.querySelectorAll('[aria-errormessage="analysisInputError"]').forEach(input=>{
  input.removeAttribute('aria-invalid');input.removeAttribute('aria-errormessage');
 });
 for(const [name] of issues){
  const input=card.querySelector(name==='expiry'?'[name="listedExpiry"],input[type="date"][name="expiry"]':'[name="'+name+'"]');
  input?.setAttribute('aria-invalid','true');
  input?.setAttribute('aria-errormessage',message.id);
 }
}
function scrollToPlannerIdea(card,behavior='instant'){
 if(!card)return;
 const offset=deskRiskScrollOffset()+$('plannerSummaryStrip').getBoundingClientRect().height;
 window.scrollTo({top:Math.max(0,window.scrollY+card.getBoundingClientRect().top-offset),behavior});
 updateDeskScroll();
}
let analysisScrollTimer;
function preserveAnalysisScroll(){
 const smooth=!window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(smooth){
  // Keep the scroll range available while the tall analysis panel is removed.
  clearTimeout(analysisScrollTimer);
  document.body.style.setProperty('--analysis-scroll-height',document.documentElement.scrollHeight+'px');
  analysisScrollTimer=setTimeout(()=>document.body.style.removeProperty('--analysis-scroll-height'),700);
 }
 return smooth;
}
function closeIdeaAnalysis(){
 const id=selectedPreviewId;
 const smooth=preserveAnalysisScroll();
 selectedPreviewId=null;
 expandedPlanId=id;
 chainFetchToken++;
 quoteRefreshMessage='';
 renderPlanner(analytics());
 const card=[...document.querySelectorAll('.draft-idea')].find(node=>node.dataset.draftId===id);
 card?.querySelector('[data-action="analyze-idea"]')?.focus({preventScroll:true});
 scrollToPlannerIdea(card,smooth?'smooth':'instant');
}
function percentCell(cell){
 if(!cell?.valid)return `<span class="preview-missing" title="${esc(cell?.reason||'Unavailable')}">----</span>`;
 const value=cell.returnPct;
 return `<div class="preview-return ${value>=0?'preview-positive':'preview-negative'}">${value>0?'+':''}${value.toFixed(1)}%</div><small>USD ${money(cell.netUsd)} net</small><small>USD ${money(cell.projectedSellPremium)} model exit/sh</small>${cell.other?'<small>'+esc(cell.other)+'</small>':''}${cell.dateAtExpiry?`<small>Intrinsic: ${usd(cell.intrinsicPremium)} / sh</small>`:''}`;
}
// The ATM expected move is shared across BOTH chain and return preview.
// It is ticker + expiration specific; never keyed to selected strike, side or account.
const atmRangeCache=new Map(),pendingAtmRanges=new Map();
const ATM_RANGE_TTL_MS=90000;
function atmRangeKey(idea){
 const ticker=normalizeTicker(idea?.ticker),expiry=String(idea?.expiry||'');
 return /^[A-Z][A-Z0-9.-]{0,10}$/.test(ticker)&&parseDay(expiry)?ticker+'|'+expiry:'';
}
function expectedRangeDisplay(idea){
 const key=atmRangeKey(idea),entry=key?atmRangeCache.get(key):null;
 if(!key)return {label:'Range unavailable',title:'Choose a valid ticker and expiration to request ATM data.',state:'unavailable'};
 if(!entry)return {label:'ATM range loading…',title:'Checking the IEX underlying trade and near-ATM option IV.',state:'loading'};
 if(entry.status==='loading')return {label:'ATM range loading…',title:'Checking the IEX underlying trade and near-ATM option IV.',state:'loading'};
 if(entry.status!=='ok')return {label:'Range unavailable',
  title:entry.reason||'An actual underlying price and valid ATM IV could not be verified. No guessed inputs.',state:'unavailable'};
 const d=entry.data,r=d.range;
 return {
  label:'ATM 1σ underlying: '+money(r.lower)+'–'+money(r.upper)+' (±'+money(r.move)+', '+r.movePct.toFixed(1)+'%)'+(d.ivMethod?.includes('quote-derived')?' · quote-derived IV':''),
  title:'Estimated underlying-price range through '+(r.cutoffLabel||'4 PM ET')+' model cutoff using '+money(d.spotUsd)+
   ' IEX spot and '+d.atmIvPct.toFixed(1)+'% IV at nearest standard ATM strike '+money(d.atmStrike)+
   ' ('+d.ivMethod+'). '+(r.days<1?Math.round(r.days*1440)+' minutes':r.days.toFixed(1)+' calendar days')+' remaining. '+
   'Indicative data, not executable, a price target, a guaranteed probability or an option-premium range.',
  state:'ok'
 };
}
function updateExpectedRangeHeader(idea){
 if(!idea||atmRangeKey(idea)!==atmRangeKey(currentPreviewIdea()))return;
 const node=$('optionPreview')?.querySelector('[data-expected-range]');
 if(!node)return;
 const range=expectedRangeDisplay(idea);
 node.textContent=range.label;
 node.title=range.title;
 node.dataset.rangeStatus=range.state;
}
async function ensureAtmRange(idea,force=false){
 const key=atmRangeKey(idea);
 if(!key)return;
 const cached=atmRangeCache.get(key);
 if(cached?.status==='loading'&&!force)return;
 if(!force&&cached&&['ok','unavailable'].includes(cached.status)&&Date.now()-cached.fetchedAt<ATM_RANGE_TTL_MS){
  updateExpectedRangeHeader(idea);return;
 }
 pendingAtmRanges.get(key)?.abort();
 const controller=new AbortController();
 pendingAtmRanges.set(key,controller);
 atmRangeCache.set(key,{status:'loading'});
 updateExpectedRangeHeader(idea);
 const [ticker,expiry]=key.split('|');
 const timeout=setTimeout(()=>controller.abort(),13000);
 try{
  const query=new URLSearchParams({ticker,expiry});
  const response=await fetch('/api/atm-range?'+query,{cache:'no-store',signal:controller.signal});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(data.error||'ATM data service unavailable.');
  if(data.ticker!==ticker||data.expiry!==expiry||!['ok','unavailable'].includes(data.status))
   throw Error('ATM data response invalid.');
  if(pendingAtmRanges.get(key)!==controller)return;
  if(data.status==='unavailable'){
   atmRangeCache.set(key,{status:'unavailable',reason:String(data.reason||'No valid ATM IV or underlying price.').slice(0,250),fetchedAt:Date.now()});
  }else{
   const fields=[data.spotUsd,data.atmStrike,data.atmIvPct,
    data.range?.lower,data.range?.upper,data.range?.move,data.range?.movePct,data.range?.days];
   if(fields.some(x=>typeof x!=='number'||!Number.isFinite(x)||x<0)||
    data.spotUsd<=0||data.atmStrike<=0||data.atmIvPct<=0||data.atmIvPct>1000||
    data.range.upper<data.range.lower||data.range.move<=0)
    throw Error('ATM source values incomplete.');
   atmRangeCache.set(key,{status:'ok',data,fetchedAt:Date.now()});
  }
 }catch(error){
  if(pendingAtmRanges.get(key)!==controller)return;
  atmRangeCache.set(key,{status:'unavailable',reason:controller.signal.aborted?'ATM range lookup timed out. Refresh the chain to retry.':
   String(error.message||'ATM data unavailable.').slice(0,250),fetchedAt:Date.now()});
 }finally{
  clearTimeout(timeout);
  if(pendingAtmRanges.get(key)===controller){
   pendingAtmRanges.delete(key);
   updateExpectedRangeHeader(idea);
  }
 }
}
function renderOptionPreview(){
 const el=$('optionPreview');if(!el)return;
 rememberExpirySection(el);
 const idea=currentPreviewIdea();if(!idea){el.hidden=true;el.innerHTML='';return;}
 if(optionPanelMode==='chain'){renderChainPreview(idea);return;}
 el.hidden=false;
 const p=ensurePreview(idea),parsed=draftContract(idea)||{},symbol=buildOCCSymbol(parsed),quoteRefreshBusy=pendingDraftQuotes.has(idea);
 const timing=intradayTiming(parsed,new Date(),state.customClosed||[]);
 const {visible:shownExitDates,excluded:unavailableExitDates}=visibleTickerDates(idea);
 const addExitDate=availablePreviewDate(p.dates,parsed.expiry,new Date(),state.customClosed||[]);
 const canAddExitDate=Boolean(addExitDate.date);
 const quote=p.quoteAt?`As of ${esc(p.quoteAt.replace('T',' ').slice(0,19))} UTC`:'Not yet refreshed';
 const marketNumber=(n,unit,places=2)=>{const v=Number(n);return String(n??'').trim()!==''&&Number.isFinite(v)&&v>0?`${unit} ${v.toFixed(places)}`:'----';};
 const ivUnavailable=quoteConnectionState==='connected'&&!(Number(p.ivPct)>0);
 const ivHelp=ivUnavailable?`<div class="preview-iv-help" role="status"><div><strong>IV not supplied by Alpaca for this contract</strong><p>The free snapshot can include a bid/ask without a usable implied volatility. Enter the IV displayed in your broker's option chain for this exact strike and expiration to calculate returns. The model won't guess an IV.</p></div><button type="button" class="preview-enter-iv" data-action="enter-manual-iv">Enter broker IV</button></div>`:'';
 const connectionHelp=quoteConnectionState==='not-configured'?`<div class="preview-connect" role="status"><strong>One-time free data connection needed</strong><p>Automatic spot, IV and indicative bid/ask require free Alpaca Paper Only API keys. The feed is <strong>not connected</strong> yet. You can set it up without funding an Alpaca brokerage account.</p><ol><li><a href="https://app.alpaca.markets/signup" target="_blank" rel="noopener noreferrer">Create a free Alpaca paper-only account</a> and generate paper API credentials.</li><li>In your existing Vercel project's <strong>Settings → Environment Variables</strong>, add <code>ALPACA_DATA_KEY_ID</code> and <code>ALPACA_DATA_SECRET_KEY</code> for Production, then redeploy.</li><li>Return and press <strong>Refresh quote</strong>. Quotes will then fill automatically when you click Analyze %.</li></ol><small>Never enter API secrets into this form or chat. They belong in the server's environment settings.</small></div>`:'';
 const displayContract=contractDisplayParts(idea);
 const expectedRange=expectedRangeDisplay(idea);
 const previewIdentity='<div class="studio-contract-identity" aria-label="Selected option contract">'+
  '<span class="studio-contract-ticker">'+esc(normalizeTicker(idea.ticker)||'Ticker')+'</span>'+
  '<span class="studio-contract-expiry'+(displayContract.hasExpiry?'':' is-missing')+'">'+esc(displayContract.expiry)+'</span>'+
  '<strong class="studio-contract-strike'+(displayContract.hasStrike?'':' is-missing')+'">'+esc(displayContract.strike)+'</strong>'+
  '<div class="studio-account-identity"><span>ACCOUNT</span><strong>'+esc(account().name)+'</strong></div></div>'+
  (idea.name&&idea.name!=='Untitled idea'?'<h4 class="studio-idea-name">'+esc(idea.name)+'</h4>':'')+
  '<dl class="studio-analysis-basis" data-analysis-basis hidden></dl>'+
  '<span class="studio-expected-range" data-expected-range data-range-status="'+esc(expectedRange.state)+'" title="'+esc(expectedRange.title)+'">'+esc(expectedRange.label)+'</span>';
 el.innerHTML=`<div class="option-preview-heading"><div class="preview-title-stack"><div class="overline">SCENARIO STUDIO · WHAT-IF MODEL</div><h3>Projected option return by ${timing?'time':'date'}${timing?' · 0DTE':''}</h3>${previewIdentity}</div><div class="preview-heading-actions"><button type="button" class="preview-close" data-action="close-option-preview" aria-label="Close option return preview">×</button></div></div>
  <div data-desk-strip></div><p class="preview-explainer">Today’s underlying price and quoted IV are requested automatically when you select <strong>Analyze %</strong> (or press Refresh). ${timing?'Minute intervals are repriced at that':'Future dates are repriced at that'} <strong>unchanged IV</strong>, showing estimated time decay. Nothing is fetched in the background.</p>
  <div class="preview-quote-card">
   <div class="preview-workspace-step"><span>01</span><strong>Market reference</strong><small>Indicative snapshot or your manual inputs</small></div>
   <div class="preview-market-grid"><div data-market-key="spot"><span>Underlying (USD)</span><strong>${marketNumber(p.spot,'USD')}</strong></div><div data-market-key="ivPct"><span>Option IV</span><strong>${String(p.ivPct??'').trim()&&Number(p.ivPct)>0?`${Number(p.ivPct).toFixed(1)}%`:'----'}</strong><small class="preview-iv-source">${p.ivManual?'Broker-entered IV':'Alpaca IV when available'}</small></div><div data-market-key="bid"><span>Indicative bid (USD/share)</span><strong>${marketNumber(p.bid,'USD')}</strong></div><div data-market-key="ask"><span>Indicative ask (USD/share)</span><strong>${marketNumber(p.ask,'USD')}</strong></div></div>
   <div class="preview-quote-row"><button type="button" data-action="refresh-option-quote" ${!canRefreshDraftQuote(idea)||quoteRefreshBusy?'disabled':''} class="btn btn-outline preview-refresh">${quoteRefreshBusy?'<span class="mini-spin" aria-hidden="true"></span> ':''}${quoteRefreshBusy?'Fetching quote…':'Refresh quote'}</button><div class="preview-quote-label"><span data-preview-quote-source>${esc(p.quoteSource||'Quote not connected')}</span> · <span data-preview-quote-at>${quote}</span>${quoteRefreshBusy?' · Looking up this exact contract…':''}${quoteRefreshMessage?`<div class="preview-warning" role="status">${esc(quoteRefreshMessage)}</div>`:''}</div></div>
   ${connectionHelp}
   ${ivHelp}
   <details class="preview-manual"><summary>Optional: enter quote values manually if the free feed is unavailable</summary><div class="preview-inputs"><label><span>Underlying price (USD)</span><input type="number" name="spot" inputmode="decimal" min="0.01" step="any" value="${esc(p.spot)}" placeholder="e.g. 16.50"></label><label><span>Option IV (%)</span><input type="number" name="ivPct" inputmode="decimal" min="0.01" max="1000" step="any" value="${esc(p.ivPct)}" placeholder="e.g. 65.0"></label><label><span>Option bid (USD/share)</span><input type="number" name="bid" inputmode="decimal" min="0" step="any" value="${esc(p.bid)}" placeholder="Optional"></label><label><span>Option ask (USD/share)</span><input type="number" name="ask" inputmode="decimal" min="0" step="any" value="${esc(p.ask)}" placeholder="Optional"></label></div></details>
  </div>
  ${tickerLinkInfo(idea)}
  <div class="preview-grid-head"><strong><span class="preview-step-number">02</span> Underlying price targets (USD)</strong><button type="button" class="btn btn-outline preview-add-btn" data-action="preview-add-target" ${p.targets.length>=MAX_PREVIEW_TARGETS?'disabled':''}>+ TP</button></div>
  <div class="preview-targets">${scenarioTargetRowsMarkup(p.targets,{optionType:idea.optionType})}</div>
  ${timing?intradayControlsMarkup(p,timing,'intraday-minutes'):`  <div class="preview-grid-head"><strong><span class="preview-step-number">03</span> Exit dates · session close</strong><button type="button" class="btn btn-outline preview-add-btn" data-action="preview-add-date" title="${esc(addExitDate.reason||'Add '+fmtDate(addExitDate.date,true))}" ${!canAddExitDate?'disabled':''}>+ Date</button></div>
  <p class="help-line">Choose dates for daily estimates. + Date adds the earliest unused trading session, including today before close. Expiration-day times are in a separate expandable section below.</p>
  ${!canAddExitDate?`<p class="help-line">${esc(addExitDate.reason)}</p>`:''}
  <div class="preview-dates">${shownExitDates.map(({date,index},i)=>`<label class="preview-date-row"><span>${date===parsed.expiry?'Expiration (separate)':date===today()?'Today':`Date ${i+1}`}</span><input type="date" name="exit-date" data-date-index="${index}" value="${esc(date)}" min="${esc(today())}" max="${esc(parsed.expiry||'2100-01-01')}">${p.dates.length>1?`<button type="button" class="preview-remove-mini" data-action="preview-remove-date" data-date-index="${index}" aria-label="Remove exit date">×</button>`:''}</label>`).join('')}</div>
  ${unavailableExitDates.length?`<p class="preview-expiry-note" role="note">${unavailableExitDates.length} ticker-plan exit date${unavailableExitDates.length===1?'':'s'} after ${esc(fmtDate(parsed.expiry,true))} excluded for this contract. The dates remain saved for longer-expiring ${esc(normalizeTicker(idea.ticker))} options.</p>`:''}`}
  <div class="preview-output-title"><span class="preview-step-number">04</span><div><strong>Scenario return matrix</strong><small>Price × ${timing?'time':'date / time'} · net projected percentage after fees</small></div><span class="preview-output-tag">MODEL, NOT FORECAST</span></div>
  <div id="optionPreviewResults" aria-live="polite"></div>
  <details class="preview-data-help"><summary>Quote source and pricing-model limitations</summary><p>The optional free Alpaca Basic feed provides indicative options prices (not executable OPRA quotes) and IEX underlying trades. A free paper-only account is needed; it does not trade or connect to IBKR. The model uses fixed internal 4% annual interest and 0% dividend yield assumptions, not live rates. Actual dividend-paying stocks, early assignment, IV changes, earnings, slippage and stale quotes can materially change the results. Quick Size Check premium defaults to a valid indicative midpoint, unless you manually override it.</p></details>
  <p class="preview-caution">The projections are theoretical, with the same IV assumed for future dates—not a prediction of future IV, a guaranteed fill or statistical expectancy. The model is European-style; most U.S. stock options are American-style.</p>`;
 updateOptionPreviewResults();
}
function updateOptionPreviewResults(){
 const container=$('optionPreviewResults'),idea=currentPreviewIdea();if(!container||!idea)return;
 rememberExpirySection(container);
 const {result,contract,basisLabel,basisSummary}=previewViewModel(idea);
 const basis=$('optionPreview').querySelector('[data-analysis-basis]');
 if(basis){
  basis.innerHTML=basisSummary?.map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')||'';
  basis.hidden=!basisSummary;
 }
 if(!result.valid){container.innerHTML=`<div class="preview-prompt preview-error" role="status">${esc(result.reason)}</div>`;return;}
 if(!result.dateHeaders.length){container.innerHTML='<div class="preview-prompt">No exit dates occur on or before this contract expiration. Adjust the shared plan, or use an independent plan for this option.</div>';return;}
 const sections=scenarioSectionsMarkup(result,contract,{key:JSON.stringify(['draft',account().id,idea.id,contract.expiry]),name:'expiry-day-times'});
 container.innerHTML=`${intradayResultNotice(result)}<div class="preview-result-summary">${scenarioThetaMarkup(result)}<div><span>${basisLabel}</span><strong>${usd(result.baseCostUsd)}</strong></div><div><span>IV assumed at every ${result.intraday||result.hasExpiryDayTimes?'time':'date'}</span><strong>${result.ivPct.toFixed(1)}%</strong></div></div>
  <div class="preview-matrix-legend"><span class="preview-legend-gain">Positive modeled net return</span><span class="preview-legend-loss">Negative modeled net return</span></div>
  ${sections}
  <small class="preview-footnote">Valuation anchored to ${esc(result.anchorLabel)} at current spot; that anchor mismatch is reduced toward expiration. ${quickViews.get(idea)?.market&&studioMid(idea.preview)?'Return relative to midpoint market value.':'Percent = net modeled USD P/L ÷ displayed USD cost basis.'} Estimated sell fees are deducted. ${result.spread>0?`Assumes half the current indicative ${usd(result.spread)} bid/ask spread is lost on exit.`:'No spread discount: enter a bid and ask to model half-spread exit slippage.'} These are scenario estimates, not statistical expectancy or guaranteed proceeds.</small>`;
}
// One-time quote on contract selection for any draft, without opening the analysis panel.
// Both quote buttons use one per-idea request. Direct refresh never calls the
// expiration or contract-listing endpoint; initial selection may verify the contract.
function applyMarketDraftAnchor(idea,anchor,midpoint){
 const trade=underlyingTrade(idea),selected=marketRefreshAnchor(anchor,{midpoint,spot:trade?.price,spotUsable:usableQuickSpot(trade,new Date(),state.customClosed||[])});
 idea.priceManual=false;idea.price='';delete idea.modeledPremium;delete idea.scenarioSpot;
 if(selected.driver){idea.premiumDriver=selected.driver;draftMarketAnchor.set(idea,selected.driver);}
 else{delete idea.premiumDriver;draftMarketAnchor.delete(idea);}
 if(selected.driver==='price')idea.price=String(Math.round(Number(selected.value)*10000)/10000);
 if(selected.driver==='underlying')idea.scenarioSpot=selected.value;
}
async function refreshDraftPremium(idea,{useMidpoint=false,verifyContract=true,anchor=''}={}){
 if(!canRefreshDraftQuote(idea))return;
 const underlyingRequest=fetchUnderlying(idea,{force:useMidpoint});
 const accountId=account().id,key=draftContractKey(idea),symbol=buildOCCSymbol(draftContract(idea));
 const intraday=intradayStudio?.idea===idea;
 const attached=()=>intraday?currentPreviewIdea()===idea:(plannerDrafts[accountId]||[]).includes(idea);
 if(!attached())return;
 const isSelected=()=>account().id===accountId&&selectedPreviewId===idea.id&&optionPanelMode==='analyze';
 const prior=pendingDraftQuotes.get(idea);
 if(prior?.key===key){
  if(isSelected()){quoteConnectionState='loading';quoteRefreshMessage='';renderOptionPreview();}
  return;
 }
 cancelDraftQuote(idea);
 const controller=new AbortController(),request={controller,key};
 pendingDraftQuotes.set(idea,request);
 const intent=anchor?{anchor}:null;if(intent)draftMarketIntent.set(idea,intent);let animateAnchor=false;
 const initialPrice=idea.price,initialManual=idea.priceManual;
 const current=()=>pendingDraftQuotes.get(idea)===request&&attached()&&draftContractKey(idea)===key;
 let verified=false;
 idea.quoteStatus='loading';idea.quoteMessage='Fetching exact option quote…';showInlineQuoteLoading(idea);
 if(isSelected()){quoteConnectionState='loading';quoteRefreshMessage='';renderOptionPreview();}
 const requestedAt=new Date().toISOString();
 draftQuoteDiagnostics.set(idea,{symbol,requestedAt,error:'Quote request in progress'});
 const timeout=setTimeout(()=>controller.abort(),24000);
 try{
  if((verifyContract||useMidpoint||exactListingState(idea)==='not-found')&&exactListingState(idea)!=='listed'&&idea.ticker!=='SPXW'){
   const check=await fetch(`/api/option-contract?symbol=${encodeURIComponent(symbol)}`,{cache:'no-store',signal:controller.signal}).then(async response=>({ok:response.ok,status:response.status,data:await response.json().catch(()=>({}))})).catch(()=>({ok:false,status:502,data:{}}));
   if(!current())return;
   if((check.status===404&&check.data.code==='CONTRACT_NOT_FOUND')||(check.status===422&&check.data.code==='CONTRACT_NOT_ACTIVE')){
    rememberExactListing(symbol,'not-found');
    if(!idea.priceManual){idea.price='';delete idea.modeledPremium;}
    const p=ensurePreview(idea);p.ivPct='';p.ivAt='';p.ivLowPct='';p.ivHighPct='';p.ivConfidence='';
    idea.marketMid='';
    throw Error(check.data.error||'Selected contract is not active in Alpaca.');
   }
   verified=check.ok&&check.data.symbol===symbol&&check.data.validated===true;
   rememberExactListing(symbol,verified?'listed':'unverified');
  }
  const response=await fetch(`/api/option-quote?symbol=${encodeURIComponent(symbol)}&pricing=1&curve=1`,{cache:'no-store',signal:controller.signal}).catch(()=>null);
  const raw=await response?.json().catch(()=>null);
  if(!current())return;
  draftQuoteDiagnostics.set(idea,{symbol,requestedAt,receivedAt:new Date().toISOString(),raw:response?.ok?raw:null,error:response?.ok?'':raw?.error||'Quote request failed'});
  if(response?.ok&&raw?.symbol===symbol&&['listed','not-found'].includes(raw.listingStatus))rememberExactListing(symbol,raw.listingStatus);
  if(contractNotListed(idea)){
   if(!idea.priceManual){idea.price='';delete idea.modeledPremium;}
   if(idea.preview){idea.preview.ivPct='';idea.preview.ivAt='';idea.preview.ivLowPct='';idea.preview.ivHighPct='';idea.preview.ivConfidence='';}
   idea.marketMid='';throw Error('Exact strike not found in listing.');
  }
  const data=recover(symbol,response?.ok?raw:null);
  draftQuoteDiagnostics.set(idea,{...draftQuoteDiagnostics.get(idea),recovered:data});
  if(!data){
   if(isSelected()){const data=raw||{};quoteConnectionState=data.code==='NOT_CONFIGURED'?'not-configured':'failed';}
   throw Error(raw?.error||'Indicative quote unavailable');
  }
  ensurePreview(idea);
  const result=applyDraftMarketQuote(idea,data,symbol,{useMidpoint:useMidpoint&&!idea.premiumDriver,initialPrice,initialManual,verified,asOf:new Date(),closed:state.customClosed||[]});
  await underlyingRequest;
  if(!current())return;
  // The exact-contract endpoint is a second read-only source of IEX spot.
  // Accept it only when newer than the independently fetched underlying.
  const ticker=normalizeTicker(idea.ticker),entry=underlyingTrades.get(ticker);
  const time=Date.parse(data.underlyingAt);
  if(Number(data.spotUsd)>0&&Number.isFinite(time)&&time<=Date.now()&&(!entry?.trade||time>Date.parse(entry.trade.at))){
   underlyingTrades.set(ticker,{at:Date.now(),trade:{ticker,price:Number(data.spotUsd),at:data.underlyingAt,feed:data.spotFeed||'iex'},pending:false});
  }
  const spot=underlyingTrade(idea);
  if(isQuickPremarket(new Date(),state.customClosed||[]))idea.preview.spot=validOpeningSpot(spot,new Date(),state.customClosed||[])?String(spot.price):'';
  if(intent&&draftMarketIntent.get(idea)===intent){draftMarketIntent.delete(idea);applyMarketDraftAnchor(idea,anchor,freshQuickMidpoint(draftContract(idea),idea,new Date(),state.customClosed||[])?idea.marketMid:null);animateAnchor=true;}
  updateQuickPremium(idea);
  if(isSelected()){
   quoteConnectionState='connected';
   quoteRefreshMessage=!result.valid?idea.quoteMessage:result.missingIv?'No usable IV returned. Enter your broker IV to run the simulation.':result.missingSpot?'Underlying price unavailable; enter manually.':idea.quoteMessage;
  }
  if(!intraday)persistPlannerDrafts();
  if(useMidpoint&&!result.valid&&!idea.modeledPremium&&account().id===accountId)showToast('No valid bid/ask midpoint. Enter your broker premium or retry.');
 }catch(err){
  if(!current())return;
  const capture=draftQuoteDiagnostics.get(idea);
  if(capture?.symbol===symbol)draftQuoteDiagnostics.set(idea,{...capture,receivedAt:capture.receivedAt||new Date().toISOString(),error:controller.signal.aborted?'Request timed out':String(err?.message||err)});
  markDraftQuoteFailed(idea,controller.signal.aborted?'Request timed out':err);
  await underlyingRequest;
  if(!current())return;
  if(intent&&draftMarketIntent.get(idea)===intent){draftMarketIntent.delete(idea);applyMarketDraftAnchor(idea,anchor,null);animateAnchor=true;}
  updateQuickPremium(idea);
  if(isSelected()){if(quoteConnectionState!=='not-configured')quoteConnectionState='failed';quoteRefreshMessage=idea.quoteMessage;}
  if(!intraday)persistPlannerDrafts();
  if(useMidpoint&&account().id===accountId)showToast('Quote refresh failed. Check model assumptions or enter your broker premium.');
 }finally{
  clearTimeout(timeout);
  if(pendingDraftQuotes.get(idea)===request){
   pendingDraftQuotes.delete(idea);
   if(intraday&&attached())renderOptionPreview();
   else if((plannerDrafts[accountId]||[]).includes(idea)&&account().id===accountId){renderPlanner(analytics());if(animateAnchor){const card=[...document.querySelectorAll('[data-draft-id]')].find(c=>c.dataset.draftId===idea.id);renderPriceDirection(card,pricingDirection(idea.premiumDriver,{premium:idea.price,modeled:idea.modeledPremium}),true);}}
  }
 }
}
async function refreshOptionQuote(forceRange=false){
 const idea=currentPreviewIdea();
 if(intradayStudio||forceRange)void ensureAtmRange(idea,forceRange);
 if(!idea||!canRefreshDraftQuote(idea)){quoteRefreshMessage='Choose a valid, unexpired option contract.';renderOptionPreview();return;}
 // Retain a manually chosen premium when refreshing analysis assumptions.
 return refreshDraftPremium(idea,{verifyContract:false});
}

// Navigation is presentation-only: never changes accounts, draft risk or the ledger.
const DESK_NAV_PREFERENCE='swing-risk-desk:nav:';
let deskNavigationIntent=null;
function deskNavKey(){return DESK_NAV_PREFERENCE+(window.innerWidth>1100?'wide':'compact');}
function applyDeskNavPreference(){
 const nav=$('deskNav');if(!nav?.getBoundingClientRect)return;
 let collapsed=window.innerWidth<=1100;
 try{const saved=localStorage.getItem(deskNavKey());if(saved==='true'||saved==='false')collapsed=saved==='true';}catch{}
 nav.dataset.collapsed=String(collapsed);
 const button=$('deskNavToggle'),label=collapsed?'Expand navigation':'Collapse navigation';
 button.setAttribute('aria-expanded',String(!collapsed));button.setAttribute('aria-label',label);button.title=label;
}
function toggleDeskNav(){
 const nav=$('deskNav');if(!nav?.getBoundingClientRect)return;
 try{localStorage.setItem(deskNavKey(),String(nav.dataset.collapsed!=='true'));}catch{
  nav.dataset.collapsed=String(nav.dataset.collapsed!=='true');
  const button=$('deskNavToggle'),label=nav.dataset.collapsed==='true'?'Expand navigation':'Collapse navigation';
  button.setAttribute('aria-expanded',String(nav.dataset.collapsed!=='true'));button.setAttribute('aria-label',label);button.title=label;
  updateDeskScroll();return;
 }
 applyDeskNavPreference();updateDeskScroll();
}
function updateDeskMode(intra){
 const open=document.querySelector('[data-desk-section="open"]'),size=document.querySelector('[data-desk-section="size"]'),capacity=document.querySelector('[data-desk-section="capacity"]');
 if(!open||!size||!capacity)return;
 // Keep the calculator immediately before capacity in the shared DOM order.
 if(capacity.previousElementSibling!==size)capacity.before(size);
 for(const [button,label] of [[open,intra?'Open intraday':'Open swings'],[size,'Quick size check']]){
  button.querySelector('.desk-nav-label').textContent=label;button.title=label;button.setAttribute('aria-label',label);
 }
 capacity.hidden=intra;
}
function deskSectionTargets(){
 return {open:$('openPositionsSectionHead'),size:isIntraday(account())?$('intradayPanel'):$('swingQuickSize'),capacity:$('swingRunwayPanel')};
}
function updateDeskScroll(){
 const banner=$('compactRisk'),hero=$('riskHero');if(!banner?.getBoundingClientRect||!hero?.getBoundingClientRect)return;
 const dashboard=activeTab==='dashboard',heroBottom=hero.getBoundingClientRect().bottom;
 const top=dashboard?banner.parentElement.getBoundingClientRect().top:8;
 const show=dashboard&&heroBottom<=top;
 banner.classList.toggle('is-visible',show);banner.setAttribute('aria-hidden',String(!show));
 if(!show)$('compactPortfolioPicker').open=false;
 if(activeTab!=='positions')$('positionsPortfolioPicker').open=false;
 if(activeTab!=='settings')$('settingsPortfolioPicker').open=false;
 const stickySummary=activeTab==='positions'?$('positionsBudget').parentElement:activeTab==='settings'?$('settingsSummary'):null;
 const clearance=stickySummary
  ?Math.ceil((parseFloat(getComputedStyle(stickySummary).top)||8)+stickySummary.getBoundingClientRect().height+8)
  :show?Math.ceil(top+banner.getBoundingClientRect().height+8):8;
 document.documentElement.style.setProperty('--desk-risk-clearance',clearance+'px');
 let section='dashboard';
 if(dashboard){
  const targets=Object.entries(deskSectionTargets()).filter(([,el])=>el?.getClientRects().length).map(([key,el])=>({key,top:el.getBoundingClientRect().top})).sort((a,b)=>a.top-b.top);
  if(show){
   for(const item of targets)if(item.top<=clearance+24)section=item.key;
   if(targets.length&&window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-4)section=targets.at(-1).key;
  }
  // A short final section may not reach the sticky top because the document
  // cannot scroll farther. Retain the explicitly chosen visible destination.
  if(deskNavigationIntent?.accountId===account().id){
   const item=targets.find(x=>x.key===deskNavigationIntent.key);
   if(item&&item.top>=clearance-3&&item.top<window.innerHeight-48)section=item.key;
  }
 }
 for(const item of document.querySelectorAll('#deskNav .desk-nav-item')){
  const page=item.dataset.tab,current=page?activeTab===page:(dashboard&&section===item.dataset.deskSection);
  const selected=current&&(page!=='dashboard'||section==='dashboard');
  item.classList.toggle('active',selected);
  item.setAttribute('aria-current',selected?(page?'page':'location'):'false');
 }
}
function deskRiskScrollOffset(){
 const banner=$('compactRisk');
 const stickyTop=parseFloat(getComputedStyle(banner.parentElement).top)||8;
 return banner.getBoundingClientRect().height+stickyTop+12;
}
function navigateDeskSection(key){
 if(activeTab!=='dashboard')switchTab('dashboard');
 const target=deskSectionTargets()[key];if(!target?.getClientRects().length)return;
 const behavior=window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';
 // Always reserve the banner's actual height, even before it becomes visible.
 const offset=deskRiskScrollOffset();
 deskNavigationIntent={key,accountId:account().id};
 window.scrollTo({top:Math.max(0,window.scrollY+target.getBoundingClientRect().top-offset),behavior});
 updateDeskScroll();
}
function switchTab(tab){
 if(!['dashboard','positions','history','settings'].includes(tab))return;
 const changed=activeTab!==tab;deskNavigationIntent=null;activeTab=tab;render();
 if(changed)window.scrollTo?.({top:0,behavior:'instant'});
 updateDeskScroll();
}
function field(label,name,type='text',value='',opts={}){const attr=Object.entries(opts).map(([k,v])=>` ${k}="${esc(v)}"`).join('');return `<label class="${opts.full?'span-2':''}"><span>${esc(label)}</span><input name="${esc(name)}" type="${type}" value="${esc(value??'')}"${attr}></label>`;}
const TRADE_PLAN_NOTE_KEYS=['thesis','catalyst','entryReason','managementPlan','notes'];
function tradePlanNotesMarkup(p={}){return ` <label class="span-2"><span>THESIS / TRADE IDEA</span><textarea name="thesis" rows="3" maxlength="4000" placeholder="Why this direction? What's the structure or fundamental idea?">${esc(p.thesis||'')}</textarea></label>
 <label class="span-2"><span>CATALYST / WHY NOW</span><textarea name="catalyst" rows="2" maxlength="3000" placeholder="Earnings, breakout, retest, technical shift, etc.">${esc(p.catalyst||'')}</textarea></label>
 <label class="span-2"><span>ENTRY TRIGGER / EVIDENCE</span><textarea name="entryReason" rows="2" maxlength="3000" placeholder="What confirmed the entry at the time?">${esc(p.entryReason||'')}</textarea></label>
 <label class="span-2"><span>MANAGEMENT / EXIT PLAN</span><textarea name="managementPlan" rows="2" maxlength="5000" placeholder="TP order, structural response, review date and adjustments">${esc(p.managementPlan||'')}</textarea></label>
 <label class="span-2"><span>ADDITIONAL NOTES</span><textarea name="notes" rows="3" placeholder="Other details not captured above" maxlength="12000">${esc(p.notes||'')}</textarea></label>`;}
function tradePlanNotesValues(d){return Object.fromEntries(TRADE_PLAN_NOTE_KEYS.map(k=>[k,String((typeof d.get==='function'?d.get(k):d[k])??'').trim()]));}
function selectField(label,name,options,value){return `<label><span>${esc(label)}</span><select name="${esc(name)}">${options.map(([val,text])=>`<option value="${esc(val)}" ${String(val)===String(value)?'selected':''}>${esc(text)}</option>`).join('')}</select></label>`;}
function dialog(title,eyebrow,body,submit,afterSave){$('dialogTitle').textContent=title;$('dialogEyebrow').textContent=eyebrow;$('dialogBody').innerHTML=body;const d=$('editorDialog');d.showModal();const f=$('dialogBody').querySelector('form');if(f&&submit){f.addEventListener('submit',e=>{e.preventDefault();try{const ok=submit(new FormData(f),f);if(ok!==false){d.close();const saved=save();render();if(saved)afterSave?.(ok);}}catch(err){showToast(err.message);const msg=f.querySelector('.modal-error');if(msg)msg.textContent=err.message;}});}return f;}
function attachFeeEstimate(form,portfolio,side,{automatic=true}={}){
  if(!form)return;
  const qty=form.elements.namedItem('qty'),fee=form.elements.namedItem('fee');
  if(!qty||!fee)return;
  let auto=automatic;
  const label=fee.closest('label');
  if(label){
    const note=document.createElement('small');note.className='fee-estimate-hint';
    note.setAttribute('data-fee-note','');label.appendChild(note);
    const reset=document.createElement('button');reset.type='button';reset.className='fee-reset-mini';reset.textContent='Use estimate';
    reset.title='Reset to the estimated per-contract fee in Portfolio settings';label.appendChild(reset);
    reset.addEventListener('click',()=>{auto=true;refresh();form.dispatchEvent(new Event('input',{bubbles:true}));});
  }
  const refresh=()=>{
    if(auto)fee.value=estimateOrderFee(portfolio,side,Number(qty.value)).toFixed(2);
    form.dataset.feeEstimated=String(auto);
    const hint=form.querySelector('[data-fee-note]');
    if(hint)hint.textContent=`${auto?'Estimate':'Manual override'} - USD ${ratePerContract(portfolio,side).toFixed(2)}/contract ${auto?'(replace with IBKR actual when imported)':''}`;
  };
  qty.addEventListener('input',refresh);
  fee.addEventListener('input',()=>{auto=false;refresh();});
  refresh();
}
function formEnd(text='Save'){return `<div class="modal-error neg" role="alert" style="font-size:12px"></div><div class="modal-actions"><button type="button" class="btn btn-outline" data-action="close-dialog">Cancel</button><button type="submit" class="btn btn-primary">${esc(text)}</button></div>`;}
function requireRange(v,min,max,label){const n=Number(v);if(v===''||!Number.isFinite(n)||n<min||n>max)throw new Error(`${label} must be between ${min} and ${max}.`);return n;}
function requireDate(v,label){if(!parseDay(v))throw new Error(`Enter a valid ${label}.`);return v;}
function validateSession(date){if(!isSession(date,state.customClosed))throw new Error(`${date} is not a NYSE trading session. Select the actual execution date.`);}
function validateAsOf(date){if(date>analytics().asOf)throw new Error('This execution falls after the AS OF session. Select its actual trading date above before recording it.');}
function getText(d,k){return String(d.get(k)||'').trim();}
function validateDeal(a,qty,price,fee,fx,date){requireRange(qty,1,99999,'Contracts');requireRange(price,0,100000,'Option price');requireRange(fee,0,100000,'Commission');requireRange(fx,.01,100,'USD/CAD rate');requireDate(date,'execution date');validateSession(date);}
function maybeBreach(before,newReserve){if(newReserve>before.availableCad+0.01){return confirm(`This adds ${money(newReserve)} risk but only ${money(Math.max(0,before.availableCad))} is available. Record as an over-budget historical execution anyway?`);}return true;}
// Only append to a unique currently-open continuous attempt.
function fillTarget(contract,a){
 const m=analytics(),matches=openContractMatches(contract,m.positions,a.id);
 if(matches.length>1)throw Error('Multiple matching open positions. Review them in Positions before recording.');
 return matches[0]?.position||null;
}
function addToExisting(p,a,fill){
 const live=state.positions.find(x=>x.id===p.id&&x.accountId===a.id);if(!live||draftContractKey(live)!==draftContractKey(p))throw Error('Position changed; reopen the recording dialog.');p=live;
 const before=analytics(),current=calculatePosition(p,a,before.asOf),latest=calculatePosition(p,a,'9999-12-31');
 if(!current.qty||!latest.qty||current.issues.length||latest.issues.length)throw Error('Position is closed or has execution conflicts. Reconcile in Positions.');
 if(fill.date>p.expiry)throw Error('Entry cannot be after expiry.');
 const stamp=`${fill.date}T${fill.time||'23:59'}`;
 if([...p.fills,...p.exits].some(t=>`${t.date}T${t.time||(p.fills.includes(t)?'00:00':'23:59')}`>stamp)||p.exits.some(t=>t.date===fill.date&&(!fill.time||fill.timeUnverified||t.timeUnverified||!t.time||t.time===fill.time)))throw Error('Earlier or ambiguous fill time could change historical exits. Use IBKR reconciliation or enter verified execution times.');
 const trial=structuredClone(state),target=trial.positions.find(z=>z.id===p.id);target.fills.push(fill);
 if(calculatePosition(target,a,'9999-12-31').issues.length)throw Error('Fill conflicts with existing transactions.');
 const after=calculateAccount(trial,a.id,asOf());
 if(!maybeBreach(before,after.reserveCad-before.reserveCad))return false;
 discardIntradayRedo(state,p.id);fill.recordedAt=new Date().toISOString();p.fills.push(fill);return true;
}
function addPosition(){if(isIntraday(account())){mergeStoredLockouts();if(isIntradayRiskLocked(account()))return showToast('Risk locked. No new positions until the timer expires.');switchTab('dashboard');$('intradayPanel')?.scrollIntoView?.({block:'start'});$('intradayPanel')?.querySelector('input[name="strike"]')?.focus();return;}const a=account(),pref=plannerPrefill;plannerPrefill=null;let recordedPositionId=null,changedLoss=false;const now=onOrBeforeSession(asOf(),state.customClosed||[]);
 const body=`<p class="modal-intro">Entry date, exact premium and fees determine the cost. Your 70% assumption affects the reserve, not a broker stop order.</p><form><div class="modal-grid">
 ${field('TICKER','ticker','text',pref?.ticker||'',{required:'required',maxlength:12})}
 ${selectField('OPTION TYPE','optionType',[['Put','Put'],['Call','Call']],pref?.optionType||'Put')}
 ${field('STRIKE (USD)','strike','number',pref?.strike??'',{min:0,step:.01,required:'required'})}
 ${field('EXPIRY','expiry','date',pref?.expiry||'',{required:'required'})}
 ${field('CONTRACTS','qty','number',pref?.qty||2,{min:1,step:1,required:'required'})}
 ${field('ENTRY PRICE PER SHARE (USD)','price','number',pref?.price||'',{min:0,step:.0001,required:'required'})}
 ${field('TOTAL ENTRY COMMISSIONS (USD)','fee','number',pref?.feeManual?pref.fee:estimateOrderFee(a,'BUY',pref?.qty||2),{min:0,step:.0001})}
 ${field('USD / CAD AT ENTRY','fx','number',a.fx,{min:.01,step:.0001})}
 ${field('TRADE DATE','date','date',now,{required:'required'})}
 ${field('TIME ET (OPTIONAL)','time','time','',{step:1})}
 ${field('STRESS % OVERRIDE (BLANK = ACCOUNT DEFAULT)','stressPct','number',pref?.stress??'',{min:0,max:100,step:'any'})}
 ${field('SECTOR / THEME','sector','text','',{maxlength:65})}
 ${field('IDEA / CORRELATED TRADE GROUP','ideaId','text','',{maxlength:90})}
 ${field('UNDERLYING INVALIDATION','underlyingInvalidation','text','',{maxlength:200})}
 ${field('EST. LOSS % OF TOTAL ENTRY COST','plannedLossPct','number',pref?.plannedLossPct??'',{min:0,max:100,step:.1})}
 ${field('UNDERLYING TARGETS / TP LEVELS','targetLevels','text','',{maxlength:220})}
 ${field('REVIEW DATE / TIME STOP','reviewBy','date','')}
 ${tradePlanNotesMarkup({thesis:pref?.name?.trim()==='Untitled idea'?'':pref?.name?.trim()})}
 </div><div id="newPreview" class="modal-summary"></div>${formEnd('Record position')}</form>`;
 const f=dialog('New swing position','ENTRY / QUOTE',body,(d)=>{
 const ticker=getText(d,'ticker').toUpperCase().replace(/[^A-Z0-9.\-]/g,'');if(!ticker)throw new Error('Enter a ticker.');
 const qty=requireRange(getText(d,'qty'),1,99999,'Contracts');if(!Number.isInteger(qty))throw Error('Contracts must be a whole number.');const price=requireRange(getText(d,'price'),.0001,100000,'Price');const fee=requireRange(getText(d,'fee')||'0',0,100000,'Fees');const fx=requireRange(getText(d,'fx'),.01,100,'USD/CAD');const date=requireDate(getText(d,'date'),'entry date');validateSession(date);validateAsOf(date);
 const expiry=requireDate(getText(d,'expiry'),'expiry');if(expiry<date)throw new Error('Expiry cannot precede purchase date.');
 const strike=requireRange(getText(d,'strike'),0,1000000,'Strike');const stress=optional(getText(d,'stressPct'));if(stress!==null)requireRange(String(stress),0,100,'Stress percentage');
 const plannedLoss=optional(getText(d,'plannedLossPct'));if(plannedLoss!==null)requireRange(String(plannedLoss),0,100,'Planned loss percentage');
 const contract={ticker,optionType:getText(d,'optionType'),strike,expiry};
  if(pref?.draftId&&draftContractKey(pref)!==draftContractKey(contract))throw Error('Contract changed. Edit the saved idea before recording.');
  const existing=fillTarget(contract,a);
  if(existing){
   if(!confirm('An open position matches this exact contract. Add this fill to it and keep its existing plan (with the estimated loss % updated if entered)?'))return false;
   if(!addToExisting(existing,a,{id:uid(),date,time:getText(d,'time')||'23:59',timeUnverified:!getText(d,'time'),qty,price,fee,fx,feeEstimated:f.dataset.feeEstimated==='true'}))return false;
   recordedPositionId=existing.id;if(plannedLoss!==null)changedLoss=applyPlannedLoss(findPosition(existing.id),plannedLoss,'Estimate confirmed during scale-in');
   if(pref){const live=findPosition(existing.id);captureDraftAnalysis(live,pref,live.fills.at(-1),a);}
   showToast(`Added ${qty} ${ticker} to existing position.`);return qty;
  }
  const historical=openContractMatches(contract,calculateAccount(state,a.id,date).positions,a.id);
  if(historical.length)throw Error('This contract was open on that historical date. Use IBKR reconciliation rather than creating an overlapping attempt.');
  const newReserve=roundUp((qty*price*100+fee)*a.fx*(a.mode==='strict'?100:(stress??a.stressPct))/100,a.roundStep);
 if(!maybeBreach(analytics(),newReserve))return false;
 const position={id:uid(),externalId:'',source:'Manual entry',accountId:a.id,ticker,optionType:getText(d,'optionType'),strike,expiry,sector:getText(d,'sector'),ideaId:getText(d,'ideaId')||`${ticker}-${date}`,underlyingInvalidation:getText(d,'underlyingInvalidation'),targetLevels:getText(d,'targetLevels'),stopPremiumUsd:null,plannedLossPct:plannedLoss,...(plannedLoss!==null?{plannedLossEditedAt:new Date().toISOString()}:{}),stressPct:stress,fixedReserveCad:null,reviewBy:getText(d,'reviewBy'),...tradePlanNotesValues(d),journalEntries:[],planHistory:[],fills:[{id:uid(),date,time:getText(d,'time'),timeUnverified:!getText(d,'time'),qty,price,fee,fx,feeEstimated:f.dataset.feeEstimated==='true',recordedAt:new Date().toISOString()}],exits:[]};
 position.planHistory.push({id:uid(),date,createdAt:new Date().toISOString(),source:'Initial plan recorded in app (entry-time status not independently verified)',changes:Object.fromEntries(['underlyingInvalidation','targetLevels','plannedLossPct','thesis','catalyst','entryReason','managementPlan','notes'].filter(k=>position[k]!==null&&position[k]!==undefined&&position[k]!=='').map(k=>[k,{before:'',after:position[k]}]))});if(pref)captureDraftAnalysis(position,pref,position.fills[0],a);state.positions.push(position);recordedPositionId=position.id;changedLoss=plannedLoss!==null;showToast(`Added ${qty} ${ticker} contract${qty!==1?'s':''}.`);return qty;
 },qty=>{if(pref)finishDraftRecord(pref,qty);else if(changedLoss&&recordedPositionId)syncPositionLossToDrafts(recordedPositionId);});
 const preview=()=>{const d=new FormData(f);const q=num(d.get('qty')),price=num(d.get('price')),fee=num(d.get('fee')),fx=num(d.get('fx'),a.fx),stress=optional(d.get('stressPct'))??a.stressPct;
 const cost=q*price*100+fee,raw=cost*a.fx*(a.mode==='strict'?1:stress/100),reserve=roundUp(raw,a.roundStep),pct=optional(d.get('plannedLossPct'));
 const box=$('newPreview');if(q>0&&price>0&&fx>0)box.innerHTML=`<strong>${money(reserve)} reserved</strong><span>Cost ${usd(cost)} / ${money(cost*fx)} CAD at entry FX; reserve uses current ${a.fx.toFixed(4)} rate. Budget after entry: ${money(analytics().availableCad-reserve)} CAD.${pct!==null&&Number.isFinite(pct)&&pct>=0&&pct<=100?` Planned loss: ${dualPositionMoney(cost*pct/100,cost*pct/100*a.fx)} (${pct}% of entry cost).`:''}</span>`;else box.innerHTML='<span>Enter a size and price to preview the reserve.</span>';
 };attachFeeEstimate(f,a,'BUY',{automatic:!pref?.feeManual});f.addEventListener('input',preview);preview();
}
function findPosition(id){const p=state.positions.find(x=>x.id===id&&x.accountId===account().id);if(!p)throw new Error('Position not found in this account.');return p;}
function closePosition(id){if(isIntraday(account()))return closeIntradayPosition(id);const a=account(),p=findPosition(id),existing=calculatePosition(p,a,analytics().asOf);if(existing.qty<=0)return showToast('Position is already closed.');
 const now=analytics().asOf;
 const body=`<p class="modal-intro">Close a slice or the full position. The remaining contracts keep their reserve. Net partial exits from this same position/attempt count together within the rolling window. Unrelated trades never offset its losses.</p><p class="help-line">Planned loss: ${existing.planLossUsd===null?'Not set':dualPositionMoney(existing.planLossUsd,existing.planLoss)}${existing.plannedLossPct!==null?` (${Math.round(existing.plannedLossPct)}% of total entry cost)`:''}. Stress risk (${existing.reservePct}%): ${dualPositionMoney(existing.reserveCad/a.fx,existing.reserveCad)}.</p><form><div class="modal-grid">
 ${field('CONTRACTS TO SELL','qty','number',existing.qty,{required:'required',min:1,max:existing.qty,step:1})}
 ${field('SALE PRICE PER SHARE USD / OPTIONAL WITH BROKER P&L','price','number','',{min:0,step:.0001})}
 ${field('EXIT COMMISSIONS USD','fee','number',estimateOrderFee(a,'SELL',existing.qty),{min:0,step:.0001})}
 ${field('USD / CAD ON SALE','fx','number',a.fx,{min:.01,step:.0001})}
 ${field('SALE DATE','date','date',now,{required:'required'})}
 ${field('TIME ET / OPTIONAL','time','time','',{step:1})}
 ${field('BROKER VERIFIED NET P&L CAD / OPTIONAL','brokerPnlCad','number','',{step:.01})}
 ${field('UNDERLYING PRICE AT EXIT / OPTIONAL','underlyingAtExit','number','',{min:0,step:.01})}
 ${field('TARGET HIT / LABEL (OPTIONAL)','tpLabel','text','',{maxlength:100})}<label><span>EXIT REASON</span><select name="reason"><option value="Target">Target / TP</option><option value="Invalidation">Invalidation</option><option value="Breakeven">Breakeven</option><option value="Risk reduction">Risk reduction</option><option value="Time stop">Time stop</option><option value="Other">Other</option></select></label>
 <label class="span-2"><span>EXIT JOURNAL / WHY YOU SOLD (OPTIONAL)</span><textarea name="notes" rows="3" maxlength="6000" placeholder="What was happening on the underlying? What changed in your thesis?"></textarea></label>
 </div><div id="closePreview" class="modal-summary"></div>${formEnd('Record exit')}</form>`;
 const f=dialog(`Sell ${p.ticker} contracts`,'PARTIAL OR FULL EXIT',body,(d)=>{
 const qty=Math.floor(requireRange(getText(d,'qty'),1,existing.qty,'Exit quantity'));
 const px=getText(d,'price'),override=getText(d,'brokerPnlCad');if(!px&&override==='')throw new Error('Enter sale price or broker net CAD P/L.');
 const price=px?requireRange(px,0,100000,'Exit price'):null;const fee=requireRange(getText(d,'fee')||'0',0,100000,'Fees');const fx=requireRange(getText(d,'fx'),.01,100,'FX');const date=requireDate(getText(d,'date'),'sale date');validateSession(date);validateAsOf(date);
 const at=calculatePosition(p,a,date).qty;if(qty>at)throw new Error(`Only ${at} contracts were open on ${date}.`);
 const pnlOverride=override===''?null:requireRange(override,-1e9,1e9,'Broker P/L');
 const newExit={id:uid(),date,time:getText(d,'time')||'23:59',qty,price,fee,fx,feeEstimated:f.dataset.feeEstimated==='true',brokerPnlCad:pnlOverride,underlyingAtExit:optional(getText(d,'underlyingAtExit')),reason:getText(d,'reason'),tpLabel:getText(d,'tpLabel'),notes:getText(d,'notes')};
 const check=structuredClone(p);check.exits.push(newExit);if(calculatePosition(check,a,'9999-12-31').issues.length)throw new Error('Sale time or quantity conflicts with other fills or prior exits.');
 discardIntradayRedo(state,p.id);newExit.recordedAt=new Date().toISOString();p.exits.push(newExit);
 const after=calculateAccount(state,a.id,asOf());showToast(`Recorded ${qty} ${p.ticker} sale. Available: ${money(after.availableCad)}.`);return true;
 });
 const preview=()=>{const d=new FormData(f),q=num(d.get('qty')),price=optional(d.get('price')),broker=optional(d.get('brokerPnlCad'));
 if(q<1||q>existing.qty||(price===null&&broker===null)){$('closePreview').innerHTML='<span>Enter sale quantity and price (or verified broker P/L) for an exact budget preview.</span>';return;}
 try{const copy=structuredClone(state);const z=copy.positions.find(z=>z.id===p.id);z.exits.push({id:'__preview__',date:String(d.get('date')),time:String(d.get('time')||'23:59'),qty:q,price,fee:num(d.get('fee')),fx:num(d.get('fx')),brokerPnlCad:broker});const calc=calculateAccount(copy,a.id,asOf());const sale=calc.sales.find(x=>x.id==='__preview__');const result=sale?.pnlCad??0;const remains=calc.positions.find(x=>x.position.id===p.id)?.metrics;
 const box=$('closePreview');box.classList.toggle('alert',calc.availableCad<-.01);box.innerHTML=`<strong>After exit: ${money(calc.availableCad)} available</strong><span>Estimated realized ${money(result)} CAD (${result<0?'loss may consume net position budget':'profit offsets losses only within this position/attempt'}). Remaining reserve ${money(remains?.reserveCad||0)}.</span>`;
 }catch(err){$('closePreview').textContent='Set an eligible sale date to preview.';}
 };attachFeeEstimate(f,a,'SELL');f.addEventListener('input',preview);preview();
}
function addFill(id,pref=null){if(isIntraday(account()))return showToast('For this 0DTE preview, record each flat-to-flat attempt; scale-ins are reconciled from the complete IBKR export.');const a=account(),p=findPosition(id),now=analytics().asOf;let changedLoss=false;
 const body=`<p class="modal-intro">Adding to the same idea increases its open cost and reserved risk. This is not a new risk allowance.</p><form><div class="modal-grid">${field('ADDITIONAL CONTRACTS','qty','number',pref?.qty||1,{required:'required',min:1,step:1})}${field('PRICE / SHARE USD','price','number',pref?.price||'',{required:'required',min:.0001,step:.0001})}${field('TOTAL BUY FEES USD','fee','number',pref?.feeManual?pref.fee:estimateOrderFee(a,'BUY',pref?.qty||1),{min:0,step:.0001})}${field('USD / CAD AT BUY','fx','number',a.fx,{min:.01,step:.0001})}${field('DATE','date','date',now,{required:'required'})}${field('TIME ET','time','time','',{step:1})}${field('EST. LOSS % OF TOTAL ENTRY COST','plannedLossPct','number',pref?.plannedLossPct??p.plannedLossPct??'',{min:0,max:100,step:.1})}</div><div id="fillPreview" class="modal-summary"></div>${formEnd('Record added contracts')}</form>`;
 const f=dialog(`Add to ${p.ticker}`,'SAME IDEA / EXTRA EXPOSURE',body,(d)=>{
 const qty=requireRange(getText(d,'qty'),1,99999,'Contracts'),price=requireRange(getText(d,'price'),.0001,100000,'Premium'),fee=requireRange(getText(d,'fee')||'0',0,100000,'Fees'),fx=requireRange(getText(d,'fx'),.01,100,'FX'),date=requireDate(getText(d,'date'),'entry date');validateSession(date);validateAsOf(date);
 if(!Number.isInteger(qty))throw Error('Contracts must be a whole number.');
 const pct=optional(getText(d,'plannedLossPct'));if(pct!==null)requireRange(String(pct),0,100,'Estimated loss percentage');
 if(pref&&fillTarget(pref,a)?.id!==p.id)throw Error('Matching position changed. Reopen the idea.');
 if(!addToExisting(p,a,{id:uid(),date,time:getText(d,'time')||'23:59',timeUnverified:!getText(d,'time'),qty,price,fee,fx,feeEstimated:f.dataset.feeEstimated==='true'}))return false;
 changedLoss=applyPlannedLoss(findPosition(id),pct,'Estimate confirmed during scale-in');
 if(pref){const live=findPosition(id);captureDraftAnalysis(live,pref,live.fills.at(-1),a);}
 showToast(`Added ${qty} contract${qty===1?'':'s'} to ${p.ticker}.`);return qty;
 },qty=>{if(pref)finishDraftRecord(pref,qty);else if(changedLoss)syncPositionLossToDrafts(id);});
 const preview=()=>{const d=new FormData(f),qty=num(d.get('qty')),price=num(d.get('price')),fee=num(d.get('fee'));if(!Number.isInteger(qty)||qty<1||price<=0){$('fillPreview').innerHTML='<span>Enter contracts and premium to preview added risk.</span>';return;}
 const before=analytics(),clone=structuredClone(state);clone.positions.find(z=>z.id===p.id).fills.push({id:'__preview__',date:String(d.get('date')),time:String(d.get('time')||'23:59'),qty,price,fee,fx:num(d.get('fx'),a.fx)});
 const pct=optional(d.get('plannedLossPct'));clone.positions.find(z=>z.id===p.id).plannedLossPct=pct;
 const after=calculateAccount(clone,a.id,asOf()),z=after.positions.find(x=>x.position.id===p.id)?.metrics,old=before.positions.find(x=>x.position.id===p.id)?.metrics,cap=activeIdeaCapCad(a);
 $('fillPreview').innerHTML=`<strong>${old.qty} held → ${z.qty} combined · avg ${z.averageEntryUsd===null?'—':usdWithCad(z.averageEntryUsd,a.fx)}</strong><span>Additional reserve ${cad(after.reserveCad-before.reserveCad)} · combined ${cad(z.reserveCad)} · available after add ${cad(after.availableCad)}.${z.planLossUsd!==null?` Planned loss: ${dualPositionMoney(z.planLossUsd,z.planLoss)}.`:''}${cap!==null&&z.reserveCad>cap?' Above fixed idea guide.':''}</span>`;
 };attachFeeEstimate(f,a,'BUY',{automatic:!pref?.feeManual});f.addEventListener('input',preview);preview();
}
function editPlannedLoss(id){
 const p=findPosition(id),a=account(),z=calculatePosition(p,a,analytics().asOf);
 const body=`<p class="modal-intro">Enter the expected loss at your underlying invalidation, using Analyze % as a guide. Calculated from the entire recorded entry cost (including buy fees), not the remaining open cost. It does not change stress risk or the rolling budget. If you previously saved a stop-price estimate, it is retained as a fallback until a percentage is entered.</p><form><div class="modal-grid">${field('EST. LOSS % OF TOTAL ENTRY COST','plannedLossPct','number',p.plannedLossPct??'',{min:0,max:100,step:.1})}</div><div id="plannedLossPreview" class="modal-summary"></div>${formEnd('Save planned loss')}</form>`;
 const f=dialog(`Planned loss · ${p.ticker}`,'UNDERLYING INVALIDATION ESTIMATE',body,d=>{
  const live=findPosition(id),pct=optional(getText(d,'plannedLossPct'));
  if(pct!==null)requireRange(String(pct),0,100,'Planned loss percentage');
  applyPlannedLoss(live,pct,'Manual planned-loss percentage revision');
  showToast('Planned loss updated. Stress risk and budget unchanged.');return true;
 },()=>syncPositionLossToDrafts(id));
 const preview=()=>{const pct=optional(new FormData(f).get('plannedLossPct'));$('plannedLossPreview').innerHTML=`<strong>Total entry: ${dualPositionMoney(z.totalEntryDebitUsd,z.totalEntryDebitUsd*a.fx)}</strong><span>${pct===null?'No percentage estimate set.':Number.isFinite(pct)&&pct>=0&&pct<=100?`Planned loss: ${dualPositionMoney(z.totalEntryDebitUsd*pct/100,z.totalEntryDebitUsd*pct/100*a.fx)}`:'Enter a percentage from 0 to 100.'}</span>`;};
 f.addEventListener('input',preview);preview();
}
function editPosition(id){const p=findPosition(id),accountId=p.accountId;let lossChanged=false;const body=`<p class="modal-intro">Update your forward-looking risk plan. Do not rewrite what you knew before entry. No existing fills or realized results are changed. Estimated loss is your underlying-invalidation scenario, separate from the stress reserve.</p>${p.plannedLossPct==null&&p.stopPremiumUsd!=null&&p.stopPremiumUsd!==''?'<p class="help-line">A previously saved stop-price estimate is retained until you enter a loss percentage.</p>':''}<form><div class="modal-grid">
 ${field('TICKER','ticker','text',p.ticker,{required:'required',maxlength:12})}${selectField('OPTION TYPE','optionType',[['Put','Put'],['Call','Call']],p.optionType)}
 ${field('STRIKE','strike','number',p.strike,{min:0,step:.01})}${field('EXPIRY','expiry','date',p.expiry,{required:'required'})}
 ${field('CORRELATED IDEA / GROUP','ideaId','text',p.ideaId||'',{maxlength:90})}${field('SECTOR / THEME','sector','text',p.sector||'',{maxlength:65})}
 ${field('STRESS % (BLANK = DEFAULT)','stressPct','number',p.stressPct??'',{min:0,max:100,step:'any'})}${field('MINIMUM CAD RESERVE / OPTIONAL','fixedReserveCad','number',p.fixedReserveCad??'',{min:0,step:1})}
 ${field('PLANNED LOSS % OF TOTAL ENTRY COST','plannedLossPct','number',p.plannedLossPct??'',{min:0,max:100,step:.1})}${field('REVIEW / TIME-STOP DATE','reviewBy','date',p.reviewBy||'')}
 ${field('TARGETS / TP LEVELS ON UNDERLYING','targetLevels','text',p.targetLevels||'',{maxlength:220})}
 <label class="span-2"><span>UNDERLYING STRUCTURAL INVALIDATION</span><textarea name="underlyingInvalidation" rows="3" maxlength="1200">${esc(p.underlyingInvalidation||'')}</textarea></label>
 ${tradePlanNotesMarkup(p)}
 </div>${formEnd('Save position rules')}</form>`;
 dialog(`Edit ${p.ticker}`,'PROSPECTIVE PLAN',body,(d)=>{
 if(account().id!==accountId)throw Error('Portfolio changed. Reopen the plan dialog.');const live=findPosition(id);
 const ticker=getText(d,'ticker').toUpperCase().replace(/[^A-Z0-9.\-]/g,'');if(!ticker)throw new Error('Ticker required.');
 const expiry=requireDate(getText(d,'expiry'),'expiry'),strike=requireRange(getText(d,'strike'),0,1e6,'Strike');
 const stress=optional(getText(d,'stressPct')),fixed=optional(getText(d,'fixedReserveCad')),plannedLoss=optional(getText(d,'plannedLossPct'));
 if(plannedLoss!==null)requireRange(String(plannedLoss),0,100,'Planned loss percentage');
 if(stress!==null)requireRange(String(stress),0,100,'Stress');if(fixed!==null)requireRange(String(fixed),0,1e8,'Fixed reserve');
 const identity={ticker,strike,expiry,optionType:getText(d,'optionType')};
  if(live.fills.some(t=>t.broker)&&Object.entries(identity).some(([k,v])=>String(live[k])!==String(v)))throw new Error('Broker-verified contract identity cannot be changed here. Add a correction note, or reconcile the source.');
  const changes={...identity,ideaId:getText(d,'ideaId'),sector:getText(d,'sector'),stressPct:stress,fixedReserveCad:fixed,plannedLossPct:plannedLoss,reviewBy:getText(d,'reviewBy'),targetLevels:getText(d,'targetLevels'),underlyingInvalidation:getText(d,'underlyingInvalidation'),...tradePlanNotesValues(d)};
  const n=recordPlanEdit(live,changes,{date:today(),source:'Manual plan revision'});
  if(n.includes('plannedLossPct')){live.plannedLossEditedAt=new Date().toISOString();lossChanged=true;}
  showToast(`${ticker} plan updated: ${n.length} change(s) preserved in timeline.`);return true;
 },()=>{if(lossChanged)syncPositionLossToDrafts(id);});
}
function addNote(positionId){const p=findPosition(positionId),accountId=p.accountId;const date=today();
 const types=['Journal / process','Premarket / original idea','Thesis update','Catalyst / event','Management decision','Psychology / emotion','Target / invalidation observation','Post-trade review','Other'];
 const body=`<p class="modal-intro">Append a dated note. Existing notes are never overwritten. The recorded-at timestamp distinguishes a contemporary observation from a retrospective one.</p><form><div class="modal-grid">${field('OBSERVATION DATE (ET)','date','date',date,{required:'required'})}${selectField('NOTE CATEGORY','kind',types.map(v=>[v,v]),'Journal / process')}<label class="span-2"><span>YOUR NOTE / THOUGHTS</span><textarea name="body" rows="7" maxlength="12000" required placeholder="What did you observe, feel, decide, or realize? Include the underlying level if material."></textarea></label></div>${formEnd('Append journal note')}</form>`;
 dialog(`Note for ${p.ticker}`,'APPEND-ONLY TRADE JOURNAL',body,d=>{if(account().id!==accountId)throw Error('Portfolio changed. Reopen the note dialog.');const live=findPosition(positionId),obs=requireDate(getText(d,'date'),'observation date');const text=getText(d,'body');if(!text)throw new Error('Note cannot be empty.');return makeJournalEntry(live,{text,date:obs,kind:getText(d,'kind'),source:'Manual app note'}).id;},()=>showToast(`Journal note saved to ${p.ticker}.`));
}
function editExit(positionId,txId){const p=findPosition(positionId),intraday=isIntraday(account()),tx=p.exits.find(x=>x.id===txId);if(!tx)throw new Error('Sale not found.');
 const reasons=[['','Not recorded'],['Target','Target / TP'],['Invalidation','Invalidation'],['Breakeven','Breakeven'],['Risk reduction','Risk reduction'],['Time stop','Time stop'],['Other','Other']];
 const body=`<p class="modal-intro">These are <strong>annotations</strong>, not changes to the broker fill economics. IBKR does not tell us your thesis, actual underlying price, TP intention or why you exited.</p><form><div class="modal-grid">${selectField('ACTUAL EXIT REASON','reason',reasons,tx.reason||'')}${field('TP LABEL / OBJECTIVE HIT','tpLabel','text',tx.tpLabel||'',{maxlength:120})}${field('UNDERLYING PRICE AT EXIT','underlyingAtExit','number',tx.underlyingAtExit??'',{min:0,step:.01})}${intraday?'':`<label class="span-2"><span>EXIT JOURNAL / CONTEMPORANEOUS THOUGHTS</span><textarea name="notes" rows="5" maxlength="6000">${esc(tx.notes||'')}</textarea></label>`}</div>${formEnd('Save exit annotations')}</form>`;
 dialog(`Exit context: ${p.ticker}`,'THE WHY, NOT THE FILL',body,d=>{
  const next={reason:getText(d,'reason'),tpLabel:getText(d,'tpLabel'),underlyingAtExit:optional(getText(d,'underlyingAtExit')),...(intraday?{}:{notes:getText(d,'notes')})};
  const changed=Object.keys(next).filter(k=>JSON.stringify(next[k]??'')!==JSON.stringify(tx[k]??''));
  if(changed.length){makeJournalEntry(p,{date:today(),kind:'Exit annotation change',source:`App annotation for ${tx.date} ${tx.time||''} / ${tx.id}`,text:`Updated exit ${tx.date} (${tx.qty} contracts): ${changed.map(k=>`${k}: [${String(tx[k]??'')||'blank'}] -> [${String(next[k]??'')||'blank'}]`).join('\n')}`});Object.assign(tx,next,{annotationEditedAt:new Date().toISOString()});}
  showToast(`Exit details saved; ${changed.length} change(s) in journal history.`);return true;});
}

/* Position-owned scenario studio. Independent of local Quick Size Check drafts. */
let positionAnalysisSession=null;
function positionAnalysisContext(session){
 if(account().id!==session.accountId)return null;
 const m=analytics(),x=m.positions.find(v=>v.position.id===session.positionId);
 if(!x||draftContractKey(x.position)!==session.contractKey)return null;
 const timing=intradayTiming(x.position,new Date(),state.customClosed||[]);
 const live=m.asOf===onOrBeforeSession(today(),state.customClosed||[])&&x.metrics.qty>0&&(timing?timing.session&&!timing.expired:easternCloseMs(x.position.expiry)>Date.now());
 return {m,x,live,basis:live?currentAnalysisBasis(x.position,x.metrics,m.account,m.asOf):null};
}
function deskPositions(p){
 return state.positions.filter(x=>draftContractKey(x)===draftContractKey(p)&&state.accounts.some(a=>a.id===x.accountId)&&calculatePosition(x,state.accounts.find(a=>a.id===x.accountId),asOf()).qty>0);
}
function deskHeader(session,ctx,b){
 const p=ctx.x.position,rows=deskPositions(p);
 const choose=rows.length>1?`<select aria-label="Analyze holding in portfolio" data-desk-position>${rows.map(x=>`<option value="${esc(x.id)}" ${p.id===x.id?'selected':''}>${esc(state.accounts.find(a=>a.id===x.accountId).name)} · ${usd(calculatePosition(x,state.accounts.find(a=>a.id===x.accountId),asOf()).averageEntryUsd,4)}</option>`).join('')}</select>`:`<strong>${esc(ctx.m.account.name)}</strong>`;
 return studioStrip({mode:session.view,market:session.market},b,ctx.basis,session.working,choose);
}
function saveWorking(session){
 if(!session?.dirty)return true;
 const ctx=positionAnalysisContext(session);
 if(!ctx?.live||!ctx.basis)return false;
 const live=findPosition(session.positionId);
 clearTimeout(session.autosave);
 const event=appendAnalysisRevision(live,session.working,ctx.basis,uid());
 if(!save()){live.analysisHistory=live.analysisHistory.filter(x=>x.id!==event.id);return false;}
 session.dirty=false;session.source=event;session.status='Scenario saved to position history.';
 return true;
}
function openPositionAnalysis(id){
 const p=findPosition(id),m=analytics(),key=draftContractKey(p),dialog=$('positionAnalysisDialog');
 if(!dialog)return;
 if(positionAnalysisSession?.controller)positionAnalysisSession.controller.abort();
 const initial=workingAnalysisPreview(p,today(),state.customClosed||[]);
 // Preserve explicit working targets across later scale-ins with a different draft.
 const revision=positionAnalysisEvents(p).filter(x=>x.kind==='revision'&&x.preview&&draftContractKey(x.contract)===key).at(-1);
 if(revision&&initial.source!==revision){
  const prior=workingAnalysisPreview({...p,analysisHistory:[revision]},today(),state.customClosed||[]);
  initial.preview.targets=prior.preview.targets;initial.source=revision;
 }
 const session={positionId:id,accountId:m.account.id,contractKey:key,working:initial.preview,source:initial.source,mode:'current',status:'',busy:false,dirty:false,controller:null,token:0};
 const drafts=(plannerDrafts[m.account.id]||[]).filter(d=>draftContractKey(d)===key);
 const draft=drafts.length===1?drafts[0]:null;
 session.view='held';
 const q=Number(draft?.qty)>0?Number(draft.qty):1;
 session.buy={qty:q,price:draft?.price||'',fee:draft?.feeManual?draft.fee:estimateOrderFee(m.account,'BUY',q).toFixed(2)};
 session.manualFee=!!draft?.feeManual;
 session.draft=draft;
 const ctx=positionAnalysisContext(session),events=positionAnalysisEvents(p);
 if(!ctx?.live||!ctx.basis)session.mode=events.at(-1)?.id||'none';
 positionAnalysisSession=session;
 renderPositionAnalysis();
 dialog.showModal();
 if(session.mode==='current')void refreshPositionAnalysisQuote();
}
function positionAnalysisSelection(session,ctx){
 if(session.mode==='current')return {preview:session.working,basis:scenarioBasis(session.view,ctx.basis,session.buy),contract:draftContract(ctx.x.position),asOf:new Date(),closed:state.customClosed||[],includeExpiryDay:true,multiplier:Number(ctx.x.position.multiplier||100),editable:true,event:null};
 const event=positionAnalysisEvents(ctx.x.position).find(e=>e.id===session.mode);
 return event?{preview:event.preview,basis:event.basis,contract:event.contract,asOf:event.capturedAt,includeExpiryDay:true,multiplier:event.multiplier,editable:false,event}:null;
}
function analysisTime(value){
 const d=new Date(value);
 return Number.isFinite(d.getTime())?d.toLocaleString('en-CA',{timeZone:'America/Toronto',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})+' ET':'Time unavailable';
}
function renderPositionAnalysis(){
 const session=positionAnalysisSession,root=$('positionAnalysisBody');if(!session||!root)return;
 rememberExpirySection(root);
 const ctx=positionAnalysisContext(session);
 if(!ctx){root.innerHTML='<p class="preview-warning">The position or portfolio changed. Close and reopen Analyze %.</p>';return;}
 const p=ctx.x.position,events=positionAnalysisEvents(p),selection=positionAnalysisSelection(session,ctx);
 $('positionAnalysisTitle').textContent=p.ticker+' '+p.strike+(p.optionType==='Put'?'P':'C')+' · Analyze %';
 const options=[...(ctx.live&&ctx.basis?[['current','Working scenario · editable targets']]:[]),...events.map((e,i)=>[e.id,(e.kind==='entry'?'History · original entry #'+(events.slice(0,i+1).filter(v=>v.kind==='entry').length):'History · saved scenario')+' · '+analysisTime(e.capturedAt)])];
 if(!options.some(x=>x[0]===session.mode))options.push([session.mode,'No recorded scenario available']);
 const selector=`<label class="position-analysis-select"><span>ANALYSIS VIEW</span><select name="position-analysis-mode">${options.map(([id,label])=>`<option value="${esc(id)}" ${id===session.mode?'selected':''}>${esc(label)}</option>`).join('')}</select></label>`;
 if(!selection){root.innerHTML=selector+'<div class="preview-prompt">No original analysis snapshot was recorded for this position. Earlier quotes, IV and targets cannot be reconstructed. An eligible open position can be analyzed using a new scenario.</div>';return;}
 const {preview:v,basis:b,contract,editable,event}=selection;
 const timing=intradayTiming(contract,selection.asOf,selection.closed||[]);
 const identity=`<div class="studio-contract-identity"><span class="studio-contract-ticker">${esc(contract?.ticker||p.ticker)}</span><span class="studio-contract-expiry">${esc(contract?.expiry||p.expiry)}</span><strong class="studio-contract-strike">${esc(contract?.strike??p.strike)}${(contract?.optionType||p.optionType)==='Put'?'P':'C'}</strong></div><div class="studio-account-identity"><span>ACCOUNT</span><strong>${esc(ctx.m.account.name)}</strong></div>`;
 const basisText=editable?'':b?`${esc(b.qty)} contract(s) · avg entry ${usd(b.price)} (${cad(b.price*ctx.m.account.fx)})/share · entry cost incl. buy fees ${usd(Number(b.qty)*Number(b.price)*Number(selection.multiplier||100)+Number(b.fee))}`:'Entry basis unavailable';
 const statusText=editable&&session.view!=='held'?'Hypothetical purchase. Only targets and market assumptions are saved with your current holding.':editable?'Remaining contracts only; percentages use actual weighted entry cost and allocated buy commissions. Closed contracts and realized P/L are excluded from this matrix.':'Frozen scenario from '+analysisTime(event.capturedAt)+'. The original input values are read-only. This models the recorded fill / saved basis, not the later trade outcome.';
 const provenance=editable?(session.source?`Targets loaded from ${session.source.kind==='entry'?'recorded entry':'saved scenario'} · ${analysisTime(session.source.capturedAt)}.`:'No original Analyze % data was saved; start a new scenario. No historical values inferred.'):`Recorded in ledger ${analysisTime(event.recordedAt)}. ${event.kind==='entry'?'Draft assumptions captured when Record was clicked; confirmed execution is stored separately.':''}`;
 const copySources=editable?deskPositions(p).filter(x=>x.id!==p.id&&workingAnalysisPreview(x,today()).preview.targets.some(t=>t.price)):[];
 const tools=editable?`<div class="desk-head">${session.draft?.preview?.targets?.some(t=>t.price)?'<button type="button" data-pa-action="draft-targets">Use calculator targets</button>':''}${copySources.map(x=>`<button type="button" data-pa-action="copy-targets" data-source="${esc(x.id)}">Copy targets from ${esc(state.accounts.find(a=>a.id===x.accountId).name)}</button>`).join('')}</div>`:
 (ctx.live&&ctx.basis&&v?.targets?.some(t=>t.price)?'<button type="button" class="btn btn-outline" data-pa-action="load-targets">Load targets into current holdings</button>':'');
 const buyFields=editable&&session.view!=='held'?`<div class="desk-head">${[['qty','Purchase qty'],['price','Premium USD'],['fee','Buy fees USD']].map(([k,label])=>`<label>${label}<input data-desk-buy="${k}" type="number" min="${k==='fee'?0:k==='qty'?1:0.0001}" step="${k==='qty'?1:'any'}" value="${esc(session.buy[k])}"></label>`).join('')}<small>What-if only · no trade recorded</small></div>`:'';
 const header=(editable?`<div data-position-strip>${deskHeader(session,ctx,b)}</div>`:'')+selector+identity+tools+buyFields+(timing?'<span class="preview-0dte-tag">0DTE · Intraday estimates</span>':'')+`<p class="preview-explainer"><strong>${esc(basisText)}</strong><br>${esc(statusText)}<br>${esc(provenance)}</p>`;
 if(!v){root.innerHTML=header+'<div class="preview-prompt">No scenario inputs were captured for this entry.</div>';return;}
 const dates=Array.isArray(v.dates)?v.dates:[],targets=Array.isArray(v.targets)?v.targets:[];
 const disable=editable?'':'disabled';
 const quoteLabel=editable?(v.quoteAt?'Reference quote '+analysisTime(v.quoteAt):v.quoteSource||'No current quote'):(v.quoteAt?'Captured quote timestamp '+analysisTime(v.quoteAt):v.quoteSource||'No quote timestamp saved');
 const marketFields=[['spot','Underlying price (USD)','0.01'],['ivPct','Option IV (%)','0.01'],['bid','Option bid (USD/share)','0'],['ask','Option ask (USD/share)','0']];
 const textPlan=[p.underlyingInvalidation?'Recorded invalidation: '+p.underlyingInvalidation:'',p.targetLevels?'Recorded target notes: '+p.targetLevels:''].filter(Boolean);
 const addDate=editable?availablePreviewDate(dates,contract?.expiry,selection.asOf,selection.closed||[]):{date:null,reason:''};
 const canAddDate=Boolean(editable&&addDate.date);
 const draftNote=event?.kind==='entry'&&event.draft?`<details class="preview-data-help"><summary>Original sizing assumptions</summary><p>${esc(event.draft.name||'Saved sizing idea')} · planned qty ${esc(event.draft.qty??'—')} · quoted/planned premium ${esc(event.draft.price??'—')} USD/share · estimated buy fees ${esc(event.draft.fee??'—')} USD · estimated loss ${esc(event.draft.plannedLossPct??'—')}% · stress ${esc(event.draft.stress??'—')}%</p><p>${esc(event.draft.quoteMessage||'')}</p></details>`:'';
 root.innerHTML=header+`
  <div class="preview-quote-card"><div class="preview-workspace-step"><span>01</span><strong>Market reference</strong><small>${esc(quoteLabel)}</small></div>
  <div class="preview-inputs">${marketFields.map(([name,label,min])=>`<label><span>${label}</span><input type="number" name="pa-${name}" min="${min}" step="any" value="${esc(v[name]??'')}" ${disable}></label>`).join('')}</div>
  <div class="preview-quote-row">${editable?`<button type="button" class="btn btn-outline preview-refresh" data-pa-action="refresh" ${session.busy||!buildOCCSymbol(contract)?'disabled':''}>${session.busy?'Fetching quote…':'Refresh quote'}</button>`:''}<small data-pa-status role="status">${esc(session.mode==='current'?session.status:quoteLabel)}</small></div></div>
  ${draftNote}
  ${textPlan.length&&editable?`<p class="help-line">${textPlan.map(esc).join('<br>')}</p>`:''}
  <div class="preview-grid-head"><strong><span class="preview-step-number">02</span> Underlying price targets (USD)</strong>${editable?`<button type="button" class="btn btn-outline preview-add-btn" data-pa-action="add-target" ${targets.length>=MAX_PREVIEW_TARGETS?'disabled':''}>+ TP</button>`:''}</div>
  <div class="preview-targets">${scenarioTargetRowsMarkup(targets,{position:true,editable,optionType:contract?.optionType||p.optionType})}</div>
  ${timing?intradayControlsMarkup(v,timing,'pa-intraday-minutes',editable):`  <div class="preview-grid-head"><strong><span class="preview-step-number">03</span> Exit dates · session close</strong>${editable?`<div class="position-analysis-date-actions"><button type="button" class="btn btn-outline preview-add-btn" data-pa-action="reset-dates">Next sessions</button><button type="button" class="btn btn-outline preview-add-btn" data-pa-action="add-date" title="${esc(addDate.reason||'Add '+fmtDate(addDate.date,true))}" ${canAddDate?'':'disabled'}>+ Date</button></div>`:''}</div>
  <p class="help-line">Expiration-day times are in a separate expandable section below. + Date adds the earliest unused trading session, including today before close.</p>
  ${editable&&!canAddDate?`<p class="help-line">${esc(addDate.reason)}</p>`:''}
  <div class="preview-dates">${dates.map((date,i)=>`<label class="preview-date-row"><span>${date===contract.expiry?'Expiration (separate)':'Date '+(i+1)}${editable&&easternCloseMs(date)<Date.now()?' · past':''}</span><input type="date" name="pa-date" data-index="${i}" value="${esc(date)}" ${editable?`min="${esc(today())}"`:''} max="${esc(contract?.expiry||'2100-01-01')}" ${disable}>${editable&&dates.length>1?`<button type="button" class="preview-remove-mini" data-pa-action="remove-date" data-index="${i}">×</button>`:''}</label>`).join('')}</div>`}
  <div class="preview-output-title"><span class="preview-step-number">04</span><div><strong>Scenario return matrix</strong><small>Price × ${timing?'time':'date / time'} · net projected percentage after fees</small></div><span class="preview-output-tag">MODEL, NOT FORECAST</span></div>
  <div id="positionAnalysisResults" aria-live="polite"></div>
  <p class="preview-caution">Same European-style model as Quick Size Check; fixed assumed IV, rates and dividends. Quotes are indicative, not guaranteed fills. The current view never treats old entry premium as today's market value.</p>
  ${editable?`<div class="modal-actions position-analysis-footer"><small id="positionAnalysisSaveHint">${session.dirty?'Unsaved scenario edits.':'Target edits save automatically to this position.'}</small><button type="button" class="btn btn-primary" data-pa-action="save">Save now</button></div>`:''}`;
 updatePositionAnalysisResults();
}
function updatePositionAnalysisResults(){
 const session=positionAnalysisSession,container=$('positionAnalysisResults');if(!session||!container)return;
 const ctx=positionAnalysisContext(session),selection=ctx&&positionAnalysisSelection(session,ctx);if(!selection)return;
 rememberExpirySection(container);
 if(selection.editable){
  const strip=$('positionAnalysisBody').querySelector('[data-position-strip]');
  if(strip)strip.innerHTML=deskHeader(session,ctx,selection.basis);
  if(!selection.basis){container.innerHTML='<p>Enter a positive whole quantity, premium and nonnegative fees.</p>';return;}
 }
 const result=modelPositionAnalysis(selection);
 if(selection.editable)compareMarket(result,selection.basis,selection.preview,session);
 if(!result.valid){container.innerHTML=`<div class="preview-prompt">${esc(result.reason)}</div>`;return;}
 const sections=scenarioSectionsMarkup(result,selection.contract,{key:JSON.stringify(['position',session.accountId,session.positionId,session.mode,selection.contract.expiry]),name:'pa-expiry-day-times',editable:selection.editable});
 container.innerHTML=`${intradayResultNotice(result)}<div class="preview-result-summary">${scenarioThetaMarkup(result,true)}<div><span>Scenario cost incl. fees</span><strong>${usd(result.baseCostUsd)}</strong></div><div><span>IV assumed at every ${result.intraday||result.hasExpiryDayTimes?'time':'date'}</span><strong>${result.ivPct.toFixed(1)}%</strong></div></div>${sections}<small class="preview-footnote">Valuation anchored to ${esc(result.anchorLabel)}. ${selection.editable&&session.market&&studioMid(selection.preview)?'Return relative to midpoint market value.':'Return relative to scenario cost including buy fees.'} Estimated sell fees and half the indicative spread (when available) are deducted. ${result.intraday?'Times after the model cutoff are unavailable.':'Past/after-expiry dates are unavailable; use Next sessions in the current view.'}</small>`;
}
function markPositionAnalysisDirty(session){
 clearTimeout(session.autosave);
 session.autosave=setTimeout(()=>{
  if(session!==positionAnalysisSession||!session.dirty)return;
  const ok=saveWorking(session),hint=$('positionAnalysisSaveHint');
  if(hint)hint.textContent=ok?'Saved to this position.':'Could not save changes.';
 },1800);
 session.dirty=true;const hint=$('positionAnalysisSaveHint');if(hint)hint.textContent='Unsaved scenario edits.';
}
async function refreshPositionAnalysisQuote(){
 const session=positionAnalysisSession,ctx=session&&positionAnalysisContext(session);
 if(!session||!ctx?.live||!ctx.basis||session.mode!=='current')return;
 const symbol=buildOCCSymbol(draftContract(ctx.x.position));if(!symbol)return;
 session.controller?.abort();const controller=new AbortController(),token=++session.token;
 session.controller=controller;session.busy=true;session.status='Requesting exact contract and underlying…';renderPositionAnalysis();
 const timeout=setTimeout(()=>controller.abort(),22000);
 try{
  const response=await fetch('/api/option-quote?symbol='+encodeURIComponent(symbol)+'&pricing=1&curve=1',{cache:'no-store',signal:controller.signal});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data.symbol!==symbol)throw Error(data.error||'Quote unavailable for this contract.');
  if(positionAnalysisSession!==session||session.token!==token||!positionAnalysisContext(session)?.live)return;
  const v=session.working;
  const positive=x=>x!==null&&x!==undefined&&Number.isFinite(Number(x))&&Number(x)>0;
  v.spot=positive(data.spotUsd)?String(data.spotUsd):'';
  if(!v.ivManual||!(Number(v.ivPct)>0))v.ivPct=positive(data.ivPct)&&Number(data.ivPct)<=1000?String(data.ivPct):'';
  const bid=Number(data.optionBidUsd),ask=Number(data.optionAskUsd),valid=data.quoteQuality!=='rejected'&&data.quoteFresh!==false&&data.optionBidUsd!=null&&data.optionAskUsd!=null&&Number.isFinite(bid)&&Number.isFinite(ask)&&bid>=0&&ask>0&&ask>=bid;
  v.bid=valid?String(bid):'';v.ask=valid?String(ask):'';
  v.quoteAt=typeof data.quoteAt==='string'&&Number.isFinite(Date.parse(data.quoteAt))?data.quoteAt:'';
  v.quoteSource=[data.provider||'Alpaca indicative',data.ivSource].filter(Boolean).join(' · ');session.status=[!v.spot?'Underlying unavailable; enter manually.':'',!v.ivPct?'IV unavailable; enter broker IV.':'',!valid?'No valid option midpoint; theoretical model only.':'Indicative bid/ask loaded.',v.ivManual?'Using saved/manual IV.':''].filter(Boolean).join(' ');
  if(valid){positionQuotes.set(symbol,{refreshedAt:Date.now(),mid:(bid+ask)/2,at:v.quoteAt||null});updatePositionQuoteCells();}
  updatePositionQuoteCells();
 }catch(err){
  if(positionAnalysisSession===session&&session.token===token)session.status='Quote unavailable. '+(controller.signal.aborted?'Request timed out.':String(err.message||'Refresh failed').slice(0,180))+' Enter current assumptions manually.';
 }finally{clearTimeout(timeout);if(positionAnalysisSession===session&&session.token===token){session.busy=false;session.controller=null;renderPositionAnalysis();}}
}
function positionAnalysisInput(e){
 const session=positionAnalysisSession;if(!session||session.mode!=='current')return;
 if(e.target.dataset.deskBuy){
  const key=e.target.dataset.deskBuy;
  session.buy[key]=e.target.value;
  if(key==='fee')session.manualFee=true;
  if(key==='qty'&&!session.manualFee){
   session.buy.fee=estimateOrderFee(account(),'BUY',Number(session.buy.qty)).toFixed(2);
   $('positionAnalysisBody').querySelector('[data-desk-buy="fee"]').value=session.buy.fee;
  }
  updatePositionAnalysisResults();return;
 }
 const name=e.target.name,v=session.working,index=Number(e.target.dataset.index);
 if(['pa-spot','pa-ivPct','pa-bid','pa-ask'].includes(name)){
  const key=name.slice(3);v[key]=e.target.value;if(key==='ivPct')v.ivManual=Number(v.ivPct)>0;
  v.quoteSource='Manual assumptions';v.quoteAt='';session.status='Manual market assumptions.';
  // A user edit supersedes an in-flight automatic refresh.
  if(session.busy){session.token++;session.controller?.abort();session.controller=null;session.busy=false;}
  const status=$('positionAnalysisBody').querySelector('[data-pa-status]');if(status)status.textContent=session.status;
  const refresh=$('positionAnalysisBody').querySelector('[data-pa-action="refresh"]');if(refresh){refresh.disabled=false;refresh.textContent='Refresh quote';}
 }else if(name==='pa-target'&&v.targets[index]){
  if(String(v.targets[index].price)===e.target.value)return;
  v.targets[index].price=e.target.value;
 }
 else return;
 markPositionAnalysisDirty(session);updatePositionAnalysisResults();
}
function positionAnalysisAction(action,element){
 const session=positionAnalysisSession,ctx=session&&positionAnalysisContext(session);
 if(['load-targets','draft-targets','copy-targets'].includes(action)&&ctx?.live&&ctx.basis){
  const other=deskPositions(ctx.x.position).find(x=>x.id===element.dataset.source);
  const src=action==='load-targets'?positionAnalysisSelection(session,ctx)?.preview:action==='draft-targets'?session.draft?.preview:other&&workingAnalysisPreview(other,today()).preview;
  if(!src?.targets?.length)return;
  if(JSON.stringify(session.working.targets)===JSON.stringify(src.targets)){session.mode='current';session.view='held';renderPositionAnalysis();return;}
  session.working.targets=structuredClone(src.targets);session.mode='current';session.view='held';
  markPositionAnalysisDirty(session);renderPositionAnalysis();return;
 }
 if(!session||session.mode!=='current'||!ctx?.live||!ctx.basis)return;
 const v=session.working,p=ctx.x.position,index=Number(element.dataset.index);
 if(action==='refresh'){void refreshPositionAnalysisQuote();return;}
 if(action==='add-target'&&v.targets.length<MAX_PREVIEW_TARGETS){
  let n=3;while(v.targets.some(t=>t.name==='TP'+n))n++;
  v.targets.push({id:uid().replace(/[^A-Za-z0-9_-]/g,'').slice(0,40),name:'TP'+n,price:''});
 }else if(action==='remove-target'&&v.targets[index]&&!['stop','tp1','tp2'].includes(v.targets[index].id))v.targets.splice(index,1);
 else if(action==='reset-dates'){
  const dates=emptyPreview(today(),state.customClosed||[]).dates.filter(d=>d<=p.expiry);v.dates=dates.length?dates:[p.expiry];
 }else if(action==='add-date'&&v.dates.length<MAX_PREVIEW_DATES){
  const next=availablePreviewDate(v.dates,p.expiry,new Date(),state.customClosed||[]);
  if(!next.date)return showToast(next.reason);
  v.dates.push(next.date);v.dates.sort();
 }else if(action==='remove-date'&&v.dates.length>1&&v.dates[index])v.dates.splice(index,1);
 else if(action==='save'){
  if(!saveWorking(session))session.status='Cannot save scenario.';
  renderPositionAnalysis();return;
 }else return;
 markPositionAnalysisDirty(session);renderPositionAnalysis();
}
function initPositionAnalysis(){
 const dialog=$('positionAnalysisDialog'),root=$('positionAnalysisBody');if(!dialog||!root)return;
 for(const host of [root,$('optionPreview')])host?.addEventListener('click',e=>{
  const button=e.target.closest('[data-desk-mode],[data-desk-toggle],[data-desk-open]');
  if(!button)return;
  const session=positionAnalysisSession,idea=currentPreviewIdea(),view=host===root?session:quickViews.get(idea);
  if(!view)return;
  if(button.dataset.deskOpen){openPositionAnalysis(button.dataset.deskOpen);return;}
  if(button.dataset.deskMode)view[host===root?'view':'mode']=button.dataset.deskMode;
  else view.market=!view.market;
  if(host===root)renderPositionAnalysis();else updateOptionPreviewResults();
 });
 root.addEventListener('input',positionAnalysisInput);
 root.addEventListener('change',e=>{
  const session=positionAnalysisSession;if(!session)return;
  if(e.target.hasAttribute('data-desk-position')){
   const ctx=positionAnalysisContext(session),next=ctx&&deskPositions(ctx.x.position).find(x=>x.id===e.target.value);
   if(!next||!saveWorking(session)){renderPositionAnalysis();return;}
   $('accountSelect').value=next.accountId;
   $('accountSelect').dispatchEvent(new Event('change'));
   openPositionAnalysis(next.id);return;
  }
  if(e.target.name==='position-analysis-mode'){
   session.view='held';
   session.mode=e.target.value;renderPositionAnalysis();
   if(session.mode==='current'&&!session.working.spot&&!session.busy)void refreshPositionAnalysisQuote();
  }else if(e.target.name==='pa-target'&&session.mode==='current'){
   const ctx=positionAnalysisContext(session);if(!ctx?.live||!ctx.basis)return;
   syncScenarioTargetOrder(root,session.working.targets,ctx.x.position.optionType);updatePositionAnalysisResults();
  }else if(e.target.name==='pa-expiry-day-times'&&session.mode==='current'){
   const ctx=positionAnalysisContext(session);if(!ctx?.live||!ctx.basis)return;
   if(applyExpiryDayTimesInput(e.target,session.working,ctx.x.position)){markPositionAnalysisDirty(session);updatePositionAnalysisResults();}
  }else if(e.target.name==='pa-intraday-minutes'&&session.mode==='current'){
   const minutes=parseIntradayMinutes(e.target.value);if(!minutes){e.target.value=intradayMinutes(session.working.intradayMinutes).join(', ');showToast('Enter 1–6 distinct whole-minute intervals, from 1 to 1440.');return;}
   session.working.intradayMinutes=minutes;e.target.value=minutes.join(', ');markPositionAnalysisDirty(session);updatePositionAnalysisResults();
  }else if(e.target.name==='pa-date'&&session.mode==='current'){
   const ctx=positionAnalysisContext(session),v=session.working,index=Number(e.target.dataset.index);
   if(!ctx?.live||!v.dates[index])return;
   const value=e.target.value;
   if(value===v.dates[index])return;
   const issue=previewDateIssue(value,ctx.x.position.expiry,new Date(),state.customClosed||[])||(v.dates.some((d,i)=>i!==index&&d===value)?'That exit date is already selected.':'');
   if(issue){e.target.value=v.dates[index];showToast(issue);return;}
   v.dates[index]=value;v.dates.sort();markPositionAnalysisDirty(session);renderPositionAnalysis();
  }
 });
 dialog.addEventListener('click',e=>{
  const el=e.target.closest('[data-pa-action]');if(!el)return;
  if(el.dataset.paAction==='close'){if(saveWorking(positionAnalysisSession))dialog.close();else showToast('Could not save scenario');return;}
  try{positionAnalysisAction(el.dataset.paAction,el);}catch(err){showToast(err.message);const status=root.querySelector('[data-pa-status]');if(status)status.textContent=err.message;}
 });
 dialog.addEventListener('cancel',e=>{if(!saveWorking(positionAnalysisSession))e.preventDefault();});
 dialog.addEventListener('close',()=>{rememberExpirySection(root);const session=positionAnalysisSession;positionAnalysisSession=null;session?.controller?.abort();root.innerHTML='';});
}

function openPositionDetail(id){positionFilter='all';activeTab='positions';render();const item=$('positionsFull').querySelectorAll('[data-position]');for(const el of item)if(el.dataset.position===id){const details=el.querySelector('details');if(details)details.open=true;el.scrollIntoView({block:'center',behavior:'smooth'});break;}}
function renderInbox(){const pending=state.brokerInbox||[],conflicts=state.conflicts||[],archive=(state.archive||[]).filter(x=>!x.restoredAt);
 $('importInbox').innerHTML=`<div class="inbox-head"><strong>Import exceptions: ${pending.length} pending · ${conflicts.length} conflicting · ${archive.length} archived</strong><span>All retained in full JSON backup</span></div>`+
 (pending.length?`<details class="issue-details"><summary>Review ${pending.length} unreconciled IBKR row(s)</summary>${pending.slice(-50).map(x=>`<div class="issue-row"><strong>${esc(x.ticker)} ${esc(x.tradeDate)}</strong> ${esc(x.side)}: ${esc(x.reason)}<div class="history-subnote">${esc(x.raw?.Symbol||'')} / ${esc(x.raw?.['Date/Time']||'')}</div></div>`).join('')}</details>`:'')+
 (conflicts.length?`<details class="issue-details"><summary>Review ${conflicts.length} saved conflict(s)</summary>${conflicts.slice(-50).map(x=>`<div class="issue-row">${esc(x.reason||x.kind||'Import conflict')}<div class="history-subnote">${esc(x.positionId||'')}</div></div>`).join('')}</details>`:'')+
 (archive.length?`<details class="issue-details"><summary>Archived corrections (${archive.length})</summary>${archive.slice(-50).reverse().map(x=>`<div class="issue-row">${esc(x.kind||'record')} · ${esc(x.date)} · ${esc(x.label||'')} ${x.intradayUndo||x.reconciledIntoPositionId?'<small>Correction audit · backup only</small>':x.kind==='position-merge'||x.mergedIntoPositionId?'<small>Merge audit · backup only</small>':`<button class="tiny-btn" type="button" data-action="restore-archive" data-id="${esc(x.id)}">Restore</button>`}</div>`).join('')}</details>`:'');
}
function manualPnl(){const now=analytics().asOf;const body=`<p class="modal-intro">For a previously closed trade whose executions are not imported. Enter a signed <strong>NET CAD result</strong>: negative for loss, positive for profit. This is not a new position.</p><form><div class="modal-grid">${field('TRADE DATE','date','date',now,{required:'required'})}${field('REALIZED NET CAD (+/-)','pnlCad','number','',{required:'required',step:.01})}<label class="span-2"><span>LABEL / SOURCE</span><input name="note" type="text" placeholder="e.g. historical AXP runner loss" maxlength="120" required></label></div>${formEnd('Record realized result')}</form>`;
 dialog('Record prior realized P/L','HISTORICAL ADJUSTMENT',body,(d)=>{const date=requireDate(getText(d,'date'),'trade date');validateSession(date);validateAsOf(date);const pnlCad=requireRange(getText(d,'pnlCad'),-1e9,1e9,'P/L'),note=getText(d,'note');if(!note)throw new Error('Label required.');state.adjustments.push({id:uid(),accountId:account().id,date,pnlCad,note});showToast(`Saved ${money(pnlCad)} in realized CAD P/L.`);return true;});
}
function addAccount(){const body=`<p class="modal-intro">Each portfolio gets its own rolling loss and open-risk allocation. Do not treat correlated accounts as diversification.</p><form><div class="modal-grid">${field('PORTFOLIO NAME','name','text','New swing account',{required:'required',maxlength:56})}${selectField('PORTFOLIO TYPE','portfolioType',[['swing','Swing'],['0dte','0DTE / intraday']],'swing')}${field('IBKR ACCOUNT ID (OPTIONAL)','brokerAccountId','text','',{maxlength:40})}${field('MAX RISK PER TRADE (%)','perTradeRiskPct','number',1.5,{min:0,max:100,step:.1})}${field('CURRENT EQUITY CAD','equity','number',20000,{required:'required',min:0,step:.01})}${field('RISK % / WINDOW','risk','number',3,{required:'required',min:0,max:100,step:.1})}${field('STRESS %','stress','number',70,{required:'required',min:0,max:100,step:1})}</div>${formEnd('Add account')}</form>`;
 const form=dialog('New portfolio','INDEPENDENT ACCOUNT',body,(d)=>{const a=account(),name=getText(d,'name'),portfolioType=getText(d,'portfolioType')==='0dte'?'0dte':'swing',brokerAccountId=getText(d,'brokerAccountId').toUpperCase(),perTradeRiskPct=requireRange(getText(d,'perTradeRiskPct'),0,100,'Per trade risk'),equity=requireRange(getText(d,'equity'),0,1e9,'Equity'),riskPct=requireRange(getText(d,'risk'),0,100,'Risk'),stressPct=requireRange(getText(d,'stress'),0,100,'Stress');if(!name)throw new Error('Name is required.');if(brokerAccountId&&state.accounts.some(x=>x.brokerAccountId===brokerAccountId&&isIntraday(x)===(portfolioType==='0dte')))throw Error('This broker account already has a portfolio of this type.');const id=uid();state.accounts.push({id,name,portfolioType,perTradeRiskPct,intradaySessions:[],equityCad:equity,equityCheckpoints:[{id:uid(),date:onOrBeforeSession(today(),state.customClosed),createdAt:new Date().toISOString(),equityCad:equity,realizedPnlCad:0,source:'New portfolio opening equity'}],riskPct,stressPct,window:portfolioType==='0dte'?1:5,roundStep:portfolioType==='0dte'?0:25,mode:'stress',fx:a.fx,fxSource:a.fxSource,fxDate:a.fxDate,ideaCapCad:200,ideaCapMode:portfolioType==='0dte'?'pool':'fixed',brokerAccountId,buyFeePerContractUsd:ratePerContract(a,'BUY'),sellFeePerContractUsd:ratePerContract(a,'SELL')});activeAccountId=id;rememberAccount();showToast(`${name} created.`);activeTab='dashboard';return true;});
 const type=form.elements.namedItem('portfolioType');const change=()=>{const intra=type.value==='0dte';form.elements.namedItem('stress').value=intra?40:70;form.elements.namedItem('perTradeRiskPct').closest('label').hidden=!intra;};type.addEventListener('change',change);change();
}
function saveSettings(e){
 e.preventDefault();
 const f=e.currentTarget,a=account();
 if(settingsPortfolioId!==a.id||settingsEdits(f).size===0)return;
 const d=new FormData(f);
 try{
 const portfolioType=getText(d,'portfolioType')==='0dte'?'0dte':'swing';const tradePolicy=portfolioType==='0dte'?intradayPolicyPatch(getText(d,'intradayCapMode'),f.elements.namedItem('perTradeRiskPct').value):{perTradeRiskPct:a.perTradeRiskPct??1.5};const dailyGoalPct=portfolioType==='0dte'?requireRange(getText(d,'dailyGoalPct')||'0',0,100,'Daily profit goal'):0;
 if(isIntraday(a)!==(portfolioType==='0dte')&&(state.positions.some(p=>p.accountId===a.id)||a.intradaySessions?.length))throw Error('Create a new portfolio instead of changing the type of a portfolio with trading history.');
 const equityCad=requireRange(getText(d,'equityCad'),0,1e9,'Equity'),riskPct=requireRange(getText(d,'riskPct'),0,100,'Risk percentage'),window=Math.floor(requireRange(getText(d,'window'),1,30,'Window')),stressPct=requireRange(getText(d,'stressPct'),0,100,'Stress percentage'),fx=requireRange(getText(d,'fx'),.01,100,'FX');const step=requireRange(getText(d,'roundStep'),0,100,'Rounding');
 const name=getText(d,'name');if(!name)throw new Error('Account name is required.');const brokerAccountId=getText(d,'brokerAccountId').toUpperCase();if(brokerAccountId&&state.accounts.some(x=>x.id!==a.id&&x.brokerAccountId===brokerAccountId&&isIntraday(x)===(portfolioType==='0dte')))throw new Error('That IBKR account number is already mapped to another portfolio.');const buyFeePerContractUsd=requireRange(getText(d,'buyFeePerContractUsd'),0,1000,'Estimated buy fee per contract'),sellFeePerContractUsd=requireRange(getText(d,'sellFeePerContractUsd'),0,1000,'Estimated sell fee per contract');const oldFx=a.fx;
 // A plain settings save must NOT bake today's realized P/L into equity a second time.
 const before=calculateAccount(state,a.id,today());
 const equityRebased=Math.abs(equityCad-before.currentEquityCad)>0.005;
 const capValue=optional(getText(d,'ideaCapCad')),ideaCapMode=portfolioType==='0dte'||getText(d,'ideaCapMode')==='pool'?'pool':'fixed';
 if(capValue!==null&&(!Number.isFinite(capValue)||capValue<0||capValue>1e9))throw new Error('Set a valid optional per-idea cap in CAD.');
 if(ideaCapMode==='fixed'&&!(capValue>0))throw new Error('Enter a positive per-idea cap, or choose Flexible rolling pool.');
 const riskRulesChanged=Number(a.riskPct??3)!==riskPct||Number(a.perTradeRiskPct??1.5)!==tradePolicy.perTradeRiskPct;
 const snapshot=structuredClone(state);
 const editClock=portfolioType==='0dte'&&isIntraday(a)?freezeBeforeIntradayRuleEdit(state,a.id,{riskPct,...tradePolicy}):null;
 if(equityRebased){
   a.equityCheckpoints??=[];
   a.equityCheckpoints.push({id:uid(),date:before.asOf,createdAt:new Date().toISOString(),equityCad,realizedPnlCad:before.realizedAllTime,source:'Manual realized-equity reconciliation / deposit / withdrawal'});
   a.equityCad=equityCad;
   a.equityPnlAtCheckpointCad=before.realizedAllTime;
 }
 Object.assign(a,{name,portfolioType,...tradePolicy,brokerAccountId,riskPct,window:portfolioType==='0dte'?1:window,stressPct,fx,roundStep:step,mode:getText(d,'mode')==='strict'?'strict':'stress',ideaCapCad:capValue,ideaCapMode,buyFeePerContractUsd,sellFeePerContractUsd});
 if(portfolioType==='0dte')a.dailyGoalPct=dailyGoalPct;
 if(fx!==oldFx){a.fxSource='Manually entered (broker rate if supplied)';a.fxDate='';}
 if(!save()){state=snapshot;return;}
 if(editClock&&riskRulesChanged&&!editClock.marketOpen)asOfOverride=null;
 settingsBaseline.clear();
 render();
 const effective=isIntraday(a)?intradayPlanningMetrics(state,a.id):null;
 const deferred=effective&&intradayRiskPolicy(a,effective.session).pending;
 const label=deferred?'Settings saved. Risk limits take effect '+fmtDate(editClock?.nextSession||nextSession(today(),state.customClosed),true)+'.':equityRebased?'Settings saved. Equity checkpoint updated.':'Settings saved.';
 if(isIntraday(a))confirmRiskCloudSave(label,a.id,x=>Number(x.riskPct)===riskPct&&Number(x.perTradeRiskPct)===tradePolicy.perTradeRiskPct);
 else showToast(label);
 }catch(err){showToast(err.message);}
}
async function refreshFx(){const btn=document.querySelector('[data-action="refresh-fx"]');btn.disabled=true;btn.textContent='Checking reference rate...';
 try{let response=await fetch('/api/fx',{cache:'no-store'});if(!response.ok)throw new Error('Vercel rate endpoint not available');const data=await response.json();const value=Number(data.rate);if(!Number.isFinite(value)||value<=0)throw new Error('Invalid rate');const a=account();a.fx=value;a.fxSource=data.source+' (reference, not broker execution)';a.fxDate=data.date;save();render();showToast(`Bank of Canada daily average: ${value.toFixed(4)} CAD / USD.`);
 }catch(err){showToast('Rate unavailable. Enter your broker FX manually in Rules & data.');}finally{btn.disabled=false;btn.textContent='Get Bank of Canada rate';}
}
function download(name,data,mime='application/json'){const blob=new Blob([data],{type:mime});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);}
function exportTrade(positionId){
 const p=findPosition(positionId);
 const handoff=buildSingleTradeHandoff(state,p.id);
 download(singleTradeExportFilename(handoff),JSON.stringify(handoff,null,2));
 showToast(`Exported ${p.ticker} only for GPT review. This is NOT a complete backup.`);
}
function exportBackup(){
 state.lastBackupAt=new Date().toISOString();state.lastBackupRevision=state.revision;
 const backup=backupSnapshot(state);
 download(`swing-risk-desk-COMPLETE-${today()}.json`,JSON.stringify(backup,null,2));
 writeLocalWithoutRevision();
 showToast('Complete backup / ChatGPT handoff download started. Save the file to Google Drive.');
}
function csvEsc(value){const s=String(value??'');return /[",\n\r]/.test(s)?`"${s.replaceAll('"','""')}"`:s;}
const CSV_COLUMNS=['account_id','position_id','external_id','idea_id','ticker','option_type','strike','expiry','sector','action','date','time','contracts','price_usd','fee_usd','fx_usdcad','stress_pct','underlying_invalidation','stop_premium_usd','notes','transaction_id','broker_pnl_cad','planned_loss_pct'];
function exportCsv(template=false){const rows=[CSV_COLUMNS];if(!template){for(const p of state.positions){const tx=[...p.fills.map(x=>({...x,action:'BUY'})),...p.exits.map(x=>({...x,action:'SELL'}))];for(const t of tx)rows.push([p.accountId,p.id,p.externalId||'',p.ideaId,p.ticker,p.optionType,p.strike,p.expiry,p.sector||'',t.action,t.date,t.time||'',t.qty,t.price??'',t.fee||0,t.fx||'',p.stressPct??'',p.underlyingInvalidation||'',p.stopPremiumUsd??'',p.notes||'',t.id,t.brokerPnlCad??'',p.plannedLossPct??'']);}}
 download(template?'swing-risk-import-template.csv':`swing-risk-transactions-${today()}.csv`,rows.map(r=>r.map(csvEsc).join(',')).join('\r\n'),'text/csv;charset=utf-8');showToast(template?'CSV import template downloaded.':'Transactions CSV downloaded.');}
function parseCSV(content){const rows=[],row=[];let cell='',quote=false;const str=content.replace(/^\uFEFF/,'');for(let i=0;i<str.length;i++){const c=str[i];if(quote){if(c==='"'&&str[i+1]==='"'){cell+='"';i++;}else if(c==='"'){quote=false;}else cell+=c;}else{if(c==='"'){quote=true;}else if(c===','){row.push(cell);cell='';}else if(c==='\n'){row.push(cell.replace(/\r$/,''));if(row.some(v=>v.trim()))rows.push([...row]);row.length=0;cell='';}else cell+=c;}}if(quote)throw new Error('Unclosed quote in CSV file.');row.push(cell.replace(/\r$/,''));if(row.some(v=>v.trim()))rows.push(row);return rows;}
function mergeCSV(textData){const csv=parseCSV(textData);if(csv.length<2)throw new Error('CSV has no transactions.');const cols=csv[0].map(x=>x.trim().toLowerCase());for(const col of ['ticker','action','date','contracts','price_usd'])if(!cols.includes(col))throw new Error(`CSV missing ${col} column.`);
 const clone=structuredClone(state);let added=0,skipped=0;for(const raw of csv.slice(1)){const r=Object.fromEntries(cols.map((x,i)=>[x,raw[i]??'']));const accountId=r.account_id||activeAccountId;const a=clone.accounts.find(x=>x.id===accountId||x.name===accountId);if(!a)throw new Error(`Unknown account '${accountId}'. Create it first.`);
 const ticker=(r.ticker||'').toUpperCase().trim();const action=(r.action||'').toUpperCase().trim();if(!['BUY','SELL'].includes(action)||!ticker)throw new Error('Every row needs a ticker and BUY or SELL.');
 requireDate(r.date,'CSV execution date');if(!isSession(r.date,clone.customClosed||[]))throw new Error(`${r.date} is not a session.`);
 const qty=Math.floor(requireRange(r.contracts,1,99999,'CSV contracts'));const price=r.price_usd===''&&r.broker_pnl_cad!==''?null:requireRange(r.price_usd,0,100000,'CSV price');const fee=requireRange(r.fee_usd||'0',0,1e5,'CSV fees'),fx=requireRange(r.fx_usdcad||String(a.fx),.01,100,'CSV FX');
 let p=clone.positions.find(x=>(r.position_id&&x.id===r.position_id)||(r.external_id&&x.externalId===r.external_id));
 if(!p){if(action==='SELL')throw new Error(`No existing purchase found for ${ticker} SELL. Import the BUY rows first.`);if(!r.expiry||!r.strike)throw new Error(`New ${ticker} positions need expiry and strike.`);p={id:r.position_id||uid(),accountId:a.id,externalId:r.external_id||'',source:'Imported CSV journal',ideaId:r.idea_id||`${ticker}-${r.date}`,ticker,optionType:r.option_type||'Call',strike:num(r.strike),expiry:r.expiry,sector:r.sector||'',stressPct:optional(r.stress_pct),underlyingInvalidation:r.underlying_invalidation||'',stopPremiumUsd:optional(r.stop_premium_usd),plannedLossPct:r.planned_loss_pct===undefined||r.planned_loss_pct===''?null:requireRange(r.planned_loss_pct,0,100,'CSV planned loss %'),fixedReserveCad:null,notes:r.notes||'',fills:[],exits:[]};clone.positions.push(p);}
 if(p.accountId!==a.id||p.ticker!==ticker)throw new Error(`Conflicting account/ticker for ${ticker}.`);
 const list=action==='BUY'?p.fills:p.exits;
 const id=r.transaction_id||`journal-${[p.id,action,r.date,r.time||'',qty,price??'',fee,fx].join('-')}`;
 if([...p.fills,...p.exits].some(t=>t.id===id)){skipped++;continue;}
 const tx={id,date:r.date,time:r.time|| (action==='BUY'?'00:00':'23:59'),qty,price,fee,fx};if(action==='SELL'){tx.brokerPnlCad=optional(r.broker_pnl_cad);const avail=calculatePosition(p,a,r.date).qty;if(qty>avail)throw new Error(`CSV oversells ${ticker}: ${qty} vs ${avail}.`);}
 list.push(tx);added++;
 }
 for(const pos of clone.positions){const a=clone.accounts.find(x=>x.id===pos.accountId);if(calculatePosition(pos,a,'9999-12-31').issues.length)throw new Error(`Imported ${pos.ticker} has an exit before the contracts were owned.`);}
 state=normalize(clone);save();render();showToast(`Imported ${added} transactions; skipped ${skipped} duplicate IDs.`);
}
function importPreviewReport(report){
 if(report.fileType==='ibkr')return `<div class="import-kpis"><div><strong>${report.added}</strong><span>New executions</span></div><div><strong>${report.duplicates}</strong><span>Already logged</span></div><div><strong>${report.sourceLinked}</strong><span>Existing fills linked</span></div><div><strong>${report.pending}</strong><span>Needs review</span></div></div><p class="help-line">${report.updatedPositions??0} existing position(s) updated with new executions; ${report.newPositions} truly new position(s); ${report.newAccounts} new broker portfolio(s). Exact re-imports are not duplicated. IBKR doesn't supply your trading rationale, TP targets, underlying invalidation or exact CAD FX. Fill those in separately.</p>`+
 (report.issueList.length?`<details class="issue-details"><summary>Review ${report.issueList.length} import issue(s)</summary>${report.issueList.slice(0,24).map(x=>`<p>${esc(x)}</p>`).join('')}</details>`:'')+
 (report.ambiguous?'<p class="neg">Warning: identical broker rows have no execution ID; indistinguishable fills require manual verification.</p>':'');
 return `<div class="import-kpis"><div><strong>${report.newPositions}</strong><span>New positions</span></div><div><strong>${report.newTransactions}</strong><span>New fills/exits</span></div><div><strong>${report.newNotes}</strong><span>New journal notes</span></div><div><strong>${report.conflicts}</strong><span>Conflicts preserved</span></div></div><p class="help-line">${report.duplicates} already logged item(s), ${report.planChanges} new plan field(s), ${report.importInbox} pending broker row(s). Existing nonempty plans and account settings are not silently overwritten during a merge; alternatives go to the conflict timeline.</p>`;
}
function previewIBKR(raw,filename){
 if(isIntraday(account()))return previewIntradayIBKR(raw,filename);
 const parsed=parseIbkrTrades(raw);
 const brokerAccounts=[...new Set(parsed.trades.map(t=>t.account))];
 const unmapped=brokerAccounts.filter(id=>!state.accounts.some(a=>!isIntraday(a)&&a.brokerAccountId===id));
 const available=state.accounts.filter(a=>!isIntraday(a)&&!a.brokerAccountId);
 const mappingFields=brokerAccounts.map((brokerId)=>{
  const linked=state.accounts.find(a=>!isIntraday(a)&&a.brokerAccountId===brokerId);
  if(linked)return `<div class="import-account-linked"><strong>IBKR ${esc(brokerId)}</strong><span>→ ${esc(linked.name)} (already linked)</span></div>`;
  const i=unmapped.indexOf(brokerId);
  const opts=[['',`Choose a portfolio…`],['__new__',`Create a separate IBKR portfolio (equity starts at $0)`],...available.map(a=>[a.id,`${a.name} (existing portfolio)`])];
  return `<label class="import-choice"><span>IBKR ACCOUNT ${esc(brokerId)}: IMPORT INTO</span><select required name="broker-map-${i}">${opts.map(([v,n])=>`<option value="${esc(v)}">${esc(n)}</option>`).join('')}</select></label>`;
 }).join('');
 function selectMap(form){const mapping={};unmapped.forEach((brokerId,i)=>{const value=form?.elements.namedItem(`broker-map-${i}`)?.value||'';if(!value)throw new Error(`Choose a portfolio for IBKR account ${brokerId}.`);if(value!=='__new__'){if(Object.values(mapping).includes(value))throw new Error('One app portfolio cannot be mapped to two IBKR accounts.');mapping[brokerId]=value;}});return mapping;}
 let result=importIbkrTrades(state,raw,{filename,includeSameDayExpiry:false,accountMap:{}});
 const body=`<p class="modal-intro">Recognized <strong>${esc(filename)}</strong> as an IBKR trade export. Check the destination portfolio for every broker account. Purchases for a uniquely matching open contract are added to its existing position, not a second position. Broker times are ET only if configured as such in the export.</p><form>
 ${mappingFields?`<div class="import-mappings"><strong>Choose or verify the destination portfolio</strong><p class="help-line">Existing mappings are shown below. For a new broker account you must choose an existing portfolio or deliberately create a separate one. Multiple active ideas in the same contract go to review rather than being guessed.</p>${mappingFields}</div>`:''}
 <label class="import-choice import-toggle"><input type="checkbox" name="includeSameDayExpiry"><span>Include NEW same-day-expiry / 0DTE buys in this <strong>swing</strong> risk budget (off by default)</span></label><div id="ibkrPreviewBody">${importPreviewReport(result.report)}</div>${formEnd('Apply safe reconciliation')}</form>`;
 const f=dialog('Reconcile IBKR executions','BROKER IMPORT / NO HINDSIGHT',body,()=>{
  // Never apply the baseline preview until the user explicitly chooses each new account destination.
  const mapping=selectMap(f);
  result=importIbkrTrades(state,raw,{filename,includeSameDayExpiry:!!f.elements.namedItem('includeSameDayExpiry')?.checked,accountMap:mapping});
  state=result.next;showToast(`IBKR: ${result.report.added} new, ${result.report.duplicates} duplicates, ${result.report.pending} pending.`);return true;
 });
 const refresh=()=>{try{
   if(unmapped.some((brokerId,i)=>!f.elements.namedItem(`broker-map-${i}`)?.value)){
     $('ibkrPreviewBody').innerHTML='<div class="modal-summary">Choose the destination portfolio above to preview which existing positions and new fills will be updated.</div>';return;
   }
   result=importIbkrTrades(state,raw,{filename,includeSameDayExpiry:!!f.elements.namedItem('includeSameDayExpiry')?.checked,accountMap:selectMap(f)});
   $('ibkrPreviewBody').innerHTML=importPreviewReport(result.report);
   const error=f.querySelector('.modal-error');if(error)error.textContent='';
  }catch(e){const error=f.querySelector('.modal-error');if(error)error.textContent=e.message;}};
 f.querySelectorAll('select[name^="broker-map-"], input[name="includeSameDayExpiry"]').forEach(el=>el.addEventListener('change',refresh));
 refresh();
}
function previewJSON(data,filename){
 if(data?.schema===TRADE_HANDOFF_SCHEMA)throw new Error('This is a one-position GPT review export, not a complete app backup. Use the COMPLETE JSON backup to restore or merge your account records.');
 let result,mode='merge';
 const journal=data.schema==='swing-risk-desk-journal-v1';
 if(journal)result=mergeFullBackup(state,data,{fallbackAccountId:activeAccountId,journalOnly:true});
 else if(['swing-risk-desk-v1','swing-risk-desk-v2'].includes(data.schema))result=mergeFullBackup(state,data,{fallbackAccountId:activeAccountId});
 else throw new Error('Unsupported JSON format. Import a complete Swing Risk Desk backup or swing-risk-desk-journal-v1.');
 const empty=state.positions.length===0&&state.adjustments.length===0&&state.brokerInbox.length===0;
 const option=journal?'':`<label class="import-choice"><span>IMPORT MODE</span><select name="mode"><option value="merge" ${empty?'':'selected'}>Safely merge (keep current account rules)</option><option value="replace" ${empty?'selected':''}>Full restore (replace this browser's records and settings)</option></select></label>`;
 const body=`<p class="modal-intro">${journal?'Journal handoff':'Complete backup'}: <strong>${esc(filename)}</strong>. Safe merge deduplicates matching transactions and dated notes. <strong>Full restore replaces this browser's data</strong>; it is for recovering a known complete snapshot.</p>${importPreviewReport(result.report)}<form>${option}<div class="modal-summary">Nothing is sent to the server. This import does not modify the canonical DK master. Saving another backup afterward lets you hand new journal notes back to ChatGPT.</div>${formEnd(journal?'Merge journal update':'Import selected mode')}</form>`;
 dialog('Preview your data import','SAFE RECONCILIATION',body,d=>{
  mode=journal?'merge':getText(d,'mode');
  if(mode==='replace'){
    if(!confirm('FULL RESTORE replaces every account, position, note, and settings value currently in this browser. A safety backup of your current state will download first. Continue?'))return false;
    download(`swing-risk-desk-PRE-RESTORE-${today()}.json`,JSON.stringify(backupSnapshot(state),null,2));
    state=normalize(data);activeAccountId=preferredAccountId();rememberAccount();
  }else state=result.next;
  showToast(mode==='replace'?'Full backup restored. Save the recovery file securely.':`Merged ${result.report.newTransactions} trades and ${result.report.newNotes} notes.`);return true;
 });
}
async function importFile(file){
 if(!file)return;const raw=await file.text();if(raw.length>20e6)throw new Error('Maximum import size is 20MB.');
 if(file.name.toLowerCase().endsWith('.csv')){
  if(isIbkrCsv(raw))return previewIBKR(raw,file.name);
  return mergeCSV(raw);
 }
 const data=JSON.parse(raw);return previewJSON(data,file.name);
}
function mergePositions(id){
 const target=findPosition(id),m=analytics();
 if(m.asOf!==onOrBeforeSession(today(),state.customClosed||[]))return showToast('Return to Today before merging positions.');
 const candidates=openContractMatches(target,m.positions,m.account.id).filter(x=>x.position.id!==id);
 if(!candidates.length)return showToast('No matching open positions to merge.');
 const body=`<p class="modal-intro">Keep <strong>${esc(target.ticker)} · ${esc(target.ideaId||target.id)}</strong> as the primary position. Only merge records of the same continuous trade. Its plan stays active; source plans, notes and all executions stay in the audit trail.</p><form><div class="modal-grid">${candidates.map(x=>`<label class="span-2"><span><input type="checkbox" name="sourceId" value="${esc(x.position.id)}" checked style="width:auto;min-height:0"> ${esc(x.position.ideaId||x.position.id)} · ${x.metrics.qty} open · avg ${x.metrics.averageEntryUsd===null?'—':usdWithCad(x.metrics.averageEntryUsd,m.account.fx)} · reserve ${cad(x.metrics.reserveCad)}</span></label>`).join('')}</div><div id="mergePreview" class="modal-summary"></div><label style="display:block;margin:12px 0"><input type="checkbox" name="confirmed" required style="width:auto;min-height:0"> These are the same continuous trade. I accept the previewed recalculation of risk and cost basis.</label>${formEnd('Merge selected positions')}</form>`;
 const f=dialog('Merge matching open positions','LEDGER CORRECTION',body);
 const preview=()=>{
  try{
   const d=new FormData(f),plan=planOpenPositionMerge(state,m.account.id,id,d.getAll('sourceId'),asOf()),z=plan.metrics;
   $('mergePreview').innerHTML=`<strong>${plan.sourceCount} positions → 1 · ${z.qty} open · avg ${z.averageEntryUsd===null?'—':usdWithCad(z.averageEntryUsd,m.account.fx)}</strong><span>Entry cost ${usd(z.totalEntryDebitUsd)} · open reserve ${cad(plan.oldReserveCad)} → ${cad(z.reserveCad)} · stress ${z.stressPct}% · rolling losses ${cad(plan.before.realizedLossCad)} → ${cad(plan.after.realizedLossCad)} · available ${cad(plan.before.availableCad)} → ${cad(plan.after.availableCad)} · account realized P/L ${cad(plan.before.realizedAllTime)} → ${cad(plan.after.realizedAllTime)}. ${plan.recalculatedExits?plan.recalculatedExits+' existing exit basis/P&L calculation(s) change; verified broker P&L overrides remain intact.':'Existing exit basis/P&L unchanged.'}</span>`;
   f.querySelector('[type="submit"]').disabled=false;return plan;
  }catch(err){$('mergePreview').textContent=err.message;f.querySelector('[type="submit"]').disabled=true;return null;}
 };
 f.addEventListener('change',preview);
 f.addEventListener('submit',e=>{e.preventDefault();try{
  if(account().id!==m.account.id||analytics().asOf!==onOrBeforeSession(today(),state.customClosed||[]))throw Error('Portfolio or date changed; reopen merge.');
  const plan=preview();if(!plan||!new FormData(f).has('confirmed'))return;
  if(!confirm(`Merge ${plan.sourceCount} open records into one? Available risk changes from ${cad(plan.before.availableCad)} to ${cad(plan.after.availableCad)}. ${plan.recalculatedExits?plan.recalculatedExits+' exit calculation(s) change. ':''}A pre-merge backup will download first. Source records cannot be restored individually without double counting.`))return;
  download(`swing-risk-desk-BEFORE-POSITION-MERGE-${today()}.json`,JSON.stringify(backupSnapshot(state),null,2));
  const previous=state;state=plan.next;
  discardIntradayRedo(state,id,'Position merge');
  for(const ar of state.archive.filter(x=>x.mergedIntoPositionId===id))discardIntradayRedo(state,ar.record?.id||ar.positionId,'Position merge');
  if(!save()){state=previous;render();throw Error('Could not save merged ledger; original records retained.');}
  $('editorDialog').close();render();showToast(`Merged ${plan.sourceCount} records into one position. Pre-merge backup initiated.`);
 }catch(err){showToast(err.message);const error=f.querySelector('.modal-error');if(error)error.textContent=err.message;}});
 preview();
}
function archiveRecord(kind,label,record,positionId=''){
 state.archive??=[];
 state.archive.push({id:uid(),kind,label,positionId,date:new Date().toISOString(),record:structuredClone(record)});
}
function restoreArchive(id){const item=(state.archive||[]).find(x=>x.id===id);if(item?.kind==='position'&&isMarketLinked(item.record))return showToast('Linked records require the dedicated resubmit workflow.');if(!item)return showToast('Archived item was not found.');if(item.restoredAt)return showToast('This record was already restored.');if(item.intradayUndo)return showToast('Use the position’s Undo / Redo controls; archived corrections remain for audit.');if(item.kind==='position-merge'||item.mergedIntoPositionId||item.reconciledIntoPositionId)return showToast('Merged originals are retained for audit. Restoring one would duplicate fills; use the pre-merge backup or reconcile manually.');const snapshot=structuredClone(state);
 try{
  if(item.kind==='journal-entry'||item.kind==='plan-revision'){
    const p=state.positions.find(x=>x.id===item.positionId);if(!p)throw new Error('Restore the parent position first.');
    const collection=item.kind==='journal-entry'?'journalEntries':'planHistory';
    if(!p[collection].some(x=>x.id===item.record.id))p[collection].push(structuredClone(item.record));
    // The historical archive event is retained with a restoration marker, so a later
    // backup/cloud merge cannot revive the stale deletion and hide the restored note.
    item.restoredAt=new Date().toISOString();
    save();render();showToast('Timeline entry restored. Earlier archive action remains in backup.');return;
  }
  if(item.kind==='position'){
    if(state.positions.some(x=>x.id===item.record.id))throw new Error('Position ID already active; review duplicate before restoring.');
    state.positions.push(structuredClone(item.record));
  }else if(item.kind==='transaction'){
    const p=state.positions.find(x=>x.id===item.positionId);if(!p)throw new Error('Restore the original position first.');
    const key=item.record.side==='SELL'?'exits':'fills';
    if([...p.fills,...p.exits].some(x=>x.id===item.record.tx.id))throw new Error('Transaction already active.');
    discardIntradayRedo(state,p.id,'Archived execution restored');p[key].push(structuredClone(item.record.tx));
  }else if(item.kind==='adjustment')state.adjustments.push(structuredClone(item.record));
  for(const p of state.positions){const a=state.accounts.find(x=>x.id===p.accountId);if(calculatePosition(p,a,'9999-12-31').issues.length)throw new Error(`Restoring ${p.ticker} would cause an impossible execution sequence.`);}
  item.restoredAt=new Date().toISOString();save();render();showToast('Archived record restored. Restoration kept in cloud history.');
 }catch(err){state=snapshot;showToast(err.message);}
}
function editManualFill(positionId,fillId,side){
 const p=findPosition(positionId),a=account();
 const selling=side==='SELL',key=selling?'exits':'fills',label=selling?'sell':'buy';
 if(isIntraday(a)||isMarketLinked(p)||hasVerifiedExecution(p))throw Error('Use brokerage reconciliation for verified or linked entries.');
 const fill=p[key].find(t=>t.id===fillId);
 if(!fill)throw Error('Execution is no longer available.');
 const original=structuredClone(fill);
 const body=`<p class="modal-intro">Correct this recorded ${label}. Saving recalculates the position’s cost basis, remaining quantity, reserved risk and any affected exit P&amp;L.${selling&&fill.brokerPnlCad!=null?' Clear the broker net P&amp;L override to calculate P&amp;L from the corrected execution.':''}</p><form><div class="modal-grid">
 ${field('CONTRACTS','qty','number',fill.qty,{required:'required',min:1,step:1})}
 ${field('PRICE / SHARE USD','price','number',fill.price,{required:'required',min:0,step:.0001})}
 ${field('TOTAL FEES USD','fee','number',fill.fee||0,{required:'required',min:0,step:.0001})}
 ${field('USD / CAD AT EXECUTION','fx','number',fill.fx||a.fx,{required:'required',min:.01,step:.0001})}
 ${field('DATE','date','date',fill.date,{required:'required'})}
 ${field('TIME ET','time','time',fill.timeUnverified?'':fill.time||'',{step:1})}
 ${selling?field('BROKER NET P&L OVERRIDE CAD / OPTIONAL','brokerPnlCad','number',fill.brokerPnlCad??'',{step:.01}):''}
 </div>${formEnd('Save '+label+' correction')}</form>`;
 dialog(`Edit ${label} · ${p.ticker}`,'FILL CORRECTION',body,d=>{
  const live=findPosition(positionId),index=live[key].findIndex(t=>t.id===fillId);
  if(account().id!==a.id)throw Error('Portfolio changed. Reopen the correction.');
  if(isIntraday(account())||isMarketLinked(live)||hasVerifiedExecution(live))throw Error('Use brokerage reconciliation for verified or linked entries.');
  if(JSON.stringify(live[key][index])!==JSON.stringify(original))throw Error('This execution changed. Reopen the correction.');
  const qty=requireRange(getText(d,'qty'),1,99999,'Contracts');
  if(!Number.isInteger(qty))throw Error('Contracts must be a whole number.');
  const price=requireRange(getText(d,'price'),0,100000,'Premium'),fee=requireRange(getText(d,'fee'),0,100000,'Fees');
  const fx=requireRange(getText(d,'fx'),.01,100,'FX'),date=requireDate(getText(d,'date'),'execution date');
  const enteredTime=getText(d,'time'),time=enteredTime||(original.timeUnverified||!original.time?original.time||'':'23:59');
  if(date!==original.date){validateSession(date);validateAsOf(date);if(live.expiry&&date>live.expiry)throw Error('An execution cannot be moved after expiration.');}
  const corrected={...original,qty,price,fee,fx,date,time,...(selling?{brokerPnlCad:optional(getText(d,'brokerPnlCad'))}:{}),timeUnverified:!enteredTime,feeEstimated:fee===Number(original.fee||0)&&original.feeEstimated};
  const fields=['qty','price','fee','fx','date','time','timeUnverified',...(selling?['brokerPnlCad']:[])];
  const changes=fields.filter(key=>String(original[key]??'')!==String(corrected[key]??''));
  if(!changes.length)return true;
  const candidate={...live,[key]:live[key].map((entry,i)=>i===index?corrected:entry)};
  if(calculatePosition(candidate,account(),'9999-12-31').issues.length)throw Error('This correction would leave an exit without enough contracts at the time of the sale.');
  makeJournalEntry(live,{date:today(),kind:selling?'Sell fill correction':'Buy fill correction',source:`App correction for ${fillId}`,text:changes.map(key=>`${key}: ${original[key]??'(blank)'} → ${corrected[key]??'(blank)'}`).join('\n')});
  live[key][index]=corrected;
  showToast(selling?'Sell execution corrected.':'Buy entry corrected.');
  return true;
 });
}
function deleteTransaction(posId,txId,side){const p=findPosition(posId);const key=side==='BUY'?'fills':'exits';const tx=p[key].find(t=>t.id===txId);if(!tx)return showToast('Transaction not found.');
 if(isMarketLinked(p)||hasVerifiedExecution(p))throw Error('Verified or linked executions cannot be archived to change financial risk. Use reconciliation.');
 if(!confirm(`Remove ${side} ${tx.qty} ${p.ticker} on ${tx.date}? This recalculates risk and P/L. The execution will be archived and can be restored from Rules & data or backup.`))return;
 const clone=structuredClone(p);clone[key]=clone[key].filter(x=>x.id!==txId);const probe=calculatePosition(clone,account(),'9999-12-31');if(probe.issues.length){showToast('Removal would leave a sale without enough acquired contracts. Remove the dependent exits first.');return;}
 discardIntradayRedo(state,p.id,'Execution removed through corrections');archiveRecord('transaction',`${p.ticker} ${side} ${tx.date}`,{side,tx},p.id);p[key]=p[key].filter(x=>x.id!==txId);save();render();showToast('Transaction archived. It remains in backup/recovery.');
}
function archiveTimeline(positionId,kind,eventId){
 const p=findPosition(positionId),field=kind==='journal-entry'?'journalEntries':kind==='plan-revision'?'planHistory':null;
 if(!field)throw new Error('Unknown timeline record type.');
 const event=(p[field]||[]).find(x=>x.id===eventId);
 if(!event)throw new Error('Timeline record was not found.');
 if(!confirm(`Remove this ${kind==='journal-entry'?'journal note':'plan revision'} from the visible timeline? It will stay in Archived corrections and the full JSON backup, and can be restored. Current plan values and trade P/L will NOT change.`))return;
 archiveRecord(kind,`${p.ticker}: ${kind==='journal-entry'?(event.kind||'Journal note'):'Plan revision'} · ${event.date||''}`,event,p.id);
 p[field]=p[field].filter(x=>x.id!==eventId);
 save();render();showToast('Timeline entry archived. Restore via Rules & data → Archived corrections.');
}
function runAction(action,el){try{const id=el.dataset.id;switch(action){
 case 'toggle-position-card':{
  const card=el.closest('.position-card'),expanded=card.classList.toggle('is-collapsed')===false;
  if(expanded)expandedPositionCards.add(id);else expandedPositionCards.delete(id);
  el.setAttribute('aria-expanded',String(expanded));
  el.setAttribute('aria-label',`${expanded?'Collapse':'Expand'} ${card.querySelector('.pos-ticker').textContent} position`);
  el.textContent=expanded?'−':'+';
  break;
 }
 case 'add-position':addPosition();break;
 case 'lock-intraday-risk':lockCurrentIntradayRisk();break;
 case 'intraday-undo':handleIntradayHistory(id,'undo');break;
 case 'intraday-redo':handleIntradayHistory(id,'redo');break;
 case 'close-position':closePosition(id);break;
 case 'edit-buy-fill':editManualFill(id,el.dataset.tx,'BUY');break;
 case 'edit-sell-fill':editManualFill(id,el.dataset.tx,'SELL');break;
 case 'edit-position':editPosition(id);break;
 case 'analyze-position':openPositionAnalysis(id);break;
 case 'edit-planned-loss':editPlannedLoss(id);break;
 case 'add-note':addNote(id);break;
 case 'archive-timeline':archiveTimeline(id,el.dataset.eventType,el.dataset.eventId);break;
 case 'edit-exit':editExit(id,el.dataset.tx);break;
 case 'view-position':openPositionDetail(id);break;
 case 'add-fill':addFill(id);break;
 case 'merge-positions':mergePositions(id);break;
 case 'filter-exposure':{
  const m=analytics();if(!id||exposureSelection.get(m.account.id)===id)exposureSelection.delete(m.account.id);else exposureSelection.set(m.account.id,id);renderDashboardExposure(m,m);break;
 }
 case 'refresh-portfolio':{
  const m=analytics();
  for(const {position,metrics} of m.positions)enqueuePositionQuote(currentPositionQuoteSymbol(position,metrics,m),true);
  updatePositionQuoteCells();pumpPositionQuotes();break;
 }
 case 'refresh-position-quote':void refreshPositionQuote(id);break;
 case 'close-recorded-idea':$('editorDialog').close();dropPlannerIdea(el.dataset.planId);break;
 case 'manual-pnl':manualPnl();break;
 case 'add-account':addAccount();break;
 case 'close-dialog':$('editorDialog').close();break;
 case 'today':asOfOverride=null;render();break;
 case 'view-completed-intraday':{const clock=intradayRiskClock(Date.now(),state.customClosed);if(isIntraday(account())&&clock.session&&clock.planningDay!==clock.day){asOfOverride=clock.day;render();}break;}
 case 'plan-to-position':beginPlannedPosition(el.dataset.planId);break;
 case 'add-plan-idea':{const ideas=plannerIdeas();if(ideas.length>=MAX_PLAN_IDEAS){showToast(`Maximum ${MAX_PLAN_IDEAS} draft ideas.`);break;}const idea=defaultPlanIdea(uid(),account().stressPct,false);idea.modifiedAt=new Date().toISOString();ideas.push(idea);expandedPlanId=idea.id;selectedPreviewId=null;persistPlannerDrafts();renderPlanner(analytics());[...document.querySelectorAll('.draft-idea')].find(x=>x.dataset.draftId===idea.id)?.querySelector('[name="ticker"]')?.focus();break;}
 case 'remove-plan-idea':{
  const id=el.dataset.planId,accountId=account().id,idea=plannerIdeas().find(i=>i.id===id);
  if(idea)confirmIdeaDeletion('Delete active idea?',idea,'This removes the active draft and its scenario.'+(activeBidPremium(idea)!==null?' It also removes the bid marker. Review your broker order separately.':'')+' Saved ideas, recorded trades and open positions are not affected.',()=>{if(account().id===accountId)dropPlannerIdea(id);});
  break;
 }
 case 'open-saved-ideas':openSavedIdeas();break;
 case 'park-plan-idea':saveIdeaForLater(el.dataset.planId);break;
 case 'park-recorded-idea':saveIdeaForLater(el.dataset.planId,true);break;
 case 'restore-saved-idea':restoreSavedIdea(el.dataset.planId,el.dataset.accountId);break;
 case 'delete-saved-idea':removeSavedIdea(el.dataset.planId,el.dataset.accountId);break;
 case 'focus-cap-policy':{const select=$('plannerCapMode');select?.scrollIntoView?.({block:'center',behavior:'smooth'});select?.focus?.();break;}
 case 'open-cap-settings':{switchTab('settings');$('settingsForm')?.elements?.namedItem?.('ideaCapCad')?.focus?.();break;}
 case 'jump-to-cap-idea':{
  expandedPlanId=el.dataset.planId;
  if(selectedPreviewId&&selectedPreviewId!==expandedPlanId){selectedPreviewId=null;}
  renderPlanner(analytics());
  [...document.querySelectorAll('.draft-idea')].find(x=>x.dataset.draftId===expandedPlanId)?.scrollIntoView?.({block:'center',behavior:'smooth'});
  break;
 }
 case 'copy-planner-idea':copySinglePlannerIdea(el.dataset.planId);break;
 case 'toggle-idea-bid':{
  const idea=plannerIdeas().find(i=>i.id===el.dataset.planId);
  if(!idea||expandedPlanId!==idea.id)break;
  const previous=idea.activeBid,clearing=idea.expiry>=today()&&activeBidPremium(idea)!==null;
  if(clearing)delete idea.activeBid;
  else{
   const contractKey=draftContractKey(idea),premium=Number(idea.price);
   if(!contractKey||idea.expiry<today()||!Number.isFinite(premium)||premium<0.01){
    showToast('Select a current contract and enter a valid Buy Premium first.');break;
   }
   const quantity=Number(idea.qty);
   if(!Number.isSafeInteger(quantity)||quantity<1){
    showToast('Enter the bid quantity in Additional Qty first.');break;
   }
   idea.activeBid={contractKey,premium,quantity};
  }
  persistPlannerDrafts();
  if(!plannerStorageHealthy){
   if(previous)idea.activeBid=previous;else delete idea.activeBid;
   showToast('Could not save your bid status in this browser.');break;
  }
  const group=el.closest('.draft-contract-group');
  group.innerHTML=bidContractMarkup(idea,true);
  group.querySelector('button').focus({preventScroll:true});
  renderPortfolioOptions(account().id);
  updatePlannerMetrics(analytics());
  break;
 }
 case 'toggle-plan-details':{
   const id=el.dataset.planId;
   if(plannerTogglePress)releasePlannerTogglePress(false);
   // An incoming board update may have removed this idea during the press.
   if(!plannerIdeas().some(idea=>idea.id===id)){renderPlanner(analytics());break;}
   if(selectedPreviewId===id&&optionPanelMode==='analyze'){closeIdeaAnalysis();break;}
   const closing=expandedPlanId===id||selectedPreviewId===id;
   expandedPlanId=closing?null:id;
   if(selectedPreviewId){selectedPreviewId=null;chainFetchToken++;quoteRefreshMessage='';}
   renderPlanner(analytics());
   if(expandedPlanId){const idea=plannerIdeas().find(i=>i.id===expandedPlanId);if(idea){
    queueListedExpirations(idea,true);
    if(canRefreshDraftQuote(idea)&&!idea.priceManual&&idea.premiumDriver!=='price'&&!freshQuickMidpoint(draftContract(idea),idea,new Date(),state.customClosed||[]))
     void refreshDraftPremium(idea,{verifyContract:false});
   }}
   [...document.querySelectorAll('.draft-toggle')].find(x=>x.dataset.planId===id)?.focus?.({preventScroll:true});
   break;
  }
  case 'collapse-plan-ideas':expandedPlanId=null;if(selectedPreviewId){selectedPreviewId=null;chainFetchToken++;quoteRefreshMessage='';}renderPlanner(analytics());break;
 case 'refresh-listed-expirations':{const idea=plannerIdeas().find(x=>x.id===el.dataset.planId);el.blur();if(idea)void ensureListedExpirations(idea,true);break;}
 case 'enter-manual-expiry':{manualExpiryIds.add(el.dataset.planId);el.blur();const idea=plannerIdeas().find(x=>x.id===el.dataset.planId);if(idea){updateListingCard(idea);const card=[...document.querySelectorAll('[data-draft-id]')].find(x=>x.dataset.draftId===el.dataset.planId);card?.querySelector('input[type="date"][name="expiry"]')?.focus();}break;}
 case 'use-listed-expirations':{manualExpiryIds.delete(el.dataset.planId);el.blur();const idea=plannerIdeas().find(x=>x.id===el.dataset.planId);if(idea){updateListingCard(idea);const card=[...document.querySelectorAll('[data-draft-id]')].find(x=>x.dataset.draftId===el.dataset.planId);card?.querySelector('[name="listedExpiry"]')?.focus();}break;}
 case 'clear-plan-ideas':{if(!confirm('Clear all ACTIVE Quick Size Check ideas for this portfolio? Saved-for-later ideas and recorded positions will not be affected.'))break;expandedPlanId=null;selectedPreviewId=null;plannerDrafts[account().id]=(plannerSavedIdeas[account().id]||[]).length?[]:[defaultPlanIdea(uid(),account().stressPct,false)];persistPlannerDrafts();renderPlanner(analytics());showToast('Active ideas cleared. Saved ideas are unchanged.');break;}
 case 'analyze-idea':{
  if(selectedPreviewId===el.dataset.planId&&optionPanelMode==='analyze'){closeIdeaAnalysis();break;}
  const idea=plannerIdeas().find(draft=>draft.id===el.dataset.planId);
  if(!idea)break;
  const m=analytics();
  const heldQty=openContractMatches(idea,m.positions,m.account.id).reduce((sum,match)=>sum+match.metrics.qty,0);
  quickViews.set(idea,{mode:heldQty&&!(Number(idea.qty)>0&&Number(idea.price)>0)?'held':'buy'});
  if(analysisInputIssues(idea,heldQty).length){
   analysisValidationIdea=idea;
   selectedPreviewId=null;expandedPlanId=idea.id;chainFetchToken++;
   renderPlanner(m);
   const card=[...document.querySelectorAll('.draft-idea')].find(node=>node.dataset.draftId===idea.id);
   scrollToPlannerIdea(card);
   const invalid=card?.querySelectorAll('[aria-invalid="true"]');
   if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
    invalid?.forEach(input=>input.animate?.([{boxShadow:'0 0 0 4px var(--red)'},{boxShadow:'0 0 0 0 transparent'}],{duration:425,iterations:2}));
   }
   break;
  }
  analysisValidationIdea=null;
  optionPanelMode='analyze';chainFetchToken++;
  selectedPreviewId=el.dataset.planId;
  adoptTickerLevels(currentPreviewIdea());
  expandedPlanId=null;quoteRefreshMessage='';quoteConnectionState='unknown';
  renderPlanner(analytics());
  $('optionPreview')?.scrollIntoView({block:'start',behavior:'smooth'});
  void ensureAtmRange(currentPreviewIdea());void refreshOptionQuote();
  break;
 }
 case 'view-option-chain':{
  const opening=selectedPreviewId!==el.dataset.planId||optionPanelMode!=='chain';
  selectedPreviewId=opening?el.dataset.planId:null;
  optionPanelMode='chain';if(opening)optionChainRange='nearby';expandedPlanId=null;
  const idea=currentPreviewIdea();if(idea)chainSide=idea.optionType==='Call'?'Call':'Put';
  renderPlanner(analytics());
  if(opening){$('optionPreview')?.scrollIntoView({block:'start',behavior:'smooth'});void ensureAtmRange(idea);void refreshOptionChain();}
  break;
 }
 case 'open-chain-analyze':
  if(intradayStudio){intradayStudio.openStudio('analyze');break;}
  if(currentPreviewIdea())runAction('analyze-idea',{dataset:{planId:selectedPreviewId}});
  break;
 case 'refresh-option-chain':void ensureAtmRange(currentPreviewIdea(),true);void refreshOptionChain(true);break;
 case 'toggle-chain-range':{
  optionChainRange=optionChainRange==='all'?'nearby':'all';
  renderChainPreview();void refreshOptionChain();break;
 }
 case 'chain-show-side':chainSide=el.dataset.side==='Call'?'Call':'Put';renderChainPreview();break;
 case 'pick-chain-contract':pickChainContract(el);break;
 case 'close-option-preview':
  if(intradayStudio){closeIntradayStudio(true);break;}
  if(optionPanelMode==='analyze'){closeIdeaAnalysis();break;}
  selectedPreviewId=null;chainFetchToken++;renderPlanner(analytics());break;
 case 'preview-add-target':{const idea=currentPreviewIdea();if(!idea)break;const p=ensurePreview(idea);if(p.targets.length>=MAX_PREVIEW_TARGETS)break;let n=3;while(p.targets.some(t=>t.name==='TP'+n))n++;p.targets.push({id:uid(),name:`TP${n}`,price:''});publishTickerLevels(idea);persistPreview();renderOptionPreview();break;}
 case 'preview-remove-target':{const idea=currentPreviewIdea(),p=ensurePreview(idea);if(!p)break;p.targets=p.targets.filter(t=>t.id!==el.dataset.targetId);publishTickerLevels(idea);persistPreview();renderOptionPreview();break;}
 case 'preview-add-date':{const idea=currentPreviewIdea(),p=ensurePreview(idea);if(!p)break;const next=availablePreviewDate(p.dates,idea.expiry,new Date(),state.customClosed||[]);if(!next.date){showToast(next.reason);break;}p.dates.push(next.date);p.dates.sort();publishTickerLevels(idea);persistPreview();renderOptionPreview();break;}
 case 'preview-remove-date':{const idea=currentPreviewIdea(),p=ensurePreview(idea);if(!p||p.dates.length<=1)break;p.dates.splice(Number(el.dataset.dateIndex),1);publishTickerLevels(idea);persistPreview();renderOptionPreview();break;}
 case 'toggle-ticker-link':{
  const idea=currentPreviewIdea(),p=ensurePreview(idea);if(!p)break;
  if(p.tickerLinked!==false){p.tickerLinked=false;p.tickerLinkEstablished=false;persistPreview();renderOptionPreview();break;}
  if(!isUneditedTickerScenario(p,today(),state.customClosed||[])&&!confirm('Use the shared '+normalizeTicker(idea.ticker)+' '+idea.optionType.toLowerCase()+' plan? This replaces this idea’s own underlying Stop/TP levels and exit dates. Premium and IV stay separate.'))break;
  const linked=adoptTickerLevels(idea,true);if(linked.reason==='solo')publishTickerLevels(idea);
  persistPreview();renderOptionPreview();break;
 }
 case 'refresh-option-quote':void refreshOptionQuote(true);break;
 case 'clear-draft-price-field':{
  const idea=plannerIdeas().find(x=>x.id===el.dataset.planId),card=el.closest('[data-draft-id]');
  if(!idea||!card)break;
  const next=quickPriceClear(el.dataset.clearField,{underlying:card.querySelector('[name="scenarioSpot"]').value,premium:card.querySelector('[name="price"]').value,lastClear:draftPriceClears.get(idea)});
  draftMarketIntent.delete(idea);draftMarketAnchor.delete(idea);draftPriceClears.set(idea,next.lastClear);
  idea.modifiedAt=new Date().toISOString();
  if(card.contains(document.activeElement)&&['scenarioSpot','price'].includes(document.activeElement?.name))document.activeElement.blur();
  delete idea.scenarioSpot;
  if(next.driver==='price'){idea.premiumDriver='price';idea.price=next.retained;}
  else{
   idea.priceManual=false;idea.price='';delete idea.modeledPremium;
   if(next.driver==='underlying'){idea.premiumDriver='underlying';idea.scenarioSpot=next.retained;}
   else delete idea.premiumDriver;
  }
  card.dataset.manualPremium=String(Boolean(idea.priceManual));
  updateQuickPremium(idea);persistPlannerDrafts();updatePlannerMetrics(analytics());renderPriceDirection(card,pricingDirection(idea.premiumDriver,{premium:idea.price,modeled:idea.modeledPremium}),true);
  if((next.refresh||!quickUnderlyingValues(idea).model)&&canRefreshDraftQuote(idea))void refreshDraftPremium(idea,{useMidpoint:true,verifyContract:false});
  break;
 }
 case 'refresh-draft-price-field':{const idea=plannerIdeas().find(x=>x.id===el.dataset.planId);if(idea&&canRefreshDraftQuote(idea)){draftPriceClears.delete(idea);void refreshDraftPremium(idea,{useMidpoint:true,verifyContract:false,anchor:el.dataset.refreshField});}break;}
 case 'refresh-draft-premium':{const idea=plannerIdeas().find(x=>x.id===el.dataset.planId);if(idea)draftPriceClears.delete(idea);if(idea&&(idea.premiumDriver==='price'&&!Number(idea.price)||idea.premiumDriver==='underlying'&&!Number(idea.scenarioSpot))){delete idea.premiumDriver;idea.priceManual=false;}if(idea&&canRefreshDraftQuote(idea))void refreshDraftPremium(idea,{useMidpoint:true,verifyContract:false});break;}
 case 'enter-manual-iv':{const panel=$('optionPreview');const details=panel?.querySelector('.preview-manual');if(details)details.open=true;panel?.querySelector('input[name="ivPct"]')?.focus();break;}
 case 'auto-size':{const idea=plannerIdeas().find(x=>x.id===el.dataset.planId);if(idea){if(idea.autoQty!==true)idea.modifiedAt=new Date().toISOString();idea.autoQty=true;persistPlannerDrafts();renderPlanner(analytics());}break;}
 case 'reset-draft-fee':{const idea=plannerIdeas().find(x=>x.id===el.dataset.planId);if(idea){if(idea.feeManual)idea.modifiedAt=new Date().toISOString();idea.feeManual=false;idea.fee=estimateOrderFee(account(),'BUY',idea.qty).toFixed(2);persistPlannerDrafts();renderPlanner(analytics());}break;}
 case 'export-trade':exportTrade(id);break;
 case 'export-backup':exportBackup();break;
 case 'export-csv':exportCsv();break;
 case 'template-csv':exportCsv(true);break;
 case 'import-open':$('importFile').click();break;
 case 'import-ibkr':$('ibkrFile').click();break;
 case 'refresh-fx':refreshFx();break;
 case 'reset-data':if(confirm('Reset every locally stored account, position, note, transaction and all active/saved sizing ideas? A ledger safety backup will download first (it does not include sizing ideas). Proceed ONLY after saving that file securely.')){download(`swing-risk-desk-BEFORE-RESET-${today()}.json`,JSON.stringify(backupSnapshot(state),null,2));state=seed();activeAccountId='bdi';asOfOverride=null;plannerDrafts=Object.create(null);plannerSavedIdeas=Object.create(null);clearPlannerDraftStorage(globalThis.localStorage,globalThis.sessionStorage);plannerDraftSavedAt='';plannerStorageHealthy=true;try{globalThis.localStorage.removeItem(LAST_ACCOUNT_KEY);}catch{}save();render();showToast('Local data reset. Safety backup download was initiated.');}break;
 case 'delete-account':{const a=account();if(state.accounts.length<=1){showToast('At least one account must remain.');break;}if(state.positions.some(p=>p.accountId===a.id)||state.adjustments.some(x=>x.accountId===a.id)){showToast('This account contains records. Export and remove its records first.');break;}if(confirm(`Delete empty account ${a.name}? Its active and saved sizing ideas will also be deleted.`)){state.accounts=state.accounts.filter(x=>x.id!==a.id);delete plannerDrafts[a.id];delete plannerSavedIdeas[a.id];persistPlannerDrafts();activeAccountId=state.accounts[0].id;rememberAccount();save();render();}break;}
 case 'delete-position':{const p=findPosition(id);if(isMarketLinked(p)||hasVerifiedExecution(p))throw Error('Verified or linked executions cannot be archived to release risk. Use the dedicated return or reconciliation workflow.');if(confirm(`Archive ${p.ticker} and all its executions? They will leave active calculations but remain in your full backup and can be restored.`)){discardIntradayRedo(state,p.id,'Position archived');archiveRecord('position',p.ticker,p);state.positions=state.positions.filter(x=>x.id!==id);save();render();showToast('Position archived; restorable in Rules & data.');}break;}
 case 'delete-tx':deleteTransaction(id,el.dataset.tx,el.dataset.side);break;
 case 'restore-archive':restoreArchive(id);break;
 case 'delete-adjustment':{const item=state.adjustments.find(a=>a.id===id);if(item&&confirm(`Remove logged ${money(item.pnlCad)} ${item.note}?`)){archiveRecord('adjustment',item.note,item);state.adjustments=state.adjustments.filter(x=>x.id!==id);save();render();}break;}
 case 'see-transactions':{const details=document.getElementById(`detail-${id}`);if(details){details.open=!details.open;details.scrollIntoView({block:'nearest',behavior:'smooth'});}break;}
 case 'remove-closed-day':{const date=el.dataset.date;state.customClosed=state.customClosed.filter(x=>x!==date);save();render();showToast('Custom holiday removed.');break;}
 default:break;
 }}catch(err){console.error(err);showToast(err.message||'Unexpected error.');}}

$('quickPlanner').addEventListener('pointerdown',event=>{
 const toggle=event.target.closest('[data-action="toggle-plan-details"]');
 if(!toggle||event.button!==0||event.isPrimary===false)return;
 clearTimeout(plannerToggleReleaseTimer);plannerToggleReleaseTimer=null;
 plannerTogglePress={pointerId:event.pointerId,accountId:account().id};
});
window.addEventListener('pointerup',schedulePlannerToggleRelease);
window.addEventListener('pointercancel',schedulePlannerToggleRelease);
window.addEventListener('blur',()=>releasePlannerTogglePress());
document.addEventListener('click',async e=>{const button=e.target.closest('[data-copy-quote-diagnostics]');if(!button)return;const grid=button.closest('.draft-quote-body')?.querySelector('[data-quote-diagnostics]');if(!grid)return;const report=[...grid.querySelectorAll('.quote-diagnostic-row')].map(row=>row.querySelector('span').textContent+': '+row.querySelector('strong').textContent).join('\n');try{await navigator.clipboard.writeText(report);showToast('Quote diagnostics copied.');}catch{showToast('Clipboard unavailable. Select the diagnostic text to copy.');}});
document.addEventListener('click',e=>{const section=e.target.closest('[data-desk-section]');if(section){navigateDeskSection(section.dataset.deskSection);return;}const tab=e.target.closest('[data-tab]');if(tab){const alreadyOnDashboard=activeTab==='dashboard'&&tab.dataset.tab==='dashboard';switchTab(tab.dataset.tab);if(alreadyOnDashboard)window.scrollTo?.({top:0,behavior:'instant'});return;}const filter=e.target.closest('[data-filter]');if(filter){positionFilter=filter.dataset.filter;renderPositions(analytics());return;}const action=e.target.closest('[data-action]');if(action){runAction(action.dataset.action,action);}});
$('editorDialog').addEventListener('click',e=>{if(e.target===$('editorDialog'))$('editorDialog').close();});
initPositionAnalysis();
for(const picker of [$('portfolioFallback'),$('compactPortfolioPicker'),$('positionsPortfolioPicker'),$('settingsPortfolioPicker')]){
 const trigger=picker.querySelector('summary');
 picker.addEventListener('click',event=>{
  const option=event.target.closest('button[data-portfolio-id]');
  if(!option)return;
  const select=$('accountSelect');
  select.value=option.dataset.portfolioId;
  picker.open=false;
  select.dispatchEvent(new Event('change'));
  trigger.focus({preventScroll:true});
 });
 picker.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||!picker.open)return;
  picker.open=false;
  trigger.focus({preventScroll:true});
 });
 document.addEventListener('pointerdown',event=>{
  if(picker.open&&!picker.contains(event.target))picker.open=false;
 });
}
$('accountSelect').addEventListener('change',e=>{activeAccountId=e.target.value;selectedPreviewId=null;expandedPlanId=null;tickerInputOrigins.clear();rememberAccount();render();});
$('asOfDate').addEventListener('change',e=>{const d=e.target.value;if(parseDay(d)){asOfOverride=d===today()?null:d;render();}else showToast('Enter a valid date.');});
// Browser tabs share the latest sizing ideas. A change in another tab is not a trade.
if(typeof globalThis.addEventListener==='function')globalThis.addEventListener('storage',event=>{
 if(event.key===STORAGE_KEY&&event.newValue){try{const incoming=JSON.parse(event.newValue);let changed=false;for(const a of state.accounts){const other=incoming.accounts?.find(x=>x.id===a.id);if(other)changed=mergeIntradayLockouts(a,other)||changed;}if(changed)render();}catch{}return;}
 if(event.key!==PLANNER_LOCAL_KEY)return;
 const current=loadPlannerDrafts(globalThis.localStorage);
 if(!current.persisted){plannerStorageHealthy=false;plannerSavedStatus();return;}
 plannerDrafts=current.drafts;plannerSavedIdeas=current.savedIdeas;plannerDraftSavedAt=current.savedAt;plannerStorageHealthy=current.persisted;
 plannerCloud?.changed();
 if(activeTab==='dashboard')renderPlanner(analytics());
});
$('optionPreview').addEventListener('change',e=>{
 if(!['target-price','intraday-minutes','expiry-day-times','exit-date'].includes(e.target.name))return;const idea=currentPreviewIdea(),p=ensurePreview(idea);if(!p)return;
 if(e.target.name==='target-price'){syncScenarioTargetOrder($('optionPreview'),p.targets,idea.optionType);updateOptionPreviewResults();return;}
 if(e.target.name==='exit-date'){
  const index=Number(e.target.dataset.dateIndex),value=e.target.value;
  if(!Number.isInteger(index)||index<0||index>=p.dates.length||value===p.dates[index])return;
  const issue=previewDateIssue(value,idea.expiry,new Date(),state.customClosed||[])||(p.dates.some((d,i)=>i!==index&&d===value)?'That exit date is already in this ticker plan.':'');
  if(issue){e.target.value=p.dates[index];showToast(issue);return;}
  p.dates[index]=value;p.dates.sort();publishTickerLevels(idea);persistPreview();renderOptionPreview();return;
 }
 if(e.target.name==='expiry-day-times'){
  const contract=draftContract(idea);if(contract&&applyExpiryDayTimesInput(e.target,p,contract)){persistPreview();updateOptionPreviewResults();}return;
 }
 const minutes=parseIntradayMinutes(e.target.value);if(!minutes){e.target.value=intradayMinutes(p.intradayMinutes).join(', ');showToast('Enter 1–6 distinct whole-minute intervals, from 1 to 1440.');return;}
 p.intradayMinutes=minutes;e.target.value=minutes.join(', ');persistPreview();updateOptionPreviewResults();
});
$('optionPreview').addEventListener('input',e=>{
 const idea=currentPreviewIdea();if(!idea)return;
 const p=ensurePreview(idea),name=e.target.name;
 if(['spot','ivPct','bid','ask'].includes(name)){
  p[name]=e.target.value;
  if(name==='ivPct'){p.ivManual=Number(p.ivPct)>0;p.ivAt='';const notice=$('optionPreview')?.querySelector('.preview-iv-help');if(notice)notice.hidden=Boolean(p.ivManual);}
  if(['spot','ivPct','bid','ask'].includes(name)){
   if(name!=='ivPct'&&!p.ivManual&&!p.ivAt&&p.quoteAt)p.ivAt=p.quoteAt;
   p.quoteSource='Manual override';p.quoteAt='';quoteRefreshMessage='';
   const cell=document.querySelector(`[data-market-key="${name}"] strong`),amount=Number(p[name]);
   if(cell)cell.textContent=String(p[name]||'').trim()&&Number.isFinite(amount)&&amount>0?(name==='ivPct'?`${amount.toFixed(1)}%`:`USD ${amount.toFixed(2)}`):'----';
   const src=document.querySelector('[data-preview-quote-source]'),at=document.querySelector('[data-preview-quote-at]');
   if(src)src.textContent='Manual override';if(at)at.textContent='Not yet refreshed';
  }
 }else if(name==='target-price'){
  const t=p.targets.find(t=>t.id===e.target.closest('[data-target-id]')?.dataset.targetId);if(!t)return;t.price=e.target.value;publishTickerLevels(idea);
 }else return;
 if(name==='ivPct'&&!intradayStudio){updateQuickPremium(idea);updatePlannerMetrics(analytics());}
 persistPreview();updateOptionPreviewResults();
});
$('quickPlanner').addEventListener('input',e=>{
 const el=e.target.closest('[data-draft-id]');if(!el)return;
 const idea=plannerIdeas().find(x=>x.id===el.dataset.draftId),name=e.target.name;
 if(!idea||!['name','ticker','expiry','strike','optionType','qty','price','scenarioSpot','quickIv','fee','stressMultiple','plannedLossPct'].includes(name))return;
 if(['price','scenarioSpot','quickIv','ticker','expiry','strike','optionType'].includes(name)){draftPriceClears.delete(idea);draftMarketIntent.delete(idea);if(name!=='quickIv')draftMarketAnchor.delete(idea);}
 const before=draftContractKey(idea);
 if(['ticker','optionType'].includes(name)&&!tickerInputOrigins.has(idea.id))tickerInputOrigins.set(idea.id,tickerScenarioKey(idea));
 if(name==='quickIv'){
  const p=ensurePreview(idea);p.ivManual=Number(e.target.value)>0&&Number(e.target.value)<=1000;
  p.ivPct=p.ivManual?e.target.value:'';p.ivAt='';p.ivLowPct='';p.ivHighPct='';p.ivConfidence='';
  updateQuickPremium(idea);persistPlannerDrafts();updatePlannerMetrics(analytics());return;
 }
 const updated=name==='ticker'?normalizeTicker(e.target.value):e.target.value;
 if(String(idea[name]??'')!==String(updated))idea.modifiedAt=new Date().toISOString();
 idea[name]=updated;
 if(name==='scenarioSpot'){
  idea.premiumDriver='underlying';
  idea.priceManual=false;
  if(!idea.premiumDriver)idea.price='';
 }
 if(name==='price'){
  idea.premiumDriver='price';
  delete idea.modeledPremium;
 }
 if(name==='ticker'){delete idea.premiumDriver;delete idea.scenarioSpot;}
 // Manual date choice applies only to this contract; changing ticker, strike
 // or direction returns the new contract to the verified-only dropdown.
 if(['ticker','optionType'].includes(name))manualExpiryIds.delete(idea.id);
 const changed=['ticker','expiry','strike','optionType'].includes(name)&&before!==draftContractKey(idea);
 if(changed){
  cancelDraftQuote(idea);
  el.dataset.contractKey=draftContractKey(idea);
  if(idea.activeBid){
   delete idea.activeBid;
   el.querySelector('.draft-contract-group').innerHTML=bidContractMarkup(idea,true);
   renderPortfolioOptions(account().id);
   showToast('Bid marker cleared because the contract changed.');
  }
  const p=ensurePreview(idea);p.spot='';p.ivPct='';p.ivManual=false;p.ivAt='';p.bid='';p.ask='';p.quoteAt='';p.ivLowPct='';p.ivHighPct='';p.ivConfidence='';p.quoteSource='New contract requires new quote';draftQuoteDiagnostics.delete(idea);
  idea.marketMid='';idea.contractSymbol='';idea.quoteStatus='';idea.quoteMessage='Contract changed — Analyze % to refresh quote.';
  delete idea.modeledPremium;
  if(!idea.priceManual){idea.price='';const price=el.querySelector('[name="price"]');if(price)price.value='';}
  quoteConnectionState='unknown';quoteRefreshMessage='';
 }
 if(name==='price')idea.priceManual=String(idea.price).trim()!=='';
 el.dataset.manualPremium=String(Boolean(idea.priceManual));
 if(name==='qty'&&idea.autoQty!==undefined)idea.autoQty=false;
 if(['plannedLossPct','stressMultiple'].includes(name))idea.autoQty=true;
 if(['price','scenarioSpot'].includes(name))updateQuickPremium(idea);
 if(name==='fee')idea.feeManual=true;
 if(name==='qty'&&!idea.feeManual){idea.fee=estimateOrderFee(account(),'BUY',idea.qty).toFixed(2);const fee=el.querySelector('[name="fee"]');if(fee)fee.value=idea.fee;}
 persistPlannerDrafts();updatePlannerMetrics(analytics());
 const header=el.querySelector('[data-idea-ticker]');if(header){const sym=normalizeTicker(idea.ticker)||'NEW TICKER';header.textContent=sym;el.querySelector('[data-idea-name]').textContent=idea.name||'Untitled idea';el.querySelector('[data-idea-contract]').innerHTML=compactContractMarkup(idea);el.querySelector('[data-idea-qty]').textContent=idea.qty||'—';el.querySelector('[data-idea-premium]').innerHTML=Number(idea.price)>0&&Number.isFinite(Number(idea.price))?usdWithCad(Number(idea.price),account().fx):'—';}
 if(['ticker','strike','optionType','expiry'].includes(name)){
  // Only update the label when the selected date input is actively being edited.
  updateListingCard(idea);
 }
 if(['ticker','optionType'].includes(name))queueListedExpirations(idea);
 if(changed&&currentPreviewIdea()?.id===idea.id)renderOptionPreview();
});
// A listing lookup can finish while a user is still focused inside the
// fallback calendar. Switch to the verified dropdown on blur, not mid-typing.
$('quickPlanner').addEventListener('focusout',e=>{
 if(plannerInputRenderPending&&calculatorEditingControl(e.target)){
  clearTimeout(plannerInputReleaseTimer);
  // Wait for the next native click to complete, rather than detaching its target.
  plannerInputReleaseTimer=setTimeout(()=>{if(plannerInputRenderPending)renderPlanner(analytics());},400);
 }
 const field=e.target.closest('[data-expiration-field]');
 if(!field)return;
 const id=field.closest('[data-draft-id]')?.dataset.draftId;
 if(!id)return;
 setTimeout(()=>{
  const card=[...document.querySelectorAll('[data-draft-id]')].find(x=>x.dataset.draftId===id);
  const currentField=card?.querySelector('[data-expiration-field]');
  if(!currentField||currentField.contains(document.activeElement))return;
  const idea=plannerIdeas().find(x=>x.id===id);
  if(idea)updateListingCard(idea);
 },0);
});
$('quickPlanner').addEventListener('change',e=>{
 const node=e.target.closest('[data-draft-id]');
 if(!node)return;
 if(e.target.name==='regularExpiriesOnly'){
  const next=!!e.target.checked;
  if(next===regularExpiriesOnly)return;
  regularExpiriesOnly=next;
  if(listingDebounce)clearTimeout(listingDebounce);
  // Mode changes never alter the saved contract or its selected expiration.
  e.target.blur();
  renderPlanner(analytics());
  const idea=plannerIdeas().find(x=>x.id===node.dataset.draftId);
  if(idea)void ensureListedExpirations(idea);
  return;
 }
 if(e.target.name==='listedExpiry'){
  if(e.target.value==='__manual__'){
   manualExpiryIds.add(node.dataset.draftId);
   e.target.blur();
   const selected=plannerIdeas().find(x=>x.id===node.dataset.draftId);
   if(selected)updateListingCard(selected);
  }else if(e.target.value)applyListedExpiry(node.dataset.draftId,e.target.value);
  return;
 }
 if(['price','scenarioSpot'].includes(e.target.name)){
  const idea=plannerIdeas().find(x=>x.id===node.dataset.draftId);
  if(idea&&!quickPremiumModel(draftContract(idea),idea,new Date(),state.customClosed||[]))void refreshDraftPremium(idea,{verifyContract:false});
  return;
 }
 if(!['ticker','expiry','strike','optionType'].includes(e.target.name))return;
 const idea=plannerIdeas().find(x=>x.id===node.dataset.draftId);
 if(!idea)return;
 const oldGroup=tickerInputOrigins.get(idea.id);
 tickerInputOrigins.delete(idea.id);
 if(['ticker','optionType'].includes(e.target.name)&&oldGroup!==undefined&&oldGroup&&oldGroup!==tickerScenarioKey(idea)){
  // New company/direction: clear old underlying targets, but keep contract's quote invalidation separate.
  const p=ensurePreview(idea),fresh=emptyPreview(today(),state.customClosed||[]);
  p.targets=fresh.targets;p.dates=fresh.dates;p.tickerLinked=true;p.tickerLinkEstablished=false;p.tickerPlanEditedAt='';
 }
 adoptTickerLevels(idea);
 if(['ticker','optionType'].includes(e.target.name))queueListedExpirations(idea,true);
 if(e.target.name==='ticker')void fetchUnderlying(idea);
 if(selectedPreviewId===idea.id)void ensureAtmRange(idea);
 if(selectedPreviewId===idea.id&&optionPanelMode==='chain'){
  renderOptionPreview();void ensureAtmRange(idea);void refreshOptionChain();
 }else if(draftContract(idea)){if(selectedPreviewId===idea.id)void refreshOptionQuote();else void refreshDraftPremium(idea);}
 else {persistPlannerDrafts();if(currentPreviewIdea()?.id===idea.id)renderOptionPreview();}
 if(e.target.name==='expiry')updateListingCard(idea);
});

$('plannerCapMode')?.addEventListener('change',e=>{
 const a=account();
 const previous=activeIdeaCapCad(a)===null?'pool':'fixed';
 const mode=e.target.value==='pool'?'pool':'fixed';
 if(mode===previous)return;
 if(mode==='fixed'&&!(Number(a.ideaCapCad)>0)){
  e.target.value=previous;showToast('Set a positive per-idea cap in Rules & data before using Fixed mode.');return;
 }
 a.ideaCapMode=mode;
 if(!save()){a.ideaCapMode=previous;e.target.value=previous;showToast('Could not save this policy change.');return;}
 render();
 showToast(mode==='pool'?'Flexible rolling pool enabled. Fixed cap saved for later.':'Fixed per-idea guide restored. Rolling ceiling unchanged.');
});
$('positionSortSelect')?.addEventListener('change',e=>{
 positionSortMode=POSITION_SORT_MODES.includes(e.target.value)?e.target.value:'recent';
 try{localStorage.setItem(POSITION_SORT_KEY,positionSortMode);}catch{}
 renderPositions(analytics());
});
$('planSortSelect')?.addEventListener('change',e=>{
 planSortMode=PLAN_SORT_MODES.includes(e.target.value)?e.target.value:'modified';
 try{localStorage.setItem(PLAN_SORT_KEY,planSortMode);}catch{}
 renderPlanner(analytics());
});
const settingsForm=$('settingsForm');
settingsForm.addEventListener('submit',saveSettings);
for(const event of ['input','change'])settingsForm.addEventListener(event,()=>updateSettingsSaveButton(settingsForm));
$('settingsForm').elements.namedItem('portfolioType')?.addEventListener?.('change',()=>updateModeSettings($('settingsForm')));
 $('settingsForm').elements.namedItem('intradayCapMode')?.addEventListener?.('change',()=>updateModeSettings($('settingsForm')));
let cloudAuthBusy=false;
$('cloudSignInForm').addEventListener('submit',async e=>{e.preventDefault();if(cloudAuthBusy)return;cloudAuthBusy=true;const btn=$('cloudSignIn'),google=$('cloudGoogleSignIn'),wasDisabled=google.disabled;btn.disabled=true;google.disabled=true;
 try{await cloudController.signIn($('cloudEmail').value.trim());showToast('Check your email for the cloud sign-in link.');}
 catch(err){showToast(err.message||'Sign-in failed');}finally{cloudAuthBusy=false;btn.disabled=false;google.disabled=wasDisabled;}});
$('cloudGoogleSignIn').addEventListener('click',async()=>{if(cloudAuthBusy)return;cloudAuthBusy=true;const google=$('cloudGoogleSignIn'),email=$('cloudSignIn');google.disabled=true;email.disabled=true;
 try{await cloudController.signInGoogle();}
 catch(err){showToast(err.message||'Google sign-in failed');cloudAuthBusy=false;google.disabled=false;email.disabled=false;}});
$('cloudLinkGoogle').addEventListener('click',async()=>{if(cloudAuthBusy)return;cloudAuthBusy=true;const btn=$('cloudLinkGoogle');btn.disabled=true;
 try{await cloudController.linkGoogle();}
 catch(err){showToast(err.message||'Google account linking failed. Email sign-in remains available.');cloudAuthBusy=false;btn.disabled=!cloudController.ready;}});
$('cloudSignOut').addEventListener('click',async()=>{try{await cloudController.signOut();}catch(err){showToast(err.message||'Sign-out failed');}});
$('cloudSyncNow').addEventListener('click',async()=>{try{await cloudController.syncNow();await plannerCloud.check();showToast('Cloud sync checked.');}catch(err){showToast(err.message||'Cloud unavailable');}});

$('closedDayForm').addEventListener('submit',e=>{e.preventDefault();const date=e.currentTarget.elements.date.value;if(!parseDay(date)){showToast('Enter a valid closure date.');return;}if(state.positions.some(p=>[...p.fills,...p.exits].some(t=>t.date===date))||state.adjustments.some(x=>x.date===date)){showToast('An execution is already recorded on this date; cannot mark it closed.');return;}if(!state.customClosed.includes(date)){state.customClosed.push(date);state.customClosed.sort();save();render();showToast('Closure added to session calendar.');}});
$('ibkrFile').addEventListener('change',async e=>{const file=e.target.files?.[0];if(!file)return;try{const raw=await file.text();if(raw.length>20e6)throw new Error('File exceeds 20 MB.');if(!isIbkrCsv(raw))throw new Error('Not an IBKR Flex-style trade export. Select a CSV with ClientAccountID, Symbol, Buy/Sell, etc.');previewIBKR(raw,file.name);}catch(err){console.error(err);showToast(`IBKR import failed: ${err.message}`);}finally{e.target.value='';}});
$('importFile').addEventListener('change',async e=>{const file=e.target.files?.[0];if(!file)return;try{await importFile(file);}catch(err){console.error(err);showToast(`Import failed: ${err.message}`);}finally{e.target.value='';}});
applyDeskNavPreference();
$('deskNavToggle')?.addEventListener('click',toggleDeskNav);
window.addEventListener('scroll',updateDeskScroll,{passive:true});
window.addEventListener('resize',()=>{deskNavigationIntent=null;applyDeskNavPreference();updateDeskScroll();},{passive:true});
// Manual scrolling releases click intent and resumes ordinary section tracking.
for(const event of ['wheel','touchstart','pointerdown'])window.addEventListener(event,()=>{deskNavigationIntent=null;},{passive:true});
window.addEventListener('keydown',e=>{if(['PageDown','PageUp','Home','End','ArrowUp','ArrowDown',' '].includes(e.key))deskNavigationIntent=null;});
if(typeof ResizeObserver==='function'&&$('compactRisk')?.getBoundingClientRect){
 const observer=new ResizeObserver(updateDeskScroll);
 observer.observe($('settingsSummary'));observer.observe($('positionsBudget').parentElement);observer.observe($('compactRisk'));observer.observe($('riskHero'));observer.observe($('view-dashboard'));
}
try{$('openExposurePanel').open=localStorage.getItem(EXPOSURE_EXPANDED_KEY)!=='false';}catch{}
$('openExposurePanel').addEventListener('toggle',()=>{try{localStorage.setItem(EXPOSURE_EXPANDED_KEY,String($('openExposurePanel').open));}catch{}});

render();
const lockoutTicker=setInterval(updateRiskLockoutClock,1000);
lockoutTicker?.unref?.(); // Browser timers are numeric; Node smoke tests can exit.
document.addEventListener('visibilitychange',()=>{if(!document.hidden){mergeStoredLockouts();updateRiskLockoutClock();}});
window.addEventListener('focus',updateRiskLockoutClock);
cloudController=createCloudController({
 getState:()=>state,
 replaceState:replaceFromCloud,
 saveMergedLocal:writeLocalWithoutRevision,
 downloadBackup:download,
 notify:showToast,
 updateStatus:updateCloudStatus
});
plannerCloud=createPlannerSync({
 access:()=>cloudController.plannerAccess(),
 readLocal(){
  try{
   const raw=localStorage.getItem(PLANNER_LOCAL_KEY);
   if(!raw)return {board:null,sync:null};
   const board=JSON.parse(raw);
   if(!loadPlannerDrafts(localStorage).persisted)return null;
   return {board,sync:board.sync};
  }catch{return null;}
 },
 writeLocal(board,sync,changed){
  const savedAt=new Date().toISOString();
  if(!savePlannerDrafts(localStorage,board.accounts,savedAt,board.savedIdeas,sync))return false;
  if(changed){
   for(const ideas of Object.values(plannerDrafts))for(const idea of ideas)cancelDraftQuote(idea);
   plannerDrafts=board.accounts;
   plannerSavedIdeas=board.savedIdeas;
   plannerDraftSavedAt=savedAt;
   plannerStorageHealthy=true;
   if(activeTab==='dashboard')renderPlanner(analytics());
  }
  return true;
 },
 status(message){plannerCloudStatus=message;plannerSavedStatus();}
});
window.addEventListener('online',()=>void plannerCloud.check());
void recoverFromIndexedDb().then(()=>cloudController.configure()).then(()=>plannerCloud.connect());


// Optional private cloud sync is configured separately; local data remains available offline.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// Refresh only an active calculator crossing the open. No interval or background work.
let openingTimer,previousClock=new Date();
function checkPricingOpen(){
 clearTimeout(openingTimer);
 const now=new Date(),day=torontoToday(now),open=easternClockMs(day,9,30);
 if(document.hidden||!document.hasFocus?.())return;
 if(+previousClock<open&&+now>=open&&+now<easternCloseMs(day)&&isSession(day,state.customClosed||[])){
  document.querySelector('#intradayEntryForm')?.dispatchEvent(new Event('desk-open'));
  if(document.querySelector('#quickPlanner .is-expanded')?.getClientRects().length){
   const idea=plannerIdeas().find(x=>x.id===expandedPlanId);
   if(idea&&draftContract(idea))void refreshDraftPremium(idea,{verifyContract:false});
  }
 }
 previousClock=now;
 if(+now<open)openingTimer=setTimeout(checkPricingOpen,open-+now+1200);
}
window.addEventListener('focus',checkPricingOpen);
document.addEventListener('visibilitychange',checkPricingOpen);
checkPricingOpen();
