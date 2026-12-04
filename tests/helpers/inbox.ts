import type { InboxNotification } from "../../src/notifications/event";
import { getInbox } from "../../src/notifications/inbox";

/**
 * Reads a Recipient's whole Inbox by paging `getInbox` until it reports no
 * next page. Use this where a test needs every Notification, not just the
 * first page the Inbox page shows.
 */
export async function readWholeInbox(
  clerkUserId: string,
): Promise<InboxNotification[]> {
  const all: InboxNotification[] = [];
  let cursor: string | undefined;

  do {
    const page = await getInbox(clerkUserId, { cursor });
    all.push(...page.notifications);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);

  return all;
}
