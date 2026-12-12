// Actual Chromium/DOM smoke test; no production credentials or network writes.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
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
 const send=(method,params={})=>new Promise((ok,bad)=>{const id=++seq;jobs.set(id,{ok,bad});ws.send(JSON.stringify({id,method,params}));});
 await send('Runtime.enable');await send('Page.enable');await send('Network.enable');await send('Network.setBlockedURLs',{urls:['https://*','http://*.com/*','http://*.co/*']});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 await send('Page.navigate',{url:'http://127.0.0.1:8765/'});
 const until=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await wait(150);}throw Error('DOM readiness check timed out: '+expression);};
 await until('!!document.getElementById("riskBridgeIssue") && document.readyState === "complete"');
 await until('document.body.innerText.includes("Swing Risk Desk") || document.title.includes("Swing Risk Desk")');
 assert.equal(await evaluate('document.title.includes("3.57")'),true);
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width===390});
  assert.equal(await evaluate('typeof document.getElementById("riskBridgeIssue").onclick === "function" || document.getElementById("riskBridgeSettings").hidden'),true);
 }
 assert.equal(await evaluate('!!document.getElementById("linkedReceiptBanner")&&getComputedStyle(document.getElementById("linkedReceiptBanner")).position==="fixed"'),true);
 assert.equal(exceptions.length,0,exceptions.join('\n'));
 console.log('Actual Chromium desktop/mobile DOM smoke passed');
}finally{ws?.close();chrome.kill();server.kill();await wait(300);await rm(profile,{recursive:true,force:true});}
