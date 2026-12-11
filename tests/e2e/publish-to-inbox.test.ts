import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { processNotificationDeliveries } from "../../src/notifications/delivery";
import { publishProductEvent } from "../../src/notifications/publish";
import {
  deleteRecipient,
  registerRecipient,
} from "../../src/notifications/recipient";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const session = vi.hoisted(() => ({
  userId: null as string | null,
  redirectToSignIn: vi.fn(() => {
    throw new Error("NEXT_REDIRECT:/sign-in");
  }),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => session),
}));

import { InboxContent } from "../../app/inbox/inbox-content";
import { registerSessionRecipient } from "../../app/_components/inbox-session-sync";
import * as inboxRegisterRoute from "../../app/inbox/register/route";

const alice = "user_test_ticket01_e2e_alice_20261125";
const bob = "user_test_ticket01_e2e_bob_20261125";
const aliceEventId = "evt_test_ticket01_e2e_alice_20261125";
const bobEventId = "evt_test_ticket01_e2e_bob_20261125";
const plainTextEventId = "evt_test_ticket01_e2e_plain_text_20261125";
const deletedUser = "user_test_ticket05_e2e_deleted_20261209";

async function visitInbox(): Promise<string> {
  return renderToStaticMarkup(
    await InboxContent({ searchParams: Promise.resolve({}) }),
  );
}

beforeEach(() => {
  session.userId = null;
  session.redirectToSignIn.mockClear();
});

beforeAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [alice, bob, deletedUser],
    eventIds: [aliceEventId, bobEventId, plainTextEventId],
  });
});

afterAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [alice, bob, deletedUser],
    eventIds: [aliceEventId, bobEventId, plainTextEventId],
  });
});

describe("trusted publish to authenticated Inbox", () => {
  it("sends an unauthenticated visitor to sign in instead of showing an Inbox", async () => {
    await expect(
      InboxContent({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(session.redirectToSignIn).toHaveBeenCalledOnce();
  });

  it("asks an unregistered signed-in user to activate their Inbox", async () => {
    session.userId = alice;

    expect(await visitInbox()).toContain("Activate your Inbox");
  });

  it("reaches a session-holding user once the session sync has registered them", async () => {
    const sessionUser = "user_test_ticket05_e2e_session_sync_20261210";
    const sessionEventId = "evt_test_ticket05_e2e_session_sync_20261210";
    await cleanupNotificationTestData({
      recipientIds: [sessionUser],
      eventIds: [sessionEventId],
    });

    // A verified session registers through the session-sync route, not the
    // Activate button. This is what makes a missed `user.created` webhook
    // recoverable.
    session.userId = sessionUser;
    await expect(
      registerSessionRecipient((url, init) => {
        const { POST } = inboxRegisterRoute;
        expect(url).toBe("/inbox/register");
        expect(init).toEqual({ method: "POST" });
        return POST();
      }),
    ).resolves.toBe(true);

    // The producer can now address the user.
    await expect(
      publishProductEvent({
        eventId: sessionEventId,
        eventType: "account.welcome",
        schemaVersion: 1,
        recipients: [sessionUser],
        title: "Welcome",
        message: "Your Inbox is ready.",
      }),
    ).resolves.toEqual({ accepted: true, eventId: sessionEventId });

    await cleanupNotificationTestData({
      recipientIds: [sessionUser],
      eventIds: [sessionEventId],
    });
  });

  it("shows a new Notification from trusted server-side code to its Recipient", async () => {
    session.userId = alice;
    await registerRecipient(alice);

    expect(await visitInbox()).toContain("Your Inbox is empty");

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
    await processNotificationDeliveries();

    const html = await visitInbox();

    expect(html).toContain("A teammate joined");
    expect(html).toContain("Dana joined your workspace.");
    expect(html).toContain('href="/workspace/members"');
    expect(html).not.toContain("Your Inbox is empty");
  });

  it("keeps another Recipient's Inbox out of view", async () => {
    session.userId = bob;
    await registerRecipient(bob);
    expect(await visitInbox()).toContain("Your Inbox is empty");

    await publishProductEvent({
      eventId: bobEventId,
      eventType: "workspace.member_added",
      schemaVersion: 1,
      recipients: [alice],
      title: "Only for Alice",
      message: "Alice is the only Recipient of this Notification.",
    });
    await processNotificationDeliveries();

    const html = await visitInbox();

    expect(html).toContain("Your Inbox is empty");
    expect(html).not.toContain("Only for Alice");
  });

  it("renders producer content as plain text", async () => {
    session.userId = alice;
    await registerRecipient(alice);

    await publishProductEvent({
      eventId: plainTextEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [alice],
      title: "<script>alert('title')</script>",
      message: "<strong>message</strong>",
    });
    await processNotificationDeliveries();

    const html = await visitInbox();

    expect(html).toContain("&lt;script&gt;alert(&#x27;title&#x27;)&lt;/script&gt;");
    expect(html).toContain("&lt;strong&gt;message&lt;/strong&gt;");
    expect(html).not.toContain("<script>alert('title')</script>");
    expect(html).not.toContain("<strong>message</strong>");
  });

  it("tells a deleted identity it has no Inbox instead of offering activation", async () => {
    await registerRecipient(deletedUser);
    await deleteRecipient(deletedUser);
    session.userId = deletedUser;

    const html = await visitInbox();

    expect(html).toContain("This account has been deleted");
    // The tombstone would refuse re-registration, so offering Activate would
    // be a dead end.
    expect(html).not.toContain("Activate your Inbox");
  });
});
