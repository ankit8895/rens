import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
  }) => createElement("a", { href, ...props }, children),
}));

import { InboxList } from "../../app/inbox/inbox";

describe("Inbox list states", () => {
  it("renders an empty state distinct from a populated Inbox", () => {
    const empty = renderToStaticMarkup(
      createElement(InboxList, { notifications: [] }),
    );
    const populated = renderToStaticMarkup(
      createElement(InboxList, {
        notifications: [
          {
            id: 1,
            eventId: "evt_state_test",
            title: "A state test",
            message: "A notification is visible.",
            destination: null,
            createdAt: "2026-11-25T00:00:00.000Z",
          },
        ],
      }),
    );

    expect(empty).toContain("Your Inbox is empty");
    expect(populated).toContain("A state test");
    expect(populated).not.toContain("Your Inbox is empty");
  });
});
