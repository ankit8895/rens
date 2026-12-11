import "server-only";
import type { PostgresTransactionContext } from "@prisma/orm-postgres/runtime";
import type { Contract } from "../prisma/contract.d.js";

/*
 * Module contract: every `clerkUserId` this module accepts must come from a
 * verified server-side source — a verified `auth()` session, or a Clerk
 * lifecycle webhook whose signature has been verified — never from a
 * client-supplied identity. The module performs no authorization of its own.
 */

/** A transaction context the notification modules all operate through. */
export type Transaction = PostgresTransactionContext<Contract>;

/**
 * Serializes writes for one Recipient within the calling transaction. Used by
 * registration, deletion, and publish so those three cannot interleave: without
 * it, a publish that checked registration before a concurrent deletion purged
 * the Recipient could insert delivery work afterwards, and a registration could
 * upsert the Recipient row after the purge and resurrect the Inbox. The lock is
 * keyed on the identity and released when the transaction ends, so it orders
 * the writers without serializing unrelated Recipients.
 *
 * (A transaction-scoped advisory lock: `pg_advisory_xact_lock`.)
 */
export async function lockRecipient(
  tx: Transaction,
  clerkUserId: string,
): Promise<void> {
  // `pg_advisory_xact_lock` returns `void`; cast it to text so the row decodes
  // as an ordinary nullable-text column.
  const plan = tx.raw
    .sql`SELECT pg_advisory_xact_lock(hashtextextended(${clerkUserId}, 0))::text AS locked`
    .returnsRow({ locked: { codecId: "pg/text@1", nullable: true } })
    .build();
  await tx.query(plan);
}
