import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import cloudConfig from '../api/cloud-config.js';
import {createCloudController,readAuthCallbackNotice} from '../lib/cloud.mjs';
import {normalizeLedger} from '../lib/ledger.mjs';

const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const verified={id:owner,email:'owner@example.test',email_confirmed_at:'2026-12-01T00:00:00Z',is_anonymous:false};
const fixture=()=>normalizeLedger({revision:7,accounts:[{id:'day',name:'Day',portfolioType:'0dte',equityCad:3500,fx:1.4,riskPct:3,perTradeRiskPct:1.5,window:1,stressPct:40,mode:'stress'}],positions:[],adjustments:[],customClosed:[]});
const config={privateOwnerId:owner,googleEnabled:true};
const pause=()=>new Promise(r=>setTimeout(r,15));
function setup({session=null,serverUser=verified,serverError=null,settings=config,missing=false,getUser=null}={}){
 let local=fixture(),callback,reads=0,writes=0,validations=0,oauth=[],emails=[],links=[],states=[];
 const client={
  from:()=>{reads++;return {select:()=>({eq:(column,id)=>{assert.equal(column,'user_id');assert.equal(id,owner);return {maybeSingle:async()=>({data:missing?null:{revision:7,state:fixture()},error:null})};}})};},
  rpc:async()=>{writes++;throw Error('Unexpected cloud write');},
  auth:{onAuthStateChange:fn=>{callback=fn;},getSession:async()=>({data:{session:session?{user:session,access_token:'fixture-token'}:null}}),
   getUser:async()=>{validations++;return getUser?getUser():{data:{user:serverUser},error:serverError};},
   signInWithOAuth:async x=>{oauth.push(x);return {data:{provider:'google'},error:null};},
   signInWithOtp:async x=>{emails.push(x);return {data:{},error:null};},
   linkIdentity:async x=>{links.push(x);return {data:{provider:'google'},error:null};},
   signOut:async()=>({error:null})}
 };
 const controller=createCloudController({getState:()=>local,replaceState:s=>{local=s;},saveMergedLocal:()=>{},downloadBackup:()=>{},notify:()=>{},updateStatus:s=>states.push(s),clientOverride:client,authConfigOverride:settings});
 return {controller,oauth,emails,links,states,emit:(u)=>callback('SIGNED_IN',u?{user:u}:null),get reads(){return reads;},get writes(){return writes;},get validations(){return validations;}};
}

