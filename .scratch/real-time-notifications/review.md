# Review 2026-12-11 — 64f9529..HEAD (ticket 06: operator recovery and volume controls)

Two commits: the implementation (`ef4ec0a`) and the review fixes (`259d0eb`).
The Standards axis came from a delegated sub-agent; the Spec axis was run by the
lead from the diff after the delegated Spec agent produced no report (its
transcript was empty).

## Standards

- **S1** `src/notifications/recovery.ts:107` — the tombstone guard was an inline
  `RecipientTombstone.select("id").first(...)`, bypassing `isRecipientDeleted`
  (ADR-0006: "Redrive must consult `isRecipientDeleted`"). Duplicated the check
  in `recipient.ts:findTombstone`. **Fixed** by adding the transaction-scoped
  `isRecipientDeletedWithin(tx, id)` to `recipient.ts` (both forms delegate to
  `findTombstone`) and calling it from redrive. ([ADR-0006](../docs/adr/0006-clerk-deletion-and-tombstones.md))
- **S2** `src/notifications/volume.ts:75` — single-row boundary read used
  `.offset(...).limit(1).all()`. **Fixed** to `.offset(...).first()`.
  (queries-postgres.md Checklist: "Used `.first()` … for single-row reads".)
- **S3** `tests/integration/publish-volume-limits.test.ts` — every behavioural
  case passed `{ volume: limits }`, so no test exercised the shipped default
  path. **Fixed** with a case that sets the env vars and calls publish without an
  override, proven red-capable by mutating `volumeLimits()` to ignore the env.
  (CODING_STANDARDS "Tests": exercise the default, not an override.)
- **S4** `tests/e2e/operator-boundary.test.ts:21` — guard named only 2 of the 5
  privileged exports. **Fixed** to list all five; `listOperatorActions` also got
  a "privileged read" doc comment. (Judgement call — the boundary rule widens
  with the surface.)
- **S5** `src/notifications/recovery.ts:111` — audit outcome `"blocked_deleted"`
  vs the result code `"recipient_deleted"`: two names for one event.
  **Fixed** — the audit now records `"recipient_deleted"`. (Mysterious/
  divergent name.)
- **S6** `src/notifications/operations.ts` — five repeated `aggregate` blocks.
  **Not changed (judgement call)**: Prisma 8 types `aggregate` per model, so a
  shared helper needs a fragile cross-model union; the repetition is the typed
  API's, and a comment now says so. (Duplicated Code.)
- **S7** `tests/integration/operator-redrive.test.ts` — "cannot duplicate…"
  depended on a prior `it` having delivered; `NOTIFICATIONS_OPERATOR_IDS` is
  mutated process-wide. **Accepted (judgement call)**: the ordered chain is
  intentional (the redrive outcome is the premise of the duplication test) and
  the env var is set/cleared in `beforeAll`/`afterAll`. Noted for future
  isolation if flakiness appears.
- **S8** `docs/adr/0007-...md` — claimed "two concurrent publishes see a
  consistent window"; under READ COMMITTED concurrent uncommitted inserts are
  invisible. **Fixed** — the ADR now states the bound is not a strict cap under
  concurrency and is a deliberate trade for a deferral-based volume control.

## Spec

- **P1** `src/notifications/operations.ts`, `recovery.ts` — checklist 1–2 and 5
  (inspection, authorized audited redrive, vendor-portable metrics) implemented
  and tested. No finding.
- **P2** `src/notifications/recovery.ts` — checklist 3 (identity preservation,
  no duplicate, tombstone prohibition) implemented and tested (including the
  terminal-row/Notification-exists race). No finding.
- **P3** `src/notifications/volume.ts`, `publish.ts` — checklist 4 (pre-
  acceptance defer, accepted work never revoked) implemented; a deferral writes
  nothing and an exact retry is still a no-op. No finding.
- **P4** tests — checklist 6 (restricted access, audit, idempotent redrive,
  deleted-recipient protection, pre-acceptance volume) all covered. No finding.

Spec-axis result: fixes are complete and faithful; no missing requirement and no
scope creep beyond what the ticket asks (the audit model, window, and inspection
reads are each directly required).

## Summary

Standards: 8 findings (2 hard violations: S1, S2; 6 judgement calls, each
addressed or documented). Spec: 0 findings across all six checklist lines.
Worst Standards issue was S1 (bypassing the documented `isRecipientDeleted`
seam); no Spec-axis issue.
