// Pure read-only projection. The future authenticated bridge must validate owner,
// portfolio mapping and current snapshot revision before calling this function.
// Never expose a whole snapshot or accept an arbitrary client-selected account.
import {calculateAccount,round2} from './risk.mjs';
import {activeIntradayLockout,isIntraday} from './intraday.mjs';
import {torontoToday} from './calendar.mjs';
import {ratePerContract} from './fees.mjs';
import {intradayRiskClock} from './intraday-risk-policy.mjs';

export function linkedDailyRisk(state,accountId,sourceRevision,now=Date.now(),{planningPreview=false}={}){
 if(!state||!Array.isArray(state.accounts)||!Array.isArray(state.positions)||typeof accountId!=='string'||!accountId||!Number.isSafeInteger(sourceRevision)||sourceRevision<0||!Number.isSafeInteger(now)||!Number.isFinite(new Date(now).valueOf()))throw Error('Risk source unavailable');
 const matches=state.accounts.filter(a=>a.id===accountId);
 if(matches.length!==1||!isIntraday(matches[0]))throw Error('Linked 0DTE portfolio not found');
 if((state.archive||[]).some(a=>a.marketStateSupersededBy&&state.positions.some(p=>p.id===a.positionId&&p.accountId===accountId)))throw Error('Superseded entry has unresolved execution evidence; review before using risk capacity');
 const account=matches[0],fx=Number(account.fx),roundStep=account.roundStep===undefined?25:Number(account.roundStep);
 if(!(fx>0)||!Number.isFinite(fx)||!Number.isFinite(roundStep)||roundStep<0)throw Error('Account risk settings unavailable');
 const day=torontoToday(new Date(now)),clock=planningPreview?intradayRiskClock(now,state.customClosed||[]):null;
 const riskDate=clock?.planningDay??day,preview=!!clock&&!clock.marketOpen;
 const m=calculateAccount(state,accountId,riskDate),lock=activeIntradayLockout(account,now);
 if(m.positions.some(x=>x.metrics.issues.length))throw Error('Unresolved ledger issue; risk capacity unavailable');
 if(![m.startEquityCad,m.budgetCad,m.perTradeCapCad,m.realizedLossCad,m.reserveCad,m.availableCad].every(Number.isFinite))throw Error('Risk calculation unavailable');
 const remainingCad=Math.max(0,round2(m.availableCad)),exceededCad=Math.max(0,round2(-m.availableCad)),locked=!!lock;
 return Object.freeze({version:1,accountId:account.id,accountName:String(account.name||''),currency:'CAD',sessionDateET:day,...(clock?{riskDateET:riskDate,planningPreview:preview}:{}),sourceRevision,generatedAtMs:now,sessionLocked:!!m.session,
  openingEquityCad:round2(m.startEquityCad),allocationCad:round2(m.budgetCad),realizedLossCad:round2(m.realizedLossCad),reservedRiskCad:round2(m.reserveCad),
  remainingCad,exceededCad,spendableCad:locked||preview?0:remainingCad,perTradeCapCad:round2(m.perTradeCapCad),locked,lockoutUntilMs:lock?.untilMs??null,lockoutMode:lock?.mode??null,
  fxCadPerUsd:fx,estimatedBuyFeeUsd:ratePerContract(account,'BUY'),estimatedSellFeeUsd:ratePerContract(account,'SELL'),roundStepCad:roundStep,reserveMode:account.mode==='strict'?'strict':'stress',contractMultiplier:100});
}