test('configuration is opt-in, exposes no secrets and disables production cloud in preview',()=>{
 const keys=['SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','DESK_PRIVATE_OWNER_ID','DESK_GOOGLE_LOGIN_ENABLED','VERCEL_ENV','SUPABASE_SERVICE_ROLE_KEY','GOOGLE_CLIENT_SECRET'];
 const original=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 const request=()=>{const res={setHeader(){},status(n){this.code=n;return this;},json(x){this.body=x;}};cloudConfig({method:'GET'},res);return res;};
 try{
  process.env.SUPABASE_URL='https://example-ref.supabase.co';process.env.SUPABASE_PUBLISHABLE_KEY='sb_publishable_fixture';process.env.SUPABASE_SERVICE_ROLE_KEY='NEVER_SEND_ROLE';process.env.GOOGLE_CLIENT_SECRET='NEVER_SEND_SECRET';process.env.VERCEL_ENV='production';
  delete process.env.DESK_PRIVATE_OWNER_ID;process.env.DESK_GOOGLE_LOGIN_ENABLED='true';
  assert.equal(request().body.googleEnabled,false);
  process.env.DESK_PRIVATE_OWNER_ID='invalid';assert.equal(request().code,503);
  process.env.DESK_PRIVATE_OWNER_ID=owner;const r=request();assert.equal(r.code,200);assert.equal(r.body.privateOwnerId,owner);assert.equal(r.body.googleEnabled,true);assert.doesNotMatch(JSON.stringify(r.body),/NEVER_SEND/);
  process.env.DESK_GOOGLE_LOGIN_ENABLED='false';assert.equal(request().body.googleEnabled,false);
  process.env.VERCEL_ENV='preview';assert.equal(request().code,503);
 }finally{for(const k of keys){if(original[k]===undefined)delete process.env[k];else process.env[k]=original[k];}}
});
test('OAuth and email use only the canonical app redirect; email cannot create accounts',async()=>{
 const prev=globalThis.location;globalThis.location={origin:'https://desk.example.test',pathname:'/untrusted/path',search:'?redirect=https://bad.example'};
 try{
  const x=setup();await x.controller.configure();await x.controller.signInGoogle();await x.controller.signIn('owner@example.test');
  assert.deepEqual(x.oauth,[{provider:'google',options:{redirectTo:'https://desk.example.test/',scopes:'openid email profile',queryParams:{prompt:'select_account'}}}]);
  assert.deepEqual(x.emails,[{email:'owner@example.test',options:{emailRedirectTo:'https://desk.example.test/',shouldCreateUser:false}}]);
  assert.match(x.states.at(-1).message,/same browser and device/);
  const disabled=setup({settings:{privateOwnerId:owner,googleEnabled:false}});await disabled.controller.configure();await assert.rejects(disabled.controller.signInGoogle(),/not enabled/);assert.equal(disabled.oauth.length,0);await disabled.controller.signIn('owner@example.test');assert.equal(disabled.emails.length,1);
 }finally{if(prev===undefined)delete globalThis.location;else globalThis.location=prev;}
});
test('a different Google account is denied before any snapshot read or write',async()=>{
 const x=setup({session:{...verified,id:other}});await x.controller.configure();
 assert.equal(x.controller.ownerId,null);assert.equal(x.controller.ready,false);assert.equal(x.reads,0);assert.equal(x.writes,0);assert.equal(x.validations,0);assert.match(x.states.at(-1).message,/not authorized/);
 await assert.rejects(x.controller.bridgeToken(),/Sign in/);
});
test('a forged or unverified owner session never reaches the ledger',async()=>{
 for(const serverUser of [{...verified,id:other},{...verified,email_confirmed_at:null},{...verified,is_anonymous:true},null]){
  const x=setup({session:verified,serverUser});await x.controller.configure();
  assert.equal(x.validations,1);assert.equal(x.controller.ownerId,null);assert.equal(x.reads,0);assert.equal(x.writes,0);
 }
});
test('an existing verified owner can synchronize the same ledger without changing its identity',async()=>{
 const x=setup({session:verified});await x.controller.configure();
 assert.equal(x.controller.ownerId,owner);assert.equal(x.controller.ready,true);assert.equal(x.validations,1);assert.ok(x.reads>0);assert.equal(x.writes,0);
 assert.equal(await x.controller.bridgeToken(),'fixture-token');
 await x.controller.signOut();assert.equal(x.controller.ownerId,null);
});
test('a private owner missing the original snapshot cannot create a replacement ledger',async()=>{
 const x=setup({session:verified,missing:true});await x.controller.configure();
 assert.equal(x.controller.ready,false);assert.equal(x.writes,0);assert.equal(x.reads,1);
});
test('a sign-out during server identity verification prevents stale callback from reading data',async()=>{
 let release;const pending=new Promise(r=>{release=r;});
 const x=setup({getUser:()=>pending});await x.controller.configure();x.emit(verified);
 await pause();assert.equal(x.validations,1);
 x.emit(null);release({data:{user:verified},error:null});await pause();
 assert.equal(x.controller.ownerId,null);assert.equal(x.controller.ready,false);assert.equal(x.reads,0);assert.equal(x.writes,0);
});
test('email template and app retain the native magic-link target; no external tracking',()=>{
 const template=fs.readFileSync(new URL('../supabase/auth-templates/magic-link.html',import.meta.url),'utf8');
 assert.match(template,/href="\{\{ \.ConfirmationURL \}\}"/);
 assert.doesNotMatch(template,/<script|<img|https?:\/\//i);
 assert.match(template,/same browser and device/);
 const cloud=fs.readFileSync(new URL('../lib/cloud.mjs',import.meta.url),'utf8');
 assert.match(cloud,/flowType:googleEnabled\?'pkce':'implicit'/);
});

test('Google linking is initiated only from the existing verified synchronized owner',async()=>{
 const prev=globalThis.location;globalThis.location={origin:'https://desk.example.test'};
 try{
  const x=setup({session:verified});await x.controller.configure();await x.controller.linkGoogle();
  assert.deepEqual(x.links,[{provider:'google',options:{redirectTo:'https://desk.example.test/',scopes:'openid email profile',queryParams:{prompt:'select_account',login_hint:'owner@example.test'}}}]);
  assert.equal(x.oauth.length,0);assert.equal(x.writes,0);assert.equal(x.controller.ownerId,owner);
  for(const opts of [{},{session:{...verified,id:other}},{session:verified,missing:true},{session:verified,settings:{privateOwnerId:owner,googleEnabled:false}}]){
   const denied=setup(opts);await denied.controller.configure();await assert.rejects(denied.controller.linkGoogle(),/Sign in to your original account/);assert.equal(denied.links.length,0);assert.equal(denied.writes,0);
  }
 }finally{if(prev===undefined)delete globalThis.location;else globalThis.location=prev;}
});
test('verified identity display distinguishes linked Google from an unlinked or mismatched email',async()=>{
 const matching={...verified,identities:[{provider:'email'},{provider:'google',identity_data:{email:verified.email,email_verified:true}}]};
 const wrong={...verified,identities:[{provider:'google',identity_data:{email:'other@example.test',email_verified:true}}]};
 for(const [v,expected] of [[verified,'unlinked'],[matching,'linked'],[wrong,'review']]){
  const x=setup({session:v,serverUser:v});await x.controller.configure();assert.equal(x.states.at(-1).googleIdentity,expected);
  if(expected!=='unlinked'){await assert.rejects(x.controller.linkGoogle(),/already attached/);assert.equal(x.links.length,0);}
 }
});
test('OAuth callback error is translated without reflecting injected content and removed without touching successful auth codes',()=>{
 const url='https://desk.example.test/?error=access_denied&error_code=signup_disabled&error_description=%3Cscript%3E&keep=1#error=access_denied&error_code=signup_disabled';
 const failed=readAuthCallbackNotice(url);
 assert.match(failed.message,/Sign in by email first/);assert.doesNotMatch(failed.message,/<script>/);assert.equal(failed.cleanUrl,'/?keep=1');
 assert.equal(readAuthCallbackNotice('https://desk.example.test/?code=oauthcode'),null);
 assert.equal(readAuthCallbackNotice('https://desk.example.test/#access_token=fixture'),null);
});

test('Google linked status recognizes verified personal Gmail dot variants only',async()=>{
 const cases=[
  ['sample.owner@gmail.com','sampleowner@gmail.com',true,'linked'],
  ['sampleowner@gmail.com','Sample.Owner@GMAIL.COM',true,'linked'],
  ['sampleowner@gmail.com','sample.owner@gmail.com',false,'review'],
  ['sampleowner@gmail.com','different.owner@gmail.com',true,'review'],
  ['sampleowner@gmail.com','sample.owner+tag@gmail.com',true,'review'],
  ['sampleowner@gmail.com','sample.owner@googlemail.com',true,'review'],
  ['sample.owner@example.test','sampleowner@example.test',true,'review'],
  ['sample.owner@gmail.com','sample.owner@gmail.com.example.test',true,'review'],
  ['sample.owner@example.test','sample.owner@example.test',true,'linked'],
  ['sampleowner@gmail.com','',true,'review']
 ];
 for(const [email,googleEmail,emailVerified,expected] of cases){
  const v={...verified,email,identities:[{provider:'email'},{provider:'google',identity_data:{email:googleEmail,email_verified:emailVerified}}]};
  const x=setup({session:v,serverUser:v});await x.controller.configure();
  assert.equal(x.states.at(-1).googleIdentity,expected,email+' / '+googleEmail);
  assert.equal(x.controller.ownerId,owner);assert.equal(x.controller.ready,true);assert.equal(x.writes,0);
 }
});
test('a dot-equivalent email cannot bypass the original owner UUID or verification requirement',async()=>{
 const v={...verified,id:other,email:'sampleowner@gmail.com',identities:[{provider:'google',identity_data:{email:'sample.owner@gmail.com',email_verified:true}}]};
 const denied=setup({session:v,serverUser:v});await denied.controller.configure();
 assert.equal(denied.controller.ownerId,null);assert.equal(denied.controller.ready,false);assert.equal(denied.reads,0);assert.equal(denied.writes,0);
 const mixed={...verified,email:'sampleowner@gmail.com',identities:[{provider:'google',identity_data:{email:'sample.owner@gmail.com',email_verified:true}},{provider:'google',identity_data:{email:'other@gmail.com',email_verified:true}}]};
 const x=setup({session:mixed,serverUser:mixed});await x.controller.configure();
 assert.equal(x.states.at(-1).googleIdentity,'review');assert.equal(x.writes,0);
});
