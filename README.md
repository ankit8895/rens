# Rens

An authenticated Next.js application that delivers trusted product events to an
in-app notification Inbox.

## Prerequisites

- Node.js 24.11 or newer (required by Prisma ORM 8)
- A PostgreSQL 15+ database, such as Prisma Postgres
- A Clerk development application

Create `.env.local` (ignored by Git) with:

```env
DATABASE_URL="postgresql://...?sslmode=verify-full"
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="pk_test_..."
CLERK_SECRET_KEY="sk_test_..."
```

## Setup

```bash
npm install
npm run contract:emit
npm run db:migrate
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), create an account, and use
the **Inbox** link in the navigation.

### Schema changes

Edit `src/prisma/contract.prisma`, then run:

```bash
npm run contract:emit
npm run db:migrate
npm run db:verify
```

`src/prisma/contract.json` and `src/prisma/contract.d.ts` are generated and
should be committed. Migrations live under `migrations/`.

## Tests

The tests run at the ticket's approved seams:

- trusted publishing durably accepts an event and the delivery pass creates one
  Notification per Recipient, which that Recipient can read
- an exact retry is a no-op and reuse of an event ID with changed content is a
  conflict
- illegal envelopes (duplicate/empty recipients, oversize content, too many
  recipients) are rejected before acceptance
- each event-recipient pair is processed independently, with transient retries,
  backoff, and terminal permanent failures; an event completes only when every
  Recipient has a durable Notification or a terminal outcome
- the durable deduplication record is a keyed digest with no recipients or
  content
- the authenticated Inbox page shows only the verified session user's
  Notifications and rejects invalid events
- the Inbox pages newest-first with a stable tie-breaker, filters unread before
  paginating, counts unread across the whole Inbox, changes read state only when
  asked, applies mark-all at a server-side cutoff, and cannot be reached across
  Recipients through a Server Action
- live Inbox signals fan out across instances, reach only their own Recipient,
  and end a stream whose LISTEN connection was lost so the browser reconnects

The route `loading.tsx` and `error.tsx` boundaries are rendered separately to
verify those states, and a static check confirms no app entrypoint exposes the
trusted publisher.

```bash
npm run typecheck
npm run test
npm run lint
npm run build
```

For a throwaway probe, write it as `scratchpad/<name>.test.ts` and run
`npm run probe -- scratchpad/<name>.test.ts`. It gets the same `@` alias and
`server-only` stub as the suite, and `scratchpad/` is excluded from `tsc` and
`eslint`, so a probe never fails `npm run check`. To prove a test is
red-capable, flip the code with `node tools/mutate.mjs <file> <find> <replace>`
and put it back with `--restore`; the match is exact-string, not a regex.

`npm run build` sets `NODE_ENV=production` itself, so it works from a shell that
already has `NODE_ENV=development` exported.

Integration tests use `DATABASE_URL` from `.env.local`, create only explicitly
named `user_test_ticket0*_*` / `evt_test_ticket0*_*` records, and remove those
records before and after each suite. Run them against a development database
only.

### Continuous integration

`.github/workflows/ci.yml` runs typecheck, the skill-mirror check, lint,
migrations, the full suite, and `npm run build` against a PostgreSQL service
container. `npm run typecheck` runs `next typegen` first, so it also works on a
fresh clone where `.next/types` and `next-env.d.ts` do not exist yet. To run the
cheap checks locally before committing, enable the repo's hooks once:

```bash
git config core.hooksPath .githooks
```

The pre-commit hook runs typecheck, lint on the staged TypeScript files, and
`npm run check:mirror` (the full suite needs a database and stays in CI).
`npm run check` runs typecheck and lint for the whole repo.

## Notification publishing

`src/notifications/publish.ts` is the server-only producer interface. There is
deliberately no browser-callable publishing endpoint. A producer calls
`publishProductEvent` from trusted server-side code. Acceptance is durable and
synchronous: the event outbox record and one pending `EventRecipientDelivery`
per Recipient commit in a single database transaction. An exact retry (same
event ID, same recipients and content) is a no-op; reusing an event ID with
different recipients or content is rejected as `conflicting_event`.

Delivery is asynchronous. `src/notifications/delivery.ts` exposes
`processNotificationDeliveries`, which claims due event-recipient pairs (with a
lease so concurrent workers do not double-process), writes each Recipient's
Notification, backs off transient failures, records permanent failures as
terminal, and marks an event complete only when every Recipient has a durable
Notification or a terminal outcome. Recipients are processed independently: one
failure never blocks the others. Once an event completes with no terminal
failures, its raw title and message are discarded; only the keyed,
non-reversible envelope digest and the event identity remain. An event that
completed with a terminal failure keeps its content so later operator redrive
can re-deliver it.

Run the pass from a scheduled worker or a process manager, for example every few
seconds:

```ts
import { processNotificationDeliveries } from "@/src/notifications/delivery";
await processNotificationDeliveries();
```

The Inbox page is read-only while rendering. A signed-in user whose Clerk
identity is not yet in the Recipient registry is shown an **Activate Inbox**
form whose Server Action performs the registration, so database mutations never
run as a render side-effect.

## Inbox browsing and read state

`src/notifications/inbox.ts` is the authenticated Inbox read/write module. Its
functions take a Clerk user ID that must come from a verified server session;
they perform no authorization of their own.

- `getInbox(userId, { filter, cursor })` returns one page of 20 Notifications,
  newest-first by `(createdAt DESC, id DESC)`, so equal timestamps still
  paginate without gaps. `filter` is `"all"` or `"unread"`, applied before the
  page is taken. The result carries the whole-Inbox `unreadCount` and an
  opaque `nextCursor`.
- `markNotificationRead(userId, id, read)` and `markNotificationUnread` change
  one Notification's read state only if it belongs to that Recipient; a
  Notification from another Inbox reports `changed: false`. The latest
  committed change wins when sessions race.
- `markAllNotificationsRead(userId)` marks every Notification created at or
  before a **server-side cutoff** read, so activity that arrives while the
  backlog is being cleared stays unread. The cutoff comes from the same
  application clock that stamps `Notification.createdAt`; it is never taken
  from the client.

`app/inbox/actions.ts` exposes those as Server Actions, deriving the owner from
`auth()` and ignoring any client-supplied identity. `app/inbox/page.tsx` renders
only the App Shell; the per-URL read lives in `app/inbox/inbox-content.tsx`
behind a Suspense boundary. It reads `?filter=` and `?cursor=` and renders
`InboxList` (`app/inbox/inbox.tsx`) with the filter tabs, the unread count, the
paged list, a per-item read toggle, and **Mark all as read**. Opening a
Notification or following its destination never changes read state; only an
explicit toggle does. The navigation shows the unread count beside the Inbox
link.

## Live Inbox updates

The Inbox stays current across sessions and instances with one-way Server-Sent
Events, fanned out through shared pub/sub. The stream is only an invalidation
signal: the durable Inbox and unread count remain authoritative, so a dropped or
duplicated signal only costs a refetch.

- `src/notifications/live/broker.ts` publishes and subscribes to inbox-change
  signals over PostgreSQL `LISTEN`/`NOTIFY`, so any instance can reach a session
  whose connection lives on another. A Notification created by the delivery pass
  and any explicit read-state change both publish a signal for that Recipient.
- `app/inbox/stream/route.ts` is the authenticated SSE endpoint
  (`GET /inbox/stream`). A signed-out caller gets `401`; a verified session
  receives one-way `inbox-change` events for its own Recipient only, plus a
  `connected` handshake on connect. If the LISTEN connection is lost, or could
  not be opened, the route ends the stream instead of leaving it open and
  silent; the browser's `EventSource` reconnects, which builds a fresh broker.
- `app/_components/inbox-live-updates.tsx` opens the stream for a signed-in
  session and calls `router.refresh()` on connect, on each signal, on reconnect,
  and on a periodic safety timer (`app/_components/inbox-live-session.ts` holds
  the framework-free controller). Refreshing re-renders the Inbox and the unread
  badge from the server, so the view always reconciles from the durable Inbox.

Live delivery is best-effort and targets a few seconds in normal operation; it
has no hard latency SLA and does not replay missed signals. Reconnects and the
periodic refresh are the recovery path. A lost streaming connection surfaces as
an ended stream, which the browser retries; the periodic refresh covers the
interval before it is re-established. The polling delivery worker (above)
should run in the same deployment; it is what turns an accepted event into the
Notification that then triggers a live signal.

## Operator recovery and volume controls

Delivery work that reaches a terminal outcome stays durable and inspectable. For
a live Recipient, settlement keeps the event content, so an operator can recover
it after correcting the cause.

- `src/notifications/recovery.ts` exposes `redriveTerminalDelivery(operatorId,
  eventId, recipientId)`. It reopens one terminal Delivery by its stable
  event–recipient identity and returns the event to `pending`, so the ordinary
  delivery pass retries it. Redrive cannot create a second Notification for the
  pair, is refused when the pair already has one, is refused for a tombstoned
  (deleted) Recipient, and is refused when settlement has discarded the content.
- Authorization is the `NOTIFICATIONS_OPERATOR_IDS` allowlist (comma-separated);
  an unset list authorizes no one. Every authorized attempt writes an
  `OperatorAction` audit row in the same transaction as the state change, with
  the actor, the pair, and the outcome. An unauthorized caller is refused and
  audited nothing. Both `redriveTerminalDelivery` and the inspection reads are
  server-only operator interfaces: a static check confirms no `app/` entrypoint
  reaches them.
- `src/notifications/operations.ts` provides content-free inspection:
  `getOperationalMetrics` (counts of pending/complete events and
  pending/delivered/terminal deliveries), `listTerminalFailures` (sanitized error
  codes, paginated), and `getEventDeliveryReport` (one event's per-Recipient
  status). None selects notification title or message. Monitoring vendor
  selection remains deployment-specific; see
  [ADR-0007](docs/adr/0007-operator-recovery-and-volume-limits.md).
- Volume is bounded before acceptance. `publishProductEvent` counts Deliveries
  accepted in a rolling window and returns
  `{ accepted: false, code: "volume_exceeded", retryAfterMs }` when a new request
  would exceed it, writing nothing. The window and budget are
  `NOTIFICATIONS_VOLUME_WINDOW_MS` / `NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW`
  (default 60s / 10000). An exact retry of accepted work is still a no-op, and
  accepted work is never revoked or discarded.

```ts
import { redriveTerminalDelivery } from "@/src/notifications/recovery";
import { listTerminalFailures } from "@/src/notifications/operations";

// After correcting a persistent fault, an operator recovers one pair:
await redriveTerminalDelivery(operatorId, eventId, recipientId);

// Or inspects what is terminal without reading notification content:
const { failures } = await listTerminalFailures({ limit: 50 });
```



