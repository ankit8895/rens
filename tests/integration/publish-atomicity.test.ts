import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getInboxForRecipient } from "../../src/notifications/inbox";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { db } from "../../src/prisma/db";
import { cleanupNotificationTestData } from "../helpers/cleanup";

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

    const outbox = await db.orm.public.ProductEventOutbox
      .select("eventId")
      .where({ eventId })
      .all();
    expect(outbox).toEqual([]);
    await expect(getInboxForRecipient(clerkUserId)).resolves.toEqual([]);
  });
});
