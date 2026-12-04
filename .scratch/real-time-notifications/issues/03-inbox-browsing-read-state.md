# 03: Complete Inbox browsing and read-state controls

**What to build:** Users can browse their durable Inbox newest-first, focus on unread Notifications, see their total unread count, and explicitly change read state without accidental changes when opening a notification.

**Blocked by:** 01: Deliver a trusted Product event to an authenticated Inbox

**Status:** done

- [x] Inbox results are newest-first with a stable tie-breaker and cursor pagination; the initial page contains 20 Notifications.
- [x] Users can view all or unread Notifications, with unread filtering applied before pagination.
- [x] The global unread count covers the full Inbox, not just the current page or filter.
- [x] Users can explicitly mark a Notification read or unread; opening/following it does not change read state.
- [x] Mark-all-as-read affects Notifications existing at a server-side cutoff; later arrivals stay unread.
- [x] The latest committed explicit read-state change wins when sessions race.
- [x] Authenticated Inbox operations are scoped to the verified Clerk identity.
- [x] Automated end-to-end tests cover pagination, filtering, counts, state changes, cutoff behavior, and cross-session access boundaries.

## Comments

Implemented the Inbox browsing and read-state controls:

- **Schema.** `Notification` gained a nullable `readAt` and a
  `(recipientId, readAt)` index (migration
  `20261202T0702_inbox_read_state`, additive). Read state lives on the
  Notification row itself, per Recipient, since a Notification is already one
  event-recipient pair.
- **Paging and ordering.** `getInbox(clerkUserId, { filter, cursor })` in
  `src/notifications/inbox.ts` reads one page of 20, ordered
  `createdAt DESC, id DESC`. The cursor is an opaque base64url
  `(createdAt, id)` pair, so ties at one instant still paginate without gaps or
  repeats. It fetches 21 rows to decide whether a next page exists.
- **Filtering and counts.** The unread filter is applied in the query before
  the page is taken. `getUnreadCount` counts the whole Inbox; `getInbox` always
  reports that global count regardless of filter or page.
- **Read-state changes.** `markNotificationRead(userId, id, read)` filters on
  both `id` and `recipientId`, so a client-supplied ID from another Inbox is a
  no-op (`changed: false`). The write is an unconditional `update`, so the
  latest committed change wins. `markAllNotificationsRead` uses a server-side
  cutoff taken from the application clock — the same clock that stamps
  `Notification.createdAt` — and `createdAt <= cutoff`, so a Notification
  created exactly at the cutoff counts as existing and is marked; later
  arrivals stay unread. Both a cursor and a form-supplied Notification ID are
  parsed by one shared int4-bounded parser, so an out-of-range ID cannot reach
  the column.
- **UI.** `app/inbox/page.tsx` renders the App Shell; `app/inbox/inbox-content.tsx`
  reads `?filter=` and `?cursor=` behind a Suspense boundary and renders
  `InboxList` with all/unread tabs, the unread count, per-item read/unread
  toggles, **Mark all as read**, and an **Older notifications** link. Opening a
  Notification or following its destination never mutates read state; only an
  explicit toggle does. `InboxNavBadge` shows the unread count beside the Inbox
  link.
- **Identity scoping.** The Server Actions in `app/inbox/actions.ts` derive the
  owner from `auth()` and ignore any client-supplied identity; signed-out
  callers are redirected to sign in without mutating.

Tests: `tests/integration/inbox-{pagination,filter,read-state,mark-all}.test.ts`,
`tests/e2e/inbox-{actions,browsing,unread-count}.test.ts`, and
`tests/e2e/site-nav-badge.test.ts`. Deterministic seeds come from
`tests/helpers/seed.ts`; `readIndexes` spreads unread rows across the page
boundary so "filter before paginate" and "global count" are falsifiable (a
mutation that filters after paging fails them).

Note: a verified-session registration sync was prototyped and then removed — it
belongs to ticket 05 ("verified authenticated sessions can also synchronize the
signed-in user"). Live cross-session updates are ticket 04, which must also
invalidate on read-state changes.

Verified with `npm run typecheck`, `npm run lint`, `npm test` (23 files, 76
tests), and `npm run build` (the build script sets `NODE_ENV=production`, so no
environment workaround is needed).

Correction (after `c46e205`): the per-request content moved out of
`app/inbox/page.tsx` into `app/inbox/inbox-content.tsx`, so the page now renders
only the App Shell plus a Suspense boundary. The UI bullet above and the README
were stale on this point and have been updated.
