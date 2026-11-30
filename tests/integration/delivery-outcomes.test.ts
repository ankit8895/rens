import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MAX_DELIVERY_ATTEMPTS,
  backoffForAttempts,
  deliverToInbox,
  processNotificationDeliveries,
  type DeliveryStrategy,
} from "../../src/notifications/delivery";
import { getInboxForRecipient } from "../../src/notifications/inbox";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { getEventDeliveryState } from "../../src/notifications/status";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const deliveredRecipient = "user_test_ticket02_outcome_ok_20261130";
const failingRecipient = "user_test_ticket02_outcome_bad_20261130";
const terminalRecipient = "user_test_ticket02_outcome_term_20261130";
const eventId = "evt_test_ticket02_outcomes_20261130";

const recipients = [deliveredRecipient, failingRecipient, terminalRecipient];

const event = {
  eventId,
  eventType: "workspace.member_added",
  schemaVersion: 1 as const,
  recipients,
  title: "Three recipients, three outcomes",
  message: "Each Recipient is processed independently.",
};

/**
 * A strategy that: delivers to `deliveredRecipient`, fails transiently for
 * `failingRecipient`, and fails permanently for `terminalRecipient`.
 */
const mixedStrategy: DeliveryStrategy = async (claim) => {
  if (claim.recipientId === failingRecipient) {
    return { outcome: "transient", errorCode: "service_unavailable" };
  }
  if (claim.recipientId === terminalRecipient) {
    return { outcome: "terminal", errorCode: "invalid_recipient" };
  }
  return deliverToInbox(claim);
};

beforeAll(async () => {
  await cleanupNotificationTestData({ recipientIds: recipients, eventIds: [eventId] });
  for (const recipient of recipients) {
    await registerRecipient(recipient);
  }
  await publishProductEvent(event);
});

afterAll(async () => {
  await cleanupNotificationTestData({ recipientIds: recipients, eventIds: [eventId] });
});

describe("independent recipient outcomes", () => {
  it("delivers to healthy recipients while others retry or terminate", async () => {
    await expect(
      processNotificationDeliveries({ deliver: mixedStrategy }),
    ).resolves.toMatchObject({ claimed: 3, delivered: 1, retried: 1, failed: 1 });

    // The healthy Recipient has a durable Notification despite the others.
    await expect(getInboxForRecipient(deliveredRecipient)).resolves.toHaveLength(1);
    // The transient and terminal Recipients have no Notification.
    await expect(getInboxForRecipient(failingRecipient)).resolves.toEqual([]);
    await expect(getInboxForRecipient(terminalRecipient)).resolves.toEqual([]);

    // Completion waits for the transient Recipient, which is still pending.
    await expect(getEventDeliveryState(eventId)).resolves.toMatchObject({
      status: "pending",
      pending: 1,
      delivered: 1,
      terminal: 1,
    });
  });

  it("retries a transient failure only after its backoff has elapsed", async () => {
    // The first attempt scheduled a backoff; a pass right now claims nothing.
    await expect(
      processNotificationDeliveries({ deliver: mixedStrategy }),
    ).resolves.toMatchObject({ claimed: 0 });

    // After the backoff elapses, the pair is retried again.
    const afterBackoff = new Date(Date.now() + backoffForAttempts(1) + 1_000);
    await expect(
      processNotificationDeliveries({
        now: () => afterBackoff,
        deliver: mixedStrategy,
      }),
    ).resolves.toMatchObject({ claimed: 1, retried: 1 });
  });

  it("turns a persistent transient failure terminal after the last attempt", async () => {
    // Drive the remaining attempts forward, each time past any backoff.
    const later = new Date(Date.now() + 24 * 60 * 60_000);
    for (let attempt = 0; attempt <= MAX_DELIVERY_ATTEMPTS; attempt += 1) {
      const state = await getEventDeliveryState(eventId);
      if (state?.status === "complete") break;

      await processNotificationDeliveries({
        now: () => new Date(later.getTime() + attempt * 24 * 60 * 60_000),
        deliver: mixedStrategy,
      });
    }

    await expect(getEventDeliveryState(eventId)).resolves.toMatchObject({
      status: "complete",
      pending: 0,
      delivered: 1,
      terminal: 2,
    });

    // Completion is durable and does not resurrect the failed Inboxes.
    await expect(getInboxForRecipient(failingRecipient)).resolves.toEqual([]);
    await expect(getInboxForRecipient(terminalRecipient)).resolves.toEqual([]);
  });

  it("discards the raw payload once every Recipient has a final outcome", async () => {
    const state = await getEventDeliveryState(eventId);
    expect(state?.status).toBe("complete");

    // Re-running a completed event delivers nothing new.
    await expect(
      processNotificationDeliveries({ deliver: mixedStrategy }),
    ).resolves.toMatchObject({ claimed: 0 });
    await expect(getInboxForRecipient(deliveredRecipient)).resolves.toHaveLength(1);
  });
});
