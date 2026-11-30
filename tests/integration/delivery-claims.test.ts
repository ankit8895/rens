import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  processNotificationDeliveries,
  type DeliveryStrategy,
} from "../../src/notifications/delivery";
import { getInboxForRecipient } from "../../src/notifications/inbox";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { getEventDeliveryState } from "../../src/notifications/status";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const recipient = "user_test_ticket02_claim_20261130";
const eventId = "evt_test_ticket02_claim_20261130";

// A poll that happens a little after acceptance, so DB- and app-clock skew
// cannot leave a just-accepted pair outside the due window.
const nextPoll = () => new Date(Date.now() + 60_000);

beforeAll(async () => {
  await cleanupNotificationTestData({ recipientIds: [recipient], eventIds: [eventId] });
  await registerRecipient(recipient);
});

afterAll(async () => {
  await cleanupNotificationTestData({ recipientIds: [recipient], eventIds: [eventId] });
});

describe("safe concurrent processing", () => {
  it("does not deliver a claimed pair twice when two passes run together", async () => {
    await publishProductEvent({
      eventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [recipient],
      title: "Exactly once",
      message: "Concurrent workers must not duplicate this Notification.",
    });

    const results = await Promise.all([
      processNotificationDeliveries({ now: nextPoll }),
      processNotificationDeliveries({ now: nextPoll }),
    ]);

    const claimed = results.reduce((total, result) => total + result.claimed, 0);
    const delivered = results.reduce((total, result) => total + result.delivered, 0);
    expect(claimed).toBe(1);
    expect(delivered).toBe(1);
    await expect(getInboxForRecipient(recipient)).resolves.toHaveLength(1);
  });

  it("treats a thrown delivery strategy as a transient failure", async () => {
    const throwingEventId = "evt_test_ticket02_throw_20261130";
    await cleanupNotificationTestData({
      recipientIds: [],
      eventIds: [throwingEventId],
    });
    await registerRecipient(recipient);
    await publishProductEvent({
      eventId: throwingEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [recipient],
      title: "Thrown fault",
      message: "A strategy that throws reports a transient failure.",
    });

    const throwing: DeliveryStrategy = async () => {
      throw new Error("upstream unavailable");
    };

    await expect(
      processNotificationDeliveries({ now: nextPoll, deliver: throwing }),
    ).resolves.toMatchObject({ delivered: 0, retried: 1 });

    await expect(getEventDeliveryState(throwingEventId)).resolves.toMatchObject({
      status: "pending",
      pending: 1,
      delivered: 0,
      terminal: 0,
    });

    await cleanupNotificationTestData({
      recipientIds: [recipient],
      eventIds: [throwingEventId],
    });
  });
});
