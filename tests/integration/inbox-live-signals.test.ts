import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createInboxSignalBroker,
  publishInboxChange,
  type InboxChangeSignal,
  type InboxSignalBroker,
} from "../../src/notifications/live/broker";
import { processNotificationDeliveries } from "../../src/notifications/delivery";
import {
  markAllNotificationsRead,
  markNotificationRead,
  getInbox,
} from "../../src/notifications/inbox";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { seedNotifications } from "../helpers/seed";

const recipient = "user_test_ticket04_live_signal_20261205";
const otherRecipient = "user_test_ticket04_live_signal_other_20261205";
const eventId = "evt_test_ticket04_live_signal_20261205";

const brokers: InboxSignalBroker[] = [];

function broker(): InboxSignalBroker {
  const created = createInboxSignalBroker();
  brokers.push(created);
  return created;
}

/** Polls until `predicate` holds or the budget elapses. */
async function waitFor(
  predicate: () => boolean,
  { timeoutMs = 5_000, intervalMs = 25 } = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error("Timed out waiting for the condition");
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

beforeAll(async () => {
  await cleanupNotificationTestData({
    eventIds: [eventId],
    recipientIds: [recipient, otherRecipient],
  });
  await registerRecipient(recipient);
  await registerRecipient(otherRecipient);
});

afterAll(async () => {
  await Promise.all(brokers.map((created) => created.close()));
  await cleanupNotificationTestData({
    eventIds: [eventId],
    recipientIds: [recipient, otherRecipient],
  });
});

describe("shared inbox-change signals", () => {
  it("fans one published signal out to independently connected instances", async () => {
    const instanceA = broker();
    const instanceB = broker();
    await instanceA.start();
    await instanceB.start();

    const receivedByA: InboxChangeSignal[] = [];
    const receivedByB: InboxChangeSignal[] = [];
    instanceA.subscribe(recipient, (signal) => receivedByA.push(signal));
    instanceB.subscribe(recipient, (signal) => receivedByB.push(signal));

    await publishInboxChange(recipient, "notification");

    await waitFor(
      () => receivedByA.length === 1 && receivedByB.length === 1,
    );

    expect(receivedByA[0]).toMatchObject({
      recipientId: recipient,
      kind: "notification",
    });
    expect(receivedByB[0]).toMatchObject({
      recipientId: recipient,
      kind: "notification",
    });
  });

  it("delivers a signal only to the named Recipient's subscribers", async () => {
    const instance = broker();
    await instance.start();

    const mine: InboxChangeSignal[] = [];
    const theirs: InboxChangeSignal[] = [];
    instance.subscribe(recipient, (signal) => mine.push(signal));
    instance.subscribe(otherRecipient, (signal) => theirs.push(signal));

    await publishInboxChange(recipient, "read-state");
    await waitFor(() => mine.length === 1);

    // Give a misdelivered signal a chance to arrive before asserting absence.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(theirs).toEqual([]);
  });

  it("signals when the delivery pass creates a Recipient's Notification", async () => {
    const instance = broker();
    await instance.start();

    const received: InboxChangeSignal[] = [];
    instance.subscribe(recipient, (signal) => received.push(signal));

    await publishProductEvent({
      eventId,
      eventType: "workspace.member_added",
      schemaVersion: 1,
      recipients: [recipient],
      title: "A live notification",
      message: "This arrived while a session was connected.",
    });
    // The pending delivery has no lease yet, so it is due immediately.
    await processNotificationDeliveries();

    await waitFor(() => received.length === 1);
    expect(received[0]).toMatchObject({
      recipientId: recipient,
      kind: "notification",
    });
    // The signal is an invalidation: the durable Inbox holds the item.
    expect((await getInbox(recipient, {})).notifications).toHaveLength(1);
  });

  it("signals when a Recipient's read state changes", async () => {
    const readStateRecipient = "user_test_ticket04_live_readstate_20261205";
    const readStatePrefix = "evt_test_ticket04_live_readstate_20261205";
    await cleanupNotificationTestData({
      eventIdPrefixes: [readStatePrefix],
      recipientIds: [readStateRecipient],
    });
    await seedNotifications({
      recipientId: readStateRecipient,
      count: 2,
      eventIdPrefix: readStatePrefix,
      createdAt: new Date("2026-12-05T08:00:00.000Z"),
    });

    const instance = broker();
    await instance.start();

    const received: InboxChangeSignal[] = [];
    instance.subscribe(readStateRecipient, (signal) => received.push(signal));

    const [notification] = (await getInbox(readStateRecipient, {})).notifications;
    expect(notification).toBeDefined();

    await markNotificationRead(readStateRecipient, notification!.id, true);
    await waitFor(() => received.length === 1);
    expect(received[0]).toMatchObject({
      recipientId: readStateRecipient,
      kind: "read-state",
    });

    // A second notification is still unread, so mark-all does change state.
    await markAllNotificationsRead(readStateRecipient);
    await waitFor(() => received.length === 2);
    expect(received[1]).toMatchObject({
      recipientId: readStateRecipient,
      kind: "read-state",
    });

    await cleanupNotificationTestData({
      eventIdPrefixes: [readStatePrefix],
      recipientIds: [readStateRecipient],
    });
  });
});
