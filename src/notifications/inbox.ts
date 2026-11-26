import "server-only";
import { db } from "../prisma/db";
import type { InboxNotification } from "./event";

export type { InboxNotification } from "./event";

export async function registerRecipient(clerkUserId: string): Promise<void> {
  if (!clerkUserId.trim()) {
    throw new Error("A Clerk user ID is required.");
  }

  await db.orm.public.Recipient.upsert({
    create: { id: clerkUserId },
    update: {},
  });
}

export async function getInboxForRecipient(
  clerkUserId: string,
): Promise<InboxNotification[]> {
  const rows = await db.orm.public.Notification
    .select("id", "eventId", "title", "message", "destination", "createdAt")
    .where({ recipientId: clerkUserId })
    .orderBy((notification) => notification.createdAt.desc())
    .all();

  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
}
