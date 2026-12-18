import {assertCurrentRelease} from './helpers/assert-current-release.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const styles=fs.readFileSync(new URL('../styles.css',import.meta.url),'utf8');
const sw=fs.readFileSync(new URL('../sw.js',import.meta.url),'utf8');

test('editor and chain selection can highlight a card while analysis uses the standard collapsed card',()=>{
 assert.match(app,/const editing=expandedPlanId===idea\.id,active=editing\|\|\(optionPanelMode==='chain'&&selectedPreviewId===idea\.id\);/);
 assert.match(app,/case 'analyze-idea':\{\s*if\(selectedPreviewId===el\.dataset\.planId&&optionPanelMode==='analyze'\)\{closeIdeaAnalysis\(\);break;\}/);
 assert.match(styles,/\.draft-idea\.is-active\{/);
 assert.doesNotMatch(app,/case 'select-plan-idea'/);
});

test('projection is unmistakably its own scenario workspace',()=>{
 assert.match(app,/SCENARIO STUDIO · WHAT-IF MODEL/);
 assert.doesNotMatch(app,/class="preview-lab-intro"/);
 assert.doesNotMatch(app,/<strong>WHAT-IF ANALYSIS<\/strong>/);
 assert.match(app,/MODEL, NOT FORECAST/);
 assert.match(app,/class="preview-output-title"/);
 assert.match(app,/Scenario return matrix/);
 assert.match(styles,/\.option-preview\{[\s\S]*--studio-lilac:/);
 assert.doesNotMatch(styles,/\.preview-lab-intro\{/);
 assert.match(styles,/\.option-preview \.preview-matrix td\.preview-profit-cell\{/);
 assert.match(styles,/\.option-preview \.preview-matrix td\.preview-loss-cell\{/);
 assertCurrentRelease();
});

test('missing-IV response is explained and manual IV is retained on quote refresh',()=>{
 assert.match(app,/IV not supplied by Alpaca for this contract/);
 assert.match(app,/data-action="enter-manual-iv"/);
 assert.match(app,/case 'enter-manual-iv'/);
 const quotePolicy=fs.readFileSync(new URL('../lib/planner-workflows.mjs',import.meta.url),'utf8');
 assert.match(app,/applyDraftMarketQuote\(idea,data,symbol,\{useMidpoint:useMidpoint&&!idea\.premiumDriver,initialPrice,initialManual,verified\}\)/);
 assert.match(quotePolicy,/if\(!\(p\.ivManual&&Number\(p\.ivPct\)>0\)\)\{p\.ivManual=false;p\.ivPct=iv!==null&&iv>0\?String\(iv\):'';\}/);
 assert.match(app,/if\(name==='ivPct'\)\{p\.ivManual=Number\(p\.ivPct\)>0/);
 assert.match(app,/p\.spot='';p\.ivPct='';p\.ivManual=false;/);
 assert.match(styles,/\.preview-iv-help\[hidden\]\{display:none\}/);
});