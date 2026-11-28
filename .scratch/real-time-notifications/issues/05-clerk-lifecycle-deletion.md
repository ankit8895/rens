# 05: Apply Clerk lifecycle and deletion rules

**What to build:** Clerk lifecycle events and verified user sessions maintain a local Recipient registry. When a user is deleted, their active Inbox and recipient-specific pending data are removed, a minimal tombstone blocks delayed work from recreating it, and other recipients’ event work continues.

**Blocked by:** 02: Make event delivery idempotent and recipient-safe

**Status:** ready-for-agent

- [ ] Clerk user lifecycle webhooks update the local Recipient registry idempotently; verified authenticated sessions can also synchronize the signed-in user.
- [ ] Deletion removes the user’s active Inbox data and recipient-specific pending/delivery content.
- [ ] A minimal tombstone for the deleted Clerk user ID is retained indefinitely and prevents pending work and redrive from creating the Inbox again.
- [ ] Events for other recipients continue independently when one Recipient is deleted.
- [ ] Deletion retries are safe; encrypted backups may expire according to documented platform retention.
- [ ] Automated tests cover duplicate/out-of-order lifecycle notifications, deletion races with pending work, and isolation of other recipients.
