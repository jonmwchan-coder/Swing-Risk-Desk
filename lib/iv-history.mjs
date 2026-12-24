import {torontoToday,prevSession} from './calendar.mjs';
const key='desk:pricing:v1';
const valid=(x,now)=>Number.isFinite(x?.ivPct)&&x.ivPct>0&&x.ivPct<=1000&&Date.parse(x.ivAt)<=now&&torontoToday(new Date(x.ivAt))>=prevSession(torontoToday(new Date(now)));
export function recover(symbol,data,now=Date.now(),storage){
 if(data&&data.symbol!==symbol)return null;
 if(data?.listingStatus==='not-found')return data;
 try{
  storage??=globalThis.localStorage;
  const rows=JSON.parse(storage.getItem(key)||'[]').filter(x=>typeof x?.symbol==='string'&&/^[A-Z][A-Z0-9.\-]{0,10}\d{6}[CP]\d{8}$/.test(x.symbol)&&valid(x,now));
  const old=rows.find(x=>x.symbol===symbol);
  if(valid(data,now)&&(!old||(Date.parse(data.ivAt)>Date.parse(old.ivAt)||Date.parse(data.ivAt)===Date.parse(old.ivAt)&&(!data.ivLowPct||old.ivLowPct)))){
   const {ivPct,ivAt,ivSource,ivLowPct,ivHighPct,confidence,curve,spotUsd,underlyingAt,quoteAt,optionBidUsd,optionAskUsd}=data;
   if(data.ivAt!==old?.ivAt||data.ivPct!==old?.ivPct||data.ivLowPct!==old?.ivLowPct)storage.setItem(key,JSON.stringify([{symbol,ivPct,ivAt,ivSource,ivLowPct,ivHighPct,confidence,curve,spotUsd,underlyingAt,quoteAt,optionBidUsd,optionAskUsd},...rows.filter(r=>r.symbol!==symbol)].slice(0,80)));
   return data;
  }
  let saved=old;
  if(!saved&&data?.listingStatus==='listed'){
   const k=Number(symbol.slice(-8))/1000;
   for(const row of rows){
    if(row.symbol.slice(0,-8)!==symbol.slice(0,-8)||!Array.isArray(row.curve))continue;
    const [a,b]=row.curve;
    if(valid(a,now)&&valid(b,now)&&a.strike<k&&b.strike>k){
     const w=Math.log(k/a.strike)/Math.log(b.strike/a.strike);
     saved={ivPct:Math.sqrt((1-w)*a.ivPct**2+w*b.ivPct**2),ivAt:new Date(Math.min(Date.parse(a.ivAt),Date.parse(b.ivAt))).toISOString(),ivSource:'saved curve',...(a.ivLowPct||b.ivLowPct?{ivLowPct:Math.sqrt((1-w)*(a.ivLowPct??a.ivPct)**2+w*(b.ivLowPct??b.ivPct)**2),ivHighPct:Math.sqrt((1-w)*(a.ivHighPct??a.ivPct)**2+w*(b.ivHighPct??b.ivPct)**2)}:{})};break;
    }
   }
  }
  const shifted=old&&recenter(old,data);
  if(saved)return {...data,symbol,ivPct:shifted??saved.ivPct,ivLowPct:saved.ivLowPct??null,ivHighPct:saved.ivHighPct??null,ivAt:saved.ivAt,ivSource:shifted?'Cached skew · gap adjusted':'Cached · '+saved.ivSource,confidence:'low',missingIv:false,quoteFresh:data?.quoteFresh??false};
 }catch{} // Storage disabled or quota exceeded.
 return data;
}

// Recenter only a previously observed smile, within its measured strike interval.
// Without a trustworthy pair of spots retain fixed-strike IV.
export function recenter(row,data){
 if(row.ivLowPct)return null;
 const [a,b]=row.curve||[],strike=Number(row.symbol.slice(-8))/1000;
 if(!a||!b||!(a.strike<strike&&strike<b.strike&&a.ivPct>0&&b.ivPct>0)||
  !(row.spotUsd>0&&data?.spotUsd>0)||!(Math.abs(Date.parse(row.underlyingAt)-Date.parse(row.ivAt))<=120000)||
  !(Date.parse(data.underlyingAt)>Date.parse(row.ivAt))||!(Date.now()-Date.parse(data.underlyingAt)<=120000&&Date.parse(data.underlyingAt)<=Date.now()))return null;
 const k=strike*row.spotUsd/data.spotUsd;
 if(k<a.strike||k>b.strike)return null;
 const iv=row.ivPct+(b.ivPct-a.ivPct)*Math.log(k/strike)/Math.log(b.strike/a.strike);
 return iv>0&&iv<=1000?iv:null;
}
