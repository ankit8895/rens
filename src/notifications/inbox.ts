import "server-only";
import { db } from "../prisma/db";
import type { InboxNotification } from "./event";
import { publishInboxChange } from "./live/broker";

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

/** The largest value the `Notification.id` int4 column can hold. */
const INT4_MAX = 2_147_483_647;

/**
 * Parses a Notification ID that may arrive from a user-editable source (a
 * cursor or a form field). An ID outside the int4 range cannot name a row, so
 * it is rejected here rather than bound to the column and failing at the
 * database. Both the cursor and the Server Actions parse through this, so the
 * bound is stated once.
 */
export function parseNotificationId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;

  const id = Number.parseInt(raw, 10);
  return Number.isSafeInteger(id) && id <= INT4_MAX ? id : null;
}

function decodeCursor(cursor: string): InboxCursor | null {
  const raw = Buffer.from(cursor, "base64url").toString("utf8");
  const separator = raw.lastIndexOf("|");
  if (separator === -1) return null;

  const createdAt = new Date(raw.slice(0, separator));
  if (Number.isNaN(createdAt.getTime())) return null;

  const id = parseNotificationId(raw.slice(separator + 1));
  if (id === null) return null;

  return { createdAt, id };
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
 * The Recipient's Notifications in Inbox order: newest-first by
 * `(createdAt DESC, id DESC)`, so a page boundary is a `(createdAt, id)` pair
 * and ties at one instant still paginate without gaps. Callers narrow it
 * further (filter, cursor) before taking a page.
 */
function inboxRowsFor(clerkUserId: string) {
  return db.orm.public.Notification.select(
    "id",
    "eventId",
    "title",
    "message",
    "destination",
    "createdAt",
    "readAt",
  )
    .where({ recipientId: clerkUserId })
    .orderBy([(row) => row.createdAt.desc(), (row) => row.id.desc()]);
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
 *
 * The cursor is applied with the ORM's `.cursor()`, not a hand-written keyset
 * predicate: both ordering columns are plain columns, so `.cursor()` serves the
 * same purpose and does not need a cast or a re-stated inequality. (See the
 * checklist in `.claude/skills/prisma-8/references/queries-postgres.md`.)
 */
export async function getInbox(
  clerkUserId: string,
  { filter = "all", cursor }: InboxQuery = {},
): Promise<InboxPageResult> {
  const decoded = cursor === undefined ? null : decodeCursor(cursor);

  let notifications = inboxRowsFor(clerkUserId);

  if (filter === "unread") {
    notifications = notifications.where((row) => row.readAt.isNull());
  }

  if (decoded !== null) {
    notifications = notifications.cursor(decoded);
  }

  // One row beyond the page tells us whether another page exists.
  const rows = await notifications.limit(INBOX_PAGE_SIZE + 1).all();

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
  const { unread } = await db.orm.public.Notification.where((row) =>
    row.readAt.isNull(),
  )
    .where({ recipientId: clerkUserId })
    .aggregate((aggregate) => ({ unread: aggregate.count() }));

  return unread;
}

export type ReadStateChange = { changed: boolean };

export type ReadStateOptions = {
  /**
   * Resolves the clock stamped into `readAt` and used as the mark-all cutoff.
   * Defaults to the application clock, which is the clock that stamps
   * `Notification.createdAt`.
   */
  now?: () => Date | Promise<Date>;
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
  const stamp = await now();
  const updated = await db.orm.public.Notification.where({
    id: notificationId,
    recipientId: clerkUserId,
  }).update({ readAt: read ? stamp : null });

  if (updated !== null) {
    await publishInboxChange(clerkUserId, "read-state");
  }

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
 * cleared.
 *
 * `Notification.createdAt` is stamped by the application clock — the contract's
 * `@onCreate(now())` is Prisma's client-side generator, not the column default
 * — so the cutoff must be read from that same clock. A database-clock cutoff
 * would compare one server's clock against another's, letting drift either
 * skip an existing Notification or sweep in a later arrival. The cutoff is
 * never taken from the client.
 */
export async function markAllNotificationsRead(
  clerkUserId: string,
  { now = () => new Date() }: ReadStateOptions = {},
): Promise<MarkAllResult> {
  const cutoff = await now();

  const changed = await db.orm.public.Notification.where({
    recipientId: clerkUserId,
  })
    .where((row) => row.readAt.isNull())
    .where((row) => row.createdAt.lte(cutoff))
    .updateAndCount({ readAt: cutoff });

  if (changed > 0) {
    await publishInboxChange(clerkUserId, "read-state");
  }

  return { changed };
}
