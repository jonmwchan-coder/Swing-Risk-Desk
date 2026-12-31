## v3.74.2 | Calculator editing continuity | December 31, 2026

In Swing, renderPlanner recognizes any editable input, textarea or select in the same expanded idea and contract. It updates metrics in place and defers full markup reconciliation until focus leaves the editor, with the existing delayed click-safe release. Contract changes invalidate stale quotes. In 0DTE, intradayEntryView retains the form and handlers during a same-portfolio/session dashboard redraw, refreshes their current account and ledger context, updates risk header and attempt list, and recalculates sizing. Deferred automatic quote application is token-, contract- and form-bound; direct user edits supersede pending market-anchor intent. Form replacement remains permitted on account/session changes, clear/record and changes to lockout or live-session permissions. No schema, persistence or fetch-cadence changes.

## v3.74.1 | ATM range missing IV fix | December 31, 2026

ATM range derives IV from the already fetched exact ATM pair when provider IV is absent. It retains the actual IEX center and excludes wing interpolation, stale same-day quotes and manual inputs. The user-facing range identifies quote-derived IV. No additional provider request.

## v3.74.0 | 0DTE analysis and chain | Unreleased | December 31, 2026

The active portfolio determines whether optionPreview sits in swingPanelStack or intradayWorkstation. Intraday analysis uses a temporary snapshot of the entry form, including the session expiration, quantity and estimated buy fees. The existing option quote, option chain and ATM range endpoints serve explicit actions. Targets and intervals survive reopening for the same contract within the current form. No Supabase schema, sync, ledger or sizing changes. 0DTE uses the existing draft button styles at the top of the entry form. The entry fields remain mounted when hidden by analysis, preserving their values, listeners and form state. Closing restores fields and scrolls back with the shared analysis scroll-height guard.

## v3.73.4 | Premarket IV consistency | December 29, 2026

Advanced option quotes compare provider IV repricing at the quote timestamp with the eligible premarket spread. For non-index GTH, use the selected IEX or parity spot from the same session at or up to 30 seconds before the quote. Outside the spread by more than half a cent, substitute stable midpoint-implied IV. Parity remains low confidence. During a closed option session, prior regular quotes require a prior paired observation for the same check. A 20–30 minute old premarket spot may support a diagnostic only, never automatic sizing. Opening and reverse scenarios use the same resulting IV.

## Directional price refresh (v3.73.3)

The requested refresh uses the existing exact contract and underlying endpoints, qualifies the requested source, then chooses the price or underlying driver. If unavailable, reset to automatic midpoint-first fallback rather than inventing a market observation. Pending user refresh intent is ephemeral and invalidated by edits to price or contract. New quotes remain planning-only; no actual fill prepopulated from reverse projection. Direction cue follows the current driver and does not affect pricing or risk.

## Quote field clearing (v3.73.2)

Both quick calculators use quickPriceClear to select the remaining field as a scenario anchor. Opposite consecutive clear actions reset the driver, clear manual premium state, and refresh through the existing exact-contract data-first engine. A price retained from an indicative quote/model remains non-manual and cannot prefill a recorded broker fill. Gesture state is per draft; contract edits and direct pricing edits reset it.

## 3.73.1 | December 24, 2026 (authorized candidate)

lib/midpoint-eligibility.mjs is the shared exact-quote gate across advanced option API, Swing draft refresh, chain seed, intraday selection, and diagnostics. Scope: initial verified Cboe C1 2026-10-19 equity/ETF extension list; SPXW overnight session; regular/cash expiry cutoff unchanged. Server quoteFresh must pass plus client rechecks exact symbol, bid/ask, timestamp age <=120s and same active session on use, with custom closure guard. No guarantee of execution; quoteType INDICATIVE_NOT_OPRA preserved. resolveQuickPremium is midpoint-first for automatic pricing, IV fallback when no qualified quote; manual underlying/premium remain scenario drivers and pre-open theoretical valuation remains next regular open. Quotes/diagnostics are in-memory/local only; no additional API polling. Planner intent ignores recovered IV bands/confidence. Actual fill entry required for auto midpoint/model. Existing sizing, daily and rolling ledgers unchanged.

## 3.73.0 | December 24, 2026

Two-tier data quality: strict quote validation remains unchanged; fallback interval requires positive bid/ask, prior/current session timestamp, synchronized real underlying at/before quote within 120s, <=50% spread and IV width <=60% of central IV. The endpoints return ivLowPct/ivHighPct, low confidence, and quoteFresh=false unless a strict current regular-session quote exists. Interpolation is bounded to nearby same-expiry strike brackets of consistent timestamps and trading session; strict same-side first, then opposite-side support; no extrapolation or unconstrained extrapolated vol. Server may fetch one extra historical underlying anchor for chain recovery. Listing proof is exact snapshot evidence or exact active contract metadata; a missing listing prevents interpolation, cache use and Quick Size Check recording from that confirmed missing selection (actual broker fill reconciliation unchanged). UI caches listing checks 5 minutes, capped at 200, no polling. Device-local IV snapshot stores range and deduplicates exact symbols, no new cloud endpoints. Manual IV explicitly ignores range; low confidence is visible beneath premium and ranges under optional quote details. Scenario prices remain planned prices for existing sizing rules, not fills. The read-only owner pricing API includes bounds with the same engine. Delayed SIP remains delayed and stale data requires explicit planned underlying.

