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
instances; a signal published from a plain `pg.Client` — nothing shared with the
broker but the database — reaches a subscriber, which is what proves the fan-out
is shared pub/sub rather than an in-process shortcut; Recipient scoping;
notification + read-state triggers; and a durable change written by another
connection with no signal, which the phase-4 suite verifies is recovered from
the durable Inbox),
`tests/integration/broker-disconnect.test.ts` (a live LISTEN connection is
terminated server-side, targeted by `application_name`; the loss is reported
once and the broker stays retired rather than silently reviving),
`tests/e2e/inbox-stream.test.ts` (401, stream shape, signal delivery, isolation,
two independent streams fed by one publish, and a stream ending when its LISTEN
connection is lost), `tests/e2e/inbox-live-updates-wiring.test.ts` (the mounted
component's real gating: opens one stream for a verified session, none while
Clerk loads or signed out, refreshes the route from the stream, stops on
unmount), and `tests/e2e/inbox-live-client.test.ts`
(connect/signal/reconnect/missed-signal/periodic/stop, exercising the module's
own default interval).

Verified with `npm run typecheck`, `npm run lint`, `npm test` (28 files, 102
tests), and `npm run build` (`/inbox/stream` builds as a dynamic route).

Note on the build: a `runtime = "nodejs"` export on the route failed the build
under `cacheComponents` — that failure was Next's, not a signal the runtime was
wrong; removing the export fixed it, and Node is the default.

A review of this ticket found the broker's reconnect path was dead: the `error`
handler reset state "so the next `start()` reconnects", but the route calls
`start()` exactly once, so after a mid-stream connection loss the heartbeat kept
the stream alive while live updates stopped for good. The broker now reports the
loss through `onDisconnect` and retires itself; the route ends the stream, which
is the recovery path — `EventSource` reconnects on its own and the fresh request
builds a fresh broker. A failure to open the channel ends the stream the same
way, instead of leaving it open and silent. Reusing one broker across reconnects
was rejected: it would need its own reconnect policy and backoff, duplicating
what the browser already does.
