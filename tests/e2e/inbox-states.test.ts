import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs", () => ({
  Show: ({
    when,
    children,
  }: {
    when: "signed-in" | "signed-out";
    children: ReactNode;
  }) => (when === "signed-in" ? children : null),
  SignInButton: ({ children }: { children: ReactNode }) => children,
  SignUpButton: ({ children }: { children: ReactNode }) => children,
  UserButton: () => null,
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: ReactNode;
  }) => createElement("a", { href, ...props }, children),
}));

import { SiteNav } from "../../app/_components/site-nav";
import InboxError from "../../app/inbox/error";
import { InboxList } from "../../app/inbox/inbox";
import InboxLoading from "../../app/inbox/loading";

describe("Inbox states and navigation", () => {
  it("links a signed-in user to the Inbox from app navigation", () => {
    const html = renderToStaticMarkup(createElement(SiteNav));

    expect(html).toContain('href="/inbox"');
    expect(html).toContain("Inbox");
  });

  it("distinguishes loading, empty, populated, and error states", () => {
    const loading = renderToStaticMarkup(createElement(InboxLoading));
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
    const error = renderToStaticMarkup(
      createElement(InboxError, { retry: () => undefined }),
    );

    expect(loading).toContain('role="status"');
    expect(loading).toContain("Loading your Inbox");
    expect(empty).toContain("Your Inbox is empty");
    expect(populated).toContain("A state test");
    expect(populated).not.toContain("Your Inbox is empty");
    expect(error).toContain('role="alert"');
    expect(error).toContain("We couldn&#x27;t load your Inbox.");
    expect(error).toContain("Try again");
  });
});
