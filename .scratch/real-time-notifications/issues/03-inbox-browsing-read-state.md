# 03: Complete Inbox browsing and read-state controls

**What to build:** Users can browse their durable Inbox newest-first, focus on unread Notifications, see their total unread count, and explicitly change read state without accidental changes when opening a notification.

**Blocked by:** 01: Deliver a trusted Product event to an authenticated Inbox

**Status:** ready-for-agent

- [ ] Inbox results are newest-first with a stable tie-breaker and cursor pagination; the initial page contains 20 Notifications.
- [ ] Users can view all or unread Notifications, with unread filtering applied before pagination.
- [ ] The global unread count covers the full Inbox, not just the current page or filter.
- [ ] Users can explicitly mark a Notification read or unread; opening/following it does not change read state.
- [ ] Mark-all-as-read affects Notifications existing at a server-side cutoff; later arrivals stay unread.
- [ ] The latest committed explicit read-state change wins when sessions race.
- [ ] Authenticated Inbox operations are scoped to the verified Clerk identity.
- [ ] Automated end-to-end tests cover pagination, filtering, counts, state changes, cutoff behavior, and cross-session access boundaries.
