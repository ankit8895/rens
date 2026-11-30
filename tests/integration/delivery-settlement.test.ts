import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processNotificationDeliveries } from "../../src/notifications/delivery";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { getEventDeliveryState } from "../../src/notifications/status";
import { db } from "../../src/prisma/db";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const recipient = "user_test_ticket02_settle_20261130";
const eventId = "evt_test_ticket02_settle_20261130";

beforeAll(async () => {
  await cleanupNotificationTestData({ recipientIds: [recipient], eventIds: [eventId] });
  await registerRecipient(recipient);
});

afterAll(async () => {
  await cleanupNotificationTestData({ recipientIds: [recipient], eventIds: [eventId] });
});

describe("crash-safe settlement", () => {
  it("completes an event whose deliveries finished but were never settled", async () => {
    await publishProductEvent({
      eventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [recipient],
      title: "Settlement recovery",
      message: "An interrupted settlement is completed on a later pass.",
    });

    // Simulate a crash between recording the last outcome and settling the
    // event: the delivery is already final, the event is still pending.
    await db.orm.public.EventRecipientDelivery.where({ eventId }).update({
      status: "delivered",
      deliveredAt: new Date(),
    });
    await db.orm.public.ProductEventOutbox.where({ eventId }).update({
      status: "pending",
      completedAt: null,
    });

    // A later pass has no due work to claim, yet still settles the event.
    await expect(
      processNotificationDeliveries({ now: () => new Date() }),
    ).resolves.toMatchObject({ claimed: 0 });

    await expect(getEventDeliveryState(eventId)).resolves.toMatchObject({
      status: "complete",
      pending: 0,
      delivered: 1,
      terminal: 0,
    });

    // Payload was discarded because every Recipient succeeded.
    const event = await db.orm.public.ProductEventOutbox
      .select("title", "message")
      .first({ eventId });
    expect(event).toMatchObject({ title: null, message: null });
  });
});