IBKR next step: optional **tools/ibkr_pricing_probe.py** on Mac using official existing TWS API, explicit loopback port and unused client ID. It verifies one exact standard contract then requests market data for eight seconds and cancels; output stays local, model tick 13/83 with receive timestamp, not quote timestamp; no paid regulatory snapshots or order calls. Existing Helper repo README confirms TWS API and data subscription are requirements. Actual API model coverage depends on entitlements; no new broker connection in Swing Desk production. Official documentation: https://www.interactivebrokers.com/docs/tws-api/doc/md/option-greeks and https://www.interactivebrokers.com/docs/market-data/requirements. Do not forward broker credentials, account data or restricted data. Once coverage and entitlements are confirmed, design a separate opt-in local adapter; free fallback stays independent of TWS.

## 3.72.1 | December 24, 2026 (pending)

Pending v3.72.1: quickOpeningValuationLabel reads model.at and model.opening in ET. It annotates existing successful opening estimates only, including reverse scenarios. No persistence, network, quote timestamp or model-input changes.

## 3.72.0 | December 24, 2026

Pricing=1 on the existing free Alpaca Basic endpoint requests a paired snapshot. Use qualified provider IV, synchronized midpoint inversion, low-confidence discounted call-put parity or bounded same-expiry variance interpolation. curve=1 enables one bounded chain read for fresh regular-session calibration. Historical minute closes only before quote. 80 device-local entries, previous session limit, no Supabase snapshot writes. Recenter saved skew only inside observed support. American CRR 96/97 averaged for longer puts or continuous dividend models, analytic short maturity floor approximation, European SPXW PM with discounted-forward proxy. Defaults 4%/0%, no dividend calendar. SPXW cannot infer current cash from stale pairs. Normal equity holiday calendar, approximate extended sessions outside verified trading days. One active window open transition, no quote polling. GET /api/pricing-v1?symbol=...&spot=... or premium=..., server relay requires Desk owner Supabase Bearer JWT, fails closed, no orders or writes. Caller requests scenario pricing without local cache.

## Cloud egress safeguards (2026-12-23)

Active/focused-only routine revision read, owner-scoped browser lease; local writes and manual sync bypass lease. Service-only compact receipt batch (40 IDs), durable per-owner weighted read circuit breaker (20/min, 600/hour, 1800/day). Risk reads cost 1, receipt reads cost 4. Mutations and final risk checks unchanged. Hidden or idle routine reads stop; fresh device initialization, on-demand reads, actual saves and event-driven updates may still make requests.

# Swing Risk Desk — architecture and data-safety map

## v3.71.1 — egress containment

Service-role-only public.risk_bridge_risk_context wraps the existing authoritative context and projects selected account/positions/adjustments, relevant archive flags, calendar, mapping/revision and pending receipts; no stored data mutation. Existing full context remains for exact receipt and ledger mutations; no risk algorithm changes. Protocol 2 gate before Auth prevents stale Market State versions reading the full ledger. Desk lightweight revision polling is bounded to 60s (visible only), local edits push immediately and explicit risk flush remains authoritative.


## v3.71.0 — opening premium engine

`lib/quick-premium.mjs` uses the same nonlinear Black-Scholes implementation as Analyze %, a 365.2425-day calendar basis, exact ET regular opening/expiry cash close (including early close/DST), fixed default 4% rate / 0% dividend, and intrinsic exercise-value floor for standard US equity/ETF options. Known index roots are rejected. Low/base/high use 0.8/1/1.2 times the assumed IV, not a calibrated confidence interval. During 4:00–9:30 ET the automatic price requires a same-day premarket trade no older than 20 minutes; feeds and timestamp are visible (delayed SIP can be delayed). Manual stock and IV scenarios are supported. Exact symbol is checked; previous-session captured IV may be reused only with its original timestamp; otherwise the provider IV is a timestamp-proxy assumption, not observed opening IV. Missing inputs leave automatic premium blank (no stale-mid sizing). In regular session prefer regular-session indicative midpoint on refresh. Analyze % skips closed-session quote/spread anchoring. Manual price remains manual. Both calculators use the existing adjacent underlying/premium fields with last-edit direction, model results updated in place, and concise field-source labels. Quote details collapse by default and contain the small IV override, sensitivity and timestamped references. 0DTE explicit quote refresh or committed field edits request read-only data; computed or indicative premiums are flagged as sizing only and blocked from recording until actual fill premium is entered. The model state is local to the form/account, with exact-contract and request-token guards. Swing model prefills also require actual premium in the record modal. Device-derived quote and IV timestamps are excluded from plan intent sync. No persisted historical model series, price calibration, new polling, or risk formula changes.

## v3.70.1 — Quick Size Check quote selection and focus

