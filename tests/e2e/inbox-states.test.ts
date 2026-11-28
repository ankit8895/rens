import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import InboxError from "../../app/inbox/error";
import InboxLoading from "../../app/inbox/loading";

describe("Inbox route boundaries", () => {
  it("renders a distinct loading state", () => {
    const html = renderToStaticMarkup(createElement(InboxLoading));

    expect(html).toContain('role="status"');
    expect(html).toContain("Loading your Inbox");
  });

  it("renders a distinct error state with a retry control", () => {
    const html = renderToStaticMarkup(
      createElement(InboxError, {
        error: new Error("database unavailable"),
        retry: () => undefined,
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("We couldn&#x27;t load your Inbox.");
    expect(html).toContain("Try again");
  });
});
