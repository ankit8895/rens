# Review 2026-12-11 (second pass) — 64f9529..HEAD

Re-review of ticket 06 at `origin/master` (`64f9529`): implementation `ef4ec0a`,
review fixes `259d0eb`, review doc `88ca900`. The Standards axis was a delegated
sub-agent; the Spec axis was run by the lead from the spec and the post-change
source after the delegated Spec agent stalled past the time box (its transcript
had no report). Verified independently: `npm run typecheck`, `npm run lint`,
`npm run check:guards`, `npm run check:mirror`, and the three new integration
suites (20 tests) all pass.

## Standards

- **S1** `docs/adr/0007-operator-recovery-and-volume-limits.md:26` — the binding
  ADR says an audit refusal is recorded as `blocked_deleted`; the shipped code
  records `recipient_deleted` (`src/notifications/recovery.ts:111`, test
  `operator-redrive.test.ts:244`). The fix commit renamed the code but left the
  ADR stale, so a binding design doc contradicts the implementation. (ADR
  consistency; introduced by `259d0eb`.) **Hard.**
- **S2** `tests/integration/publish-volume-limits.test.ts:119-122` — asserts the
  exported literals `DEFAULT_VOLUME_LIMITS.maxDeliveriesPerWindow` / `.windowMs`
  are `> 0`. Only editing the constant can fail it; there is no independent
  source and no behaviour that can regress separately (CODING_STANDARDS,
  *Tests*: "A test that cannot fail if the behavior regresses is not a test").
  The meaningful default-path case is the next test (124-165). **Hard.**
- **S3** `src/notifications/recipient.ts:85-90` — the comment claims "both forms
  delegate to `findTombstone` … the single definition", but `isRecipientDeleted`
  (76-82) inlines an identical query (it cannot take a `tx`). "Single
  definition" is false as written; the comment was added in this diff.
  (Duplicated Code / inaccurate doc comment.) Judgement call.
- **S4** `src/notifications/operations.ts:24` — `tombstonedRecipients` is
  documented "Terminal failures older than the retention insight cares about",
  which describes the wrong quantity (it is a count of tombstones). (Mysterious
  name / wrong doc.) Judgement call.
- **S5** `src/notifications/recovery.ts:94-96,189` — `record(outcome: string)`
  and `OperatorActionRecord.outcome: string` re-spell the audit-outcome set as
  free strings instead of a dedicated type (or `RedriveRejectionCode`); a typo
  diverges from the result code silently. (Primitive Obsession.) Judgement call.
- **S6** `src/notifications/recovery.ts:202,215` — `listOperatorActions` passes
  a caller-supplied `limit` straight to `.limit()` with no clamp, unlike
  `listTerminalFailures` (`operations.ts:121` clamps 1..200). Unbounded
  privileged read. Judgement call.
- **S7** `src/notifications/event.ts:50` — `EventRejectionCode` is exported but
  has no consumer: `validateProductEvent` returns `EnvelopeRejectionCode` and
  `PublishResult` does not reference it. Dead type. (Speculative Generality.)
  Judgement call.
- **S8** `src/notifications/operations.ts:33,36,42,45,48,131` — raw
  `"pending"` / `"complete"` / `"delivered"` / `"terminal"` literals where the
  siblings `delivery.ts` / `recipient.ts` use the `Delivery` const. (Consistency;
  `EventStatus` has no const, so `"pending"`/`"complete"` are unavoidable, but
  the three `Delivery` statuses are not.) Judgement call.
- **S9** `tests/integration/operator-inspection.test.ts:51-53` — global
  `getOperationalMetrics` counts are asserted `>= 1`; other committed rows
  satisfy them, so the seeded work could regress undetected. A before/after
  delta would be an independent source. Judgement call.
