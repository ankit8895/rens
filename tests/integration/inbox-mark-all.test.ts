import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  getInbox,
  markAllNotificationsRead,
} from "../../src/notifications/inbox";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { seedNotifications } from "../helpers/seed";

const recipient = "user_test_ticket03_markall_20261202";
const stranger = "user_test_ticket03_markall_stranger_20261202";
const eventIdPrefix = "evt_test_ticket03_markall_20261202";

const createdAt = new Date("2026-12-02T09:00:00.000Z");
const cutoff = new Date("2026-12-02T09:30:00.000Z");

beforeAll(async () => {
  await cleanupNotificationTestData({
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
  await cleanupNotificationTestData({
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
    await cleanupNotificationTestData({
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

    await cleanupNotificationTestData({
      eventIdPrefixes: [edgePrefix],
      recipientIds: [atCutoff],
    });
  });

  it("does not touch another Recipient's Notifications", async () => {
    expect((await getInbox(stranger, {})).unreadCount).toBe(2);
  });

  it("takes the default cutoff from the same clock that stamps createdAt", async () => {
    // `Notification.createdAt` is written by the application clock (Prisma's
    // client-side `@onCreate(now())` generator), so the mark-all cutoff must be
    // read from that same clock — a database-clock cutoff would be compared
    // against application-clock timestamps.
    const clockRecipient = "user_test_ticket03_markall_clock_20261202";
    const clockPrefix = `${eventIdPrefix}_clock`;
    await cleanupNotificationTestData({
      eventIdPrefixes: [clockPrefix],
      recipientIds: [clockRecipient],
    });

    // Pin the application clock. A row created a minute "before" it must be
    // cleared; a row created a minute "after" it must survive. If the default
    // cutoff came from the database clock, the pinned app clock would not be
    // consulted and the cutoff would be a real (later) instant instead.
    const pinnedNow = new Date("2026-12-05T12:00:00.000Z");
    await seedNotifications({
      recipientId: clockRecipient,
      count: 2,
      eventIdPrefix: `${clockPrefix}_before`,
      createdAt: new Date(pinnedNow.getTime() - 60_000),
    });
    await seedNotifications({
      recipientId: clockRecipient,
      count: 1,
      eventIdPrefix: `${clockPrefix}_after`,
      createdAt: new Date(pinnedNow.getTime() + 60_000),
    });

    // Fake only `Date`, so `new Date()` — the default cutoff — reads the pin.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(pinnedNow);
    try {
      // No `now` override: exercise the real default.
      const result = await markAllNotificationsRead(clockRecipient);
      expect(result).toEqual({ changed: 2 });
    } finally {
      vi.useRealTimers();
    }

    expect((await getInbox(clockRecipient, {})).unreadCount).toBe(1);
    const { notifications } = await getInbox(clockRecipient, {
      filter: "unread",
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]!.createdAt).toBe(
      new Date(pinnedNow.getTime() + 60_000).toISOString(),
    );

    await cleanupNotificationTestData({
      eventIdPrefixes: [clockPrefix],
      recipientIds: [clockRecipient],
    });
  });
});
