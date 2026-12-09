# 05: Apply Clerk lifecycle and deletion rules

**What to build:** Clerk lifecycle events and verified user sessions maintain a local Recipient registry. When a user is deleted, their active Inbox and recipient-specific pending data are removed, a minimal tombstone blocks delayed work from recreating it, and other recipients’ event work continues.

**Blocked by:** 02: Make event delivery idempotent and recipient-safe

**Status:** done

- [x] Clerk user lifecycle webhooks update the local Recipient registry idempotently; verified authenticated sessions can also synchronize the signed-in user.
- [x] Deletion removes the user’s active Inbox data and recipient-specific pending/delivery content.
- [x] A minimal tombstone for the deleted Clerk user ID is retained indefinitely and prevents pending work and redrive from creating the Inbox again.
- [x] Events for other recipients continue independently when one Recipient is deleted.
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
- **Deletion purge.** `deleteRecipient` removes the Recipient's Notifications,
  their `EventRecipientDelivery` rows (pending/delivered/terminal), and the
  Recipient row in one transaction. The event-level outbox record is shared, so
  it is untouched; other Recipients' deliveries continue unaffected. A repeated
  deletion is a safe no-op.
- **Webhook route.** `app/api/webhooks/route.ts` verifies every delivery with
  Clerk's `verifyWebhook` (Svix signature against `CLERK_WEBHOOK_SIGNING_SECRET`)
  and rejects an unsigned/forged request with `400`. It needs no session.
  `src/notifications/lifecycle.ts` (`applyClerkLifecycleEvent`) applies
  `user.created`/`user.updated` as registration and `user.deleted` as deletion;
  duplicate and out-of-order deliveries are harmless, and unrelated events are
  ignored.
- **Session sync.** The Inbox's Activate action now calls
  `syncRecipientFromSession`, so a verified session can register the user but a
  stale session cannot recreate a deleted identity.
- **Backup retention.** Deletion removes active rows; encrypted backups may keep
  copies until the platform's documented backup-retention window passes. That is
  a platform property, not something this code can force.

Tests: `tests/integration/recipient-lifecycle.test.ts` (Inbox purge; tombstone
blocks re-registration; repeated deletion; recipient-specific pending work purged
while a co-recipient still receives theirs; deletion racing an in-flight
delivery; a registration/deletion race settles deleted; registration waits on the
advisory lock), `tests/integration/recipient-lifecycle-events.test.ts`
(duplicate creation, out-of-order creation after deletion, duplicate deletion,
update idempotence, ignored events/payloads), and `tests/e2e/clerk-webhook.test.ts`
(verified creation/deletion/duplicate, forged and unsigned rejected, unrelated
events acknowledged).

Verified with `npm run typecheck`, `npm run lint`, `npm test` (32 files, 123
tests), `npm run build` (with `NODE_ENV` unset; `/api/webhooks` builds dynamic),
and `npm run db:verify`.
