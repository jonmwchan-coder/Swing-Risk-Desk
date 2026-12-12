# Swing Risk Desk development rules

These permanent safety requirements supplement the project instructions and documented release gates in PENDING_CHANGES.md.

## Broker evidence and archive boundaries
- Original brokerage imports (IBKR and Topstep where applicable), execution IDs, account, side, contract, timestamps, quantities, prices, fees and raw execution evidence are immutable. Matching, grouping, split/merge, annotations and planning revisions must preserve the source evidence and never create duplicate financial executions.
- A Market journal archive is visibility-only. Explicit erroneous-entry return is a separate Desk-owned, atomic, revision-checked operation for an unverified single-entry provisional position with no exit/history or matching broker evidence; require current confirmation, account mapping and acknowledgement. Never return verified risk. Restoring a journal record must not automatically resubmit it.
- Block generic deletion/removal of verified positions or executions; old archive tombstones cannot suppress later verified evidence. Preserve previous records and receipt lineage. Fail closed on conflicting, missing or unresolved evidence. Keep realized losses, open reservations, risk windows, lockouts and account isolation intact.
- Test duplicate/concurrent operations, lost acknowledgements, stale revisions, raw imports without mappings, verified fills/exits and valid merges. Compare against current production. Deploy the entire tested Edge module dependency graph and verify exact content. No production release without current independent verified backups and rollback pins.
