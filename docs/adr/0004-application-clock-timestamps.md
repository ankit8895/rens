# Stamp Notification timestamps with the application clock

`Notification.createdAt` is produced by the Prisma 8 client-side generator
`@onCreate(now())`, not by the `DEFAULT now()` the migration also writes on the
column. The generator always supplies a value on insert, so the database default
only applies to rows written outside the ORM (test seeds, manual SQL). In normal
operation `createdAt` is therefore a JavaScript clock reading taken in the
application process.

Read-state code must respect that:

- The `markAllNotificationsRead` cutoff is taken from the same application
  clock, never from the database's `now()`. A database-clock cutoff compares one
  host's clock against another's. In a multi-instance deployment that drift can
  classify a Notification inserted after the click as "existing" and mark it
  read, or skip a row the user could see.
- A test that pins time must pin `Date` in the application process and let the
  default cutoff read it. Asserting that the two clocks agree on one machine
  proves nothing — there, they are the same clock.

Consequences:

- Any new timestamp used as a cutoff, boundary, or ordering key must name its
  clock, and code that compares two timestamps must confirm they come from the
  same source. If a column is ever switched to a database default, this ADR must
  be revisited before any cutoff logic relies on it.
- Deterministic tests for the cutoff use `vi.useFakeTimers({ toFake: ["Date"] })`
  around the call with `now` left at its default (see
  `tests/integration/inbox-mark-all.test.ts`). A regression test that overrides
  `now` exercises the override, not the default.
