import "server-only";
import { Delivery } from "./event";
import { lockRecipient, type Transaction } from "./lock";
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

/**
 * The queryable surface shared by the client and a transaction: both expose the
 * same `orm` member. A tombstone lookup needs nothing else, so one definition
 * serves the transaction-scoped and the standalone form.
 */
type TombstoneQueryable = { readonly orm: typeof db.orm };

/**
 * Looks up the tombstone for an identity within the caller's transaction. A
 * single row is all this module ever needs; the tombstone carries no content.
 */
async function findTombstone(
  queryable: TombstoneQueryable,
  clerkUserId: string,
): Promise<{ id: string } | null> {
  return queryable.orm.public.RecipientTombstone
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
  return (await findTombstone(db, clerkUserId)) !== null;
}

/**
 * The transaction-scoped form of {@link isRecipientDeleted}: the same tombstone
 * check, run inside the caller's transaction so it sees that transaction's
 * snapshot. Redrive uses this — it runs under the per-Recipient advisory lock
 * and must make the tombstone check and its reopen atomic, so it cannot use a
 * separate connection. This is the single definition of "is this identity
 * deleted"; both forms delegate to `findTombstone`.
 *
 * `clerkUserId` must be a verified Clerk user ID (see the module contract).
 */
export async function isRecipientDeletedWithin(
  tx: Transaction,
  clerkUserId: string,
): Promise<boolean> {
  return (await findTombstone(tx, clerkUserId)) !== null;
}

/**
 * Applies a verified Clerk deletion: removes the Recipient's active Inbox and
 * registry row, records their pending/delivered Delivery work as terminal
 * `invalid_recipient`, and retains a minimal tombstone so delayed or retried
 * work cannot recreate them.
 *
 * Idempotent and safe to retry: a repeated deletion leaves the tombstone as it
 * was and finds nothing left to change. It touches only this Recipient, so
 * other Recipients' event work is unaffected. Returns `true` when this call
 * created the tombstone (a first deletion) and `false` when it already existed.
 *
 * The event-level outbox record is shared by every Recipient, so it is left
 * untouched here; settlement discards its content once no redrivable delivery
 * remains. Encrypted backups may retain copies until the platform's documented
 * backup-retention period expires, which this removes nothing from.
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
 * Removes the Recipient-specific active data: their Notifications and their
 * Recipient row.
 *
 * Their `EventRecipientDelivery` rows are not deleted. They are recorded as
 * terminal `invalid_recipient` instead, matching what the delivery path does
 * when it reaches a Recipient that is already gone. Deleting them would let an
 * event whose only Recipient was just deleted settle as "complete" with no
 * durable Notification and no recorded failure; a terminal row keeps the
 * failure visible to operators and satisfying to the completion rule. The rows
 * carry no content.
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
    .update({
      status: Delivery.terminal,
      lastErrorCode: "invalid_recipient",
    });
  await tx.orm.public.Recipient.where({ id: clerkUserId }).deleteAll();
}
