import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getUnreadCount } from "../../src/notifications/inbox";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { seedNotifications } from "../helpers/seed";

const recipient = "user_test_ticket03_count_20261202";
const eventIdPrefix = "evt_test_ticket03_count_20261202";

beforeAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix],
    recipientIds: [recipient],
  });
  await seedNotifications({
    recipientId: recipient,
    count: 4,
    eventIdPrefix,
    createdAt: new Date("2026-11-01T08:00:00.000Z"),
    readOldest: 1,
  });
});

afterAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix],
    recipientIds: [recipient],
  });
});

describe("global unread count", () => {
  it("counts only unread Notifications for the Recipient", async () => {
    expect(await getUnreadCount(recipient)).toBe(3);
  });

  it("is zero for an identity with no Inbox", async () => {
    expect(await getUnreadCount("user_test_ticket03_count_nobody")).toBe(0);
  });
});
