import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getInbox,
  markAllNotificationsRead,
} from "../../src/notifications/inbox";
import { cleanupSeededNotifications } from "../helpers/cleanup";
import { seedNotifications } from "../helpers/seed";

const recipient = "user_test_ticket03_markall_20261202";
const stranger = "user_test_ticket03_markall_stranger_20261202";
const eventIdPrefix = "evt_test_ticket03_markall_20261202";

const createdAt = new Date("2026-12-02T09:00:00.000Z");
const cutoff = new Date("2026-12-02T09:30:00.000Z");

beforeAll(async () => {
  await cleanupSeededNotifications({
    eventIdPrefixes: [eventIdPrefix, `${eventIdPrefix}_stranger`],
    recipientIds: [recipient, stranger],
  });
  await seedNotifications({
    recipientId: recipient,
    count: 4,
    eventIdPrefix,
    createdAt,
  });
  await seedNotifications({
    recipientId: stranger,
    count: 2,
    eventIdPrefix: `${eventIdPrefix}_stranger`,
    createdAt,
  });
});

afterAll(async () => {
  await cleanupSeededNotifications({
    eventIdPrefixes: [eventIdPrefix, `${eventIdPrefix}_stranger`],
    recipientIds: [recipient, stranger],
  });
});

describe("mark all as read with a server-side cutoff", () => {
  it("marks every Notification that exists at the cutoff read", async () => {
    const result = await markAllNotificationsRead(recipient, {
      now: () => cutoff,
    });

    expect(result).toEqual({ changed: 4 });
    expect((await getInbox(recipient, {})).unreadCount).toBe(0);
  });

  it("leaves Notifications created after the cutoff unread", async () => {
    // A later Notification arrives after the cutoff was taken.
    await seedNotifications({
      recipientId: recipient,
      count: 1,
      eventIdPrefix: `${eventIdPrefix}_later`,
      createdAt: new Date("2026-12-02T10:00:00.000Z"),
    });

    expect((await getInbox(recipient, {})).unreadCount).toBe(1);

    // Repeating the same mark-all (same cutoff) must not clear the new arrival.
    await markAllNotificationsRead(recipient, { now: () => cutoff });
    expect((await getInbox(recipient, {})).unreadCount).toBe(1);
  });

  it("includes a Notification created exactly at the cutoff", async () => {
    const atCutoff = "user_test_ticket03_markall_edge_20261202";
    const edgePrefix = `${eventIdPrefix}_edge`;
    await cleanupSeededNotifications({
      eventIdPrefixes: [edgePrefix],
      recipientIds: [atCutoff],
    });
    await seedNotifications({
      recipientId: atCutoff,
      count: 2,
      eventIdPrefix: edgePrefix,
      createdAt: cutoff,
    });

    const result = await markAllNotificationsRead(atCutoff, {
      now: () => cutoff,
    });

    expect(result).toEqual({ changed: 2 });
    expect((await getInbox(atCutoff, {})).unreadCount).toBe(0);

    await cleanupSeededNotifications({
      eventIdPrefixes: [edgePrefix],
      recipientIds: [atCutoff],
    });
  });

  it("does not touch another Recipient's Notifications", async () => {
    expect((await getInbox(stranger, {})).unreadCount).toBe(2);
  });
});
