## v3.74.2 | Quick calculator input focus | December 31, 2026

Keep the original editable control, caret and unfinished input during asynchronous quote/listing and same-session risk refreshes in both Swing and 0DTE. Recalculate risk and sizing in place; defer automatic price/underlying writes to an active 0DTE pricing editor until it is left. Manual edits retain precedence. No additional requests, database changes or changes to risk formulas. New portfolio/session, a clear/record action and active risk lockout still take effect immediately.

## v3.74.1 | ATM range missing IV fix | December 31, 2026

Fix the 0DTE ATM range when raw Alpaca IV is missing. Reuse the exact nearest-strike midpoint IV or same-strike call/put parity calibration with recent quotes. Explicit Refresh quote retries the shared range lookup.

## v3.74.0 | 0DTE analysis and chain | Unreleased | December 31, 2026

Added Analyze % and View chain to intraday Quick size check. Both panels show the ATM expected underlying range when available. Chain selection fills the side and strike, clearing the old premium on a contract change. Match swing calculator control placement, active labels and compact contract summary. Analyze % folds entry details and close or expand restores them with smooth, reduced-motion-aware scrolling. Chain keeps entry details available.

## v3.73.4 | Premarket IV consistency | December 29, 2026

Correct inconsistent provider IV in eligible premarket scenarios. Preserve in-spread IV, manual overrides, and existing fallbacks. Show a diagnostic opening scenario for stale premarket spot. No new requests or database changes.

## v3.73.3 — directional pricing controls

Both quick calculators keep underlying and premium side by side with muted inline eraser and refresh icons. Market refresh anchors a qualified current spot or exact option midpoint and solves the opposite field. One-time source border fade and directional arrow motion, then static cue; reduced motion respected. Unavailable requested anchor falls back to data-first pricing.

## v3.73.2 — compact quote field clears (candidate)

Two muted teal-grey eraser controls beside the underlying and premium inputs (no red or heavy border) in Swing and 0DTE. Single clear solves from the opposite field; consecutive opposite clears restore data-first automatic pricing with an exact-contract refresh. Market or modeled premiums retained as reverse-solve references remain sizing-only. Manual quantity mode and risk controls unchanged.

## 3.73.1 | December 24, 2026 (authorized candidate)

Shared data-first quote gate and selector for Swing and 0DTE: exact contract, positive uncrossed pair, strict spread, <=120s, same confirmed active option session (including approved premarket/curb), no stale cross-session carry. Quote first even when IV missing; bounded theoretical fallback otherwise, preserve manual forward/reverse scenario and sizing-only protections. Compact copyable diagnostic panel includes raw bid/ask/mid/spread, gate at response/use, source and fallback reason, timestamps, IV confidence and valuation time. IV bands are device-derived, not cloud writes. Cboe launch eligibility from notice C2026101506; Alpaca indicative feed remains modified, not executable OPRA.

## 3.73.0 | December 24, 2026

- Includes the pending 3.72.1 opening-time label for both forward and reverse pricing.
- Strict live midpoint threshold unchanged. Secondary exact historical bid/ask IV inversion requires two identifiable roots, genuine quote-time underlying, at most 50% relative spread and at most 60% relative IV-band width. Clearly low-confidence and theoretical only; no executable quote claim.
- Same-expiry call/put bracketing, synchronized neighbor anchors, bounded interval persistence and explicit quote-derived premium range. No extrapolation. Confirmed unavailable strike/side greyed; provider outage remains unverified. Manual actual-fill paths unchanged.
- Replayed RDDT Dec 24 $115C at $116 planned spot: IV 46.05%, 9:30 ET model $1.1005, quote-derived range $1.0462–$1.1669. User's IBKR model IV 49.46% yields $1.1212 in our model, not an IBKR-reported premium.
- Optional local read-only TWS entitlement probe; no Helper, Market State, DB, billing or broker permissions changed. Real IBKR API access and observed opening quote comparison still require user-side samples.

## 3.72.1 | December 24, 2026 (pending)

Unreleased v3.72.1: compact opening valuation time on swing and intraday calculator estimates.

