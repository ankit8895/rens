import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getInbox } from "../../src/notifications/inbox";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { seedNotifications } from "../helpers/seed";

const recipient = "user_test_ticket03_pagination_20261202";
const otherRecipient = "user_test_ticket03_pagination_other_20261202";
const eventIdPrefix = "evt_test_ticket03_pagination_20261202";
const otherEventIdPrefix = "evt_test_ticket03_pagination_other_20261202";

beforeAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix, otherEventIdPrefix],
    recipientIds: [recipient, otherRecipient],
  });
  // 25 Notifications for the Recipient under test, all at the same instant so
  // ordering has to fall back to the stable tie-breaker.
  await seedNotifications({
    recipientId: recipient,
    count: 25,
    eventIdPrefix,
    createdAt: new Date("2026-12-02T08:00:00.000Z"),
  });
  // A different Recipient's Notification must never appear in this Inbox.
  await seedNotifications({
    recipientId: otherRecipient,
    count: 3,
    eventIdPrefix: otherEventIdPrefix,
    createdAt: new Date("2026-12-02T09:00:00.000Z"),
  });
});

afterAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix, otherEventIdPrefix],
    recipientIds: [recipient, otherRecipient],
  });
});

describe("Inbox newest-first browsing", () => {
  it("returns the first page of 20 with no overlap into the next page", async () => {
    const first = await getInbox(recipient, {});
    const second = await getInbox(recipient, { cursor: first.nextCursor! });

    expect(first.notifications).toHaveLength(20);
    expect(second.notifications).toHaveLength(5);

    const firstIds = first.notifications.map((notification) => notification.id);
    const secondIds = second.notifications.map((notification) => notification.id);

    // No gaps, no repeats, and both pages come from the same Inbox.
    expect(new Set([...firstIds, ...secondIds]).size).toBe(25);
    expect(first.nextCursor).not.toBeNull();
    expect(second.nextCursor).toBeNull();
  });

  it("orders newest-first with a deterministic tie-breaker when timestamps are equal", async () => {
    const { notifications } = await getInbox(recipient, {});

    // Every seed row shares one timestamp, so only the tie-breaker decides.
    // Seeding created them in ascending ID order, so newest-first means IDs
    // strictly descend. This holds independently of re-querying, only if the
    // tie-breaker is `id DESC`.
    const ids = notifications.map((n) => n.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("orders a newer Notification ahead of an older one", async () => {
    const freshEventIdPrefix = `${eventIdPrefix}_fresh`;
    await cleanupNotificationTestData({
      eventIdPrefixes: [freshEventIdPrefix],
    });
    await seedNotifications({
      recipientId: recipient,
      count: 1,
      eventIdPrefix: freshEventIdPrefix,
      createdAt: new Date("2026-12-02T10:00:00.000Z"),
    });

    const { notifications } = await getInbox(recipient, {});
    expect(notifications[0]?.eventId).toBe(`${freshEventIdPrefix}_0`);

    await cleanupNotificationTestData({
      eventIdPrefixes: [freshEventIdPrefix],
    });
  });
});
