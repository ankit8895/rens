import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getInboxForRecipient, registerRecipient } from "../../src/notifications/inbox";
import { publishProductEvent } from "../../src/notifications/publish";
import { db } from "../../src/prisma/db";

const clerkUserId = "user_test_ticket01_validation_20261125";
const eventId = "evt_test_ticket01_validation_20261125";
const baseEvent = {
  eventId,
  eventType: "account.notice",
  schemaVersion: 1 as const,
  recipients: [clerkUserId],
  title: "A notification",
  message: "A plain-text message.",
};

beforeAll(async () => {
  await registerRecipient(clerkUserId);
});

afterAll(async () => {
  await db.orm.public.ProductEventOutbox.where({ eventId }).deleteAll();
  await db.orm.public.Recipient.where({ id: clerkUserId }).deleteAll();
});

describe("Product event acceptance", () => {
  it("rejects invalid content and destinations without creating an Inbox item", async () => {
    const results = await Promise.all([
      publishProductEvent({ ...baseEvent, title: "  " }),
      publishProductEvent({ ...baseEvent, destination: "//external.example" }),
    ]);

    expect(results).toEqual([
      { accepted: false, code: "invalid_event" },
      { accepted: false, code: "unsafe_destination" },
    ]);
    await expect(getInboxForRecipient(clerkUserId)).resolves.toEqual([]);
  });

  it("rejects an unregistered Recipient without creating an Inbox item", async () => {
    const unknownEvent = {
      ...baseEvent,
      eventId: "evt_test_ticket01_unknown_20261125",
      recipients: ["user_test_ticket01_unknown_20261125"],
    };

    await expect(publishProductEvent(unknownEvent)).resolves.toEqual({
      accepted: false,
      code: "invalid_recipient",
    });
    await expect(getInboxForRecipient(clerkUserId)).resolves.toEqual([]);
  });

  it("rejects reuse of an accepted event ID", async () => {
    await expect(publishProductEvent(baseEvent)).resolves.toEqual({
      accepted: true,
      eventId,
    });

    await expect(publishProductEvent(baseEvent)).resolves.toEqual({
      accepted: false,
      code: "duplicate_event",
    });

    const inbox = await getInboxForRecipient(clerkUserId);
    expect(inbox.filter((notification) => notification.eventId === eventId)).toHaveLength(1);
  });
});
