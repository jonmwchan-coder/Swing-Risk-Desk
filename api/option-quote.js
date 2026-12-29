import {assessMidpoint} from '../lib/midpoint-eligibility.mjs';
import {session} from '../lib/valuation.mjs';
import {parsePricingContract,calibrateSet,priceAtIV,reverseIV,qualityQuote,intervalQuote} from '../lib/pricing-calibration.mjs';
/* Optional read-only Alpaca Basic indicative option snapshot. Env-only keys.
   This endpoint never uses trading APIs or places orders. */
const allowedOrigin='https://swing-risk-desk-vercel-v11.vercel.app';
// Opt-in anchor for Market State's missing-IV fallback. Only completed IEX
// bars near the exact option quote time are admissible; never use future bars.
async function historicalAnchor(ticker,quoteAt,headers,now=Date.now()){
 const t=Date.parse(quoteAt);if(!Number.isFinite(t)||t>now||now-t>6*86400000)return null;
 const params=new URLSearchParams({timeframe:'1Min',start:new Date(t-180000).toISOString(),end:new Date(t).toISOString(),feed:'iex',limit:'10'});
 try{
  const r=await fetch('https://data.alpaca.markets/v2/stocks/'+encodeURIComponent(ticker)+'/bars?'+params,{headers,signal:AbortSignal.timeout(4500)});
  if(!r.ok)return null;const body=await r.json();
  const bars=Array.isArray(body.bars)?body.bars:[];
  const candidates=bars.map(b=>({price:Number(b.c),at:Date.parse(b.t)+60000})).filter(b=>Number.isFinite(b.price)&&b.price>0&&Number.isFinite(b.at)&&b.at<=t&&t-b.at<=120000).sort((a,b)=>b.at-a.at);
  return candidates.length?{anchorSpotUsd:candidates[0].price,anchorSpotAt:new Date(candidates[0].at).toISOString()}:null;
 }catch{return null;}
}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store, max-age=0');
 if(req.method!=='GET')return res.status(405).json({error:'GET only'});
 const origin=req.headers?.origin;
 if(origin && origin!==allowedOrigin && !/^http:\/\/localhost:\d+$/.test(origin))return res.status(403).json({error:'Origin not allowed'});
 const symbol=String(req.query?.symbol||'').toUpperCase();
 if(!/^[A-Z][A-Z0-9.\-]{0,10}\d{6}[CP]\d{8}$/.test(symbol))return res.status(400).json({error:'Enter a standard U.S. option contract first.'});
 const id=process.env.ALPACA_DATA_KEY_ID,secret=process.env.ALPACA_DATA_SECRET_KEY;
 if(!id||!secret)return res.status(503).json({code:'NOT_CONFIGURED',error:'One-time free Alpaca Paper Only market-data setup is required. Add server-side API credentials in Vercel Environment Variables; no funded brokerage account is needed.'});
 const headers={'APCA-API-KEY-ID':id,'APCA-API-SECRET-KEY':secret,Accept:'application/json'};
 try{
  const advanced=req.query?.pricing==='1';
  const contract=advanced?parsePricingContract(symbol,true):null;
  const pair=symbol.slice(0,-9)+(symbol.at(-9)==='C'?'P':'C')+symbol.slice(-8);
  const symbols=contract?[symbol,pair].join(','):symbol;
  const optionUrl=`https://data.alpaca.markets/v1beta1/options/snapshots?symbols=${encodeURIComponent(symbols)}&feed=indicative`;
  const stockSymbol=symbol.slice(0,Math.max(1,symbol.search(/\d{6}[CP]\d{8}$/)));
  const stockUrl=`https://data.alpaca.markets/v2/stocks/${encodeURIComponent(stockSymbol)}/trades/latest?feed=iex`;
  const [optionResponse,stockResponse]=await Promise.allSettled([
    fetch(optionUrl,{headers,signal:AbortSignal.timeout(9000)}),
    stockSymbol==='SPXW'?null:fetch(stockUrl,{headers,signal:AbortSignal.timeout(9000)})
  ]);
  if(optionResponse.status!=='fulfilled')throw Error('Option quote service timed out');
  const r=optionResponse.value;
  if(!r.ok){if(r.status===401||r.status===403)return res.status(502).json({error:'Alpaca market-data authorization failed. Check free Basic API credentials and entitlements.'});throw Error('Indicative option snapshot unavailable (HTTP '+r.status+').');}
  const data=await r.json();const snap=data.snapshots?.[symbol]||(req.query?.pricing==='1'?{}:null);
  if(!snap)return res.status(404).json({error:'No indicative snapshot for that exact contract. Enter today’s spot and IV manually.'});
  const numeric=n=>Number.isFinite(Number(n))&&n!==null&&n!==undefined?Number(n):null;
  const b=numeric(snap.latestQuote?.bp),a=numeric(snap.latestQuote?.ap),iv=numeric(snap.impliedVolatility);
  let spot=null,spotAt=null;
  if(stockResponse.status==='fulfilled' && stockResponse.value?.ok){const stock=await stockResponse.value.json();spot=numeric(stock.trade?.p);spotAt=stock.trade?.t||null;}
  const quoteAt=snap.latestQuote?.t||null;

  let anchor=null;
  if(stockSymbol!=='SPXW'&&(req.query?.anchor==='1'||advanced&&contract&&intervalQuote(snap))&&!(iv>0)&&b>0&&a>=b&&Number.isFinite(Date.parse(quoteAt))){
    const qt=Date.parse(quoteAt),st=Date.parse(spotAt);
    if(!(spot>0&&Number.isFinite(st)&&st<=qt&&qt-st<=120000))anchor=await historicalAnchor(stockSymbol,quoteAt,headers);
  }
  let calibrated=null,proxy=null;
  if(advanced&&contract){
    const observations=[{price:spot,at:spotAt},{price:anchor?.anchorSpotUsd,at:anchor?.anchorSpotAt}];
    const set=data.snapshots||{};
    ({calibrated,proxy}=calibrateSet(contract,set,observations));
    if(!calibrated||calibrated.ivLowPct||(req.query?.curve==='1'&&!calibrated.curve&&freshCurveNeeded(contract,calibrated))){
      // One bounded chain request for missing/marginal calibration or explicitly requested fresh curve.
      const params=new URLSearchParams({feed:'indicative',root_symbol:contract.ticker,expiration_date:contract.expiry,strike_price_gte:String(contract.strike*.94),strike_price_lte:String(contract.strike*1.06),limit:'100'});
      try{
        const chain=await fetch('https://data.alpaca.markets/v1beta1/options/snapshots/'+encodeURIComponent(contract.ticker)+'?'+params,{headers,signal:AbortSignal.timeout(3500)});
        if(chain.ok){const body=await chain.json();if(!body.next_page_token&&body.snapshots&&typeof body.snapshots==='object'){
          const combined={...body.snapshots,...set};
          // A chain may expose usable neighboring quotes when the target
          // snapshot is missing IV. One extra prior-time spot, at most.
          if(!anchor&&!calibrated&&stockSymbol!=='SPXW'){
            const timestamps=Object.values(combined).map(s=>intervalQuote(s)).filter(Boolean).map(q=>q.at).sort((a,b)=>b-a);
            const time=timestamps[0];
            if(Number.isFinite(time)&&!(spot>0&&Date.parse(spotAt)<=time&&time-Date.parse(spotAt)<=120000)){
              const sample=await historicalAnchor(stockSymbol,new Date(time).toISOString(),headers);
              if(sample)observations.push({price:sample.anchorSpotUsd,at:sample.anchorSpotAt});
            }
          }
          const result=calibrateSet(contract,combined,observations);calibrated=result.calibrated||calibrated;proxy=result.proxy||proxy;
        }}
      }catch{} // No fabricated IV or unbounded retries.
    }
  }
  // Interpolation alone cannot establish that a contract exists.
  // Exact provider snapshot or active standard metadata must establish identity.
  let listingStatus=snap.latestQuote||snap.latestTrade||iv>0?'listed':'unverified';
  if(advanced&&contract&&listingStatus!=='listed'&&(stockSymbol!=='SPXW'||calibrated)){
    try{
      const check=await fetch('https://paper-api.alpaca.markets/v2/options/contracts/'+encodeURIComponent(symbol),{headers,signal:AbortSignal.timeout(2500)});
      if(check.ok){const row=await check.json();if(row.symbol===symbol&&row.status==='active'&&Number(row.size??100)===100)listingStatus='listed';}
      else if(check.status===404&&contract.ticker!=='SPXW')listingStatus='not-found';
    }catch{}
    if(listingStatus!=='listed')calibrated=null;
  }
  const now=Date.now(),quoteQuality=qualityQuote(snap,now)?'usable':'rejected';
  const assessment=assessMidpoint(contract,{symbol,optionBidUsd:b,optionAskUsd:a,quoteAt,listingStatus,quoteQuality},new Date(now));
  const useProxy=proxy&&(!spot||!Number.isFinite(Date.parse(spotAt))||Date.parse(proxy.at)>Date.parse(spotAt)+30000);
  if(useProxy){spot=proxy.price;spotAt=proxy.at;}
  // Validate provider volatility against its own spread at quote time.
  // Prior marks require their own synchronized spot, never today's gap.
  const historical=assessment.session==='closed'&&assessment.quoteSession==='regular'&&
    calibrated?.ivSource==='Provider IV (quote-time proxy) · historical';
  const current=assessment.eligible&&assessment.session==='GTH'&&
    calibrated?.ivSource==='Provider IV (quote-time proxy)';
  if(advanced&&stockSymbol!=='SPXW'&&listingStatus==='listed'&&(current||historical)&&qualityQuote(snap,now)){
    const qt=Date.parse(quoteAt);
    const paired=x=>x?.price>0&&Date.parse(x.at)<=qt&&qt-Date.parse(x.at)<=30000&&
      session(contract,Date.parse(x.at))===assessment.quoteSession;
    const selected=useProxy?proxy:{price:spot,at:spotAt};
    const source=paired(selected)?selected:historical&&paired(proxy)?proxy:null;
    if(source){
      const mark=priceAtIV(contract,source.price,calibrated.ivPct/100,qt);
      if(Number.isFinite(mark)&&(mark<b-.005||mark>a+.005)){
        const solved=reverseIV(contract,source.price,assessment.mid,qt);
        if(solved!==null)calibrated={...calibrated,ivPct:solved*100,
          ivSource:'Midpoint IV · '+(source===proxy?'parity spot':'IEX spot')+' · provider outside spread'+(historical?' · historical':''),
          confidence:historical||source===proxy?'low':'indicative'};
      }
    }
  }
  return res.status(200).json({
    provider:useProxy?'Indicative · parity spot':'Alpaca Basic indicative options / IEX underlying',quoteType:'INDICATIVE_NOT_OPRA',
    note:'Indicative option prices are modified and not executable OPRA bid/ask; underlying IEX trade is not consolidated NBBO.',
    symbol,optionBidUsd:b!==null&&b>=0?b:null,optionAskUsd:a!==null&&a>=0?a:null,
    ivPct:iv!==null&&iv>0?iv*100:null,thetaPerSharePerDay:numeric(snap.greeks?.theta),
    spotUsd:spot!==null&&spot>0?spot:null,quoteAt,underlyingAt:spotAt,requestedAt:new Date().toISOString(),
    missingIv:iv===null||iv<=0,...(anchor||{}),
    ...(advanced?{ivPct:calibrated?.ivPct??null,ivAt:calibrated?.ivAt??null,ivSource:calibrated?.ivSource??'Unavailable',confidence:calibrated?.confidence??'unavailable',ivLowPct:calibrated?.ivLowPct??null,ivHighPct:calibrated?.ivHighPct??null,listingStatus,missingIv:!calibrated,quoteQuality,quoteFresh:assessment.eligible,midpointReason:assessment.reason,quoteSession:assessment.quoteSession,curve:calibrated?.curve,spotFeed:useProxy?proxy.feed:'iex',session:contract?assessment.session:'unsupported'}:{})
  });
 }catch(err){return res.status(502).json({error:'Free indicative quote unavailable. Enter today’s values manually. ('+String(err.message||'provider error').slice(0,120)+')'});}
}
function freshCurveNeeded(contract,calibrated){
 const time=Date.parse(calibrated.ivAt);
 return session(contract,time)==='regular'&&Date.now()-time<120000&&contract.ticker!=='SPXW';
}
