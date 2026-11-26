import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { publishProductEvent } from "../../src/notifications/publish";
import { db } from "../../src/prisma/db";

const session = vi.hoisted(() => ({
  userId: null as string | null,
  redirectToSignIn: vi.fn(() => {
    throw new Error("NEXT_REDIRECT:/sign-in");
  }),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => session),
}));

import InboxPage from "../../app/inbox/page";

const alice = "user_test_ticket01_e2e_alice_20261125";
const bob = "user_test_ticket01_e2e_bob_20261125";
const aliceEventId = "evt_test_ticket01_e2e_alice_20261125";
const bobEventId = "evt_test_ticket01_e2e_bob_20261125";
const plainTextEventId = "evt_test_ticket01_e2e_plain_text_20261125";

async function visitInbox(): Promise<string> {
  return renderToStaticMarkup(await InboxPage());
}

beforeEach(() => {
  session.userId = null;
  session.redirectToSignIn.mockClear();
});

afterAll(async () => {
  await db.orm.public.Notification.where((notification) =>
    notification.recipientId.in([alice, bob]),
  ).deleteAll();
  await db.orm.public.ProductEventOutbox.where((event) =>
    event.eventId.in([aliceEventId, bobEventId, plainTextEventId]),
  ).deleteAll();
  await db.orm.public.Recipient.where((recipient) =>
    recipient.id.in([alice, bob]),
  ).deleteAll();
});

describe("trusted publish to authenticated Inbox", () => {
  it("sends an unauthenticated visitor to sign in instead of showing an Inbox", async () => {
    await expect(InboxPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(session.redirectToSignIn).toHaveBeenCalledOnce();
  });

  it("shows a new Notification from trusted server-side code to its Recipient", async () => {
    session.userId = alice;

    expect(await visitInbox()).toContain("Your Inbox is empty");

    // Visiting the Inbox as a verified session registers the Recipient, so the
    // publisher accepts them without any test-only registration step.
    const result = await publishProductEvent({
      eventId: aliceEventId,
      eventType: "workspace.member_added",
      schemaVersion: 1,
      recipients: [alice],
      title: "A teammate joined",
      message: "Dana joined your workspace.",
      destination: "/workspace/members",
    });

    expect(result).toEqual({ accepted: true, eventId: aliceEventId });

    const html = await visitInbox();

    expect(html).toContain("A teammate joined");
    expect(html).toContain("Dana joined your workspace.");
    expect(html).toContain('href="/workspace/members"');
    expect(html).not.toContain("Your Inbox is empty");
  });

  it("keeps another Recipient's Inbox out of view", async () => {
    session.userId = bob;
    expect(await visitInbox()).toContain("Your Inbox is empty");

    await publishProductEvent({
      eventId: bobEventId,
      eventType: "workspace.member_added",
      schemaVersion: 1,
      recipients: [alice],
      title: "Only for Alice",
      message: "Alice is the only Recipient of this Notification.",
    });

    const html = await visitInbox();

    expect(html).toContain("Your Inbox is empty");
    expect(html).not.toContain("Only for Alice");
  });

  it("renders producer content as plain text", async () => {
    session.userId = alice;

    await publishProductEvent({
      eventId: plainTextEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [alice],
      title: "<script>alert('title')</script>",
      message: "<strong>message</strong>",
    });

    const html = await visitInbox();

    expect(html).toContain("&lt;script&gt;alert(&#x27;title&#x27;)&lt;/script&gt;");
    expect(html).toContain("&lt;strong&gt;message&lt;/strong&gt;");
    expect(html).not.toContain("<script>alert('title')</script>");
    expect(html).not.toContain("<strong>message</strong>");
  });
});
