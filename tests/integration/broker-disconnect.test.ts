import { afterAll, describe, expect, it } from "vitest";
import {
  createInboxSignalBroker,
  publishInboxChange,
  type InboxChangeSignal,
  type InboxSignalBroker,
} from "../../src/notifications/live/broker";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import {
  terminateBackendsNamed,
  waitFor,
  withApplicationName,
} from "../helpers/live";

/**
 * The broker under test names its LISTEN connection through the connection
 * string's `application_name`, so this suite can end exactly that connection
 * (and nothing else) to simulate a mid-stream connection loss.
 */
const brokerIdentity = "rens_test_ticket04_broker";

const recipient = "user_test_ticket04_disconnect_20261205";

const brokers: InboxSignalBroker[] = [];

function broker(): InboxSignalBroker {
  const created = createInboxSignalBroker();
  brokers.push(created);
  return created;
}

/**
 * Runs `work` with DATABASE_URL carrying the broker's test application_name,
 * and restores the original even when `work` throws.
 */
async function withBrokerIdentity<T>(work: () => Promise<T>): Promise<T> {
  const original = process.env["DATABASE_URL"]!;
  process.env["DATABASE_URL"] = withApplicationName(original, brokerIdentity);
  try {
    return await work();
  } finally {
    process.env["DATABASE_URL"] = original;
  }
}

/** Ends the broker's LISTEN connection from the server side. */
async function terminateBrokerConnection(): Promise<void> {
  const ended = await terminateBackendsNamed(
    process.env["DATABASE_URL"]!,
    brokerIdentity,
  );
  expect(ended).toBeGreaterThan(0);
}

afterAll(async () => {
  await Promise.all(brokers.map((created) => created.close()));
  await cleanupNotificationTestData({ recipientIds: [recipient] });
});

describe("broker connection loss", () => {
  it("reports a lost live connection instead of going silently dead", async () => {
    let disconnects = 0;
    const instance = await withBrokerIdentity(async () => {
      const created = broker();
      created.onDisconnect(() => {
        disconnects += 1;
      });
      await created.start();
      return created;
    });

    const received: InboxChangeSignal[] = [];
    instance.subscribe(recipient, (signal) => received.push(signal));
    await publishInboxChange(recipient, "notification");
    await waitFor(() => received.length === 1);

    await terminateBrokerConnection();

    // The owner is told, exactly once; the broker does not reconnect itself.
    await waitFor(() => disconnects === 1);
    expect(disconnects).toBe(1);
  });

  it("stays retired after the loss: it neither reconnects nor accepts new work", async () => {
    let disconnects = 0;
    const instance = await withBrokerIdentity(async () => {
      const created = broker();
      created.onDisconnect(() => {
        disconnects += 1;
      });
      await created.start();
      return created;
    });

    await terminateBrokerConnection();
    await waitFor(() => disconnects === 1);

    // A live broker would deliver this; a retired one has no channel. A second
    // broker that is still live receives the same publish, which is the
    // barrier: its delivery proves the signal crossed the bus, so the retired
    // broker's silence is a real absence rather than a publish that raced.
    const retired: InboxChangeSignal[] = [];
    instance.subscribe(recipient, (signal) => retired.push(signal));

    const witness = broker();
    await witness.start();
    const witnessed: InboxChangeSignal[] = [];
    witness.subscribe(recipient, (signal) => witnessed.push(signal));

    await publishInboxChange(recipient, "read-state");
    await waitFor(() => witnessed.length === 1);
    expect(retired).toEqual([]);

    // And asking it to start again does not silently revive it.
    await instance.start();
    await publishInboxChange(recipient, "notification");
    await waitFor(() => witnessed.length === 2);
    expect(retired).toEqual([]);
    expect(disconnects).toBe(1);
  });
});