Automatic exact-contract midpoint takes precedence when the indicative quote is same-day and no older than 15 minutes; otherwise the existing opening model may estimate from the premarket stock price and eligible IV. Manual underlying-driven scenarios still require usable IV. Quote timestamps remain visible. The focused underlying/premium editor defers structural redrawing within the same account/idea/contract; live sizing updates in place and redraw flushes on blur. No polling, schema or ledger changes.

## v3.70.0 — isolated open exposure diagnostic

The swing dashboard derives per-position P/L from the same in-memory indicative midpoint and fee-inclusive remaining cost basis used in Positions, converts at portfolio FX, and divides gross losing positions by the existing CAD rolling ceiling. Winners appear in the legend but do not offset gross losses; net P/L is displayed separately. Above 100%, segments share a full ring proportionately and numeric percentages retain actual values. Stable ID-derived colors; individual selection is portfolio-local and never changes the sticky aggregate. Missing marks make the aggregate unknown; marks older than 15 minutes or failed refreshes are flagged. The details preference is local UI state. Both dashboard refresh icons reuse the existing bounded, symbol-deduplicated quote queue; no polling, ledger writes or DB dependencies added. Intraday cards and risk rules unchanged.

## v3.69.1 — planner interaction guard

A primary pointer press on the idea toggle temporarily defers full planner DOM replacement. Click, pointer cancellation, blur or release timeout flushes the latest model. Portfolio switching clears the guard. No changes to the persisted board or synchronization protocol.

## v3.69.0 — Analyze % and portfolio refresh

The shared Analyze % controls compute held, proposed and blended costs in memory. From-mid return uses estimated exit proceeds less current midpoint value divided by that value. Position edits append to analysisHistory after 1.8 seconds of inactivity or on close. Copy targets clones prices, never quantities or fills. The existing quote queue handles manual portfolio refresh. No schema, RPC or risk ledger change.

## v3.68.0 — event-driven planner board

Owner-scoped desk_planner_boards remains canonical. read_desk_planner_board is an authenticated, RLS-enforced POST snapshot for startup/reconnect/gaps. patch_desk_planner_board uses a locked revision CAS, structured conflict result and atomic field/identity changes, with no ledger writes. A trigger emits changed idea after-images in a singleton owner-scoped desk_planner_events row, published through Supabase Realtime; it is not a growing log. Browser local storage keeps the acknowledged base; remote deltas do not echo writes. Derived quote/sizing fields are excluded from change comparison. Meaningful local edits debounce for 650 ms; a revision conflict gets one fresh snapshot retry then pauses. Legacy whole-board writes are retired on the backend: the original RPC signature returns HTTP 410 and a negative (truthy error-body) sentinel, without accessing or changing the board or raising a database exception. Cached clients must reload to stop their obsolete polls and recover local unsynced drafts; do not clear browser storage. Current read, patch, and Realtime paths are unchanged. SQL migration and rollback fixture are isolated from risk, history, and authentication.


## Manual swing execution corrections

The correction editor updates the existing execution ID and appends a dated buy or sell correction event. Ledger load and merge reconcile a continuous correction chain against the recorded manual values before running account and position calculations. The export applies the same reconciliation to a copy and reports any unresolved fill IDs. Corrections cannot override brokerage executions, linked Market State positions or impossible execution sequences. Saved analysis snapshots retain their original inputs.

## Quick Size Check premium estimates

The underlying endpoint checks Alpaca SIP, IEX and delayed SIP under existing credentials and returns the freshest eligible trade with source and timestamp. Scenario pricing uses the exact contract IV from the option snapshot and the existing Black–Scholes model, valued at the next regular open outside the session. The last edited field drives the estimate. Manual quantity and the planner board’s account isolation remain intact. No database migration.

## v3.63.0 — Quick Size Check active bids

Quick Size Check keeps a local planner board for offline edits. Signed-in browsers reconcile active ideas, saved ideas, and bid markers against a separate owner-scoped Supabase board using revision-checked saves. The first nonempty board initializes cloud storage. A browser with an empty board waits for the source device and cannot replace it. The last shared board lets browsers reconcile independent edits and propagate deletions. Concurrent edits to the same idea pause sync with both versions retained. Planner sync never updates the trade ledger or reserves risk.

## v3.62.0 — sticky workspace navigation

The workspace grid holds the existing page views alongside a sticky navigation rail. A zero-height sticky slot overlays the compact dashboard summary only once the main hero passes out of view; renderOverview supplies its existing planning/actual metrics and colors. Scroll tracking and the measured banner offset coordinate navigation and planner summary. Device-local navigation preference is separate from ledger and draft storage. Phone bottom dock preserves content width; account mode changes update links and preview/lockout text. No backend dependency changes.


## v3.61.3 — Quick Size Check idea presentation (candidate)

Planner header uses independent expand/collapse and delete controls. The toggle changes transient expandedPlanId/selectedPreviewId only; active deletion uses the existing local draft deletion path after confirmation. No schema, sizing, account or brokerage changes.


## v3.61.1 — Quick entry sizing

