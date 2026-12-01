# 02: Make event delivery idempotent and recipient-safe

**What to build:** Producers can publish validated, versioned Product events with stable IDs; exact retries do not duplicate Notifications, conflicting event-ID reuse is rejected, and each Recipient’s delivery outcome is processed independently with transient retries and terminal permanent failures.

**Blocked by:** 01: Deliver a trusted Product event to an authenticated Inbox

**Status:** done

- [x] Event envelopes include a globally unique stable event ID, stable namespaced event type, schema version, unique non-empty registered recipients, title, plain-text message, and optional safe app-relative destination.
- [x] Invalid/unsupported envelopes, duplicate recipients, oversized content, and recipient counts above the configured maximum are rejected before durable acceptance.
- [x] Recipient order is normalized; identical event-ID retries are no-ops, and reuse with changed recipients or content is rejected as a conflict.
- [x] Each event–recipient pair is deduplicated and processed independently; transient failures retry with backoff and permanent recipient failures become terminal without blocking other recipients.
- [x] Event-level deduplication is retained as a minimal keyed digest with key-version support; raw payload is discarded when no longer needed for processing/recovery.
- [x] Automated tests verify idempotency, validation, conflict behavior, independent recipient outcomes, retries, and completion only after all recipients reach durable success or terminal failure.

## Comments

Implemented the idempotent, recipient-safe delivery model described by
[ADR-0003](../../../docs/adr/0003-per-recipient-delivery-work.md):

- **Durable acceptance, asynchronous delivery.** `src/notifications/publish.ts`
  validates the envelope, then writes the `ProductEventOutbox` record and one
  pending `EventRecipientDelivery` per normalized Recipient in one transaction.
  A new `processNotificationDeliveries` pass (`src/notifications/delivery.ts`)
  claims due pairs, writes Notifications, and records outcomes. This replaces
  ticket 01's synchronous Notification write; ticket 01's tests now run the
  pass before reading the Inbox.
- **Idempotency and conflicts.** Event identity is a keyed HMAC digest of the
  canonical, order-normalized envelope (`src/notifications/digest.ts`). An exact
  retry (including reordered recipients) is a no-op; reuse with changed
  recipients or content returns `conflicting_event` and leaves accepted work
  untouched. A concurrent identical publish is reconciled through the unique
  key.
- **Validation and limits.** Duplicate/empty recipients, unsupported schema,
  unsafe destinations, oversize title/message, over-length identifiers, and
  recipient counts above the configured maximum are rejected before acceptance.
  Limits are env-tunable (`NOTIFICATIONS_MAX_*`).
- **Independent outcomes.** Each event-recipient pair is claimed under a lease
  (`FOR UPDATE SKIP LOCKED`) so concurrent workers do not double-process.
  Transient failures back off (30s doubling, capped at an hour); the last
  permitted transient becomes terminal so a persistent fault cannot spin, and
  operator redrive (ticket 06) recovers it. A Recipient deleted after acceptance
  is a permanent `invalid_recipient` terminal failure and does not block others.
- **Completion and payload discard.** An event completes only when every
  Recipient has a durable Notification or a terminal outcome. Settlement sweeps
  every still-pending event each pass, so an interrupted settle is completed
  later. When completion left no terminal failure, the raw title/message are
  discarded; the keyed digest and event identity are retained.
- **Digest key handling.** `NOTIFICATIONS_DIGEST_KEYS` holds `version:secret`
  entries, oldest first; older versions stay valid across rotation. Outside
  development a missing key throws rather than falling back to a shipped secret.

Tests: `tests/integration/{event-idempotency,publish-contract,delivery-outcomes,delivery-claims,delivery-settlement,delivery-deleted-recipient}.test.ts`.
Verified with `npm run typecheck`, `npm run lint`, `npm test` (14 files, 31
tests), `npm run build` (with `NODE_ENV` unset), and `npm run db:verify`.
