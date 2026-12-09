import "server-only";
import { db } from "../prisma/db";

/*
 * Module contract: every `clerkUserId` this module accepts must come from a
 * verified server-side `auth()` session, never from a client-supplied identity.
 * The module performs no authorization of its own.
 */

export async function registerRecipient(clerkUserId: string): Promise<void> {
  if (!clerkUserId.trim()) {
    throw new Error("A Clerk user ID is required.");
  }

  await db.orm.public.Recipient.upsert({
    create: { id: clerkUserId },
    update: {},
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
