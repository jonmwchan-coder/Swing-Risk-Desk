## v3.74.2 | Calculator editing continuity | December 31, 2026

Asynchronous market data, listing and ordinary risk redraws must preserve the active editable control itself, including unfinished native number/date input, caret, text selection and mobile keyboard; do not fake continuity by refocusing a new DOM node. Update non-editing quote/risk outputs in place. Defer automatic writes to active 0DTE price/spot/IV/quantity editors; latest valid manual input wins. Safety changes (lockout, session/account switch) must take effect immediately. Preserve actual broker-fill validation, live risk calculation, account isolation, and existing request cadence. Exercise delayed quote completion and ledger redraws during editing in real Chromium at desktop/mobile widths, plus lockout while editing.

## v3.74.1 | ATM range missing IV fix | December 31, 2026

Missing provider IV does not invalidate fresh, usable ATM quotes. Only exact nearest standard call/put midpoint or same-strike parity IV may support the fallback, with fresh same-day timestamps. No wing, historical stale or manually entered IV substitution.

## v3.74.0 | 0DTE analysis and chain | Unreleased | December 31, 2026

Keep intraday projections separate from saved swing ideas. Revalidate the selected chain row and clear the previous premium when the contract changes. Reject estimated premiums as fills. Ignore late responses after closing or switching portfolios. Use the shared session cutoff and preserve unsupported-index and missing-data warnings. Keep Analyze % and View chain together in the upper action row, with the same Hide % / Hide chain labels. When analysis is active, collapse form fields into a contract summary and expose the expand button. Closing restores focus and scroll position. Keep chain selection and actual-fill protection intact. Preserve the full Chromium smoke checks at desktop, tablet and mobile widths.

## v3.73.4 | Premarket IV consistency | December 29, 2026

Test quote consistency at quote time using a synchronized market observation. Never calibrate from the requested trigger, a later spot, or a stale quote. Keep live indicative midpoint, projected opening value and executable ask distinct.

## Directional pricing (v3.73.3)

Both pricing fields stay on the same row in a responsive group. Refresh icons sit to the right of erasers; no extra text refresh beneath premium. Only a qualified current market anchor can be used for a market refresh. Never override an intervening user edit. One-shot flash on the source, direction arrow moves once then remains static; honor reduced motion.

## Quote clear gesture (v3.73.2)

Keep individual muted, borderless eraser controls immediately beside their inputs and keyboard accessible; no red. Refresh remains separate. Clearing both in either order must restore the data-first engine, even when first-clear recalculation immediately repopulates the cleared field. Do not turn derived premiums into actual fills, change manual quantity mode, or add recurring quote polling.

## 3.73.1 | December 24, 2026 (authorized candidate)

Accept qualifying exact-contract indicative quote first, even outside RTH only for documented eligible option sessions. Check exchange calendar/expiry, same session, <=120s, positive uncrossed bid/ask, strict max($0.05,35% of mid), exact identity and provider flags on receipt and use; never misrepresent indicative as OPRA or actual fill. Do not promote stale references/cached IV to a quote. Manual scenarios remain deliberate. Initial Cboe eligibility class list is dated; verify future changes before expanding; do not add provider requests/polling, subscriptions or risk loopholes. Quote diagnostics are read-only; transient pricing inputs cannot generate plan intent writes. Preserve independent actual fill confirmation.

## 3.73.0 pricing rules

Never confuse listing absence with unavailable pricing. Confirmed absent provider listing greyed, strike remains editable, eligible actual fills remain importable. An outage cannot prove nonexistence. Never make quoteFresh true because an interval-derived forecast exists. Keep synchronization, IV-bound and actual-fill protections. Refuse zero/crossed/extremely wide/ill-conditioned quote inversion. Do not use current overnight spot to calibrate stale premiums. Do not use IV ranges as statistical confidence intervals or opening price guarantees. Keep model/quote timestamp, sources, and expiry calendar visible. No additional broker subscription without approval; optional entitlement diagnostic is local only.

## 3.72.0 | December 24, 2026