## 3.72.0 | December 24, 2026

Free pricing upgrade. Compact Quick and intraday scenarios, recovery for missing IV, paired quote and curve fallback, bounded local history, early-close and SPXW scenarios, read-only owner API. Indicative estimates only. No changes to execution, sync, risk accounting or limits.

## 3.71.2 — egress hardening (2026-12-23)

Active/focused-only routine revision read, owner-scoped browser lease; local writes and manual sync bypass lease. Service-only compact receipt batch (40 IDs), durable per-owner weighted read circuit breaker (20/min, 600/hour, 1800/day). Risk reads cost 1, receipt reads cost 4. Mutations and final risk checks unchanged.

# Swing Risk Desk — production release history

## v3.71.1 — emergency Supabase egress containment (2026-12-23)

Bridge protocol 2 required for Market calls; outdated clients fail before auth/ledger reads, preserving local records. Compact service-only risk context retains linked account financial inputs plus receipt/unresolved evidence; mutation context unchanged. Idle Desk revision checks slow from 4s to 60s; change writes and guarded explicit flush remain immediate. Edge v7 deployed; frontend candidate pending release verification.


## v3.71.0 — opening premium model (candidate, not deployed)

Standard US equity/ETF options: from 4:00–9:30 ET on a session, Quick Size Check prices at the upcoming 9:30 open using a timestamped premarket underlying and exact-contract IV. The indicative midpoint remains a reference, not the opening estimate. The existing adjacent underlying/premium fields are bidirectional: last edited input controls the model; compact derived-field labels only. IV override, timestamps and relative ±20% sensitivity live in closed-by-default Quote details. Added explicit missing/stale-input handling. Prior captured regular-session IV may be retained separately from a new indicative quote. Analyze % no longer anchors equity pre-open projections to the indicative midpoint or its stale spread. Dedicated same-day Quick Entry shares the same seven-field contract row and bidirectional model; computed premiums update sizing directly. Actual execution requires a manually supplied fill price. No risk ledger, database, broker, portfolio or polling changes.

## v3.70.1 — premarket premium and editor focus (released; opening priority superseded by candidate v3.71.0)

Prefer recent same-contract indicative midpoint over automatic opening estimate; preserve manual scenario pricing and fallback to explicitly labeled model when available. Refresh missing/stale automatic quotes when opening an idea. Keep the focused underlying/premium input connected during asynchronous planner redraws. No ledger, risk or database changes.

## v3.70.0 — swing unrealized-loss exposure and dashboard refresh

Added a segmented, filterable gross unrealized-loss inner ring, an all-position compact sticky percentage, a collapsible exposure legend replacing the three swing dashboard cards, net unrealized P/L and manual refresh in the hero/sticky banner. Indicative quote gaps remain unknown and aged quotes are marked; prices do not alter risk reserves or sizing. No schema changes. Release authorized Dec 22; production status tracked in PR and Vercel.

## v3.69.1 — Quick Size Check interaction stability

Keep the Quick Size Check expand/collapse button connected until its click is handled, including when incoming planner state or a quote triggers a redraw. No risk accounting or database changes. Restore current holdings and combined Analyze % bases on weekends/holidays by comparing effective trading sessions; historical session restrictions remain. Browser regression explicitly verifies the v3.69.0 scenario-basis selector and portfolio refresh. Release verification tracked in PR #90.

## v3.69.0 — Analyze % and portfolio refresh

Unified the Analyze % basis controls, remaining entry summary, scenario history and portfolio target copying. Added manual portfolio quote refresh with stale marks. Updated app.js, styles.css, index.html, sw.js and package.json. The available Node subset passed 122 tests including tests/desk-scenarios.test.mjs. Synthetic position checks covered two portfolios, saved scenarios and failed refresh. Full browser validation remains outstanding.

## v3.68.0 — backend legacy planner RPC retirement (2026-12-20)

