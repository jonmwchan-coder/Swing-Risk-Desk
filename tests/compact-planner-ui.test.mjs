import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../styles.css',import.meta.url),'utf8');
test('all ideas start collapsed with exactly one editable card at a time',()=>{
 assert.match(app,/let expandedPlanId=null/);
 assert.match(app,/expandedPlanId===idea.id/);
 assert.match(app,/case 'toggle-plan-details'/);
 assert.match(app,/case 'collapse-plan-ideas'/);
 assert.match(app,/class="draft-idea/);
 assert.match(app,/data-action="toggle-plan-details"/);
 assert.match(app,/\$\{editing\?\x60<div class="draft-editor"/);
});
test('sticky summary shows correctly labeled currencies, capacity, active bids and explicit status',()=>{
 assert.match(html,/id="plannerSummaryStrip"/);
 assert.match(css,/\.planner-summary-strip\{position:sticky/);
 // Each current label must bind the right amount to the right currency conversion.
 for(const [label,formatter,field] of [['TOTAL CASH','usdWithCad','plannedDebitUsd'],['RISK USED','cadWithUsd','plannedReserveCad'],['RISK LEFT','cadWithUsd','remainingCad'],['PREMIUMS','usdWithCad','plannedPremiumUsd']]){
  assert.ok(app.includes("['"+label+"',"+formatter+"(result."+field+",m.account.fx)]"),'Incorrect summary binding: '+label);
 }
 assert.ok(app.includes("['IDEAS',String(result.total)]"));
 assert.ok(app.includes("['STATUS',status]"));
 assert.ok(app.includes("['ACTIVE BIDS',String(countActiveBids(m.account.id))]"));
 assert.match(app,/result\.overBudget\?'OVER BUDGET'/);
 assert.match(app,/result\.overIdeaCap\?'CAP REVIEW'/);
});
test('quote details and portfolio breakdown are expandable, no calculations deleted',()=>{
 assert.match(app,/<details class="draft-quote-detail">/);
 assert.match(html,/<details id="plannerImpactDetails"/);
 assert.match(app,/calculatePlanBasket\(ideas,m\.account,m\.availableCad,m\.positions\)/,'existing open positions must be included for incremental scale-in risk');
 assert.match(app,/updateOptionPreviewResults\(\)/);
 assert.match(app,/data-plan-status/);
 assert.match(app,/Alpaca Basic/);
});

test('selected expiration and strike stand out in a structured, responsive contract label',()=>{
 assert.match(app,/function contractDisplayParts\(idea\)/);
 assert.match(app,/function compactContractMarkup\(idea\)/);
 assert.match(app,/class="draft-contract-hero">\$\{contract\}/);
 assert.match(app,/data-idea-contract>\$\{compactContractMarkup\(idea\)\}/);
 assert.match(app,/innerHTML=compactContractMarkup\(idea\)/,'edits preserve date and strike styling');
 assert.match(css,/\.draft-contract-expiry\{font-size:16px/);
 assert.match(css,/\.draft-contract-strike\{font-size:18px/);
 assert.match(css,/\.draft-listing-indicator:empty\{display:none\}/);
 assert.ok(!app.includes('✓ Expiry listed'),'remove redundant positive badge');
 assert.ok(app.includes('Not listed'),'keep important warning');
});
