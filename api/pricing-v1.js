// Read-only, owner authenticated. Never forward a Supabase token to a quote provider.
import quote from './option-quote.js';
import {parsePricingContract} from '../lib/pricing-calibration.mjs';
import {quickPremiumModel,impliedQuickUnderlying} from '../lib/quick-premium.mjs';
export default async function pricing(req,res){
 res.setHeader('Cache-Control','private, no-store');
 if(req.method!=='GET')return res.status(405).json({error:'GET only'});
 const {symbol,spot,premium}=req.query||{};
 const c=parsePricingContract(symbol,true);
 if(!c||typeof symbol!=='string'||(spot==null)===(premium==null)||!/^\d{1,7}(\.\d{1,6})?$/.test(spot??premium)||!(Number(spot??premium)>0))return res.status(400).json({error:'Exact OCC symbol and one positive scenario input required'});
 const token=req.headers?.authorization,owner=process.env.DESK_PRIVATE_OWNER_ID,url=process.env.SUPABASE_URL,key=process.env.SUPABASE_PUBLISHABLE_KEY||process.env.SUPABASE_ANON_KEY;
 if(!/^Bearer [A-Za-z0-9._-]{20,8192}$/.test(token)||!owner||!key||!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url))return res.status(401).json({error:'Owner authentication required'});
 try{
  const auth=await fetch(url.replace(/\/$/,'')+'/auth/v1/user',{headers:{apikey:key,Authorization:token},redirect:'error',signal:AbortSignal.timeout(3500)});
  if(!auth.ok||(await auth.json()).id!==owner)return res.status(403).json({error:'Owner only'});
  let status,body;
  await quote({method:'GET',headers:{},query:{symbol,pricing:'1'}},{setHeader(){},status(n){status=n;return this},json(x){body=x}});
  if(status!==200)return res.status(503).json({error:'Market data unavailable'});
  const m=quickPremiumModel(c,{contractSymbol:symbol,preview:body});
  const underlying=spot?Number(spot):impliedQuickUnderlying(m,c,premium);
  const price=m&&underlying>0?m.price(underlying):null;
  return res.status(price>=.01?200:422).json({version:1,symbol,underlying,premium:price,valuationAt:m?.at,ivPct:body.ivPct,ivAt:body.ivAt,source:body.ivSource,confidence:body.confidence,session:body.session,ivLowPct:body.ivLowPct,ivHighPct:body.ivHighPct,quoteDerivedRange:m?.quoteRange&&underlying>0?m.quoteRange(underlying):null,theoretical:true});
 }catch{return res.status(503).json({error:'Pricing unavailable'});}
}
