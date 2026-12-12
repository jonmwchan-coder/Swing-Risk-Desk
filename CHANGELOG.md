# Swing Risk Desk — production release history

## Current verified production — v3.54

Verified December 12, 2026 (America/Toronto): https://swing-risk-desk-vercel-v11.vercel.app returns HTTP 200 with title **v3.54 | Swing Risk Desk**; its alias points to READY production deployment `dpl_FZ4y2Tvq6sKof7wHBbyZVqyfxHUM`, Git `20bffb424cc2702085067fff82a0b93654ba02d3` on `main` (merged PR #41).

v3.54 contains linked execution corrections and 0DTE journal ownership: keep Market State source journal identity, supersede/archive eligible erroneous provisional Desk entries with immutable revisions, protect verified executions/exits, and retain old 0DTE notes while placing new 0DTE journaling in Market State. Swing notes remain supported. This production receipt supersedes older README/PENDING candidate labels.

**Pending, not deployed at this checkpoint:** v3.55 on `feature/v3-55-safe-linked-return`, candidate `3d84a5d36e9b59544894d94998bcbe14ac1736e9`; final preview `dpl_3gtN7qisDHiKGgubTdcmfiieELL6` is READY and returns v3.55. Coordinated partner: Market State V29.2. See PENDING_CHANGES.md for fresh backup/QA and release progress.

Project `swing-risk-desk-vercel-v1.1` / `prj_57k31C97hceantnaOvigECGi23mQ`; team `bboypkj-2917s-projects` / `team_pQb5TK6PkjZb7A0kIstp4xHQ`. The verified v3.54 deployment and commit remain the frontend rollback pin.

## Historical release evidence

Earlier detailed version notes remain in README.md and are retained unchanged. Their candidate/live labels are historical claims unless confirmed by an immutable deployment/alias receipt. This log starts from the directly verified v3.54 production state; it does not fabricate dates or verification for earlier releases.

## Maintaining this log

Record each actual release's user-facing version, exact main commit, READY production deployment, domain verification, included changes, test evidence and limitations, and preceding rollback pins. Keep internal commits and previews in PENDING_CHANGES.md. Do not call committed or preview-ready work deployed.
