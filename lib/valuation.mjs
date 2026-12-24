import {blackScholes,easternClockMs,easternCloseMs} from './option-preview.mjs';
import {torontoToday,isSession,dayOffset} from './calendar.mjs';
const extended=new Set('AAPL AMD AMZN AVGO BABA BAC F GOOG GOOGL HOOD INTC META MRVL MSFT MU NFLX NOK NVDA ORCL PFE PLTR SNDK SPCX TSLA TSM SPY QQQ IWM GLD XLF'.split(' '));
export function session(c,time,closed=[]){
 if(!Number.isFinite(time)||time>=easternCloseMs(c.expiry))return 'closed';
 const day=torontoToday(new Date(time)),clock=(h,m)=>easternClockMs(day,h,m),index=c.ticker==='SPXW';
 if(index&&time>=clock(20,15)&&isSession(dayOffset(day,1),closed))return 'GTH';
 if(!isSession(day,closed))return 'closed';
 if(time<clock(9,25)&&(index||extended.has(c.ticker)&&day>='2026-10-19'&&time>=clock(7,30)))return 'GTH';
 if(time<clock(9,30))return 'closed';
 const end=easternCloseMs(day);
 if(time<end)return 'regular';
 if(time<end+900000&&(index||extended.has(c.ticker)))return 'late';
 if(index&&end===clock(16,0)&&time<clock(17,0))return 'curb';
 return 'closed';
}
// CRR lattice, averaged adjacent depths to reduce strike-grid oscillation.
export function valueOption(args,index=false){
 const {spot:S,strike:K,years:T,iv:v,rate:r=.04,dividend:q=0,type}=args;
 const european=blackScholes(args);
 if(european===null||index||T<=0||type==='Call'&&!q)return european;
 const sign=type==='Call'?1:-1,floor=Math.max(0,sign*(S-K));
 if(T<2/365.2425&&!q)return Math.max(floor,european);
 function tree(n){
  const dt=T/n,u=Math.exp(v*Math.sqrt(dt)),d=1/u,p=(Math.exp((r-q)*dt)-d)/(u-d),disc=Math.exp(-r*dt);
  if(!(p>=0&&p<=1))return Math.max(floor,european);
  const row=new Float64Array(n+1);
  for(let i=n;i>=0;i--){
   let s=S*Math.pow(d,i);
   for(let j=0;j<=i;j++,s*=u*u)row[j]=Math.max(sign*(s-K),i===n?0:disc*((1-p)*row[j]+p*row[j+1]));
  }
  return row[0];
 }
 return Math.max(european,floor,(tree(96)+tree(97))/2);
}
