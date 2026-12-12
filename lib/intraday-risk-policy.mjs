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
