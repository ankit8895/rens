import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getInbox } from "../../src/notifications/inbox";
import { cleanupSeededNotifications } from "../helpers/cleanup";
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
  markAllAsRead,
  markRead,
  markUnread,
} from "../../app/inbox/actions";

const owner = "user_test_ticket03_actions_20261202";
const stranger = "user_test_ticket03_actions_stranger_20261202";
const eventIdPrefix = "evt_test_ticket03_actions_20261202";

beforeAll(async () => {
  await cleanupSeededNotifications({
    eventIdPrefixes: [eventIdPrefix, `${eventIdPrefix}_stranger`],
    recipientIds: [owner, stranger],
  });
  // Dated before the real-clock mark-all cutoff the actions apply.
  await seedNotifications({
    recipientId: owner,
    count: 3,
    eventIdPrefix,
    createdAt: new Date("2026-11-01T08:00:00.000Z"),
  });
  await seedNotifications({
    recipientId: stranger,
    count: 1,
    eventIdPrefix: `${eventIdPrefix}_stranger`,
    createdAt: new Date("2026-11-01T08:00:00.000Z"),
  });
});

beforeEach(() => {
  session.userId = null;
  session.redirectToSignIn.mockClear();
});

afterAll(async () => {
  await cleanupSeededNotifications({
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
      markRead(form({ notificationId: "1", read: "true" })),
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
      form({ notificationId: String(target.id), read: "true" }),
    );

    const { notifications: after } = await getInbox(owner, {});
    expect(after.find((n) => n.id === target.id)?.readAt).not.toBeNull();
  });

  it("cannot change another session's Notification through the form", async () => {
    session.userId = owner;
    const { notifications: strangerInbox } = await getInbox(stranger, {});
    const target = strangerInbox[0]!;

    await markRead(
      form({ notificationId: String(target.id), read: "true" }),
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

  it("marks the whole Inbox read for the verified identity only", async () => {
    session.userId = owner;

    await markAllAsRead(form({}));

    expect((await getInbox(owner, {})).unreadCount).toBe(0);
    expect((await getInbox(stranger, {})).unreadCount).toBe(1);
  });
});
