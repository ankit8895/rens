# Rens

An authenticated Next.js application that delivers trusted product events to an
in-app notification Inbox.

## Prerequisites

- Node.js 24.11 or newer (required by Prisma ORM 8)
- A PostgreSQL 15+ database, such as Prisma Postgres
- A Clerk development application

Create `.env.local` (ignored by Git) with:

```env
DATABASE_URL="postgresql://..."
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

The tests run at the ticket's two approved seams:

- trusted publishing creates durable Notifications that its Recipient can read
- the authenticated Inbox page shows only the verified session user's
  Notifications and rejects invalid events

The route `loading.tsx` and `error.tsx` boundaries are rendered separately to
verify those states, and a static check confirms no app entrypoint exposes the
trusted publisher.

```bash
npm run typecheck
npm run test
npm run lint
npm run build
```

Integration tests use `DATABASE_URL` from `.env.local`, create only explicitly
named `user_test_ticket01_*` / `evt_test_ticket01_*` records, and remove those
records before and after each suite. Run them against a development database
only.

## Notification publishing

`src/notifications/publish.ts` is the server-only producer interface. There is
deliberately no browser-callable publishing endpoint. A producer calls
`publishProductEvent` from trusted server-side code; the outbox record and
recipient Notifications commit in one database transaction.

The Inbox page is read-only while rendering. A signed-in user whose Clerk
identity is not yet in the Recipient registry is shown an **Activate Inbox**
form whose Server Action performs the registration, so database mutations never
run as a render side-effect.