- Retired full-board `save_desk_planner_board` writes; original signature returns HTTP 410 with a negative error-body sentinel and never changes the board. Older tabs can keep sending rejected requests until reload; local drafts are not acknowledged as saved.
- Current `read_desk_planner_board`, `patch_desk_planner_board`, owner-scoped Realtime notifications and all ledger/risk code remain unchanged. Transaction-rollback SQL checks verified rejection of both matching/stale revisions, board preservation, patch/read, active bid, event delta and saved-idea movement. Full local Node regression: 421/421.
- Backend-only deployment; production client remains 3.68.0. Physical-device end-to-end check remains pending. Original function definition is in `supabase/2026-12-17-planner-board-sync.sql`; do not reinstate obsolete writes without explicit rollback review.

## v3.68.0 — Urgent planner synchronization hotfix

- Remove the four-second planner polling loop. Start/reconnect once using a fresh owner-scoped snapshot; debounce real local edits and send only affected idea IDs/fields.
- Receive owner-scoped Realtime delta notifications, recover a missed revision with a snapshot, ignore derived auto quotes/quantities/fees, and stop after two CAS attempts while retaining local drafts.
- Existing planner board, idea/bid ownership, trade ledger and risk calculations are preserved. Add a private-by-RLS notification table and guarded JSON patch RPC. Existing legacy clients must reload.
- Issue #87; release status and checks tracked by the release PR.


## v3.67.4 — Fill corrections and IBKR partial reconciliation

- Use corrected manual swing entries and exits across ledger load, sync, position and risk calculations, and single-trade exports.
- Replace uniquely matched provisional executions with their IBKR partial fills and retain originals in the audit history. Hold ambiguous overlaps for review.
- No database migration. Production verification is tracked on the release pull request.

## v3.67.3 — Carry idea names into trade plans

- Prefill the editable Thesis / Trade Idea field when recording a named Quick Size Check idea as a new position. The confirmed thesis is saved with the plan and included in the single-trade export.

## v3.67.2 — Compact idea and projection layout

- Group planned and stressed loss, omit the manual premium banner, and show the one-contract CAD shortfall beside the quantity field.
- Prompt for positive quantity on unheld ideas. Analyze existing holdings using their remaining quantity and cost basis.
- Use the standard collapsed card during analysis and smoothly return to the reopened idea below the sticky banners.
- Move the portfolio into the contract row, then show the idea name and a labeled entry basis below.

## v3.67.1 — Quick idea analysis and editing

- Collapse the idea editor for Analyze %, then reopen the selected idea below the sticky banners when closing the panel.
- Highlight incomplete analysis inputs, keep the edited idea in place, and explain disabled recording and sizing shortfalls.
- Show the scenario’s quantity, entry premium and cost basis. Use remaining contracts and entry cost when the selected portfolio holds the exact contract. Use the proposed entry or a labeled one-contract scenario for unheld ideas.
- Return to the top of the dashboard in a single scroll transition and refresh the app shell assets.

## v3.67.0 — Positions and Settings workspace controls

- Keep the remaining USD risk budget, indicative unrealized P/L, equity impact and portfolio switcher in a sticky Positions row.
- Start open cards collapsed with performance, open quantity and trade management actions. Restore full details with the plus/minus toggle.
- Use uppercase pale-mint workspace headings.
- Keep Save settings and the portfolio picker visible in Settings. The picker shows active bids and open swings. Save activates after an edit and confirms successful saves with a fading notification.

## v3.66.0 — Quick Size Check premium estimates

Add a two-way stock/premium estimate to the existing swing calculator. Auto sizing uses the estimated premium through the existing sizing rules. Shorten Premium and Fees labels and narrow the fees input.

## v3.65.1 — Positions market value and return

- Display USD amounts on Positions & partial exits, including the indicative midpoint.
- Show the unrealized return beside Market Value using the cost basis of remaining contracts, including buy fees.

## v3.65.0 — portfolio switching and swing entry corrections

- Allow corrections to original manual swing buys and scale-ins from Fills / corrections, with a journal record of the changes.

- Show the current portfolio and a compact account switcher on the right side of the sticky risk bar.

- Use yellow active-bid badges and green open-swing badges in both portfolio menu states.

- Show a green open swing position count beside the active-bid badge in each swing portfolio. The count follows remaining ledger quantity and the current date.

