# Swing Risk Desk — architecture and data-safety map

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

Swing risk uses the configured trading-session window (default five), including the existing holiday/custom-close calendar. Realized loss is charged per position/attempt within the selected window: a profitable partial can offset a losing exit from that same attempt, but not an unrelated trade, account, manual adjustment or later re-entry. Recompute each future window because an older winning partial aging out can increase the remaining charged loss. Preserve this nuance; do not replace it with gross-loss charging or unrestricted account-wide P/L netting.

0DTE uses the selected Eastern calendar date, its saved session opening equity/risk percentages when present, and the existing derived opening-equity fallback otherwise. Daily budget and per-trade cap use that session's opening basis. Available capacity equals budget minus charged realized losses minus existing open reserves. `linkedDailyRisk` reports negative capacity as exceeded, clamps remaining/spendable to nonnegative values and forces spendable to zero during an active absolute-timestamp lockout. Unknown/conflicting execution evidence makes capacity unavailable. Do not allow unrelated wins, archive actions or stale snapshots to replenish risk improperly.

## Storage and ownership

- Local ledger key: `swing-risk-desk:data:v1`; recovery IndexedDB: `swing-risk-desk-recovery-v1`. Preserve accounts, positions, adjustments, closed sessions, broker inbox/import log, conflicts, archive, revision metadata and unknown compatible fields.
- Draft/saved-idea board: `swing-risk-desk:planning-board:v3`, with older v2 retained as migration/recovery evidence. This is local draft state, outside ordinary ledger cloud sync. Complete backup coverage must explicitly include it and relevant device-local preferences/recovery state.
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

