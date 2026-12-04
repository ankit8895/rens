import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  userId: null as string | null,
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => session),
}));

const getUnreadCount = vi.hoisted(() =>
  vi.fn<(userId: string) => Promise<number>>(),
);

vi.mock("@/src/notifications/inbox", () => ({ getUnreadCount }));

import { InboxNavBadge } from "../../app/_components/inbox-nav-badge";

beforeEach(() => {
  session.userId = null;
  getUnreadCount.mockReset();
});

describe("Inbox navigation badge", () => {
  it("shows the verified session user's unread count", async () => {
    session.userId = "user_test_badge";
    getUnreadCount.mockResolvedValue(7);

    const html = renderToStaticMarkup(await InboxNavBadge());

    expect(getUnreadCount).toHaveBeenCalledWith("user_test_badge");
    expect(html).toMatch(/>\s*7\s*</);
    expect(html).toContain('aria-label="7 unread"');
  });

  it("shows a large count in full", async () => {
    session.userId = "user_test_badge";
    getUnreadCount.mockResolvedValue(1234);

    const html = renderToStaticMarkup(await InboxNavBadge());

    expect(html).toMatch(/>\s*1234\s*</);
    expect(html).toContain('aria-label="1234 unread"');
  });

  it("renders nothing for a signed-out visitor", async () => {
    const html = renderToStaticMarkup(await InboxNavBadge());

    expect(getUnreadCount).not.toHaveBeenCalled();
    expect(html).toBe("");
  });
});