## v3.64.0 — cross-device Quick Size Check

Sync active ideas, saved ideas and active-bid markers between signed-in browsers. Planner updates use a separate Supabase board and leave the ledger and risk calculations unchanged. Migration and production deployment are pending.

## v3.63.1 — Quick Size Check summary and bid display

- Show Total Ideas Cost, Risk Used, Risk Left and Active Bids Total in CAD. Keep the yellow Active Bids count separate from the yellow CAD total. The bid total uses captured premiums and quantities before fees. Older markers use the idea's current quantity.
- Keep all seven summary tiles visible without horizontal scrolling, with a compact Ideas tile and smaller CAD prefixes.
- Show stressed loss beside planned loss in the right-aligned idea details. Highlight active bid tickers and align portfolio bid badges on the right.

Includes PRs #64–#67. Prior production deployment for rollback: `dpl_CQi7Mu7FpZgUTdYhk5aCJY9mw51H`.

## v3.63.0 — Quick Size Check active bids

Click the expanded contract banner to capture the current Buy Premium as an active bid. Collapsed ideas show the contract and yellow bid pill on the right. The portfolio picker displays a circled count. The fixed idea-cap callout stays visible while the full-card outline is removed.

## v3.62.2 — 0DTE dashboard order

Open intraday positions precede Quick size check, then attempts/reconciliation, in DOM and visual order at every width. Swing layout and risk logic unchanged. Authorized for release after regression checks. Baseline v3.62.1 main 1e2340200bb7a487355258ab1e312574f63e2f77 / dpl_GjhdvtYZuzsiuJFg7EVpGwCbiWFD.


## v3.62.1 — calculator navigation order

Preserve Quick size check immediately before Capacity outlook in the shared navigation DOM, even on account-mode refresh; 0DTE continues to hide Capacity outlook. Renew shell cache and add actual rendered-order tests at desktop (expanded/collapsed), tablet (expanded/collapsed), and phone widths. No icons, styling, calculations, backend or trade data changed.


## v3.62.0 — workspace navigation and compact risk summary

Single sticky, content-width navigation rail replaces the top tabs, with per-viewport collapse preferences, dashboard section links and mobile bottom dock. Compact sticky risk banner reuses the original dashboard metrics, donut and warning states (including intraday preview/lockout). The Quick Size Check summary sticks below the measured banner. No calculation, brokerage, database or authentication changes. Release authorization received Dec 16 ET; candidate verification required.


## v3.61.3 — Quick Size Check expansion controls (candidate)

Replace Edit/Done with a stable left-side +/− button; keep deletion independently labeled at upper right and require explicit confirmation for active drafts. Idea names are 15px, with 17px ticker hierarchy and more spacing. Saved-idea workflow, risk calculations and data models unchanged.


## v3.61.2 — Quick Size Check idea management

Collapse inactive swing draft cards into compact summaries, keep a single highlighted editor, and make Add idea prominent. Last modified is the default for browsers without a saved sort preference; recent changes are saved locally and do not reorder financial calculations. Saved ideas retain their existing storage and controls, with a themed deletion confirmation. The separate 0DTE sizing form remains intact.

## v3.61.1 — compact sizing in both modes (candidate)

Shared six-field contract row and five-field sizing row. 0DTE uses existing entryEstimate with daily cap, stressed loss, commissions and rounding; editable QTY and Auto, read-only stress, CAD capacity and next-unit shortfall. Swing retains existing basket engine.


## v3.61.0 — Quick Idea sizing

Swing Quick Size Check adds a 2× default multiplier, read-only stress, editable Auto quantity and next-contract CAD shortfall. ATM fixture uses a trading session even when 45 days ahead is a weekend. Recording accepts fractional stress. Updated app, planner storage and offline shell.

## v3.60.3 — 0DTE shared trade-plan fields (released)

