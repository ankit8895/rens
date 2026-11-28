# 04: Keep Inbox state live across sessions and instances

**What to build:** Connected sessions learn promptly when new Notifications or read-state changes affect their Inbox, including when their connection and the change are handled by different application instances. Reconnects and missed signals recover from the durable Inbox.

**Blocked by:** 02: Make event delivery idempotent and recipient-safe; 03: Complete Inbox browsing and read-state controls

**Status:** ready-for-agent

- [ ] Authenticated SSE connections receive one-way inbox-change invalidation signals for their user.
- [ ] Shared pub/sub fans out signals across all application instances.
- [ ] New Notification and read-state changes trigger invalidation for that Recipient’s connected sessions.
- [ ] Clients refetch authoritative Inbox state and unread count on connect/reconnect and after signals; periodic refresh provides a safety net.
- [ ] Live delivery is best-effort and targets a few seconds in normal operation without a hard SLA or replay requirement.
- [ ] Automated tests use two application instances to verify cross-instance fan-out and exercise reconnect, missed-signal, and periodic-recovery behavior.