Preserve free-only pricing. No competing brokerage sessions. Do not carry prior quotes as live or equate parity with traded spot. Keep synchronized anchors, exact contracts, manual fills, owner authentication, late-response guards and local-only history. Never use SPX AM settlement for SPXW.

## Permanent egress regression requirement

Active/focused-only routine revision read, owner-scoped browser lease; local writes and manual sync bypass lease. Service-only compact receipt batch (40 IDs), durable per-owner weighted read circuit breaker (20/min, 600/hour, 1800/day). Risk reads cost 1, receipt reads cost 4. Mutations and final risk checks unchanged. Never remove the budget, identity validation, or stale-risk fail-closed behavior; test cross-tab leadership, receipt parity, offline retries and paired release before deployment.

# Swing Risk Desk development rules

## Egress incident guard (2026-12-23)

Never routinely fetch a full cross-app ledger. Retain compact risk projection, old-client protocol guard, bounded visible refresh and change-driven writes. Do not weaken unresolved receipts, broker evidence, ownership or exact server-side mutation validation to save bandwidth. Measure actual query payload and request rates after releases; no uncontrolled interval or retry loops.


## Opening estimate safeguards (v3.71.0 candidate)

For standard equity/ETF contracts before 9:30 ET, never choose a stale/indicative midpoint just because its timestamp is recent. Use an unanchored, time-aware model with fresh premarket underlying and an explicit IV assumption; retain the observed reference separately. Never fabricate IV, price, quote time, or actual fills. Relative IV sensitivity is not a guaranteed range. Keep IV/sensitivity and provenance in collapsed Quote details, not a separate calculator; both pricing fields are directly editable and last edited input drives the other without overwriting it. A modeled premium is a planning input only; require actual fill for execution records. Preserve all manual inputs, quote-source labels, portfolio limits and existing no-polling architecture. Reject unsupported index settlement estimates.

## Premarket pricing and input stability

Do not treat a zero bid, crossed market, missing IV, stale quote or a modeled price as a current executable quote. In the regular session prefer a fresh exact-contract indicative midpoint for automatic estimates; preserve manual drivers and original timestamps. Preserve the native focused input through asynchronous quote/sync redraws; never retain a stale editor across account/contract changes. Do not introduce recurring quote or database polling.

## v3.70.0 — phantom loss exposure

Never add indicative unrealized losses to used capacity, alter reserved risk, or allow gains to offset gross loss monitoring. Keep sticky exposure unfiltered, selected-account only, and historical views without live marks. Missing marks must not be reported as zero. Reuse existing quote queue, no extra polling or synced UI preferences.

## Quick Size Check click stability

A planner redraw during a pointer gesture must not destroy the pressed expand/collapse button. Apply the latest model when the native click completes, cancel safely, and never convert a presentation action into a ledger edit.

## v3.69.0 — Analyze % and portfolio refresh

Keep current holdings scoped to the selected portfolio and exact option contract. Hypothetical adds must never become executions, consume capacity or alter the recorded basis. Preserve frozen snapshots. Mark failed refreshes as stale, retain prior values and deduplicate pending requests.

## Planner synchronization discipline (v3.68.0)

Never introduce recurring planner DB reads/writes while idle. Use explicit persisted user changes, debounce, owner-scoped Realtime deltas, and fresh snapshots only for startup/reconnect/manual sync or missed revisions. Never overwrite another device on a stale revision; bound retry and retain local changes. Quote refresh, auto sizing, UI sorting/expansion do not constitute cloud edits. Add request-count, conflict, deletion, owner isolation and replay tests for any sync change. Ledger polling and risk protections are separate. Retired planner write RPCs must be non-mutating and return an explicit non-2xx response without throwing a database exception or acknowledging an obsolete save. Do not restore legacy whole-board writes as a frontend rollback shortcut.


## v3.63.0 — Quick Size Check active bids

Keep bid premium fixed through quote refreshes and premium edits. Clear the marker on a contract change. Clear an active bid before parking the idea. Portfolio copies start without a bid marker. These markers are user-managed and never represent brokerage order status.