All five existing swing plan fields now appear in 0DTE entry and Edit Plan, using the same renderer and serializer. Released 2026-12-15 after explicit user approval. Tested candidate `9e783fba250282759c3a02cd1944a7b668eb6770` passed 394/394 regression, 35/35 linked integration, and desktop/mobile Chromium including all five plan fields and reload (Actions `49569286624`). Production merge `e88106d81db0ca5d6e0c65e5b958343f05025adc`, deployment `dpl_HxaQk5whUBpqjoGaXqFcXPcRfaJG` READY and production alias verified. Rollback: `dpl_BrjCaniYjmP3cGYEAbNVtzsVLNrx` / v3.60.2. Initial error/fatal log query returned no entries; no drains configured. No database writes, schema, risk, brokerage, authentication or Market State changes performed during release. Live authenticated user workflow not exercised; synthetic regression and deployment checks passed.

## v3.60.2 — verified Gmail alias display (released)

Google account linking succeeded. Owner reports successful fresh incognito and phone Google logins. Read-only database check confirms original UUID, one user, one snapshot at revision 162, identical ledger content digest, 30 recovery versions and two verified email/Google identities. Linked Google email differs only by dots in personal gmail.com username. Fix the display-only comparison for dot-equivalent personal Gmail addresses; preserve exact comparison for other domains, no plus-tag or domain alias normalization. Continue warning for any attached unverified or mismatched Google identity. Existing server-verified UUID authorization, RLS, email fallback, PKCE and ledger unchanged. No Auth settings, identity, database or Market State modifications. Released to production on 2026-12-13. Exact tested commit `1312447b0e1b619691a9906deff7119ff6dd5c94`, deployment `dpl_BuWtsCw2WJrtKts51cYW44qjSAas`, READY with production alias verified; rollback deployment `dpl_sM3vRKiQgb5cMwh6uDVUk4VAWXZx`. Actions push `49174093312` and PR integration `49174108609` / Node `49174108677` passed: 392/392 full suite with zero failures/skips/cancellations/TODO, 35/35 linked integration, desktop/mobile Chromium. Before and after release, one original UUID, both email and Google identities, one ledger at revision 162 with identical content, and 30 recovery versions. No auth settings, identity, database, risk logic, or Market State changes. Owner's actual Google login already confirmed on desktop incognito and phone. Post-release display confirmation remains user-side; keep email enabled and manual linking disabled.

## v3.60.1 — released 2026-12-13

**Production READY and alias verified.** Exact tested commit `42242d5a49fb98e54260728ece6fb28c0e5a0e82`, Vercel deployment `dpl_5GY3DD2mLN6Po9ub4tiknskdihsf`; previous rollback deployment `dpl_E24CJxvmi2dFwswGv8RRDU9uvdKs`. Actions push `49172739968`, PR integration `49172753899` and Node `49172753909` all passed: 390/390 regression, zero failed/skipped/cancelled/TODO, 35/35 linked integration, desktop/mobile Chromium. Before and after release: one original email-only account, one snapshot at revision 162, identical content digest, 30 recovery versions. No risk calculations, Auth settings, database records or Market State changes. Email retained. New linking UI deployed; real Google identity linking still pending. Initial production runtime error/fatal scan returned no logs; no drains configured. Prior v3.60 and regression maintenance candidate descriptions below are historical and were released together through `fdd257ead9b7d81ff3d6903fef62fc83da0ac511`.

## v3.60.1 candidate — private account panel and explicit Google linking (not released)

Move cloud authentication to the top of Rules & data, center both account states, put status and explanations below, preserve email fallback. Signed-in card shows the actual verified user's email, Google linked only for matching verified identity, and sync/sign-out actions. The user's incognito attempt returned `signup_disabled`; read-only checks confirmed a single original email-only auth user, unchanged snapshot revision 162, unchanged content digest and 30 recovery versions. New authenticated Link Google account action uses Supabase linkIdentity, verified owner, same-email login hint, confirmed cloud sync and PKCE; it never creates a user or changes ledger ownership. Translate failed callback into an actionable message, clear error-only URL params, navigate to account panel. No production auth settings changed. Manual linking remains a one-time user-controlled Supabase setting; keep registration and anonymous sign-in disabled, email enabled. Verify same original UUID and matching Google identity, then disable manual linking. Candidate tests pending; deployment requires approval.

