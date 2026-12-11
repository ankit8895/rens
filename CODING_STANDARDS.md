# Coding standards

Rules the reviewer enforces that no linter can. Mechanical rules (syntax, imports,
formatting, types) live in `eslint`, `tsc`, and the pre-commit hook; do not
restate them here.

The static guards in `tests/guards/` encode the boundaries below as executable
checks. They need no database; `npm run check:guards` and the pre-commit hook run
the whole directory, and `check` includes them. A new mechanical rule belongs
there, not in this file.

## Use the vendored library checklists

This repo vendors authoritative, version-matched references for its two
fast-moving dependencies. They are **documented repo standards**, not optional
reading:

- **Prisma 8** — `.claude/skills/prisma-8/references/`. Every reference ends with
  a **Checklist** section. Treat those checklist items as review criteria for
  the query code they cover. In particular:
  - Cursor pagination uses `.orderBy(...).cursor({ field, ... })`, never a
    hand-written `.where(row => row.field.lt(...))` keyset predicate
    (`references/queries-postgres.md`, *Checklist*).
  - A write's terminal matches its lane: `.all()` / `db.query(plan)` for rows,
    `db.execute(plan)` for a non-returning write.
  - A write that supplies a generated field's value wins over `@onCreate`; the
    generator fills only the fields the write omits. Stated for Mongo in
    `references/contract.md:206` and true on SQL targets too — `@onCreate` is a
    mutation default, not a database default. `publish.ts` relies on this when
    it stamps `createdAt` from its injected clock.
- **Next.js 16** — `node_modules/next/dist/docs/`. Verify page props, search
  params, caching, and Server Actions against the installed docs, never from
  memory.

If a diff contradicts one of these, cite the reference file and the checklist
line. `.claude/skills` is the canonical copy; `.agents/skills` is a byte-identical
mirror that several harnesses read.

## Server-only boundaries

- Anything that can mutate the data layer imports `server-only`, and no
  `app/` entrypoint may expose a trusted producer (the static check in
  `tests/guards/publish-boundary.test.ts` enforces the second half).
- Authorization is derived from the verified session (`auth()`), never from a
  client-supplied identity. A module whose exported functions take a user ID
  says in its module comment that the caller must supply a verified one
  (`tests/guards/identity-documentation.test.ts` enforces this).

## Tests

- Test at an approved seam, through the public interface, never by reaching into
  internals or asserting through a side channel. Read delivery state through
  `getEventDeliveryState` / `getEventContent` / `getDeliveryOutcome`, not a
  `.select` on `EventRecipientDelivery` or `ProductEventOutbox`
  (`tests/guards/test-hygiene.test.ts` enforces this). Writing those tables in
  setup is fine; it is a read that the seam exists to replace.
- Expected values come from an independent source of truth, not recomputed the
  way the code does. A test that cannot fail if the behavior regresses is not a
  test. An assertion a type already guarantees — `.resolves.toBeDefined()` on a
  promise that resolves to an object — is not a test
  (`tests/guards/test-hygiene.test.ts` enforces this).
- A regression test for a default (for example, which clock a cutoff reads) must
  exercise the default, not an override that makes the assertion trivially true.
- A test that asserts a millisecond boundary captures its base instant once
  (`const clockBase = Date.now()`) and derives every input from it. A wall-clock
  read between the two operations makes the verdict depend on how long the test
  took, and a mutation then may not move it.
- Prove a new test is red-capable: flip the behaviour it covers with
  `node tools/mutate.mjs <file> <find> <replace>`, watch it fail, then
  `node tools/mutate.mjs <file> --restore`. Never revert a mutation with
  `git checkout -- <file>`; uncommitted work shares that tree.
- Integration suites clean up their own `user_test_*` / `evt_test_*` rows and
  must not share state that lets one test's setup break another's assertion.
  When a test needs isolation, seed its own Recipient.
