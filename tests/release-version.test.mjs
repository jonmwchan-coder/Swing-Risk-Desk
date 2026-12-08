import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('browser tab, footer, offline cache and package share the current release number',()=>{
 const html=read('index.html'),sw=read('sw.js'),pkg=JSON.parse(read('package.json'));
 const title=html.match(/<title>(v\d+\.\d+(?:\.\d+)?) \| Swing Risk Desk<\/title>/);
 assert.ok(title,'version must be first in browser title');
 const version=title[1];
 assert.ok(html.includes('SWING RISK DESK / '+version+'</span>'));
 assert.ok(sw.includes("'swing-risk-desk-shell-"+version+"-"));
 assert.equal(pkg.version,version.slice(1)+(version.split('.').length===2?'.0':''));
});
