import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=path=>fs.readFileSync(new URL('../../'+path,import.meta.url),'utf8');
// Feature tests must keep validating cache busting and the visible release, not pin a historical version.
export function assertCurrentRelease(){
 const html=read('index.html'),sw=read('sw.js'),pkg=JSON.parse(read('package.json'));
 const title=html.match(/<title>(v\d+\.\d+(?:\.\d+)?) \| Swing Risk Desk<\/title>/);
 assert.ok(title,'release number is first in browser title');
 const version=title[1];
 assert.ok(html.includes('SWING RISK DESK / '+version+'</span>'),'footer matches browser release');
 assert.ok(sw.includes("'swing-risk-desk-shell-"+version+"-"),'offline cache matches browser release');
 assert.equal(pkg.version,version.slice(1)+(version.split('.').length===2?'.0':''));
}