## v3.60 candidate — private Google and email login (not released)

Swing Desk only. Stacked on PR #50 strict-regression maintenance, which must be merged/approved first or integrated explicitly. Branded navy/mint cloud login UI and HTML magic-link template; opt-in Google OAuth uses PKCE, existing verified owner UUID pin and server-side getUser before ledger sync. Existing email fallback prevents signup, uses canonical redirect, preserves legacy flow until Google activation, and explains same-browser/device PKCE limitation. Reject absent original snapshot rather than initializing a replacement. Guard in-flight sync against identity changes. Existing RLS, risk math, CAS, bridge, local-first backups and brokerage reconciliation retained. No live auth/config/provider/SMTP or production change. Google credential setup and real account verification require user involvement; Free plan email customization may require custom SMTP. Verified exact candidate `cf854f386251e349433f7a08b49d33dacea5dd23`: Actions push run `49042812276` and PR integration `49042823621` / Node `49042823713`; 387/387 full regression, zero failed/skipped/cancelled/TODO, 35/35 linked tests, desktop/mobile Chromium passed. Eight new synthetic auth tests cover config gating, canonical redirect, disabled signup via email, foreign and unverified identities, original owner sync, missing original snapshot, sign-out during verification, and native magic-link template. Real Google provider, signup settings, SMTP, owner env flags and actual OAuth/email flow remain unconfigured or unverified; no live activation. PR #51 depends on PR #50.

## Regression maintenance — verified candidate (not released)

Reapply the previously prepared regression audit (`e044dcaa9494bad624c618c4ee16efdb14715bd9`) onto verified v3.59.1. Replace obsolete UI and release assertions with current behavior, model the additional underlying-price quote request explicitly, and restore deterministic synthetic browser fixtures. Preserve numerical risk, premium, manual IV, contract-selection, account-isolation and no-ledger-write protections. Add release-independent browser title validation. CI runs strict full regression, linked integration and Chromium checks on all branches and pull requests; remove the allowance for known baseline failures. No production code, backend, database, or broker changes. Initial candidate `afe66e8b5fef476105ec65704380a5cea56febe7`, Actions run `49040527839`, passed the complete Node suite 379/379 (0 failed, cancelled, skipped or TODO), 35/35 linked integration tests, and desktop/mobile Chromium. Follow-up hardens the TAP gate to reject skipped/TODO tests and corrects a duplicate YAML checkout key discovered in the separate Node workflow. Final tested functional/CI commit `a10042c988ba7062e2237ea9f98a877a42406745`: push Actions `49040617508` SUCCESS; PR Actions `49040623049` (integration) and `49040623082` (Node) SUCCESS. Strict gate verified 379/379 full suite, zero failures, cancelled, skipped or TODO; 35/35 linked integration; actual Chromium desktop/mobile passed. Intermediate workflow YAML/quoting issues corrected before final verification. Diff from live baseline contains only tests, CI and documentation. PR #50 is awaiting release approval. Repository ruleset list empty; branch-protection read returned HTTP 403, so required-status-check enforcement is not verified or changed. No production, database or broker data mutations. No merge/deploy authorization yet.

## v3.59.1 — manual 0DTE exit date (released)

Dec 12, 2026: allow Record exit from any dashboard date, including weekends and next-session preview. Default to the latest valid trading session at or before today/contract expiry; actual exit date is editable. Same-day time remains automatic if blank; historical time is supplied by the user (approximate permitted for provisional manual entries). Validate session, expiry, current remaining quantity, historical availability and transaction sequence before recording; preview uses the chosen date. Local risk updates immediately; use the existing guarded cloud flush. Broker reconciliation, fees, verified execution protections and risk calculations unchanged. Current production baseline v3.59 is independently verified at `9892f48f652090aa78add0c2585c2c2e054caacf` / `dpl_A3bysiPCcwFAUJSX5jA5938yeZpr`; older candidate notes below are historical.

