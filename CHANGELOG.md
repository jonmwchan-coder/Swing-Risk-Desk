# Swing Risk Desk — production release history

## v3.55 — RELEASED December 12, 2026 (America/Toronto)

**Current verified functional release:** main `efd6d4001f89a153ca2e93ca9165c40c0a0ae656` (PR #42), READY production `dpl_GjU7noqgKLgSLbWYusQFDCYEwu2i`. https://swing-risk-desk-vercel-v11.vercel.app independently resolves to that deployment and returns HTTP 200/title **v3.55 | Swing Risk Desk**. Coordinated Market release: **V29.2**, main `fe5b804757a2fceafefb826dace4a3d31d5d81b4`, `dpl_5HAw4xhSJPJSrNTAKEDqV3j1RH8b`.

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
