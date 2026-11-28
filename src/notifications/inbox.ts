import "server-only";
import { db } from "../prisma/db";
import type { InboxNotification } from "./event";

export async function getInboxForRecipient(
  clerkUserId: string,
): Promise<InboxNotification[]> {
  const rows = await db.orm.public.Notification.select(
    "id",
    "eventId",
    "title",
    "message",
    "destination",
    "createdAt",
  )
    .where({ recipientId: clerkUserId })
    .orderBy((notification) => notification.createdAt.desc())
    .all();

  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
}
