// Bundle this file and the reviewed lib dependency tree for the Desk Edge runtime.
import {createRiskBridgeHandler} from './risk-bridge-handler.mjs';
Deno.serve(createRiskBridgeHandler({
 deskUrl:Deno.env.get('SUPABASE_URL'),
 deskPublicKey:Deno.env.get('SUPABASE_ANON_KEY'),
 deskServiceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
 marketUrl:'https://lcmyjxalriloybgbiwpx.supabase.co',
 marketPublicKey:'sb_publishable_yAtIkTPfisKRLPx0Tpd6jA_ybsdWUMm',
 requireEfficientClient:true,
 compactRiskContext:true,
 compactReceiptContext:true,
 readBudget:true,
 enabled:true // Activation is controlled by private risk_bridge_control, default false.
}));
