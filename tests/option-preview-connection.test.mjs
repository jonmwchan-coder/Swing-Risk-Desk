import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const server=fs.readFileSync(new URL('../api/option-quote.js',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../styles.css',import.meta.url),'utf8');
test('Analyze % automatically requests only the selected idea quote once, not all ideas',()=>{
 assert.match(app,/case 'analyze-idea':\{[\s\S]*?closeIdeaAnalysis\(\);break;\}[\s\S]*?void ensureAtmRange\(currentPreviewIdea\(\)\);void refreshOptionQuote\(\);\s*break;\s*\}/);
 assert.match(app,/const isSelected=\(\)=>account\(\)\.id===accountId&&selectedPreviewId===idea\.id&&optionPanelMode==='analyze'/);
 assert.match(app,/const attached=\(\)=>intraday\?currentPreviewIdea\(\)===idea:\(plannerDrafts\[accountId\]\|\|\[\]\)\.includes\(idea\);\s*if\(!attached\(\)\)return;/);
 assert.match(app,/if\(prior\?\.key===key\)\{[\s\S]*?return;\s*\}/,'an in-flight exact-contract request is deduplicated');
 assert.match(app,/const current=\(\)=>pendingDraftQuotes\.get\(idea\)===request&&attached\(\)&&draftContractKey\(idea\)===key/,'late or replaced requests must not apply');
 assert.match(app,/async function refreshOptionQuote\(forceRange=false\)\{\s*const idea=currentPreviewIdea\(\);[\s\S]*?return refreshDraftPremium\(idea,\{verifyContract:false\}\);/);
 assert.match(app,/symbol=buildOCCSymbol\(draftContract\(idea\)\)/);
});
test('unconfigured feed displays a one-time setup card and never suggests unauthenticated market data exists',()=>{
 assert.match(server,/code:'NOT_CONFIGURED'/);
 assert.match(app,/quoteConnectionState=data\.code==='NOT_CONFIGURED'\?'not-configured':'failed'/);
 assert.match(app,/quoteConnectionState==='not-configured'/);
 assert.match(app,/One-time free data connection needed/);
 assert.match(app,/https:\/\/app\.alpaca\.markets\/signup/);
});
test('spot, IV, bid and ask display automatically as read-only quote fields with optional collapsed fallback',()=>{
 assert.match(app,/class="preview-market-grid"/);
 assert.match(app,/data-market-key="spot"/);
 assert.match(app,/data-market-key="ivPct"/);
 assert.match(app,/data-market-key="bid"/);
 assert.match(app,/data-market-key="ask"/);
 assert.match(app,/<details class="preview-manual">/);
 assert.match(css,/\.preview-market-grid\{display:grid/);
});
test('rate and dividend are no longer user inputs but fixed assumptions are disclosed',()=>{
 assert.match(app,/preview:\{\.\.\.idea\.preview,dates:visibleTickerDates\(idea\)\.visible\.map\(x=>x\.date\),ratePct:'4',dividendPct:'0'\}/);
 assert.match(app,/fixed internal 4% annual interest and 0% dividend yield assumptions/);
 assert.doesNotMatch(app,/name="ratePct"/);
 assert.doesNotMatch(app,/name="dividendPct"/);
});
test('changing contract invalidates old quote; analysis refresh preserves a manually entered premium',()=>{
 assert.match(app,/const changed=\['ticker','expiry','strike','optionType'\]/);
 assert.match(app,/p\.spot='';p\.ivPct='';p\.ivManual=false;p\.ivAt='';p\.bid='';p\.ask='';p\.quoteAt='';/);
 assert.match(app,/if\(changed\)\{\s*cancelDraftQuote\(idea\);/);
 assert.match(app,/if\(!idea\.priceManual\)\{idea\.price='';/,'automatic premium is cleared when the contract changes');
 assert.match(app,/applyDraftMarketQuote\(idea,data,symbol,\{useMidpoint:useMidpoint&&!idea\.premiumDriver,initialPrice,initialManual,verified,asOf:new Date\(\),closed:state\.customClosed\|\|\[\]\}\)/);
 const quotePolicy=fs.readFileSync(new URL('../lib/planner-workflows.mjs',import.meta.url),'utf8');
 assert.match(quotePolicy,/if\(!data\|\|data\.symbol!==symbol\)throw Error/,'reject quote for another contract');
 assert.match(quotePolicy,/if\(valid&&!idea\.premiumDriver&&\(!idea\.priceManual\|\|useMidpoint&&unchanged\)\)\{idea\.price=idea\.marketMid;idea\.priceManual=false;\}/);
});
