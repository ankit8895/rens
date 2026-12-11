# Purge deleted accounts, retain a tombstone, and let backups expire

A Clerk account deletion must remove the user's data from the active
notification system without disrupting anyone else, and without letting delayed
or retried work recreate the deleted Inbox.

## Active data: purged

`deleteRecipient` removes, in one transaction:

- the Recipient's `Notification` rows (the Inbox and its read state), and
- the `Recipient` registry row.

Their `EventRecipientDelivery` rows are kept but recorded as terminal
`invalid_recipient` (they carry no content). This mirrors what the delivery path
already does when it reaches an absent Recipient, and it is what lets an event
whose only Recipient was deleted complete with a *recorded failure* rather than
as a silent success. Erasing the rows would leave `settleEvents` seeing zero
deliveries and reporting "complete" with no Notification and no terminal
outcome, which the operator contract (spec: completion requires a durable
Notification or a recorded terminal failure) forbids.

The event-level `ProductEventOutbox` record is left in place: it is shared by
every Recipient, and a settled event has already discarded its content and keeps
only a keyed, non-reversible digest for deduplication. That digest is not
personal data and is retained indefinitely so a retried publish stays a no-op.
Settlement discards the content once no redrivable delivery remains — every
delivery delivered, or every terminal failure belonging to a deleted Recipient.

## Tombstone: retained indefinitely, and it wins

A minimal `RecipientTombstone` row (`id`, `deletedAt`, no content) is written
for the deleted Clerk user ID and kept indefinitely. It is the authority that a
deleted identity stays deleted:

- `registerRecipient` refuses a tombstoned identity, so a delayed `user.created`,
  an out-of-order `user.updated`, or a session sync from a stale session cannot
  recreate the Recipient.
- Registration, deletion, and publish are serialized per identity with a
  transaction-scoped advisory lock (`pg_advisory_xact_lock`), so a registration
  that races a deletion cannot slip its upsert in after the purge, and a publish
  that races a deletion cannot read the Recipient and then insert delivery work
  the purge never sees.
- Every terminal outcome already treats a missing Recipient as an
  `invalid_recipient` failure, and nothing in publish or delivery ever creates a
  Recipient, so accepted work cannot resurrect the Inbox either. Redrive
  (ticket 06) must consult `isRecipientDeleted` before reopening a delivery; the
  tombstone is the check it uses.

Retaining the tombstone is what makes deletion durable against asynchronous,
retried delivery systems. Deleting the tombstone later would reopen the window
it closes.

## Backups: expiry is the platform's retention window

Deletion removes rows from the live database. Encrypted backups and point-in-time
recovery snapshots of the PostgreSQL deployment may still contain the deleted
user's data until that deployment's documented backup-retention period elapses,
at which point those copies age out on their own. This application does not, and
cannot, reach into backups to force an earlier purge; within the live system the
data is gone immediately.

Operators deploying this feature must therefore treat the database provider's
documented backup-retention period as the outer bound on how long a deleted
user's data can persist. The deployment is provider-portable (see
[ADR-0001](0001-durable-notification-outbox.md)); whichever PostgreSQL host is
chosen documents its own retention, and that document is the reference for this
bound. There is no application-level backup beyond the live database.

## Consequences

- Deletion is idempotent: a repeated event finds the tombstone, re-runs the
  purge (a no-op on already-removed rows and already-terminal deliveries), and
  does not report a second first deletion.
- The tombstone table grows by one small row per deleted account and is never
  pruned; that is the intended cost of not resurrecting deleted users.
- A deleted identity that still holds a valid session sees an "account deleted"
  state in the Inbox rather than an Activate form that the tombstone would
  refuse.
