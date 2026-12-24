// Optional offline shell for the local-first risk calculator.
// NEVER caches transaction data, FX API responses or private JSON imports.
const CACHE = 'swing-risk-desk-shell-v3.73.3-workspace';
const SHELL = ['/', '/index.html', '/styles.css?v=3-73-1', '/app.js?v=3-73-1', '/lib/open-exposure.mjs','/lib/risk.mjs','/lib/intraday.mjs','/lib/intraday-risk-policy.mjs', '/lib/calendar.mjs', '/lib/ibkr.mjs', '/lib/ledger.mjs', '/lib/buy-corrections.mjs', '/lib/planner.mjs','/lib/quick-size.mjs','/lib/quick-premium.mjs','/lib/quote-diagnostics.mjs','/lib/midpoint-eligibility.mjs','/lib/valuation.mjs','/lib/iv-history.mjs','/lib/planner-contract.mjs','/lib/expiry-listings.mjs','/lib/chain-view.mjs','/lib/planner-workflows.mjs','/lib/option-preview.mjs', '/lib/position-analysis.mjs', '/lib/planner-storage.mjs','/lib/planner-sync.mjs', '/lib/fees.mjs', '/lib/cloud.mjs','/lib/sync-gate.mjs', '/lib/trade-export.mjs', '/manifest.webmanifest', '/icons/icon.svg'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))));
  self.clients.claim();
});
self.addEventListener('fetch', event => {
  const req=event.request;
  if(req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // API is always live; when offline the UI keeps the last manually entered FX.
  if(new URL(req.url).pathname.startsWith('/api/')) return;
  if(req.mode === 'navigate') {
    event.respondWith(fetch(req).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put('/index.html',copy));}
      return response;
    }).catch(()=>caches.match('/index.html')));
    return;
  }
  event.respondWith(fetch(req).then(response=>{
    if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(req,copy));}
    return response;
  }).catch(()=>caches.match(req)));
});