- **S10** `.scratch/real-time-notifications/issues/06-operator-recovery-volume-controls.md:48`
  — the ticket comment says the guard fails on "`redriveTerminalDelivery` or
  `getOperationalMetrics`"; `tests/e2e/operator-boundary.test.ts:25-31` now
  lists five symbols. Stale comment after the S4 fix. Judgement call.
- **S11** `src/notifications/recovery.ts:85` — authorization compares a
  caller-supplied `operatorId` string to an env allowlist; CODING_STANDARDS
  *Server-only boundaries* says authorization derives from a verified `auth()`,
  never a client-supplied identity. ADR-0007 documents the trade, so this is not
  a breach, but the literal standard is unmet at the module boundary. Judgement
  call.

Prisma 8: cursor pagination conforms (`operations.ts:132-137` uses
`.orderBy(...).cursor({updatedAt,id})` with both ordering fields); `volume.ts:81`
uses `.offset(...).first()` for its single row (the S2 fix from the prior pass
holds). No Next.js surface touched.

## Spec

Verified against the ticket's six checklist lines and parent-spec stories 34-38.

- **P1** `src/notifications/volume.ts:84-87` — `retryAfterMs` is computed as
  `createdAt + windowMs - now`, but the window is inclusive at `windowStart`
  (`createdAt.gte(windowStart)`, line 64), so the oldest overflow row is only
  out once `now' > createdAt + windowMs`. Retrying at exactly `retryAfterMs`
  can therefore be deferred again (one millisecond short). The test hides it by
  advancing `windowMs + 1` (`publish-volume-limits.test.ts:95`). Low severity;
  the spec only asks for "an appropriate … retryable response" and the ADR hedges
  with "when room may exist". Quote: spec:73 "return an appropriate rejection or
  retryable response".

No missing requirement and no scope creep: inspection (checklist 1), authorized
audited redrive (2), identity-preserving / non-duplicating / tombstone-blocked
redrive (3), pre-acceptance volume limits that write nothing on deferral (4),
durable inspectable failures with vendor left deployment-specific (5), and the
test coverage (6) are each implemented and exercised.

## Summary

Standards: 11 findings — 2 hard (S1 stale binding-ADR outcome name; S2
tautological default assertion), 9 judgement calls. Spec: 1 finding, low
severity (P1 one-millisecond-early `retryAfterMs`). Worst Standards issue is S1
(a binding design doc contradicting shipped code); worst Spec issue is P1.

### Resolved (diagnosing-bugs pass)

- **S1** ADR-0007 now names `recipient_deleted`; matches `recovery.ts:111`.
- **S2** The `> 0` constant assertion is replaced by a behaviour test that
  publishes with no env and no override and asserts acceptance (red when the
  default budget is mutated to 0).
- **S3** `findTombstone` now accepts a shared `{ orm }` queryable, so both
  `isRecipientDeleted` and `isRecipientDeletedWithin` really delegate to it; the
  comment is now true.
- **S4** `tombstonedRecipients` doc corrected to describe a tombstone count.
- **S5** Added `AuditOutcome`; `record()` and `OperatorActionRecord.outcome` use it.
- **S6** `listOperatorActions` clamps `limit` to 1..200 like `listTerminalFailures`;
  covered by a committed test in `operator-redrive.test.ts`.
- **S7** Removed the unused `EventRejectionCode`.
- **S8** `operations.ts` uses the `Delivery` const for the three delivery statuses.
- **S9** The metrics test asserts a pre-seed / post-seed delta, not a global `>= 1`.
- **S10** Ticket 06 comment now lists all five guarded symbols.
- **S11** Not changed — ADR-0007 documents the allowlist trade deliberately.
- **P1** `retryAfterMs` adds `+ 1` so a retry at exactly that instant fits;
  covered by a deterministic (fixed-clock) test in the volume suite.

Each behavioural fix and replacement test was proven red-capable with
`tools/mutate.mjs` and restored.

---

# Review 2026-12-11 (first pass) — 64f9529..HEAD (ticket 06: operator recovery and volume controls)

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
