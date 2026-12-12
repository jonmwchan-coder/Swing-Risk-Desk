# Swing Risk Desk — architecture and data-safety map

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
