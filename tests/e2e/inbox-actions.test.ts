import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getInbox } from "../../src/notifications/inbox";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { seedNotifications } from "../helpers/seed";

const session = vi.hoisted(() => ({
  userId: null as string | null,
  redirectToSignIn: vi.fn(() => {
    throw new Error("NEXT_REDIRECT:/sign-in");
  }),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => session),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

import {
  ensureRecipientRegistered,
  markAllAsRead,
  markRead,
  markUnread,
} from "../../app/inbox/actions";
import {
  deleteRecipient,
  isRecipientRegistered,
} from "../../src/notifications/recipient";

const owner = "user_test_ticket03_actions_20261202";
const stranger = "user_test_ticket03_actions_stranger_20261202";
const eventIdPrefix = "evt_test_ticket03_actions_20261202";
// Dated in the past so the real-clock cutoff the action takes is after them.
const beforeCutoff = new Date("2026-11-01T08:00:00.000Z");

beforeAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix, `${eventIdPrefix}_stranger`],
    recipientIds: [owner, stranger],
  });
  // Dated before the real-clock mark-all cutoff the actions apply.
  await seedNotifications({
    recipientId: owner,
    count: 3,
    eventIdPrefix,
    createdAt: beforeCutoff,
  });
  await seedNotifications({
    recipientId: stranger,
    count: 1,
    eventIdPrefix: `${eventIdPrefix}_stranger`,
    createdAt: beforeCutoff,
  });
});

beforeEach(() => {
  session.userId = null;
  session.redirectToSignIn.mockClear();
});

afterAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix, `${eventIdPrefix}_stranger`],
    recipientIds: [owner, stranger],
  });
});

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe("Inbox read-state Server Actions", () => {
  it("does nothing when there is no verified session", async () => {
    const before = (await getInbox(owner, {})).unreadCount;

    await expect(
      markRead(form({ notificationId: "1" })),
    ).rejects.toThrow("NEXT_REDIRECT");
    await expect(markAllAsRead(form({}))).rejects.toThrow("NEXT_REDIRECT");

    expect((await getInbox(owner, {})).unreadCount).toBe(before);
    expect(session.redirectToSignIn).toHaveBeenCalledTimes(2);
  });

  it("scopes a read change to the verified session identity", async () => {
    session.userId = owner;
    const { notifications } = await getInbox(owner, {});
    const target = notifications[0]!;

    await markRead(
      form({ notificationId: String(target.id) }),
    );

    const { notifications: after } = await getInbox(owner, {});
    expect(after.find((n) => n.id === target.id)?.readAt).not.toBeNull();
  });

  it("cannot change another session's Notification through the form", async () => {
    session.userId = owner;
    const { notifications: strangerInbox } = await getInbox(stranger, {});
    const target = strangerInbox[0]!;

    await markRead(
      form({ notificationId: String(target.id) }),
    );

    expect((await getInbox(stranger, {})).unreadCount).toBe(1);
  });

  it("marks a Notification unread through the action", async () => {
    session.userId = owner;
    const { notifications } = await getInbox(owner, {});
    const target = notifications[0]!;

    await markUnread(form({ notificationId: String(target.id) }));

    const { notifications: after } = await getInbox(owner, {});
    expect(after.find((n) => n.id === target.id)?.readAt).toBeNull();
  });

  it("cannot mark another session's Notification unread through the form", async () => {
    // A self-contained Recipient, so marking its row read to set up the case
    // does not perturb the shared `stranger` later in this file.
    const otherOwner = "user_test_ticket03_actions_other_20261202";
    const otherPrefix = `${eventIdPrefix}_other`;
    await cleanupNotificationTestData({
      eventIdPrefixes: [otherPrefix],
      recipientIds: [otherOwner],
    });
    await seedNotifications({
      recipientId: otherOwner,
      count: 1,
      eventIdPrefix: otherPrefix,
      createdAt: beforeCutoff,
      readOldest: 1,
    });

    session.userId = owner;
    const { notifications: otherInbox } = await getInbox(otherOwner, {});
    const target = otherInbox[0]!;
    expect(target.readAt).not.toBeNull();

    await markUnread(form({ notificationId: String(target.id) }));

    // Owner's attempt is scoped away; the other Recipient's row stays read.
    const { notifications: otherAfter } = await getInbox(otherOwner, {});
    expect(otherAfter.find((n) => n.id === target.id)?.readAt).not.toBeNull();

    await cleanupNotificationTestData({
      eventIdPrefixes: [otherPrefix],
      recipientIds: [otherOwner],
    });
  });

  it("ignores a Notification ID the int4 column cannot hold", async () => {
    session.userId = owner;
    const before = (await getInbox(owner, {})).unreadCount;

    // A crafted form field must be a no-op, not an int4 overflow. The cursor
    // path already rejects this same ID; the action path must agree.
    await expect(
      markRead(form({ notificationId: "5000000000" })),
    ).resolves.toBeUndefined();

    expect((await getInbox(owner, {})).unreadCount).toBe(before);
  });

  it("marks the whole Inbox read for the verified identity only", async () => {
    session.userId = owner;

    await markAllAsRead(form({}));

    expect((await getInbox(owner, {})).unreadCount).toBe(0);
    expect((await getInbox(stranger, {})).unreadCount).toBe(1);
  });

  it("leaves a Notification created after the cutoff unread", async () => {
    // A self-contained Recipient: the earlier tests in this file have already
    // cleared `owner`, so reusing it here would not prove the cutoff ran.
    const cutoffOwner = "user_test_ticket03_actions_cutoff_20261202";
    const cutoffPrefix = `${eventIdPrefix}_cutoff`;
    // The action takes its cutoff from the real clock, so seed relative to now:
    // one row safely before it and one safely after it.
    const now = Date.now();
    const pastCutoff = new Date(now - 60 * 60 * 1000);
    const futureCutoff = new Date(now + 60 * 60 * 1000);

    await cleanupNotificationTestData({
      eventIdPrefixes: [cutoffPrefix],
      recipientIds: [cutoffOwner],
    });
    await seedNotifications({
      recipientId: cutoffOwner,
      count: 2,
      eventIdPrefix: `${cutoffPrefix}_past`,
      createdAt: pastCutoff,
    });
    await seedNotifications({
      recipientId: cutoffOwner,
      count: 1,
      eventIdPrefix: `${cutoffPrefix}_future`,
      createdAt: futureCutoff,
    });
    session.userId = cutoffOwner;

    expect((await getInbox(cutoffOwner, {})).unreadCount).toBe(3);

    await markAllAsRead(form({}));

    // Only the two that existed at the server-side cutoff are cleared; the
    // later arrival is still unread, so a backlog clear cannot swallow it.
    expect((await getInbox(cutoffOwner, {})).unreadCount).toBe(1);
    const { notifications } = await getInbox(cutoffOwner, { filter: "unread" });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]!.createdAt).toBe(futureCutoff.toISOString());

    await cleanupNotificationTestData({
      eventIdPrefixes: [cutoffPrefix],
      recipientIds: [cutoffOwner],
    });
  });

  it("does not let an activation resurrect a deleted identity", async () => {
    const deletedOwner = "user_test_ticket05_actions_deleted_20261209";
    await cleanupNotificationTestData({ recipientIds: [deletedOwner] });

    // Clerk reports the account deleted, retaining a tombstone.
    await deleteRecipient(deletedOwner);

    // A stale session still holds the Clerk user ID and visits the Inbox,
    // which offers the Activate Inbox action.
    session.userId = deletedOwner;
    await ensureRecipientRegistered();

    await expect(isRecipientRegistered(deletedOwner)).resolves.toBe(false);

    await cleanupNotificationTestData({ recipientIds: [deletedOwner] });
  });
});
