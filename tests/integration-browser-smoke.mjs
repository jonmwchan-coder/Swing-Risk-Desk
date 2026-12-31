// Actual Chromium/DOM smoke test; no production credentials or network writes.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
// Each run owns its HTTP port, browser profile and ephemeral DevTools port.
const root=new URL('../',import.meta.url);
const launch=(command,args)=>{
 const child=spawn(command,args,{cwd:root,stdio:['ignore','pipe','pipe']});
 let output='',failure;
 const append=chunk=>{output=(output+chunk.toString()).slice(-16000)};
 child.stdout.on('data',append);child.stderr.on('data',append);
 child.on('error',e=>{failure=e;append(e.message)});
 const exited=new Promise(resolve=>child.once('close',resolve));
 return {child,exited,logs:()=>output,check:()=>{if(failure||child.exitCode!==null||child.signalCode!==null)throw Error(command+' exited during startup: '+(failure?.message??child.exitCode??child.signalCode)+'\n'+output)}};
};
async function stop(proc){
 if(!proc)return;
 proc.child.kill('SIGTERM');
 let timer;
 try{await Promise.race([proc.exited,new Promise(resolve=>{timer=setTimeout(resolve,3000)})])}finally{clearTimeout(timer)}
 if(proc.child.exitCode===null&&proc.child.signalCode===null){proc.child.kill('SIGKILL');await proc.exited;}
}
async function poll(label,probe,proc,ms=30000){
 const deadline=Date.now()+ms;let last;
 while(Date.now()<deadline){
  proc.check();
  try{const result=await probe();if(result)return result}catch(e){last=e}
  await wait(150);
 }
 throw Error(label+' timed out'+(last?': '+last.message:'')+'\n'+proc.logs());
}
async function openSocket(url){
 const socket=new WebSocket(url);
 try{
  await new Promise((ok,bad)=>{
   const timer=setTimeout(()=>bad(Error('DevTools WebSocket open timed out')),10000);
   const finish=fn=>e=>{clearTimeout(timer);fn(e)};
   socket.addEventListener('open',finish(ok),{once:true});
   socket.addEventListener('error',finish(()=>bad(Error('DevTools WebSocket open failed'))),{once:true});
   socket.addEventListener('close',finish(()=>bad(Error('DevTools WebSocket closed during startup'))),{once:true});
  });
  return socket;
 }catch(e){socket.close();throw e}
}
let ws,chrome,server,profile,seq=0;
const jobs=new Map(),exceptions=[];
const closeJobs=()=>{for(const job of jobs.values())job.bad(Error('DevTools WebSocket disconnected'));jobs.clear()};
try{
 server=launch('python3',['-u','-c',"from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler; s=ThreadingHTTPServer(('127.0.0.1',0), SimpleHTTPRequestHandler); print('QA_PORT='+str(s.server_port), flush=True); s.serve_forever()"]);
 const port=await poll('Local fixture server',()=>server.logs().match(/QA_PORT=(\d+)/)?.[1],server);
 const base='http://127.0.0.1:'+port;
 await poll('Local fixture HTTP readiness',async()=>{const r=await fetch(base+'/',{signal:AbortSignal.timeout(2000)});await r.text();return r.ok},server);
 // Only infrastructure startup may retry; no DOM assertion or CDP test is retried.
 for(let attempt=1;attempt<=2;attempt++){
  profile=await mkdtemp(join(tmpdir(),'risk-bridge-chrome-'));
  chrome=launch(process.env.CHROME_PATH||'google-chrome',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank']);
  try{
   const target=await poll('Chromium debugging endpoint',async()=>{
    const [devtoolsPort]= (await readFile(join(profile,'DevToolsActivePort'),'utf8')).trim().split(/\r?\n/);
    if(!/^\d+$/.test(devtoolsPort))return;
    const response=await fetch('http://127.0.0.1:'+devtoolsPort+'/json/list',{signal:AbortSignal.timeout(2000)});
    if(!response.ok)throw Error('DevTools HTTP '+response.status);
    return (await response.json()).find(t=>t.type==='page'&&t.webSocketDebuggerUrl);
   },chrome);
   ws=await openSocket(target.webSocketDebuggerUrl);
   console.log('Chromium ready on attempt '+attempt);
   break;
  }catch(e){
   console.error('Chromium startup attempt '+attempt+' failed: '+e.message+'\n'+chrome.logs());
   await stop(chrome);await rm(profile,{recursive:true,force:true});chrome=profile=undefined;
   if(attempt===2)throw e;
  }
 }
 const events=new EventTarget();
 ws.addEventListener('close',closeJobs);ws.addEventListener('error',closeJobs);
 ws.addEventListener('message',e=>{const x=JSON.parse(e.data);if(x.id&&jobs.has(x.id)){const {ok,bad}=jobs.get(x.id);jobs.delete(x.id);x.error?bad(Error(x.error.message)):ok(x.result);}if(x.method==='Runtime.exceptionThrown')exceptions.push(x.params.exceptionDetails?.exception?.description||x.params.exceptionDetails?.text||'Unhandled browser exception');if(x.method)events.dispatchEvent(new Event(x.method));});
 const send=(method,params={})=>new Promise((ok,bad)=>{const id=++seq;const timeout=setTimeout(()=>{jobs.delete(id);bad(Error('CDP timeout: '+method+(params.expression?' :: '+params.expression.slice(0,240):'')));},30000);jobs.set(id,{ok:v=>{clearTimeout(timeout);ok(v)},bad:e=>{clearTimeout(timeout);bad(e)}});try{ws.send(JSON.stringify({id,method,params}));}catch(e){jobs.get(id)?.bad(e);jobs.delete(id)}});
 await send('Runtime.enable');await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['https://*','http://*.com/*','http://*.co/*']});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const loadPage=async(method,params)=>{
  let timer,listener;
  const loaded=new Promise((ok,bad)=>{listener=ok;events.addEventListener('Page.loadEventFired',listener,{once:true});timer=setTimeout(()=>bad(Error('Page load timed out: '+method)),30000)});
  try{await Promise.all([send(method,params),loaded])}finally{clearTimeout(timer);events.removeEventListener('Page.loadEventFired',listener)}
 };
 await loadPage('Page.navigate',{url:base+'/'});
 const until=async expression=>{const deadline=Date.now()+30000;while(Date.now()<deadline){if(await evaluate(expression))return;await wait(150);}throw Error('DOM readiness check timed out: '+expression+'; viewport: '+JSON.stringify(await evaluate('({width:innerWidth,scrollY,active:[...document.querySelectorAll("#deskNav .active")].map(x=>x.dataset),hero:document.querySelector("#riskHero").getBoundingClientRect().bottom,open:document.querySelector("#openPositionsSectionHead").getBoundingClientRect().top,banner:document.querySelector("#compactRisk").getBoundingClientRect().bottom})')));};
 // Assert the field groups, semantic order and lack of row overflow.
 const contractRow=async(scope,expiry,width)=>{
  const names=['ticker','optionType',expiry,'strike','scenarioSpot','price','fee'];
  const result=await evaluate(`(()=>{const scope=document.querySelector(${JSON.stringify(scope)});if(!scope)return {error:'contract scope missing'};const fields=${JSON.stringify(names)}.map(n=>scope.querySelector('[name="'+n+'"]'));if(fields.some(f=>!f))return {error:'contract field missing'};let row=fields[0].parentElement;while(row&&!fields.every(f=>row.contains(f)))row=row.parentElement;if(!row)return {error:'contract row missing'};const groups=fields.map(f=>{while(f.parentElement!==row)f=f.parentElement;return f});return {count:row.children.length,ordered:[...new Set(groups)].every((g,i)=>row.children[i]===g),pair:groups[4]===groups[5]&&Math.abs(fields[4].getBoundingClientRect().top-fields[5].getBoundingClientRect().top)<2,fits:row.scrollWidth<=row.clientWidth+1,visible:fields.every(f=>f.getBoundingClientRect().width>0),desktopAligned:groups.every(g=>Math.abs(g.getBoundingClientRect().top-groups[0].getBoundingClientRect().top)<2)}})()`);
  assert.equal(result.count,names.length-1,scope+' contract groups at '+width+': '+JSON.stringify(result));
  assert.equal(result.ordered,true,scope+' contract field order at '+width);assert.equal(result.pair,true,scope+' same-row price pair at '+width);
  assert.equal(result.fits,true,scope+' contract row overflow at '+width);
  assert.equal(result.visible,true,scope+' visible contract controls at '+width);
  if(width===1280)assert.equal(result.desktopAligned,true,scope+' desktop contract row alignment');
  const clearControls=await evaluate(`(()=>{const root=document.querySelector(${JSON.stringify(scope)});return ['scenarioSpot','price'].map(name=>{const input=root.querySelector('[name="'+name+'"]'),button=input.nextElementSibling,ir=input.getBoundingClientRect(),br=button?.getBoundingClientRect();return {adjacent:button?.matches('button.price-clear-icon')&&br.left>=ir.right-1&&Math.abs((br.top+br.bottom-ir.top-ir.bottom)/2)<2,eraser:!!button?.querySelector('svg path'),color:getComputedStyle(button).color,compact:br.width<=24&&br.height<=30,refresh:button.nextElementSibling?.matches(".price-refresh-icon")&&button.nextElementSibling.getBoundingClientRect().left>=br.right-1}})})()`);
  for(const control of clearControls){assert.equal(control.adjacent,true,scope+' inline clear position');assert.equal(control.eraser,true);assert.equal(control.color,'rgb(154, 192, 200)');assert.equal(control.compact,true);assert.equal(control.refresh,true);}

 };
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
  assert.equal(await evaluate('document.getElementById("settingsSummary").nextElementSibling.id'), 'cloudPanel');
  assert.equal(await evaluate('(()=>{const p=document.getElementById("cloudPanel").getBoundingClientRect(),c=document.getElementById("cloudAuthChoices").getBoundingClientRect();return Math.abs((p.left+p.width/2)-(c.left+c.width/2))<2})()'),true);
  assert.equal(await evaluate('document.getElementById("cloudStatus").getBoundingClientRect().top>=document.getElementById("cloudAuthChoices").getBoundingClientRect().bottom'),true);
  assert.equal(await evaluate('document.getElementById("cloudSignedIn").hidden'),true);
 }
 await evaluate('document.querySelector("[data-tab=dashboard]").click();true');
 // Check actual visible positions, not only HTML order, on every navigation layout.
 const assertDeskNavOrder=async label=>{
  const order=await evaluate(`(()=>{const nav=document.querySelector('#deskNav'),items=[...nav.querySelectorAll('.desk-nav-item')].filter(n=>!n.hidden),keys=items.map(n=>n.dataset.deskSection||n.dataset.tab),bounds=items.map(n=>n.getBoundingClientRect()),horizontal=getComputedStyle(nav).flexDirection==='row';return {keys,visible:bounds.every(r=>r.width>0&&r.height>0),ordered:bounds.every((r,i)=>i===0||(horizontal?r.left>=bounds[i-1].right-1:r.top>=bounds[i-1].bottom-1))}})()`);
  assert.deepEqual(order.keys,['dashboard','open','size','capacity','positions','history','settings'],label+' DOM order');
  assert.equal(order.visible,true,label+' visible buttons');
  assert.equal(order.ordered,true,label+' rendered order');
 };
 // Workspace navigation: real sticky layout, independent preferences and live budget mirror.
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:844,deviceScaleFactor:1,mobile:false});
 await until('document.querySelector("#deskNav").dataset.collapsed==="false"');
 assert.equal(await evaluate('document.querySelectorAll("#deskNav .desk-nav-item").length'),7);
 assert.equal(await evaluate('document.querySelector(".tabs")===null'),true);
 assert.equal(await evaluate('getComputedStyle(document.querySelector("#deskNav")).position'),"sticky");
 assert.equal(await evaluate('Array.from(document.querySelectorAll("#deskNav .desk-nav-label")).every(n=>getComputedStyle(n.parentElement).whiteSpace==="nowrap"&&n.scrollWidth<=n.clientWidth+1)'),true);
 await assertDeskNavOrder('desktop expanded');
 const expandedWidth=await evaluate('document.querySelector("#deskNav").getBoundingClientRect().width');
 await evaluate('document.querySelector("#deskNavToggle").click();true');
 assert.ok(await evaluate('document.querySelector("#deskNav").getBoundingClientRect().width')<expandedWidth);
 await assertDeskNavOrder('desktop collapsed');
 await loadPage('Page.reload',{ignoreCache:true});
 await until('document.querySelector("#deskNav").dataset.collapsed==="true"');
 await evaluate('document.querySelector("#deskNavToggle").click();true');
 await until('document.querySelector("#deskNav").dataset.collapsed==="false"');
 for(const width of [1280,820,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  await until('getComputedStyle(document.querySelector("#deskNav")).position==="'+(width===390?'fixed':'sticky')+'"');
  if(width===820)await until('document.querySelector("#deskNav").dataset.collapsed==="true"');
  await assertDeskNavOrder(width+'px default');
  if(width===820){
   await evaluate('document.querySelector("#deskNavToggle").click();true');
   await until('document.querySelector("#deskNav").dataset.collapsed==="false"');
   await assertDeskNavOrder('tablet expanded');
   await evaluate('document.querySelector("#deskNavToggle").click();true');
   await until('document.querySelector("#deskNav").dataset.collapsed==="true"');
  }
  await evaluate('document.querySelector("#deskNav [data-tab=dashboard]").click();true');
  await until('window.scrollY<2 && document.querySelector("#compactRisk").getAttribute("aria-hidden")==="true"');
  await evaluate('document.querySelector("[data-desk-section=size]").click();true');
  await until('document.querySelector("#compactRisk").getAttribute("aria-hidden")==="false" && document.querySelector("[data-desk-section=size]").getAttribute("aria-current")==="location"');
  assert.equal(await evaluate(`(()=>{const b=document.querySelector('#compactRisk'),h=document.querySelector('#swingQuickSize'),r=b.getBoundingClientRect(),n=document.querySelector('#deskNav').getBoundingClientRect();return r.top>=0&&r.top<30&&r.right<=document.documentElement.clientWidth+1&&r.left>=0&&h.getBoundingClientRect().top>=r.bottom-2&&n.left>=0&&n.right<=document.documentElement.clientWidth+1})()`),true,'sticky banner and target clear at '+width);
  assert.equal(await evaluate(`document.querySelector('#compactAvailable').textContent===document.querySelector('#availableBig').textContent&&document.querySelector('#compactUsed').textContent===document.querySelector('#usedPct').textContent&&document.querySelector('#compactRiskRing').style.background===document.querySelector('#riskRing').style.background`),true);
  assert.equal(await evaluate(`(()=>{const b=document.querySelector('#compactRisk'),r=b.getBoundingClientRect();return [...b.children].every(c=>c.getBoundingClientRect().right<=r.right+1)})()`),true);
  await evaluate('document.querySelector("[data-desk-section=capacity]").click();true');
  await until('document.querySelector("[data-desk-section=capacity]").getAttribute("aria-current")==="location"');
  await evaluate('document.querySelector("#deskNav [data-tab=history]").click();true');
  await until('!document.querySelector("#view-history").hidden&&document.querySelector("#compactRisk").getAttribute("aria-hidden")==="true"');
  await evaluate('document.querySelector("[data-desk-section=open]").click();true');
  await until('!document.querySelector("#view-dashboard").hidden&&document.querySelector("[data-desk-section=open]").getAttribute("aria-current")==="location"');
  await until('(()=>{const r=document.querySelector("#openPositionsSectionHead").getBoundingClientRect(),b=document.querySelector("#compactRisk");return r.top>= (b.classList.contains("is-visible")?b.getBoundingClientRect().bottom-2:0)&&r.top<innerHeight-48})()');
  assert.equal(await evaluate(`(()=>{
   const banner=document.querySelector('#compactRisk').getBoundingClientRect();
   const picker=document.querySelector('#compactPortfolioPicker').getBoundingClientRect();
   const reserved=document.querySelector('#compactReserved').getBoundingClientRect();
   return picker.width>0&&picker.left>=reserved.right&&banner.right-picker.right<16
    &&reserved.top<picker.bottom&&reserved.bottom>picker.top;
  })()`),true,'sticky portfolio aligns right of reserved risk at '+width);
  await evaluate('document.querySelector("#deskNav [data-tab=positions]").click();true');
  assert.equal(await evaluate(`(()=>{
   const bar=document.querySelector('.positions-summary'),picker=document.querySelector('#positionsPortfolioPicker');
   const fields=[document.querySelector('#positionsBudget'),...document.querySelector('#positionsUnrealized').children,picker];
   return getComputedStyle(bar).position==='sticky'&&fields.every(field=>field.getBoundingClientRect().right<=bar.getBoundingClientRect().right)
    &&fields.every(field=>field.offsetTop+field.offsetHeight/2>=picker.offsetTop&&field.offsetTop+field.offsetHeight/2<=picker.offsetTop+picker.offsetHeight);
  })()`),true,'positions budget and performance share one row at '+width);
  console.log('Workspace navigation passed at '+width+'px');
 }
 await evaluate('document.querySelector("#deskNav [data-tab=dashboard]").click();true');
 // Navigation was asserted above; establish an explicit stable scroll origin for the next fixture.
 await until('!document.querySelector("#view-dashboard").hidden');
 await evaluate('(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));window.scrollTo({top:0,behavior:"instant"});return true})()');
 await until('window.scrollY<2');
 // Swing planner: exercise real editor controls and automatic sizing.
 for(const width of [1280,1024,820,768,690,390,320]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<=390});
  assert.equal(await evaluate(`(()=>{const strip=document.querySelector('#plannerSummaryStrip'),items=[...strip.children],r=strip.getBoundingClientRect();return items.length===8&&strip.scrollWidth<=strip.clientWidth+1&&items.every(item=>{const b=item.getBoundingClientRect();return b.width>0&&b.left>=r.left&&b.right<=r.right&&item.scrollWidth<=item.clientWidth+1&&[...item.children].every(text=>getComputedStyle(text).whiteSpace==="nowrap")})})()`),true,'all summary tiles fit at '+width);
 }
 // A real pointer gesture must survive a planner synchronization redraw between down and up.
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  for(const expanded of [true,false]){
   // Wait for the viewport and scroll to settle, then capture the actual pressed
   // element (not a reference obtained before CDP delivers the pointer event).
   await evaluate(`(async()=>{document.querySelector('#quickPlanner [data-action=toggle-plan-details]').scrollIntoView({block:'center',behavior:'instant'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));window.qaPressedToggle=null;document.addEventListener('pointerdown',e=>{window.qaPressedToggle=e.target.closest('[data-action=toggle-plan-details]')},{capture:true,once:true});return true})()`);
   const {x,y,hit}=await evaluate(`(()=>{const t=document.querySelector('#quickPlanner [data-action=toggle-plan-details]'),r=t.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,hit:document.elementFromPoint(x,y)?.closest('[data-action=toggle-plan-details]')===t}})()`);
   assert.equal(hit,true,'toggle hit-test at '+width);
   await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
   await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
   assert.equal(await evaluate('!!window.qaPressedToggle?.isConnected'),true,'native pointerdown reaches the toggle at '+width);
   await evaluate(`(()=>{const key='swing-risk-desk:planning-board:v3',raw=localStorage.getItem(key);dispatchEvent(new StorageEvent('storage',{key,newValue:raw}));return true})()`);
   assert.equal(await evaluate('window.qaPressedToggle.isConnected'),true,'sync must not detach pressed +/- at '+width);
   await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
   assert.equal(await evaluate('document.querySelector("#quickPlanner [data-action=toggle-plan-details]").getAttribute("aria-expanded")'),String(expanded),'one click toggles at '+width);
  }
 }
 await send('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
 await evaluate('document.querySelector("[data-action=toggle-plan-details]").click();true');
 await until('!!document.querySelector("#quickPlanner [data-draft-id] [name=plannedLossPct]")');
 await evaluate('(()=>{const c=document.querySelector("#quickPlanner [data-draft-id]:has([name=plannedLossPct])");for(const [key,value] of [["price","1"],["plannedLossPct","25"]]){const input=c.querySelector("[name="+key+"]");input.value=value;input.dispatchEvent(new Event("input",{bubbles:true}));}return true})()');
 assert.equal(await evaluate('document.querySelector("#quickPlanner [data-draft-id]:has([name=plannedLossPct]) [name=stress]").readOnly'),true);
 assert.equal(await evaluate('document.querySelector("#quickPlanner [data-draft-id]:has([name=plannedLossPct]) [name=stress]").value'),"50");
 assert.match(await evaluate('getComputedStyle(document.querySelector(".draft-idea.is-expanded .draft-compact-line")).justifyContent'),/^(flex|flow)-end$/);
 for(const width of [1280,820,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  await contractRow("#quickPlanner [data-draft-id]:has([name=plannedLossPct])","listedExpiry",width);
  assert.equal(await evaluate(`(()=>{const c=document.querySelector('.draft-idea.is-expanded'),t=c.querySelector('.draft-toggle'),i=c.querySelector('.draft-ticker'),n=c.querySelector('.draft-idea-name'),x=c.querySelector('.draft-remove');const tr=t.getBoundingClientRect(),ir=i.getBoundingClientRect(),xr=x.getBoundingClientRect();return t.textContent==='−'&&t.getAttribute('aria-expanded')==='true'&&tr.right<=ir.left&&xr.left>tr.right&&Math.abs(tr.top-xr.top)<2&&parseFloat(getComputedStyle(n).fontSize)<parseFloat(getComputedStyle(i).fontSize)&&xr.right<=c.getBoundingClientRect().right})()`),true,'separate left collapse and upper-right delete controls at '+width);

 }
 // A bid snapshots the premium and stays visible until manually cleared.
 await evaluate('(()=>{const c=document.querySelector(".draft-idea.is-expanded"),p=c.querySelector("[name=price]");for(const [name,value] of [["ticker","TSLA"],["expiry","2099-12-31"],["strike","390"]]){const input=c.querySelector("input[name="+name+"]");input.value=value;input.dispatchEvent(new Event("input",{bubbles:true}));}p.value="5.20";p.dispatchEvent(new Event("input",{bubbles:true}));const q=c.querySelector("[name=qty]");q.value="1";q.dispatchEvent(new Event("input",{bubbles:true}));c.querySelector(".draft-bid-toggle").click();p.value="6.25";p.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
 assert.equal(await evaluate('document.querySelector(".draft-bid-toggle").getAttribute("aria-pressed")'),"true");
 assert.match(await evaluate('document.querySelector(".draft-idea.is-expanded [data-idea-stressed-loss]").textContent'),/^Stressed loss 50% · USD .*CAD /);

 assert.equal(await evaluate('document.querySelector(".draft-bid-pill").textContent'),"Bid 5.20");
 assert.equal(await evaluate('document.querySelectorAll("#accountSelect option .portfolio-bid-count").length'),1);
 assert.equal(await evaluate('document.querySelector("#accountSelect selectedcontent .portfolio-bid-count").textContent'),"1");
 assert.deepEqual(await evaluate(`['selectedcontent','option[selected]'].map(selector=>{
  const style=getComputedStyle(document.querySelector('#accountSelect '+selector+' .portfolio-bid-count'));
  return [style.backgroundColor,style.color];
 })`),[['rgb(184, 128, 0)','rgb(255, 255, 255)'],['rgb(184, 128, 0)','rgb(16, 35, 45)']]);
 assert.equal(await evaluate('document.getElementById("plannerActiveBidCount").textContent'),"1");
 assert.equal(await evaluate('document.getElementById("plannerActiveBidPremium").textContent'),"CAD $728.00");
 assert.equal(await evaluate('document.querySelector("#plannerSummaryStrip .planner-summary-chip:last-child").textContent'),"ACTUAL RISK LEFTCAD $225.00");

 assert.equal(await evaluate('getComputedStyle(document.querySelector(".draft-idea.is-expanded .draft-ticker")).color'),"rgb(255, 223, 120)");
 await evaluate('document.querySelector(".draft-idea.is-expanded .draft-toggle").click();true');
 await evaluate('window.restoreCssSupports=CSS.supports;CSS.supports=(...args)=>args[1]==="base-select"?false:window.restoreCssSupports.apply(CSS,args);document.getElementById("accountSelect").dispatchEvent(new Event("change"));true');
 assert.deepEqual(await evaluate(`(()=>{const picker=document.querySelector('#portfolioFallback'),trigger=picker.querySelector('summary'),closed=trigger.querySelector('.portfolio-bid-count');trigger.click();const option=picker.querySelector('button[aria-current=true]'),open=option.querySelector('.portfolio-bid-count'),right=(row,badge)=>row.getBoundingClientRect().right-badge.getBoundingClientRect().right<30;return [closed.textContent,getComputedStyle(closed).backgroundColor,getComputedStyle(open).backgroundColor,getComputedStyle(closed).color,getComputedStyle(open).color,right(trigger,closed),right(option,open)]})()`),['1','rgb(184, 128, 0)','rgb(184, 128, 0)','rgb(255, 255, 255)','rgb(16, 35, 45)',true,true]);
 await evaluate('document.querySelector("#portfolioFallbackOptions button[aria-current=true]").click();CSS.supports=window.restoreCssSupports;document.getElementById("accountSelect").dispatchEvent(new Event("change"));true');
 for(const width of [1280,820,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  const layout=await evaluate(`(()=>{const c=document.querySelector('.draft-idea'),i=c.querySelector('.draft-identity').getBoundingClientRect(),b=c.querySelector('.draft-bid-pill').getBoundingClientRect();return {rightGap:i.right-b.right,leftGap:b.left-i.left,width:innerWidth}})()`);
  assert.ok(Math.abs(layout.rightGap)<2&&layout.leftGap>=0,'collapsed bid ends at the right edge at '+width+' '+JSON.stringify(layout));
 }
 await loadPage('Page.reload',{ignoreCache:true});
 await until('document.querySelector(".draft-bid-pill")?.textContent==="Bid 5.20"');
 await evaluate('document.querySelector(".draft-idea .draft-toggle").click();document.querySelector(".draft-bid-toggle").click();true');
 assert.equal(await evaluate('document.querySelector(".draft-bid-toggle").getAttribute("aria-pressed")'),"false");
 assert.equal(await evaluate('!!document.querySelector("#accountSelect selectedcontent .portfolio-bid-count")'),false);
 assert.equal(await evaluate('document.getElementById("plannerActiveBidCount").textContent'),"0");
 await evaluate('(()=>{const idea=document.querySelector(".draft-idea.is-expanded");for(const [name,value] of [["price","50"],["qty","1"]]){const input=idea.querySelector("[name="+name+"]");input.value=value;input.dispatchEvent(new Event("input",{bubbles:true}));}idea.querySelector(".draft-bid-toggle").click();return true})()');
 for(const width of [829,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  const compact=await evaluate(`(()=>{
   const card=document.querySelector('.draft-idea.is-expanded');
   const qty=card.querySelector('[name=qty]').getBoundingClientRect();
   const hint=card.querySelector('[data-qty-extra]');
   const extra=hint.getBoundingClientRect();
   const planned=card.querySelector('[data-idea-loss]').getBoundingClientRect();
   const stressed=card.querySelector('[data-idea-stressed-loss]').getBoundingClientRect();
   return {hint:hint.textContent,inline:extra.left>=qty.right&&extra.top<qty.bottom&&extra.right<=card.getBoundingClientRect().right,
    lossesInline:planned.top===stressed.top,manualVisible:card.innerText.includes('Manual premium'),
    duplicate:card.querySelector('[data-sizing]').textContent.includes('more risk room')};
  })()`);
  assert.match(compact.hint,/^\+\$[\d,.]+ for \+1 con$/);
  assert.equal(compact.inline,true,'shortfall beside quantity at '+width);
  if(width===829)assert.equal(compact.lossesInline,true,'loss summaries share one row at tablet width');
  assert.equal(compact.manualVisible,false);
  assert.equal(compact.duplicate,false);
 }
 assert.equal(await evaluate('(()=>{const amount=document.querySelector("#plannerSummaryStrip .planner-risk-negative");return amount?.textContent.startsWith("CAD -$")&&getComputedStyle(amount).color===getComputedStyle(document.querySelector(".planner-summary-strip")).getPropertyValue("--red").trim().replace(/^#([a-f0-9]{6})$/i,(_,hex)=>"rgb("+hex.match(/../g).map(x=>parseInt(x,16)).join(", ")+")")})()'),true);
 await evaluate('document.querySelector(".draft-bid-toggle").click();true');

 // Draft management stays on the local board; none of these actions records a trade.
 assert.equal(await evaluate('document.querySelector("#planSortSelect").value'),"modified");
 assert.ok(await evaluate('document.querySelector("[data-action=add-plan-idea]").getBoundingClientRect().height>=44'));
 const ledgerBefore=await evaluate('localStorage.getItem("swing-risk-desk:data:v1")');
 const firstIdea=await evaluate('document.querySelector("#quickPlanner .draft-idea").dataset.draftId');
 await evaluate('document.querySelector("[data-action=add-plan-idea]").click();true');
 const secondIdea=await evaluate('document.querySelector("#quickPlanner .draft-idea").dataset.draftId');
 assert.notEqual(secondIdea,firstIdea);
 assert.equal(await evaluate('document.querySelectorAll("#quickPlanner .draft-idea.is-expanded").length'),1);
 await evaluate('Array.from(document.querySelectorAll("[data-action=toggle-plan-details]")).find(b=>b.dataset.planId==='+JSON.stringify(firstIdea)+').click();true');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .draft-idea.is-expanded").dataset.draftId'),firstIdea);
 await evaluate('(()=>{const n=document.querySelector(".draft-idea.is-expanded input[name=name]");n.value="Synthetic updated idea";n.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
 await evaluate('document.querySelector("#planSortSelect").dispatchEvent(new Event("change"));true');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .draft-idea").dataset.draftId'),secondIdea,'editing preserves the existing row slot on rerender');
 // Deleting an active idea requires a separate explicit confirmation.
 await evaluate('document.querySelector(".draft-idea.is-expanded [data-action=remove-plan-idea]").click();true');
 assert.equal(await evaluate('document.querySelector("#ideaDeleteDialog").open'),true);
 await evaluate('document.querySelector("#ideaDeleteDialog button[value=cancel]").click();true');
 await until('!document.querySelector("#ideaDeleteDialog").open');
 assert.equal(await evaluate('document.querySelectorAll("#quickPlanner .draft-idea").length'),2);
 const toggleLeft=await evaluate('document.querySelector(".draft-idea.is-expanded .draft-toggle").getBoundingClientRect().left');
 await evaluate('document.querySelector(".draft-idea.is-expanded [data-action=toggle-plan-details]").click();true');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .draft-toggle").textContent'),"+");
 assert.equal(await evaluate('document.querySelector("#quickPlanner .draft-toggle").getAttribute("aria-expanded")'),"false");
 assert.equal(await evaluate('document.querySelector("#quickPlanner .draft-toggle").getBoundingClientRect().left'),toggleLeft);
 assert.equal(await evaluate('document.querySelectorAll("#quickPlanner .draft-idea").length'),2);

 assert.equal(await evaluate('document.querySelector("#quickPlanner .draft-idea").dataset.draftId'),firstIdea);
 assert.equal(await evaluate('document.querySelectorAll("#quickPlanner .draft-idea.is-expanded").length'),0);
 assert.equal(await evaluate('getComputedStyle(document.querySelector(".draft-idea.is-collapsed .draft-metrics")).display'),"none");
 await loadPage('Page.reload',{ignoreCache:true});
 await until('!!document.querySelector("#quickPlanner .draft-idea")');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .draft-idea").dataset.draftId'),firstIdea);
 assert.equal(await evaluate('document.querySelectorAll("#quickPlanner .draft-idea.is-expanded").length'),0);
 await evaluate('(()=>{document.querySelector("#quickPlanner [data-action=toggle-plan-details]").click();const idea=document.querySelector(".draft-idea.is-expanded");for(const name of ["price","qty"]){const input=idea.querySelector("[name="+name+"]");input.value="1";input.dispatchEvent(new Event("input",{bubbles:true}));}return true})()');
 const ideaCost=()=>evaluate('document.querySelector("#plannerSummaryStrip .planner-summary-chip:nth-child(2) strong").textContent');
 assert.notEqual(await ideaCost(),"CAD $0.00");
 await evaluate('document.querySelector(".draft-idea.is-expanded [data-action=park-plan-idea]").click();document.querySelector("[data-action=open-saved-ideas]").click();document.querySelector("[data-action=delete-saved-idea]").click();true');
 assert.equal(await ideaCost(),"CAD $0.00","saved ideas are excluded immediately");
 assert.equal(await evaluate('document.querySelector("#ideaDeleteDialog").open'),true);
 await evaluate('document.querySelector("#ideaDeleteDialog button[value=cancel]").click();true');
 await until('!document.querySelector("#ideaDeleteDialog").open');
 assert.ok(await evaluate('!!document.querySelector("[data-action=delete-saved-idea]")'));
 await evaluate('document.querySelector("[data-action=delete-saved-idea]").click();document.querySelector("#ideaDeleteDialog button[value=delete]").click();true');
 await until('!document.querySelector("[data-action=delete-saved-idea]")');
 assert.equal(await evaluate('localStorage.getItem("swing-risk-desk:data:v1")'),ledgerBefore);
 // All data and times below are synthetic, local-only.
 await send('Page.addScriptToEvaluateOnNewDocument',{source:'(()=>{const NativeDate=Date;class TestDate extends NativeDate{constructor(...a){super(...(a.length?a:[TestDate.now()]))}static now(){return Number(localStorage.getItem("qa-clock"))||NativeDate.now()}};window.Date=TestDate})()'});
 const day='2026-12-11',state={revision:1000,accounts:[{id:'day-test',name:'QA Day',portfolioType:'0dte',equityCad:3500,riskPct:3,perTradeRiskPct:1.5,fx:1.4,roundStep:0,window:1,stressPct:40,mode:'stress',equityCheckpoints:[{date:day,equityCad:3500,realizedPnlCad:0}],intradaySessions:[]}],positions:[],adjustments:[],customClosed:[]};
 const seed=async(stamp,fixture)=>{await evaluate('localStorage.setItem("qa-clock",'+JSON.stringify(String(Date.parse(stamp)))+');localStorage.setItem("swing-risk-desk:data:v1",'+JSON.stringify(JSON.stringify(fixture))+');localStorage.setItem("swing-risk-desk:last-portfolio:v1","day-test");true');await loadPage('Page.reload',{ignoreCache:true});await until('!!document.getElementById("intradayCapForm")');};
 const mode=async value=>evaluate('(()=>{const f=document.getElementById("intradayCapForm");f.elements.allocation.value='+JSON.stringify(value)+';f.elements.allocation.dispatchEvent(new Event("change"));f.requestSubmit();return true})()');
 const daily=async value=>evaluate('(()=>{document.querySelector("[data-tab=settings]").click();const f=document.getElementById("settingsForm");f.elements.riskPct.value='+JSON.stringify(value)+';f.requestSubmit();return true})()');
 const dashboard=()=>evaluate('document.querySelector("[data-tab=dashboard]").click();true');
 const budget=async value=>until('document.getElementById("availableBig")?.textContent.includes('+JSON.stringify(value)+')');
 const allowance=async value=>until('document.querySelector(".intraday-trade-allowance strong")?.textContent.includes('+JSON.stringify(value)+')');
 // Saturday: preview Monday, dropdown and daily limit update immediately.
 await seed('2026-12-12T17:00:00Z',state);
 for(const width of [1280,820,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  assert.equal(await evaluate(`(()=>{const o=document.querySelector('#dashboardOpenSection').getBoundingClientRect(),q=document.querySelector('#intradayPanel').getBoundingClientRect(),a=document.querySelector('#intradayAttemptsPanel').getBoundingClientRect();return o.height>0&&q.height>0&&a.height>0&&o.bottom<=q.top&&q.bottom<=a.top})()`),true,'0DTE open positions precede sizing and attempts at '+width);
 }
 assert.equal(await evaluate('document.querySelector("[data-desk-section=capacity]").hidden'),true);
 assert.equal(await evaluate('document.querySelector("[data-desk-section=open]").getAttribute("aria-label")'),"Open intraday");
 assert.match(await evaluate('document.querySelector("#compactRiskStatus").textContent'),/Preview.*not spendable/);
 assert.equal(await evaluate('document.querySelector("#compactAvailable").textContent===document.querySelector("#availableBig").textContent'),true);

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
 const swingFixture=structuredClone(weekend);
 swingFixture.revision=1400;
 swingFixture.accounts.push({...state.accounts[0],id:'swing-test',name:'QA Swing',portfolioType:'swing'});
 const partial={...weekend.positions[0],id:'partial-swing',accountId:'swing-test',expiry:'2026-12-18'};
 await send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
  const original=window.fetch.bind(window);
  window.fetch=(url,...args)=>{
   if(typeof url!=='string'||!url.startsWith('/api/option-quote?'))return original(url,...args);
   const symbol=new URL(url,location.href).searchParams.get('symbol');
   return Promise.resolve(Response.json({symbol,optionBidUsd:1.4,optionAskUsd:1.6,spotUsd:495,ivPct:40,quoteAt:'2026-12-11T20:59:00Z'}));
  };
 })()`});
 const sale={id:'swing-exit',date:day,time:'11:00:00',qty:1,price:1,fee:.8,fx:1.4};
 swingFixture.positions.push({...partial,exits:[sale]},
  {...partial,id:'closed-swing',exits:[{...sale,id:'full-exit',qty:2}]});
 await seed('2026-12-12T17:00:00Z',swingFixture);
 assert.deepEqual(await evaluate(`[...document.querySelectorAll('#accountSelect option')].map(o=>o.querySelector('.portfolio-swing-count')?.textContent??null)`),[null,'1']);
 await evaluate(`const supports=CSS.supports.bind(CSS);CSS.supports=(...args)=>args[1]==='base-select'?false:supports(...args);document.getElementById('accountSelect').dispatchEvent(new Event('change'));true`);
 assert.equal(await evaluate(`!!document.querySelector('#portfolioFallbackTrigger .portfolio-swing-count')`),false);
 await evaluate(`document.querySelector('#portfolioFallbackTrigger').click();document.querySelector('[data-portfolio-id="swing-test"]').click();document.querySelector('#portfolioFallbackTrigger').click();true`);
 assert.deepEqual(await evaluate(`['#portfolioFallbackTrigger','#portfolioFallbackOptions [aria-current="true"]'].map(selector=>{const badge=document.querySelector(selector+' .portfolio-swing-count'),style=getComputedStyle(badge);return [badge.textContent,style.backgroundColor,style.color,style.width]})`),[
  ['1','rgb(20, 117, 71)','rgb(255, 255, 255)','20px'],
  ['1','rgb(20, 117, 71)','rgb(255, 255, 255)','20px']
 ]);
 // Swing exposure uses all open positions, never changes spendable risk, and filters locally.
 await until('document.querySelector("#heroExposurePct").textContent.startsWith("0%")');
 assert.equal(await evaluate('document.querySelector("#dashboardMetricGrid").hidden'),true);
 assert.equal(await evaluate('document.querySelector("#openExposurePanel").hidden'),false);
 const baselineRisk=await evaluate('document.querySelector("#availableBig").textContent');
 await evaluate(`(()=>{const original=window.fetch.bind(window);window.exposureRequests=0;window.fetch=(url,...args)=>{
  if(typeof url==='string'&&url.startsWith('/api/option-quote?')&&new URL(url,location.href).searchParams.get('symbol')==='QQQ261218C00500000'){
   window.exposureRequests++;return Promise.resolve(Response.json({symbol:'QQQ261218C00500000',optionBidUsd:0.3,optionAskUsd:0.5,quoteAt:'2026-12-12T17:00:00Z'}));
  }
  return original(url,...args);
 };window.restoreExposureFetch=()=>window.fetch=original;document.querySelector('#dashboardRefresh button').click();return true})()`);
 await until('parseFloat(document.querySelector("#heroExposurePct").textContent)>0');
 assert.equal(await evaluate('window.exposureRequests'),1);
 assert.equal(await evaluate('document.querySelector("#availableBig").textContent'),baselineRisk);
 assert.equal(await evaluate('document.querySelector("#heroExposurePct").textContent'),await evaluate('document.querySelector("#compactExposurePct").textContent'));
 await evaluate('document.querySelector("#exposureRows [data-id=partial-swing]").click();true');
 assert.match(await evaluate('document.querySelector("#heroExposureLabel").textContent'),/QQQ LOSS/);
 assert.equal(await evaluate('document.querySelector("#exposureRows [data-id=partial-swing]").getAttribute("aria-pressed")'),'true');
 await evaluate('document.querySelector("#exposureRows [data-action=filter-exposure]:not([data-id])").click();document.querySelector("#openExposurePanel summary").click();true');
 assert.equal(await evaluate('document.querySelector("#openExposurePanel").open'),false);
 await evaluate('document.querySelector("#openExposurePanel summary").click();window.restoreExposureFetch();document.querySelector("#compactDashboardRefresh button").click();true');
 await until('document.querySelector("#heroExposurePct").textContent.startsWith("0%")');
 assert.equal(await evaluate('document.querySelector("#availableBig").textContent'),baselineRisk);
 await evaluate(`(()=>{
  document.querySelector('#quickPlanner .draft-toggle').click();
  const card=document.querySelector('#quickPlanner .is-expanded');
  for(const [name,value] of [['ticker','QQQ'],['expiry','2026-12-18'],['strike','501'],['price','1.50'],['qty','']]){
   const input=card.querySelector('input[name="'+name+'"]');
   input.value=value;
   input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  card.querySelector('[data-action="analyze-idea"]').click();
  return true;
 })()`);
 assert.equal(await evaluate('document.querySelector("#optionPreview").hidden'),true);
 assert.match(await evaluate('document.querySelector("[data-analysis-error]").textContent'),/Additional Qty/);
 assert.equal(await evaluate('document.querySelector("#quickPlanner [name=qty]").getAttribute("aria-invalid")'),'true');
 assert.equal(await evaluate('getComputedStyle(document.querySelector("[data-analysis-error]")).color'),'rgb(253, 155, 147)');
 await evaluate(`(()=>{
  const qty=document.querySelector('#quickPlanner [name="qty"]');
  qty.value='0';qty.dispatchEvent(new Event('input',{bubbles:true}));
  return true;
 })()`);
 assert.equal(await evaluate('document.querySelector("[data-analysis-error]").hidden'),false);
 assert.match(await evaluate('document.querySelector("#quickPlanner [data-qty-extra]").textContent'),/Enter qty|for \+1 con/);
 await evaluate('document.querySelector("#quickPlanner .draft-preview-btn").click();true');
 assert.equal(await evaluate('document.querySelector("#optionPreview").hidden'),true);
 await evaluate(`(()=>{
  const card=document.querySelector('#quickPlanner .is-expanded');
  for(const [name,value] of [['strike','500'],['qty','3']]){
   const input=card.querySelector('input[name="'+name+'"]');
   input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  return true;
 })()`);
 await evaluate('document.querySelector("#quickPlanner .draft-preview-btn").click();true');
 // v3.69.0 added explicit scenario bases. With a positive proposed add, the default is Proposed purchase, not Current holdings.
 await until('document.querySelector("#optionPreview [data-desk-mode=buy]")?.getAttribute("aria-pressed")==="true"');
 assert.match(await evaluate('document.querySelector("[data-analysis-basis]").textContent'),/Planned quantity3 contracts/);
 await evaluate('document.querySelector("#optionPreview [data-desk-mode=add]").click();true');
 assert.match(await evaluate('document.querySelector("[data-analysis-basis]").textContent'),/Combined quantity4 contracts/);
 await evaluate('document.querySelector("#optionPreview [data-desk-mode=held]").click();true');
 await until('document.querySelector("#optionPreviewResults")?.textContent.includes("Held position cost incl. fees")');
 assert.match(await evaluate('document.querySelector("[data-analysis-basis]").textContent'),/Held quantity1 contractEntry premium \/ shareUSD \$1\.00Cost incl\. feesUSD \$100\.40/);
 await evaluate(`(()=>{
  const target=document.querySelector('#optionPreview [name="target-price"]');
  target.value='510';target.dispatchEvent(new Event('input',{bubbles:true}));
  return true;
 })()`);
 assert.match(await evaluate('document.querySelector("#optionPreviewResults .preview-return")?.textContent'),/%$/);
 assert.match(await evaluate('document.querySelector("#optionPreviewResults").textContent'),/USD \$100\.40/);
 for(const [close,width] of [['toggle-plan-details',1280],['close-option-preview',390]]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  await evaluate('document.querySelector("#optionPreviewResults").scrollIntoView({block:"start",behavior:"instant"});true');
  assert.equal(await evaluate('document.querySelector("#quickPlanner .draft-toggle").getAttribute("aria-expanded")'),'false');
  assert.equal(await evaluate('document.querySelector("#quickPlanner .draft-preview-btn").getBoundingClientRect().width'),0);
  assert.equal(await evaluate('document.querySelector("#quickPlanner .is-collapsed").classList.contains("is-active")'),false);
  assert.equal(await evaluate('document.querySelector(".studio-contract-strike").nextElementSibling.matches(".studio-account-identity")'),true);
  assert.equal(await evaluate('document.querySelector("[data-analysis-basis]").scrollWidth<=document.querySelector("[data-analysis-basis]").clientWidth'),true);
  await evaluate(`document.querySelector('[data-action="${close}"]').click();true`);
  assert.equal(await evaluate('document.querySelector("#optionPreview").hidden'),true);
  assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=scenarioSpot]")!==null'),true);
  await until(`(()=>{
   const bounds=id=>document.getElementById(id).getBoundingClientRect();
   const card=document.querySelector('#quickPlanner .is-expanded .draft-head').getBoundingClientRect();
   return card.top>=Math.max(bounds('compactRisk').bottom,bounds('plannerSummaryStrip').bottom)&&card.bottom<innerHeight;
  })()`);
  if(close==='toggle-plan-details')await evaluate('document.querySelector("#quickPlanner .draft-preview-btn").click();true');
 }
 await evaluate(`(()=>{
  const card=document.querySelector('#quickPlanner .is-expanded');
  for(const [name,value] of [['name','Breakout above prior high'],['strike','510'],['price','0.20'],['qty','1']]){
   const field=card.querySelector('input[name="'+name+'"]');
   field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  card.querySelector('[data-action="plan-to-position"]').click();
  return true;
 })()`);
 assert.equal(await evaluate('document.querySelector("#editorDialog textarea[name=thesis]").value'),'Breakout above prior high');
 await evaluate('document.querySelector("#editorDialog").close();true');
 await evaluate('document.querySelector("#deskNav [data-tab=settings]").click();true');
 assert.equal(await evaluate('document.querySelector("#settingsPortfolioTrigger .portfolio-swing-count").textContent'),'1');
 for(const width of [1280,820,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  await evaluate('window.scrollTo({top:480,behavior:"instant"});true');
  assert.equal(await evaluate(`(()=>{
   const bar=document.querySelector('#settingsSummary').getBoundingClientRect();
   const save=document.querySelector('#savePortfolioSettings').getBoundingClientRect();
   const picker=document.querySelector('#settingsPortfolioPicker').getBoundingClientRect();
   return bar.top>=0&&bar.top<24&&save.right<picker.left
    &&Math.abs((bar.left+bar.right-save.left-save.right)/2)<2;
  })()`),true,'sticky settings controls align at '+width);
 }
 assert.equal(await evaluate('document.querySelector("#savePortfolioSettings").disabled'),true);
 const editSettingsName=value=>evaluate(`(()=>{
  const input=document.querySelector('#settingsForm [name=name]');
  input.value=${JSON.stringify(value)};
  input.dispatchEvent(new Event('input',{bubbles:true}));
  return document.querySelector('#savePortfolioSettings').disabled;
 })()`);
 assert.equal(await editSettingsName('QA Swing Updated'),false);
 assert.equal(await editSettingsName('QA Swing'),true);
 assert.equal(await editSettingsName('QA Swing Updated'),false);
 await evaluate('document.querySelector("#savePortfolioSettings").click();true');
 await until('document.querySelector("#toast").classList.contains("show")&&document.querySelector("#toast").textContent==="Settings saved."');
 assert.equal(await evaluate('document.querySelector("#savePortfolioSettings").disabled'),true);
 assert.equal(await evaluate('document.querySelector("#settingsPortfolioTrigger").title'),'QA Swing Updated');
 await until('!document.querySelector("#toast").classList.contains("show")');
 await evaluate('document.querySelector("#deskNav [data-tab=positions]").click();true');
 await until('document.querySelector("#positionsUnrealized").textContent.includes("USD $49.60")');
 assert.match(await evaluate('document.querySelector("#positionsUnrealized").textContent'),/Portfolio impact\s*\+2\.0%/);
 assert.ok(await evaluate('!!document.querySelector("#positionsUnrealized [data-action=refresh-portfolio]")'),'portfolio quote refresh is present');
 assert.deepEqual(await evaluate(`(()=>{
  const card=document.querySelector('#positionsFull [data-position="partial-swing"]'),toggle=card.querySelector('.pos-toggle');
  const visibleActions=()=>[...card.querySelectorAll('.pos-actions button')].filter(b=>b.getClientRects().length).map(b=>b.dataset.action);
  const actions=visibleActions(),collapsedHeight=card.getBoundingClientRect().height;
  toggle.click();
  const expanded=toggle.getAttribute('aria-expanded')==='true'&&card.getBoundingClientRect().height>collapsedHeight&&visibleActions().includes('analyze-position');
  toggle.click();
  return [actions,expanded,toggle.getAttribute('aria-expanded'),card.querySelector('.pos-badge').textContent];
 })()`),[['close-position','add-fill','edit-position','add-note','see-transactions'],true,'false','1 OPEN']);
 await evaluate(`document.querySelector('#positionsPortfolioTrigger').click();document.querySelector('#positionsPortfolioOptions [data-portfolio-id="day-test"]').click();true`);
 assert.equal(await evaluate('document.querySelector("#positionsPortfolioTrigger").title'),'QA Day');
 assert.match(await evaluate('document.querySelector("#positionsUnrealized").textContent'),/0\/1 quoted/);
 await evaluate(`document.querySelector('#positionsPortfolioTrigger').click();document.querySelector('#positionsPortfolioOptions [data-portfolio-id="swing-test"]').click();true`);
 await evaluate(`document.querySelector('#deskNav [data-tab="positions"]').click();document.querySelector('[data-position="partial-swing"] [data-action="see-transactions"]').click();document.querySelector('[data-position="partial-swing"] [data-action="edit-buy-fill"]').click();true`);
 await evaluate(`(()=>{const form=document.querySelector('#dialogBody form');form.elements.price.value='1.5';form.requestSubmit();return true})()`);
 assert.equal(await evaluate(`document.querySelector('#editorDialog').open`),false);
 assert.deepEqual(await evaluate(`(()=>{const p=JSON.parse(localStorage.getItem('swing-risk-desk:data:v1')).positions.find(p=>p.id==='partial-swing');return [p.fills[0].price,p.exits[0].qty,p.journalEntries.at(-1).kind]})()`),[1.5,1,'Buy fill correction']);
 await evaluate(`document.querySelector('[data-desk-section="size"]').click();true`);
 await until('document.getElementById("compactRisk").classList.contains("is-visible")');
 await evaluate(`document.getElementById('compactPortfolioTrigger').click();document.querySelector('#compactPortfolioOptions [data-portfolio-id="day-test"]').click();true`);
 assert.equal(await evaluate(`document.getElementById('compactPortfolioTrigger').title`),'QA Day');
 assert.equal(await evaluate(`document.getElementById('accountSelect').value`),'day-test');
 assert.equal(await evaluate(`document.getElementById('compactPortfolioPicker').open`),false);
 await seed('2026-12-12T17:00:00Z',weekend);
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
 await loadPage('Page.reload',{ignoreCache:true});await until('!!document.getElementById("intradayEntryForm")');
 for(const k of keys)assert.equal((await stored())[k],'QA '+k+' 390');
 assert.equal(await evaluate('document.getElementById("availableBig").textContent'),noteBudget);
 console.log('QA: 0DTE compact auto sizing');
 await evaluate('(()=>{const f=document.getElementById("intradayEntryForm");f.elements.price.value="0.25";f.elements.plannedLossPct.value="20";f.elements.plannedLossPct.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=stressPct]").value'),"40");
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=stressPct]").readOnly'),true);
 for(const width of [1280,820,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  await contractRow("#intradayEntryForm","expiry",width);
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
 // Deliberately finish a quote while the user is entering an underlying scenario.
 // The fixture must be newer than the prior recovery snapshot, otherwise the
 // real recovery confirmation intentionally blocks the browser.
 swingFixture.revision=3000;
 await seed('2026-12-14T14:13:00Z',swingFixture);
 console.log('QA: premarket premium and typing focus');
 await evaluate(`(()=>{const select=document.getElementById('accountSelect');select.value='swing-test';select.dispatchEvent(new Event('change'));document.querySelector('[data-action=add-plan-idea]').click();const card=document.querySelector('#quickPlanner .is-expanded');
  for(const [name,value] of [['ticker','TSLA'],['expiry','2026-12-18'],['strike','390']]){const input=card.querySelector('input[name='+name+']');input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}
  const original=window.fetch.bind(window);window.fetch=(url,...args)=>{
   if(typeof url==='string'&&url.startsWith('/api/underlying-price?')&&url.includes('TSLA'))return Promise.resolve(Response.json({ticker:'TSLA',price:390,at:new Date().toISOString(),feed:'iex'}));
   if(typeof url==='string'&&url.startsWith('/api/option-quote?')&&url.includes('TSLA'))return new Promise(resolve=>{window.qaResolveQuote=(iv,stale=false)=>resolve(Response.json({symbol:'TSLA261218C00390000',optionBidUsd:4,optionAskUsd:5.65,spotUsd:390,ivPct:iv,ivAt:stale?'2026-12-11T20:59:00Z':new Date().toISOString(),quoteAt:stale?'2026-12-11T20:59:00Z':new Date().toISOString(),quoteFresh:!stale,quoteQuality:'usable',session:'GTH'}));});
   return original(url,...args);
  };
  card.querySelector('[data-action=refresh-draft-premium]').click();return true;
 })()`);
 await until('typeof window.qaResolveQuote==="function"');
 await evaluate('window.qaResolveQuote(null);true');
 await until('!document.querySelector("#quickPlanner .is-expanded [data-action=refresh-draft-premium]").disabled');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=price]").value'),'4.825');
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-model-premium]").textContent'),/Indicative mid/);
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-quote-diagnostics]").textContent'),/Qualified exact-contract quote/);
 await evaluate('window.qaResolveQuote=null;document.querySelector("#quickPlanner .is-expanded [data-action=refresh-draft-premium]").click();true');
 await until('typeof window.qaResolveQuote==="function"');
 await evaluate('window.qaResolveQuote(null,true);true');
 await until('!document.querySelector("#quickPlanner .is-expanded [data-action=refresh-draft-premium]").disabled');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=price]").value'),'');
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-model-premium]").textContent'),/Estimate unavailable/);
 await evaluate('window.qaResolveQuote=null;document.querySelector("#quickPlanner .is-expanded [data-action=refresh-draft-premium]").click();true');
 await until('typeof window.qaResolveQuote==="function"');
 await evaluate('window.qaResolveQuote(45,true);true');
 await until('Number(document.querySelector("#quickPlanner .is-expanded [name=price]").value)>0');
 assert.notEqual(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=price]").value'),'4.825');
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-pricing-model-detail]").textContent'),/IV ±20%/);
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded .draft-quote-detail").open'),false);
 assert.doesNotMatch(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-model-premium]").textContent'),/IV/);
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-model-premium]").textContent'),/9:30 AM ET/);
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  await evaluate(`(()=>{window.qaResolveQuote=null;const card=document.querySelector('#quickPlanner .is-expanded');card.querySelector('[data-action=refresh-draft-premium]').click();const spot=card.querySelector('[name=scenarioSpot]');spot.focus();spot.value='39';spot.dispatchEvent(new Event('input',{bubbles:true}));window.qaSpot=spot;return true})()`);
  await until('typeof window.qaResolveQuote==="function"');
  await evaluate('window.qaResolveQuote(45,true);true');
  await until('Number(document.querySelector("#quickPlanner .is-expanded [name=price]").value)>0 || !document.querySelector("#quickPlanner .is-expanded [data-action=refresh-draft-premium]").disabled');
  assert.equal(await evaluate('window.qaSpot.isConnected&&document.activeElement===window.qaSpot'),true,'quote must not detach focused spot at '+width);
  await evaluate('window.qaSpot.value="391.25";window.qaSpot.dispatchEvent(new Event("input",{bubbles:true}));true');
  assert.equal(await evaluate('document.activeElement===window.qaSpot&&Number(document.querySelector("#quickPlanner .is-expanded [name=price]").value)>0'),true);
  await evaluate('window.qaSpot.blur();true');
  await until('!window.qaSpot.isConnected');
  assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=scenarioSpot]").value'),"391.25");
 }
 // A completed quote must not rebuild a different field the user is editing.
 // Preserve the actual input and text selection at desktop and phone widths.
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  for(const name of ['name','ticker','optionType','strike','plannedLossPct','stressMultiple','qty','fee']){
   await evaluate(`(()=>{window.qaResolveQuote=null;const card=document.querySelector('#quickPlanner .is-expanded');card.querySelector('[data-action=refresh-draft-premium]').click();const field=card.querySelector('[name='+${JSON.stringify(name)}+']');field.focus();if(field.name==='name'){field.value='Typing a trade thesis';field.dispatchEvent(new Event('input',{bubbles:true}));field.setSelectionRange(7,12);}window.qaEditing=field;window.qaEditingValue=field.value;return true})()`);
   await until('typeof window.qaResolveQuote==="function"');
   await evaluate('window.qaResolveQuote(45,true);true');
   await until('!document.querySelector("#quickPlanner .is-expanded [data-action=refresh-draft-premium]").disabled');
   assert.equal(await evaluate('window.qaEditing.isConnected&&document.activeElement===window.qaEditing&&window.qaEditing.value===window.qaEditingValue'),true,'quote must preserve focused '+name+' at '+width);
   if(name==='name')assert.equal(await evaluate('window.qaEditing.selectionStart===7&&window.qaEditing.selectionEnd===12'),true,'quote must preserve text selection');
   await evaluate('window.qaEditing.blur();true');
   await until('!window.qaEditing.isConnected');
  }
 }
 // Clearing either side is a scenario, not a fill; consecutive opposite
 // clears restore data-first pricing even though both fields were populated.
 await evaluate(`(()=>{const card=document.querySelector('#quickPlanner .is-expanded');card.querySelector('[data-clear-field=premium]').click();return true})()`);
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=scenarioSpot]").value'),'391.25');
 assert.ok(Number(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=price]").value'))>0);
 await evaluate('window.qaResolveQuote=null;document.querySelector("#quickPlanner .is-expanded [data-clear-field=underlying]").click();true');
 await until('typeof window.qaResolveQuote==="function"');
 await evaluate('window.qaResolveQuote(45);true');
 await until('document.querySelector("#quickPlanner .is-expanded [name=price]").value==="4.825"');
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-model-premium]").textContent'),/Indicative mid/);
 await evaluate('document.querySelector("#quickPlanner .is-expanded [data-clear-field=underlying]").click();true');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=price]").value'),'4.825');
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-model-premium]").textContent'),/Reference premium.*sizing only/);
 // Independent fresh-market refresh controls and one-shot directional cue.
 await evaluate('window.qaResolveQuote=null;document.querySelector("#quickPlanner .is-expanded [data-refresh-field=underlying]").click();true');
 await until('typeof window.qaResolveQuote==="function"');
 await evaluate('window.qaResolveQuote(45);true');
 await until('document.querySelector("#quickPlanner .is-expanded [data-price-direction]").dataset.priceDirection==="underlying"');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=scenarioSpot]").value'),'390');
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-underlying-source]").textContent'),/Market underlying/);
 assert.notEqual(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=price]").value'),'4.825');
 await evaluate('window.qaResolveQuote=null;document.querySelector("#quickPlanner .is-expanded [data-refresh-field=price]").click();true');
 await until('typeof window.qaResolveQuote==="function"');
 await evaluate('window.qaResolveQuote(45);true');
 await until('document.querySelector("#quickPlanner .is-expanded [data-price-direction]").dataset.priceDirection==="price"');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=price]").value'),'4.825');
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-model-premium]").textContent'),/Indicative mid.*sizing only/);
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=price]").classList.contains("price-source-once")'),true);
 assert.equal(await evaluate('getComputedStyle(document.querySelector("#quickPlanner .is-expanded [name=price]")).animationIterationCount'),'1');
 // Replay the user's real missing-IV 0DTE quote with mock calibration, then
 // distinguish an unavailable listing from a listed but rejected quote.
 await seed('2026-12-24T14:05:52Z',{...swingFixture,revision:3500});
 await evaluate(`(()=>{const select=document.getElementById('accountSelect');select.value='swing-test';select.dispatchEvent(new Event('change'));document.querySelector('[data-action=add-plan-idea]').click();
  const card=document.querySelector('#quickPlanner .is-expanded'),original=window.fetch.bind(window);
  window.fetch=(url,...args)=>{
   if(typeof url!=='string')return original(url,...args);
   if(url.startsWith('/api/underlying-price?')&&url.includes('RDDT'))return Promise.resolve(Response.json({ticker:'RDDT',price:116,at:'2026-12-24T13:49:05Z',feed:'delayed_sip'}));
   if(url.startsWith('/api/option-contract?')&&url.includes('RDDT')){
    const symbol=new URL(url,location.href).searchParams.get('symbol');
    return Promise.resolve(symbol==='RDDT261224C00115000'?Response.json({symbol,validated:true}):Response.json({code:'CONTRACT_NOT_FOUND',error:'Not listed'},{status:404}));}
   if(url.startsWith('/api/option-quote?')&&url.includes('RDDT'))return Promise.resolve(Response.json({symbol:'RDDT261224C00115000',listingStatus:'listed',optionBidUsd:1.05,optionAskUsd:1.51,quoteFresh:false,quoteQuality:'rejected',ivPct:46.0525955,ivLowPct:35.62306596,ivHighPct:56.40613274,ivAt:'2026-12-23T20:59:59.669Z',quoteAt:'2026-12-23T20:59:59.669Z',confidence:'low',spotUsd:115.445,underlyingAt:'2026-12-23T20:59:48.813Z'}));
   return original(url,...args);
  };
  for(const [name,value] of [['ticker','RDDT'],['expiry','2026-12-24'],['strike','115']]){const input=card.querySelector('input[name='+name+']');input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}
  card.querySelector('[data-action=refresh-draft-premium]').click();return true;})()`);
 await until('document.querySelector("#quickPlanner .is-expanded [name=price]").value==="1.1005"');
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-model-premium]").textContent'),/9:30 AM ET.*Low confidence/);
 assert.match(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-pricing-model-detail]").textContent'),/Historical bid\/ask IV range/);
 await evaluate('document.querySelector("#quickPlanner .is-expanded .draft-quote-detail").open=true');
 const details=await evaluate('document.querySelector("#quickPlanner .is-expanded [data-quote-diagnostics]").textContent');
 assert.match(details,/Raw bid \/ ask.*\$1\.05 \/ \$1\.51/);
 assert.match(details,/older than 120 s|Spread exceeds/);
 assert.match(details,/Displayed premium.*\$1\.1005/);
 assert.match(details,/Midpoint unavailable; IV-based model used/);

 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=strike]").classList.contains("strike-not-listed")'),false);
 await evaluate(`(()=>{const strike=document.querySelector('#quickPlanner .is-expanded [name=strike]');strike.value='115.123';strike.dispatchEvent(new Event('input',{bubbles:true}));strike.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
 await until('document.querySelector("#quickPlanner .is-expanded [name=strike]").classList.contains("strike-not-listed")');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [name=price]").value'),'');
 assert.equal(await evaluate('document.querySelector("#quickPlanner .is-expanded [data-action=plan-to-position]").disabled'),true);
 // Same model in the 0DTE risk form, with actual fill protection.
 await seed('2026-12-23T14:15:21Z',{...swingFixture,revision:4000});
 await evaluate(`(()=>{const f=document.getElementById('intradayEntryForm');
  const original=window.fetch.bind(window);window.fetch=(url,...args)=>{
   if(typeof url==='string'&&url.startsWith('/api/underlying-price?')&&url.includes('TSLA'))return Promise.resolve(Response.json({ticker:'TSLA',price:390,at:new Date().toISOString(),feed:'iex'}));
   if(typeof url==='string'&&url.startsWith('/api/option-quote?')&&url.includes('TSLA'))return Promise.resolve(Response.json({symbol:'TSLA261223P00385000',optionBidUsd:4,optionAskUsd:5.65,ivPct:window.qa0dteFallback?60:null,ivAt:window.qa0dteFallback?'2026-12-22T20:59:00Z':new Date().toISOString(),quoteAt:window.qa0dteFallback?'2026-12-22T20:59:00Z':new Date().toISOString(),quoteFresh:!window.qa0dteFallback,quoteQuality:'usable',session:'GTH'}));
   return original(url,...args);
  };
  for(const [name,value] of [['ticker','TSLA'],['optionType','Put'],['strike','385'],['plannedLossPct','20']]){f.elements[name].value=value;f.elements[name].dispatchEvent(new Event('input',{bubbles:true}));}
  f.querySelector('#intradayOpeningRefresh').click();return true;
 })()`);
 await until('document.querySelector("#intradayEntryForm [name=price]").value==="4.825"');
 assert.match(await evaluate('document.querySelector("[data-intraday-premium-source]").textContent'),/Indicative mid.*sizing only/);
 assert.match(await evaluate('document.querySelector("#intradayEntryForm [data-quote-diagnostics]").textContent'),/Qualified exact-contract quote/);
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [data-price-direction]").dataset.priceDirection'),"price");
 await evaluate('(()=>{const f=document.querySelector("#intradayEntryForm");f.elements.qty.value="1";f.elements.qty.dispatchEvent(new Event("input",{bubbles:true}));f.requestSubmit();return true})()');
 assert.match(await evaluate('document.querySelector("#intradayEntryForm .modal-error").textContent'),/actual broker fill/);
 await evaluate('window.qa0dteFallback=true;document.querySelector("#intradayOpeningRefresh").click();true');
 await until('document.querySelector("#intradayEntryForm [name=price]").value==="0.7724"');
 assert.match(await evaluate('document.querySelector("#intradayOpeningResult").textContent'),/IV 60.0%/);
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm .draft-quote-detail").open'),false);
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=price]").value'),'0.7724');
 assert.match(await evaluate('document.querySelector("[data-intraday-premium-source]").textContent'),/9:30 AM ET/);
 await evaluate('(()=>{const f=document.getElementById("intradayEntryForm");f.elements.qty.value="1";f.elements.qty.dispatchEvent(new Event("input",{bubbles:true}));f.requestSubmit();return true})()');
 assert.match(await evaluate('document.querySelector("#intradayEntryForm .modal-error").textContent'),/actual broker fill/);
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  await contractRow('#intradayEntryForm','expiry',width);
  await evaluate('(()=>{const f=document.getElementById("intradayEntryForm");f.elements.scenarioSpot.value="391";f.elements.scenarioSpot.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
  assert.ok(Number(await evaluate('document.querySelector("#intradayEntryForm [name=price]").value'))<0.7724);
  await evaluate('(()=>{const f=document.getElementById("intradayEntryForm");f.elements.price.value="0.7724";f.elements.price.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
  assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=scenarioSpot]").value'),'390.00');
  assert.match(await evaluate('document.querySelector("[data-intraday-spot-source]").textContent'),/Est. underlying/);
 }

 // Underlying refresh gets current stock and models even if midpoint exists.
 await evaluate('window.qa0dteFallback=true;document.querySelector("[data-refresh-intraday-price=underlying]").click();true');
 await until('document.querySelector("#intradayEntryForm [data-price-direction]").dataset.priceDirection==="underlying"&&!document.querySelector("#intradayOpeningRefresh").disabled');
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=scenarioSpot]").value'),'390');
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=price]").value'),'0.7724');
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=scenarioSpot]").classList.contains("price-source-once")'),true);
 await evaluate('(()=>{const f=document.getElementById("intradayEntryForm");f.elements.price.value="0.7724";f.elements.price.dispatchEvent(new Event("input",{bubbles:true}));return true})()');
 // A manually typed premium stays the anchor until the opposite clear.
 await evaluate('document.querySelector("[data-clear-intraday-price=underlying]").click();true');
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=scenarioSpot]").value'),'390.00');
 assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=price]").value'),'0.7724');
 await evaluate('window.qa0dteFallback=false;document.querySelector("[data-clear-intraday-price=premium]").click();true');
 await until('document.querySelector("#intradayEntryForm [name=price]").value==="4.825"');
 await evaluate('document.querySelector("[data-clear-intraday-price=underlying]").click();true');
 assert.match(await evaluate('document.querySelector("[data-intraday-premium-source]").textContent'),/Reference premium.*sizing only/);
 await evaluate('(()=>{const f=document.querySelector("#intradayEntryForm");f.elements.qty.value="1";f.elements.qty.dispatchEvent(new Event("input",{bubbles:true}));f.requestSubmit();return true})()');
 assert.match(await evaluate('document.querySelector("#intradayEntryForm .modal-error").textContent'),/actual broker fill/);

 // 0DTE uses the swing studio controls above the contract fields, including
 // a compact identity during analysis and restoration without losing a manual fill.
 for(const width of [1280,820,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  await evaluate(`(()=>{const f=document.querySelector('#intradayEntryForm');for(const [name,value] of [['price','4.25'],['qty','1']]){f.elements[name].value=value;f.elements[name].dispatchEvent(new Event('input',{bubbles:true}));}return true})()`);
  assert.equal(await evaluate(`(()=>{const a=document.querySelector('#intradayAnalyze'),c=document.querySelector('#intradayChain'),f=document.querySelector('#intradayEntryForm [name=ticker]');return a.classList.contains('draft-preview-btn')&&c.classList.contains('draft-chain-btn')&&a.getBoundingClientRect().bottom<=f.getBoundingClientRect().top&&c.getBoundingClientRect().right<=innerWidth})()`),true,'0DTE studio controls fit above entry at '+width);
  await evaluate('document.querySelector("#intradayAnalyze").click();true');
  await until('!document.querySelector("#optionPreview").hidden&&document.querySelector("#intradayEntryFields").hidden');
  assert.equal(await evaluate('document.querySelector("#intradayAnalyze").textContent'),'Hide %');
  assert.equal(await evaluate('document.querySelector("#intradayExpand").hidden'),false);
  await evaluate('document.querySelector("#optionPreview [data-action=close-option-preview]").click();true');
  assert.equal(await evaluate('document.querySelector("#intradayEntryFields").hidden'),false);
  assert.equal(await evaluate('document.querySelector("#intradayEntryForm [name=price]").value'),'4.25');
  assert.equal(await evaluate('document.querySelector("#intradayAnalyze").textContent'),'Analyze %');
  await evaluate('document.querySelector("#intradayChain").click();true');
  assert.equal(await evaluate('document.querySelector("#intradayChain").textContent'),'Hide chain');
  assert.equal(await evaluate('document.querySelector("#intradayEntryFields").hidden'),false);
  await evaluate('document.querySelector("#intradayChain").click();true');
  assert.equal(await evaluate('document.querySelector("#optionPreview").hidden'),true);
  assert.equal(await evaluate('document.querySelector("#intradayChain").textContent'),'View chain');
 }

 // The 0DTE form must remain mounted across a same-session risk redraw.
 // Recalculate the live daily allowance immediately, even with a focused editor.
 for(const width of [1280,820,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  await evaluate(`(()=>{const f=document.querySelector('#intradayEntryForm');const field=f.elements.ticker;field.focus();window.qaIntradayFocus=field;window.qaIntradayText=field.value;return true})()`);
  await mode('pool');
  assert.equal(await evaluate('window.qaIntradayFocus.isConnected&&document.activeElement===window.qaIntradayFocus&&window.qaIntradayFocus.value===window.qaIntradayText'),true,'0DTE policy redraw preserved ticker focus at '+width);
  assert.equal(await evaluate('document.querySelector("#intradayEntryForm [data-risk-room]").value===document.querySelector(".intraday-trade-allowance strong").textContent'),true,'0DTE risk room refreshed at '+width);
  await evaluate(`(()=>{const f=document.querySelector('#intradayEntryForm'),field=f.elements.notes;field.closest('details').open=true;field.focus();field.value='Typing notes without interruption';field.dispatchEvent(new Event('input',{bubbles:true}));field.setSelectionRange(7,12);window.qaIntradayFocus=field;return true})()`);
  await dashboard();
  assert.equal(await evaluate('window.qaIntradayFocus.isConnected&&document.activeElement===window.qaIntradayFocus&&window.qaIntradayFocus.selectionStart===7&&window.qaIntradayFocus.selectionEnd===12&&window.qaIntradayFocus.value==="Typing notes without interruption"'),true,'0DTE redraw preserved textarea and selection at '+width);
  await evaluate('window.qaIntradayFocus.blur();true');
 }
 // A background quote must not write an auto-calculated price into a field
 // until the user leaves it. Subsequent manual entry takes precedence.
 await evaluate(`(()=>{const f=document.querySelector('#intradayEntryForm');const original=window.fetch.bind(window);
  window.fetch=(url,...args)=>typeof url==='string'&&url.startsWith('/api/option-quote?')&&url.includes('TSLA')?new Promise(resolve=>{window.qaIntradayResolve=()=>resolve(Response.json({symbol:'TSLA261223P00385000',optionBidUsd:4,optionAskUsd:5.65,ivPct:45,ivAt:new Date().toISOString(),spotUsd:390,underlyingAt:new Date().toISOString(),quoteAt:new Date().toISOString(),listingStatus:'listed',quoteQuality:'usable',quoteFresh:true}));}):original(url,...args);
  f.elements.scenarioSpot.value='391';f.elements.scenarioSpot.dispatchEvent(new Event('input',{bubbles:true}));
  f.dispatchEvent(new Event('desk-open'));const field=f.elements.price;field.focus();window.qaIntradayFocus=field;window.qaIntradayText=field.value;return true})()`);
 await until('typeof window.qaIntradayResolve==="function"');await evaluate('window.qaIntradayResolve();true');
 await until('!document.querySelector("#intradayOpeningRefresh").disabled');
 assert.equal(await evaluate('window.qaIntradayFocus.isConnected&&document.activeElement===window.qaIntradayFocus&&window.qaIntradayFocus.value===window.qaIntradayText'),true,'0DTE price edit survives background quote');
 await evaluate('window.qaIntradayFocus.value="1.25";window.qaIntradayFocus.dispatchEvent(new Event("input",{bubbles:true}));window.qaIntradayFocus.blur();true');
 await until('document.querySelector("#intradayEntryForm [name=price]").value==="1.25"');

 // A lockout received while editing must override input preservation.
 await evaluate(`(()=>{const f=document.querySelector('#intradayEntryForm');f.elements.ticker.focus();window.qaLockedField=f.elements.ticker;
  const ledger=JSON.parse(localStorage.getItem('swing-risk-desk:data:v1')),a=ledger.accounts.find(x=>x.id==='day-test'),now=Date.now();
  a.intradayLockouts=[...(a.intradayLockouts||[]),{date:'2026-12-23',mode:'custom',startMs:now,untilMs:now+15*60000}];
  window.dispatchEvent(new StorageEvent('storage',{key:'swing-risk-desk:data:v1',newValue:JSON.stringify(ledger)}));return true})()`);
 await until('!!document.querySelector("#intradayEntryForm.entry-locked")');
 assert.equal(await evaluate('!window.qaLockedField.isConnected&&document.querySelector("#intradayEntryForm button[type=submit]").disabled'),true,'A synchronized lockout blocks recording immediately even mid-edit');
 assert.match(await evaluate('document.querySelector(".intraday-lock-notice").textContent'),/SESSION LOCKED/);

 assert.equal(exceptions.length,0,exceptions.join('\n'));
 console.log('Actual Chromium desktop/mobile DOM smoke passed');
}catch(e){console.error('Browser smoke failed; Chromium output:\n'+(chrome?.logs()??'')+'\nFixture server output:\n'+(server?.logs()??''));throw e;}finally{ws?.close();closeJobs();await stop(chrome);await stop(server);if(profile)await rm(profile,{recursive:true,force:true});}