sizeIntradayDraft probes entryEstimate rather than swing basket; daily allowance is min(remaining daily risk, per-trade cap) and zero during lockout. Fees use existing estimate; expiry remains same-day. Missing loss disables automatic sizing; manual actual fill reporting retains account stress fallback. No schema/bridge changes.


## v3.61.0 — Quick Idea sizing

lib/quick-size.mjs probes calculatePlanBasket with quantity-dependent fees. Manual drafts first, then automatic drafts in creation order. Fixed guide applies to combined reserve. Pool uses available CAD. Local drafts only, no database changes.

## 0DTE trade notes (v3.60.3 live)

The shared tradePlanNotesMarkup and tradePlanNotesValues functions expose and save the same five existing fields in both account types, including quick entry and Edit Plan. Initial 0DTE plan text and subsequent revisions use existing planHistory; append-only journal remains available on position cards. Existing normalize/merge, reconciliation and recovery unchanged. No schema or bridge update. Released 2026-12-15 after explicit user approval. Tested candidate `9e783fba250282759c3a02cd1944a7b668eb6770` passed 394/394 regression, 35/35 linked integration, and desktop/mobile Chromium including all five plan fields and reload (Actions `49569286624`). Production merge `e88106d81db0ca5d6e0c65e5b958343f05025adc`, deployment `dpl_HxaQk5whUBpqjoGaXqFcXPcRfaJG` READY and production alias verified. Rollback: `dpl_BrjCaniYjmP3cGYEAbNVtzsVLNrx` / v3.60.2. Initial error/fatal log query returned no entries; no drains configured. No database writes, schema, risk, brokerage, authentication or Market State changes performed during release. Live authenticated user workflow not exercised; synthetic regression and deployment checks passed.

## Google identity verification — 2026-12-13

Original UUID preserved; one verified email and one verified Google identity are attached to it. The owner reports independent Google authentication on desktop incognito and phone. Database snapshot revision 162 and content digest unchanged. The linked identity display comparison must recognize personal Gmail dots only; this is not account authorization, automatic linking or email-address migration. No database or risk changes. v3.60.2 is live and corrects the display; warnings remain for any unverified or nonmatching Google identity. Production deployment and account/ledger continuity verified.

## Production baseline — 2026-12-13

v3.60.1 is live: tested commit `42242d5a49fb98e54260728ece6fb28c0e5a0e82`, deployment `dpl_5GY3DD2mLN6Po9ub4tiknskdihsf`. Private owner guard, PKCE and optional email sign-in retained from v3.60. Authenticated linking UI is now live; actual Google identity remains unlinked as of post-release check. Existing ledger content/ownership unchanged. The candidate descriptions below record development history; v3.60.1 UI, v3.60 login code and strict regression maintenance are deployed. No database schema or ledger calculations changed.

## v3.60.1 identity linking and account panel (candidate)

The optional private cloud sync remains local-first. Signed-out local/sample data is not a cloud account. Google OAuth sign-in can fail before identity creation (signup_disabled). Signed-in Link Google account calls the supported Supabase Auth linkIdentity only for the configured, server-verified owner with an existing synchronized snapshot, after a successful guarded flush. Google identity metadata is used only for display and linking status, not ledger authorization. Never transfer snapshot ownership or delete an auth user. Google account chooser receives the verified email hint, but user selection and post-link verification still matter. Error callback notices use fixed text and remove only error parameters/fragments, preserving valid auth codes. Keep email fallback; manual linking may be enabled temporarily by the owner for explicit linking and disabled after verification.

## v3.60 private cloud authentication (candidate)

Existing Supabase user UUID remains the only ledger owner; email and Google are alternate identities. /api/cloud-config continues exposing only public client configuration, adding optional DESK_PRIVATE_OWNER_ID and DESK_GOOGLE_LOGIN_ENABLED. Google is disabled unless explicitly gated and UUID valid; when enabled Supabase JS uses PKCE and validates the existing owner with auth.getUser before reading or writing cloud data. Private mode refuses missing snapshots and wrong/unverified identities; auth epoch prevents stale callbacks and sync responses after account changes. Server RLS/owner-scoped RPCs remain the actual authorization boundary. Email OTP disallows signup and retains fallback; PKCE email link needs same browser/device. Preview is local-only. No database changes, local data encryption, or new data transfer. Template and manual setup runbook under supabase/auth-templates/.

## Regression infrastructure (maintenance candidate)

The full Node suite exercises the ledger, risk, planning and reconciliation modules; linked integration runs independently and Chromium verifies actual desktop/mobile UI workflows with synthetic local state and no production network writes. Regression maintenance moves version assertions to a current-release invariant, freezes historical mock-browser fixture dates and adds missing browser globals/API mocks. Strict GitHub Actions checks run on all branch pushes and pull requests; the former historical failure-name allowance is removed. No live application architecture, database or calculation changes.

## Manual 0DTE exits (v3.59.1)

