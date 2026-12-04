import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getInbox,
  markNotificationRead,
  markNotificationUnread,
} from "../../src/notifications/inbox";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { seedNotifications } from "../helpers/seed";

const owner = "user_test_ticket03_readstate_20261202";
const stranger = "user_test_ticket03_readstate_stranger_20261202";
const eventIdPrefix = "evt_test_ticket03_readstate_20261202";

const readAt = new Date("2026-12-02T09:00:00.000Z");

beforeAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix],
    recipientIds: [owner, stranger],
  });
  await seedNotifications({
    recipientId: owner,
    count: 3,
    eventIdPrefix,
    createdAt: new Date("2026-12-02T08:00:00.000Z"),
  });
  await seedNotifications({
    recipientId: stranger,
    count: 1,
    eventIdPrefix: `${eventIdPrefix}_stranger`,
    createdAt: new Date("2026-12-02T08:00:00.000Z"),
  });
});

afterAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix, `${eventIdPrefix}_stranger`],
    recipientIds: [owner, stranger],
  });
});

async function unreadIds(clerkUserId: string): Promise<number[]> {
  const { notifications } = await getInbox(clerkUserId, { filter: "unread" });
  return notifications.map((notification) => notification.id);
}

describe("explicit read-state changes", () => {
  it("marks one Notification read, and only that one", async () => {
    const [target] = await unreadIds(owner);

    const result = await markNotificationRead(owner, target!, true, {
      now: () => readAt,
    });
    expect(result).toEqual({ changed: true });

    const { notifications, unreadCount } = await getInbox(owner, {});
    const changed = notifications.find((n) => n.id === target);
    expect(changed?.readAt).toBe(readAt.toISOString());
    expect(unreadCount).toBe(2);
  });

  it("marks a Notification unread again", async () => {
    const [target] = await unreadIds(owner);

    await markNotificationRead(owner, target!, false);
    const { notifications } = await getInbox(owner, {});
    expect(notifications.find((n) => n.id === target)?.readAt).toBeNull();
  });

  it("does not change read state when a Notification is opened or rendered", async () => {
    const before = await getInbox(owner, { filter: "unread" });

    // Reading pages is the "opening" path; nothing in it mutates.
    await getInbox(owner, {});
    await getInbox(owner, { cursor: (await getInbox(owner, {})).nextCursor ?? undefined });

    const after = await getInbox(owner, { filter: "unread" });
    expect(after.unreadCount).toBe(before.unreadCount);
  });

  it("refuses to change another Recipient's Notification", async () => {
    const [strangerNotification] = await unreadIds(stranger);
    expect(strangerNotification).toBeDefined();

    const result = await markNotificationRead(
      owner,
      strangerNotification!,
      true,
    );

    expect(result).toEqual({ changed: false });
    // The stranger's Inbox is untouched.
    expect(await unreadIds(stranger)).toEqual([strangerNotification]);
  });

  it("reports no change for a Notification that does not exist", async () => {
    expect(await markNotificationUnread(owner, 2_000_000_000)).toEqual({
      changed: false,
    });
  });

  it("keeps an explicit unread change when it lands after a read change", async () => {
    const [target] = await unreadIds(owner);

    await markNotificationRead(owner, target!, true);
    await markNotificationUnread(owner, target!);

    const { notifications } = await getInbox(owner, {});
    expect(notifications.find((n) => n.id === target)?.readAt).toBeNull();
  });

  it("settles the latest committed change when two sessions race", async () => {
    // Two sessions with different clocks issue conflicting explicit changes at
    // the same time. Whichever commits last is the outcome, so the final state
    // must be one of the two values actually written — never a third, and
    // never an error. `readAt` is stamped with the cutoff, so the winning
    // timestamp identifies which write landed last.
    const [target] = await unreadIds(owner);
    const early = new Date("2026-12-02T09:00:00.000Z");
    const late = new Date("2026-12-02T10:00:00.000Z");

    // Issued together so they overlap in the pool; the unconditional update
    // means the row converges on whichever transaction commits last.
    await Promise.all([
      markNotificationRead(owner, target!, true, { now: () => early }),
      markNotificationRead(owner, target!, true, { now: () => late }),
      markNotificationUnread(owner, target!),
    ]);

    const { notifications } = await getInbox(owner, {});
    const settled = notifications.find((n) => n.id === target)?.readAt;

    // Valid outcomes: read at either timestamp, or unread. Any other stamp
    // would mean a write was lost or merged incorrectly.
    expect([early.toISOString(), late.toISOString(), null]).toContain(settled);
  });
});
