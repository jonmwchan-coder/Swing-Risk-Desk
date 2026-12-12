# Swing Risk Desk development rules

## Current continuity and authorized release — December 12, 2026

The authoritative current status is the top checkpoint in PENDING_CHANGES.md and verified releases in CHANGELOG.md. Current live pair: Market State **V29.1** / Desk **v3.54**; pending pair: **V29.2** / **v3.55**. Both final candidate previews are READY; production release is still pending at this checkpoint. The user's resumed instruction explicitly authorizes completing preparation and deploying this coordinated scope; do not repeatedly ask for approval already supplied.

Read docs from current `main` plus the active integrated release branch; old instructions to use only the initialization docs branch are superseded. Preserve all approved cross-chat changes, current HEAD checks and the four permanent docs in GitHub. The older phase/status labels below do not override newer verified deployment evidence. Automatic Git previews are intentionally disabled except `main`; preserve the preference against repeated intermediate previews. A final preview is not production.

No broader authorization is implied: future ordinary fixes still default to implement, test, commit and hold. No new repository/app/database, private-data publication, destructive reset, real production test trade, force-push or weakened approval/safety control is authorized. Retain immutable broker evidence, independent account risk, notes, local drafts, storage/sync/auth and existing approved UI.

The coordinated release must verify fresh independent backups plus available local-only data, previous deployment/Edge/SQL recovery assets, complete backend dependency closure and both live frontends. Disable the bridge during the upgrade, recheck exact production aliases and backend contents, then reactivate only after compatibility/mapping checks. Roll back code first; never rewind newer trading data or clear browser storage. Report scoped evidence and remaining physical-device limitations honestly. Exact pins and sequence are maintained in PENDING_CHANGES.md.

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
