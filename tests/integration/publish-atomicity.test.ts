import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { getEventDeliveryState } from "../../src/notifications/status";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { readWholeInbox } from "../helpers/inbox";

const clerkUserId = "user_test_ticket01_atomic_a_20261125";
const unknownRecipient = "user_test_ticket01_atomic_b_20261125";
const eventId = "evt_test_ticket01_atomic_20261125";

beforeAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [clerkUserId, unknownRecipient],
    eventIds: [eventId],
  });
  await registerRecipient(clerkUserId);
  // Deliberately leave the second Recipient unregistered.
});

afterAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [clerkUserId, unknownRecipient],
    eventIds: [eventId],
  });
});

describe("durable acceptance", () => {
  it("records no handoff or Notifications when a Recipient is invalid", async () => {
    const result = await publishProductEvent({
      eventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [clerkUserId, unknownRecipient],
      title: "Atomic acceptance",
      message: "Neither recipient should receive this.",
    });

    expect(result).toEqual({ accepted: false, code: "invalid_recipient" });

    // No outbox record was written, so no delivery state exists for the event.
    await expect(getEventDeliveryState(eventId)).resolves.toBeNull();
    await expect(readWholeInbox(clerkUserId)).resolves.toEqual([]);
  });
});
