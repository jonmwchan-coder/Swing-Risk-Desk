# Swing Risk Desk development rules

## Pending v3.57 — themed linked Undo — Dec 12, 2026
- Use the existing themed editor dialog for linked erroneous provisional Undo confirmation (not native browser confirm). Preserve explicit acknowledgement, current portfolio and exact position fingerprint recheck before invoking original applyIntradayHistory/save/rollback path; cancel or stale selection does not change accounting. Original archive, sync, duplicate and broker protection rules unchanged. Preserve prior pending receipt banner, donut thresholds and percent display. No production deployment or backend mutation authorized for these newly requested changes. Test and preview before release.

## v3.57 — coordinated UX candidate, 2026-12-12
- Capacity donut uses mint below 60%, yellow from 60% through 100%, red above 100% or a true over-budget zero-capacity condition. Existing open/loss track and financial calculations unchanged. Linked receipt uses independent fixed top banner with a 3-second auto-dismiss; existing per-owner receipt deduplication retained. Calculated planned loss display rounds to whole percent without changing stored precision or math.
- Branch `feature/v3-57-execution-ux` based on 376c2d8c54f092a2bd6af866d473e4045cd6e623. Frontend only; no schema, integration backend or execution mutation. Manual provisional exits/synchronization require separate reviewed design and tests; existing history protections retained. Separate regression-audit branch remains unmerged. CI and preview verification required before authorized production release.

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

