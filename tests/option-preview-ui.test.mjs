import {assertCurrentRelease} from './helpers/assert-current-release.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../styles.css',import.meta.url),'utf8');
const sw=fs.readFileSync(new URL('../sw.js',import.meta.url),'utf8');
test('preview is selected per idea rather than rendered for each quick-size-check row',()=>{
 assert.match(app,/let selectedPreviewId=null/);
 assert.match(app,/data-action="analyze-idea"/);
 assert.match(app,/selectedPreviewId!==el\.dataset\.planId/);
 assert.match(app,/el\.hidden=true;el\.innerHTML='';return;/);
 assert.match(html,/id="optionPreview"[^>]+hidden/);
 assert.match(app,/function renderOptionPreview\(\)/);
});
test('next sessions, custom exit dates and extra TP targets have explicit controls',()=>{
 assert.match(app,/preview-add-date/);assert.match(app,/preview-add-target/);
 assert.match(app,/name="exit-date"/);assert.match(app,/name="target-price"/);
 assert.match(app,/MAX_PREVIEW_TARGETS/);
 assert.match(app,/Exit dates · session close/);
 assert.match(app,/sessionCloseLabel\(c\.sessionDate\)/,'date headings disclose the actual session cutoff');
 const calendar=fs.readFileSync(new URL('../lib/option-preview.mjs',import.meta.url),'utf8');
 assert.match(calendar,/function sessionCloseLabel\(date\)\{return EARLY_CLOSE_DAYS\.has\(date\)\?'1 PM ET':'4 PM ET';\}/);
});
test('analysis quote refresh starts on Analyze or Refresh and preserves manual entry premium',()=>{
 assert.match(app,/case 'refresh-option-quote':void refreshOptionQuote\(true\);break;/);
 assert.match(app,/case 'analyze-idea':[\s\S]*?void ensureAtmRange\(currentPreviewIdea\(\)\);void refreshOptionQuote\(\);/);
 assert.match(app,/fetch\(`\/api\/option-quote\?symbol=/);
 assert.match(app,/unless you manually override it/);
 assert.match(app,/return refreshDraftPremium\(idea,\{verifyContract:false\}\)/);
 const quotePolicy=fs.readFileSync(new URL('../lib/planner-workflows.mjs',import.meta.url),'utf8');
 assert.match(quotePolicy,/const unchanged=String\(idea\.price\?\?''\)===String\(initialPrice\?\?''\)&&Boolean\(idea\.priceManual\)===Boolean\(initialManual\)/);
 assert.match(quotePolicy,/if\(valid&&!idea\.premiumDriver&&\(!idea\.priceManual\|\|useMidpoint&&unchanged\)\)\{idea\.price=idea\.marketMid;idea\.priceManual=false;\}/);
 assertCurrentRelease();
 assert.match(sw,/\/lib\/option-preview\.mjs/);
});
test('cost and model output always describe currencies and limitations',()=>{
 assert.match(app,/Underlying \(USD\)/);
 assert.match(app,/Indicative bid \(USD\/share\)/);
 assert.match(app,/Modeled 1-day theta/);
 assert.match(app,/USD.*net/);
 assert.match(app,/European-style/);
 assert.match(app,/select <strong>Analyze %<\/strong>/i);
 assert.match(app,/One-time free data connection needed/);
 assert.doesNotMatch(app,/Interest rate \(\%\) <input/);
 assert.doesNotMatch(app,/Annual dividend yield \(\%\) <input/);
});
test('scrolling is confined to matrix; phone sizing remains responsive',()=>{
 assert.match(css,/\.preview-matrix-scroll\{[^}]*max-width:100%;overflow-x:auto/);
 assert.match(css,/@media\(max-width:690px\)\{\.option-preview/);
 assert.match(css,/\.option-preview\[hidden\]\{display:none!important\}/);
});

test('Scenario Studio header prioritizes readable contract and account identity',()=>{
 assert.match(app,/const previewIdentity=/);
 assert.match(app,/class="studio-contract-identity"/);
 assert.match(app,/class="studio-account-identity"/);
 assert.match(app,/esc\(account\(\)\.name\)/,'account comes from active portfolio');
 assert.match(app,/const displayContract=contractDisplayParts\(idea\)/);
 assert.ok(app.includes("Projected option return by ${timing?'time':'date'}${timing?' · 0DTE':''}</h3>${previewIdentity}"),'date or intraday time heading retains readable contract identity');
 assert.match(css,/\.studio-contract-expiry\{/);
 assert.match(css,/\.studio-contract-strike\{/);
 assert.match(css,/\.studio-account-identity strong\{/);
 assert.doesNotMatch(app,/esc\(\[idea\.ticker,idea\.name,idea\.expiry,idea\.strike,idea\.optionType\]/,'old microscopic summary removed');
});

test('small preview expected range uses shared ATM reference, not selected-strike IV',()=>{
 assert.match(app,/const atmRangeCache=new Map\(\)/);
 assert.match(app,/function atmRangeKey\(idea\)/);
 assert.match(app,/function expectedRangeDisplay\(idea\)/);
 assert.match(app,/class="studio-expected-range" data-expected-range/);
 assert.match(app,/atmRangeCache\.get\(key\)/);
 assert.match(app,/ATM 1σ underlying: /);
 assert.match(app,/label:'Range unavailable'/);
 assert.match(app,/No guessed inputs/);
 assert.doesNotMatch(app,/expectedUnderlyingRange\(\{spot:p\.spot,ivPct:p\.ivPct/);
 assert.match(app,/case 'analyze-idea':[\s\S]*?void ensureAtmRange\(currentPreviewIdea\(\)\)/);
 assert.match(app,/if\(selectedPreviewId===idea\.id\)void ensureAtmRange\(idea\)/);
 assert.match(css,/\.studio-expected-range\{/);
 assert.match(css,/@media\(max-width:690px\)\{\.studio-expected-range/);
});
