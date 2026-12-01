import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processNotificationDeliveries } from "../../src/notifications/delivery";
import { getInboxForRecipient } from "../../src/notifications/inbox";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const recipient = "user_test_ticket02_idempotency_20261130";
const eventId = "evt_test_ticket02_idempotency_20261130";

const event = {
  eventId,
  eventType: "workspace.member_added",
  schemaVersion: 1 as const,
  recipients: [recipient],
  title: "A teammate joined",
  message: "Dana joined your workspace.",
  destination: "/workspace/members",
};

async function runDeliveries() {
  return processNotificationDeliveries({ now: () => new Date() });
}

beforeAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [recipient],
    eventIds: [eventId],
  });
  await registerRecipient(recipient);
});

afterAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [recipient],
    eventIds: [eventId],
  });
});

describe("durable acceptance and idempotent delivery", () => {
  it("accepts durably, delivers once, and treats an identical retry as a no-op", async () => {
    await expect(publishProductEvent(event)).resolves.toEqual({
      accepted: true,
      eventId,
    });

    // Acceptance is durable but delivery is asynchronous.
    await expect(getInboxForRecipient(recipient)).resolves.toEqual([]);

    await runDeliveries();
    await expect(getInboxForRecipient(recipient)).resolves.toHaveLength(1);

    // An exact retry with the same stable event ID is a no-op.
    await expect(publishProductEvent(event)).resolves.toEqual({
      accepted: true,
      eventId,
    });
    await runDeliveries();

    const inbox = await getInboxForRecipient(recipient);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({
      eventId,
      title: "A teammate joined",
      message: "Dana joined your workspace.",
      destination: "/workspace/members",
    });
  });

  it("treats a retry with recipients in a different order as identical", async () => {
    const secondRecipient = "user_test_ticket02_idempotency_b_20261130";
    const multiEventId = "evt_test_ticket02_order_20261130";

    await cleanupNotificationTestData({
      recipientIds: [secondRecipient],
      eventIds: [multiEventId],
    });
    await registerRecipient(secondRecipient);

    const base = {
      eventId: multiEventId,
      eventType: "workspace.member_added",
      schemaVersion: 1 as const,
      title: "Order does not matter",
      message: "Recipient order is not part of event identity.",
    };

    await expect(
      publishProductEvent({ ...base, recipients: [recipient, secondRecipient] }),
    ).resolves.toEqual({ accepted: true, eventId: multiEventId });
    await expect(
      publishProductEvent({ ...base, recipients: [secondRecipient, recipient] }),
    ).resolves.toEqual({ accepted: true, eventId: multiEventId });

    await runDeliveries();
    await expect(getInboxForRecipient(recipient)).resolves.toHaveLength(2);
    await expect(getInboxForRecipient(secondRecipient)).resolves.toHaveLength(1);

    await cleanupNotificationTestData({
      recipientIds: [secondRecipient],
      eventIds: [multiEventId],
    });
  });

  it("accepts concurrent identical publishes as one event", async () => {
    const racingEventId = "evt_test_ticket02_race_20261130";
    const racing = { ...event, eventId: racingEventId };

    await cleanupNotificationTestData({ recipientIds: [], eventIds: [racingEventId] });

    const results = await Promise.all([
      publishProductEvent(racing),
      publishProductEvent(racing),
    ]);

    expect(results).toEqual([
      { accepted: true, eventId: racingEventId },
      { accepted: true, eventId: racingEventId },
    ]);

    const inboxBefore = await getInboxForRecipient(recipient);
    await runDeliveries();
    const inboxAfter = await getInboxForRecipient(recipient);

    // Exactly one Notification for the raced event, regardless of arrival order.
    const raced = inboxAfter.filter((item) => item.eventId === racingEventId);
    expect(raced).toHaveLength(1);
    expect(inboxAfter.length).toBe(inboxBefore.length + 1);

    await cleanupNotificationTestData({ recipientIds: [], eventIds: [racingEventId] });
  });
});
