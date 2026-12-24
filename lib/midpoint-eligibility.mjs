// Shared quote gate for the Desk API, planning forms and diagnostics.
// Cboe C1 initial extended-hour eligibility, effective 2026-10-19:
// https://www.cboe.com/notices/content/?id=62164
// The feed remains INDICATIVE_NOT_OPRA. Session eligibility is not a trade or fill.
import {buildOCCSymbol,easternClockMs,easternCloseMs} from './option-preview.mjs';
import {torontoToday,isSession,dayOffset} from './calendar.mjs';
const EQUITY_GTH=new Set('AAPL AMD AMZN AVGO BABA BAC F GOOG GOOGL HOOD INTC META MRVL MSFT MU NFLX NOK NVDA ORCL PFE PLTR SNDK TSLA TSM'.split(' '));
const ETF_GTH=new Set('SPY QQQ IWM GLD XLF'.split(' '));
export const MIDPOINT_MAX_AGE_MS=120000;
function windowFor(c,ms,closed=[]){
 if(!c||!Number.isFinite(ms)||!buildOCCSymbol(c)||!isSession(c.expiry,closed))return null;
 // Preserve Desk's cash-expiry cutoff for new risk; no post-expiry sizing.
 if(ms>=easternCloseMs(c.expiry))return null;
 const day=torontoToday(new Date(ms)),clock=(h,m)=>easternClockMs(day,h,m),index=c.ticker==='SPXW';
 if(index&&ms>=clock(20,15)){
  const next=dayOffset(day,1);
  return isSession(next,closed)&&next<=c.expiry?{name:'GTH',key:next+':GTH'}:null;
 }
 if(!isSession(day,closed))return null;
 const gth=day>='2026-10-19'&&(EQUITY_GTH.has(c.ticker)||ETF_GTH.has(c.ticker));
 if(ms<clock(9,25)&&(index||gth&&ms>=clock(7,30)))return {name:'GTH',key:day+':GTH'};
 if(ms<clock(9,30))return null;
 const end=easternCloseMs(day);
 if(ms<end)return {name:'regular',key:day+':regular'};
 // Designated ETF/index options have extended regular trading; equity Curb
 // is a separate session. Early-closes are handled by the existing calendar.
 if(ms<end+15*60000){
  if(index||gth&&ETF_GTH.has(c.ticker))return {name:'late',key:day+':late'};
  if(gth&&EQUITY_GTH.has(c.ticker))return {name:'curb',key:day+':curb'};
 }
 if(index&&end===clock(16,0)&&ms<clock(17,0))return {name:'curb',key:day+':curb'};
 return null;
}
export function quoteWindow(c,ms,closed=[]){return windowFor(c,ms,closed)?.name||'closed';}
const n=v=>(typeof v==='number'||typeof v==='string')&&String(v).trim()!==''&&Number.isFinite(Number(v))?Number(v):null;
const stamp=v=>typeof v==='string'?Date.parse(v):NaN;
export function assessMidpoint(contract,quote,now=new Date(),closed=[]){
 const time=+now,at=stamp(quote?.quoteAt),bid=n(quote?.optionBidUsd),ask=n(quote?.optionAskUsd);
 const numerical=bid!==null&&ask!==null&&bid>0&&ask>=bid,mid=numerical?(bid+ask)/2:null;
 const q=windowFor(contract,at,closed),current=windowFor(contract,time,closed);
 const out={eligible:false,mid,spreadPct:mid!==null?(ask-bid)/mid*100:null,quoteSession:q?.name||'closed',session:current?.name||'closed',ageMs:Number.isFinite(at)&&Number.isFinite(time)?time-at:null};
 const fail=reason=>({...out,reason});
 if(!contract||!buildOCCSymbol(contract)||quote?.symbol!==buildOCCSymbol(contract))return fail('Exact contract quote unavailable or mismatched');
 if(quote.listingStatus==='not-found')return fail('Provider listing not found');
 if(!numerical)return fail('Missing, zero or crossed bid/ask');
 if(!Number.isFinite(at)||!Number.isFinite(time))return fail('Missing quote timestamp');
 if(at>time)return fail('Quote timestamp is in the future');
 if(time-at>MIDPOINT_MAX_AGE_MS)return fail('Quote older than 120 s');
 if(ask-bid>Math.max(.05,mid*.35))return fail('Spread exceeds strict quality threshold');
 if(!current)return fail('Option session closed or not confirmed eligible');
 if(!q||q.key!==current.key)return fail('Quote is not from the current eligible option session');
 if(quote.quoteQuality==='rejected')return fail('Strict quote quality rejected');
 if(quote.quoteFresh===false)return fail(quote.midpointReason||'Server freshness gate rejected');
 return {...out,eligible:true,reason:'Fresh exact-contract indicative midpoint'};
}
