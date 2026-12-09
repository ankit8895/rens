import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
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
import { waitFor } from "../helpers/live";
import { seedNotifications } from "../helpers/seed";

const recipient = "user_test_ticket04_live_signal_20261205";
const otherRecipient = "user_test_ticket04_live_signal_other_20261205";
const readStateRecipient = "user_test_ticket04_live_readstate_20261205";
const foreignRecipient = "user_test_ticket04_live_foreign_20261205";
const eventId = "evt_test_ticket04_live_signal_20261205";
const readStatePrefix = "evt_test_ticket04_live_readstate_20261205";

/** The channel every instance LISTENs on; a foreign publisher writes here. */
const CHANNEL = "rens_inbox_change";

const brokers: InboxSignalBroker[] = [];

function broker(): InboxSignalBroker {
  const created = createInboxSignalBroker();
  brokers.push(created);
  return created;
}

beforeAll(async () => {
  await cleanupNotificationTestData({
    eventIds: [eventId],
    eventIdPrefixes: [readStatePrefix],
    recipientIds: [recipient, otherRecipient, readStateRecipient, foreignRecipient],
  });
  await registerRecipient(recipient);
  await registerRecipient(otherRecipient);
});

afterAll(async () => {
  await Promise.all(brokers.map((created) => created.close()));
  await cleanupNotificationTestData({
    eventIds: [eventId],
    eventIdPrefixes: [readStatePrefix],
    recipientIds: [recipient, otherRecipient, readStateRecipient, foreignRecipient],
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

    // One LISTEN connection delivers in publish order, so the second signal is
    // a barrier: by the time it arrives, a misdelivered first signal would
    // already have reached `theirs`. No timing window is involved.
    await publishInboxChange(recipient, "read-state");
    await publishInboxChange(otherRecipient, "notification");
    await waitFor(() => mine.length === 1 && theirs.length === 1);

    expect(mine[0]).toMatchObject({
      recipientId: recipient,
      kind: "read-state",
    });
    expect(theirs[0]).toMatchObject({
      recipientId: otherRecipient,
      kind: "notification",
    });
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
  });

  /**
   * A second application instance is, from this process's point of view, a
   * publisher that shares nothing but the database: its own connection, its own
   * NOTIFY. Driving that from a separate `pg.Client` — never through this
   * module's publisher — is what proves the fan-out is genuinely shared pub/sub
   * and not an in-process shortcut.
   */
  async function withForeignPublisher(
    work: (publish: (recipientId: string, kind: string) => Promise<void>) => Promise<void>,
  ): Promise<void> {
    const publisher = new Client({
      connectionString: process.env["DATABASE_URL"]!,
    });
    await publisher.connect();
    try {
      const publish = async (recipientId: string, kind: string) => {
        // The channel payload as another instance writes it. Built here from
        // the wire shape rather than through this module, so the assertion
        // cannot be satisfied by the publisher agreeing with itself.
        await publisher.query(`SELECT pg_notify($1, $2)`, [
          CHANNEL,
          JSON.stringify({ v: 1, recipientId, kind }),
        ]);
      };
      await work(publish);
    } finally {
      await publisher.end();
    }
  }

  it("receives a signal published by a connection outside this module", async () => {
    const instance = broker();
    await instance.start();

    const received: InboxChangeSignal[] = [];
    instance.subscribe(foreignRecipient, (signal) => received.push(signal));

    await withForeignPublisher(async (publish) => {
      await publish(foreignRecipient, "notification");
      await waitFor(() => received.length === 1);
    });

    expect(received[0]).toMatchObject({
      recipientId: foreignRecipient,
      kind: "notification",
    });
  });

  it("recovers a durable change whose signal was never sent, through the periodic refresh", async () => {
    // A change written by another instance, with no signal: the publish path is
    // best-effort and swallows its own failures, so this is exactly the state a
    // missed signal leaves behind.
    const foreignEventId = `${readStatePrefix}_foreign_0`;
    const writer = new Client({
      connectionString: process.env["DATABASE_URL"]!,
    });
    await writer.connect();
    try {
      await writer.query(
        `INSERT INTO "Recipient" (id, "createdAt") VALUES ($1, now())
         ON CONFLICT (id) DO NOTHING`,
        [foreignRecipient],
      );
      await writer.query(
        `INSERT INTO "ProductEventOutbox"
           ("eventId", "eventType", "schemaVersion", status, "completedAt")
         VALUES ($1, 'seed.placeholder', 1, 'complete', now())
         ON CONFLICT ("eventId") DO NOTHING`,
        [foreignEventId],
      );
      await writer.query(
        `INSERT INTO "Notification"
           ("recipientId", "eventId", title, message, "createdAt")
         VALUES ($1, $2, 'Arrived without a signal', 'Written by another instance', now())
         ON CONFLICT ("recipientId", "eventId") DO NOTHING`,
        [foreignRecipient, foreignEventId],
      );
    } finally {
      await writer.end();
    }

    // A connected live session that saw no signal for the write.
    const instance = broker();
    await instance.start();
    const signalsSeen: InboxChangeSignal[] = [];
    instance.subscribe(foreignRecipient, (signal) => signalsSeen.push(signal));

    // A later unrelated signal for this Recipient is a barrier: one LISTEN
    // connection delivers in publish order, so by the time it arrives, a signal
    // for the write would already have arrived too. Exactly one signal, the
    // unrelated one, is the barrier's own.
    await withForeignPublisher(async (publish) => {
      await publish(foreignRecipient, "read-state");
      await waitFor(() => signalsSeen.length === 1);
    });
    expect(signalsSeen).toHaveLength(1);
    expect(signalsSeen[0]).toMatchObject({ kind: "read-state" });

    // Nothing invalidated this write, yet the durable Inbox has the item: the
    // periodic reconciliation is what closes that gap, not the stream.
    const inbox = await getInbox(foreignRecipient, {});
    expect(inbox.notifications.map((item) => item.title)).toEqual([
      "Arrived without a signal",
    ]);
  });
});