## v3.62.2 — 0DTE dashboard order

Open intraday positions precede Quick size check, then attempts/reconciliation, in DOM and visual order at every width. Swing layout and risk logic unchanged. Authorized for release after regression checks. Baseline v3.62.1 main 1e2340200bb7a487355258ab1e312574f63e2f77 / dpl_GjhdvtYZuzsiuJFg7EVpGwCbiWFD.


## Workspace navigation order

Quick size check (calculator) must immediately precede Capacity outlook in the shared navigation DOM and rendered order on desktop, collapsed sidebar, tablet and mobile dock (left to right). Keep Capacity outlook hidden in 0DTE mode. Preserve icons, styling, focus order and risk behavior; test geometry as well as DOM order.


## Sticky navigation and compact risk summary (v3.62.0)

All workspace views remain accessible via the single sticky rail/dock; labels never wrap when expanded, collapse preferences are local and viewport-specific. Dashboard links scroll with measured banner clearance. Compact risk uses the same displayed metrics and ring colors as the full dashboard; historical/preview/locked and exceeded states must remain explicit. Intraday quick sizing links to its own panel, not swing capacity. No risk or ledger mutations through navigation.


## Quick Size Check idea controls (v3.61.3 candidate)

Keep expand/collapse in a consistent left-side +/− column; never use the delete X to collapse. Keep X separate at upper right with explicit deletion confirmation. Idea-name hierarchy must remain below ticker; collapsed cards stay compact and accessible. Preserve stored drafts, sizing, saved ideas and actual positions when toggling.


## v3.61.1 — shared sizing UI

Both entry modes share visual layout but not risk windows. No auto-sizing for missing/invalid loss. Actual execution recording is advisory outside manual lockout; preserve broker truth. Test desktop/tablet/mobile and both risk modes.


## v3.61.0 — Quick Idea sizing

Keep existing held stress and strict full reserve. Preserve manual quantities until Auto or sizing input changes. Never restore recorded quantities automatically. Run tests/quick-size.test.mjs.

## 0DTE trade notes (v3.60.3 live)

0DTE and swing must reuse the same optional thesis / trade idea, catalyst / why now, entry trigger / evidence, management / exit plan and additional notes fields and ledger properties. Keep notes and plan revision history separate from economic fields and Market State originals. Do not overwrite cross-app notes or automatically transfer them to a distinct attempt. No change to exit-specific annotation controls. Supersedes earlier prohibition on Desk 0DTE trade-plan notes.

## Gmail aliases are display-only (v3.60.2 live)

Only for displaying already-linked, verified Google identity on the original authenticated UUID, personal gmail.com usernames may ignore dots. Do not remove dots from custom domains, treat plus tags or other domains as aliases, or use normalization to grant ledger access. Retain review status if any linked Google identity is unverified or nonmatching. Never modify auth.users/identities to clear a cosmetic warning. Email fallback remains required; manual linking should be off after successful linking.

## Current release rule — Google linking (v3.60.1 live)

The owner has explicitly requested that email magic-link authentication remain available. Do not disable email or re-enable public signup as a linking workaround. Manual linking is temporary and user-controlled; verify same original owner and Google email before declaring success, then disable manual linking. Local data visible while signed out is not proof of account authentication. Strict zero-failure CI is deployed; branch-protection enforcement was not verified. No changes to Market State authentication without separate approval.

## Google linking recovery (v3.60.1 candidate)

Retain existing email magic-link login. Do not reopen public signups to repair a failed OAuth match. Use signed-in, original-owner identity linking through supported Supabase APIs, with verified session, confirmed ledger sync, explicit account choice and same-email post-link verification. Never fabricate or manually edit auth identities, change the original user UUID, or disable the last working sign-in method. Do not claim Google is linked based solely on locally cached trades or the presence of a Google button. Temporary manual-link setting is user-controlled and should be disabled again after successful verification. Distinguish linked identity from current session provider. Surface callback failures rather than silently showing the sample ledger.

