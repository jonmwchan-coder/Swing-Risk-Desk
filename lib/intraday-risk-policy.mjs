import {isSession,nextSession,torontoToday} from './calendar.mjs';
import {easternClockMs,easternCloseMs} from './option-preview.mjs';
import {calculateAccount} from './risk.mjs';
import {startIntradaySession} from './intraday.mjs';

// UI policy only. The existing numeric per-trade cap remains authoritative in
// the Desk and the deployed read-only Market State bridge. 100% of opening
// equity is nonbinding against a daily loss allocation of at most 100%.
export function intradayRiskPolicy(account,session){
 const saved=Number(account.perTradeRiskPct??1.5);
 const remembered=account.fixedPerTradeRiskPct;
 const fixed= saved<100&&Number.isFinite(saved)&&saved>=0?saved:
  remembered!==null&&remembered!==undefined&&Number.isFinite(Number(remembered))&&Number(remembered)>=0&&Number(remembered)<100?Number(remembered):1.5;
 const daily=Number(account.riskPct??3);
 const effectiveDaily=Number(session?.riskPct??daily);
 const effectiveTrade=Number(session?.perTradeRiskPct??saved);
 return {mode:saved>=100?'pool':'fixed',fixedPct:fixed,savedDailyPct:daily,effectiveDailyPct:effectiveDaily,effectiveTradePct:effectiveTrade,effectiveMode:effectiveTrade>=100?'pool':'fixed',pending:!!session&&(effectiveDaily!==daily||effectiveTrade!==saved)};
}
export function intradayPolicyPatch(mode,fixedValue){
 if(!['fixed','pool'].includes(mode))throw Error('Choose a risk allocation policy.');
 const fixed=Number(fixedValue);
 if(fixedValue===null||fixedValue===undefined||String(fixedValue).trim()===''||!Number.isFinite(fixed)||fixed<0||fixed>=100)throw Error('Fixed per-trade risk must be at least 0% and below 100% of opening equity.');
 return {perTradeRiskPct:mode==='pool'?100:fixed,fixedPerTradeRiskPct:fixed};
}

// The Desk follows its established cash-session hours in US Eastern time.
// A weekend, holiday, custom closure or finished session previews the next
// trading date. Historical ledgers and frozen snapshots are never rewritten.
export function intradayRiskClock(now=Date.now(),closed=[]){
 const day=torontoToday(new Date(now)),session=isSession(day,closed);
 const openMs=easternClockMs(day,9,30),closeMs=easternCloseMs(day);
 const marketOpen=session&&now>=openMs&&now<closeMs;
 const next=nextSession(day,closed);
 const planningDay=!session||now>=closeMs?next:day;
 return {day,marketOpen,planningDay,nextSession:next,session,openMs,closeMs};
}
export function intradayPlanningMetrics(state,accountId,now=Date.now()){
 const clock=intradayRiskClock(now,state.customClosed||[]);
 return calculateAccount(state,accountId,clock.planningDay);
}
// Before changing the defaults during regular trading, establish today's
// original equity and limits if no entry has already done so. Save the frozen
// snapshot and new defaults together through the existing CAS cloud pathway.
// An after-close edit preserves an unsnapshotted completed day with activity.
export function freezeBeforeIntradayRuleEdit(state,accountId,patch,now=Date.now()){
 const a=state.accounts.find(x=>x.id===accountId);
 if(a?.portfolioType!=='0dte')return null;
 const clock=intradayRiskClock(now,state.customClosed||[]);
 const m=calculateAccount(state,accountId,clock.day);
 const daily=Number(patch.riskPct??a.riskPct??3),trade=Number(patch.perTradeRiskPct??a.perTradeRiskPct??1.5);
 if(daily===Number(a.riskPct??3)&&trade===Number(a.perTradeRiskPct??1.5))return clock;
 const completedActivity=clock.session&&now>=clock.closeMs&&(m.recent.length>0||m.positions.some(x=>(x.position.fills||[]).some(f=>f.date===clock.day)));
 if(!m.session&&(clock.marketOpen||completedActivity)){
  if(!(m.startEquityCad>0))throw Error('Opening equity is unavailable. Set account equity before changing risk rules, or edit outside trading hours.');
  const snapshot=startIntradaySession(a,clock.day,m.startEquityCad);
  snapshot.createdAt=new Date(now).toISOString();
 }
 return clock;
}
