// Actual Chromium/DOM smoke test; no production credentials or network writes.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const profile=await mkdtemp(join(tmpdir(),'risk-bridge-chrome-'));
const server=spawn('python3',['-m','http.server','8765','--bind','127.0.0.1'],{stdio:'ignore'});
const chrome=spawn(process.env.CHROME_PATH||'google-chrome',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--remote-debugging-port=9223','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
let ws,seq=0;const jobs=new Map(),exceptions=[];
try{
 let targets;
 for(let n=0;n<80;n++){try{targets=await (await fetch('http://127.0.0.1:9223/json/list')).json();if(targets.some(t=>t.type==='page'))break;}catch{}await wait(200);}
 assert.ok(targets?.some(t=>t.type==='page'),'Chromium debugging endpoint');
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((ok,bad)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',bad,{once:true});});
 ws.addEventListener('message',e=>{const x=JSON.parse(e.data);if(x.id&&jobs.has(x.id)){const {ok,bad}=jobs.get(x.id);jobs.delete(x.id);x.error?bad(Error(x.error.message)):ok(x.result);}if(x.method==='Runtime.exceptionThrown')exceptions.push(x.params.exceptionDetails?.exception?.description||x.params.exceptionDetails?.text||'Unhandled browser exception');});
 const send=(method,params={})=>new Promise((ok,bad)=>{const id=++seq;const timeout=setTimeout(()=>{jobs.delete(id);bad(Error('CDP timeout: '+method));},10000);jobs.set(id,{ok:v=>{clearTimeout(timeout);ok(v)},bad:e=>{clearTimeout(timeout);bad(e)}});ws.send(JSON.stringify({id,method,params}));});
 await send('Runtime.enable');await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['https://*','http://*.com/*','http://*.co/*']});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 await send('Page.navigate',{url:'http://127.0.0.1:8765/'});
 const until=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await wait(150);}throw Error('DOM readiness check timed out: '+expression);};
 await until('!!document.getElementById("riskBridgeIssue") && document.readyState === "complete"');
 await until('document.body.innerText.includes("Swing Risk Desk") || document.title.includes("Swing Risk Desk")');
 const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
 const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
 const title=html.match(/<title>(v\d+\.\d+(?:\.\d+)?) \| Swing Risk Desk<\/title>/);
 assert.ok(title,'current release title exists');
 assert.equal(pkg.version,title[1].slice(1)+(title[1].split('.').length===2?'.0':''));
 assert.equal(await evaluate('document.title'),title[1]+' | Swing Risk Desk','browser title must match the current release');
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  assert.equal(await evaluate('typeof document.getElementById("riskBridgeIssue").onclick === "function" || document.getElementById("riskBridgeSettings").hidden'),true);
 }
 assert.equal(await evaluate('!!document.getElementById("linkedReceiptBanner")&&getComputedStyle(document.getElementById("linkedReceiptBanner")).position==="fixed"'),true);
 // Preview/offline cannot initiate OAuth or send email, but both choices remain readable.
 await evaluate('document.querySelector("[data-tab=settings]").click();true');
 await until('!document.getElementById("view-settings").hidden');
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  assert.equal(await evaluate('document.getElementById("cloudGoogleSignIn").textContent.trim()'), 'Continue with Google');
  assert.equal(await evaluate('document.getElementById("cloudGoogleSignIn").disabled'),true);
  assert.equal(await evaluate('document.getElementById("cloudSignIn").disabled'),true);
  assert.equal(await evaluate('document.getElementById("cloudAuthChoices").getBoundingClientRect().width<=document.documentElement.clientWidth'),true);
  assert.equal(await evaluate('document.getElementById("view-settings").firstElementChild.id'), 'cloudPanel');
  assert.equal(await evaluate('(()=>{const p=document.getElementById("cloudPanel").getBoundingClientRect(),c=document.getElementById("cloudAuthChoices").getBoundingClientRect();return Math.abs((p.left+p.width/2)-(c.left+c.width/2))<2})()'),true);
  assert.equal(await evaluate('document.getElementById("cloudStatus").getBoundingClientRect().top>=document.getElementById("cloudAuthChoices").getBoundingClientRect().bottom'),true);
  assert.equal(await evaluate('document.getElementById("cloudSignedIn").hidden'),true);
 }
 await evaluate('document.querySelector("[data-tab=dashboard]").click();true');
 // Swing planner: exercise real editor controls and automatic sizing.
 await evaluate('document.querySelector("[data-action=toggle-plan-details]").click();true');
 await until('!!document.querySelector("#quickPlanner .quick-risk-row")');
 await evaluate('(()=>{const c=document.querySelector("#quickPlanner .is-expanded");for(const [key,value] of [["price","1"],["plannedLossPct","25"]]){const input=c.querySelector("[name="+key+"]");input.value=value;input.dispatchEvent(new Event("input",{bubbles:true}));}return true})()');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=stress]").readOnly'),true);
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=stress]").value'),"50");
 for(const width of [1280,820,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  assert.equal(await evaluate('(()=>{const row=document.querySelector("#quickPlanner .is-expanded .quick-contract-row");return row.children.length===6&&row.scrollWidth<=row.clientWidth+1})()'),true);
 }
 // All data and times below are synthetic, local-only.
 await send('Page.addScriptToEvaluateOnNewDocument',{source:'(()=>{const NativeDate=Date;class TestDate extends NativeDate{constructor(...a){super(...(a.length?a:[TestDate.now()]))}static now(){return Number(localStorage.getItem("qa-clock"))||NativeDate.now()}};window.Date=TestDate})()'});
 const day='2026-12-11',state={revision:1000,accounts:[{id:'day-test',name:'QA Day',portfolioType:'0dte',equityCad:3500,riskPct:3,perTradeRiskPct:1.5,fx:1.4,roundStep:0,window:1,stressPct:40,mode:'stress',equityCheckpoints:[{date:day,equityCad:3500,realizedPnlCad:0}],intradaySessions:[]}],positions:[],adjustments:[],customClosed:[]};
 const seed=async(stamp,fixture)=>{await evaluate('localStorage.setItem("qa-clock",'+JSON.stringify(String(Date.parse(stamp)))+');localStorage.setItem("swing-risk-desk:data:v1",'+JSON.stringify(JSON.stringify(fixture))+');localStorage.setItem("swing-risk-desk:last-portfolio:v1","day-test");true');await send('Page.reload',{ignoreCache:true});await until('!!document.getElementById("intradayCapForm")');};
 const mode=async value=>evaluate('(()=>{const f=document.getElementById("intradayCapForm");f.elements.allocation.value='+JSON.stringify(value)+';f.elements.allocation.dispatchEvent(new Event("change"));f.requestSubmit();return true})()');
 const daily=async value=>evaluate('(()=>{document.querySelector("[data-tab=settings]").click();const f=document.getElementById("settingsForm");f.elements.riskPct.value='+JSON.stringify(value)+';f.requestSubmit();return true})()');
 const dashboard=()=>evaluate('document.querySelector("[data-tab=dashboard]").click();true');
 const budget=async value=>until('document.getElementById("availableBig")?.textContent.includes('+JSON.stringify(value)+')');
 const allowance=async value=>until('document.querySelector(".intraday-trade-allowance strong")?.textContent.includes('+JSON.stringify(value)+')');
 // Saturday: preview Monday, dropdown and daily limit update immediately.
 await seed('2026-12-12T17:00:00Z',state);
 await budget('105.00');await allowance('52.50');
 await mode('pool');await allowance('105.00');
 assert.equal(await evaluate('JSON.parse(localStorage.getItem("swing-risk-desk:data:v1")).accounts[0].fixedPerTradeRiskPct'),1.5);
 await evaluate('(()=>{const d=document.getElementById("asOfDate");d.value="2026-12-11";d.dispatchEvent(new Event("change"));return true})()');
 await daily('4');await budget('140.00');await dashboard();await allowance('140.00');
 assert.match(await evaluate('document.getElementById("heroSubtitle").textContent'),/Next session/);
 await mode('fixed');await allowance('52.50');
 // Saturday manual close: dashboard stays Saturday, exit is recorded Friday.
 const weekend=structuredClone(state);
 weekend.revision=1500;
 weekend.positions=[{id:'weekend-exit',accountId:'day-test',ticker:'QQQ',strike:500,optionType:'Call',expiry:day,stressPct:40,plannedLossPct:25,fills:[{id:'weekend-buy',date:day,time:'10:00:00',qty:2,price:1,fee:.8,fx:1.4}],exits:[]}];
 await seed('2026-12-12T17:00:00Z',weekend);
 await until('!!document.querySelector("[data-action=close-position][data-id=weekend-exit]")');
 const openExit=()=>evaluate('document.querySelector("[data-action=close-position][data-id=weekend-exit]").click();true');
 await openExit();
 assert.equal(await evaluate('document.getElementById("editorDialog").open'),true);
 assert.equal(await evaluate('document.querySelector("#dialogBody input[name=date]").value'),day);
 assert.equal(await evaluate('document.getElementById("asOfDate").value'),'2026-12-12');
 const exit=async(q,date,time,price)=>evaluate('(()=>{const f=document.querySelector("#dialogBody form");f.elements.qty.value='+JSON.stringify(String(q))+';f.elements.date.value='+JSON.stringify(date)+';f.elements.time.value='+JSON.stringify(time)+';f.elements.price.value='+JSON.stringify(String(price))+';f.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));return true})()');
 const stored=()=>evaluate('JSON.parse(localStorage.getItem("swing-risk-desk:data:v1")).positions.find(p=>p.id==="weekend-exit")');
 await exit(1,'2026-12-12','11:00',.5);
 assert.equal((await stored()).exits.length,0);
 assert.match(await evaluate('document.querySelector("#dialogBody .modal-error").textContent'),/not a NYSE trading session/);
 await exit(1,day,'09:59',.5);
 assert.equal((await stored()).exits.length,0);
 assert.match(await evaluate('document.querySelector("#dialogBody .modal-error").textContent'),/conflicts/);
 await exit(1,day,'11:00',.5);
 let recorded=await stored();
 assert.equal(recorded.exits.length,1);assert.equal(recorded.exits[0].date,day);assert.equal(recorded.exits[0].qty,1);assert.equal(recorded.exits[0].feeEstimated,true);
 assert.equal(await evaluate('document.getElementById("asOfDate").value'),'2026-12-12');
 await openExit();await exit(1,day,'11:01',.5);
 recorded=await stored();assert.equal(recorded.exits.length,2);assert.equal(recorded.exits.reduce((n,e)=>n+e.qty,0),2);
 assert.equal(await evaluate('!!document.querySelector("[data-action=close-position][data-id=weekend-exit]")'),false);
 // Same trade on its live session: use current ET time automatically.
 weekend.revision=1600;
 await seed('2026-12-11T16:30:00Z',weekend);
 await openExit();
 assert.equal(await evaluate('document.querySelector("#dialogBody input[name=date]").value'),day);
 await exit(2,day,'',.5);
 recorded=await stored();assert.equal(recorded.exits.length,1);assert.equal(recorded.exits[0].time,'11:30:00');assert.equal(recorded.exits[0].qty,2);
 // 0DTE and swing use the same five plan fields. Test actual input/save/reopen.
 console.log('QA: shared 0DTE plan fields');
 const noteFixture=structuredClone(weekend);noteFixture.revision=1900;
 await seed('2026-12-11T16:30:00Z',noteFixture);
 const noteBudget=await evaluate('document.getElementById("availableBig").textContent');
 const initial=await stored();
 const keys=['thesis','catalyst','entryReason','managementPlan','notes'];
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  console.log('QA: edit plan '+width);
  await evaluate('document.querySelector("#intradayAttemptsPanel [data-action=edit-position][data-id=weekend-exit]").click();true');
  assert.equal(await evaluate('document.getElementById("editorDialog").open'),true);
  for(const k of keys)assert.equal(await evaluate('!!document.querySelector("#dialogBody textarea[name='+k+']")'),true);
  assert.equal(await evaluate('document.querySelector("#dialogBody textarea[name=notes]").getBoundingClientRect().width<=document.documentElement.clientWidth'),true);
  await evaluate('(()=>{const f=document.querySelector("#dialogBody form");for(const k of '+JSON.stringify(keys)+')f.elements[k].value="QA "+k+" '+width+'";f.requestSubmit();return true})()');
  assert.equal(await evaluate('document.getElementById("editorDialog").open'),false);
 }
 for(const k of keys)assert.equal((await stored())[k],'QA '+k+' 390');
 assert.deepEqual((await stored()).fills,initial.fills);assert.deepEqual((await stored()).exits,initial.exits);
 assert.equal(await evaluate('document.getElementById("availableBig").textContent'),noteBudget);
 console.log('QA: plan details and reload');
 await evaluate('document.querySelector("#intradayAttemptsPanel [data-action=view-position][data-id=weekend-exit]").click();true');
 assert.match(await evaluate('document.querySelector("[data-position=weekend-exit] .journal-timeline").textContent'),/QA thesis 390/);
 assert.match(await evaluate('document.querySelector("[data-position=weekend-exit] .plan-details").textContent'),/QA entryReason 390/);
 await send('Page.reload',{ignoreCache:true});await until('!!document.getElementById("intradayEntryForm")');
 for(const k of keys)assert.equal((await stored())[k],'QA '+k+' 390');
 assert.equal(await evaluate('document.getElementById("availableBig").textContent'),noteBudget);
 console.log('QA: 0DTE compact auto sizing');
 await evaluate('(()=>{const f=document.getElementById("intradayEntryForm");f.elements.price.value="0.25";f.elements.plannedLossPct.value="20";f.elements.plannedLossPct.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=stressPct]").value'),"40");
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=stressPct]").readOnly'),true);
 assert.equal(await evaluate('document.querySelectorAll("#intradayEntryForm .quick-contract-row > label").length'),6);
 for(const width of [1280,820,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  assert.equal(await evaluate('(()=>{const row=document.querySelector("#intradayEntryForm .quick-contract-row");return row.scrollWidth<=row.clientWidth+1})()'),true);
 }
 await evaluate('(()=>{const f=document.getElementById("intradayEntryForm");f.elements.qty.value="7";f.elements.qty.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=qty]").value'),"7");
 await evaluate('document.getElementById("intradayAutoQty").click();true');
 assert.notEqual(await evaluate('document.querySelector("#intradayEntryForm [name=qty]").value'),"7");
 console.log('QA: initial plan on entry');
 await evaluate('(()=>{const f=document.getElementById("intradayEntryForm");f.elements.strike.value="501";f.elements.qty.value="1";f.elements.price.value="1";f.elements.qty.dispatchEvent(new Event("input",{bubbles:true}));for(const k of '+JSON.stringify(keys)+')f.elements[k].value="QA entry "+k;f.elements.notes.dispatchEvent(new Event("input",{bubbles:true}));f.requestSubmit();return true})()');
 const entered=await evaluate('JSON.parse(localStorage.getItem("swing-risk-desk:data:v1")).positions.find(p=>p.strike===501)');
 assert.ok(entered);
 for(const k of keys){assert.equal(entered[k],'QA entry '+k);assert.equal(entered.planHistory[0].changes[k].after,'QA entry '+k);}
 // Monday live, no entry yet: saving a new risk limit must freeze old rules.
 state.revision=2000;
 await seed('2026-12-14T15:00:00Z',state);
 await daily('4');await budget('105.00');
 assert.match(await evaluate('document.getElementById("intradayRulesStatus").textContent'),/Saved for future sessions/);
 assert.equal(await evaluate('JSON.parse(localStorage.getItem("swing-risk-desk:data:v1")).accounts[0].intradaySessions[0].riskPct'),3);
 await dashboard();await mode('pool');await allowance('52.50');
 // Same Monday after close: preview applies saved 4%, flexible; completed view stays at 3%.
 await evaluate('localStorage.setItem("qa-clock",String(Date.parse("2026-12-14T21:00:00Z")));true');
 await budget('140.00');await allowance('140.00');
 assert.match(await evaluate('document.getElementById("heroSubtitle").textContent'),/Next session/);
 await evaluate('document.querySelector("[data-action=view-completed-intraday]").click();true');await budget('105.00');await allowance('52.50');
 await evaluate('document.querySelector("[data-action=today]").click();true');await budget('140.00');
 for(const width of [1280,390]){await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});assert.equal(await evaluate('document.getElementById("intradayCapForm").getBoundingClientRect().width<=document.documentElement.clientWidth'),true);}
 assert.equal(exceptions.length,0,exceptions.join('\n'));
 console.log('Actual Chromium desktop/mobile DOM smoke passed');
}finally{ws?.close();chrome.kill();server.kill();await wait(300);await rm(profile,{recursive:true,force:true});}
