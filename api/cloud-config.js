// Supabase's public/publishable client key is safe to send to browsers.
// Never send SUPABASE_SERVICE_ROLE_KEY or a database password to the client.
export default function handler(req,res){
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  // Preview is deliberately local-only: test data must never write to the live ledger.
  if(process.env.VERCEL_ENV==='preview'){res.status(503).json({error:'Preview is local-only; cloud sync disabled for safe testing'});return;}
  const url=process.env.SUPABASE_URL||'';
  const anonKey=process.env.SUPABASE_PUBLISHABLE_KEY||process.env.SUPABASE_ANON_KEY||'';
  if(req.method!=='GET'){res.status(405).json({error:'GET only'});return;}
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url)||!anonKey){res.status(503).json({error:'Supabase is not configured'});return;}
  // Google is opt-in only and tied to the original Supabase owner UUID.
  // UUID is an identifier, not an authorization secret. RLS/RPCs still enforce access.
  const owner=(process.env.DESK_PRIVATE_OWNER_ID||'').trim();
  const privateOwnerId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner)?owner.toLowerCase():null;
  if(owner&&!privateOwnerId){res.status(503).json({error:'Private owner configuration is invalid'});return;}
  const googleEnabled=process.env.DESK_GOOGLE_LOGIN_ENABLED==='true'&&!!privateOwnerId;
  res.status(200).json({url,anonKey,privateOwnerId,googleEnabled});
}