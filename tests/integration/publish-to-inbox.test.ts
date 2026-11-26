import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getInboxForRecipient, registerRecipient } from "../../src/notifications/inbox";
import { publishProductEvent } from "../../src/notifications/publish";
import { db } from "../../src/prisma/db";

const clerkUserId = "user_test_ticket01_publish_20261125";
const eventId = "evt_test_ticket01_publish_20261125";

beforeAll(async () => {
  await registerRecipient(clerkUserId);
});

afterAll(async () => {
  await db.orm.public.Notification.where({ recipientId: clerkUserId }).deleteAll();
  await db.orm.public.ProductEventOutbox.where({ eventId }).deleteAll();
  await db.orm.public.Recipient.where({ id: clerkUserId }).deleteAll();
});

describe("trusted Product event publishing", () => {
  it("makes an accepted event durably available in its Recipient's Inbox", async () => {
    const event = {
      eventId,
      eventType: "account.welcome",
      schemaVersion: 1 as const,
      recipients: [clerkUserId],
      title: "Welcome aboard",
      message: "Your workspace is ready.",
      destination: "/settings/profile",
    };

    const result = await publishProductEvent(event);

    expect(result).toEqual({ accepted: true, eventId });
    await expect(getInboxForRecipient(clerkUserId)).resolves.toContainEqual(
      expect.objectContaining({
        eventId,
        title: "Welcome aboard",
        message: "Your workspace is ready.",
        destination: "/settings/profile",
      }),
    );
  });
});
