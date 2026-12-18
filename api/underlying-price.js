// Read-only quote lookup using the existing server-side Alpaca credentials.
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store, max-age=0');
 if(req.method!=='GET')return res.status(405).json({error:'GET only'});
 const ticker=String(req.query?.symbol||'').toUpperCase();
 if(!/^[A-Z][A-Z0-9.\-]{0,11}$/.test(ticker))return res.status(400).json({error:'Enter a U.S. equity ticker.'});
 const id=process.env.ALPACA_DATA_KEY_ID,secret=process.env.ALPACA_DATA_SECRET_KEY;
 if(!id||!secret)return res.status(503).json({error:'Underlying feed unavailable.'});
 const headers={'APCA-API-KEY-ID':id,'APCA-API-SECRET-KEY':secret};
 const feeds=['sip','iex','delayed_sip'];
 const responses=await Promise.allSettled(feeds.map(async feed=>{
  const url='https://data.alpaca.markets/v2/stocks/'+encodeURIComponent(ticker)+'/trades/latest?feed='+feed;
  const response=await fetch(url,{headers,signal:AbortSignal.timeout(5000)});
  if(!response.ok)return null;
  const {trade}=await response.json();
  const time=Date.parse(trade?.t);
  return trade?.p>0&&Number.isFinite(trade.p)&&Number.isFinite(time)&&time<=Date.now()+60000
   ?{ticker,price:trade.p,at:trade.t,feed}:null;
 }));
 const trades=responses.flatMap(result=>result.status==='fulfilled'&&result.value?[result.value]:[]);
 trades.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
 return trades.length?res.status(200).json(trades[0]):res.status(404).json({error:'No underlying trade available.'});
}