## Private login and identity preservation (v3.60 candidate)

Never delete/recreate an existing auth user to add a login provider. Google must link to the original verified Supabase UUID; check exact ownership and data continuity before release. Disable new signups and anonymous login for private deployment after reviewing shared project dependencies; use fixed approved redirects, only basic identity scopes, PKCE, and existing RLS/CAS. Never commit credentials, auth tokens, or real ledger exports. Preserve email fallback and currently signed-in recovery device until verified. Foreign/unverified identity or missing private snapshot must not initialize, read or overwrite the ledger; keep browser data local and intact. Feature gate defaults off; preview must never write to live history. No Market State/auth/database migration or production activation without explicit approval. Test owner mismatch, same owner, email fallback, sign-out and stale callbacks.

## Regression quality gate (maintenance candidate)

A release requires a fully passing general test suite, independently passing linked integration tests and desktop/mobile Chromium checks for the exact candidate. Zero new failures is not sufficient; never whitelist, skip, weaken, or delete valid protections to reach green. Fix genuine defects and replace obsolete source/label assertions with equivalent or stronger behavioral/numerical checks. Test fixtures must use deterministic execution dates and synthetic/offline brokerage and quote responses. Test release consistency against the current package version, never a historical version literal. Require every discovered test to pass (including zero skipped, cancelled or TODO tests), with nonzero test count and verified TAP summary. Run strict CI on every branch and pull request; new branches must not require workflow allowlist edits. Preserve release authorization: never merge or deploy merely because CI passed. Required status checks should be enforced by repository branch protection before relying on automatic blocking; CI success alone does not configure protection.

## Manual execution date independence (v3.59.1)

Manual exit recording must remain fast and available after hours, on weekends, and from historical or preview dashboard views. The dashboard as-of date must never gate closing an open 0DTE position. Use an editable actual trading date, sensible session/expiry default, actual or approximate user-supplied historical time, same-day automatic time, current/historical quantity and full sequence checks. Never record a fabricated weekend/future/post-expiry execution or release reserve without a corresponding provisional exit. Broker fills remain authoritative; preserve deduplication, account isolation, verified execution safeguards and actual-day risk accounting. Add weekend and live-session browser coverage.

## v3.59 candidate — cross-app risk and receipt synchronization (not released)

Read-only production inspection confirmed the saved 5% default at cloud revision 146 while the Saturday session remained frozen at 4%. v3.58 Desk previews the next trading session but the deployed version-4 Edge risk endpoint still calculates the Eastern calendar date. Linked Undo is saved through debounced CAS, whereas Market polls risk every 10 seconds and scans receipts every 30 seconds. This candidate adds immediate guarded cloud flush and honest acknowledgement for risk-sensitive saves and linked Undo, with no bypass of paused sync or protection; it adds opt-in read-only planningPreview to the existing risk action. Preserve sessionDateET as current ET freshness date and expose riskDateET and planningPreview; outside hours upcoming preview is not spendable. Legacy clients retain the original calendar-date projection. Market candidate uses this option, refreshes visible risk on a shorter interval, and rechecks current-account receipts when the Desk revision changes. No schema, brokerage records or execution guards change. Coordinated release requires the full reviewed Edge dependency bundle (adds intraday-risk-policy.mjs), then both frontends, validation and rollback pins. No production authorization for this new scope yet. Tests pending.

Previous v3.58 production verified: 11edf8b804dc7d471a8756e8a580d78087c3a6e3 / dpl_72H3KNXWXU2JUgndngEXeW2oPaBF, CI 49003516677: 355/373 passed, 18 unchanged baseline failures, 33/33 linked integration, desktop/mobile Chromium passed. Edge version 4 and Market V29.2.5 (6b822a542e670dfb9c83f2f28ff948e2be84ad0e / dpl_FG1t1e8KsdjTzEfiSQGjrYjwFUGf) remain production. No production record modified by investigation.


## v3.58 — permanent 0DTE risk rule scheduling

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

## Current continuity and completed release — December 12, 2026

