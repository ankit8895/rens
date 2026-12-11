# Recover terminal work through an audited operator redrive

Ticket 05 established that a terminal delivery failure is durable and, for a
live Recipient, keeps its event content for later recovery. Ticket 06 is that
recovery path, plus the pre-acceptance volume control that keeps the queue from
being flooded. This ADR records the two decisions that were not obvious from the
spec.

## Redrive is operator-only, allowlisted, and audited

`redriveTerminalDelivery(operatorId, eventId, recipientId)` in
`src/notifications/recovery.ts` reopens one terminal Delivery by its stable
`(eventId, recipientId)` identity and returns the event to `pending`. The
delivery pass then retries the pair, and settlement completes the event again.

- **Authorization is an allowlist, not an account system.** The repository has
  no operator account or role model, and the spec says redrive is exposed to
  "operator-only server-side processes", not a UI. So the operator is an
  identity from `NOTIFICATIONS_OPERATOR_IDS`, a comma-separated allowlist. An
  unset list authorizes no one: the allowlist is configuration, and shipping a
  default operator identity inside the application would be an unremovable
  privilege. An unauthorized caller is rejected with `unauthorized` and **no
  audit row** — there is no trustworthy actor to record.
- **Every authorized attempt is audited, in the same transaction.** An
  `OperatorAction` row records the actor, action, event, Recipient, and outcome
  (including a refusal such as `recipient_deleted` or `already_delivered`). The row
  and the reopen commit together, so an action cannot be lost or reported
  without its effect. The table is content-free by construction and has no
  foreign keys, so it survives settlement of the event or deletion of the
  Recipient it describes.
- **Redrive cannot duplicate a successful Notification.** It refuses a pair that
  is not terminal, a pair whose Delivery row reads `delivered`, and — the case
  that matters for correctness — a pair whose Delivery row is terminal but whose
  Notification already exists (a crash between the write and the outcome
  record). Trusting only the row would re-deliver in that window; the
  Notification is the durable success, so its presence is decisive.
- **Redrive is forbidden for a tombstoned Recipient.** The same tombstone that
  blocks re-registration and settlement-driven resurrection is checked here, so
  recovery cannot rebuild a deleted Inbox.
- **Content must still exist.** A pair whose event payload settlement discarded
  cannot be retried; it is refused with `content_unavailable` rather than
  reopening work that would immediately fail again.

The shared per-Recipient advisory lock orders redrive against a concurrent
deletion or publish, the same way registration and deletion already serialize.

## Volume limits apply before acceptance

`publishProductEvent` checks a rolling window of accepted Delivery rows before
it writes anything (`src/notifications/volume.ts`). The window and budget are
`NOTIFICATIONS_VOLUME_WINDOW_MS` (default 60s) and
`NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW` (default 10000).

- The limit is measured on **Delivery acceptance**, so it is decided before the
  outbox insert. A request over budget returns
  `{ accepted: false, code: "volume_exceeded", retryAfterMs }` and writes no
  outbox record and no Delivery row: accepted work is never revoked or
  discarded (spec:28), and the deferred request is a clean retry later.
- The decision is made **after** idempotency. An exact retry of an
  already-accepted event adds no Deliveries, so it stays a no-op even when the
  window is full; only genuinely new work is deferred.
- The acceptance instant is read once and stamped onto the Delivery rows, so the
  window's count and the rows it counts share one clock. This is the same
  application-clock rule as [ADR-0004](0004-application-clock-timestamps.md).

Consequences:

- The count and the insert run in the same transaction, so the decision sees one
  committed snapshot. The bound is therefore not a strict cap under concurrency:
  two publishes that start together each count only committed rows and can both
  pass, so the accepted total may briefly exceed the budget by up to
  `concurrent publishes × request size`. That is the intended trade for a volume
  control — it defers excess work with a retryable response and never loses
  accepted work, which a strict limiter (a lock or an external rate limiter)
  would have to add. The bound still holds once the in-flight accepts commit and
  the next request counts them.
- The limit bounds accepted delivery work, not HTTP request rate; a caller that
  bursts is told when room may exist (`retryAfterMs`) rather than silently
  dropped.
- Monitoring vendor selection stays deployment-specific (spec:35); the
  application exposes content-free metrics and status through
  `src/notifications/operations.ts`, and an operator wires whatever exporter
  their host documents.