`closeIntradayPosition` uses an independent editable actual ET execution date rather than dashboard `asOf`. It calculates remaining quantity from today's ledger and historical availability from the selected date, validates the exchange session and expiry, previews dated P/L/risk through `calculateAccount`, and appends only a provisional exit after full transaction-sequence validation. Same-day time auto-fills; historical time is user-supplied. Local save/render and existing guarded cloud flush remain in use. IBKR reconciliation and risk engine are unchanged.

## v3.59 candidate — cross-app risk and receipt synchronization (not released)

Read-only production inspection confirmed the saved 5% default at cloud revision 146 while the Saturday session remained frozen at 4%. v3.58 Desk previews the next trading session but the deployed version-4 Edge risk endpoint still calculates the Eastern calendar date. Linked Undo is saved through debounced CAS, whereas Market polls risk every 10 seconds and scans receipts every 30 seconds. This candidate adds immediate guarded cloud flush and honest acknowledgement for risk-sensitive saves and linked Undo, with no bypass of paused sync or protection; it adds opt-in read-only planningPreview to the existing risk action. Preserve sessionDateET as current ET freshness date and expose riskDateET and planningPreview; outside hours upcoming preview is not spendable. Legacy clients retain the original calendar-date projection. Market candidate uses this option, refreshes visible risk on a shorter interval, and rechecks current-account receipts when the Desk revision changes. No schema, brokerage records or execution guards change. Coordinated release requires the full reviewed Edge dependency bundle (adds intraday-risk-policy.mjs), then both frontends, validation and rollback pins. No production authorization for this new scope yet. Tests pending.

Previous v3.58 production verified: 11edf8b804dc7d471a8756e8a580d78087c3a6e3 / dpl_72H3KNXWXU2JUgndngEXeW2oPaBF, CI 49003516677: 355/373 passed, 18 unchanged baseline failures, 33/33 linked integration, desktop/mobile Chromium passed. Edge version 4 and Market V29.2.5 (6b822a542e670dfb9c83f2f28ff948e2be84ad0e / dpl_FG1t1e8KsdjTzEfiSQGjrYjwFUGf) remain production. No production record modified by investigation.


## v3.58 — market-hours risk rule scheduling

User explicitly approved deployment and clarified that daily loss limit edits during regular market hours take effect next trading day; outside hours they update the upcoming-session preview immediately. Desk follows its established Eastern cash-session calendar (9:30–16:00, scheduled early close, holidays/custom closures). Fixed per-trade/flexible daily pool is a dropdown, with the fixed percentage remembered. Both limit edits during trading hours preserve the current session: when no trade has started it, capture the original session equity/limits before updating defaults, using the existing additive CAS sync. No retroactive change to locked sessions, existing risk, positions, fees, IBKR verification or lockouts. After close/weekends the dashboard and quick size estimate show clearly labeled upcoming-session risk; completed session history and open exposure remain accessible, and actual entry recording requires the current session view. Existing linked bridge continues to read the same numeric account settings and session snapshots; no backend migration needed. After-hours linked API remains calendar-date scoped; the Desk preview is not a spendable live quote. Candidate verification pending.

## Verified coordinated production release — December 12, 2026

**IMPLEMENTED, COMMITTED, VERIFIED AND DEPLOYED.** Supersedes earlier V29.2.5/v3.57 pending/hold descriptions; all authorized UX changes in this scope are live.

