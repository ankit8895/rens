# 04: Keep Inbox state live across sessions and instances

**What to build:** Connected sessions learn promptly when new Notifications or read-state changes affect their Inbox, including when their connection and the change are handled by different application instances. Reconnects and missed signals recover from the durable Inbox.

**Blocked by:** 02: Make event delivery idempotent and recipient-safe; 03: Complete Inbox browsing and read-state controls

**Status:** done

- [x] Authenticated SSE connections receive one-way inbox-change invalidation signals for their user.
- [x] Shared pub/sub fans out signals across all application instances.
- [x] New Notification and read-state changes trigger invalidation for that Recipient’s connected sessions.
- [x] Clients refetch authoritative Inbox state and unread count on connect/reconnect and after signals; periodic refresh provides a safety net.
- [x] Live delivery is best-effort and targets a few seconds in normal operation without a hard SLA or replay requirement.
- [x] Automated tests use two application instances to verify cross-instance fan-out and exercise reconnect, missed-signal, and periodic-recovery behavior.

## Comments

Implemented live Inbox updates as one-way Server-Sent Events fanned out through
shared pub/sub, per ADR-0002 and [ADR-0005](../../../docs/adr/0005-listen-notify-live-updates.md):

- **Shared pub/sub.** `src/notifications/live/broker.ts` uses PostgreSQL
  `LISTEN`/`NOTIFY` on one channel (`rens_inbox_change`) as the cross-instance
  bus: each instance opens a dedicated `pg.Client` to LISTEN, and publishing is
  `pg_notify` through the Prisma raw lane. No vendor; the database the feature
  already requires is the bus. A publish failure is swallowed so a best-effort
  signal can never fail the durable change that caused it.
- **Who signals.** The delivery pass publishes a `notification` signal for a
  Recipient after their Notification is durable (`src/notifications/delivery.ts`),
  and `markNotificationRead`/`markAllNotificationsRead` publish a `read-state`
  signal when they change a row (`src/notifications/inbox.ts`). Signals carry only
  `(recipientId, kind)`, never content.
- **Authenticated SSE.** `app/inbox/stream/route.ts` (`GET /inbox/stream`)
  returns `401` for a signed-out caller and, for a verified session, a
  `text/event-stream` of `inbox-change` events scoped to that session's Clerk
  user ID, plus a `connected` handshake. It owns a per-connection broker and
  tears it down on abort. It declares no `runtime` export: Cache Components
  rejects one, and Node is the default.
- **Client reconcile.** `app/_components/inbox-live-session.ts` is the
  framework-free controller (inject the event source so it is Node-testable);
  `app/_components/inbox-live-updates.tsx` mounts it in `app/layout.tsx` and
  calls `router.refresh()` on connect, on each signal, on reconnect (`open`), and
  on a 30s periodic timer. Refreshing re-renders the Server Components, so both
  the Inbox list and the unread badge reconcile from the durable Inbox.

Tests: `tests/integration/inbox-live-signals.test.ts` (two brokers as two
instances, Recipient scoping, notification + read-state triggers),
`tests/e2e/inbox-stream.test.ts` (401, stream shape, signal delivery, isolation,
two independent streams fed by one publish), and
`tests/e2e/inbox-live-client.test.ts` (connect/signal/reconnect/missed-signal/
periodic/stop).

Verified with `npm run typecheck`, `npm run lint`, `npm test` (26 files, 92
tests), and `npm run build` (`/inbox/stream` builds as a dynamic route).

Note on the build: a `runtime = "nodejs"` export on the route failed the build
under `cacheComponents` — that failure was Next's, not a signal the runtime was
wrong; removing the export fixed it, and Node is the default.