**Verified production release:** Dec 12, 2026. Functional main commit `20047b6c27d66d0e5d749be7380d5a8d4acfb4c9` (PR #49), deployment `dpl_AeeFjJWwdNzyRikWXr7gHea6gPti` READY, production alias verified. Tested candidate `7b4d6e529f0bf7f46918cb4a37772c23f82453dd`, Actions run `49034591893`: 358/376 broad suite (18 unchanged baseline failures, zero new failures), 35/35 linked integration, actual Chromium desktop/mobile including weekend and same-day exits passed. No new runtime error/fatal logs in the initial 10-minute scan; no drains configured. Rollback: `9892f48f652090aa78add0c2585c2c2e054caacf` / `dpl_A3bysiPCcwFAUJSX5jA5938yeZpr`. No database, broker data, or Market State deployment performed in this release. Older v3.59 front-end hold notes below are historical; paired Edge/Market release status was not reverified here.

## v3.59 candidate — cross-app risk and receipt synchronization (not released)

Read-only production inspection confirmed the saved 5% default at cloud revision 146 while the Saturday session remained frozen at 4%. v3.58 Desk previews the next trading session but the deployed version-4 Edge risk endpoint still calculates the Eastern calendar date. Linked Undo is saved through debounced CAS, whereas Market polls risk every 10 seconds and scans receipts every 30 seconds. This candidate adds immediate guarded cloud flush and honest acknowledgement for risk-sensitive saves and linked Undo, with no bypass of paused sync or protection; it adds opt-in read-only planningPreview to the existing risk action. Preserve sessionDateET as current ET freshness date and expose riskDateET and planningPreview; outside hours upcoming preview is not spendable. Legacy clients retain the original calendar-date projection. Market candidate uses this option, refreshes visible risk on a shorter interval, and rechecks current-account receipts when the Desk revision changes. No schema, brokerage records or execution guards change. Coordinated release requires the full reviewed Edge dependency bundle (adds intraday-risk-policy.mjs), then both frontends, validation and rollback pins. No production authorization for this new scope yet. Tests pending.

Previous v3.58 production verified: 11edf8b804dc7d471a8756e8a580d78087c3a6e3 / dpl_72H3KNXWXU2JUgndngEXeW2oPaBF, CI 49003516677: 355/373 passed, 18 unchanged baseline failures, 33/33 linked integration, desktop/mobile Chromium passed. Edge version 4 and Market V29.2.5 (6b822a542e670dfb9c83f2f28ff948e2be84ad0e / dpl_FG1t1e8KsdjTzEfiSQGjrYjwFUGf) remain production. No production record modified by investigation.


## v3.58 — market-hours 0DTE risk settings and allocation dropdown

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

## v3.55 — RELEASED December 12, 2026 (America/Toronto)

**Verified functional release at that time:** main `efd6d4001f89a153ca2e93ca9165c40c0a0ae656` (PR #42), READY production `dpl_GjU7noqgKLgSLbWYusQFDCYEwu2i`. https://swing-risk-desk-vercel-v11.vercel.app independently resolves to that deployment and returns HTTP 200/title **v3.55 | Swing Risk Desk**. Coordinated Market release: **V29.2**, main `fe5b804757a2fceafefb826dace4a3d31d5d81b4`, `dpl_5HAw4xhSJPJSrNTAKEDqV3j1RH8b`.

Released safe, idempotent, revision-checked erroneous provisional-entry return and stronger SQL execution/history protection. Preserve immutable returned history, reject verified-fill/exit or unresolved-broker returns, and keep generic archive/removal from releasing verified risk. Existing canonical swing/0DTE calculations, account separation, loss charges, session opening equity and lockouts are preserved.

Rollback: Desk v3.54 `20bffb424cc2702085067fff82a0b93654ba02d3` / `dpl_FZ4y2Tvq6sKof7wHBbyZVqyfxHUM`; Market V29.1 `985ef3dbec50e8a970809933c035c2cc046d0b0a` / `dpl_D7MP92GxmzKLeLnAb1bayGwidoEq`. Project `prj_57k31C97hceantnaOvigECGi23mQ`, team `team_pQb5TK6PkjZb7A0kIstp4xHQ`.

### Coordinated backend, safety and QA

Applied migration `risk_bridge_v355_safe_return_execution_protection`; Desk Edge `risk-bridge` ACTIVE v3, all 16 deployed files byte-identical to reviewed candidate, SQL function source hashes matching and return RPC service-role-only. Bridge restored to original enabled state after verification. Protected Desk rows/revisions unchanged; all prior Market events/candles preserved, with one additive app-open baseline event. No fake production trades or destructive migration.

Independent private cloud archives passed read-back/SHA-256 verification; browser full-backup downloads completed for both Desk tabs/current Market and a verified Market checkpoint. Browser download bytes were not host-read/checksummed because their path was not exposed. Prior deployment, Edge and SQL recovery assets remain preserved. Roll back code first and reconcile later trading activity before any data restore.

Final CI: Desk candidate `81c69ae`, run 48949559536; Market `435e26ba`, run 48949578688, both successful including regression/integration and desktop/mobile Chromium. Desk integration 33/33, paired 2/2, Market 15/15; Desk general 341/359 versus previous 318/336, same 18 pre-existing failures, zero new failures. Full-constraint SQL fixtures PASS with transaction rollback/no residual schema. Physical iPad/Galaxy Fold PWA testing remains unperformed. Final signed-in production browser smoke confirmed both release titles, Desk Cloud saved/dashboard, Market Cloud synced with preserved journal/candle/draft counts and retained checkpoint, read-only Settings/Order Entry navigation, and empty browser console error logs in both apps. No draft/trade fields changed and no return was tested on a real record. Post-release production assets: Market 19/19 and Desk 23/23 URLs returned HTTP 200 and matched the exact released Git blob hashes; all referenced scripts are covered by their matching service-worker precache. Both HTML and service workers require revalidation. Production runtime scans from 2026-12-12 07:59 UTC returned zero error clusters and zero error/fatal logs for both projects. These are immediate post-release observations, not a guarantee about future activity. PENDING_CHANGES.md holds detailed boundaries.

These IDs identify the functional release. Later docs-only commits/deployments do not require a public version bump or imply another functional release.

## Previous production receipt — v3.54

Verified December 12, 2026 (America/Toronto): https://swing-risk-desk-vercel-v11.vercel.app returns HTTP 200 with title **v3.54 | Swing Risk Desk**; its alias points to READY production deployment `dpl_FZ4y2Tvq6sKof7wHBbyZVqyfxHUM`, Git `20bffb424cc2702085067fff82a0b93654ba02d3` on `main` (merged PR #41).

v3.54 contains linked execution corrections and 0DTE journal ownership: keep Market State source journal identity, supersede/archive eligible erroneous provisional Desk entries with immutable revisions, protect verified executions/exits, and retain old 0DTE notes while placing new 0DTE journaling in Market State. Swing notes remain supported. This production receipt supersedes older README/PENDING candidate labels.

**Historical pre-release verification, now released above:** v3.55 on `feature/v3-55-safe-linked-return`, candidate `3d84a5d36e9b59544894d94998bcbe14ac1736e9`; final preview `dpl_3gtN7qisDHiKGgubTdcmfiieELL6` is READY and returns v3.55. Coordinated partner: Market State V29.2. Its pre-release state is superseded by the v3.55 production receipt above.

Project `swing-risk-desk-vercel-v1.1` / `prj_57k31C97hceantnaOvigECGi23mQ`; team `bboypkj-2917s-projects` / `team_pQb5TK6PkjZb7A0kIstp4xHQ`. The verified v3.54 deployment and commit remain the frontend rollback pin.

## Historical release evidence

Earlier detailed version notes remain in README.md and are retained unchanged. Their candidate/live labels are historical claims unless confirmed by an immutable deployment/alias receipt. This log starts from the directly verified v3.54 production state; it does not fabricate dates or verification for earlier releases.

## Maintaining this log

Record each actual release's user-facing version, exact main commit, READY production deployment, domain verification, included changes, test evidence and limitations, and preceding rollback pins. Keep internal commits and previews in PENDING_CHANGES.md. Do not call committed or preview-ready work deployed.

