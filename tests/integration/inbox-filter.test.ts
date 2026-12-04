import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getInbox } from "../../src/notifications/inbox";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { seedNotifications } from "../helpers/seed";

const recipient = "user_test_ticket03_filter_20261202";
const eventIdPrefix = "evt_test_ticket03_filter_20261202";

beforeAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix],
    recipientIds: [recipient],
  });
  // 35 Notifications, indexes 0-34 oldest-first. Indexes 0-4 (oldest) and
  // 30-34 (newest) are read, leaving 25 unread in the middle. So the unfiltered
  // first page (newest 20, indexes 15-34) holds only 15 unread: filtering
  // first must yield a full page of 20, which paginating first cannot.
  // A page-scoped unread count would report 15 or 20, never the true 25.
  await seedNotifications({
    recipientId: recipient,
    count: 35,
    eventIdPrefix,
    createdAt: new Date("2026-12-02T08:00:00.000Z"),
    readIndexes: [...range(0, 4), ...range(30, 34)],
  });
});

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, offset) => from + offset);
}

afterAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix],
    recipientIds: [recipient],
  });
});

async function everyNotificationId(clerkUserId: string): Promise<number[]> {
  const ids: number[] = [];
  let cursor: string | undefined;
  do {
    const page = await getInbox(clerkUserId, { cursor });
    ids.push(...page.notifications.map((n) => n.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return ids;
}

describe("unread filtering and the global unread count", () => {
  it("counts every unread Notification across the whole Inbox", async () => {
    // 25 unread; page-scoped counting would report 15 (page 1) or 20 (page).
    const { unreadCount } = await getInbox(recipient, {});
    expect(unreadCount).toBe(25);
  });

  it("applies the unread filter before pagination", async () => {
    const first = await getInbox(recipient, { filter: "unread" });

    // Filtering first yields a full page of 20 unread. Taking the newest 20
    // rows of the mixed Inbox and then filtering would leave only 15.
    expect(first.notifications).toHaveLength(20);
    for (const notification of first.notifications) {
      expect(notification.readAt).toBeNull();
    }
    expect(first.nextCursor).not.toBeNull();
  });

  it("returns every remaining unread Notification on the next page", async () => {
    const first = await getInbox(recipient, { filter: "unread" });
    const second = await getInbox(recipient, {
      filter: "unread",
      cursor: first.nextCursor!,
    });

    expect(second.notifications).toHaveLength(5);
    for (const notification of second.notifications) {
      expect(notification.readAt).toBeNull();
    }
    expect(second.nextCursor).toBeNull();
  });

  it("returns every read and unread Notification under the all filter", async () => {
    expect(await everyNotificationId(recipient)).toHaveLength(35);
  });

  it("keeps the unread count independent of the page or filter", async () => {
    const all = await getInbox(recipient, {});
    const unread = await getInbox(recipient, { filter: "unread" });

    expect(all.unreadCount).toBe(25);
    expect(unread.unreadCount).toBe(25);
  });
});
