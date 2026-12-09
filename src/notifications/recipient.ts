import "server-only";
import type { PostgresTransactionContext } from "@prisma/orm-postgres/runtime";
import type { Contract } from "../prisma/contract.d.js";
import { db } from "../prisma/db";

/*
 * Module contract: every `clerkUserId` this module accepts must come from a
 * verified server-side source — a verified `auth()` session, or a Clerk
 * lifecycle webhook whose signature has been verified — never from a
 * client-supplied identity. The module performs no authorization of its own.
 */

function requireUserId(clerkUserId: string): void {
  if (!clerkUserId.trim()) {
    throw new Error("A Clerk user ID is required.");
  }
}

type Transaction = PostgresTransactionContext<Contract>;

/**
 * Looks up the tombstone for an identity within the caller's transaction. A
 * single row is all this module ever needs; the tombstone carries no content.
 */
async function findTombstone(
  tx: Transaction,
  clerkUserId: string,
): Promise<{ id: string } | null> {
  return tx.orm.public.RecipientTombstone
    .select("id")
    .first({ id: clerkUserId });
}

/**
 * Registers a Recipient, making them eligible to receive Notifications.
 *
 * Idempotent: a repeated registration is a no-op. It is also safe to receive
 * lifecycle events out of order, but a tombstoned identity is never registered
 * again — that is what stops a delayed `user.created` or a session sync from
 * resurrecting a deleted Inbox.
 *
 * Returns `false` when the identity is tombstoned and was therefore not
 * registered, and `true` otherwise (including when it was already registered).
 */
export async function registerRecipient(clerkUserId: string): Promise<boolean> {
  requireUserId(clerkUserId);

  return db.transaction(async (tx) => {
    await lockRecipient(tx, clerkUserId);

    if ((await findTombstone(tx, clerkUserId)) !== null) return false;

    await tx.orm.public.Recipient.upsert({
      create: { id: clerkUserId },
      update: {},
    });
    return true;
  });
}

/** `clerkUserId` must be a verified Clerk user ID (see the module contract). */
export async function isRecipientRegistered(
  clerkUserId: string,
): Promise<boolean> {
  const recipient = await db.orm.public.Recipient.select("id")
    .where({ id: clerkUserId })
    .first();

  return recipient !== null;
}

/**
 * Whether the Clerk user ID names a deleted account that must not have an
 * Inbox. The tombstone is retained indefinitely and carries no content.
 *
 * `clerkUserId` must be a verified Clerk user ID (see the module contract).
 */
export async function isRecipientDeleted(clerkUserId: string): Promise<boolean> {
  const tombstone = await db.orm.public.RecipientTombstone
    .select("id")
    .first({ id: clerkUserId });

  return tombstone !== null;
}

/**
 * Applies a verified Clerk deletion: removes the Recipient's active Inbox,
 * their recipient-specific pending/delivery work, and the registry row, and
 * retains a minimal tombstone so delayed or retried work cannot recreate them.
 *
 * Idempotent and safe to retry: a repeated deletion leaves the tombstone as it
 * was and finds nothing left to remove. It touches only this Recipient, so
 * other Recipients' event work is unaffected. Returns `true` when this call
 * created the tombstone (a first deletion) and `false` when it already existed.
 *
 * The event-level outbox record is shared by every Recipient, so it is left
 * untouched; a settled event whose content was already discarded keeps its
 * keyed digest. Encrypted backups may retain copies until the platform's
 * documented backup-retention period expires, which this removes nothing from.
 *
 * `clerkUserId` must be a verified Clerk user ID (see the module contract).
 */
export async function deleteRecipient(clerkUserId: string): Promise<boolean> {
  requireUserId(clerkUserId);

  return db.transaction(async (tx) => {
    await lockRecipient(tx, clerkUserId);

    if ((await findTombstone(tx, clerkUserId)) !== null) {
      // Already deleted. Clean up anything a racing write may have added, but
      // do not report a second first-deletion to an operator.
      await purgeRecipientData(tx, clerkUserId);
      return false;
    }

    await tx.orm.public.RecipientTombstone.create({ id: clerkUserId });
    await purgeRecipientData(tx, clerkUserId);
    return true;
  });
}

/**
 * Serializes registration and deletion for one Recipient within the calling
 * transaction. Without it, a registration that checked the tombstone before a
 * concurrent deletion purged the Recipient could upsert the row afterwards and
 * resurrect the Inbox. The lock is keyed on the identity and released when the
 * transaction ends, so it orders the two writers without serializing unrelated
 * Recipients. (A transaction-scoped advisory lock: `pg_advisory_xact_lock`.)
 */
async function lockRecipient(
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

/**
 * Removes the Recipient-specific active data: their Notifications, their
 * Delivery rows (pending, delivered, or terminal), and the Recipient row
 * itself. Deliveries belong to a shared event, but each row is scoped to one
 * Recipient, so deleting them does not disturb the event or any other
 * Recipient's work.
 */
async function purgeRecipientData(
  tx: Transaction,
  clerkUserId: string,
): Promise<void> {
  await tx.orm.public.Notification
    .where({ recipientId: clerkUserId })
    .deleteAll();
  await tx.orm.public.EventRecipientDelivery
    .where({ recipientId: clerkUserId })
    .deleteAll();
  await tx.orm.public.Recipient.where({ id: clerkUserId }).deleteAll();
}
