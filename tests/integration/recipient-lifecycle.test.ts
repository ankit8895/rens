import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import {
  deliverToInbox,
  processNotificationDeliveries,
} from "../../src/notifications/delivery";
import { publishProductEvent } from "../../src/notifications/publish";
import {
  deleteRecipient,
  isRecipientDeleted,
  isRecipientRegistered,
  registerRecipient,
} from "../../src/notifications/recipient";
import { getEventDeliveryState } from "../../src/notifications/status";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { readWholeInbox } from "../helpers/inbox";

const inboxOwner = "user_test_ticket05_delete_20261209";
const tombstoned = "user_test_ticket05_tombstone_20261209";
const repeatedDeletion = "user_test_ticket05_repeat_delete_20261209";
const purged = "user_test_ticket05_purged_20261209";
const survivor = "user_test_ticket05_survivor_20261209";
const racing = "user_test_ticket05_racing_20261209";
const concurrent = "user_test_ticket05_concurrent_20261209";

const inboxEventId = "evt_test_ticket05_delete_20261209";
const sharedEventId = "evt_test_ticket05_shared_20261209";
const raceEventId = "evt_test_ticket05_race_20261209";

const allRecipients = [
  inboxOwner,
  tombstoned,
  repeatedDeletion,
  purged,
  survivor,
  racing,
  concurrent,
];
const allEvents = [inboxEventId, sharedEventId, raceEventId];

beforeAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: allRecipients,
    eventIds: allEvents,
  });
});

afterAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: allRecipients,
    eventIds: allEvents,
  });
});

