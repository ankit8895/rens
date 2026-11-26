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

The tests run at two seams:

- trusted publishing creates durable Notifications that its Recipient can read
- the authenticated Inbox page shows only the verified session user's
  Notifications and rejects invalid events

```bash
npm run typecheck
npm run test
npm run lint
npm run build
```

Integration tests use `DATABASE_URL` from `.env.local`, create only explicitly
named `user_test_ticket01_*` / `evt_test_ticket01_*` records, and remove those
records after each suite. Run them against a development database only.

## Notification publishing

`src/notifications/publish.ts` is the server-only producer interface. There is
deliberately no browser-callable publishing endpoint. A producer calls
`publishProductEvent` from trusted server-side code; the outbox record and
recipient Notifications commit in one database transaction.
