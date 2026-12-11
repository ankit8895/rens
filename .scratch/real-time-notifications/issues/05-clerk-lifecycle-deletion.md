# 05: Apply Clerk lifecycle and deletion rules

**What to build:** Clerk lifecycle events and verified user sessions maintain a local Recipient registry. When a user is deleted, their active Inbox and recipient-specific pending data are removed, a minimal tombstone blocks delayed work from recreating it, and other recipients’ event work continues.

**Blocked by:** 02: Make event delivery idempotent and recipient-safe

**Status:** done

- [x] Clerk user lifecycle webhooks update the local Recipient registry idempotently; verified authenticated sessions can also synchronize the signed-in user.
  The session path is automatic: `POST /inbox/register` (`app/inbox/register/route.ts`) registers the `auth()` user, and the client fires it once per signed-in browser session from `InboxSessionRegistration` (`app/_components/inbox-session-registration.tsx`). It is a route handler, not a render-time write, because Next.js forbids mutating during a Server Component render (and renders run for prefetches).
- [x] Deletion removes the user’s active Inbox data and recipient-specific notification content, and terminates their pending delivery work.
  Inbox rows and content are removed; pending/delivered deliveries are recorded
  terminal `invalid_recipient` (content-free) rather than erased, so the event
  completes with a recorded failure instead of a silent success. See
  [ADR-0003](../../../docs/adr/0003-per-recipient-delivery-work.md) and
  [ADR-0006](../../../docs/adr/0006-clerk-deletion-and-tombstones.md).
- [x] A minimal tombstone for the deleted Clerk user ID is retained indefinitely and prevents pending work and redrive from creating the Inbox again.
  The tombstone and its guard are in place (`registerRecipient` refuses a
  tombstoned identity; `isRecipientDeleted` is the check redrive must use).
  Ticket 06's `redriveTerminalDelivery` now performs that check inside its
  transaction and refuses a tombstoned Recipient with `recipient_deleted`; see
  `tests/integration/operator-redrive.test.ts`.
- [x] Events for other recipients continue independently when one Recipient is deleted.
- [x] A tombstoned identity that still holds a valid session sees a deleted-account state in the Inbox, not an Activate form.
  The tombstone refuses re-registration, so the form would be a dead end: clicking it re-renders the same form forever. `InboxContent` reads `isRecipientDeleted` and renders the deleted notice instead (`app/inbox/inbox-content.tsx`); `tests/e2e/publish-to-inbox.test.ts` covers it. This is the user-facing half of the retained tombstone, and [ADR-0006](../../../docs/adr/0006-clerk-deletion-and-tombstones.md) records it as a consequence.
- [x] Deletion retries are safe; encrypted backups may expire according to documented platform retention.
- [x] Automated tests cover duplicate/out-of-order lifecycle notifications, deletion races with pending work, and isolation of other recipients.

## Comments

Implemented the Clerk lifecycle and deletion rules:

- **Registry sync.** `src/notifications/recipient.ts` now owns registration and
  deletion. `registerRecipient` is idempotent and refuses a tombstoned identity
  (returns `false`), and `deleteRecipient` purges and tombstones. Both run in a
  transaction guarded by a per-Recipient advisory lock
  (`pg_advisory_xact_lock(hashtextextended(id, 0))`), so a registration racing a
  deletion is ordered and cannot resurrect the Inbox after the tombstone.
- **Tombstone model.** A new `RecipientTombstone` model (`id`, `deletedAt`)
  records a minimal, indefinitely retained marker for a deleted Clerk user ID. It
  carries no content. Migration
  `migrations/app/20261209T1907_recipient_tombstone/`.
- **Deletion purge.** `deleteRecipient` removes the Recipient's Notifications and
  their Recipient row in one transaction, and records their
  `EventRecipientDelivery` rows as terminal `invalid_recipient` rather than
  deleting them. Erasing those rows would let `settleEvents` complete an event
  with zero deliveries and no recorded failure, which the operator contract
  forbids; the terminal row keeps the failure visible and redrivable-status
  correct. The event-level outbox record is shared, so it is untouched here;
  settlement discards its content once no redrivable delivery remains (every
  delivery delivered, or every terminal failure belonging to a deleted
  Recipient). A repeated deletion is a safe no-op.
- **Webhook route.** `app/api/webhooks/route.ts` verifies every delivery with
  Clerk's `verifyWebhook` (Svix signature against `CLERK_WEBHOOK_SIGNING_SECRET`)
  and rejects an unsigned/forged request with `400`. It needs no session.
  `src/notifications/lifecycle.ts` (`applyClerkLifecycleEvent`) applies
  `user.created`/`user.updated` as registration and `user.deleted` as deletion;
  duplicate and out-of-order deliveries are harmless, and unrelated events are
  ignored.
- **Session sync.** The Inbox's Activate action now calls
  `syncRecipientFromSession`, so a verified session can register the user but a
  stale session cannot recreate a deleted identity. The Inbox page reads
  `isRecipientDeleted` and, for a tombstoned identity, shows "This account has
  been deleted" instead of an Activate form the tombstone would refuse.
- **Backup retention.** Recorded in
  [ADR-0006](../../../docs/adr/0006-clerk-deletion-and-tombstones.md): deletion
  removes active rows immediately; encrypted backups/point-in-time recovery may
  retain copies until the PostgreSQL provider's documented backup-retention
  period elapses, and the deployment is provider-portable, so that document is
  the bound. There is no application-level backup.
- **Redrive.** Redrive is ticket 06; its check that a recipient is not deleted
  must use `isRecipientDeleted`, which this ticket provides and the Inbox page
  already consumes.
- **Deletion vs. completion (diagnosed, fixed).** An earlier purge deleted the
  Recipient's `EventRecipientDelivery` rows. Because `settleEvents` derived
  completion and content-discard solely from those rows, deleting a
  sole-recipient event's only row made it settle "complete" with `terminal: 0`
  and no Notification, while the pending `ProductEventOutbox` kept the deleted
  user's title/message. A publish could also race the purge (it read `Recipient`
  without the advisory lock) and insert orphan pending work. The correct
  hypothesis was *not* "settlement needs a special case for zero deliveries" but
  "deletion must leave a terminal record, and publish must share the lock". The
  regression tests are the three additions at the end of
  `tests/integration/recipient-lifecycle.test.ts`.

Tests: `tests/integration/recipient-lifecycle.test.ts` (Inbox purge; tombstone
blocks re-registration; repeated deletion; the deleted recipient's pending work
terminated while a co-recipient still receives theirs; deletion racing an
in-flight delivery; deletion running inside a real delivery pass; a
registration/deletion race settles deleted; registration waits on the advisory
lock; a sole-recipient event completes with a terminal failure instead of a
silent success; content is kept when a terminal failure is still redrivable; a
publish serializes with a concurrent deletion),
`tests/integration/recipient-lifecycle-events.test.ts` (duplicate creation,
out-of-order creation after deletion, duplicate deletion, update idempotence,
ignored events/payloads), `tests/e2e/clerk-webhook.test.ts` (verified
creation/deletion/duplicate, forged and unsigned rejected, unrelated events
acknowledged), and `tests/e2e/publish-to-inbox.test.ts` (a deleted identity's
Inbox shows the deleted state, not Activate).

Verified with `npm run typecheck`, `npm run lint`, `npm test` (32 files, 125
tests), and `npm run build` (with `NODE_ENV` unset; `/api/webhooks` builds
dynamic). The migration was applied with `prisma db migrate`, which verifies the
schema and advances the marker on success.
