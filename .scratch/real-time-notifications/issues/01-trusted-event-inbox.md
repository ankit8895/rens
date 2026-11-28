# 01: Deliver a trusted Product event to an authenticated Inbox

**What to build:** A registered Clerk user can see a notification created from trusted server-side code. Event acceptance is durable in PostgreSQL before success, and the Inbox is available through authenticated app navigation. Establish the end-to-end test seam for this complete path.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Trusted server-side product code can publish a typed Product event; browser clients cannot publish events.
- [x] A durable handoff is recorded before publishing reports success, using a shared transaction where possible or the producer’s own durable outbox.
- [x] A registered Clerk user can access only their own Inbox through a verified server-side session.
- [x] A successful event creates a durable Notification for its Recipient with producer-supplied plain-text title/message and optional validated same-origin destination.
- [x] The user can reach the Inbox through app navigation and distinguish loading, empty, and error states.
- [x] Automated end-to-end coverage verifies the externally visible publish-to-Inbox path using controlled auth and persistence.

## Comments

Implemented with PostgreSQL (Prisma 8) and Clerk:

- `src/notifications/publish.ts` publishes a typed `ProductEvent` inside one transaction that writes the
  `ProductEventOutbox` record and one `Notification` per Recipient. The module is guarded with `server-only`
  and no HTTP route exposes it, so browser clients cannot publish.
- `src/notifications/inbox.ts` reads a Recipient's Notifications newest-first. The Clerk user ID from the
  verified session is the only Recipient identifier the Inbox uses. `src/notifications/recipient.ts`
  owns registration and the registered-Recipient check.
- `app/inbox/page.tsx` redirects signed-out visitors to sign-in, then renders the Notification list or the
  empty state. An unregistered signed-in user sees an **Activate Inbox** form whose Server Action
  (`app/inbox/actions.ts`) registers the Recipient, so rendering performs no mutation.
  `app/inbox/loading.tsx` and `app/inbox/error.tsx` provide the loading and error states, and
  `app/_components/site-nav.tsx` links to the Inbox from app navigation.
- `tests/e2e/publish-to-inbox.test.ts` is the end-to-end seam: it controls Clerk auth through
  `@clerk/nextjs/server`, publishes through the trusted server API, and renders the Inbox page against the
  real database. It covers the signed-out redirect, unregistered-user activation state,
  publish-to-Inbox visibility, Recipient isolation, and plain-text rendering of producer content.
  `tests/e2e/inbox-states.test.ts` and `tests/e2e/inbox-list-states.test.ts` verify the route
  loading/error boundaries and the empty/populated list states. `tests/e2e/publish-boundary.test.ts`
  verifies that no browser-reachable app file exposes the trusted publisher.

Deferred to later tickets:

- 02: envelope digest, retry/conflict semantics, envelope size/count limits, and independent per-Recipient
  delivery outcomes. This ticket validates non-empty content, recipient uniqueness, and a safe destination
  before the durable write so an invalid or duplicate-recipient envelope cannot be accepted; the full
  ticket-02 digest, retry, and conflict contract is not implemented.
- 03: Inbox pagination, deterministic tie-breakers, unread filtering, and read-state mutations.
- 05: Clerk lifecycle webhook registration and account-deletion purging.
- 06: operator redrive and configured volume limits.

Recipient registration today happens through the Inbox's **Activate Inbox** Server Action after a verified
Clerk session. The producer-facing registration seam and webhook-maintained registry belong with ticket 05;
ticket 01 rejects an unregistered Recipient before acceptance so a notification never targets an unknown
identity.

- `tests/integration/publish-atomicity.test.ts` verifies that an event rejected for an invalid Recipient
  leaves no outbox handoff and no Notification.

The outbox currently records the accepted event's identity and envelope metadata (`eventId`, `eventType`,
`schemaVersion`, `acceptedAt`) in the same transaction as the Notifications, which also carry the content.
Ticket 02 owns the envelope digest, retry/conflict semantics, and independent per-Recipient delivery
outcomes; the poll-and-claim worker described in ADR 0001 arrives then.

Verified with `npm run typecheck`, `npm run lint`, `npm test` (8 files, 14 tests), `npm run build`, and
`npm run db:verify`.

Close-out: an uncommitted change had added `await io()` to `getInboxForRecipient` and
`isRecipientRegistered`, on the stated grounds that Prisma's per-statement `crypto.randomUUID()` breaks
the Cache Components prerender. That was not the cause: the build failure reproduced identically on the
committed code with no `io()`, and disappeared from both trees once `NODE_ENV=development` (inherited
from the shell) was unset — Next.js warns about this value itself. The calls were also unnecessary by
the framework's own rule: `auth()` on `app/inbox/page.tsx` is already a request-time API, which is the
suspension point, and the page renders no `<Suspense>` boundary for `io()` to suspend into. Both calls
were removed; only formatting changes remain. Re-verified with `npm run typecheck`, `npm run lint`,
`npm test` (8 files, 14 tests), and `npm run build`, the last with `NODE_ENV` unset.
