# Signal live Inbox updates over shared pub/sub

A Recipient's Inbox must stay current across sessions and application
instances, but the live channel is never the source of truth. Sessions receive
one-way invalidation signals over Server-Sent Events and then refetch the
authoritative Inbox and unread count from PostgreSQL. Signals carry only
`(recipientId, kind)` — the fact that the Inbox changed — never notification
content.

## Shared fan-out

For a signal raised while handling a change on one instance to reach a session
whose SSE connection lives on another, the signal has to cross instances. We use
PostgreSQL `LISTEN`/`NOTIFY` as the shared pub/sub bus:

- One channel, `rens_inbox_change`. Each instance opens a dedicated `pg.Client`
  that `LISTEN`s; publishing is `pg_notify` through the Prisma raw lane.
- It adds no vendor or service: the database the feature already depends on is
  the bus, so the deployment stays portable.
- A publish that fails is swallowed. A best-effort signal must never fail the
  durable change that caused it; the client recovers from the durable Inbox.

Two brokers in one process model two instances: each owns its own connection,
and a signal published on either is delivered to both. That is the shape the
cross-instance tests exercise.

Each SSE connection currently owns one LISTEN connection (the route creates a
broker per request and closes it on abort). That is simple and correct, but the
connection count grows with concurrent viewers. If that becomes the binding
constraint, the natural evolution is one shared LISTEN connection per process
that fans out to an in-process subscriber map — a change contained to the
broker, not to the route or the client.

## Losing the LISTEN connection

A LISTEN connection can die mid-stream (the database restarts, a proxy drops an
idle socket, `pg_terminate_backend` runs). The heartbeat would otherwise keep
the SSE alive while the channel was silently dead, and the client would only
ever see the periodic refresh.

So the broker never reconnects itself. It reports the loss once through
`onDisconnect`, and the route ends the stream. Ending it is the recovery path:
`EventSource` reconnects on its own, and the fresh request builds a fresh
broker. A failure to connect in the first place is reported the same way, by
ending the stream rather than leaving it open and silent.

The broker is retired by both paths — `close()` and a lost connection — so an
owner never races a half-dead connection. Reusing one broker across reconnects
would need its own reconnect policy and backoff; delegating that to the
browser's EventSource keeps one policy in one place.

## What clients do

The browser (`app/_components/inbox-live-updates.tsx`) opens the stream once per
signed-in session and calls `router.refresh()` — re-rendering the Server
Components, so both the Inbox list and the unread badge reconcile — on:

- the `connected` handshake (reconcile immediately, not only on first change),
- each `inbox-change` signal,
- every `open` event (a reconnect after a dropped connection), and
- a periodic safety timer (30s), the backstop for a missed signal.

## Consequences

- Delivery is best-effort, one-way, and not replayed. There is no hard latency
  SLA; normal operation targets a few seconds. Lost, duplicated, or out-of-order
  signals cannot corrupt the view because it is always refetched from the
  durable Inbox.
- The SSE route requires a verified Clerk session; ownership is the session's
  Clerk user ID, and a stream only receives its own Recipient's signals.
- The delivery worker that turns an accepted event into a Notification publishes
  the signal after the Notification is durable, so a refetch on the signal
  already sees the item. Read-state mutations publish their own signal.
