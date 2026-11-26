import "server-only";
import { db } from "../prisma/db";

export async function registerRecipient(clerkUserId: string): Promise<void> {
  if (!clerkUserId.trim()) {
    throw new Error("A Clerk user ID is required.");
  }

  await db.orm.public.Recipient.upsert({
    create: { id: clerkUserId },
    update: {},
  });
}

export async function isRecipientRegistered(
  clerkUserId: string,
): Promise<boolean> {
  const recipient = await db.orm.public.Recipient
    .select("id")
    .where({ id: clerkUserId })
    .first();

  return recipient !== null;
}
