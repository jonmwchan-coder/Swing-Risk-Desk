# Swing Risk Desk — production release history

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

