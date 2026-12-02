import "server-only";
import { and, or } from "@prisma/orm-postgres/orm-client";
import { db } from "../prisma/db";
import type { InboxNotification } from "./event";

/** The first page size the Inbox shows. */
export const INBOX_PAGE_SIZE = 20;

/** Which Notifications the Inbox shows: everything, or only unread ones. */
export type InboxFilter = "all" | "unread";

export type InboxPageResult = {
  notifications: InboxNotification[];
  /** Unread Notifications across the whole Inbox, not just this page or filter. */
  unreadCount: number;
  /** Opaque cursor for the next page, or `null` when this is the last page. */
  nextCursor: string | null;
};

export type InboxQuery = {
  filter?: InboxFilter;
  /** A `nextCursor` from a previous page. An invalid cursor starts from the top. */
  cursor?: string;
};

type InboxCursor = { createdAt: Date; id: number };

/**
 * A cursor is the creation instant and row ID of the last Notification on a
 * page. Both are needed: timestamps tie, and the ID is the stable tie-breaker
 * that keeps pagination from skipping or repeating rows.
 */
function encodeCursor({ createdAt, id }: InboxCursor): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, "utf8").toString(
    "base64url",
  );
}

function decodeCursor(cursor: string): InboxCursor | null {
  const raw = Buffer.from(cursor, "base64url").toString("utf8");
  const separator = raw.lastIndexOf("|");
  if (separator === -1) return null;

  const createdAt = new Date(raw.slice(0, separator));
  const idText = raw.slice(separator + 1);
  if (Number.isNaN(createdAt.getTime()) || !/^\d+$/.test(idText)) return null;

  return { createdAt, id: Number.parseInt(idText, 10) };
}

function toInboxNotification(row: {
  id: number;
  eventId: string;
  title: string;
  message: string;
  destination: string | null;
  createdAt: Date;
  readAt: Date | null;
}): InboxNotification {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt === null ? null : row.readAt.toISOString(),
  };
}

/**
 * Returns one page of a Recipient's Inbox, newest-first. The `clerkUserId`
 * must come from a verified server session; this function performs no
 * authorization of its own.
 *
 * Ordering is `createdAt DESC, id DESC`, so a page boundary is a
 * `(createdAt, id)` pair and ties at one instant still paginate without gaps.
 * The unread filter applies before the page is taken, and the unread count
 * always covers the whole Inbox.
 */
export async function getInbox(
  clerkUserId: string,
  { filter = "all", cursor }: InboxQuery = {},
): Promise<InboxPageResult> {
  const decoded = cursor === undefined ? null : decodeCursor(cursor);

  let notifications = db.orm.public.Notification.select(
    "id",
    "eventId",
    "title",
    "message",
    "destination",
    "createdAt",
    "readAt",
  ).where({ recipientId: clerkUserId });

  if (filter === "unread") {
    notifications = notifications.where((row) => row.readAt.isNull());
  }

  if (decoded !== null) {
    const boundary = decoded;
    notifications = notifications.where((row) =>
      or(
        row.createdAt.lt(boundary.createdAt),
        and(
          row.createdAt.eq(boundary.createdAt),
          row.id.lt(boundary.id),
        ),
      ),
    );
  }

  // One row beyond the page tells us whether another page exists.
  const rows = await notifications
    .orderBy([(row) => row.createdAt.desc(), (row) => row.id.desc()])
    .limit(INBOX_PAGE_SIZE + 1)
    .all();

  const page = rows.slice(0, INBOX_PAGE_SIZE);
  const last = page.at(-1);
  const nextCursor =
    rows.length > INBOX_PAGE_SIZE && last !== undefined
      ? encodeCursor(last)
      : null;

  return {
    notifications: page.map(toInboxNotification),
    unreadCount: await getUnreadCount(clerkUserId),
    nextCursor,
  };
}

/** Counts every unread Notification in a Recipient's Inbox. */
export async function getUnreadCount(clerkUserId: string): Promise<number> {
  const { unread } = await db.orm.public.Notification
    .where((row) => row.readAt.isNull())
    .where({ recipientId: clerkUserId })
    .aggregate((aggregate) => ({ unread: aggregate.count() }));

  return unread;
}

/**
 * The whole Inbox for a Recipient, newest-first and unpaginated. Kept for
 * callers that need the complete list; the Inbox page uses `getInbox`.
 */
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
    "readAt",
  )
    .where({ recipientId: clerkUserId })
    .orderBy([(row) => row.createdAt.desc(), (row) => row.id.desc()])
    .all();

  return rows.map(toInboxNotification);
}

export type ReadStateChange = { changed: boolean };

export type ReadStateOptions = {
  /** Clock stamped into `readAt`. Defaults to the wall clock. */
  now?: () => Date;
};

/**
 * Explicitly sets one Notification's read state for the Recipient who owns it.
 * A Notification belonging to another Recipient is left untouched and reports
 * `changed: false`, so the client-supplied ID cannot reach across Inboxes.
 *
 * The write is unconditional per transition, so the latest committed change
 * wins when two sessions race. A no-op transition (already read, or already
 * unread) still reports `changed: true`: the requested state holds.
 */
export async function markNotificationRead(
  clerkUserId: string,
  notificationId: number,
  read: boolean,
  { now = () => new Date() }: ReadStateOptions = {},
): Promise<ReadStateChange> {
  const updated = await db.orm.public.Notification.where({
    id: notificationId,
    recipientId: clerkUserId,
  }).update({ readAt: read ? now() : null });

  return { changed: updated !== null };
}

/** Marks one Notification unread again for the Recipient who owns it. */
export async function markNotificationUnread(
  clerkUserId: string,
  notificationId: number,
): Promise<ReadStateChange> {
  return markNotificationRead(clerkUserId, notificationId, false);
}

export type MarkAllResult = { changed: number };

/**
 * Marks every Notification in a Recipient's Inbox read as of a server-side
 * cutoff. A Notification created at or before the cutoff is "existing at" it
 * and is included; anything created after stays unread, so activity that
 * arrives while the user is clearing their backlog is not accidentally
 * cleared. The cutoff is read from the server clock, never from the client.
 */
export async function markAllNotificationsRead(
  clerkUserId: string,
  { now = () => new Date() }: ReadStateOptions = {},
): Promise<MarkAllResult> {
  const cutoff = now();

  const changed = await db.orm.public.Notification.where({
    recipientId: clerkUserId,
  })
    .where((row) => row.readAt.isNull())
    .where((row) => row.createdAt.lte(cutoff))
    .updateAndCount({ readAt: cutoff });

  return { changed };
}
