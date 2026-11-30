import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  processNotificationDeliveries,
} from "../../src/notifications/delivery";
import { getInboxForRecipient } from "../../src/notifications/inbox";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { getEventDeliveryState } from "../../src/notifications/status";
import { db } from "../../src/prisma/db";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const stillHere = "user_test_ticket02_deleted_ok_20261130";
const deleted = "user_test_ticket02_deleted_gone_20261130";
const eventId = "evt_test_ticket02_deleted_20261130";

const nextPoll = () => new Date(Date.now() + 60_000);

beforeAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [stillHere, deleted],
    eventIds: [eventId],
  });
  await registerRecipient(stillHere);
  await registerRecipient(deleted);

  await publishProductEvent({
    eventId,
    eventType: "workspace.member_added",
    schemaVersion: 1,
    recipients: [stillHere, deleted],
    title: "Deletion race",
    message: "One Recipient is deleted after acceptance.",
  });

  // The Recipient is deleted after the event was durably accepted but before
  // delivery runs. Only the Recipient row goes; the pending delivery remains.
  await db.orm.public.Recipient.where({ id: deleted }).deleteAll();
});

afterAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [stillHere, deleted],
    eventIds: [eventId],
  });
});

describe("recipient deleted after acceptance", () => {
  it("records the deleted Recipient as terminal without blocking the other", async () => {
    await expect(
      processNotificationDeliveries({ now: nextPoll }),
    ).resolves.toMatchObject({ delivered: 1, failed: 1, retried: 0 });

    // The surviving Recipient still receives their Notification.
    await expect(getInboxForRecipient(stillHere)).resolves.toHaveLength(1);
    // The deleted Recipient's Inbox is not recreated.
    await expect(getInboxForRecipient(deleted)).resolves.toEqual([]);

    // The terminal failure is a permanent invalid-recipient outcome, not a
    // retryable one.
    const delivery = await db.orm.public.EventRecipientDelivery
      .select("status", "lastErrorCode")
      .first({ eventId, recipientId: deleted });
    expect(delivery).toMatchObject({
      status: "terminal",
      lastErrorCode: "invalid_recipient",
    });

    await expect(getEventDeliveryState(eventId)).resolves.toMatchObject({
      status: "complete",
      pending: 0,
      delivered: 1,
      terminal: 1,
    });
  });
});