The authoritative current status is the top checkpoint in PENDING_CHANGES.md and verified releases in CHANGELOG.md. Current verified live pair: Market State **V29.2** / Desk **v3.55**. The coordinated backend and both frontend releases are DEPLOYED; no implementation or rollout item from this scope remains pending. Functional-release commits: Market `fe5b804757a2fceafefb826dace4a3d31d5d81b4` (PR #22), Desk `efd6d4001f89a153ca2e93ca9165c40c0a0ae656` (PR #42). Later docs-only commits do not require a public version bump. The user's resumed instruction explicitly authorized this completed coordinated scope; do not reopen completed gates or repeatedly ask for the same approval.

Read docs from current `main` plus the active integrated release branch; old instructions to use only the initialization docs branch are superseded. Preserve all approved cross-chat changes, current HEAD checks and the four permanent docs in GitHub. The older phase/status labels below do not override newer verified deployment evidence. Automatic Git previews are intentionally disabled except `main`; preserve the preference against repeated intermediate previews. A final preview is not production.

No broader authorization is implied: future ordinary fixes still default to implement, test, commit and hold. No new repository/app/database, private-data publication, destructive reset, real production test trade, force-push or weakened approval/safety control is authorized. Retain immutable broker evidence, independent account risk, notes, local drafts, storage/sync/auth and existing approved UI.

This release verified independent archive read-back/hashes, completed existing browser backup downloads, preserved previous deployment/Edge/SQL recovery assets, and checked the complete backend dependency closure and both live frontends. Keep the documented boundary that browser download files were not host-inspected. Future coordinated releases must repeat the applicable freshness/compatibility checks. Disable the bridge during the upgrade, recheck exact production aliases and backend contents, then reactivate only after compatibility/mapping checks. Roll back code first; never rewind newer trading data or clear browser storage. Report scoped evidence and remaining physical-device limitations honestly. Exact pins and sequence are maintained in PENDING_CHANGES.md.

### Calculation and UI contracts

Keep the canonical calculation behavior in `lib/risk.mjs` and `lib/intraday.mjs`: configured swing session windows; per-attempt net loss charges without unrelated profit offsets; open risk reserves; 0DTE fixed opening equity and daily/per-trade limits; absolute-time lockouts; account/fee/FX identity. Planning estimates do not create executions. Preserve existing partial exits, re-entry, broker reconciliation, saved ideas, historical annotations and full backup/merge recovery.

Use the existing compact responsive controls and live-trading hierarchy. Changes to popup/outside-dismiss behavior must preserve drafts and must not submit a trade. Run relevant pure/SQL/browser tests against isolated fixtures and compare to current production; distinguish pre-existing failures from regressions. Version title/footer, package metadata and service-worker generation together at an actual release, not for every internal commit.

## Established broker-evidence requirements

These permanent safety requirements supplement the project instructions and documented release gates in PENDING_CHANGES.md.

## Broker evidence and archive boundaries
- Original brokerage imports (IBKR and Topstep where applicable), execution IDs, account, side, contract, timestamps, quantities, prices, fees and raw execution evidence are immutable. Matching, grouping, split/merge, annotations and planning revisions must preserve the source evidence and never create duplicate financial executions.
- A Market journal archive is visibility-only. Explicit erroneous-entry return is a separate Desk-owned, atomic, revision-checked operation for an unverified single-entry provisional position with no exit/history or matching broker evidence; require current confirmation, account mapping and acknowledgement. Never return verified risk. Restoring a journal record must not automatically resubmit it.
- Block generic deletion/removal of verified positions or executions; old archive tombstones cannot suppress later verified evidence. Preserve previous records and receipt lineage. Fail closed on conflicting, missing or unresolved evidence. Keep realized losses, open reservations, risk windows, lockouts and account isolation intact.
- Test duplicate/concurrent operations, lost acknowledgements, stale revisions, raw imports without mappings, verified fills/exits and valid merges. Compare against current production. Deploy the entire tested Edge module dependency graph and verify exact content. No production release without current independent verified backups and rollback pins.

