import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getInboxForRecipient } from "../../src/notifications/inbox";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const clerkUserId = "user_test_ticket01_validation_20261125";
const eventId = "evt_test_ticket01_validation_20261125";
const unknownEventId = "evt_test_ticket01_unknown_20261125";
const baseEvent = {
  eventId,
  eventType: "account.notice",
  schemaVersion: 1 as const,
  recipients: [clerkUserId],
  title: "A notification",
  message: "A plain-text message.",
};

beforeAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [clerkUserId],
    eventIds: [eventId, unknownEventId],
  });
  await registerRecipient(clerkUserId);
});

afterAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [clerkUserId],
    eventIds: [eventId, unknownEventId],
  });
});

describe("Product event acceptance", () => {
  it("rejects invalid content and destinations without creating an Inbox item", async () => {
    const results = await Promise.all([
      publishProductEvent({ ...baseEvent, title: "  " }),
      publishProductEvent({ ...baseEvent, destination: "//external.example" }),
      publishProductEvent({ ...baseEvent, destination: "https://external.example" }),
    ]);

    expect(results).toEqual([
      { accepted: false, code: "invalid_event" },
      { accepted: false, code: "unsafe_destination" },
      { accepted: false, code: "unsafe_destination" },
    ]);
    await expect(getInboxForRecipient(clerkUserId)).resolves.toEqual([]);
  });

  it("rejects an unregistered Recipient without creating an Inbox item", async () => {
    const unknownEvent = {
      ...baseEvent,
      eventId: unknownEventId,
      recipients: ["user_test_ticket01_unknown_20261125"],
    };

    await expect(publishProductEvent(unknownEvent)).resolves.toEqual({
      accepted: false,
      code: "invalid_recipient",
    });
    await expect(getInboxForRecipient(clerkUserId)).resolves.toEqual([]);
  });
});