describe("Clerk user deletion", () => {
  it("removes the deleted user's active Inbox", async () => {
    await registerRecipient(inboxOwner);
    await publishProductEvent({
      eventId: inboxEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [inboxOwner],
      title: "Before deletion",
      message: "This notification belongs to a user who is then deleted.",
    });
    await processNotificationDeliveries();
    await expect(readWholeInbox(inboxOwner)).resolves.toHaveLength(1);

    await deleteRecipient(inboxOwner);

    await expect(readWholeInbox(inboxOwner)).resolves.toEqual([]);
  });

  it("retains a tombstone that blocks re-registration", async () => {
    await expect(isRecipientDeleted(tombstoned)).resolves.toBe(false);
    await expect(registerRecipient(tombstoned)).resolves.toBe(true);
    await deleteRecipient(tombstoned);
    await expect(isRecipientDeleted(tombstoned)).resolves.toBe(true);

    // A delayed `user.created`, out-of-order update, or session sync must not
    // bring the deleted identity back.
    await expect(registerRecipient(tombstoned)).resolves.toBe(false);
    await expect(readWholeInbox(tombstoned)).resolves.toEqual([]);
    await expect(isRecipientDeleted(tombstoned)).resolves.toBe(true);
  });

  it("treats a repeated deletion as a safe no-op", async () => {
    // Seeded here, not reused from another test, so this case stands alone.
    await expect(registerRecipient(repeatedDeletion)).resolves.toBe(true);
    await expect(deleteRecipient(repeatedDeletion)).resolves.toBe(true);

    // A retry is harmless: no second first-deletion, and the tombstone stays.
    await expect(deleteRecipient(repeatedDeletion)).resolves.toBe(false);
    await expect(isRecipientDeleted(repeatedDeletion)).resolves.toBe(true);
  });

  it("purges recipient-specific pending work without blocking other recipients", async () => {
    await registerRecipient(purged);
    await registerRecipient(survivor);

    // Accepted while both Recipients exist, but not yet processed.
    await publishProductEvent({
      eventId: sharedEventId,
      eventType: "workspace.member_added",
      schemaVersion: 1,
      recipients: [purged, survivor],
      title: "Shared event",
      message: "One Recipient is deleted before the delivery pass runs.",
    });

    await deleteRecipient(purged);

    // The deleted Recipient's pending delivery is gone, not left to spin. The
    // event named both Recipients; only the survivor's delivery remains
    // pending, so the count is 1 — a purged row is not settled into a terminal
    // outcome, it is simply removed.
    await expect(getEventDeliveryState(sharedEventId)).resolves.toMatchObject({
      status: "pending",
      pending: 1,
      delivered: 0,
      terminal: 0,
    });

    // The delivery pass processes the surviving Recipient and does not
    // resurrect the deleted one.
    await processNotificationDeliveries();
    await expect(readWholeInbox(survivor)).resolves.toHaveLength(1);
    await expect(readWholeInbox(purged)).resolves.toEqual([]);

    // The deleted identity stays deleted.
    await expect(isRecipientDeleted(purged)).resolves.toBe(true);
  });

  it("does not recreate the Inbox when deletion races an in-flight delivery", async () => {
    await registerRecipient(racing);
    await publishProductEvent({
      eventId: raceEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [racing],
      title: "Racing deletion",
      message: "Deleted between claiming the work and writing the Notification.",
    });

    // Delete the Recipient while a delivery for them is still in flight: the
    // claim already holds their event-recipient pair, and the strategy is
    // about to write their Notification.
    const inFlight = deliverToInbox({
      eventId: raceEventId,
      recipientId: racing,
      attempts: 0,
      title: "Racing deletion",
      message: "Deleted between claiming the work and writing the Notification.",
      destination: null,
    });

    const deleted = deleteRecipient(racing);
    const [outcome] = await Promise.all([inFlight, deleted]);

    // Whichever side wins the interleaving, the durable end state is the same:
    // the identity is deleted and its Inbox stays empty. A delivery that lost
    // the race is recorded terminal; one that slipped a write in before the
    // purge had it removed by the purge.
    expect(["terminal", "delivered"]).toContain(outcome.outcome);
    await expect(readWholeInbox(racing)).resolves.toEqual([]);
    await expect(isRecipientDeleted(racing)).resolves.toBe(true);

    // The worker pass after the purge must not throw on the now-missing
    // delivery row (`update` on zero rows returns null, it does not raise) and
    // must not rebuild the Inbox.
    await expect(processNotificationDeliveries()).resolves.toBeDefined();
    await expect(readWholeInbox(racing)).resolves.toEqual([]);
  });

  it("survives a deletion running inside a real delivery pass", async () => {
    const parallel = "user_test_ticket05_parallel_20261209";
    const parallelEventId = "evt_test_ticket05_parallel_20261209";
    await cleanupNotificationTestData({
      recipientIds: [parallel],
      eventIds: [parallelEventId],
    });
    await registerRecipient(parallel);
    await publishProductEvent({
      eventId: parallelEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [parallel],
      title: "Parallel delete",
      message: "Deletion runs while the worker processes this delivery.",
    });

    // Run the real worker pass and the deletion together. The pass may claim
    // the pair before the purge, or after; either way it must finish without a
    // throw and leave the identity deleted with an empty Inbox.
    await expect(
      Promise.all([
        processNotificationDeliveries(),
        deleteRecipient(parallel),
      ]),
    ).resolves.toBeDefined();

    await expect(readWholeInbox(parallel)).resolves.toEqual([]);
    await expect(isRecipientDeleted(parallel)).resolves.toBe(true);

    await cleanupNotificationTestData({
      recipientIds: [parallel],
      eventIds: [parallelEventId],
    });
  });

  it("keeps a concurrently registered identity deleted", async () => {
    await registerRecipient(concurrent);

    // A registration and a deletion for the same identity run at the same
    // time: a stale session sync racing the deletion webhook. Whether the
    // registration or the deletion commits first is nondeterministic, so the
    // test asserts the durable end state rather than either call's return.
    const [, deleted] = await Promise.all([
      registerRecipient(concurrent),
      deleteRecipient(concurrent),
    ]);

    // The deletion is a first deletion either way: it runs against a registered
    // identity or against a tombstone already in place.
    expect(deleted).toBe(true);
    await expect(isRecipientDeleted(concurrent)).resolves.toBe(true);
    await expect(isRecipientRegistered(concurrent)).resolves.toBe(false);
  });

  it("makes registration wait for a concurrent deletion's lock", async () => {
    const ordered = "user_test_ticket05_lock_order_20261209";
    await cleanupNotificationTestData({ recipientIds: [ordered] });
    await registerRecipient(ordered);

    // Hold the per-Recipient lock from a separate connection, the way
    // `deleteRecipient` holds it during its transaction, so a registration for
    // that identity must wait until we release it. A dedicated pg client is
    // used because the ORM transaction body starts lazily; a held connection
    // makes the serialization deterministic rather than a race.
    const holder = new Client({ connectionString: process.env["DATABASE_URL"]! });
    await holder.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [ordered],
      );

      let registrationDone = false;
      const registering = registerRecipient(ordered).then((result) => {
        registrationDone = true;
        return result;
      });

      // The registration is blocked behind the lock, so it has not finished.
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(registrationDone).toBe(false);

      await holder.query("COMMIT");
      await expect(registering).resolves.toBe(true);
      expect(registrationDone).toBe(true);
    } finally {
      await holder.end();
    }

    await cleanupNotificationTestData({ recipientIds: [ordered] });
  });
});
