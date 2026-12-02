import { renderToStaticMarkup } from "react-dom/server";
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

import InboxPage from "../../app/inbox/page";

const recipient = "user_test_ticket03_page_20261202";
const eventIdPrefix = "evt_test_ticket03_page_20261202";

const visitedIds = /data-notification-id="/g;

async function visit(
  searchParams: Record<string, string> = {},
): Promise<string> {
  return renderToStaticMarkup(
    await InboxPage({ searchParams: Promise.resolve(searchParams) }),
  );
}

beforeAll(async () => {
  await cleanupSeededNotifications({
    eventIdPrefixes: [eventIdPrefix],
    recipientIds: [recipient],
  });
  // 25 Notifications at one instant; the newest 15 are unread.
  await seedNotifications({
    recipientId: recipient,
    count: 25,
    eventIdPrefix,
    createdAt: new Date("2026-11-01T08:00:00.000Z"),
    readOldest: 10,
  });
});

beforeEach(() => {
  session.userId = recipient;
  session.redirectToSignIn.mockClear();
});

afterAll(async () => {
  await cleanupSeededNotifications({
    eventIdPrefixes: [eventIdPrefix],
    recipientIds: [recipient],
  });
});

describe("Inbox browsing UI", () => {
  it("shows the unread count and the first page of 20", async () => {
    const html = await visit();

    expect(html).toContain("15 unread");
    expect((html.match(visitedIds) ?? []).length).toBe(20);
  });

  it("distinguishes read from unread items in the markup", async () => {
    // Page 1 holds all 15 unread rows and 5 of the 10 read ones.
    const html = await visit();

    expect((html.match(/data-read-state="unread"/g) ?? []).length).toBe(15);
    expect((html.match(/data-read-state="read"/g) ?? []).length).toBe(5);
  });

  it("offers all/unread filter controls and a mark-all action", async () => {
    const html = await visit();

    expect(html).toContain('href="/inbox?filter=all"');
    expect(html).toContain('href="/inbox?filter=unread"');
    expect(html).toContain("Mark all as read");
  });

  it("applies the unread filter from the URL", async () => {
    const html = await visit({ filter: "unread" });

    expect((html.match(visitedIds) ?? []).length).toBe(15);
    for (const match of html.matchAll(/data-read-state="(\w+)"/g)) {
      expect(match[1]).toBe("unread");
    }
  });

  it("offers an explicit read toggle per item, matching its state", async () => {
    const html = await visit();

    // The read rows offer "Mark as unread"; the unread rows offer the inverse.
    expect((html.match(/>Mark as read</g) ?? []).length).toBe(15);
    expect((html.match(/>Mark as unread</g) ?? []).length).toBe(5);
  });

  it("follows its next-page link to the remaining Notifications", async () => {
    const first = await visit();
    const cursor = /href="\/inbox\?cursor=([^"]+)"/.exec(first)?.[1];
    expect(cursor).toBeDefined();

    const second = await visit({ cursor: decodeURIComponent(cursor!) });

    expect((second.match(visitedIds) ?? []).length).toBe(5);
    expect(second).not.toContain("Older notifications");
  });

  it("renders destination links without changing read state", async () => {
    const before = (await getInbox(recipient, {})).unreadCount;

    const html = await visit();
    const readAfterRender = (html.match(/data-read-state="read"/g) ?? []).length;
    expect(readAfterRender).toBe(5);

    expect((await getInbox(recipient, {})).unreadCount).toBe(before);
  });
});

describe("Inbox unread filter empty state", () => {
  const allReadRecipient = "user_test_ticket03_page_allread_20261202";
  const allReadPrefix = `${eventIdPrefix}_allread`;

  beforeAll(async () => {
    await cleanupSeededNotifications({
      eventIdPrefixes: [allReadPrefix],
      recipientIds: [allReadRecipient],
    });
    await seedNotifications({
      recipientId: allReadRecipient,
      count: 2,
      eventIdPrefix: allReadPrefix,
      createdAt: new Date("2026-11-01T08:00:00.000Z"),
      readOldest: 2,
    });
  });

  afterAll(async () => {
    await cleanupSeededNotifications({
      eventIdPrefixes: [allReadPrefix],
      recipientIds: [allReadRecipient],
    });
  });

  it("shows an unread-specific message when nothing is unread", async () => {
    session.userId = allReadRecipient;
    const html = await visit({ filter: "unread" });

    expect(html).toContain("You have no unread notifications.");
    expect(html).not.toContain("Your Inbox is empty.");
  });
});