| Application | Functional main commit | Production deployment |
| --- | --- | --- |
| Market State V29.2.5 | `e0c2b37bb161d23623898a4f8ecc14eea6bcd2dc` (PR #32) | READY `dpl_CkUFeQPRY9yAJgn5cMYPZUgx3Jrv` — https://k-market-state.vercel.app |
| Swing Risk Desk v3.57 | `5560d7b211d439e0f70ab1428a70d0b2ca471378` (PR #46) | READY `dpl_9Ty9vtmXbgQoTEbgCQa1BxgVD44q` — https://swing-risk-desk-vercel-v11.vercel.app |

- Market: explicit Anticipatory 2B defaults Entry basis to Anticipatory entry; Confirmed 2B defaults to Qualified retest and retains existing Leg reversal thesis. Manual override remains possible. Legacy 2B, deselect/manual override, direction changes, historical loading and immutable records preserved; no automatic inference of verified triggers.
- Single centered QTY wheel, default three integer digits (larger existing quantities retained), outside dismissal saves; extra-next-contract USD beside quantity; red read-only stress USD; centered CAD overage is advisory only with existing fee/FX/reserve and binding daily/per-trade limit. Locked/unverified stays nonnumeric. Auto reset and sizing-edit rules unchanged. Mobile swipe fills purple while dragging and springs back on release; complete swipe confirms/enables explicit submit; incomplete or canceled swipe does not. Editing execution details resets confirmation; desktop checkbox retained; no forced keyboard.
- Immediate risk fetch on 0DTE/account/Order Entry entry and Cloud authentication-ready, fresh Desk-reported amount displayed during receipt verification as explicitly unverified, not spendable. Retain owner/account scope, stale/offline/unknown protections and advisory-only calculation. Accepted/closed record shows disabled Submitted to Swing Desk; returned receipt enables Resubmit. Acknowledged returned record allows Archive returned journal, no second risk release. Active eligible record may archive + undo; protected or unavailable record is journal-only, Desk unchanged. Recheck receipts before submitting/archiving; preserve broker verification and legacy recovery restrictions.
- Desk: capacity donut mint below 60%, yellow 60–100% inclusive, red above 100% or true zero-capacity overrun; financial calculation and open/loss track unchanged. Sticky receipt confirmation dismisses after three seconds with per-owner deduplication; rounded planned-loss display only. Themed linked Undo confirms and rechecks current portfolio/exact position fingerprint before original applyIntradayHistory/save/rollback; cancel or stale selection cannot change accounting.
- QA: Market Actions 49001230954 (19/19 regression, 12/12 linked-trade, 4/4 paired integration, desktop/mobile Chromium); Desk 49000516503 (33/33 integration, 346/364 broad suite vs 342/360 baseline, same 18 pre-existing failures, zero new; desktop/mobile Chromium). Both domains matched intended merge commits and READY; HTML, service workers and all nine changed JS/CSS assets returned HTTP 200 and byte-for-byte Git matches. Immediate production error/fatal scans returned no entries.
- No schema/backend or production record mutation; financial math unchanged. Prior backups retained, no new database backup taken for frontend-only release. Physical iPad/Fold and authenticated real trades not tested; verify during normal use. Roll back frontend code without replacing current data.

## Outstanding separate work — not released

- Provisional manual exit / two-way reconciliation remains design-only. Desk owns exit accounting; match provisional exits to broker evidence without duplicates; protect partial exits, losses, lockouts, conflicts, and audit lineage. No permission to weaken verified execution or history protections.
- Separate Desk regression-audit branch remains unmerged pending separate approval; 18 baseline failures remain. No other authorized pending changes identified within this release scope.

Functional rollback commit for this repository: `376c2d8c54f092a2bd6af866d473e4045cd6e623`. Documentation-only follow-up may change deployment SHA without public version change.

## Latest verified release — December 12, 2026 (America/Toronto)

**IMPLEMENTED, COMMITTED, VERIFIED AND DEPLOYED.** This checkpoint supersedes all older live/pending/blocked descriptions for the coordinated undo/Order Entry/Journal/Replay scope. No deployment hold or approved pending item from that scope remains.

| App | Functional main commit | Production deployment |
| --- | --- | --- |
| Market State **V29.2.1** | `7b3238cfe29c77189c38592ad16faa3c98517cea` (PR #24) | READY `dpl_DG6v2x3eZUyDdXFsHosNnzRQMhbZ`, https://k-market-state.vercel.app |
| Swing Risk Desk **v3.56** | `1d88cbbfecc34ae92cc2b9d1c00993de8b65f6a6` (PR #44) | READY `dpl_7ZXamRcQtfvX7FhhLJqmiHokCdgC`, https://swing-risk-desk-vercel-v11.vercel.app |

Both production aliases matched intended commits, HTTP 200 and correct version titles; six changed production assets/service workers matched Git source byte-for-byte. Final preview READY for exact reviewed candidates; merge trees identical to candidates. Immediate error/fatal runtime logs empty. Docs-only follow-up can change the deployed commit without a public version bump.

- Market: stay in Order Entry after save, smooth scroll, remember live instrument per owner, prefer latest saved journal strike over old provisional receipt (verified broker evidence still wins); zero risk red donut with centered risk exceeded warning; hide redundant synchronizing copy while preserving unavailable/review protections.
- Past-trade date/time and current-state override share one modal, save on Done/backdrop/Escape, no No Trade selector or separate past-state phase; retain historical provenance and live state/timers. Journal Notes directly archive historical records, dedicated entry/exit row and Replay/Edit/Archive; broker-linked archive is journal-only, with a three-second delayed confirmation. Raw imported broker executions stay available. Replay layout fits viewport; each host resizes on rotation/resize/tab restoration, preserving zoom behavior.
- Desk: visible-browser revision-only poll every four seconds; pull/merge only when revision changes or local dirty state warrants. Explicit legacy return acknowledgement repairs an exact eligible missing marker without altering fill history; archived journals may explicitly undo eligible erroneous provisional submissions. Old unmarked undo and stale merges cannot silently release risk. Real broker fills/exits and risk math preserved.

Backend migration `risk_bridge_v356_legacy_undo_recovery` applied; Edge `risk-bridge` ACTIVE version 4, all 16 files checked; RPC service_role only, anon/authenticated denied. Bridge enabled and one account mapping retained. Isolated SQL fixture passed (stale receipt, verified fill, exit, duplicate lineage, broker collision and other unresolved cases rejected; valid recovery preserves execution, and fixture rolled back). Desk source snapshot and all 3 receipts exact to pre-upgrade backup; Market's 3,773 pre-upgrade events and 793 candle chunks all preserved. No production test trade or historical record edited by release.

QA: Market CI 48953103459 (18/18 regression, 11/11 linked-return, 2/2 paired, Chromium desktop/mobile including historical archive and tablet viewport). Desk CI 48951782059 (33/33 integration, 342/360 broad suite vs 341/359 prior baseline: same 18 pre-existing failures, zero new; PR general test reports those same 18). No physical iPad/Fold or authenticated end-to-end real trade mutation performed. Browser chart geometry was simulated in Chromium; verify physical iPad rotation and chart behavior in normal use.

Recovery: private fresh database recovery schema `release_backup_20261212_v356` in each project, source/backup exact-match manifest; Desk 7 copied tables, prior 16 Edge source files and prior guard definition; Market 3 copied tables. These are in-database recovery copies, not fresh independent offsite exports. Previous independent release backups retained. Previous frontend rollback pins: Market `8a0f703a0b3f88c83062cf591e7c2544fca2ea3a` / `dpl_EeMkYC18X5tst8m62U8srcxrmZ1b`; Desk `dd902e1b1ae51ba5bda1648227c873f3042a6e08` / `dpl_DSct62nTSUNz6XMvz459uUcGGGRs`. Roll back code/backend without replacing newer trading data. Do not clear browser storage.

Remaining operational check: previously archived 3900C Trade A was already returned before upgrade. The historical 6988C receipt lacking a return marker still requires explicit user confirmation of erroneous entry in the archived journal's Review / undo Desk submission action; never auto-release or edit real trade history. No new development authorization implied; ordinary future work remains commit-and-hold.

## Current release state — December 12, 2026

Verified live **v3.55**: main `efd6d4001f89a153ca2e93ca9165c40c0a0ae656` (PR #42), READY production `dpl_GjU7noqgKLgSLbWYusQFDCYEwu2i`, https://swing-risk-desk-vercel-v11.vercel.app; alias and HTTP 200/v3.55 title verified. Coordinated Market State **V29.2** is live at `fe5b804757a2fceafefb826dace4a3d31d5d81b4` / `dpl_5HAw4xhSJPJSrNTAKEDqV3j1RH8b`. The full scope is released; PENDING_CHANGES.md holds evidence and limitations. These are functional-release pins; later docs-only commits can change current main/deployment with no public version bump.

## Runtime and responsibilities

Static HTML/CSS and JavaScript modules, with Vercel read-only market/config endpoints and optional Supabase authentication/cloud sync. `package.json` uses ES modules, `node --test tests/*.test.mjs` and Node `>=20`. Project `swing-risk-desk-vercel-v1.1` / `prj_57k31C97hceantnaOvigECGi23mQ`; team `team_pQb5TK6PkjZb7A0kIstp4xHQ`; production branch `main`. Automatic feature Git previews are disabled; main auto-deploys. No broker order execution is introduced by the risk bridge.

| Source | Responsibility |
| --- | --- |
| `app.js`, `index.html`, `styles.css` | Dashboard, accounts, positions/exits, intraday controls, backup/sync and existing compact responsive UI |
| `lib/risk.mjs`, `lib/calendar.mjs` | Canonical position/account calculations, session windows, rolling loss charges, reserve and future-window projections |
| `lib/intraday.mjs` | 0DTE session equity/risk settings, absolute-time lockouts, reconciliation and protected local history transitions |
| `lib/ledger.mjs`, `lib/ibkr.mjs` | Ledger normalization, immutable source evidence, imports, merge/archive preservation and full-backup merge |
| `lib/cloud.mjs` | Owner-scoped, additive-first merge and revision-checked snapshot synchronization; stale devices cannot erase executions/exits |
| `lib/planner*.mjs`, `lib/position-analysis.mjs` | Draft-only sizing/scenario work, saved ideas and preserved analysis revisions |
| `lib/option-preview.mjs`, `lib/fees.mjs` | Existing modeled option returns and fee assumptions; estimates do not place orders or guarantee fills |
| `lib/linked-*.mjs`, `lib/risk-bridge-handler.mjs` | Narrow 0DTE mapping, source validation, risk projection, entries, revisions, returns and durable receipts |
| `server/risk-bridge-edge-entry.ts` | Existing Edge entrypoint configuration; server-side credentials only, internal JWT verification |
| `sql/risk-bridge-*.sql`, `supabase/*.sql` | Versioned narrow RPC/schema/history protections and snapshot synchronization contracts |
| `api/*.js` | Existing option/FX data and public cloud-configuration endpoints; provider/admin secrets stay server-side |
| `sw.js`, `manifest.webmanifest` | Existing offline shell/PWA update behavior; released cache identifies v3.55 |

## Calculation invariants

`lib/risk.mjs` is the accounting source of truth; integration calls it rather than duplicating formulas. Position calculations process entries/exits in original transaction order, preserve fees/FX and verified broker P/L, and maintain separate attempts when a fully closed position is entered again. Reserves use the remaining acquisition cost, strict/full-premium or configured stress mode, upward account rounding and any explicit fixed-reserve floor; a flat position reserves zero.

The Positions workspace uses the same current or preview budget as the dashboard. Its sticky portfolio P/L sums indicative option market values less the fee-inclusive acquisition cost of open contracts across the selected account. Equity impact divides USD P/L converted at portfolio FX by tracked CAD equity. The total is unavailable until all open positions have marks. Historical views do not fetch current marks. The banner and card expansion have no effect on persisted risk or executions.

Swing risk uses the configured trading-session window (default five), including the existing holiday/custom-close calendar. Realized loss is charged per position/attempt within the selected window: a profitable partial can offset a losing exit from that same attempt, but not an unrelated trade, account, manual adjustment or later re-entry. Recompute each future window because an older winning partial aging out can increase the remaining charged loss. Preserve this nuance; do not replace it with gross-loss charging or unrestricted account-wide P/L netting.

0DTE uses the selected Eastern calendar date, its saved session opening equity/risk percentages when present, and the existing derived opening-equity fallback otherwise. Daily budget and per-trade cap use that session's opening basis. Available capacity equals budget minus charged realized losses minus existing open reserves. `linkedDailyRisk` reports negative capacity as exceeded, clamps remaining/spendable to nonnegative values and forces spendable to zero during an active absolute-timestamp lockout. Unknown/conflicting execution evidence makes capacity unavailable. Do not allow unrelated wins, archive actions or stale snapshots to replenish risk improperly.

## Storage and ownership

- Local ledger key: `swing-risk-desk:data:v1`; recovery IndexedDB: `swing-risk-desk-recovery-v1`. Preserve accounts, positions, adjustments, closed sessions, broker inbox/import log, conflicts, archive, revision metadata and unknown compatible fields.
- Draft/saved-idea board: `swing-risk-desk:planning-board:v3`, with older v2 retained as migration/recovery evidence. This is the offline draft board, with independent owner-scoped cloud sync outside the trade ledger. Ledger backups exclude the planner board and device-local preferences.
- Cloud Supabase project: `qgfahvkcbdqfmjbpxgec`. `desk_snapshots` and `desk_snapshot_history` use existing revision/history protections. Cloud is the merge base; combine stable-ID additions and preserve stronger verified evidence, session freezes and lockouts. Do not equate a local technical revision with cloud recency.
- Market State remains on its separate `lcmyjxalriloybgbiwpx` database and owns append-only source planning/journal/candle records. Only eligible, explicitly linked Options/0DTE accounts use the bridge. Desk owns financial ledger, reserves, exits and lockouts; account names alone are not authorization.
- Journal archive is visibility-only. Explicit erroneous provisional-entry return requires source/receipt/mapping/ledger consistency, no protected verified fill/exit or unresolved broker evidence, and an atomic acknowledged Desk transition retaining full audit lineage. Restore does not automatically resubmit. SQL history protection must also defeat generic delete/remove and stale archive tombstones.

## Complete Edge deployment closure

Deployed Edge `risk-bridge` is ACTIVE version 3: preserved `index.ts` plus all 15 reviewed `lib/` modules: `risk-bridge-handler.mjs`, `linked-bridge.mjs`, `linked-revisions.mjs`, `linked-return.mjs`, `linked-entry.mjs`, `linked-broker.mjs`, `linked-daily-risk.mjs`, `intraday.mjs`, `linked-correction.mjs`, `risk.mjs`, `fees.mjs`, `planner-contract.mjs`, `calendar.mjs`, `ibkr.mjs`, `option-preview.mjs`. Retain the existing internal JWT validation and platform `verify_jwt=false` setting. All 16 deployed files match the reviewed bundle byte-for-byte. Migration `risk_bridge_v355_safe_return_execution_protection` applied the return RPC and execution-history guard; SQL function source hashes match the candidate and return RPC is service-role-only. Existing data/permissions are preserved. Never apply a partial module upgrade.

## Backup, rollout and rollback

PENDING_CHANGES.md holds the paired frontend rollback pins and required execution order. Earlier private schema `release_backup_20261212_v355` contains previous Edge files (15 including its entrypoint), 13 SQL definitions/ACLs, and protected server snapshots; same-project copies supplement independent export backups. Independent private cloud archive read-back/SHA-256 checks passed; browser full-backup downloads completed from both Desk tabs/current Market and a verified Market checkpoint. Browser file paths were not exposed, so host-side inspection/checksums of those files are not claimed. Do not publish backup contents, secrets or private record identifiers in source control.

The release disabled the bridge, applied reviewed SQL/full Edge closure, verified both frontend releases and account/data invariants, then restored original enabled=true. Desk snapshot rows/revisions and earlier Market events/candles remain preserved. Future upgrades must follow the same coordinated order. If recovery is required, disable bridge and roll back code first. Never overwrite newer executions, notes, reserves, realized losses or lockouts with an old backup; reconcile later activity first. Browser storage must remain intact.

## Verification boundaries

This map is based on tracked candidate source and directly checked Vercel metadata/HTTP responses. PENDING_CHANGES.md separates historical fixture/browser results from fresh resumed verification. Preview READY is build/hosting evidence, not proof of every authenticated flow; desktop/mobile Chromium is not physical iPad/Galaxy Fold verification. No fake production trades are permitted for tests.

