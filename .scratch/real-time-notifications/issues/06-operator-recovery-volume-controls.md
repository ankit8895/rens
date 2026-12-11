# 06: Operate and recover failed notification work safely

**What to build:** Operators can inspect sanitized failure status and metrics, while authorized and audited server-side recovery can redrive eligible terminal failures without duplicate delivery or resurrecting deleted users. Configurable volume limits apply before acceptance so accepted work is never silently dropped.

**Blocked by:** 02: Make event delivery idempotent and recipient-safe; 05: Apply Clerk lifecycle and deletion rules

**Status:** done

- [x] Operators can inspect durable pending/terminal work status, sanitized error metadata, and operational metrics without broad access to notification content.
- [x] Operator-only server-side redrive is authorized and audited.
- [x] Redrive preserves the original event–recipient identity, cannot duplicate a successful Notification, and is prohibited for tombstoned recipients.
- [x] Configurable volume limits reject or defer work before durable acceptance with an appropriate response; already accepted work is never silently discarded or revoked.
- [x] Persistent failures remain durable and inspectable; monitoring vendor selection remains deployment-specific.
- [x] Automated tests verify restricted access, audit records, idempotent redrive, deleted-recipient protection, and pre-acceptance volume-limit behavior.

## Comments

Implemented operator recovery and pre-acceptance volume controls. Design
recorded in [ADR-0007](../../../docs/adr/0007-operator-recovery-and-volume-limits.md).

- **Recovery.** `src/notifications/recovery.ts` exports
  `redriveTerminalDelivery(operatorId, eventId, recipientId)`. It reopens one
  terminal Delivery by its stable `(eventId, recipientId)` identity, resets the
  retry budget, and returns the event to `pending` so the ordinary delivery pass
  retries it and settlement completes the event again. It refuses an
  unauthorized operator (no audit row), a tombstoned Recipient, a non-terminal
  pair, a pair already marked delivered, a pair whose Delivery row is terminal
  but whose Notification already exists (the crash window), an absent
  event/pair, and an event whose content settlement discarded. Reopen and audit
  commit in one transaction under the per-Recipient advisory lock.
- **Authorization and audit.** The operator is an identity from
  `NOTIFICATIONS_OPERATOR_IDS` (comma-separated; unset authorizes no one). Every
  authorized attempt writes an `OperatorAction` row (actor, action, event,
  Recipient, outcome) in the same transaction. The new `OperatorAction` model and
  the `EventRecipientDelivery(createdAt)` index are migration
  `migrations/app/20261211T0355_operator_actions_volume_index/`.
- **Inspection.** `src/notifications/operations.ts` exposes
  `getOperationalMetrics`, `listTerminalFailures` (paginated, sanitized error
  codes, `recipientDeleted` flag), and `getEventDeliveryReport`. None selects
  title or message. Monitoring vendor selection stays deployment-specific.
- **Volume limits.** `src/notifications/volume.ts` counts Deliveries accepted in
  a rolling window (`NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW`, default 10000;
  `NOTIFICATIONS_VOLUME_WINDOW_MS`, default 60000) and
  `publishProductEvent` checks it after idempotency and before any write,
  returning `{ accepted: false, code: "volume_exceeded", retryAfterMs }`. The
  acceptance instant is stamped on the rows so the window shares one clock. An
  exact retry is still a no-op; accepted work is never revoked or discarded.
- **Boundary guard.** `tests/e2e/operator-boundary.test.ts` (added to
  `check:guards`) fails if any `app/` entrypoint names any of the five
  privileged exports: `redriveTerminalDelivery`, `getOperationalMetrics`,
  `listTerminalFailures`, `getEventDeliveryReport`, or `listOperatorActions`.

Tests: `tests/integration/{operator-redrive,operator-inspection,publish-volume-limits}.test.ts`.
Every new guard was proven red-capable with `tools/mutate.mjs` (authorization,
tombstone, duplicate-Notification, delivered-status, audit outcome, and the
volume overflow check each fail their test when flipped). Verified with
`npm run typecheck`, `npm run lint`, `npm run check:guards`, `npm test` (40
files, 168 tests), `npm run build`, and `npm run db:verify`.
